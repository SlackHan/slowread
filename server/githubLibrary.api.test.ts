import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiHandler } from './apiHandler.ts';
import { GithubLibrary } from './githubLibrary.ts';
import { ArticleStorage } from './storage.ts';

const TOKEN = 'github_pat_secret_should_never_leak';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('GitHub library API', () => {
  let tempDir: string;
  let server: Server;
  let baseUrl: string;
  let fetchImpl: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'slow-reading-github-api-'));
    const storage = new ArticleStorage({
      articlesDir: join(tempDir, 'articles'),
      sampleFilePath: resolve(process.cwd(), 'server', 'seed', 'sample.txt'),
    });
    fetchImpl = vi.fn();
    const githubLibrary = new GithubLibrary({
      storage,
      configPath: join(tempDir, 'github-library.json'),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const handler = createApiHandler(storage, undefined, githubLibrary);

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

  it('saves and reads config without returning the token, and rejects unsafe repos', async () => {
    const initial = await fetch(`${baseUrl}/api/github-library/config`);
    expect(initial.status).toBe(200);
    expect(await initial.json()).toEqual({
      repo: 'SlackHan/slowread-library',
      hasToken: false,
    });

    const saveRes = await fetch(`${baseUrl}/api/github-library/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repo: 'SlackHan/slowread-library',
        token: TOKEN,
      }),
    });
    expect(saveRes.status).toBe(200);
    const saved = await saveRes.json();
    expect(saved).toEqual({
      repo: 'SlackHan/slowread-library',
      hasToken: true,
    });
    expect(JSON.stringify(saved)).not.toContain(TOKEN);

    const getRes = await fetch(`${baseUrl}/api/github-library/config`);
    const got = await getRes.json();
    expect(got).toEqual({
      repo: 'SlackHan/slowread-library',
      hasToken: true,
    });
    expect(JSON.stringify(got)).not.toContain(TOKEN);

    const keepRes = await fetch(`${baseUrl}/api/github-library/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repo: 'SlackHan/slowread-library', token: '' }),
    });
    expect(await keepRes.json()).toEqual({
      repo: 'SlackHan/slowread-library',
      hasToken: true,
    });

    const badRepo = await fetch(`${baseUrl}/api/github-library/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repo: '../etc/passwd' }),
    });
    expect(badRepo.status).toBe(400);
    expect(JSON.stringify(await badRepo.json())).not.toContain(TOKEN);

    const methodRes = await fetch(`${baseUrl}/api/github-library/config`, {
      method: 'POST',
    });
    expect(methodRes.status).toBe(405);
  });

  it('proxies the index, imports, updates, and maps remote errors without leaking tokens', async () => {
    await fetch(`${baseUrl}/api/github-library/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repo: 'SlackHan/slowread-library',
        token: TOKEN,
      }),
    });

    fetchImpl.mockImplementation(async (url: string) => {
      if (String(url).includes('/index.json')) {
        return jsonResponse(200, [
          {
            id: 'press-guardian-mosaic',
            title: 'Mosaic',
            source: 'The Guardian',
            category: 'press',
            sentence_count: 1,
            updated_at: '2026-12-22',
          },
        ]);
      }
      if (String(url).includes('/articles/press-guardian-mosaic.json')) {
        return jsonResponse(200, {
          id: 'press-guardian-mosaic',
          title: 'Mosaic',
          source: 'The Guardian',
          category: 'press',
          sentences: [{ en: 'A mosaic was found.', zh: '发现了一幅马赛克。' }],
        });
      }
      return jsonResponse(404, { message: TOKEN });
    });

    const indexRes = await fetch(`${baseUrl}/api/github-library/index`);
    expect(indexRes.status).toBe(200);
    const indexJson = (await indexRes.json()) as {
      items: Array<{ id: string; category: string }>;
    };
    expect(indexJson.items[0].id).toBe('press-guardian-mosaic');
    expect(JSON.stringify(indexJson)).not.toContain(TOKEN);

    const badId = await fetch(`${baseUrl}/api/github-library/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: '../secret', repo: 'SlackHan/slowread-library' }),
    });
    expect(badId.status).toBe(400);

    const importRes = await fetch(`${baseUrl}/api/github-library/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'press-guardian-mosaic',
        repo: 'SlackHan/slowread-library',
        updatedAt: '2026-12-22',
      }),
    });
    expect(importRes.status).toBe(201);
    const imported = (await importRes.json()) as {
      article: {
        id: string;
        translations: Record<string, string>;
        referenceTranslations?: Record<string, string>;
        remoteSource?: { remoteId: string };
      };
    };
    expect(imported.article.translations).toEqual({});
    expect(imported.article.referenceTranslations?.['p0-s0']).toBe('发现了一幅马赛克。');
    expect(imported.article.remoteSource?.remoteId).toBe('press-guardian-mosaic');

    const listRes = await fetch(`${baseUrl}/api/articles`);
    const listJson = (await listRes.json()) as {
      articles: Array<{ id: string; remoteSource?: { remoteId: string } }>;
    };
    expect(
      listJson.articles.some(
        (item) => item.remoteSource?.remoteId === 'press-guardian-mosaic',
      ),
    ).toBe(true);

    const dupRes = await fetch(`${baseUrl}/api/github-library/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'press-guardian-mosaic',
        repo: 'SlackHan/slowread-library',
      }),
    });
    expect(dupRes.status).toBe(409);

    fetchImpl.mockImplementation(async (url: string) => {
      if (String(url).includes('/articles/press-guardian-mosaic.json')) {
        return jsonResponse(200, {
          id: 'press-guardian-mosaic',
          title: 'Mosaic revised',
          source: 'The Guardian',
          category: 'press',
          sentences: [{ en: 'A mosaic was found.', zh: '发现了一幅马赛克。' }],
        });
      }
      return jsonResponse(404, {});
    });

    const updateRes = await fetch(`${baseUrl}/api/github-library/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'press-guardian-mosaic',
        repo: 'SlackHan/slowread-library',
        updatedAt: '2026-12-24',
      }),
    });
    expect(updateRes.status).toBe(200);
    const updated = (await updateRes.json()) as { article: { title: string } };
    expect(updated.article.title).toBe('Mosaic revised');

    const missingUpdate = await fetch(`${baseUrl}/api/github-library/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'missing-article',
        repo: 'SlackHan/slowread-library',
      }),
    });
    expect(missingUpdate.status).toBe(404);

    const mismatchedRepo = await fetch(`${baseUrl}/api/github-library/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'press-guardian-mosaic',
        repo: 'Other/library',
      }),
    });
    expect(mismatchedRepo.status).toBe(409);

    fetchImpl.mockResolvedValueOnce(jsonResponse(401, { message: TOKEN }));
    const authRes = await fetch(`${baseUrl}/api/github-library/index`);
    expect(authRes.status).toBe(401);
    const authJson = await authRes.json();
    expect(JSON.stringify(authJson)).not.toContain(TOKEN);
    expect((authJson as { error: string }).error).toContain('token');
  });
});
