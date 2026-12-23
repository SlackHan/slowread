import { describe, expect, it } from 'vitest';
import type { ArticleSentence } from '../types/article.ts';
import {
  countReviewStats,
  findAdjacentReviewableId,
  firstUnreviewedId,
  getReviewPrompt,
  isReviewableSentence,
  listReviewableSentenceIds,
} from './reviewMode.ts';

function paragraphsOf(texts: string[][]): ArticleSentence[][] {
  return texts.map((sentences, pIdx) =>
    sentences.map((text, sIdx) => ({ id: `p${pIdx}-s${sIdx}`, text })),
  );
}

describe('reviewMode helpers', () => {
  const paragraphs = paragraphsOf([
    ['First.', 'Second.', 'Third.'],
    ['Fourth.'],
  ]);

  it('treats only non-empty Chinese translations as reviewable', () => {
    const translations = {
      'p0-s0': '第一句。',
      'p0-s1': '   ',
      'p0-s2': '第三句。',
    };
    expect(isReviewableSentence(translations, 'p0-s0')).toBe(true);
    expect(isReviewableSentence(translations, 'p0-s1')).toBe(false);
    expect(isReviewableSentence(translations, 'p1-s0')).toBe(false);
    expect(listReviewableSentenceIds(paragraphs, translations)).toEqual([
      'p0-s0',
      'p0-s2',
    ]);
  });

  it('counts reviewed progress only among currently reviewable sentences', () => {
    const translations = {
      'p0-s0': '第一句。',
      'p0-s2': '第三句。',
      'p1-s0': '第四句。',
    };
    const backTranslations = {
      'p0-s0': 'First.',
      'p0-s1': 'Should not count.',
      'p0-s2': '  ',
      'p1-s0': 'Fourth.',
    };
    expect(countReviewStats(paragraphs, translations, backTranslations)).toEqual({
      reviewableCount: 3,
      reviewedCount: 2,
    });
    expect(countReviewStats(paragraphs, translations, undefined)).toEqual({
      reviewableCount: 3,
      reviewedCount: 0,
    });
  });

  it('navigates reviewable sentences and finds the first unreviewed prompt', () => {
    const reviewableIds = ['p0-s0', 'p0-s2', 'p1-s0'];
    expect(findAdjacentReviewableId(reviewableIds, 'p0-s0', 1)).toBe('p0-s2');
    expect(findAdjacentReviewableId(reviewableIds, 'p0-s2', -1)).toBe('p0-s0');
    expect(findAdjacentReviewableId(reviewableIds, 'p1-s0', 1)).toBeNull();
    expect(findAdjacentReviewableId(reviewableIds, 'missing', 1)).toBe('p0-s0');
    expect(
      firstUnreviewedId(reviewableIds, { 'p0-s0': 'First.', 'p0-s2': 'Third.' }),
    ).toBe('p1-s0');
    expect(
      firstUnreviewedId(reviewableIds, {
        'p0-s0': 'First.',
        'p0-s2': 'Third.',
        'p1-s0': 'Fourth.',
      }),
    ).toBe('p0-s0');
    expect(firstUnreviewedId([], {})).toBeNull();
  });

  it('falls back to referenceTranslations for review prompts while preferring user translations', () => {
    const translations = { 'p0-s0': '我的第一句。' };
    const references = {
      'p0-s0': '参考第一句。',
      'p0-s1': '参考第二句。',
    };
    expect(getReviewPrompt(translations, 'p0-s0', references)).toBe('我的第一句。');
    expect(getReviewPrompt(translations, 'p0-s1', references)).toBe('参考第二句。');
    expect(getReviewPrompt(translations, 'p0-s2', references)).toBeNull();
    expect(listReviewableSentenceIds(paragraphs, translations, references)).toEqual([
      'p0-s0',
      'p0-s1',
    ]);
    expect(
      countReviewStats(
        paragraphs,
        {},
        { 'p0-s1': 'Second.' },
        references,
      ),
    ).toEqual({
      reviewableCount: 2,
      reviewedCount: 1,
    });
  });
});
