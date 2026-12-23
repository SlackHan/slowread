export interface ArticleSentence {
  id: string;
  text: string;
}

export type GithubLibraryCategory = 'exam' | 'press';

export interface RemoteSourceMeta {
  provider: 'github';
  repo: string;
  remoteId: string;
  updatedAt: string;
  source?: string;
  url?: string;
  category?: GithubLibraryCategory;
  year?: number | string;
}

export interface Article {
  id: string;
  title: string;
  paragraphs: ArticleSentence[][];
  translations: Record<string, string>;
  referenceTranslations?: Record<string, string>;
  backTranslations?: Record<string, string>;
  remoteSource?: RemoteSourceMeta;
  createdAt: string;
  updatedAt: string;
}

export interface ArticleSummary {
  id: string;
  title: string;
  sentenceCount: number;
  translatedCount: number;
  hasReference?: boolean;
  createdAt: string;
  updatedAt: string;
  remoteSource?: RemoteSourceMeta;
}

export interface CreateArticleRequest {
  title?: string;
  content: string;
}

export interface PatchTranslationsRequest {
  translations: Record<string, string>;
}

export interface PatchTranslationsResponse {
  updatedAt: string;
  translatedCount: number;
}

export interface PatchBackTranslationsRequest {
  backTranslations: Record<string, string>;
}

export interface PatchBackTranslationsResponse {
  updatedAt: string;
  reviewedCount: number;
}

export interface MergeSentencesRequest {
  action: 'merge';
  sentenceId: string;
  withSentenceId?: string;
}

export interface SplitSentenceRequest {
  action: 'split';
  sentenceId: string;
  offset: number;
}

export interface RestoreSentencesRequest {
  action: 'restore';
  paragraphs: ArticleSentence[][];
  translations: Record<string, string>;
  referenceTranslations?: Record<string, string>;
  backTranslations?: Record<string, string>;
  activeId: string;
}

export type SentenceEditRequest =
  | MergeSentencesRequest
  | SplitSentenceRequest
  | RestoreSentencesRequest;

export interface SentenceEditResponse {
  article: Article;
  activeId: string;
}
