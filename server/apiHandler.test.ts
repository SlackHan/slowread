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

  it('merges and splits sentences over REST and rejects invalid edit requests', async () => {
    const createRes = await fetch(`${baseUrl}/api/articles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Sentence Edit API',
        content: 'Alpha sentence. Beta sentence.\n\nGamma sentence.',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      article: { id: string };
    };
    const articleId = created.article.id;

    const patchRes = await fetch(`${baseUrl}/api/articles/${articleId}/translations`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        translations: { 'p0-s0': '阿尔法。', 'p0-s1': '贝塔。' },
      }),
    });
    expect(patchRes.status).toBe(200);

    const mergeRes = await fetch(`${baseUrl}/api/articles/${articleId}/sentences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'merge', sentenceId: 'p0-s0' }),
    });
    expect(mergeRes.status).toBe(200);
    const mergeJson = (await mergeRes.json()) as {
      activeId: string;
      article: {
        paragraphs: Array<Array<{ id: string; text: string }>>;
        translations: Record<string, string>;
      };
    };
    expect(mergeJson.activeId).toBe('p0-s0');
    expect(mergeJson.article.paragraphs[0]).toEqual([
      { id: 'p0-s0', text: 'Alpha sentence. Beta sentence.' },
    ]);
    expect(mergeJson.article.translations).toEqual({ 'p0-s0': '阿尔法。贝塔。' });

    const splitRes = await fetch(`${baseUrl}/api/articles/${articleId}/sentences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'split', sentenceId: 'p0-s0', offset: 15 }),
    });
    expect(splitRes.status).toBe(200);
    const splitJson = (await splitRes.json()) as {
      article: { paragraphs: Array<Array<{ text: string }>> };
    };
    expect(splitJson.article.paragraphs[0].map((sentence) => sentence.text)).toEqual([
      'Alpha sentence.',
      'Beta sentence.',
    ]);

    const reloadRes = await fetch(`${baseUrl}/api/articles/${articleId}`);
    const reloadJson = (await reloadRes.json()) as {
      article: { paragraphs: Array<Array<{ text: string }>>; translations: Record<string, string> };
    };
    expect(reloadJson.article.paragraphs[0]).toHaveLength(2);
    expect(reloadJson.article.translations['p0-s0']).toBe('阿尔法。贝塔。');

    const crossRes = await fetch(`${baseUrl}/api/articles/${articleId}/sentences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'merge',
        sentenceId: 'p0-s1',
        withSentenceId: 'p1-s0',
      }),
    });
    expect(crossRes.status).toBe(400);

    const badOffsetRes = await fetch(`${baseUrl}/api/articles/${articleId}/sentences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'split', sentenceId: 'p0-s0', offset: 0 }),
    });
    expect(badOffsetRes.status).toBe(400);

    const missingSentenceRes = await fetch(`${baseUrl}/api/articles/${articleId}/sentences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'merge', sentenceId: 'p9-s0' }),
    });
    expect(missingSentenceRes.status).toBe(404);

    const missingArticleRes = await fetch(`${baseUrl}/api/articles/does-not-exist/sentences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'merge', sentenceId: 'p0-s0' }),
    });
    expect(missingArticleRes.status).toBe(404);

    const badBodyRes = await fetch(`${baseUrl}/api/articles/${articleId}/sentences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'explode', sentenceId: 'p0-s0' }),
    });
    expect(badBodyRes.status).toBe(400);

    // Restore round-trip recovers separate translations after merge
    const beforeMergeRes = await fetch(`${baseUrl}/api/articles/${articleId}`);
    const beforeMergeJson = (await beforeMergeRes.json()) as {
      article: {
        paragraphs: Array<Array<{ id: string; text: string }>>;
        translations: Record<string, string>;
        backTranslations?: Record<string, string>;
      };
    };
    const restoreRes = await fetch(`${baseUrl}/api/articles/${articleId}/sentences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'restore',
        paragraphs: beforeMergeJson.article.paragraphs,
        translations: { 'p0-s0': '阿尔法。', 'p0-s1': '贝塔。' },
        backTranslations: { 'p0-s0': 'Alpha.' },
        activeId: 'p0-s1',
      }),
    });
    expect(restoreRes.status).toBe(200);
    const restoreJson = (await restoreRes.json()) as {
      article: {
        paragraphs: Array<Array<{ id: string; text: string }>>;
        translations: Record<string, string>;
        backTranslations?: Record<string, string>;
      };
      activeId: string;
    };
    expect(restoreJson.activeId).toBe('p0-s1');
    expect(restoreJson.article.translations).toEqual({
      'p0-s0': '阿尔法。',
      'p0-s1': '贝塔。',
    });
    expect(restoreJson.article.backTranslations).toEqual({ 'p0-s0': 'Alpha.' });

    const tamperedRestoreRes = await fetch(`${baseUrl}/api/articles/${articleId}/sentences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'restore',
        paragraphs: [[{ id: 'p0-s0', text: 'Rewritten.' }], [{ id: 'p1-s0', text: 'Gamma sentence.' }]],
        translations: {},
        activeId: 'p0-s0',
      }),
    });
    expect(tamperedRestoreRes.status).toBe(400);

    const methodRes = await fetch(`${baseUrl}/api/articles/${articleId}/sentences`, {
      method: 'PATCH',
    });
    expect(methodRes.status).toBe(405);
  });

  it('persists back-translations over REST without touching Chinese translations', async () => {
    const createRes = await fetch(`${baseUrl}/api/articles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Review API',
        content: 'Alpha sentence. Beta sentence.',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { article: { id: string } };
    const articleId = created.article.id;

    const translateRes = await fetch(`${baseUrl}/api/articles/${articleId}/translations`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        translations: { 'p0-s0': '阿尔法。', 'p0-s1': '贝塔。' },
      }),
    });
    expect(translateRes.status).toBe(200);

    const patchRes = await fetch(`${baseUrl}/api/articles/${articleId}/back-translations`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        backTranslations: { 'p0-s0': 'Alpha sentence.', 'p0-s1': 'Beta sentence.' },
      }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as {
      updatedAt: string;
      reviewedCount: number;
    };
    expect(patchJson.reviewedCount).toBe(2);

    const clearRes = await fetch(`${baseUrl}/api/articles/${articleId}/back-translations`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backTranslations: { 'p0-s1': '  ' } }),
    });
    expect(clearRes.status).toBe(200);
    expect(((await clearRes.json()) as { reviewedCount: number }).reviewedCount).toBe(1);

    const reloadRes = await fetch(`${baseUrl}/api/articles/${articleId}`);
    const reloadJson = (await reloadRes.json()) as {
      article: {
        translations: Record<string, string>;
        backTranslations?: Record<string, string>;
      };
    };
    expect(reloadJson.article.translations).toEqual({
      'p0-s0': '阿尔法。',
      'p0-s1': '贝塔。',
    });
    expect(reloadJson.article.backTranslations).toEqual({ 'p0-s0': 'Alpha sentence.' });

    const unknownRes = await fetch(`${baseUrl}/api/articles/${articleId}/back-translations`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backTranslations: { 'p9-s0': 'Nope.' } }),
    });
    expect(unknownRes.status).toBe(400);

    const badValueRes = await fetch(`${baseUrl}/api/articles/${articleId}/back-translations`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backTranslations: { 'p0-s0': 9 } }),
    });
    expect(badValueRes.status).toBe(400);

    const arrayRes = await fetch(`${baseUrl}/api/articles/${articleId}/back-translations`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: '[]',
    });
    expect(arrayRes.status).toBe(400);

    const missingRes = await fetch(`${baseUrl}/api/articles/does-not-exist/back-translations`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backTranslations: { 'p0-s0': 'Hello.' } }),
    });
    expect(missingRes.status).toBe(404);

    const methodRes = await fetch(`${baseUrl}/api/articles/${articleId}/back-translations`, {
      method: 'POST',
    });
    expect(methodRes.status).toBe(405);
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
