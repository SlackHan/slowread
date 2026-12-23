import { randomBytes } from 'node:crypto';
import {
  mkdir,
  readdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { collectSentenceIds, countReviewStats } from '../src/lib/reviewMode.ts';
import { segmentArticleText } from '../src/lib/segmenter.ts';
import {
  mergeAdjacentSentences,
  restoreArticleSentences,
  SentenceEditError,
  splitSentenceAtOffset,
} from '../src/lib/sentenceEdit.ts';
import type {
  Article,
  ArticleSentence,
  ArticleSummary,
  CreateArticleRequest,
  PatchBackTranslationsResponse,
  PatchTranslationsResponse,
  SentenceEditRequest,
  SentenceEditResponse,
} from '../src/types/article.ts';
import { parseRemoteSourceMeta } from '../src/lib/githubLibrary.ts';

export const ARTICLE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
export const SAMPLE_ARTICLE_ID = 'sample-slow-reading';

export class StorageError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'StorageError';
    this.statusCode = statusCode;
  }
}

export interface ArticleStorageOptions {
  articlesDir?: string;
  sampleFilePath?: string;
}

export function validateArticleId(id: string): string {
  if (typeof id !== 'string' || !ARTICLE_ID_RE.test(id)) {
    throw new StorageError('Invalid article ID', 400);
  }
  return id;
}

function toParagraphSentences(paragraphs: string[][]): ArticleSentence[][] {
  return paragraphs.map((sentences, pIdx) =>
    sentences.map((text, sIdx) => ({
      id: `p${pIdx}-s${sIdx}`,
      text,
    })),
  );
}

function countArticleStats(article: Article): {
  sentenceCount: number;
  translatedCount: number;
} {
  let sentenceCount = 0;
  let translatedCount = 0;

  for (const paragraph of article.paragraphs) {
    for (const sentence of paragraph) {
      sentenceCount += 1;
      const value = article.translations[sentence.id];
      if (typeof value === 'string' && value.trim().length > 0) {
        translatedCount += 1;
      }
    }
  }

  return { sentenceCount, translatedCount };
}

function toSummary(article: Article): ArticleSummary {
  const { sentenceCount, translatedCount } = countArticleStats(article);
  const summary: ArticleSummary = {
    id: article.id,
    title: article.title,
    sentenceCount,
    translatedCount,
    createdAt: article.createdAt,
    updatedAt: article.updatedAt,
  };
  if (
    article.referenceTranslations &&
    Object.values(article.referenceTranslations).some(
      (value) => typeof value === 'string' && value.trim().length > 0,
    )
  ) {
    summary.hasReference = true;
  }
  if (article.remoteSource) {
    summary.remoteSource = article.remoteSource;
  }
  return summary;
}

function generateArticleId(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  const suffix = randomBytes(4).toString('hex');
  return slug ? `${slug}-${suffix}` : `article-${suffix}`;
}

function isNodeError(err: unknown, code: string): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === code
  );
}

export async function renameWithRetry(from: string, to: string): Promise<void> {
  const delays = [40, 100, 200];
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (err) {
      const retryable =
        isNodeError(err, 'EPERM') ||
        isNodeError(err, 'EBUSY') ||
        isNodeError(err, 'EACCES');
      if (!retryable || attempt >= delays.length) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, delays[attempt]));
    }
  }
}

export class ArticleStorage {
  readonly articlesDir: string;
  readonly sampleFilePath: string;

  private initPromise: Promise<void> | null = null;
  private writeLocks = new Map<string, Promise<unknown>>();

  constructor(options: ArticleStorageOptions = {}) {
    this.articlesDir = resolve(
      options.articlesDir ?? join(process.cwd(), 'data', 'articles'),
    );
    this.sampleFilePath = resolve(
      options.sampleFilePath ?? join(process.cwd(), 'server', 'seed', 'sample.txt'),
    );
  }

  init(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.ensureInitialized().catch((err) => {
        this.initPromise = null;
        throw err;
      });
    }
    return this.initPromise;
  }

  private async ensureInitialized(): Promise<void> {
    await mkdir(this.articlesDir, { recursive: true });

    const entries = await readdir(this.articlesDir);
    const hasJsonFiles = entries.some((name) => name.endsWith('.json'));

    if (!hasJsonFiles && existsSync(this.sampleFilePath)) {
      const sampleText = await readFile(this.sampleFilePath, 'utf-8');
      const segmented = segmentArticleText(sampleText);
      if (segmented.paragraphs.length > 0) {
        const now = new Date().toISOString();
        const sampleArticle: Article = {
          id: SAMPLE_ARTICLE_ID,
          title: segmented.title,
          paragraphs: toParagraphSentences(segmented.paragraphs),
          translations: {},
          createdAt: now,
          updatedAt: now,
        };
        await this.writeArticleAtomic(sampleArticle);
      }
    }
  }

  private resolveArticlePath(id: string): string {
    const validId = validateArticleId(id);
    const targetPath = resolve(this.articlesDir, `${validId}.json`);
    const rel = relative(this.articlesDir, targetPath);
    if (rel.startsWith('..') || rel.includes('/') || rel.includes('\\')) {
      throw new StorageError('Invalid article ID', 400);
    }
    return targetPath;
  }

  private async writeArticleAtomic(article: Article): Promise<void> {
    const targetPath = this.resolveArticlePath(article.id);
    const tmpName = `${article.id}.json.${randomBytes(6).toString('hex')}.tmp`;
    const tmpPath = join(this.articlesDir, tmpName);
    const payload = `${JSON.stringify(article, null, 2)}\n`;

    try {
      await writeFile(tmpPath, payload, 'utf-8');
      await this.renameWithRetry(tmpPath, targetPath);
    } catch (err) {
      await unlink(tmpPath).catch(() => {});
      throw err;
    }
  }

  private async renameWithRetry(from: string, to: string): Promise<void> {
    await renameWithRetry(from, to);
  }

  private withArticleLock<T>(id: string, task: () => Promise<T>): Promise<T> {
    const previous = this.writeLocks.get(id) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(task);
    const tracked: Promise<unknown> = next
      .catch(() => {})
      .finally(() => {
        if (this.writeLocks.get(id) === tracked) {
          this.writeLocks.delete(id);
        }
      });
    this.writeLocks.set(id, tracked);
    return next;
  }

  async listArticles(): Promise<ArticleSummary[]> {
    await this.init();
    const entries = await readdir(this.articlesDir);
    const jsonFiles = entries.filter((name) => name.endsWith('.json'));

    const summaries: ArticleSummary[] = [];
    for (const file of jsonFiles) {
      const id = file.slice(0, -'.json'.length);
      if (!ARTICLE_ID_RE.test(id)) {
        continue;
      }
      try {
        const article = await this.readArticleByPath(join(this.articlesDir, file));
        if (article) {
          summaries.push(toSummary(article));
        }
      } catch (err) {
        console.warn(`[storage] skipping unreadable article file "${file}":`, err);
      }
    }

    summaries.sort((a, b) => {
      const updatedDiff = b.updatedAt.localeCompare(a.updatedAt);
      if (updatedDiff !== 0) return updatedDiff;
      const createdDiff = b.createdAt.localeCompare(a.createdAt);
      if (createdDiff !== 0) return createdDiff;
      return a.id.localeCompare(b.id);
    });

    return summaries;
  }

  private async readArticleByPath(filePath: string): Promise<Article | null> {
    try {
      const raw = await readFile(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as unknown;
      if (typeof parsed !== 'object' || parsed === null) {
        throw new SyntaxError('Malformed article record');
      }
      const record = parsed as Record<string, unknown>;
      const validParagraphs =
        Array.isArray(record.paragraphs) &&
        record.paragraphs.every(
          (paragraph) =>
            Array.isArray(paragraph) &&
            paragraph.every(
              (sentence) =>
                typeof sentence === 'object' &&
                sentence !== null &&
                typeof (sentence as ArticleSentence).id === 'string' &&
                typeof (sentence as ArticleSentence).text === 'string',
            ),
        );
      if (
        typeof record.id !== 'string' ||
        typeof record.title !== 'string' ||
        typeof record.createdAt !== 'string' ||
        typeof record.updatedAt !== 'string' ||
        !validParagraphs
      ) {
        throw new SyntaxError('Malformed article record');
      }
      const article = parsed as Article;
      if (
        typeof article.translations !== 'object' ||
        article.translations === null ||
        Array.isArray(article.translations)
      ) {
        article.translations = {};
      }
      if (
        article.referenceTranslations !== undefined &&
        (typeof article.referenceTranslations !== 'object' ||
          article.referenceTranslations === null ||
          Array.isArray(article.referenceTranslations))
      ) {
        delete article.referenceTranslations;
      }
      if (
        article.backTranslations !== undefined &&
        (typeof article.backTranslations !== 'object' ||
          article.backTranslations === null ||
          Array.isArray(article.backTranslations))
      ) {
        delete article.backTranslations;
      }
      const remoteSource = parseRemoteSourceMeta(article.remoteSource);
      if (remoteSource) {
        article.remoteSource = remoteSource;
      } else {
        delete article.remoteSource;
      }
      return article;
    } catch (err) {
      if (isNodeError(err, 'ENOENT')) {
        return null;
      }
      if (err instanceof SyntaxError) {
        throw new StorageError('Article data file is corrupt', 500);
      }
      throw err;
    }
  }

  async getArticle(id: string): Promise<Article | null> {
    await this.init();
    const filePath = this.resolveArticlePath(id);
    return this.readArticleByPath(filePath);
  }

  async createArticle(input: CreateArticleRequest): Promise<Article> {
    await this.init();

    if (typeof input.content !== 'string' || !input.content.trim()) {
      throw new StorageError('Article content must not be empty', 400);
    }

    if (input.title !== undefined && typeof input.title !== 'string') {
      throw new StorageError('Article title must be a string', 400);
    }

    const segmented = segmentArticleText(input.content, input.title);
    if (segmented.paragraphs.length === 0) {
      throw new StorageError('Article content contains no sentences', 400);
    }

    const now = new Date().toISOString();
    const id = generateArticleId(segmented.title);
    const article: Article = {
      id,
      title: segmented.title,
      paragraphs: toParagraphSentences(segmented.paragraphs),
      translations: {},
      createdAt: now,
      updatedAt: now,
    };

    await this.writeArticleAtomic(article);
    return article;
  }

  async patchTranslations(
    id: string,
    translationsPatch: Record<string, string>,
  ): Promise<PatchTranslationsResponse | null> {
    await this.init();
    const validId = validateArticleId(id);

    if (
      typeof translationsPatch !== 'object' ||
      translationsPatch === null ||
      Array.isArray(translationsPatch)
    ) {
      throw new StorageError('translations must be a key-value object', 400);
    }

    for (const [key, value] of Object.entries(translationsPatch)) {
      if (typeof key !== 'string' || typeof value !== 'string') {
        throw new StorageError('Translation entries must be string pairs', 400);
      }
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw new StorageError('Invalid translation key', 400);
      }
    }

    return this.withArticleLock(validId, async () => {
      const filePath = this.resolveArticlePath(validId);
      const existing = await this.readArticleByPath(filePath);
      if (!existing) {
        return null;
      }

      const nextTranslations: Record<string, string> = { ...existing.translations };
      for (const [sentenceId, text] of Object.entries(translationsPatch)) {
        if (text.trim().length === 0) {
          delete nextTranslations[sentenceId];
        } else {
          nextTranslations[sentenceId] = text;
        }
      }

      const updatedAt = new Date().toISOString();
      const updatedArticle: Article = {
        ...existing,
        translations: nextTranslations,
        updatedAt,
      };

      await this.writeArticleAtomic(updatedArticle);

      const { translatedCount } = countArticleStats(updatedArticle);
      return { updatedAt, translatedCount };
    });
  }

  async patchBackTranslations(
    id: string,
    backTranslationsPatch: Record<string, string>,
  ): Promise<PatchBackTranslationsResponse | null> {
    await this.init();
    const validId = validateArticleId(id);

    if (
      typeof backTranslationsPatch !== 'object' ||
      backTranslationsPatch === null ||
      Array.isArray(backTranslationsPatch)
    ) {
      throw new StorageError('backTranslations must be a key-value object', 400);
    }

    for (const [key, value] of Object.entries(backTranslationsPatch)) {
      if (typeof key !== 'string' || typeof value !== 'string') {
        throw new StorageError('Back-translation entries must be string pairs', 400);
      }
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw new StorageError('Invalid back-translation key', 400);
      }
    }

    return this.withArticleLock(validId, async () => {
      const filePath = this.resolveArticlePath(validId);
      const existing = await this.readArticleByPath(filePath);
      if (!existing) {
        return null;
      }

      const knownIds = collectSentenceIds(existing.paragraphs);
      for (const sentenceId of Object.keys(backTranslationsPatch)) {
        if (!knownIds.has(sentenceId)) {
          throw new StorageError('Unknown sentence ID', 400);
        }
      }

      const nextBackTranslations: Record<string, string> = {
        ...(existing.backTranslations ?? {}),
      };
      for (const [sentenceId, text] of Object.entries(backTranslationsPatch)) {
        if (text.trim().length === 0) {
          delete nextBackTranslations[sentenceId];
        } else {
          nextBackTranslations[sentenceId] = text;
        }
      }

      const updatedAt = new Date().toISOString();
      const updatedArticle: Article = {
        ...existing,
        translations: existing.translations,
        updatedAt,
      };
      if (Object.keys(nextBackTranslations).length > 0) {
        updatedArticle.backTranslations = nextBackTranslations;
      } else {
        delete updatedArticle.backTranslations;
      }

      await this.writeArticleAtomic(updatedArticle);

      const { reviewedCount } = countReviewStats(
        updatedArticle.paragraphs,
        updatedArticle.translations,
        updatedArticle.backTranslations,
        updatedArticle.referenceTranslations,
      );
      return { updatedAt, reviewedCount };
    });
  }

  async editSentences(
    id: string,
    request: SentenceEditRequest,
  ): Promise<SentenceEditResponse | null> {
    await this.init();
    const validId = validateArticleId(id);

    if (typeof request !== 'object' || request === null || Array.isArray(request)) {
      throw new StorageError('Request body must be a JSON object', 400);
    }
    if (
      request.action !== 'merge' &&
      request.action !== 'split' &&
      request.action !== 'restore'
    ) {
      throw new StorageError('action must be "merge", "split", or "restore"', 400);
    }
    if (request.action !== 'restore') {
      if (typeof request.sentenceId !== 'string' || !request.sentenceId.trim()) {
        throw new StorageError('sentenceId must be a non-empty string', 400);
      }
      if (
        request.action === 'merge' &&
        request.withSentenceId !== undefined &&
        typeof request.withSentenceId !== 'string'
      ) {
        throw new StorageError('withSentenceId must be a string', 400);
      }
      if (request.action === 'split' && typeof request.offset !== 'number') {
        throw new StorageError('offset must be a number', 400);
      }
    }

    return this.withArticleLock(validId, async () => {
      const filePath = this.resolveArticlePath(validId);
      const existing = await this.readArticleByPath(filePath);
      if (!existing) {
        return null;
      }

      try {
        const edited =
          request.action === 'merge'
            ? mergeAdjacentSentences(
                existing,
                request.sentenceId,
                request.withSentenceId,
              )
            : request.action === 'split'
              ? splitSentenceAtOffset(existing, request.sentenceId, request.offset)
              : restoreArticleSentences(existing, {
                  paragraphs: request.paragraphs,
                  translations: request.translations,
                  referenceTranslations: request.referenceTranslations,
                  backTranslations: request.backTranslations,
                  activeId: request.activeId,
                });

        const updatedAt = new Date().toISOString();
        const updatedArticle: Article = {
          ...existing,
          paragraphs: edited.paragraphs,
          translations: edited.translations,
          updatedAt,
        };
        if (Object.keys(edited.referenceTranslations).length > 0) {
          updatedArticle.referenceTranslations = edited.referenceTranslations;
        } else {
          delete updatedArticle.referenceTranslations;
        }
        if (Object.keys(edited.backTranslations).length > 0) {
          updatedArticle.backTranslations = edited.backTranslations;
        } else {
          delete updatedArticle.backTranslations;
        }

        await this.writeArticleAtomic(updatedArticle);
        return { article: updatedArticle, activeId: edited.activeId };
      } catch (err) {
        if (err instanceof SentenceEditError) {
          throw new StorageError(err.message, err.statusCode);
        }
        throw err;
      }
    });
  }

  async findArticleByRemoteSource(
    repo: string,
    remoteId: string,
  ): Promise<Article | null> {
    await this.init();
    const summaries = await this.listArticles();
    for (const summary of summaries) {
      const meta = summary.remoteSource;
      if (
        meta?.provider === 'github' &&
        meta.repo.toLowerCase() === repo.toLowerCase() &&
        meta.remoteId === remoteId
      ) {
        return this.getArticle(summary.id);
      }
    }
    return null;
  }

  async saveImportedArticle(article: Article): Promise<Article> {
    await this.init();
    validateArticleId(article.id);
    if (!parseRemoteSourceMeta(article.remoteSource)) {
      throw new StorageError('Imported article is missing GitHub provenance', 400);
    }
    await this.writeArticleAtomic(article);
    return article;
  }

  async replaceImportedArticle(article: Article): Promise<Article> {
    await this.init();
    const validId = validateArticleId(article.id);
    const remoteSource = parseRemoteSourceMeta(article.remoteSource);
    if (!remoteSource) {
      throw new StorageError('Imported article is missing GitHub provenance', 400);
    }

    return this.withArticleLock(validId, async () => {
      const existing = await this.getArticle(validId);
      if (!existing) {
        throw new StorageError('Article not found', 404);
      }
      const next: Article = {
        ...article,
        id: validId,
        remoteSource,
        createdAt: existing.createdAt,
      };
      await this.writeArticleAtomic(next);
      return next;
    });
  }

  async allocateUniqueArticleId(title: string, preferredId?: string): Promise<string> {
    await this.init();
    if (preferredId && ARTICLE_ID_RE.test(preferredId)) {
      const existing = await this.getArticle(preferredId);
      if (!existing) return preferredId;
    }
    for (let attempt = 0; attempt < 8; attempt++) {
      const id = generateArticleId(title);
      const existing = await this.getArticle(id);
      if (!existing) return id;
    }
    return generateArticleId(`${title}-${Date.now()}`);
  }

  async deleteArticle(id: string): Promise<boolean> {
    await this.init();
    const validId = validateArticleId(id);

    return this.withArticleLock(validId, async () => {
      const filePath = this.resolveArticlePath(validId);
      try {
        await unlink(filePath);
        return true;
      } catch (err) {
        if (isNodeError(err, 'ENOENT')) {
          return false;
        }
        throw err;
      }
    });
  }
}
