import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SentenceEditRequest } from '../src/types/article.ts';
import { DictionaryError, LocalDictionary, normalizeQuery } from './dictionary.ts';
import { GithubLibrary, GithubLibraryError } from './githubLibrary.ts';
import { ArticleStorage, StorageError } from './storage.ts';

const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MiB

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (statusCode === 413) {
    res.setHeader('Connection', 'close');
  }
  res.end(payload);
}

function redactSecret(text: string, secret: string | undefined): string {
  if (!secret) return text;
  return text.split(secret).join('[redacted]');
}

function redactUnknown(value: unknown, secret: string | undefined): unknown {
  if (!secret) return value;
  if (typeof value === 'string') return redactSecret(value, secret);
  if (value instanceof Error) {
    const copy = new Error(redactSecret(value.message, secret));
    copy.name = value.name;
    if (value.stack) copy.stack = redactSecret(value.stack, secret);
    return copy;
  }
  try {
    return redactSecret(JSON.stringify(value), secret);
  } catch {
    return '[unserializable error]';
  }
}

function asJsonObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new StorageError('Request body must be a JSON object', 400);
  }
  return value as Record<string, unknown>;
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new StorageError('Request body too large', 413);
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) {
    return {};
  }

  try {
    return JSON.parse(raw);
  } catch {
    throw new StorageError('Invalid JSON body', 400);
  }
}

export type ApiRequestHandler = (
  req: IncomingMessage,
  res: ServerResponse,
) => Promise<boolean>;

export function createApiHandler(
  storage: ArticleStorage,
  dictionary: LocalDictionary = new LocalDictionary(),
  githubLibrary: GithubLibrary = new GithubLibrary({ storage }),
): ApiRequestHandler {
  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const rawUrl = req.url ?? '/';
    let url: URL;
    try {
      url = new URL(rawUrl, 'http://localhost');
    } catch {
      sendJson(res, 400, { error: 'Malformed URL' });
      return true;
    }
    const pathname = url.pathname;

    if (pathname !== '/api' && !pathname.startsWith('/api/')) {
      return false;
    }

    const method = (req.method ?? 'GET').toUpperCase();

    try {
      // GET /api/dict?q=<word>
      if (pathname === '/api/dict') {
        if (method !== 'GET') {
          sendJson(res, 405, { error: 'Method not allowed' });
          return true;
        }
        const rawQuery = url.searchParams.get('q') ?? '';
        const query = normalizeQuery(rawQuery);
        if (!query) {
          sendJson(res, 400, { error: 'Query parameter "q" is required' });
          return true;
        }
        const entry = dictionary.lookup(query);
        sendJson(res, 200, { query, entry });
        return true;
      }

      // GET/PUT /api/github-library/config
      if (pathname === '/api/github-library/config') {
        if (method === 'GET') {
          const config = await githubLibrary.getPublicConfig();
          sendJson(res, 200, config);
          return true;
        }
        if (method === 'PUT') {
          const body = asJsonObject(await readJsonBody(req));
          const config = await githubLibrary.updateConfig({
            repo: body.repo as string,
            token: body.token as string | undefined,
            clearToken: body.clearToken as boolean | undefined,
          });
          sendJson(res, 200, config);
          return true;
        }
        sendJson(res, 405, { error: 'Method not allowed' });
        return true;
      }

      // GET /api/github-library/index
      if (pathname === '/api/github-library/index') {
        if (method !== 'GET') {
          sendJson(res, 405, { error: 'Method not allowed' });
          return true;
        }
        const index = await githubLibrary.fetchIndex();
        sendJson(res, 200, index);
        return true;
      }

      // POST /api/github-library/import
      if (pathname === '/api/github-library/import') {
        if (method !== 'POST') {
          sendJson(res, 405, { error: 'Method not allowed' });
          return true;
        }
        const body = asJsonObject(await readJsonBody(req));
        if (typeof body.id !== 'string') {
          sendJson(res, 400, { error: '文章 ID 无效' });
          return true;
        }
        if (typeof body.repo !== 'string') {
          sendJson(res, 400, { error: '仓库名格式无效，请使用 owner/repo' });
          return true;
        }
        const article = await githubLibrary.importArticle(
          body.id,
          typeof body.updatedAt === 'string' ? body.updatedAt : undefined,
          body.repo,
        );
        sendJson(res, 201, { article });
        return true;
      }

      // POST /api/github-library/update
      if (pathname === '/api/github-library/update') {
        if (method !== 'POST') {
          sendJson(res, 405, { error: 'Method not allowed' });
          return true;
        }
        const body = asJsonObject(await readJsonBody(req));
        if (typeof body.id !== 'string') {
          sendJson(res, 400, { error: '文章 ID 无效' });
          return true;
        }
        if (typeof body.repo !== 'string') {
          sendJson(res, 400, { error: '仓库名格式无效，请使用 owner/repo' });
          return true;
        }
        const article = await githubLibrary.updateArticle(
          body.id,
          typeof body.updatedAt === 'string' ? body.updatedAt : undefined,
          body.repo,
        );
        sendJson(res, 200, { article });
        return true;
      }

      // GET /api/articles | POST /api/articles
      if (pathname === '/api/articles') {
        if (method === 'GET') {
          const articles = await storage.listArticles();
          sendJson(res, 200, { articles });
          return true;
        }
        if (method === 'POST') {
          const body = asJsonObject(await readJsonBody(req));
          const article = await storage.createArticle({
            title: body.title as string | undefined,
            content: body.content as string,
          });
          sendJson(res, 201, { article });
          return true;
        }
        sendJson(res, 405, { error: 'Method not allowed' });
        return true;
      }

      // POST /api/articles/:id/sentences
      const sentenceMatch = pathname.match(/^\/api\/articles\/([^/]+)\/sentences$/);
      if (sentenceMatch) {
        if (method !== 'POST') {
          sendJson(res, 405, { error: 'Method not allowed' });
          return true;
        }
        const id = decodeURIComponent(sentenceMatch[1]);
        const body = asJsonObject(await readJsonBody(req));
        const result = await storage.editSentences(
          id,
          body as unknown as SentenceEditRequest,
        );
        if (!result) {
          sendJson(res, 404, { error: 'Article not found' });
          return true;
        }
        sendJson(res, 200, result);
        return true;
      }

      // PATCH /api/articles/:id/back-translations
      const backPatchMatch = pathname.match(
        /^\/api\/articles\/([^/]+)\/back-translations$/,
      );
      if (backPatchMatch) {
        if (method !== 'PATCH') {
          sendJson(res, 405, { error: 'Method not allowed' });
          return true;
        }
        const id = decodeURIComponent(backPatchMatch[1]);
        const body = asJsonObject(await readJsonBody(req));
        const result = await storage.patchBackTranslations(
          id,
          body.backTranslations as Record<string, string>,
        );
        if (!result) {
          sendJson(res, 404, { error: 'Article not found' });
          return true;
        }
        sendJson(res, 200, result);
        return true;
      }

      // PATCH /api/articles/:id/translations
      const patchMatch = pathname.match(/^\/api\/articles\/([^/]+)\/translations$/);
      if (patchMatch) {
        if (method !== 'PATCH') {
          sendJson(res, 405, { error: 'Method not allowed' });
          return true;
        }
        const id = decodeURIComponent(patchMatch[1]);
        const body = asJsonObject(await readJsonBody(req));
        const result = await storage.patchTranslations(
          id,
          body.translations as Record<string, string>,
        );
        if (!result) {
          sendJson(res, 404, { error: 'Article not found' });
          return true;
        }
        sendJson(res, 200, result);
        return true;
      }

      // GET /api/articles/:id | DELETE /api/articles/:id
      const articleMatch = pathname.match(/^\/api\/articles\/([^/]+)$/);
      if (articleMatch) {
        const id = decodeURIComponent(articleMatch[1]);
        if (method === 'GET') {
          const article = await storage.getArticle(id);
          if (!article) {
            sendJson(res, 404, { error: 'Article not found' });
            return true;
          }
          sendJson(res, 200, { article });
          return true;
        }
        if (method === 'DELETE') {
          const deleted = await storage.deleteArticle(id);
          if (!deleted) {
            sendJson(res, 404, { error: 'Article not found' });
            return true;
          }
          sendJson(res, 200, { ok: true });
          return true;
        }
        sendJson(res, 405, { error: 'Method not allowed' });
        return true;
      }

      sendJson(res, 404, { error: 'Not found' });
      return true;
    } catch (err) {
      if (err instanceof StorageError) {
        sendJson(res, err.statusCode, { error: err.message });
        return true;
      }
      if (err instanceof DictionaryError) {
        sendJson(res, err.statusCode, { error: err.message });
        return true;
      }
      if (err instanceof GithubLibraryError) {
        sendJson(res, err.statusCode, { error: err.message });
        return true;
      }
      if (err instanceof URIError) {
        sendJson(res, 400, { error: 'Malformed URL' });
        return true;
      }
      const token = await githubLibrary.peekStoredToken().catch(() => undefined);
      console.error('[api] unexpected error:', redactUnknown(err, token));
      sendJson(res, 500, { error: 'Internal server error' });
      return true;
    }
  };
}
