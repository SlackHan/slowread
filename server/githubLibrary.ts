import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import {
  convertRemoteArticleToLocal,
  githubLibraryReposEqual,
  isSafeGithubLibraryRemoteId,
  isSafeGithubLibraryRepo,
  parseGithubLibraryIndex,
  parseLibraryTimestamp,
  parseRemoteLibraryArticle,
} from '../src/lib/githubLibrary.ts';
import type { Article } from '../src/types/article.ts';
import {
  DEFAULT_GITHUB_LIBRARY_REPO,
  type GithubLibraryConfigPublic,
  type GithubLibraryConfigUpdate,
  type GithubLibraryIndexItem,
} from '../src/types/githubLibrary.ts';
import { ARTICLE_ID_RE, ArticleStorage, renameWithRetry } from './storage.ts';

const DEFAULT_TIMEOUT_MS = 15_000;
const CONFIG_FILE_MODE = 0o600;
const MAX_REMOTE_BYTES = 5 * 1024 * 1024;

export class GithubLibraryError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'GithubLibraryError';
    this.statusCode = statusCode;
  }
}

interface StoredGithubLibraryConfig {
  repo: string;
  token?: string;
}

export interface GithubLibraryOptions {
  storage: ArticleStorage;
  configPath?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function isNodeError(err: unknown, code: string): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === code
  );
}

function chineseAuthMessage(hasToken: boolean): string {
  if (!hasToken) {
    return '无法读取该 GitHub 文章库。请配置 Fine-grained PAT，并仅授予 Contents 只读权限。';
  }
  return 'GitHub token 无效或已过期。请检查 Fine-grained PAT 是否仍有效，并确认已授予 Contents 只读权限。';
}

type GithubLibraryResourceKind = 'index' | 'article';

function chineseNotFoundMessage(
  kind: GithubLibraryResourceKind,
  articleId?: string,
): string {
  if (kind === 'article') {
    const file = articleId ? `articles/${articleId}.json` : 'articles/<id>.json';
    return `未找到远程文章。请检查仓库中是否存在 ${file}，以及 token 是否具备 Contents 只读权限。`;
  }
  return '未找到文章库。请检查仓库名是否正确、main 分支是否包含 index.json，以及 token 是否具备 Contents 只读权限。';
}

export class GithubLibrary {
  readonly storage: ArticleStorage;
  readonly configPath: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private writeChain: Promise<unknown> = Promise.resolve();
  private remoteLocks = new Map<string, Promise<unknown>>();

  constructor(options: GithubLibraryOptions) {
    this.storage = options.storage;
    this.configPath = resolve(
      options.configPath ?? join(process.cwd(), 'data', 'github-library.json'),
    );
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async getPublicConfig(): Promise<GithubLibraryConfigPublic> {
    const stored = await this.readStoredConfig();
    return {
      repo: stored.repo,
      hasToken: Boolean(stored.token),
    };
  }

  async updateConfig(input: GithubLibraryConfigUpdate): Promise<GithubLibraryConfigPublic> {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new GithubLibraryError('配置内容无效', 400);
    }
    if (typeof input.repo !== 'string' || !isSafeGithubLibraryRepo(input.repo.trim())) {
      throw new GithubLibraryError('仓库名格式无效，请使用 owner/repo', 400);
    }
    if (input.token !== undefined && typeof input.token !== 'string') {
      throw new GithubLibraryError('token 必须是字符串', 400);
    }
    if (input.clearToken !== undefined && typeof input.clearToken !== 'boolean') {
      throw new GithubLibraryError('clearToken 必须是布尔值', 400);
    }

    return this.withConfigLock(async () => {
      const current = await this.readStoredConfig();
      const next: StoredGithubLibraryConfig = {
        repo: input.repo.trim(),
      };

      const repoChanged = !githubLibraryReposEqual(next.repo, current.repo);
      if (input.clearToken) {
        // Explicitly drop any previously stored token.
      } else if (typeof input.token === 'string' && input.token.trim()) {
        next.token = input.token.trim();
      } else if (!repoChanged && current.token) {
        next.token = current.token;
      }

      await this.writeStoredConfig(next);
      return {
        repo: next.repo,
        hasToken: Boolean(next.token),
      };
    });
  }

  async fetchIndex(): Promise<{ repo: string; items: GithubLibraryIndexItem[] }> {
    const config = await this.readStoredConfig();
    const payload = await this.fetchGithubJson(
      config,
      `https://raw.githubusercontent.com/${config.repo}/main/index.json`,
      'index',
    );
    try {
      return {
        repo: config.repo,
        items: parseGithubLibraryIndex(payload),
      };
    } catch {
      throw new GithubLibraryError('文章库清单格式无效，请检查 index.json', 502);
    }
  }

  async importArticle(
    remoteId: string,
    updatedAt?: string,
    repo?: string,
  ): Promise<Article> {
    const id = this.validateRemoteId(remoteId);
    const config = await this.readStoredConfig();
    this.assertRepoMatches(config.repo, repo);
    return this.withRemoteLock(`${config.repo.toLowerCase()}:${id}`, async () => {
      const existing = await this.storage.findArticleByRemoteSource(config.repo, id);
      if (existing) {
        throw new GithubLibraryError('该文章已导入', 409);
      }

      const remote = await this.fetchRemoteArticle(config, id);
      const resolvedUpdatedAt = await this.resolveUpdatedAt(config, id, updatedAt);
      const preferredId = ARTICLE_ID_RE.test(id) ? id : undefined;
      const localId = await this.storage.allocateUniqueArticleId(remote.title, preferredId);
      const article = convertRemoteArticleToLocal({
        localId,
        repo: config.repo,
        remote,
        updatedAt: resolvedUpdatedAt,
      });
      return this.storage.saveImportedArticle(article);
    });
  }

  async updateArticle(
    remoteId: string,
    updatedAt?: string,
    repo?: string,
  ): Promise<Article> {
    const id = this.validateRemoteId(remoteId);
    const config = await this.readStoredConfig();
    this.assertRepoMatches(config.repo, repo);
    return this.withRemoteLock(`${config.repo.toLowerCase()}:${id}`, async () => {
      const existing = await this.storage.findArticleByRemoteSource(config.repo, id);
      if (!existing) {
        throw new GithubLibraryError('本地尚未导入该文章', 404);
      }

      const remote = await this.fetchRemoteArticle(config, id);
      const resolvedUpdatedAt = await this.resolveUpdatedAt(config, id, updatedAt);
      const article = convertRemoteArticleToLocal({
        localId: existing.id,
        repo: config.repo,
        remote,
        updatedAt: resolvedUpdatedAt,
        existing,
      });
      return this.storage.replaceImportedArticle(article);
    });
  }

  private validateRemoteId(remoteId: string): string {
    if (typeof remoteId !== 'string' || !isSafeGithubLibraryRemoteId(remoteId)) {
      throw new GithubLibraryError('文章 ID 无效', 400);
    }
    return remoteId;
  }

  private assertRepoMatches(configuredRepo: string, requestedRepo?: string): void {
    if (typeof requestedRepo !== 'string' || !isSafeGithubLibraryRepo(requestedRepo.trim())) {
      throw new GithubLibraryError('仓库名格式无效，请使用 owner/repo', 400);
    }
    if (!githubLibraryReposEqual(configuredRepo, requestedRepo)) {
      throw new GithubLibraryError('当前保存的仓库与清单不一致，请重新拉取清单', 409);
    }
  }

  async peekStoredToken(): Promise<string | undefined> {
    const stored = await this.readStoredConfig();
    return stored.token;
  }

  private async resolveUpdatedAt(
    config: StoredGithubLibraryConfig,
    remoteId: string,
    provided?: string,
  ): Promise<string> {
    if (typeof provided === 'string' && parseLibraryTimestamp(provided) !== null) {
      return provided.trim();
    }
    try {
      const payload = await this.fetchGithubJson(
        config,
        `https://raw.githubusercontent.com/${config.repo}/main/index.json`,
        'index',
      );
      const items = parseGithubLibraryIndex(payload);
      const match = items.find((item) => item.id === remoteId);
      if (match?.updated_at) return match.updated_at;
    } catch {
      // Fall through to a timestamp if the manifest cannot be re-read.
    }
    return new Date().toISOString();
  }

  private async fetchRemoteArticle(config: StoredGithubLibraryConfig, remoteId: string) {
    const payload = await this.fetchGithubJson(
      config,
      `https://raw.githubusercontent.com/${config.repo}/main/articles/${remoteId}.json`,
      'article',
      remoteId,
    );
    try {
      return parseRemoteLibraryArticle(payload, remoteId);
    } catch {
      throw new GithubLibraryError('远程文章格式无效，请检查 articles 文件', 502);
    }
  }

  private async fetchGithubJson(
    config: StoredGithubLibraryConfig,
    url: string,
    kind: GithubLibraryResourceKind,
    articleId?: string,
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'SlowReading-GitHub-Library',
    };
    if (config.token) {
      headers.Authorization = `Bearer ${config.token}`;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers,
        signal: controller.signal,
        redirect: 'error',
      });
    } catch (err) {
      const aborted =
        (err instanceof Error && err.name === 'AbortError') ||
        (typeof err === 'object' &&
          err !== null &&
          'name' in err &&
          (err as { name?: string }).name === 'AbortError');
      if (aborted) {
        throw new GithubLibraryError('连接 GitHub 超时，请稍后重试', 504);
      }
      throw new GithubLibraryError('无法连接 GitHub，请检查网络后重试', 502);
    } finally {
      clearTimeout(timeoutId);
    }

    if (response.status === 401) {
      throw new GithubLibraryError(chineseAuthMessage(Boolean(config.token)), 401);
    }
    if (response.status === 403) {
      throw new GithubLibraryError(
        config.token
          ? 'GitHub 拒绝访问。请确认 Fine-grained PAT 仍有效，并已授予 Contents 只读权限。'
          : chineseAuthMessage(false),
        403,
      );
    }
    if (response.status === 404) {
      const message = chineseNotFoundMessage(kind, articleId);
      throw new GithubLibraryError(
        config.token ? message : `${message} 若仓库为私有，请先配置 token。`,
        404,
      );
    }
    if (!response.ok) {
      throw new GithubLibraryError('读取 GitHub 文章库失败，请稍后重试', 502);
    }

    const contentLength = Number(response.headers.get('content-length') ?? '');
    if (Number.isFinite(contentLength) && contentLength > MAX_REMOTE_BYTES) {
      throw new GithubLibraryError('GitHub 返回的内容过大', 502);
    }

    const raw = await response.text();
    if (raw.length > MAX_REMOTE_BYTES) {
      throw new GithubLibraryError('GitHub 返回的内容过大', 502);
    }
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      throw new GithubLibraryError('GitHub 返回的内容不是有效 JSON', 502);
    }
  }

  private async readStoredConfig(): Promise<StoredGithubLibraryConfig> {
    try {
      const raw = await readFile(this.configPath, 'utf-8');
      const parsed = JSON.parse(raw) as unknown;
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return { repo: DEFAULT_GITHUB_LIBRARY_REPO };
      }
      const record = parsed as Record<string, unknown>;
      const repo =
        typeof record.repo === 'string' && isSafeGithubLibraryRepo(record.repo)
          ? record.repo
          : DEFAULT_GITHUB_LIBRARY_REPO;
      const token =
        typeof record.token === 'string' && record.token.trim()
          ? record.token.trim()
          : undefined;
      return token ? { repo, token } : { repo };
    } catch (err) {
      if (isNodeError(err, 'ENOENT')) {
        return { repo: DEFAULT_GITHUB_LIBRARY_REPO };
      }
      if (err instanceof SyntaxError) {
        return { repo: DEFAULT_GITHUB_LIBRARY_REPO };
      }
      throw new GithubLibraryError('无法读取本地文章库配置', 500);
    }
  }

  private async writeStoredConfig(config: StoredGithubLibraryConfig): Promise<void> {
    const dir = dirname(this.configPath);
    await mkdir(dir, { recursive: true });
    const tmpName = `github-library.json.${randomBytes(6).toString('hex')}.tmp`;
    const tmpPath = join(dir, tmpName);
    const payload = `${JSON.stringify(config, null, 2)}\n`;

    try {
      await writeFile(tmpPath, payload, { encoding: 'utf-8', mode: CONFIG_FILE_MODE });
      await this.chmodQuietly(tmpPath);
      await renameWithRetry(tmpPath, this.configPath);
      await this.chmodQuietly(this.configPath);
    } catch {
      await unlink(tmpPath).catch(() => {});
      throw new GithubLibraryError('无法保存本地文章库配置', 500);
    }
  }

  private async chmodQuietly(path: string): Promise<void> {
    try {
      await chmod(path, CONFIG_FILE_MODE);
    } catch {
      // Windows and some filesystems ignore POSIX modes.
    }
  }

  private withConfigLock<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeChain.catch(() => {}).then(task);
    this.writeChain = next.catch(() => {});
    return next;
  }

  private withRemoteLock<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.remoteLocks.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(task);
    const tracked: Promise<unknown> = next
      .catch(() => {})
      .finally(() => {
        if (this.remoteLocks.get(key) === tracked) {
          this.remoteLocks.delete(key);
        }
      });
    this.remoteLocks.set(key, tracked);
    return next;
  }
}

export function isGithubLibraryError(err: unknown): err is GithubLibraryError {
  return err instanceof GithubLibraryError;
}
