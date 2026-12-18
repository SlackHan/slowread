export interface ArticleSentence {
  id: string;
  text: string;
}

export interface Article {
  id: string;
  title: string;
  paragraphs: ArticleSentence[][];
  translations: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

export interface ArticleSummary {
  id: string;
  title: string;
  sentenceCount: number;
  translatedCount: number;
  createdAt: string;
  updatedAt: string;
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
