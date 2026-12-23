import type {
  Article,
  ArticleSummary,
  CreateArticleRequest,
  PatchBackTranslationsResponse,
  PatchTranslationsResponse,
  SentenceEditRequest,
  SentenceEditResponse,
} from '../types/article.ts';

const DEFAULT_TIMEOUT_MS = 15_000;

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
  const shouldTimeout = !init?.keepalive;
  const controller = shouldTimeout ? new AbortController() : null;
  let timedOut = false;
  let timeoutId: ReturnType<typeof globalThis.setTimeout> | undefined;

  const callerSignal = init?.signal;
  const handleCallerAbort = () => {
    controller?.abort(callerSignal?.reason);
  };

  if (controller) {
    if (callerSignal) {
      if (callerSignal.aborted) {
        controller.abort(callerSignal.reason);
      } else {
        callerSignal.addEventListener('abort', handleCallerAbort, { once: true });
      }
    }
    timeoutId = globalThis.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, DEFAULT_TIMEOUT_MS);
  }

  try {
    const res = await fetch(input, {
      ...init,
      signal: controller ? controller.signal : callerSignal,
      headers: {
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
    });

    if (!res.ok) {
      throw new ApiError(await parseErrorMessage(res), res.status);
    }

    if (res.status === 204 || res.headers.get('content-length') === '0') {
      return undefined as T;
    }

    const contentType = res.headers.get('content-type') ?? '';
    if (contentType && !/\bjson\b/i.test(contentType)) {
      throw new ApiError('Unexpected response format', res.status);
    }

    return (await res.json()) as T;
  } catch (err) {
    if (timedOut) {
      throw new ApiError('请求超时，请检查本地服务', 408);
    }
    throw err;
  } finally {
    if (timeoutId !== undefined) {
      globalThis.clearTimeout(timeoutId);
    }
    if (callerSignal && controller) {
      callerSignal.removeEventListener('abort', handleCallerAbort);
    }
  }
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

export async function patchBackTranslations(
  id: string,
  backTranslations: Record<string, string>,
  options?: { keepalive?: boolean },
): Promise<PatchBackTranslationsResponse> {
  return requestJson<PatchBackTranslationsResponse>(
    `/api/articles/${encodeURIComponent(id)}/back-translations`,
    {
      method: 'PATCH',
      body: JSON.stringify({ backTranslations }),
      keepalive: options?.keepalive,
    },
  );
}

export async function editSentences(
  id: string,
  payload: SentenceEditRequest,
): Promise<SentenceEditResponse> {
  return requestJson<SentenceEditResponse>(
    `/api/articles/${encodeURIComponent(id)}/sentences`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export async function deleteArticle(id: string): Promise<void> {
  await requestJson<{ ok: boolean }>(`/api/articles/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}
