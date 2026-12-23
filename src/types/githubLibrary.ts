import type { Article, GithubLibraryCategory } from './article.ts';

export const DEFAULT_GITHUB_LIBRARY_REPO = 'SlackHan/slowread-library';

export interface GithubLibraryConfigPublic {
  repo: string;
  hasToken: boolean;
}

export interface GithubLibraryConfigUpdate {
  repo: string;
  token?: string;
  clearToken?: boolean;
}

export interface GithubLibraryIndexItem {
  id: string;
  title: string;
  source: string;
  category: GithubLibraryCategory;
  sentence_count: number;
  updated_at: string;
}

export interface GithubLibraryIndexResponse {
  repo: string;
  items: GithubLibraryIndexItem[];
}

export interface GithubLibraryImportRequest {
  id: string;
  repo: string;
  updatedAt?: string;
}

export interface GithubLibraryImportResponse {
  article: Article;
}

export interface GithubLibraryUpdateRequest {
  id: string;
  repo: string;
  updatedAt?: string;
}

export interface GithubLibraryUpdateResponse {
  article: Article;
}
