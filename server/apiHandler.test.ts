import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiHandler } from './apiHandler.ts';
import { ArticleStorage, SAMPLE_ARTICLE_ID } from './storage.ts';

describe('API Handler', () => {
  let tempDir: string;
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'slow-reading-api-'));
    const storage = new ArticleStorage({
      articlesDir: join(tempDir, 'articles'),
      sampleFilePath: resolve(process.cwd(), 'server', 'seed', 'sample.txt'),
    });
    const handler = createApiHandler(storage);

    server = createServer((req, res) => {
      void handler(req, res).then((handled) => {
        if (!handled) {
          res.statusCode = 404;
          res.end('Not handled');
        }
      });
    });

    await new Promise<void>((resolveListen) => {
      server.listen(0, '127.0.0.1', () => resolveListen());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    await rm(tempDir, { recursive: true, force: true });
  });

  it('supports full article lifecycle over REST endpoints', async () => {
    // GET /api/articles -> seeded sample
    const listRes = await fetch(`${baseUrl}/api/articles`);
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      articles: Array<{ id: string; sentenceCount: number; translatedCount: number }>;
    };
    expect(listJson.articles).toHaveLength(1);
    expect(listJson.articles[0].id).toBe(SAMPLE_ARTICLE_ID);
    expect(listJson.articles[0].sentenceCount).toBe(20);

    // GET /api/articles/:id
    const getRes = await fetch(`${baseUrl}/api/articles/${SAMPLE_ARTICLE_ID}`);
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as { article: { id: string; paragraphs: unknown[] } };
    expect(getJson.article.id).toBe(SAMPLE_ARTICLE_ID);
    expect(getJson.article.paragraphs).toHaveLength(5);

    // POST /api/articles
    const createRes = await fetch(`${baseUrl}/api/articles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'API Created Article',
        content: 'Dr. Smith visited the U.S. today. Everything went well.',
      }),
    });
    expect(createRes.status).toBe(201);
    const createJson = (await createRes.json()) as {
      article: { id: string; paragraphs: Array<Array<{ id: string; text: string }>> };
    };
    const createdId = createJson.article.id;
    expect(createJson.article.paragraphs[0]).toHaveLength(2);

    // PATCH /api/articles/:id/translations
    const patchRes = await fetch(`${baseUrl}/api/articles/${createdId}/translations`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        translations: { 'p0-s0': '史密斯博士今天访问了美国。' },
      }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as {
      updatedAt: string;
      translatedCount: number;
    };
    expect(patchJson.translatedCount).toBe(1);
    expect(typeof patchJson.updatedAt).toBe('string');

    // DELETE /api/articles/:id
    const deleteRes = await fetch(`${baseUrl}/api/articles/${createdId}`, {
      method: 'DELETE',
    });
    expect(deleteRes.status).toBe(200);
    expect(await deleteRes.json()).toEqual({ ok: true });

    // Confirm 404 after delete
    const afterDeleteRes = await fetch(`${baseUrl}/api/articles/${createdId}`);
    expect(afterDeleteRes.status).toBe(404);
  });

  it('rejects invalid IDs with 400', async () => {
    const res = await fetch(`${baseUrl}/api/articles/..%2Fsecret`);
    expect(res.status).toBe(400);
  });
});
