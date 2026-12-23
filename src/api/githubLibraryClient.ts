import type { Article } from '../types/article.ts';
import type {
  GithubLibraryConfigPublic,
  GithubLibraryConfigUpdate,
  GithubLibraryIndexResponse,
} from '../types/githubLibrary.ts';
import { ApiError } from './client.ts';

const GITHUB_LIBRARY_TIMEOUT_MS = 20_000;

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

async function requestGithubLibraryJson<T>(
  input: string,
  init?: RequestInit,
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, GITHUB_LIBRARY_TIMEOUT_MS);

  try {
    const res = await fetch(input, {
      ...init,
      signal: controller.signal,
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
  } catch (err) {
    if (timedOut) {
      throw new ApiError('请求超时，请检查本地服务或网络', 408);
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timeoutId);
  }
}

export async function getGithubLibraryConfig(): Promise<GithubLibraryConfigPublic> {
  return requestGithubLibraryJson<GithubLibraryConfigPublic>(
    '/api/github-library/config',
  );
}

export async function saveGithubLibraryConfig(
  payload: GithubLibraryConfigUpdate,
): Promise<GithubLibraryConfigPublic> {
  return requestGithubLibraryJson<GithubLibraryConfigPublic>(
    '/api/github-library/config',
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
  );
}

export async function fetchGithubLibraryIndex(): Promise<GithubLibraryIndexResponse> {
  return requestGithubLibraryJson<GithubLibraryIndexResponse>(
    '/api/github-library/index',
  );
}

export async function importGithubLibraryArticle(
  id: string,
  repo: string,
  updatedAt?: string,
): Promise<Article> {
  const data = await requestGithubLibraryJson<{ article: Article }>(
    '/api/github-library/import',
    {
      method: 'POST',
      body: JSON.stringify({ id, repo, updatedAt }),
    },
  );
  return data.article;
}

export async function updateGithubLibraryArticle(
  id: string,
  repo: string,
  updatedAt?: string,
): Promise<Article> {
  const data = await requestGithubLibraryJson<{ article: Article }>(
    '/api/github-library/update',
    {
      method: 'POST',
      body: JSON.stringify({ id, repo, updatedAt }),
    },
  );
  return data.article;
}
