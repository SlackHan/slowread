import type {
  Article,
  ArticleSummary,
  CreateArticleRequest,
  PatchTranslationsResponse,
} from '../types/article.ts';

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function parseErrorMessage(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: unknown };
    if (typeof data.error === 'string' && data.error.trim().length > 0) {
      return data.error;
    }
  } catch {
    // Ignore non-JSON error bodies
  }
  return `Request failed (${res.status})`;
}

async function requestJson<T>(input: string, init?: RequestInit): Promise<T> {
  const res = await fetch(input, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });

  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }

  return (await res.json()) as T;
}

export async function listArticles(): Promise<ArticleSummary[]> {
  const data = await requestJson<{ articles: ArticleSummary[] }>('/api/articles');
  return data.articles;
}

export async function getArticle(id: string): Promise<Article> {
  const data = await requestJson<{ article: Article }>(
    `/api/articles/${encodeURIComponent(id)}`,
  );
  return data.article;
}

export async function createArticle(
  payload: CreateArticleRequest,
): Promise<Article> {
  const data = await requestJson<{ article: Article }>('/api/articles', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.article;
}

export async function patchTranslations(
  id: string,
  translations: Record<string, string>,
  options?: { keepalive?: boolean },
): Promise<PatchTranslationsResponse> {
  return requestJson<PatchTranslationsResponse>(
    `/api/articles/${encodeURIComponent(id)}/translations`,
    {
      method: 'PATCH',
      body: JSON.stringify({ translations }),
      keepalive: options?.keepalive,
    },
  );
}

export async function deleteArticle(id: string): Promise<void> {
  await requestJson<{ ok: boolean }>(`/api/articles/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}
