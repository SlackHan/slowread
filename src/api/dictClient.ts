import type { DictEntry, DictLookupResponse } from '../types/dict.ts';

const MAX_CACHE_ENTRIES = 200;
const REQUEST_TIMEOUT_MS = 8_000;

const lookupCache = new Map<string, DictEntry | null>();

export class DictClientError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'DictClientError';
    this.status = status;
  }
}

function cacheSet(key: string, value: DictEntry | null): void {
  if (lookupCache.has(key)) {
    lookupCache.delete(key);
  } else if (lookupCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = lookupCache.keys().next().value;
    if (oldestKey !== undefined) {
      lookupCache.delete(oldestKey);
    }
  }
  lookupCache.set(key, value);
}

export function getCachedWord(query: string): { hit: true; entry: DictEntry | null } | { hit: false } {
  const key = query.trim().toLowerCase();
  if (!lookupCache.has(key)) {
    return { hit: false };
  }
  const value = lookupCache.get(key) ?? null;
  // Refresh LRU order
  lookupCache.delete(key);
  lookupCache.set(key, value);
  return { hit: true, entry: value };
}

export function clearDictCache(): void {
  lookupCache.clear();
}

export async function lookupWord(
  query: string,
  signal?: AbortSignal,
): Promise<DictLookupResponse> {
  const normalized = query.trim();
  const key = normalized.toLowerCase();
  const cached = getCachedWord(key);
  if (cached.hit) {
    return { query: normalized, entry: cached.entry };
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const res = await fetch(`/api/dict?q=${encodeURIComponent(normalized)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    const contentType = res.headers.get('content-type') ?? '';
    const isJson = contentType.includes('application/json');
    const body = isJson ? ((await res.json()) as { error?: string } & Partial<DictLookupResponse>) : null;

    if (!res.ok) {
      throw new DictClientError(
        body?.error ?? `Dictionary request failed (${res.status})`,
        res.status,
      );
    }

    const entry = body?.entry ?? null;
    cacheSet(key, entry);
    return {
      query: body?.query ?? normalized,
      entry,
    };
  } finally {
    window.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}
