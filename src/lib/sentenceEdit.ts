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
  referenceTranslations: Record<string, string>;
  backTranslations: Record<string, string>;
  activeId: string;
}

export interface SplitBoundary {
  offset: number;
  gapStart: number;
  gapEnd: number;
}

const LEXICAL_CONTENT_RE = /[\p{L}\p{N}]/u;
const SENTENCE_ID_RE = /^p(\d+)-s(\d+)$/;
const SENTENCE_END_PUNCT_RE = /[.!?。！？;；:：,，—\u2014]$/;

function isValidSplitCut(source: string, offset: number): boolean {
  if (offset <= 0 || offset >= source.length) return false;
  const leftText = source.slice(0, offset).trim();
  const rightText = source.slice(offset).trim();
  return (
    leftText.length > 0 &&
    rightText.length > 0 &&
    hasLexicalContent(leftText) &&
    hasLexicalContent(rightText)
  );
}

export function listSplitBoundaries(source: string): SplitBoundary[] {
  if (!source || source.length < 2) return [];

  const seen = new Set<number>();
  const candidates: SplitBoundary[] = [];

  const addCandidate = (offset: number, gapStart: number, gapEnd: number) => {
    if (seen.has(offset)) return;
    if (!isValidSplitCut(source, offset)) return;
    seen.add(offset);
    candidates.push({ offset, gapStart, gapEnd });
  };

  for (const match of source.matchAll(/\s+/g)) {
    const gapStart = match.index;
    const gapEnd = gapStart + match[0].length;
    addCandidate(gapStart, gapStart, gapEnd);
  }

  for (const match of source.matchAll(/[\u2014—]+/g)) {
    const start = match.index;
    const end = start + match[0].length;
    // Only add tight em-dash edges when not already bordered by whitespace
    if (start > 0 && !/\s/.test(source[start - 1])) {
      addCandidate(start, start, start);
    }
    if (end < source.length && !/\s/.test(source[end])) {
      addCandidate(end, end, end);
    }
  }

  candidates.sort((a, b) => a.offset - b.offset);
  return candidates;
}

export function snapSplitOffset(
  source: string,
  rawOffset: number,
): SplitBoundary | null {
  if (typeof rawOffset !== 'number' || !Number.isFinite(rawOffset)) {
    return null;
  }

  const candidates = listSplitBoundaries(source);
  if (candidates.length === 0) return null;

  const clamped = Math.min(Math.max(rawOffset, 0), source.length);
  let best: SplitBoundary = candidates[0];
  let bestDist = Infinity;
  let bestIsPunct = false;

  for (const candidate of candidates) {
    let dist = 0;
    if (clamped < candidate.gapStart) {
      dist = candidate.gapStart - clamped;
    } else if (clamped > candidate.gapEnd) {
      dist = clamped - candidate.gapEnd;
    }
    const leftTrimmed = source.slice(0, candidate.offset).trimEnd();
    const isPunct = SENTENCE_END_PUNCT_RE.test(leftTrimmed);

    if (
      dist < bestDist ||
      (dist === bestDist && isPunct && !bestIsPunct)
    ) {
      best = candidate;
      bestDist = dist;
      bestIsPunct = isPunct;
    }
  }

  return best;
}

function normalizeTextForParity(paragraphs: ArticleSentence[][]): string[] {
  return paragraphs.map((paragraph) =>
    paragraph
      .map((sentence) => sentence.text)
      .join('')
      .replace(/\s+/g, ''),
  );
}

function validateRecordMap(
  value: unknown,
  label: string,
  knownIds: Set<string>,
): Record<string, string> {
  if (value === undefined) return {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new SentenceEditError(`${label} must be a key-value object`);
  }

  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      throw new SentenceEditError(`Invalid ${label} key`);
    }
    if (typeof entry !== 'string') {
      throw new SentenceEditError(`${label} entries must be strings`);
    }
    if (!knownIds.has(key)) {
      throw new SentenceEditError(`Unknown sentence ID in ${label}`);
    }
    if (entry.trim().length > 0) {
      result[key] = entry;
    }
  }
  return result;
}

export function restoreArticleSentences(
  existing: Pick<Article, 'paragraphs'>,
  snapshot: {
    paragraphs: ArticleSentence[][];
    translations: Record<string, string>;
    referenceTranslations?: Record<string, string>;
    backTranslations?: Record<string, string>;
    activeId: string;
  },
): SentenceEditResult {
  if (!Array.isArray(snapshot.paragraphs) || snapshot.paragraphs.length === 0) {
    throw new SentenceEditError('Restore paragraphs must be a non-empty array');
  }
  if (snapshot.paragraphs.length !== existing.paragraphs.length) {
    throw new SentenceEditError('Restore paragraph count does not match article');
  }

  const knownIds = new Set<string>();
  const normalizedParagraphs: ArticleSentence[][] = snapshot.paragraphs.map(
    (paragraph, pIdx) => {
      if (!Array.isArray(paragraph) || paragraph.length === 0) {
        throw new SentenceEditError('Restore paragraphs must not be empty');
      }
      return paragraph.map((sentence, sIdx) => {
        if (
          typeof sentence !== 'object' ||
          sentence === null ||
          typeof sentence.id !== 'string' ||
          typeof sentence.text !== 'string'
        ) {
          throw new SentenceEditError('Invalid sentence entry in restore snapshot');
        }
        const expectedId = `p${pIdx}-s${sIdx}`;
        const match = SENTENCE_ID_RE.exec(sentence.id);
        if (!match || sentence.id !== expectedId) {
          throw new SentenceEditError('Restore sentence IDs must be sequential');
        }
        const trimmed = sentence.text.trim();
        if (!trimmed) {
          throw new SentenceEditError('Restore sentence text must not be empty');
        }
        knownIds.add(expectedId);
        return { id: expectedId, text: trimmed };
      });
    },
  );

  const existingParity = normalizeTextForParity(existing.paragraphs);
  const nextParity = normalizeTextForParity(normalizedParagraphs);
  for (let i = 0; i < existingParity.length; i++) {
    if (existingParity[i] !== nextParity[i]) {
      throw new SentenceEditError('Restore snapshot text does not match article');
    }
  }

  const translations = validateRecordMap(
    snapshot.translations,
    'translations',
    knownIds,
  );
  const referenceTranslations = validateRecordMap(
    snapshot.referenceTranslations,
    'referenceTranslations',
    knownIds,
  );
  const backTranslations = validateRecordMap(
    snapshot.backTranslations,
    'backTranslations',
    knownIds,
  );

  if (typeof snapshot.activeId !== 'string' || !knownIds.has(snapshot.activeId)) {
    throw new SentenceEditError('Restore activeId must exist in article');
  }

  return {
    paragraphs: normalizedParagraphs,
    translations,
    referenceTranslations,
    backTranslations,
    activeId: snapshot.activeId,
  };
}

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
  referenceTranslations: Record<string, string>,
  nextReferenceTranslations: Record<string, string>,
  backTranslations: Record<string, string>,
  nextBackTranslations: Record<string, string>,
): ArticleSentence[] {
  return paragraph.map((sentence, sIdx) => {
    const nextId = `p${pIdx}-s${sIdx}`;
    copyTrimmedRecord(translations, sentence.id, nextId, nextTranslations);
    copyTrimmedRecord(
      referenceTranslations,
      sentence.id,
      nextId,
      nextReferenceTranslations,
    );
    copyTrimmedRecord(backTranslations, sentence.id, nextId, nextBackTranslations);
    return { id: nextId, text: sentence.text };
  });
}

function rebuildArticleSentences(
  paragraphs: ArticleSentence[][],
  translations: Record<string, string>,
  referenceTranslations: Record<string, string>,
  backTranslations: Record<string, string>,
  affectedPIdx: number,
  nextParagraph: ArticleSentence[],
): {
  paragraphs: ArticleSentence[][];
  translations: Record<string, string>;
  referenceTranslations: Record<string, string>;
  backTranslations: Record<string, string>;
} {
  const nextTranslations: Record<string, string> = {};
  const nextReferenceTranslations: Record<string, string> = {};
  const nextBackTranslations: Record<string, string> = {};
  const nextParagraphs = paragraphs.map((paragraph, pIdx) => {
    if (pIdx !== affectedPIdx) {
      for (const sentence of paragraph) {
        copyTrimmedRecord(translations, sentence.id, sentence.id, nextTranslations);
        copyTrimmedRecord(
          referenceTranslations,
          sentence.id,
          sentence.id,
          nextReferenceTranslations,
        );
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
      referenceTranslations,
      nextReferenceTranslations,
      backTranslations,
      nextBackTranslations,
    );
  });

  return {
    paragraphs: nextParagraphs,
    translations: nextTranslations,
    referenceTranslations: nextReferenceTranslations,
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
  article: Pick<
    Article,
    'paragraphs' | 'translations' | 'referenceTranslations' | 'backTranslations'
  >,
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

  const sourceReferenceTranslations = article.referenceTranslations ?? {};
  const mergedReferenceTranslation = joinTranslations(
    sourceReferenceTranslations[left.id],
    sourceReferenceTranslations[right.id],
  );
  const remappedReferenceTranslations = { ...sourceReferenceTranslations };
  delete remappedReferenceTranslations[right.id];
  if (mergedReferenceTranslation) {
    remappedReferenceTranslations[left.id] = mergedReferenceTranslation;
  } else {
    delete remappedReferenceTranslations[left.id];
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
    remappedReferenceTranslations,
    remappedBackTranslations,
    location.pIdx,
    nextParagraph,
  );

  return {
    paragraphs: rebuilt.paragraphs,
    translations: rebuilt.translations,
    referenceTranslations: rebuilt.referenceTranslations,
    backTranslations: rebuilt.backTranslations,
    activeId: `p${location.pIdx}-s${leftIdx}`,
  };
}

export function splitSentenceAtOffset(
  article: Pick<
    Article,
    'paragraphs' | 'translations' | 'referenceTranslations' | 'backTranslations'
  >,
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

  const sourceReferenceTranslations = article.referenceTranslations ?? {};
  const originalReferenceTranslation = sourceReferenceTranslations[location.sentence.id];
  const remappedReferenceTranslations = { ...sourceReferenceTranslations };
  if (
    typeof originalReferenceTranslation === 'string' &&
    originalReferenceTranslation.trim()
  ) {
    remappedReferenceTranslations[location.sentence.id] = originalReferenceTranslation;
  }
  delete remappedReferenceTranslations[`${location.sentence.id}__split`];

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
    remappedReferenceTranslations,
    remappedBackTranslations,
    location.pIdx,
    nextParagraph,
  );

  return {
    paragraphs: rebuilt.paragraphs,
    translations: rebuilt.translations,
    referenceTranslations: rebuilt.referenceTranslations,
    backTranslations: rebuilt.backTranslations,
    activeId: `p${location.pIdx}-s${location.sIdx}`,
  };
}
