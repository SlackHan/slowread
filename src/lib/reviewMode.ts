import type { ArticleSentence } from '../types/article.ts';

export function hasNonEmptyText(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

export function getReviewPrompt(
  translations: Record<string, string>,
  sentenceId: string,
  referenceTranslations?: Record<string, string>,
): string | null {
  if (hasNonEmptyText(translations[sentenceId])) {
    return translations[sentenceId];
  }
  if (referenceTranslations && hasNonEmptyText(referenceTranslations[sentenceId])) {
    return referenceTranslations[sentenceId];
  }
  return null;
}

export function isReviewableSentence(
  translations: Record<string, string>,
  sentenceId: string,
  referenceTranslations?: Record<string, string>,
): boolean {
  return getReviewPrompt(translations, sentenceId, referenceTranslations) !== null;
}

export function listReviewableSentenceIds(
  paragraphs: ArticleSentence[][],
  translations: Record<string, string>,
  referenceTranslations?: Record<string, string>,
): string[] {
  const ids: string[] = [];
  for (const paragraph of paragraphs) {
    for (const sentence of paragraph) {
      if (isReviewableSentence(translations, sentence.id, referenceTranslations)) {
        ids.push(sentence.id);
      }
    }
  }
  return ids;
}

export function countReviewStats(
  paragraphs: ArticleSentence[][],
  translations: Record<string, string>,
  backTranslations: Record<string, string> | undefined,
  referenceTranslations?: Record<string, string>,
): { reviewableCount: number; reviewedCount: number } {
  let reviewableCount = 0;
  let reviewedCount = 0;
  const backs = backTranslations ?? {};

  for (const paragraph of paragraphs) {
    for (const sentence of paragraph) {
      if (!isReviewableSentence(translations, sentence.id, referenceTranslations)) {
        continue;
      }
      reviewableCount += 1;
      if (hasNonEmptyText(backs[sentence.id])) {
        reviewedCount += 1;
      }
    }
  }

  return { reviewableCount, reviewedCount };
}

export function findAdjacentReviewableId(
  reviewableIds: readonly string[],
  currentId: string,
  delta: number,
): string | null {
  const index = reviewableIds.indexOf(currentId);
  if (index === -1) {
    if (delta >= 0) return reviewableIds[0] ?? null;
    return reviewableIds[reviewableIds.length - 1] ?? null;
  }
  return reviewableIds[index + delta] ?? null;
}

export function firstUnreviewedId(
  reviewableIds: readonly string[],
  backTranslations: Record<string, string> | undefined,
): string | null {
  const backs = backTranslations ?? {};
  const pending = reviewableIds.find((id) => !hasNonEmptyText(backs[id]));
  return pending ?? reviewableIds[0] ?? null;
}

export function collectSentenceIds(
  paragraphs: ArticleSentence[][],
): Set<string> {
  const ids = new Set<string>();
  for (const paragraph of paragraphs) {
    for (const sentence of paragraph) {
      ids.add(sentence.id);
    }
  }
  return ids;
}
