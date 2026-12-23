import { describe, expect, it } from 'vitest';
import type { Article, ArticleSummary } from '../types/article.ts';
import {
  annotateGithubLibraryItems,
  convertRemoteArticleToLocal,
  findImportedSummary,
  groupGithubLibraryItems,
  isRemoteLibraryUpdate,
  isSafeGithubLibraryRemoteId,
  isSafeGithubLibraryRepo,
  shouldPersistGithubLibraryConfigBeforeFetch,
  parseGithubLibraryIndex,
  parseLibraryTimestamp,
  parseRemoteLibraryArticle,
  preserveCompatibleBackTranslations,
} from './githubLibrary.ts';

const validIndex = [
  {
    id: 'exam-2025-english1-text1',
    title: '2025 Text 1',
    source: '考研英语一',
    category: 'exam',
    sentence_count: 2,
    updated_at: '2026-12-23',
  },
  {
    id: 'press-guardian-mosaic',
    title: 'Mosaic',
    source: 'The Guardian',
    category: 'press',
    sentence_count: 1,
    updated_at: '2026-12-22T08:00:00.000Z',
  },
];

describe('githubLibrary helpers', () => {
  it('parses a valid index and skips malformed or duplicate entries', () => {
    const items = parseGithubLibraryIndex([
      ...validIndex,
      { id: 'bad id', title: 'Nope', source: 'X', category: 'exam', sentence_count: 1, updated_at: '2026-12-23' },
      { id: 'missing-fields', title: 'Nope' },
      { id: 'exam-2025-english1-text1', title: 'Dup', source: 'X', category: 'exam', sentence_count: 1, updated_at: '2026-12-24' },
      { id: 'other', title: 'Other', source: 'X', category: 'news', sentence_count: 1, updated_at: '2026-12-23' },
    ]);

    expect(items).toHaveLength(2);
    expect(items.map((item) => item.id)).toEqual([
      'exam-2025-english1-text1',
      'press-guardian-mosaic',
    ]);
  });

  it('rejects a non-array index payload', () => {
    expect(() => parseGithubLibraryIndex({ items: [] })).toThrow(/JSON array/);
  });

  it('groups annotated items into exam and press sections', () => {
    const grouped = groupGithubLibraryItems(
      annotateGithubLibraryItems(parseGithubLibraryIndex(validIndex), [], 'SlackHan/slowread-library'),
    );
    expect(grouped.map((group) => group.label)).toEqual(['考研真题', '外刊']);
    expect(grouped[0].items).toHaveLength(1);
    expect(grouped[1].items[0].id).toBe('press-guardian-mosaic');
  });

  it('deduplicates imported articles by remote id and repo', () => {
    const articles: ArticleSummary[] = [
      {
        id: 'local-1',
        title: 'Imported',
        sentenceCount: 2,
        translatedCount: 2,
        createdAt: '2026-12-23T00:00:00.000Z',
        updatedAt: '2026-12-23T00:00:00.000Z',
        remoteSource: {
          provider: 'github',
          repo: 'SlackHan/slowread-library',
          remoteId: 'exam-2025-english1-text1',
          updatedAt: '2026-12-23',
        },
      },
    ];

    expect(findImportedSummary(articles, 'exam-2025-english1-text1', 'SlackHan/slowread-library')?.id).toBe(
      'local-1',
    );
    expect(findImportedSummary(articles, 'exam-2025-english1-text1', 'Other/repo')).toBeUndefined();
    expect(
      findImportedSummary(articles, 'exam-2025-english1-text1', 'slackhan/slowread-library')?.id,
    ).toBe('local-1');

    const annotated = annotateGithubLibraryItems(
      parseGithubLibraryIndex(validIndex),
      articles,
      'SlackHan/slowread-library',
    );
    expect(annotated[0].status).toBe('imported');
    expect(annotated[0].localArticleId).toBe('local-1');
    expect(annotated[1].status).toBe('available');
  });

  it('detects remote updates across older, equal, newer, and invalid dates', () => {
    expect(parseLibraryTimestamp('2026-12-23')).toBe(Date.parse('2026-12-23T00:00:00.000Z'));
    expect(parseLibraryTimestamp('not-a-date')).toBeNull();
    expect(parseLibraryTimestamp('')).toBeNull();

    expect(isRemoteLibraryUpdate('2026-12-22', '2026-12-23')).toBe(true);
    expect(isRemoteLibraryUpdate('2026-12-23', '2026-12-23')).toBe(false);
    expect(isRemoteLibraryUpdate('2026-12-24', '2026-12-23')).toBe(false);
    expect(isRemoteLibraryUpdate('2026-12-22T00:00:00.000Z', '2026-12-23T12:00:00.000Z')).toBe(true);
    expect(isRemoteLibraryUpdate(undefined, '2026-12-23')).toBe(false);
    expect(isRemoteLibraryUpdate('2026-12-22', 'bogus')).toBe(false);

    const articles: ArticleSummary[] = [
      {
        id: 'local-1',
        title: 'Imported',
        sentenceCount: 2,
        translatedCount: 2,
        createdAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z',
        remoteSource: {
          provider: 'github',
          repo: 'SlackHan/slowread-library',
          remoteId: 'exam-2025-english1-text1',
          updatedAt: '2026-12-20',
        },
      },
    ];
    const annotated = annotateGithubLibraryItems(
      parseGithubLibraryIndex(validIndex),
      articles,
      'SlackHan/slowread-library',
    );
    expect(annotated[0].status).toBe('update');
  });

  it('converts remote sentences into local p0-sN articles with translations and metadata', () => {
    const remote = parseRemoteLibraryArticle({
      id: 'exam-2025-english1-text1',
      title: '2025 Text 1',
      source: '考研英语一',
      url: 'https://example.com/exam',
      year: 2025,
      category: 'exam',
      sentences: [
        { en: 'Hello world.', zh: ' 你好，世界。 ' },
        { en: 'Second sentence.', zh: '第二句。' },
      ],
    });

    const article = convertRemoteArticleToLocal({
      localId: 'exam-2025-english1-text1',
      repo: 'SlackHan/slowread-library',
      remote,
      updatedAt: '2026-12-23',
      now: '2026-12-23T10:00:00.000Z',
    });

    expect(article.paragraphs).toEqual([
      [
        { id: 'p0-s0', text: 'Hello world.' },
        { id: 'p0-s1', text: 'Second sentence.' },
      ],
    ]);
    expect(article.translations).toEqual({});
    expect(article.referenceTranslations).toEqual({
      'p0-s0': '你好，世界。',
      'p0-s1': '第二句。',
    });
    expect(article.remoteSource).toEqual({
      provider: 'github',
      repo: 'SlackHan/slowread-library',
      remoteId: 'exam-2025-english1-text1',
      updatedAt: '2026-12-23',
      source: '考研英语一',
      url: 'https://example.com/exam',
      category: 'exam',
      year: 2025,
    });
  });

  it('preserves compatible back-translations on update and drops shifted IDs', () => {
    const previous: Article = {
      id: 'exam-2025-english1-text1',
      title: 'Old',
      paragraphs: [[
        { id: 'p0-s0', text: 'Hello world.' },
        { id: 'p0-s1', text: 'Second sentence.' },
      ]],
      translations: { 'p0-s0': '你好', 'p0-s1': '第二句' },
      backTranslations: {
        'p0-s0': 'Hello world.',
        'p0-s1': 'Second sentence.',
      },
      createdAt: '2026-12-20T00:00:00.000Z',
      updatedAt: '2026-12-20T00:00:00.000Z',
    };
    const next: Article = {
      ...previous,
      paragraphs: [[
        { id: 'p0-s0', text: 'Hello world.' },
        { id: 'p0-s1', text: 'A changed second sentence.' },
      ]],
    };

    expect(preserveCompatibleBackTranslations(previous, next)).toEqual({
      'p0-s0': 'Hello world.',
    });

    const updated = convertRemoteArticleToLocal({
      localId: previous.id,
      repo: 'SlackHan/slowread-library',
      remote: parseRemoteLibraryArticle({
        id: 'exam-2025-english1-text1',
        title: 'New',
        source: '考研英语一',
        category: 'exam',
        sentences: [
          { en: 'Hello world.', zh: '你好，世界。' },
          { en: 'A changed second sentence.', zh: '改过的第二句。' },
        ],
      }),
      updatedAt: '2026-12-24',
      existing: previous,
    });
    expect(updated.createdAt).toBe(previous.createdAt);
    expect(updated.backTranslations).toEqual({ 'p0-s0': 'Hello world.' });
    expect(updated.translations).toEqual({ 'p0-s0': '你好' });
    expect(updated.referenceTranslations).toEqual({
      'p0-s0': '你好，世界。',
      'p0-s1': '改过的第二句。',
    });
  });

  it('keeps imported badges tied to the loaded repo rather than an edited input', () => {
    const articles: ArticleSummary[] = [
      {
        id: 'local-1',
        title: 'Imported',
        sentenceCount: 2,
        translatedCount: 2,
        createdAt: '2026-12-23T00:00:00.000Z',
        updatedAt: '2026-12-23T00:00:00.000Z',
        remoteSource: {
          provider: 'github',
          repo: 'SlackHan/slowread-library',
          remoteId: 'exam-2025-english1-text1',
          updatedAt: '2026-12-23',
        },
      },
    ];
    const loadedRepo = 'SlackHan/slowread-library';
    const editedRepo = 'Other/library';
    const annotated = annotateGithubLibraryItems(
      parseGithubLibraryIndex(validIndex),
      articles,
      loadedRepo,
    );
    expect(annotated[0].status).toBe('imported');
    expect(
      annotateGithubLibraryItems(parseGithubLibraryIndex(validIndex), articles, editedRepo)[0]
        .status,
    ).toBe('available');
  });

  it('requires saving config before fetch when the token or repo input changed', () => {
    expect(
      shouldPersistGithubLibraryConfigBeforeFetch({
        repoInput: 'SlackHan/slowread-library',
        savedRepo: 'SlackHan/slowread-library',
        tokenInput: '',
      }),
    ).toBe(false);
    expect(
      shouldPersistGithubLibraryConfigBeforeFetch({
        repoInput: 'SlackHan/slowread-library',
        savedRepo: 'SlackHan/slowread-library',
        tokenInput: 'ghp_example',
      }),
    ).toBe(true);
    expect(
      shouldPersistGithubLibraryConfigBeforeFetch({
        repoInput: 'Other/library',
        savedRepo: 'SlackHan/slowread-library',
        tokenInput: '',
      }),
    ).toBe(true);
  });

  it('rejects unsafe repo slugs and remote IDs', () => {
    expect(isSafeGithubLibraryRepo('SlackHan/slowread-library')).toBe(true);
    expect(isSafeGithubLibraryRepo('../etc/passwd')).toBe(false);
    expect(isSafeGithubLibraryRepo('foo/bar/baz')).toBe(false);
    expect(isSafeGithubLibraryRepo('foo')).toBe(false);
    expect(isSafeGithubLibraryRemoteId('exam-2025-english1-text1')).toBe(true);
    expect(isSafeGithubLibraryRemoteId('../secret')).toBe(false);
    expect(isSafeGithubLibraryRemoteId('foo/bar')).toBe(false);
  });
});
