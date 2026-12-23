import type {
  Article,
  ArticleSentence,
  ArticleSummary,
  GithubLibraryCategory,
  RemoteSourceMeta,
} from '../types/article.ts';
import type { GithubLibraryIndexItem } from '../types/githubLibrary.ts';

export const GITHUB_LIBRARY_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export const GITHUB_LIBRARY_REMOTE_ID_RE = /^[A-Za-z0-9_-]+$/;

export type GithubLibraryImportStatus = 'available' | 'imported' | 'update';

export interface AnnotatedGithubLibraryItem extends GithubLibraryIndexItem {
  status: GithubLibraryImportStatus;
  localArticleId?: string;
}

const CATEGORY_ORDER: readonly GithubLibraryCategory[] = ['exam', 'press'];

export const GITHUB_LIBRARY_CATEGORY_LABELS: Record<GithubLibraryCategory, string> = {
  exam: '考研真题',
  press: '外刊',
};

export function isGithubLibraryCategory(value: unknown): value is GithubLibraryCategory {
  return value === 'exam' || value === 'press';
}

export function isSafeGithubLibraryRepo(repo: string): boolean {
  if (!GITHUB_LIBRARY_REPO_RE.test(repo)) return false;
  const [owner, name] = repo.split('/');
  if (!owner || !name) return false;
  if (owner === '.' || owner === '..' || name === '.' || name === '..') return false;
  return true;
}

export function normalizeGithubLibraryRepo(repo: string): string {
  return repo.trim().toLowerCase();
}

export function githubLibraryReposEqual(left: string, right: string): boolean {
  return normalizeGithubLibraryRepo(left) === normalizeGithubLibraryRepo(right);
}

export function parseSafeHttpUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function isSafeGithubLibraryRemoteId(id: string): boolean {
  return GITHUB_LIBRARY_REMOTE_ID_RE.test(id);
}

export function shouldPersistGithubLibraryConfigBeforeFetch(options: {
  repoInput: string;
  savedRepo: string;
  tokenInput: string;
}): boolean {
  return (
    options.tokenInput.trim().length > 0 ||
    options.repoInput.trim() !== options.savedRepo.trim()
  );
}

export function parseLibraryTimestamp(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const normalized =
    /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? `${trimmed}T00:00:00.000Z` : trimmed;
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? null : ms;
}

export function isRemoteLibraryUpdate(
  localUpdatedAt: unknown,
  remoteUpdatedAt: unknown,
): boolean {
  const local = parseLibraryTimestamp(localUpdatedAt);
  const remote = parseLibraryTimestamp(remoteUpdatedAt);
  if (local === null || remote === null) return false;
  return remote > local;
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function parseGithubLibraryIndexItem(value: unknown): GithubLibraryIndexItem | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const id = asNonEmptyString(record.id);
  const title = asNonEmptyString(record.title);
  const source = asNonEmptyString(record.source);
  const updatedAt = asNonEmptyString(record.updated_at);
  if (!id || !title || !source || !updatedAt) return null;
  if (!isSafeGithubLibraryRemoteId(id)) return null;
  if (!isGithubLibraryCategory(record.category)) return null;
  if (typeof record.sentence_count !== 'number' || !Number.isFinite(record.sentence_count)) {
    return null;
  }
  if (record.sentence_count < 0 || !Number.isInteger(record.sentence_count)) {
    return null;
  }

  return {
    id,
    title,
    source,
    category: record.category,
    sentence_count: record.sentence_count,
    updated_at: updatedAt,
  };
}

export function parseGithubLibraryIndex(value: unknown): GithubLibraryIndexItem[] {
  if (!Array.isArray(value)) {
    throw new Error('GitHub library index must be a JSON array');
  }

  const items: GithubLibraryIndexItem[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const parsed = parseGithubLibraryIndexItem(entry);
    if (!parsed || seen.has(parsed.id)) continue;
    seen.add(parsed.id);
    items.push(parsed);
  }
  return items;
}

export interface RemoteLibrarySentence {
  en: string;
  zh: string;
}

export interface RemoteLibraryArticle {
  id: string;
  title: string;
  source: string;
  url?: string;
  year?: number | string;
  category: GithubLibraryCategory;
  sentences: RemoteLibrarySentence[];
}

export function parseRemoteLibraryArticle(
  value: unknown,
  expectedId?: string,
): RemoteLibraryArticle {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Remote article must be a JSON object');
  }
  const record = value as Record<string, unknown>;
  const id = asNonEmptyString(record.id);
  const title = asNonEmptyString(record.title);
  const source = asNonEmptyString(record.source);
  if (!id || !title || !source) {
    throw new Error('Remote article is missing required fields');
  }
  if (!isSafeGithubLibraryRemoteId(id)) {
    throw new Error('Remote article id is invalid');
  }
  if (expectedId && id !== expectedId) {
    throw new Error('Remote article id does not match the requested id');
  }
  if (!isGithubLibraryCategory(record.category)) {
    throw new Error('Remote article category is invalid');
  }
  if (!Array.isArray(record.sentences) || record.sentences.length === 0) {
    throw new Error('Remote article contains no sentences');
  }

  const sentences: RemoteLibrarySentence[] = [];
  for (const sentence of record.sentences) {
    if (typeof sentence !== 'object' || sentence === null || Array.isArray(sentence)) {
      throw new Error('Remote article sentence is malformed');
    }
    const pair = sentence as Record<string, unknown>;
    if (typeof pair.en !== 'string' || typeof pair.zh !== 'string') {
      throw new Error('Remote article sentence is malformed');
    }
    const en = pair.en.trim();
    if (!en) continue;
    sentences.push({ en, zh: pair.zh });
  }
  if (sentences.length === 0) {
    throw new Error('Remote article contains no sentences');
  }

  const article: RemoteLibraryArticle = {
    id,
    title,
    source,
    category: record.category,
    sentences,
  };

  const safeUrl = parseSafeHttpUrl(record.url);
  if (safeUrl) {
    article.url = safeUrl;
  }
  if (typeof record.year === 'number' && Number.isFinite(record.year)) {
    article.year = record.year;
  } else if (typeof record.year === 'string' && record.year.trim()) {
    article.year = record.year.trim();
  }

  return article;
}

export function convertRemoteArticleToLocal(options: {
  localId: string;
  repo: string;
  remote: RemoteLibraryArticle;
  updatedAt: string;
  now?: string;
  existing?: Article;
}): Article {
  const now = options.now ?? new Date().toISOString();
  const paragraphs: ArticleSentence[][] = [
    options.remote.sentences.map((sentence, sIdx) => ({
      id: `p0-s${sIdx}`,
      text: sentence.en,
    })),
  ];

  const referenceTranslations: Record<string, string> = {};
  options.remote.sentences.forEach((sentence, sIdx) => {
    const zh = sentence.zh.trim();
    if (zh) {
      referenceTranslations[`p0-s${sIdx}`] = zh;
    }
  });

  const remoteSource: RemoteSourceMeta = {
    provider: 'github',
    repo: options.repo,
    remoteId: options.remote.id,
    updatedAt: options.updatedAt,
    source: options.remote.source,
    category: options.remote.category,
  };
  if (options.remote.url) remoteSource.url = options.remote.url;
  if (options.remote.year !== undefined) remoteSource.year = options.remote.year;

  const article: Article = {
    id: options.localId,
    title: options.remote.title,
    paragraphs,
    translations: {},
    remoteSource,
    createdAt: options.existing?.createdAt ?? now,
    updatedAt: now,
  };

  if (Object.keys(referenceTranslations).length > 0) {
    article.referenceTranslations = referenceTranslations;
  }

  if (options.existing?.translations) {
    article.translations = preserveCompatibleRecord(
      options.existing,
      article,
      options.existing.translations,
    );
  }

  if (options.existing?.backTranslations) {
    const preserved = preserveCompatibleBackTranslations(
      options.existing,
      article,
    );
    if (Object.keys(preserved).length > 0) {
      article.backTranslations = preserved;
    }
  }

  return article;
}

function preserveCompatibleRecord(
  previous: Article,
  next: Article,
  source: Record<string, string>,
): Record<string, string> {
  const previousText = new Map<string, string>();
  for (const paragraph of previous.paragraphs) {
    for (const sentence of paragraph) {
      previousText.set(sentence.id, sentence.text);
    }
  }

  const nextIds = new Set<string>();
  const nextText = new Map<string, string>();
  for (const paragraph of next.paragraphs) {
    for (const sentence of paragraph) {
      nextIds.add(sentence.id);
      nextText.set(sentence.id, sentence.text);
    }
  }

  const preserved: Record<string, string> = {};
  for (const [sentenceId, value] of Object.entries(source)) {
    if (!nextIds.has(sentenceId)) continue;
    if (previousText.get(sentenceId) !== nextText.get(sentenceId)) continue;
    if (typeof value === 'string' && value.trim()) {
      preserved[sentenceId] = value;
    }
  }
  return preserved;
}

export function preserveCompatibleBackTranslations(
  previous: Article,
  next: Article,
): Record<string, string> {
  return preserveCompatibleRecord(previous, next, previous.backTranslations ?? {});
}

export function findImportedSummary(
  articles: ArticleSummary[],
  remoteId: string,
  repo?: string,
): ArticleSummary | undefined {
  return articles.find((article) => {
    const meta = article.remoteSource;
    if (!meta || meta.provider !== 'github') return false;
    if (meta.remoteId !== remoteId) return false;
    if (repo && !githubLibraryReposEqual(meta.repo, repo)) return false;
    return true;
  });
}

export function annotateGithubLibraryItems(
  items: GithubLibraryIndexItem[],
  articles: ArticleSummary[],
  repo: string,
): AnnotatedGithubLibraryItem[] {
  return items.map((item) => {
    const local = findImportedSummary(articles, item.id, repo);
    if (!local) {
      return { ...item, status: 'available' };
    }
    const status: GithubLibraryImportStatus = isRemoteLibraryUpdate(
      local.remoteSource?.updatedAt,
      item.updated_at,
    )
      ? 'update'
      : 'imported';
    return { ...item, status, localArticleId: local.id };
  });
}

export function groupGithubLibraryItems(
  items: AnnotatedGithubLibraryItem[],
): Array<{ category: GithubLibraryCategory; label: string; items: AnnotatedGithubLibraryItem[] }> {
  return CATEGORY_ORDER.map((category) => ({
    category,
    label: GITHUB_LIBRARY_CATEGORY_LABELS[category],
    items: items.filter((item) => item.category === category),
  })).filter((group) => group.items.length > 0);
}

export function parseRemoteSourceMeta(value: unknown): RemoteSourceMeta | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (record.provider !== 'github') return undefined;
  if (typeof record.repo !== 'string' || !isSafeGithubLibraryRepo(record.repo)) {
    return undefined;
  }
  if (typeof record.remoteId !== 'string' || !isSafeGithubLibraryRemoteId(record.remoteId)) {
    return undefined;
  }
  if (typeof record.updatedAt !== 'string' || !record.updatedAt.trim()) {
    return undefined;
  }

  const meta: RemoteSourceMeta = {
    provider: 'github',
    repo: record.repo,
    remoteId: record.remoteId,
    updatedAt: record.updatedAt.trim(),
  };
  if (typeof record.source === 'string' && record.source.trim()) {
    meta.source = record.source.trim();
  }
  const safeUrl = parseSafeHttpUrl(record.url);
  if (safeUrl) {
    meta.url = safeUrl;
  }
  if (isGithubLibraryCategory(record.category)) {
    meta.category = record.category;
  }
  if (typeof record.year === 'number' && Number.isFinite(record.year)) {
    meta.year = record.year;
  } else if (typeof record.year === 'string' && record.year.trim()) {
    meta.year = record.year.trim();
  }
  return meta;
}
