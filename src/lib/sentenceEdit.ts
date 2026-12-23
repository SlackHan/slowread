import type { Article, ArticleSentence } from '../types/article.ts';

export class SentenceEditError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'SentenceEditError';
    this.statusCode = statusCode;
  }
}

export interface SentenceLocation {
  pIdx: number;
  sIdx: number;
  sentence: ArticleSentence;
}

export interface SentenceEditResult {
  paragraphs: ArticleSentence[][];
  translations: Record<string, string>;
  backTranslations: Record<string, string>;
  activeId: string;
}

const LEXICAL_CONTENT_RE = /[\p{L}\p{N}]/u;

export function findSentenceLocation(
  paragraphs: ArticleSentence[][],
  sentenceId: string,
): SentenceLocation | null {
  if (typeof sentenceId !== 'string' || !sentenceId) {
    return null;
  }

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const paragraph = paragraphs[pIdx];
    for (let sIdx = 0; sIdx < paragraph.length; sIdx++) {
      if (paragraph[sIdx].id === sentenceId) {
        return { pIdx, sIdx, sentence: paragraph[sIdx] };
      }
    }
  }

  return null;
}

export function canMergeSentence(
  paragraphs: ArticleSentence[][],
  sentenceId: string,
): boolean {
  const location = findSentenceLocation(paragraphs, sentenceId);
  if (!location) return false;
  return paragraphs[location.pIdx].length >= 2;
}

export function joinSentenceTexts(left: string, right: string): string {
  const a = left.trim();
  const b = right.trim();
  if (!a) return b;
  if (!b) return a;
  return `${a} ${b}`;
}

export function joinTranslations(
  left: string | undefined,
  right: string | undefined,
): string {
  const a = (left ?? '').trim();
  const b = (right ?? '').trim();
  if (!a) return b;
  if (!b) return a;
  return `${a}${b}`;
}

export function joinBackTranslations(
  left: string | undefined,
  right: string | undefined,
): string {
  return joinSentenceTexts(left ?? '', right ?? '');
}

function hasLexicalContent(text: string): boolean {
  return LEXICAL_CONTENT_RE.test(text);
}

function cloneParagraphs(paragraphs: ArticleSentence[][]): ArticleSentence[][] {
  return paragraphs.map((paragraph) =>
    paragraph.map((sentence) => ({ id: sentence.id, text: sentence.text })),
  );
}

function copyTrimmedRecord(
  source: Record<string, string> | undefined,
  sentenceId: string,
  nextId: string,
  target: Record<string, string>,
): void {
  const value = source?.[sentenceId];
  if (typeof value === 'string' && value.trim().length > 0) {
    target[nextId] = value;
  }
}

function reindexParagraph(
  paragraph: ArticleSentence[],
  pIdx: number,
  translations: Record<string, string>,
  nextTranslations: Record<string, string>,
  backTranslations: Record<string, string>,
  nextBackTranslations: Record<string, string>,
): ArticleSentence[] {
  return paragraph.map((sentence, sIdx) => {
    const nextId = `p${pIdx}-s${sIdx}`;
    copyTrimmedRecord(translations, sentence.id, nextId, nextTranslations);
    copyTrimmedRecord(backTranslations, sentence.id, nextId, nextBackTranslations);
    return { id: nextId, text: sentence.text };
  });
}

function rebuildArticleSentences(
  paragraphs: ArticleSentence[][],
  translations: Record<string, string>,
  backTranslations: Record<string, string>,
  affectedPIdx: number,
  nextParagraph: ArticleSentence[],
): {
  paragraphs: ArticleSentence[][];
  translations: Record<string, string>;
  backTranslations: Record<string, string>;
} {
  const nextTranslations: Record<string, string> = {};
  const nextBackTranslations: Record<string, string> = {};
  const nextParagraphs = paragraphs.map((paragraph, pIdx) => {
    if (pIdx !== affectedPIdx) {
      for (const sentence of paragraph) {
        copyTrimmedRecord(translations, sentence.id, sentence.id, nextTranslations);
        copyTrimmedRecord(
          backTranslations,
          sentence.id,
          sentence.id,
          nextBackTranslations,
        );
      }
      return paragraph.map((sentence) => ({ id: sentence.id, text: sentence.text }));
    }
    return reindexParagraph(
      nextParagraph,
      pIdx,
      translations,
      nextTranslations,
      backTranslations,
      nextBackTranslations,
    );
  });

  return {
    paragraphs: nextParagraphs,
    translations: nextTranslations,
    backTranslations: nextBackTranslations,
  };
}

function resolveMergePair(
  paragraph: ArticleSentence[],
  sIdx: number,
  withSentenceId: string | undefined,
): { leftIdx: number; rightIdx: number } {
  if (paragraph.length < 2) {
    throw new SentenceEditError('Cannot merge the only sentence in a paragraph');
  }

  if (withSentenceId !== undefined) {
    if (typeof withSentenceId !== 'string' || !withSentenceId) {
      throw new SentenceEditError('withSentenceId must be a non-empty string');
    }
    const otherIdx = paragraph.findIndex((sentence) => sentence.id === withSentenceId);
    if (otherIdx === -1) {
      throw new SentenceEditError(
        'Adjacent sentence must belong to the same paragraph',
      );
    }
    if (Math.abs(otherIdx - sIdx) !== 1) {
      throw new SentenceEditError('Only adjacent sentences can be merged');
    }
    return otherIdx < sIdx
      ? { leftIdx: otherIdx, rightIdx: sIdx }
      : { leftIdx: sIdx, rightIdx: otherIdx };
  }

  if (sIdx < paragraph.length - 1) {
    return { leftIdx: sIdx, rightIdx: sIdx + 1 };
  }
  return { leftIdx: sIdx - 1, rightIdx: sIdx };
}

export function mergeAdjacentSentences(
  article: Pick<Article, 'paragraphs' | 'translations' | 'backTranslations'>,
  sentenceId: string,
  withSentenceId?: string,
): SentenceEditResult {
  const location = findSentenceLocation(article.paragraphs, sentenceId);
  if (!location) {
    throw new SentenceEditError('Sentence not found', 404);
  }

  const paragraph = article.paragraphs[location.pIdx];
  const { leftIdx, rightIdx } = resolveMergePair(
    paragraph,
    location.sIdx,
    withSentenceId,
  );
  const left = paragraph[leftIdx];
  const right = paragraph[rightIdx];

  const mergedText = joinSentenceTexts(left.text, right.text);
  if (!mergedText) {
    throw new SentenceEditError('Merged sentence must not be empty');
  }

  const mergedTranslation = joinTranslations(
    article.translations[left.id],
    article.translations[right.id],
  );

  const working = cloneParagraphs(article.paragraphs);
  const nextParagraph = working[location.pIdx]
    .filter((_, idx) => idx !== rightIdx)
    .map((sentence, idx) =>
      idx === leftIdx ? { id: sentence.id, text: mergedText } : sentence,
    );

  const remappedTranslations = { ...article.translations };
  delete remappedTranslations[right.id];
  if (mergedTranslation) {
    remappedTranslations[left.id] = mergedTranslation;
  } else {
    delete remappedTranslations[left.id];
  }

  const sourceBackTranslations = article.backTranslations ?? {};
  const mergedBackTranslation = joinBackTranslations(
    sourceBackTranslations[left.id],
    sourceBackTranslations[right.id],
  );
  const remappedBackTranslations = { ...sourceBackTranslations };
  delete remappedBackTranslations[right.id];
  if (mergedBackTranslation) {
    remappedBackTranslations[left.id] = mergedBackTranslation;
  } else {
    delete remappedBackTranslations[left.id];
  }

  const rebuilt = rebuildArticleSentences(
    working,
    remappedTranslations,
    remappedBackTranslations,
    location.pIdx,
    nextParagraph,
  );

  return {
    paragraphs: rebuilt.paragraphs,
    translations: rebuilt.translations,
    backTranslations: rebuilt.backTranslations,
    activeId: `p${location.pIdx}-s${leftIdx}`,
  };
}

export function splitSentenceAtOffset(
  article: Pick<Article, 'paragraphs' | 'translations' | 'backTranslations'>,
  sentenceId: string,
  offset: number,
): SentenceEditResult {
  if (typeof offset !== 'number' || !Number.isInteger(offset)) {
    throw new SentenceEditError('Split offset must be an integer');
  }

  const location = findSentenceLocation(article.paragraphs, sentenceId);
  if (!location) {
    throw new SentenceEditError('Sentence not found', 404);
  }

  const source = location.sentence.text;
  if (offset <= 0 || offset >= source.length) {
    throw new SentenceEditError('Split offset must fall inside the sentence');
  }

  const leftText = source.slice(0, offset).trim();
  const rightText = source.slice(offset).trim();

  if (!leftText || !rightText) {
    throw new SentenceEditError('Split would create an empty sentence');
  }
  if (!hasLexicalContent(leftText) || !hasLexicalContent(rightText)) {
    throw new SentenceEditError('Split would create a punctuation-only sentence');
  }

  const working = cloneParagraphs(article.paragraphs);
  const nextParagraph = [...working[location.pIdx]];
  const originalTranslation = article.translations[location.sentence.id];

  nextParagraph.splice(
    location.sIdx,
    1,
    { id: location.sentence.id, text: leftText },
    { id: `${location.sentence.id}__split`, text: rightText },
  );

  const remappedTranslations = { ...article.translations };
  if (typeof originalTranslation === 'string' && originalTranslation.trim()) {
    remappedTranslations[location.sentence.id] = originalTranslation;
  }
  delete remappedTranslations[`${location.sentence.id}__split`];

  const sourceBackTranslations = article.backTranslations ?? {};
  const originalBackTranslation = sourceBackTranslations[location.sentence.id];
  const remappedBackTranslations = { ...sourceBackTranslations };
  if (typeof originalBackTranslation === 'string' && originalBackTranslation.trim()) {
    remappedBackTranslations[location.sentence.id] = originalBackTranslation;
  }
  delete remappedBackTranslations[`${location.sentence.id}__split`];

  const rebuilt = rebuildArticleSentences(
    working,
    remappedTranslations,
    remappedBackTranslations,
    location.pIdx,
    nextParagraph,
  );

  return {
    paragraphs: rebuilt.paragraphs,
    translations: rebuilt.translations,
    backTranslations: rebuilt.backTranslations,
    activeId: `p${location.pIdx}-s${location.sIdx}`,
  };
}
