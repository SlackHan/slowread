import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ArticleStorage, SAMPLE_ARTICLE_ID, StorageError } from './storage.ts';

describe('ArticleStorage', () => {
  let tempDir: string;
  let storage: ArticleStorage;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'slow-reading-test-'));
    storage = new ArticleStorage({
      articlesDir: join(tempDir, 'articles'),
      sampleFilePath: resolve(process.cwd(), 'server', 'seed', 'sample.txt'),
    });
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('seeds sample.txt on first initialization with clean empty translations', async () => {
    const articles = await storage.listArticles();
    expect(articles).toHaveLength(1);
    expect(articles[0]).toMatchObject({
      id: SAMPLE_ARTICLE_ID,
      title: 'The Quiet Architecture of Slow Reading',
      sentenceCount: 20,
      translatedCount: 0,
    });

    const seeded = await storage.getArticle(SAMPLE_ARTICLE_ID);
    expect(seeded).not.toBeNull();
    expect(seeded?.paragraphs).toHaveLength(5);
    expect(seeded?.translations).toEqual({});

    // Ensure no leftover .tmp files exist after atomic write
    const files = await readdir(storage.articlesDir);
    expect(files).toEqual([`${SAMPLE_ARTICLE_ID}.json`]);
  });

  it('creates a new article, persists pretty-printed JSON, and sorts list by updatedAt desc', async () => {
    await storage.init();

    // Wait briefly so updatedAt is strictly newer than the seeded sample
    await new Promise((r) => setTimeout(r, 15));

    const created = await storage.createArticle({
      title: 'Test Essay',
      content: 'First sentence. Second sentence.\n\nThird sentence.',
    });

    expect(created.title).toBe('Test Essay');
    expect(created.paragraphs).toEqual([
      [
        { id: 'p0-s0', text: 'First sentence.' },
        { id: 'p0-s1', text: 'Second sentence.' },
      ],
      [{ id: 'p1-s0', text: 'Third sentence.' }],
    ]);
    expect(created.translations).toEqual({});

    const rawFile = await readFile(
      join(storage.articlesDir, `${created.id}.json`),
      'utf-8',
    );
    expect(rawFile).toContain('\n  "title": "Test Essay"');

    const summaries = await storage.listArticles();
    expect(summaries).toHaveLength(2);
    expect(summaries[0].id).toBe(created.id);
    expect(summaries[0].sentenceCount).toBe(3);
    expect(summaries[1].id).toBe(SAMPLE_ARTICLE_ID);
  });

  it('patches translations incrementally, deletes empty entries, and updates translatedCount', async () => {
    const firstPatch = await storage.patchTranslations(SAMPLE_ARTICLE_ID, {
      'p0-s0': '在一个为无摩擦滑动而设计的时代，选择慢读几乎像是一种安静的反抗。',
      'p0-s1': '每个现代界面都在低语着同样的承诺。',
    });

    expect(firstPatch).not.toBeNull();
    expect(firstPatch?.translatedCount).toBe(2);

    const secondPatch = await storage.patchTranslations(SAMPLE_ARTICLE_ID, {
      'p0-s1': '   ',
      'p0-s2': '然而，认知科学研究者们反复发出警告。',
    });

    expect(secondPatch).not.toBeNull();
    expect(secondPatch?.translatedCount).toBe(2);

    const stored = await storage.getArticle(SAMPLE_ARTICLE_ID);
    expect(stored?.translations).toEqual({
      'p0-s0': '在一个为无摩擦滑动而设计的时代，选择慢读几乎像是一种安静的反抗。',
      'p0-s2': '然而，认知科学研究者们反复发出警告。',
    });
  });

  it('deletes an article and returns false for non-existent IDs', async () => {
    await storage.init();

    const deleted = await storage.deleteArticle(SAMPLE_ARTICLE_ID);
    expect(deleted).toBe(true);

    const missing = await storage.getArticle(SAMPLE_ARTICLE_ID);
    expect(missing).toBeNull();

    const deletedAgain = await storage.deleteArticle(SAMPLE_ARTICLE_ID);
    expect(deletedAgain).toBe(false);

    // Deleting the last article in the same session must not re-seed it immediately
    const listAfterDelete = await storage.listArticles();
    expect(listAfterDelete).toEqual([]);
  });

  it('rejects path traversal and invalid article IDs', async () => {
    const badIds = [
      '../secret',
      '..\\secret',
      'foo/bar',
      'foo.json',
      '',
      'a'.repeat(65),
      'has space',
    ];

    for (const badId of badIds) {
      await expect(storage.getArticle(badId)).rejects.toThrow(StorageError);
      await expect(storage.patchTranslations(badId, { 'p0-s0': 'hi' })).rejects.toThrow(
        StorageError,
      );
      await expect(storage.deleteArticle(badId)).rejects.toThrow(StorageError);
    }
  });

  it('skips corrupt or malformed JSON files when listing articles', async () => {
    await storage.init();
    const articlesDir = join(tempDir, 'articles');
    await writeFile(join(articlesDir, 'corrupt-one.json'), '{not valid json', 'utf-8');
    await writeFile(join(articlesDir, 'bad-shape.json'), '{"id":"bad-shape"}', 'utf-8');

    const list = await storage.listArticles();
    expect(list.map((item) => item.id)).toEqual([SAMPLE_ARTICLE_ID]);
  });

  it('throws StorageError(500) on corrupt JSON in getArticle and patchTranslations', async () => {
    await storage.init();
    const articlesDir = join(tempDir, 'articles');
    await writeFile(join(articlesDir, 'corrupt-one.json'), '{not valid json', 'utf-8');
    await writeFile(
      join(articlesDir, 'missing-dates.json'),
      JSON.stringify({ id: 'missing-dates', title: 'Oops', paragraphs: [] }),
      'utf-8',
    );

    await expect(storage.getArticle('corrupt-one')).rejects.toMatchObject({
      name: 'StorageError',
      statusCode: 500,
    });
    await expect(
      storage.patchTranslations('corrupt-one', { 'p0-s0': '你好' }),
    ).rejects.toMatchObject({
      name: 'StorageError',
      statusCode: 500,
    });
    // Listing skips records missing required timestamps instead of crashing on sort
    const list = await storage.listArticles();
    expect(list.map((item) => item.id)).toEqual([SAMPLE_ARTICLE_ID]);
  });

  it('serializes concurrent PATCH and DELETE operations without resurrecting deleted articles', async () => {
    await storage.init();

    const [patchResult, deleteResult] = await Promise.all([
      storage.patchTranslations(SAMPLE_ARTICLE_ID, { 'p0-s0': '第一句。' }),
      storage.deleteArticle(SAMPLE_ARTICLE_ID),
    ]);

    expect(deleteResult).toBe(true);
    expect(patchResult).not.toBeNull();
    expect(await storage.getArticle(SAMPLE_ARTICLE_ID)).toBeNull();
  });

  it('merges and splits sentences, remaps translations, and persists the new structure', async () => {
    const created = await storage.createArticle({
      title: 'Edit Essay',
      content: 'First sentence. Second sentence. Third sentence.\n\nFourth sentence.',
    });

    await storage.patchTranslations(created.id, {
      'p0-s0': '第一句。',
      'p0-s1': '第二句。',
      'p1-s0': '第四句。',
    });

    const merged = await storage.editSentences(created.id, {
      action: 'merge',
      sentenceId: 'p0-s0',
    });
    expect(merged).not.toBeNull();
    expect(merged?.article.paragraphs[0]).toEqual([
      { id: 'p0-s0', text: 'First sentence. Second sentence.' },
      { id: 'p0-s1', text: 'Third sentence.' },
    ]);
    expect(merged?.article.translations).toEqual({
      'p0-s0': '第一句。第二句。',
      'p1-s0': '第四句。',
    });
    expect(merged?.activeId).toBe('p0-s0');

    const split = await storage.editSentences(created.id, {
      action: 'split',
      sentenceId: 'p0-s0',
      offset: 15,
    });
    expect(split?.article.paragraphs[0].map((sentence) => sentence.text)).toEqual([
      'First sentence.',
      'Second sentence.',
      'Third sentence.',
    ]);
    expect(split?.article.translations['p0-s0']).toBe('第一句。第二句。');
    expect(split?.article.translations['p0-s1']).toBeUndefined();
    expect(split?.article.translations['p1-s0']).toBe('第四句。');

    const reloaded = await storage.getArticle(created.id);
    expect(reloaded?.paragraphs).toEqual(split?.article.paragraphs);
    expect(reloaded?.translations).toEqual(split?.article.translations);
  });

  it('rejects invalid sentence edits and missing articles without rewriting files', async () => {
    await storage.init();

    await expect(
      storage.editSentences(SAMPLE_ARTICLE_ID, {
        action: 'merge',
        sentenceId: 'p0-s0',
        withSentenceId: 'p1-s0',
      }),
    ).rejects.toMatchObject({ name: 'StorageError', statusCode: 400 });

    await expect(
      storage.editSentences(SAMPLE_ARTICLE_ID, {
        action: 'split',
        sentenceId: 'p0-s0',
        offset: 0,
      }),
    ).rejects.toMatchObject({ name: 'StorageError', statusCode: 400 });

    await expect(
      storage.editSentences(SAMPLE_ARTICLE_ID, {
        action: 'split',
        sentenceId: 'missing-sentence',
        offset: 4,
      }),
    ).rejects.toMatchObject({ name: 'StorageError', statusCode: 404 });

    expect(await storage.editSentences('does-not-exist', {
      action: 'merge',
      sentenceId: 'p0-s0',
    })).toBeNull();

    await expect(
      storage.editSentences('../secret', {
        action: 'merge',
        sentenceId: 'p0-s0',
      }),
    ).rejects.toMatchObject({ name: 'StorageError', statusCode: 400 });

    await expect(
      storage.editSentences(SAMPLE_ARTICLE_ID, {
        action: 'merge',
        sentenceId: 12 as unknown as string,
      }),
    ).rejects.toMatchObject({ name: 'StorageError', statusCode: 400 });
  });

  it('reads legacy articles without backTranslations and persists review patches atomically', async () => {
    await storage.init();
    const articlesDir = join(tempDir, 'articles');
    const legacyPath = join(articlesDir, 'legacy-review.json');
    await writeFile(
      legacyPath,
      `${JSON.stringify(
        {
          id: 'legacy-review',
          title: 'Legacy Review',
          paragraphs: [[{ id: 'p0-s0', text: 'Hello.' }, { id: 'p0-s1', text: 'World.' }]],
          translations: { 'p0-s0': '你好。', 'p0-s1': '世界。' },
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        null,
        2,
      )}\n`,
      'utf-8',
    );

    const loaded = await storage.getArticle('legacy-review');
    expect(loaded?.backTranslations).toBeUndefined();
    expect(loaded?.translations).toEqual({ 'p0-s0': '你好。', 'p0-s1': '世界。' });

    const patched = await storage.patchBackTranslations('legacy-review', {
      'p0-s0': 'Hello.',
      'p0-s1': 'World.',
    });
    expect(patched?.reviewedCount).toBe(2);

    const cleared = await storage.patchBackTranslations('legacy-review', {
      'p0-s1': '   ',
    });
    expect(cleared?.reviewedCount).toBe(1);

    const stored = await storage.getArticle('legacy-review');
    expect(stored?.translations).toEqual({ 'p0-s0': '你好。', 'p0-s1': '世界。' });
    expect(stored?.backTranslations).toEqual({ 'p0-s0': 'Hello.' });

    const raw = JSON.parse(await readFile(legacyPath, 'utf-8')) as {
      translations: Record<string, string>;
      backTranslations?: Record<string, string>;
    };
    expect(raw.translations).toEqual({ 'p0-s0': '你好。', 'p0-s1': '世界。' });
    expect(raw.backTranslations).toEqual({ 'p0-s0': 'Hello.' });
  });

  it('rejects invalid back-translation payloads and unknown sentence IDs', async () => {
    await storage.init();

    await expect(
      storage.patchBackTranslations(
        SAMPLE_ARTICLE_ID,
        'bad' as unknown as Record<string, string>,
      ),
    ).rejects.toMatchObject({ name: 'StorageError', statusCode: 400 });
    await expect(
      storage.patchBackTranslations(SAMPLE_ARTICLE_ID, {
        'p0-s0': 12 as unknown as string,
      }),
    ).rejects.toMatchObject({ name: 'StorageError', statusCode: 400 });
    await expect(
      storage.patchBackTranslations(
        SAMPLE_ARTICLE_ID,
        JSON.parse('{"__proto__":"x"}'),
      ),
    ).rejects.toMatchObject({ name: 'StorageError', statusCode: 400 });
    await expect(
      storage.patchBackTranslations(SAMPLE_ARTICLE_ID, { 'p9-s0': 'Nope.' }),
    ).rejects.toMatchObject({ name: 'StorageError', statusCode: 400 });
    await expect(
      storage.patchBackTranslations('../secret', { 'p0-s0': 'Hello.' }),
    ).rejects.toMatchObject({ name: 'StorageError', statusCode: 400 });
    expect(await storage.patchBackTranslations('does-not-exist', { 'p0-s0': 'Hello.' })).toBeNull();
  });

  it('remaps back-translations when sentences are merged or split', async () => {
    const created = await storage.createArticle({
      title: 'Back Translation Edit',
      content: 'First sentence. Second sentence. Third sentence.',
    });
    await storage.patchTranslations(created.id, {
      'p0-s0': '第一句。',
      'p0-s1': '第二句。',
      'p0-s2': '第三句。',
    });
    await storage.patchBackTranslations(created.id, {
      'p0-s0': 'First sentence.',
      'p0-s1': 'Second sentence.',
      'p0-s2': 'Third sentence.',
    });

    const merged = await storage.editSentences(created.id, {
      action: 'merge',
      sentenceId: 'p0-s0',
    });
    expect(merged?.article.translations).toEqual({
      'p0-s0': '第一句。第二句。',
      'p0-s1': '第三句。',
    });
    expect(merged?.article.backTranslations).toEqual({
      'p0-s0': 'First sentence. Second sentence.',
      'p0-s1': 'Third sentence.',
    });

    const split = await storage.editSentences(created.id, {
      action: 'split',
      sentenceId: 'p0-s0',
      offset: 15,
    });
    expect(split?.article.backTranslations?.['p0-s0']).toBe(
      'First sentence. Second sentence.',
    );
    expect(split?.article.backTranslations?.['p0-s1']).toBeUndefined();
    expect(split?.article.backTranslations?.['p0-s2']).toBe('Third sentence.');
    expect(split?.article.translations['p0-s0']).toBe('第一句。第二句。');
  });

  it('rejects non-string inputs and prototype keys with StorageError(400)', async () => {
    await storage.init();

    await expect(
      storage.createArticle({ title: 123 as unknown as string, content: 'Hello.' }),
    ).rejects.toMatchObject({ name: 'StorageError', statusCode: 400 });
    await expect(
      storage.createArticle({ content: 456 as unknown as string }),
    ).rejects.toMatchObject({ name: 'StorageError', statusCode: 400 });
    await expect(
      storage.patchTranslations(SAMPLE_ARTICLE_ID, 'bad' as unknown as Record<string, string>),
    ).rejects.toMatchObject({ name: 'StorageError', statusCode: 400 });
    await expect(
      storage.patchTranslations(SAMPLE_ARTICLE_ID, {
        'p0-s0': 42 as unknown as string,
      }),
    ).rejects.toMatchObject({ name: 'StorageError', statusCode: 400 });
    await expect(
      storage.patchTranslations(SAMPLE_ARTICLE_ID, JSON.parse('{"__proto__":"x"}')),
    ).rejects.toMatchObject({ name: 'StorageError', statusCode: 400 });
  });

  it('persists GitHub remoteSource metadata on imported articles and summaries', async () => {
    await storage.init();
    const imported = await storage.saveImportedArticle({
      id: 'exam-2025-english1-text1',
      title: '2025 Text 1',
      paragraphs: [[{ id: 'p0-s0', text: 'Hello world.' }]],
      translations: { 'p0-s0': '你好，世界。' },
      remoteSource: {
        provider: 'github',
        repo: 'SlackHan/slowread-library',
        remoteId: 'exam-2025-english1-text1',
        updatedAt: '2026-12-23',
        category: 'exam',
      },
      createdAt: '2026-12-23T00:00:00.000Z',
      updatedAt: '2026-12-23T00:00:00.000Z',
    });

    const loaded = await storage.getArticle(imported.id);
    expect(loaded?.remoteSource?.remoteId).toBe('exam-2025-english1-text1');
    expect(loaded?.translations['p0-s0']).toBe('你好，世界。');

    const summaries = await storage.listArticles();
    const summary = summaries.find((item) => item.id === imported.id);
    expect(summary?.remoteSource).toEqual(imported.remoteSource);

    const found = await storage.findArticleByRemoteSource(
      'SlackHan/slowread-library',
      'exam-2025-english1-text1',
    );
    expect(found?.id).toBe(imported.id);

    const foundByCase = await storage.findArticleByRemoteSource(
      'slackhan/slowread-library',
      'exam-2025-english1-text1',
    );
    expect(foundByCase?.id).toBe(imported.id);

    const restored = await storage.editSentences(imported.id, {
      action: 'restore',
      paragraphs: imported.paragraphs,
      translations: imported.translations,
      activeId: 'p0-s0',
    });
    expect(restored?.article.remoteSource).toEqual(imported.remoteSource);
  });
});
