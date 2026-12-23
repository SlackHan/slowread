import { describe, expect, it } from 'vitest';
import type { ArticleSentence } from '../types/article.ts';
import {
  canMergeSentence,
  joinBackTranslations,
  joinSentenceTexts,
  joinTranslations,
  mergeAdjacentSentences,
  SentenceEditError,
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
});
