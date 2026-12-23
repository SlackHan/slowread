import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiHandler } from './apiHandler.ts';
import { LocalDictionary } from './dictionary.ts';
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
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('handles malformed JSON, non-object bodies, invalid types, and malformed percent-encoding with 400', async () => {
    const badJsonRes = await fetch(`${baseUrl}/api/articles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad json',
    });
    expect(badJsonRes.status).toBe(400);

    const nullBodyRes = await fetch(`${baseUrl}/api/articles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'null',
    });
    expect(nullBodyRes.status).toBe(400);

    const arrayPatchRes = await fetch(`${baseUrl}/api/articles/${SAMPLE_ARTICLE_ID}/translations`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: '[]',
    });
    expect(arrayPatchRes.status).toBe(400);

    const badTitleRes = await fetch(`${baseUrl}/api/articles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 123, content: 'Hello world.' }),
    });
    expect(badTitleRes.status).toBe(400);

    const badContentRes = await fetch(`${baseUrl}/api/articles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: ['not', 'a', 'string'] }),
    });
    expect(badContentRes.status).toBe(400);

    const badPatchValueRes = await fetch(`${baseUrl}/api/articles/${SAMPLE_ARTICLE_ID}/translations`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ translations: { 'p0-s0': 99 } }),
    });
    expect(badPatchValueRes.status).toBe(400);

    const badEncodingRes = await fetch(`${baseUrl}/api/articles/%E0%A4%A`);
    expect(badEncodingRes.status).toBe(400);
  });

  it('clears translations when patched with empty or whitespace strings and returns 404/405/413/500 cleanly', async () => {
    // Save then clear translation
    const addRes = await fetch(`${baseUrl}/api/articles/${SAMPLE_ARTICLE_ID}/translations`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ translations: { 'p0-s0': '测试译文' } }),
    });
    expect(addRes.status).toBe(200);
    expect(((await addRes.json()) as { translatedCount: number }).translatedCount).toBe(1);

    const clearRes = await fetch(`${baseUrl}/api/articles/${SAMPLE_ARTICLE_ID}/translations`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ translations: { 'p0-s0': '   ' } }),
    });
    expect(clearRes.status).toBe(200);
    expect(((await clearRes.json()) as { translatedCount: number }).translatedCount).toBe(0);

    // 404 for missing article
    const missingRes = await fetch(`${baseUrl}/api/articles/does-not-exist`);
    expect(missingRes.status).toBe(404);

    // 405 for unsupported method
    const methodRes = await fetch(`${baseUrl}/api/articles/${SAMPLE_ARTICLE_ID}`, {
      method: 'POST',
    });
    expect(methodRes.status).toBe(405);

    // 413 for oversized body (> 5 MiB)
    const oversized = JSON.stringify({ content: 'a'.repeat(5 * 1024 * 1024 + 1024) });
    const tooLargeRes = await fetch(`${baseUrl}/api/articles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversized,
    });
    expect(tooLargeRes.status).toBe(413);

    // 500 clean JSON error for corrupt article file
    await writeFile(join(tempDir, 'articles', 'broken-file.json'), '{oops', 'utf-8');
    const corruptRes = await fetch(`${baseUrl}/api/articles/broken-file`);
    expect(corruptRes.status).toBe(500);
    expect(await corruptRes.json()).toEqual({ error: 'Article data file is corrupt' });
  });

  it('serves GET /api/dict validation and missing-dictionary errors cleanly', async () => {
    // Missing query parameter -> 400
    const emptyRes = await fetch(`${baseUrl}/api/dict`);
    expect(emptyRes.status).toBe(400);

    // Unsupported method -> 405
    const methodRes = await fetch(`${baseUrl}/api/dict?q=hello`, { method: 'POST' });
    expect(methodRes.status).toBe(405);

    // Isolated server pointing to missing DB -> 503
    const missingDict = new LocalDictionary({ dbPath: join(tempDir, 'no-dict.db') });
    const storage = new ArticleStorage({
      articlesDir: join(tempDir, 'articles2'),
      sampleFilePath: resolve(process.cwd(), 'server', 'seed', 'sample.txt'),
    });
    const handler = createApiHandler(storage, missingDict);
    const dictServer = createServer((req, res) => {
      void handler(req, res).then((handled) => {
        if (!handled) {
          res.statusCode = 404;
          res.end();
        }
      });
    });
    await new Promise<void>((resolveListen) => dictServer.listen(0, '127.0.0.1', () => resolveListen()));
    try {
      const addr = dictServer.address() as AddressInfo;
      const res503 = await fetch(`http://127.0.0.1:${addr.port}/api/dict?q=ephemeral`);
      expect(res503.status).toBe(503);
    } finally {
      await new Promise<void>((resolveClose) => dictServer.close(() => resolveClose()));
      missingDict.close();
    }
  });
});
