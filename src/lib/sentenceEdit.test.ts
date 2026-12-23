import { describe, expect, it } from 'vitest';
import type { ArticleSentence } from '../types/article.ts';
import {
  canMergeSentence,
  joinBackTranslations,
  joinSentenceTexts,
  joinTranslations,
  listSplitBoundaries,
  mergeAdjacentSentences,
  restoreArticleSentences,
  SentenceEditError,
  snapSplitOffset,
  splitSentenceAtOffset,
} from './sentenceEdit.ts';

function articleOf(
  paragraphs: string[][],
  translations: Record<string, string> = {},
  backTranslations: Record<string, string> = {},
): {
  paragraphs: ArticleSentence[][];
  translations: Record<string, string>;
  backTranslations: Record<string, string>;
} {
  return {
    paragraphs: paragraphs.map((sentences, pIdx) =>
      sentences.map((text, sIdx) => ({ id: `p${pIdx}-s${sIdx}`, text })),
    ),
    translations,
    backTranslations,
  };
}

describe('join helpers', () => {
  it('joins English sentences with a single space and Chinese translations without a gap', () => {
    expect(joinSentenceTexts('Hello.', 'World.')).toBe('Hello. World.');
    expect(joinSentenceTexts('  Hello.  ', '  ')).toBe('Hello.');
    expect(joinTranslations('你好。', '世界。')).toBe('你好。世界。');
    expect(joinTranslations('  仅左句  ', '')).toBe('仅左句');
    expect(joinTranslations(undefined, '仅右句')).toBe('仅右句');
    expect(joinTranslations('   ', undefined)).toBe('');
    expect(joinBackTranslations('Hello.', 'World.')).toBe('Hello. World.');
    expect(joinBackTranslations('  Left only  ', '')).toBe('Left only');
  });
});

describe('mergeAdjacentSentences', () => {
  it('merges two adjacent sentences in the same paragraph and remaps later IDs', () => {
    const source = articleOf(
      [
        ['First sentence.', 'Second sentence.', 'Third sentence.'],
        ['Next paragraph.'],
      ],
      { 'p0-s0': '第一句。', 'p0-s2': '第三句。', 'p1-s0': '下一段。' },
    );

    const result = mergeAdjacentSentences(source, 'p0-s0');
    expect(result.paragraphs[0]).toEqual([
      { id: 'p0-s0', text: 'First sentence. Second sentence.' },
      { id: 'p0-s1', text: 'Third sentence.' },
    ]);
    expect(result.paragraphs[1]).toEqual([{ id: 'p1-s0', text: 'Next paragraph.' }]);
    expect(result.translations).toEqual({
      'p0-s0': '第一句。',
      'p0-s1': '第三句。',
      'p1-s0': '下一段。',
    });
    expect(result.activeId).toBe('p0-s0');
    expect(result.backTranslations).toEqual({});
  });

  it('remaps back-translations alongside translations when merging', () => {
    const source = articleOf(
      [['First sentence.', 'Second sentence.', 'Third sentence.']],
      { 'p0-s0': '第一句。', 'p0-s2': '第三句。' },
      { 'p0-s0': 'First sentence.', 'p0-s1': 'Second sentence.', 'p0-s2': 'Third sentence.' },
    );
    const result = mergeAdjacentSentences(source, 'p0-s0');
    expect(result.translations).toEqual({
      'p0-s0': '第一句。',
      'p0-s1': '第三句。',
    });
    expect(result.backTranslations).toEqual({
      'p0-s0': 'First sentence. Second sentence.',
      'p0-s1': 'Third sentence.',
    });
  });

  it('merges the last sentence with the previous one', () => {
    const source = articleOf([['Alpha.', 'Beta.', 'Gamma.']]);
    const result = mergeAdjacentSentences(source, 'p0-s2');
    expect(result.paragraphs[0]).toEqual([
      { id: 'p0-s0', text: 'Alpha.' },
      { id: 'p0-s1', text: 'Beta. Gamma.' },
    ]);
    expect(result.activeId).toBe('p0-s1');
  });

  it('keeps translations when both, only one, or neither sentence is translated', () => {
    const both = mergeAdjacentSentences(
      articleOf([['One.', 'Two.']], { 'p0-s0': '一。', 'p0-s1': '二。' }),
      'p0-s0',
    );
    expect(both.translations).toEqual({ 'p0-s0': '一。二。' });

    const leftOnly = mergeAdjacentSentences(
      articleOf([['One.', 'Two.']], { 'p0-s0': '一。' }),
      'p0-s0',
    );
    expect(leftOnly.translations).toEqual({ 'p0-s0': '一。' });

    const rightOnly = mergeAdjacentSentences(
      articleOf([['One.', 'Two.']], { 'p0-s1': '二。' }),
      'p0-s0',
    );
    expect(rightOnly.translations).toEqual({ 'p0-s0': '二。' });

    const neither = mergeAdjacentSentences(articleOf([['One.', 'Two.']]), 'p0-s0');
    expect(neither.translations).toEqual({});
  });

  it('rejects merging the only sentence in a paragraph and unknown IDs', () => {
    const source = articleOf([['Alone.'], ['Other.', 'Sentences.']]);
    expect(canMergeSentence(source.paragraphs, 'p0-s0')).toBe(false);
    expect(canMergeSentence(source.paragraphs, 'p1-s0')).toBe(true);
    expect(() => mergeAdjacentSentences(source, 'p0-s0')).toThrow(SentenceEditError);
    expect(() => mergeAdjacentSentences(source, 'p9-s0')).toThrow(/Sentence not found/);
  });

  it('rejects cross-paragraph and non-adjacent merge targets', () => {
    const source = articleOf([
      ['A.', 'B.', 'C.'],
      ['D.', 'E.'],
    ]);

    expect(() => mergeAdjacentSentences(source, 'p0-s2', 'p1-s0')).toThrow(
      /same paragraph/,
    );
    expect(() => mergeAdjacentSentences(source, 'p0-s0', 'p0-s2')).toThrow(
      /adjacent/,
    );
    expect(() => mergeAdjacentSentences(source, 'p0-s0', '')).toThrow(
      /withSentenceId/,
    );
  });

  it('merges an explicit previous neighbor when withSentenceId is provided', () => {
    const source = articleOf([['A.', 'B.', 'C.']]);
    const result = mergeAdjacentSentences(source, 'p0-s1', 'p0-s0');
    expect(result.paragraphs[0]).toEqual([
      { id: 'p0-s0', text: 'A. B.' },
      { id: 'p0-s1', text: 'C.' },
    ]);
    expect(result.activeId).toBe('p0-s0');
  });
});

describe('splitSentenceAtOffset', () => {
  it('splits a sentence at a valid interior offset and keeps the original translation on the left', () => {
    const source = articleOf(
      [['Hello brave world.', 'Next.']],
      { 'p0-s0': '你好，勇敢的世界。', 'p0-s1': '下一句。' },
    );
    const result = splitSentenceAtOffset(source, 'p0-s0', 6);
    expect(result.paragraphs[0]).toEqual([
      { id: 'p0-s0', text: 'Hello' },
      { id: 'p0-s1', text: 'brave world.' },
      { id: 'p0-s2', text: 'Next.' },
    ]);
    expect(result.translations).toEqual({
      'p0-s0': '你好，勇敢的世界。',
      'p0-s2': '下一句。',
    });
    expect(result.activeId).toBe('p0-s0');
  });

  it('keeps the original back-translation on the left sentence and reindexes later keys', () => {
    const source = articleOf(
      [['Hello brave world.', 'Next.']],
      { 'p0-s0': '你好，勇敢的世界。', 'p0-s1': '下一句。' },
      { 'p0-s0': 'Hello brave world.', 'p0-s1': 'Next.' },
    );
    const result = splitSentenceAtOffset(source, 'p0-s0', 6);
    expect(result.backTranslations).toEqual({
      'p0-s0': 'Hello brave world.',
      'p0-s2': 'Next.',
    });
    expect(result.backTranslations['p0-s1']).toBeUndefined();
  });

  it('trims whitespace around the cut and still rejects empty or edge splits', () => {
    const source = articleOf([['Hello   world.']]);
    const result = splitSentenceAtOffset(source, 'p0-s0', 7);
    expect(result.paragraphs[0].map((sentence) => sentence.text)).toEqual([
      'Hello',
      'world.',
    ]);

    expect(() => splitSentenceAtOffset(source, 'p0-s0', 0)).toThrow(/inside/);
    expect(() => splitSentenceAtOffset(source, 'p0-s0', source.paragraphs[0][0].text.length)).toThrow(
      /inside/,
    );
    expect(() => splitSentenceAtOffset(articleOf([['Hello world.']]), 'p0-s0', 5)).not.toThrow();
    expect(() => splitSentenceAtOffset(articleOf([['  Hello']]), 'p0-s0', 1)).toThrow(
      /empty/,
    );
  });

  it('rejects punctuation-only remnants, non-integer offsets, and missing sentences', () => {
    const source = articleOf([['Wait...']]);
    expect(() => splitSentenceAtOffset(source, 'p0-s0', 4)).toThrow(/punctuation-only/);
    expect(() => splitSentenceAtOffset(source, 'p0-s0', 2.5)).toThrow(/integer/);
    expect(() => splitSentenceAtOffset(source, 'missing', 2)).toThrow(/Sentence not found/);
  });

  it('can split an ultra-long unpunctuated sentence', () => {
    const long = `${'word '.repeat(80)}ending`;
    const source = articleOf([[long]]);
    const result = splitSentenceAtOffset(source, 'p0-s0', 20);
    expect(result.paragraphs[0]).toHaveLength(2);
    expect(result.paragraphs[0][0].text.length).toBeGreaterThan(0);
    expect(result.paragraphs[0][1].text.length).toBeGreaterThan(0);
    expect(`${result.paragraphs[0][0].text} ${result.paragraphs[0][1].text}`.replace(/\s+/g, ' ')).toBe(
      long.trim(),
    );
  });

  it('snaps split offsets to word or punctuation boundaries and never inside a word', () => {
    const text = 'Deep reading is not a passive download. When we pause, nuance returns.';
    const boundaries = listSplitBoundaries(text);
    expect(boundaries.length).toBeGreaterThan(4);

    // Click inside "not" -> must snap to before "not" or after "not", never splitting the word
    const notStart = text.indexOf('not');
    const leftSnap = snapSplitOffset(text, notStart + 1);
    const rightSnap = snapSplitOffset(text, notStart + 2);
    expect(leftSnap).not.toBeNull();
    expect(rightSnap).not.toBeNull();
    expect(text.slice(0, leftSnap!.offset).trim()).toBe('Deep reading is');
    expect(text.slice(leftSnap!.offset).trim()).toMatch(/^not /);
    expect(text.slice(0, rightSnap!.offset).trim()).toBe('Deep reading is not');
    expect(text.slice(rightSnap!.offset).trim()).toMatch(/^a /);

    // Clicking on punctuation end snaps cleanly after "download."
    const dotIdx = text.indexOf('download.') + 'download'.length;
    const sentSnap = snapSplitOffset(text, dotIdx);
    expect(sentSnap).not.toBeNull();
    expect(text.slice(0, sentSnap!.offset).trim()).toBe('Deep reading is not a passive download.');
    expect(text.slice(sentSnap!.offset).trim()).toBe('When we pause, nuance returns.');

    // Tight em-dash allows splitting cleanly when bordered by words
    const dashText = 'science—including cognitive';
    const dashSnap = snapSplitOffset(dashText, dashText.indexOf('—'));
    expect(dashSnap).not.toBeNull();
    expect(['science', 'science—']).toContain(dashText.slice(0, dashSnap!.offset).trim());

    // Single unspaced word has no valid interior split boundary
    expect(snapSplitOffset('unbreakable', 5)).toBeNull();
  });

  it('restores a pre-merge snapshot with exact separate translations and validates integrity', () => {
    const original = articleOf(
      [['First sentence.', 'Second sentence.'], ['Third.']],
      { 'p0-s0': '第一句。', 'p0-s1': '第二句。', 'p1-s0': '第三句。' },
      { 'p0-s0': 'First.', 'p0-s1': 'Second.' },
    );
    const merged = mergeAdjacentSentences(original, 'p0-s0');
    expect(merged.paragraphs[0]).toHaveLength(1);
    expect(merged.translations['p0-s0']).toBe('第一句。第二句。');

    const restored = restoreArticleSentences(merged, {
      paragraphs: original.paragraphs,
      translations: original.translations,
      backTranslations: original.backTranslations,
      activeId: 'p0-s1',
    });
    expect(restored.paragraphs).toEqual(original.paragraphs);
    expect(restored.translations).toEqual(original.translations);
    expect(restored.backTranslations).toEqual(original.backTranslations);
    expect(restored.activeId).toBe('p0-s1');

    // Rejects text tampering
    expect(() =>
      restoreArticleSentences(merged, {
        paragraphs: [[{ id: 'p0-s0', text: 'Completely different.' }], original.paragraphs[1]],
        translations: {},
        activeId: 'p0-s0',
      }),
    ).toThrow(/does not match article/);

    // Rejects unknown sentence IDs and non-sequential IDs
    expect(() =>
      restoreArticleSentences(merged, {
        paragraphs: original.paragraphs,
        translations: { 'p9-s9': 'Bad' },
        activeId: 'p0-s0',
      }),
    ).toThrow(/Unknown sentence ID/);

    expect(() =>
      restoreArticleSentences(merged, {
        paragraphs: [[{ id: 'p0-s1', text: 'First sentence.' }, { id: 'p0-s0', text: 'Second sentence.' }], original.paragraphs[1]],
        translations: {},
        activeId: 'p0-s0',
      }),
    ).toThrow(/sequential/);

    // Rejects missing activeId
    expect(() =>
      restoreArticleSentences(merged, {
        paragraphs: original.paragraphs,
        translations: {},
        activeId: 'p0-s9',
      }),
    ).toThrow(/activeId/);
  });

  it('remaps referenceTranslations on merge, split, and restore without touching user translations', () => {
    const source = {
      ...articleOf(
        [['Alpha one.', 'Beta two.'], ['Gamma.']],
        { 'p0-s0': '我的甲。' },
        { 'p0-s0': 'Alpha one.' },
      ),
      referenceTranslations: {
        'p0-s0': '参考甲。',
        'p0-s1': '参考乙。',
        'p1-s0': '参考丙。',
      },
    };

    const merged = mergeAdjacentSentences(source, 'p0-s0');
    expect(merged.translations).toEqual({ 'p0-s0': '我的甲。' });
    expect(merged.referenceTranslations).toEqual({
      'p0-s0': '参考甲。参考乙。',
      'p1-s0': '参考丙。',
    });

    const split = splitSentenceAtOffset(source, 'p0-s0', 6);
    expect(split.referenceTranslations).toEqual({
      'p0-s0': '参考甲。',
      'p0-s2': '参考乙。',
      'p1-s0': '参考丙。',
    });

    const restored = restoreArticleSentences(merged, {
      paragraphs: source.paragraphs,
      translations: source.translations,
      referenceTranslations: source.referenceTranslations,
      backTranslations: source.backTranslations,
      activeId: 'p0-s0',
    });
    expect(restored.referenceTranslations).toEqual(source.referenceTranslations);
  });
});
