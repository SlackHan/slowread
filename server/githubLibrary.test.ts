import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GithubLibrary, GithubLibraryError } from './githubLibrary.ts';
import { ArticleStorage } from './storage.ts';

const TOKEN = 'ghp_secret_token_value_do_not_leak';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('GithubLibrary', () => {
  let tempDir: string;
  let storage: ArticleStorage;
  let fetchImpl: ReturnType<typeof vi.fn>;
  let library: GithubLibrary;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'slow-reading-github-'));
    storage = new ArticleStorage({
      articlesDir: join(tempDir, 'articles'),
      sampleFilePath: resolve(process.cwd(), 'server', 'seed', 'sample.txt'),
    });
    fetchImpl = vi.fn();
    library = new GithubLibrary({
      storage,
      configPath: join(tempDir, 'github-library.json'),
      fetchImpl: fetchImpl as unknown as typeof fetch,
      timeoutMs: 40,
    });
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('returns default public config and never echoes a stored token', async () => {
    expect(await library.getPublicConfig()).toEqual({
      repo: 'SlackHan/slowread-library',
      hasToken: false,
    });

    const saved = await library.updateConfig({
      repo: 'SlackHan/slowread-library',
      token: TOKEN,
    });
    expect(saved).toEqual({
      repo: 'SlackHan/slowread-library',
      hasToken: true,
    });
    expect(JSON.stringify(saved)).not.toContain(TOKEN);

    const raw = await readFile(join(tempDir, 'github-library.json'), 'utf-8');
    expect(raw).toContain(TOKEN);

    if (process.platform !== 'win32') {
      const mode = (await stat(join(tempDir, 'github-library.json'))).mode & 0o777;
      expect(mode).toBe(0o600);
    }

    const sameRepoDifferentCase = await library.updateConfig({
      repo: 'slackhan/slowread-library',
    });
    expect(sameRepoDifferentCase).toEqual({
      repo: 'slackhan/slowread-library',
      hasToken: true,
    });

    const switched = await library.updateConfig({ repo: 'Other/library' });
    expect(switched).toEqual({ repo: 'Other/library', hasToken: false });

    const cleared = await library.updateConfig({
      repo: 'Other/library',
      clearToken: true,
    });
    expect(cleared).toEqual({ repo: 'Other/library', hasToken: false });
  });

  it('rejects unsafe repo slugs and remote IDs', async () => {
    await expect(library.updateConfig({ repo: '../etc/passwd' })).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(library.updateConfig({ repo: 'foo/bar/baz' })).rejects.toBeInstanceOf(
      GithubLibraryError,
    );
    await expect(library.importArticle('../secret')).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(library.importArticle('foo/bar')).rejects.toMatchObject({
      statusCode: 400,
    });
  });

  it('maps missing token, 401, 404, network, timeout, and invalid JSON without leaking the token', async () => {
    fetchImpl.mockResolvedValueOnce(jsonResponse(404, { message: 'Not Found' }));
    await expect(library.fetchIndex()).rejects.toMatchObject({
      statusCode: 404,
      message: expect.stringContaining('index.json'),
    });

    await library.updateConfig({
      repo: 'SlackHan/slowread-library',
      token: TOKEN,
    });

    fetchImpl.mockResolvedValueOnce(jsonResponse(401, { message: `bad ${TOKEN}` }));
    try {
      await library.fetchIndex();
      throw new Error('expected 401');
    } catch (err) {
      expect(err).toBeInstanceOf(GithubLibraryError);
      expect((err as GithubLibraryError).statusCode).toBe(401);
      expect((err as GithubLibraryError).message).toContain('无效或已过期');
      expect((err as GithubLibraryError).message).not.toContain(TOKEN);
    }

    fetchImpl.mockResolvedValueOnce(jsonResponse(404, { message: TOKEN }));
    try {
      await library.fetchIndex();
      throw new Error('expected 404');
    } catch (err) {
      expect((err as GithubLibraryError).message).toContain('index.json');
      expect((err as GithubLibraryError).message).not.toContain('articles/');
      expect((err as GithubLibraryError).message).not.toContain(TOKEN);
    }

    fetchImpl.mockResolvedValueOnce(jsonResponse(404, { message: TOKEN }));
    try {
      await library.importArticle(
        'exam-2025-english1-text1',
        '2026-12-23',
        'SlackHan/slowread-library',
      );
      throw new Error('expected article 404');
    } catch (err) {
      expect((err as GithubLibraryError).statusCode).toBe(404);
      expect((err as GithubLibraryError).message).toContain(
        'articles/exam-2025-english1-text1.json',
      );
      expect((err as GithubLibraryError).message).not.toContain('index.json');
      expect((err as GithubLibraryError).message).not.toContain(TOKEN);
    }

    fetchImpl.mockRejectedValueOnce(new Error(`connect failed ${TOKEN}`));
    try {
      await library.fetchIndex();
      throw new Error('expected network error');
    } catch (err) {
      expect((err as GithubLibraryError).statusCode).toBe(502);
      expect((err as GithubLibraryError).message).toContain('无法连接 GitHub');
      expect((err as GithubLibraryError).message).not.toContain(TOKEN);
    }

    fetchImpl.mockImplementationOnce(
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortError = new Error('aborted');
            abortError.name = 'AbortError';
            reject(abortError);
          });
        }),
    );
    await expect(library.fetchIndex()).rejects.toMatchObject({
      statusCode: 504,
      message: expect.stringContaining('超时'),
    });

    fetchImpl.mockResolvedValueOnce(new Response('not-json', { status: 200 }));
    await expect(library.fetchIndex()).rejects.toMatchObject({
      statusCode: 502,
      message: expect.stringContaining('JSON'),
    });
  });

  it('sends a bearer token when configured and imports then updates an article', async () => {
    await library.updateConfig({
      repo: 'SlackHan/slowread-library',
      token: TOKEN,
    });

    fetchImpl.mockImplementation(async (url: string, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
      if (String(url).endsWith('/index.json')) {
        return jsonResponse(200, [
          {
            id: 'exam-2025-english1-text1',
            title: '2025 Text 1',
            source: '考研英语一',
            category: 'exam',
            sentence_count: 2,
            updated_at: '2026-12-23',
          },
        ]);
      }
      if (String(url).endsWith('/articles/exam-2025-english1-text1.json')) {
        return jsonResponse(200, {
          id: 'exam-2025-english1-text1',
          title: '2025 Text 1',
          source: '考研英语一',
          category: 'exam',
          sentences: [
            { en: 'Hello world.', zh: '你好，世界。' },
            { en: 'Second sentence.', zh: '第二句。' },
          ],
        });
      }
      return jsonResponse(404, {});
    });

    const index = await library.fetchIndex();
    expect(index.items).toHaveLength(1);

    const imported = await library.importArticle(
      'exam-2025-english1-text1',
      '2026-12-23',
      'SlackHan/slowread-library',
    );
    expect(imported.translations).toEqual({});
    expect(imported.referenceTranslations?.['p0-s0']).toBe('你好，世界。');
    expect(imported.remoteSource?.remoteId).toBe('exam-2025-english1-text1');

    await storage.patchBackTranslations(imported.id, {
      'p0-s0': 'Hello world.',
      'p0-s1': 'Second sentence.',
    });

    await expect(
      library.importArticle(
        'exam-2025-english1-text1',
        undefined,
        'SlackHan/slowread-library',
      ),
    ).rejects.toMatchObject({
      statusCode: 409,
    });

    fetchImpl.mockImplementation(async (url: string) => {
      if (String(url).endsWith('/articles/exam-2025-english1-text1.json')) {
        return jsonResponse(200, {
          id: 'exam-2025-english1-text1',
          title: '2025 Text 1 revised',
          source: '考研英语一',
          category: 'exam',
          sentences: [
            { en: 'Hello world.', zh: '你好，世界。' },
            { en: 'Second sentence changed.', zh: '第二句已改。' },
          ],
        });
      }
      return jsonResponse(404, {});
    });

    const updated = await library.updateArticle(
      'exam-2025-english1-text1',
      '2026-12-24',
      'SlackHan/slowread-library',
    );
    expect(updated.title).toBe('2025 Text 1 revised');
    expect(updated.referenceTranslations?.['p0-s1']).toBe('第二句已改。');
    expect(updated.translations).toEqual({});
    expect(updated.backTranslations).toEqual({ 'p0-s0': 'Hello world.' });
    expect(updated.remoteSource?.updatedAt).toBe('2026-12-24');
    expect(updated.createdAt).toBe(imported.createdAt);

    const summaries = await storage.listArticles();
    const summary = summaries.find((item) => item.id === imported.id);
    expect(summary?.remoteSource?.updatedAt).toBe('2026-12-24');
  });

  it('serializes concurrent imports of the same remote article', async () => {
    await storage.init();
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolveGate) => {
      release = resolveGate;
    });

    fetchImpl.mockImplementation(async (url: string) => {
      if (String(url).endsWith('/articles/exam-2025-english1-text1.json')) {
        await gate;
        return jsonResponse(200, {
          id: 'exam-2025-english1-text1',
          title: '2025 Text 1',
          source: '考研英语一',
          category: 'exam',
          sentences: [{ en: 'Hello world.', zh: '你好，世界。' }],
        });
      }
      return jsonResponse(404, {});
    });

    const first = library.importArticle(
      'exam-2025-english1-text1',
      '2026-12-23',
      'SlackHan/slowread-library',
    );
    const second = library.importArticle(
      'exam-2025-english1-text1',
      '2026-12-23',
      'SlackHan/slowread-library',
    );
    release?.();

    const results = await Promise.allSettled([first, second]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      statusCode: 409,
    });

    const imported = (await storage.listArticles()).filter(
      (item) => item.remoteSource?.remoteId === 'exam-2025-english1-text1',
    );
    expect(imported).toHaveLength(1);
  });

  it('rejects mismatched repos, ignores invalid updatedAt, and maps 403/504/update-404', async () => {
    await library.updateConfig({
      repo: 'SlackHan/slowread-library',
      token: TOKEN,
    });

    await expect(
      library.importArticle('exam-2025-english1-text1', '2026-12-23', 'Other/library'),
    ).rejects.toMatchObject({ statusCode: 409 });

    fetchImpl.mockImplementation(async (url: string) => {
      if (String(url).endsWith('/index.json')) {
        return jsonResponse(200, [
          {
            id: 'exam-2025-english1-text1',
            title: '2025 Text 1',
            source: '考研英语一',
            category: 'exam',
            sentence_count: 1,
            updated_at: '2026-12-23',
          },
        ]);
      }
      if (String(url).endsWith('/articles/exam-2025-english1-text1.json')) {
        return jsonResponse(200, {
          id: 'exam-2025-english1-text1',
          title: '2025 Text 1',
          source: '考研英语一',
          category: 'exam',
          sentences: [{ en: 'Hello world.', zh: '你好，世界。' }],
        });
      }
      return jsonResponse(404, {});
    });

    const imported = await library.importArticle(
      'exam-2025-english1-text1',
      'not-a-date',
      'SlackHan/slowread-library',
    );
    expect(imported.remoteSource?.updatedAt).toBe('2026-12-23');

    await expect(
      library.updateArticle('missing-article', '2026-12-24', 'SlackHan/slowread-library'),
    ).rejects.toMatchObject({
      statusCode: 404,
      message: expect.stringContaining('本地尚未导入'),
    });

    fetchImpl.mockResolvedValueOnce(jsonResponse(403, { message: TOKEN }));
    await expect(library.fetchIndex()).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining('拒绝访问'),
    });

    fetchImpl.mockImplementationOnce(
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortError = new Error('aborted');
            abortError.name = 'AbortError';
            reject(abortError);
          });
        }),
    );
    await expect(library.fetchIndex()).rejects.toMatchObject({
      statusCode: 504,
    });
  });
});
