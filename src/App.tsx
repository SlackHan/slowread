import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import {
  createArticle,
  deleteArticle,
  editSentences,
  getArticle,
  listArticles,
  patchBackTranslations,
  patchTranslations,
} from './api/client.ts';
import { ArticleReader } from './components/ArticleReader.tsx';
import {
  extractTitleFromFilename,
  isSupportedTextFile,
  LibrarySheet,
  MAX_IMPORT_FILE_BYTES,
} from './components/LibrarySheet.tsx';
import type { LibraryTab } from './components/LibrarySheet.tsx';
import { getIsMac, TopBar } from './components/TopBar.tsx';
import type { LayoutMode, VisibilityMode } from './components/TopBar.tsx';
import {
  collectSentenceIds,
  countReviewStats,
} from './lib/reviewMode.ts';
import type {
  Article,
  ArticleSentence,
  ArticleSummary,
  CreateArticleRequest,
  SentenceEditRequest,
} from './types/article.ts';

function splitDisplayTitle(title: string): { main: string; subtitle: string | null } {
  const normalized = title.replace(
    /\b(Text|Part|Unit|Section|Chapter|Vol|No\.?)\s+(\d+)/gi,
    '$1\u00A0$2',
  );
  if (HAS_CJK_RE.test(normalized)) {
    const match = normalized.match(/^(.+?)\s*[（(]([^）)]+)[）)]\s*$/);
    if (match && match[1].trim() && match[2].trim()) {
      return { main: match[1].trim(), subtitle: match[2].trim() };
    }
  }
  return { main: normalized, subtitle: null };
}

const HAS_CJK_RE = /[\u4e00-\u9fff]/;

interface StructureUndoSnapshot {
  paragraphs: ArticleSentence[][];
  translations: Record<string, string>;
  referenceTranslations?: Record<string, string>;
  backTranslations: Record<string, string>;
  activeId: string;
}

const MAX_STRUCTURE_UNDO = 10;

function cloneStructureSnapshot(
  article: Article,
  translations: Record<string, string>,
  backTranslations: Record<string, string>,
  activeId: string,
): StructureUndoSnapshot {
  return {
    paragraphs: article.paragraphs.map((paragraph) =>
      paragraph.map((sentence) => ({ id: sentence.id, text: sentence.text })),
    ),
    translations: { ...translations },
    ...(article.referenceTranslations
      ? { referenceTranslations: { ...article.referenceTranslations } }
      : {}),
    backTranslations: { ...backTranslations },
    activeId,
  };
}

const LAYOUT_STORAGE_KEY = 'ep-layout';
const VISIBILITY_STORAGE_KEY = 'ep-visibility';
const LAST_ARTICLE_STORAGE_KEY = 'ep-last-article-id';
const SAVE_DEBOUNCE_MS = 300;

function readStoredLayout(): LayoutMode {
  try {
    const val = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (val === 'magazine' || val === 'editorial') return val;
  } catch {
    // Ignore storage errors
  }
  return 'editorial';
}

function readStoredVisibility(): VisibilityMode {
  try {
    const val = localStorage.getItem(VISIBILITY_STORAGE_KEY);
    if (val === 'bilingual' || val === 'auto-hide') return val;
  } catch {
    // Ignore storage errors
  }
  return 'bilingual';
}

function readStoredLastArticleId(): string | null {
  try {
    return localStorage.getItem(LAST_ARTICLE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredLastArticleId(id: string | null): void {
  try {
    if (id) {
      localStorage.setItem(LAST_ARTICLE_STORAGE_KEY, id);
    } else {
      localStorage.removeItem(LAST_ARTICLE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

function countStats(
  paragraphs: Article['paragraphs'],
  translations: Record<string, string>,
): { sentenceCount: number; translatedCount: number } {
  let sentenceCount = 0;
  let translatedCount = 0;

  for (const para of paragraphs) {
    for (const sentence of para) {
      sentenceCount += 1;
      if ((translations[sentence.id] ?? '').trim().length > 0) {
        translatedCount += 1;
      }
    }
  }

  return { sentenceCount, translatedCount };
}

function articleToSummary(article: Article): ArticleSummary {
  const { sentenceCount, translatedCount } = countStats(
    article.paragraphs,
    article.translations,
  );
  return {
    id: article.id,
    title: article.title,
    sentenceCount,
    translatedCount,
    createdAt: article.createdAt,
    updatedAt: article.updatedAt,
    ...(article.remoteSource ? { remoteSource: article.remoteSource } : {}),
  };
}

function sortSummariesByUpdated(items: ArticleSummary[]): ArticleSummary[] {
  return [...items].sort((a, b) => {
    const updatedDiff = b.updatedAt.localeCompare(a.updatedAt);
    if (updatedDiff !== 0) return updatedDiff;
    const createdDiff = b.createdAt.localeCompare(a.createdAt);
    if (createdDiff !== 0) return createdDiff;
    return a.id.localeCompare(b.id);
  });
}

function collectSaveErrorArticleIds(
  translationErrors: Map<string, string>,
  backTranslationErrors: Map<string, string>,
): Set<string> {
  return new Set([...translationErrors.keys(), ...backTranslationErrors.keys()]);
}

function dragEventHasFiles(e: DragEvent): boolean {
  const types = e.dataTransfer?.types;
  if (!types) return false;
  return Array.from(types).includes('Files');
}

async function fetchInitialLibrary(): Promise<{
  list: ArticleSummary[];
  article: Article | null;
}> {
  const list = await listArticles();
  if (list.length === 0) {
    return { list, article: null };
  }

  const storedId = readStoredLastArticleId();
  const initialId =
    storedId && list.some((item) => item.id === storedId)
      ? storedId
      : list[0].id;

  return { list, article: await getArticle(initialId) };
}

interface ViewTransitionLike {
  finished: Promise<void>;
}

type DocumentWithViewTransition = Document & {
  startViewTransition?: (updateCallback: () => void) => ViewTransitionLike;
};

function runModeTransition(update: () => void): void {
  const doc = document as DocumentWithViewTransition;
  const root = document.documentElement;
  if (
    typeof doc.startViewTransition !== 'function' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    root.dataset.vt !== undefined
  ) {
    update();
    return;
  }

  let applied = false;
  const runUpdate = () => {
    if (applied) return;
    applied = true;
    flushSync(update);
  };

  root.dataset.vt = 'mode';
  try {
    const transition = doc.startViewTransition(runUpdate);
    void transition.finished
      .catch(() => {})
      .finally(() => {
        if (root.dataset.vt === 'mode') {
          delete root.dataset.vt;
        }
      });
  } catch {
    if (root.dataset.vt === 'mode') {
      delete root.dataset.vt;
    }
    if (!applied) {
      update();
    }
  }
}

export function App() {
  const [layout, setLayout] = useState<LayoutMode>(readStoredLayout);
  const [visibility, setVisibility] = useState<VisibilityMode>(
    readStoredVisibility,
  );
  const [lookupResetToken, setLookupResetToken] = useState(0);

  const [articles, setArticles] = useState<ArticleSummary[]>([]);
  const [article, setArticle] = useState<Article | null>(null);
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [backTranslations, setBackTranslations] = useState<Record<string, string>>(
    {},
  );
  const [reviewMode, setReviewMode] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [noticeError, setNoticeError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);

  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryInitialTab, setLibraryInitialTab] =
    useState<LibraryTab>('list');
  const [isWindowDragging, setIsWindowDragging] = useState(false);
  const [structureBusy, setStructureBusy] = useState(false);
  const [structureUndoByArticle, setStructureUndoByArticle] = useState<
    Record<string, StructureUndoSnapshot[]>
  >({});
  const structureBusyRef = useRef(false);

  const { sentenceCount, translatedCount } = useMemo(() => {
    if (!article) return { sentenceCount: 0, translatedCount: 0 };
    return countStats(article.paragraphs, translations);
  }, [article, translations]);

  const { reviewableCount, reviewedCount } = useMemo(() => {
    if (!article) return { reviewableCount: 0, reviewedCount: 0 };
    return countReviewStats(
      article.paragraphs,
      translations,
      backTranslations,
      article.referenceTranslations,
    );
  }, [article, translations, backTranslations]);

  const reviewModeActive = reviewMode && reviewableCount > 0;

  const pendingPatchesRef = useRef<Map<string, Record<string, string>>>(new Map());
  const heldTranslationPatchesRef = useRef<Map<string, Record<string, string>>>(
    new Map(),
  );
  const pendingBackPatchesRef = useRef<Map<string, Record<string, string>>>(
    new Map(),
  );
  const inFlightSavesRef = useRef<Map<string, Promise<void>>>(new Map());
  const inFlightBackSavesRef = useRef<Map<string, Promise<void>>>(new Map());
  const translationSaveErrorsRef = useRef<Map<string, string>>(new Map());
  const backTranslationSaveErrorsRef = useRef<Map<string, string>>(new Map());
  const deletedIdsRef = useRef<Set<string>>(new Set());
  const activeArticleIdRef = useRef<string | null>(null);
  const libraryOpenRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const savedResetTimerRef = useRef<number | null>(null);
  const articlesRef = useRef<ArticleSummary[]>([]);
  const loadSeqRef = useRef(0);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    articlesRef.current = articles;
  }, [articles]);

  useEffect(() => {
    activeArticleIdRef.current = article?.id ?? null;
  }, [article?.id]);

  useEffect(() => {
    libraryOpenRef.current = libraryOpen;
  }, [libraryOpen]);

  // Reflect active article title in browser tab / desktop window title bar
  useEffect(() => {
    document.title = article?.title
      ? `${article.title} — Slow Reading`
      : 'Slow Reading';
  }, [article?.title]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      if (savedResetTimerRef.current !== null) {
        window.clearTimeout(savedResetTimerRef.current);
      }
    };
  }, []);

  // Keep a lightweight SSE heartbeat in production so the desktop launcher
  // can shut down the local server cleanly after the app window closes.
  useEffect(() => {
    if (!import.meta.env.PROD || typeof EventSource === 'undefined') {
      return;
    }
    const source = new EventSource('/api/session');
    return () => {
      source.close();
    };
  }, []);

  // Sync layout & visibility attributes on <html> and persist to localStorage
  useLayoutEffect(() => {
    document.documentElement.dataset.layout = layout;
    document.documentElement.dataset.visibility = visibility;
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, layout);
      localStorage.setItem(VISIBILITY_STORAGE_KEY, visibility);
    } catch {
      // Ignore storage errors
    }
  }, [layout, visibility]);

  // Toggle spotlight focus class on <body>
  useEffect(() => {
    document.body.classList.toggle('is-focusing', activeId !== null);
    return () => {
      document.body.classList.remove('is-focusing');
    };
  }, [activeId]);

  const hasArticleSaveError = useCallback((articleId: string) => {
    return (
      translationSaveErrorsRef.current.has(articleId) ||
      backTranslationSaveErrorsRef.current.has(articleId)
    );
  }, []);

  const clearArticleSaveErrors = useCallback((articleId: string) => {
    translationSaveErrorsRef.current.delete(articleId);
    backTranslationSaveErrorsRef.current.delete(articleId);
  }, []);

  const syncSaveErrorUI = useCallback(() => {
    const translationErrors = translationSaveErrorsRef.current;
    const backErrors = backTranslationSaveErrorsRef.current;
    const articleIds = collectSaveErrorArticleIds(translationErrors, backErrors);
    if (articleIds.size === 0) {
      setSaveError(null);
      return;
    }
    const activeIdNow = activeArticleIdRef.current;
    if (activeIdNow && articleIds.has(activeIdNow)) {
      setSaveError(
        translationErrors.get(activeIdNow) ??
          backErrors.get(activeIdNow) ??
          '保存失败，点击重试',
      );
      return;
    }
    const firstErr =
      translationErrors.values().next().value ?? backErrors.values().next().value;
    setSaveError(
      articleIds.size > 1
        ? '部分文章保存失败，点击重试'
        : (firstErr ?? '保存失败，点击重试'),
    );
  }, []);

  const runSave = useCallback(
    async (articleId: string, options?: { keepalive?: boolean }): Promise<void> => {
      if (deletedIdsRef.current.has(articleId)) {
        pendingPatchesRef.current.delete(articleId);
        translationSaveErrorsRef.current.delete(articleId);
        syncSaveErrorUI();
        return;
      }

      const pending = pendingPatchesRef.current.get(articleId);
      if (!pending || Object.keys(pending).length === 0) {
        pendingPatchesRef.current.delete(articleId);
        return;
      }
      pendingPatchesRef.current.delete(articleId);

      if (!options?.keepalive) {
        if (savedResetTimerRef.current !== null) {
          window.clearTimeout(savedResetTimerRef.current);
          savedResetTimerRef.current = null;
        }
        setSaveState('saving');
      }

      let failed = false;
      let keepalive = Boolean(options?.keepalive);
      let patch = pending;

      while (true) {
        try {
          const res = await patchTranslations(
            articleId,
            patch,
            keepalive ? { keepalive: true } : undefined,
          );
          if (deletedIdsRef.current.has(articleId)) {
            translationSaveErrorsRef.current.delete(articleId);
            return;
          }

          translationSaveErrorsRef.current.delete(articleId);
          setArticles((prev) => {
            const updated = prev.map((item) => {
              if (item.id !== articleId) return item;
              if (item.updatedAt.localeCompare(res.updatedAt) > 0) return item;
              return {
                ...item,
                updatedAt: res.updatedAt,
                translatedCount: res.translatedCount,
              };
            });
            return libraryOpenRef.current ? updated : sortSummariesByUpdated(updated);
          });

          if (!keepalive) {
            const savedAt = new Date(res.updatedAt);
            const hh = String(savedAt.getHours()).padStart(2, '0');
            const mm = String(savedAt.getMinutes()).padStart(2, '0');
            setLastSavedTime(`${hh}:${mm}`);
          }
        } catch {
          failed = true;
          if (!deletedIdsRef.current.has(articleId)) {
            const newer = pendingPatchesRef.current.get(articleId);
            pendingPatchesRef.current.set(articleId, {
              ...patch,
              ...(newer ?? {}),
            });
            translationSaveErrorsRef.current.set(articleId, '保存失败，点击重试');
          }
        } finally {
          if (document.visibilityState === 'visible' || !keepalive) {
            syncSaveErrorUI();
          }
        }

        if (failed) return;

        if (
          keepalive ||
          !pendingPatchesRef.current.has(articleId) ||
          deletedIdsRef.current.has(articleId)
        ) {
          return;
        }

        const nextPending = pendingPatchesRef.current.get(articleId);
        if (!nextPending || Object.keys(nextPending).length === 0) {
          pendingPatchesRef.current.delete(articleId);
          return;
        }
        pendingPatchesRef.current.delete(articleId);
        patch = nextPending;
        keepalive = false;
      }
    },
    [syncSaveErrorUI],
  );

  const flushArticle = useCallback(
    (articleId: string, options?: { keepalive?: boolean }): Promise<void> => {
      if (deletedIdsRef.current.has(articleId)) {
        pendingPatchesRef.current.delete(articleId);
        translationSaveErrorsRef.current.delete(articleId);
        syncSaveErrorUI();
        return Promise.resolve();
      }

      const existing = inFlightSavesRef.current.get(articleId);
      if (existing) {
        if (options?.keepalive && pendingPatchesRef.current.has(articleId)) {
          return runSave(articleId, { keepalive: true });
        }
        return existing;
      }

      if (!pendingPatchesRef.current.has(articleId)) {
        return Promise.resolve();
      }

      const promise = runSave(articleId, options).finally(() => {
        if (inFlightSavesRef.current.get(articleId) === promise) {
          inFlightSavesRef.current.delete(articleId);
        }
        const hasAnyPendingOrInFlight =
          pendingPatchesRef.current.size > 0 ||
          inFlightSavesRef.current.size > 0 ||
          pendingBackPatchesRef.current.size > 0 ||
          inFlightBackSavesRef.current.size > 0;
        if (!options?.keepalive) {
          if (
            translationSaveErrorsRef.current.size > 0 ||
            backTranslationSaveErrorsRef.current.size > 0
          ) {
            setSaveState('idle');
          } else if (!hasAnyPendingOrInFlight) {
            setSaveState('saved');
            if (savedResetTimerRef.current !== null) {
              window.clearTimeout(savedResetTimerRef.current);
            }
            savedResetTimerRef.current = window.setTimeout(() => {
              setSaveState('idle');
              savedResetTimerRef.current = null;
            }, 3200);
          }
        }
        if (document.visibilityState === 'visible' || !options?.keepalive) {
          syncSaveErrorUI();
        }
      });

      inFlightSavesRef.current.set(articleId, promise);
      return promise;
    },
    [runSave, syncSaveErrorUI],
  );

  const runBackSave = useCallback(
    async (articleId: string, options?: { keepalive?: boolean }): Promise<void> => {
      if (deletedIdsRef.current.has(articleId)) {
        pendingBackPatchesRef.current.delete(articleId);
        backTranslationSaveErrorsRef.current.delete(articleId);
        syncSaveErrorUI();
        return;
      }

      const pending = pendingBackPatchesRef.current.get(articleId);
      if (!pending || Object.keys(pending).length === 0) {
        pendingBackPatchesRef.current.delete(articleId);
        return;
      }
      pendingBackPatchesRef.current.delete(articleId);

      if (!options?.keepalive) {
        if (savedResetTimerRef.current !== null) {
          window.clearTimeout(savedResetTimerRef.current);
          savedResetTimerRef.current = null;
        }
        setSaveState('saving');
      }

      let failed = false;
      let keepalive = Boolean(options?.keepalive);
      let patch = pending;

      while (true) {
        try {
          const res = await patchBackTranslations(
            articleId,
            patch,
            keepalive ? { keepalive: true } : undefined,
          );
          if (deletedIdsRef.current.has(articleId)) {
            backTranslationSaveErrorsRef.current.delete(articleId);
            return;
          }

          backTranslationSaveErrorsRef.current.delete(articleId);
          setArticles((prev) => {
            const updated = prev.map((item) => {
              if (item.id !== articleId) return item;
              if (item.updatedAt.localeCompare(res.updatedAt) > 0) return item;
              return {
                ...item,
                updatedAt: res.updatedAt,
              };
            });
            return libraryOpenRef.current ? updated : sortSummariesByUpdated(updated);
          });

          if (!keepalive) {
            const savedAt = new Date(res.updatedAt);
            const hh = String(savedAt.getHours()).padStart(2, '0');
            const mm = String(savedAt.getMinutes()).padStart(2, '0');
            setLastSavedTime(`${hh}:${mm}`);
          }
        } catch {
          failed = true;
          if (!deletedIdsRef.current.has(articleId)) {
            const newer = pendingBackPatchesRef.current.get(articleId);
            pendingBackPatchesRef.current.set(articleId, {
              ...patch,
              ...(newer ?? {}),
            });
            backTranslationSaveErrorsRef.current.set(articleId, '保存失败，点击重试');
          }
        } finally {
          if (document.visibilityState === 'visible' || !keepalive) {
            syncSaveErrorUI();
          }
        }

        if (failed) return;

        if (
          keepalive ||
          !pendingBackPatchesRef.current.has(articleId) ||
          deletedIdsRef.current.has(articleId)
        ) {
          return;
        }

        const nextPending = pendingBackPatchesRef.current.get(articleId);
        if (!nextPending || Object.keys(nextPending).length === 0) {
          pendingBackPatchesRef.current.delete(articleId);
          return;
        }
        pendingBackPatchesRef.current.delete(articleId);
        patch = nextPending;
        keepalive = false;
      }
    },
    [syncSaveErrorUI],
  );

  const flushBackArticle = useCallback(
    (articleId: string, options?: { keepalive?: boolean }): Promise<void> => {
      if (deletedIdsRef.current.has(articleId)) {
        pendingBackPatchesRef.current.delete(articleId);
        backTranslationSaveErrorsRef.current.delete(articleId);
        syncSaveErrorUI();
        return Promise.resolve();
      }

      const existing = inFlightBackSavesRef.current.get(articleId);
      if (existing) {
        if (options?.keepalive && pendingBackPatchesRef.current.has(articleId)) {
          return runBackSave(articleId, { keepalive: true });
        }
        return existing;
      }

      if (!pendingBackPatchesRef.current.has(articleId)) {
        return Promise.resolve();
      }

      const promise = runBackSave(articleId, options).finally(() => {
        if (inFlightBackSavesRef.current.get(articleId) === promise) {
          inFlightBackSavesRef.current.delete(articleId);
        }
        const hasAnyPendingOrInFlight =
          pendingPatchesRef.current.size > 0 ||
          inFlightSavesRef.current.size > 0 ||
          pendingBackPatchesRef.current.size > 0 ||
          inFlightBackSavesRef.current.size > 0;
        if (!options?.keepalive) {
          if (
            translationSaveErrorsRef.current.size > 0 ||
            backTranslationSaveErrorsRef.current.size > 0
          ) {
            setSaveState('idle');
          } else if (!hasAnyPendingOrInFlight) {
            setSaveState('saved');
            if (savedResetTimerRef.current !== null) {
              window.clearTimeout(savedResetTimerRef.current);
            }
            savedResetTimerRef.current = window.setTimeout(() => {
              setSaveState('idle');
              savedResetTimerRef.current = null;
            }, 3200);
          }
        }
        if (document.visibilityState === 'visible' || !options?.keepalive) {
          syncSaveErrorUI();
        }
      });

      inFlightBackSavesRef.current.set(articleId, promise);
      return promise;
    },
    [runBackSave, syncSaveErrorUI],
  );

  const flushPendingSave = useCallback(
    async (options?: { keepalive?: boolean }) => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }

      const ids = new Set<string>([
        ...pendingPatchesRef.current.keys(),
        ...inFlightSavesRef.current.keys(),
        ...pendingBackPatchesRef.current.keys(),
        ...inFlightBackSavesRef.current.keys(),
      ]);
      if (ids.size === 0) return;

      await Promise.allSettled(
        Array.from(ids, (id) =>
          Promise.all([flushArticle(id, options), flushBackArticle(id, options)]),
        ),
      );
    },
    [flushArticle, flushBackArticle],
  );

  const bumpLookupResetToken = useCallback(() => {
    setLookupResetToken((token) => token + 1);
  }, []);

  const openLibrary = useCallback(
    (initialTab: LibraryTab = 'list') => {
      void flushPendingSave();
      dragDepthRef.current = 0;
      setIsWindowDragging(false);
      bumpLookupResetToken();
      setLibraryInitialTab(initialTab);
      setLibraryOpen(true);
    },
    [bumpLookupResetToken, flushPendingSave],
  );

  const closeLibrary = useCallback(() => {
    bumpLookupResetToken();
    setArticles((prev) => sortSummariesByUpdated(prev));
    setLibraryOpen(false);
  }, [bumpLookupResetToken]);

  // Global Ctrl/Cmd + K shortcut to toggle Library sheet
  useEffect(() => {
    const handleShortcut = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'k'
      ) {
        if (e.repeat || e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        if (libraryOpenRef.current) {
          closeLibrary();
        } else {
          openLibrary('list');
        }
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [closeLibrary, openLibrary]);

  // Flush pending translations on tab hide, page unload, or reconnect
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushPendingSave({ keepalive: true });
      } else {
        syncSaveErrorUI();
      }
    };

    const handlePageHide = () => {
      void flushPendingSave({ keepalive: true });
    };

    const handleOnline = () => {
      if (
        pendingPatchesRef.current.size > 0 ||
        pendingBackPatchesRef.current.size > 0
      ) {
        void flushPendingSave();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('online', handleOnline);
    };
  }, [flushPendingSave, syncSaveErrorUI]);

  const loadArticleById = useCallback(async (id: string) => {
    const seq = ++loadSeqRef.current;
    setLoadError(null);

    try {
      const fetched = await getArticle(id);
      if (seq !== loadSeqRef.current) return;
      activeArticleIdRef.current = fetched.id;
      setArticle(fetched);
      setTranslations(fetched.translations);
      setBackTranslations(fetched.backTranslations ?? {});
      setReviewMode(false);
      setActiveId(null);
      syncSaveErrorUI();
      writeStoredLastArticleId(fetched.id);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setLoadError(err instanceof Error ? err.message : '无法加载文章');
    }
  }, [syncSaveErrorUI]);

  const applyInitialLibrary = useCallback(
    (
      seq: number,
      result: { list: ArticleSummary[]; article: Article | null },
    ) => {
      if (seq !== loadSeqRef.current) return;
      setArticles(result.list);
      if (!result.article) {
        activeArticleIdRef.current = null;
        setArticle(null);
        setTranslations({});
        setBackTranslations({});
        setReviewMode(false);
        writeStoredLastArticleId(null);
        return;
      }
      activeArticleIdRef.current = result.article.id;
      setArticle(result.article);
      setTranslations(result.article.translations);
      setBackTranslations(result.article.backTranslations ?? {});
      setReviewMode(false);
      writeStoredLastArticleId(result.article.id);
    },
    [],
  );

  const bootstrap = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    try {
      const result = await fetchInitialLibrary();
      applyInitialLibrary(seq, result);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setLoadError(err instanceof Error ? err.message : '无法连接本地文章服务');
    } finally {
      if (seq === loadSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, [applyInitialLibrary]);

  // Initial load on mount. Fetch first, then update state in the promise callback.
  useEffect(() => {
    const seq = ++loadSeqRef.current;
    void fetchInitialLibrary()
      .then((result) => {
        applyInitialLibrary(seq, result);
      })
      .catch((err) => {
        if (seq !== loadSeqRef.current) return;
        setLoadError(err instanceof Error ? err.message : '无法连接本地文章服务');
      })
      .finally(() => {
        if (seq === loadSeqRef.current) {
          setIsLoading(false);
        }
      });
  }, [applyInitialLibrary]);

  const handleLayoutChange = useCallback(
    (nextLayout: LayoutMode) => {
      const shouldSwitchVisibility =
        nextLayout === 'magazine' && visibility === 'bilingual';
      if (nextLayout === layout && !shouldSwitchVisibility) return;

      bumpLookupResetToken();
      runModeTransition(() => {
        setLayout(nextLayout);
        if (shouldSwitchVisibility) {
          setVisibility('auto-hide');
        }
      });
    },
    [bumpLookupResetToken, layout, visibility],
  );

  const handleVisibilityChange = useCallback(
    (nextVisibility: VisibilityMode) => {
      const shouldSwitchLayout =
        nextVisibility === 'bilingual' && layout === 'magazine';
      if (nextVisibility === visibility && !shouldSwitchLayout) return;
      bumpLookupResetToken();
      runModeTransition(() => {
        setVisibility(nextVisibility);
        if (shouldSwitchLayout) {
          setLayout('editorial');
        }
      });
    },
    [bumpLookupResetToken, layout, visibility],
  );

  const handleActiveIdChange = useCallback(
    (nextId: string | null) => {
      if (nextId !== activeId) {
        bumpLookupResetToken();
      }
      if (
        nextId !== activeId &&
        article &&
        (pendingPatchesRef.current.has(article.id) ||
          pendingBackPatchesRef.current.has(article.id)) &&
        !hasArticleSaveError(article.id)
      ) {
        if (saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        void flushArticle(article.id);
        void flushBackArticle(article.id);
      }
      setActiveId(nextId);
    },
    [
      activeId,
      article,
      bumpLookupResetToken,
      flushArticle,
      flushBackArticle,
      hasArticleSaveError,
    ],
  );

  const handleSentenceEdit = useCallback(
    async (
      payload: SentenceEditRequest,
      options?: { undoSnapshot?: StructureUndoSnapshot; consumeUndo?: boolean },
    ) => {
      if (!article || structureBusyRef.current || reviewModeActive) return;
      structureBusyRef.current = true;
      setStructureBusy(true);
      try {
        await flushPendingSave();
        if (
          hasArticleSaveError(article.id) ||
          pendingPatchesRef.current.has(article.id) ||
          pendingBackPatchesRef.current.has(article.id)
        ) {
          if (activeArticleIdRef.current === article.id) {
            setNoticeError('请先保存当前译文，再调整句子');
          }
          return;
        }

        const beforeSnapshot =
          options?.undoSnapshot ??
          (payload.action === 'merge' || payload.action === 'split'
            ? cloneStructureSnapshot(
                article,
                translations,
                backTranslations,
                activeId ?? payload.sentenceId,
              )
            : null);

        setNoticeError(null);
        const result = await editSentences(article.id, payload);
        if (activeArticleIdRef.current !== article.id) return;
        setArticle(result.article);
        setTranslations(result.article.translations);
        setBackTranslations(result.article.backTranslations ?? {});
        setActiveId(result.activeId);
        if (options?.consumeUndo) {
          setStructureUndoByArticle((prev) => {
            const stack = prev[article.id];
            if (!stack || stack.length === 0) return prev;
            const nextStack = stack.slice(0, -1);
            if (nextStack.length === 0) {
              const rest = { ...prev };
              delete rest[article.id];
              return rest;
            }
            return { ...prev, [article.id]: nextStack };
          });
        } else if (beforeSnapshot) {
          setStructureUndoByArticle((prev) => {
            const stack = prev[article.id] ?? [];
            const nextStack = [...stack, beforeSnapshot].slice(-MAX_STRUCTURE_UNDO);
            return { ...prev, [article.id]: nextStack };
          });
        }
        setArticles((prev) => {
          const summary = articleToSummary(result.article);
          const updated = prev.map((item) =>
            item.id === summary.id ? summary : item,
          );
          return libraryOpenRef.current ? updated : sortSummariesByUpdated(updated);
        });
        bumpLookupResetToken();
      } catch (err) {
        if (activeArticleIdRef.current === article.id) {
          setNoticeError(err instanceof Error ? err.message : '无法调整句子');
        }
      } finally {
        structureBusyRef.current = false;
        setStructureBusy(false);
      }
    },
    [
      activeId,
      article,
      backTranslations,
      bumpLookupResetToken,
      flushPendingSave,
      hasArticleSaveError,
      reviewModeActive,
      translations,
    ],
  );

  const handleMergeSentence = useCallback(
    (sentenceId: string) => {
      void handleSentenceEdit({ action: 'merge', sentenceId });
    },
    [handleSentenceEdit],
  );

  const handleSplitSentence = useCallback(
    (sentenceId: string, offset: number) => {
      void handleSentenceEdit({ action: 'split', sentenceId, offset });
    },
    [handleSentenceEdit],
  );

  const canUndoStructure = article
    ? (structureUndoByArticle[article.id]?.length ?? 0) > 0
    : false;

  const handleUndoSentenceEdit = useCallback(() => {
    if (!article) return;
    const stack = structureUndoByArticle[article.id];
    const snapshot = stack?.[stack.length - 1];
    if (!snapshot) return;
    void handleSentenceEdit(
      {
        action: 'restore',
        paragraphs: snapshot.paragraphs,
        translations: snapshot.translations,
        referenceTranslations: snapshot.referenceTranslations,
        backTranslations: snapshot.backTranslations,
        activeId: snapshot.activeId,
      },
      { consumeUndo: true },
    );
  }, [article, handleSentenceEdit, structureUndoByArticle]);

  const handleTranslationChange = useCallback(
    (sentenceId: string, value: string) => {
      if (!article || structureBusyRef.current || reviewModeActive) return;

      setTranslations((prev) => ({ ...prev, [sentenceId]: value }));

      const existing = pendingPatchesRef.current.get(article.id);
      if (existing) {
        existing[sentenceId] = value;
      } else {
        pendingPatchesRef.current.set(article.id, { [sentenceId]: value });
      }

      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        void flushPendingSave();
      }, SAVE_DEBOUNCE_MS);
    },
    [article, flushPendingSave, reviewModeActive],
  );

  const handleBackTranslationChange = useCallback(
    (sentenceId: string, value: string) => {
      if (!article || structureBusyRef.current || !reviewModeActive) return;

      setBackTranslations((prev) => ({ ...prev, [sentenceId]: value }));

      const existing = pendingBackPatchesRef.current.get(article.id);
      if (existing) {
        existing[sentenceId] = value;
      } else {
        pendingBackPatchesRef.current.set(article.id, { [sentenceId]: value });
      }

      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        void flushPendingSave();
      }, SAVE_DEBOUNCE_MS);
    },
    [article, flushPendingSave, reviewModeActive],
  );

  const handleToggleReview = useCallback(() => {
    if (!article) return;
    if (!reviewModeActive && reviewableCount === 0) return;

    void (async () => {
      await flushPendingSave();
      bumpLookupResetToken();
      runModeTransition(() => {
        setReviewMode(!reviewModeActive);
        setActiveId(null);
      });
    })();
  }, [
    article,
    bumpLookupResetToken,
    flushPendingSave,
    reviewModeActive,
    reviewableCount,
  ]);

  const handleSelectArticle = useCallback(
    async (id: string) => {
      if (article?.id === id) return;
      await flushPendingSave();
      await loadArticleById(id);
    },
    [article?.id, flushPendingSave, loadArticleById],
  );

  const handleCreateArticle = useCallback(
    async (payload: CreateArticleRequest) => {
      await flushPendingSave();
      const seq = ++loadSeqRef.current;
      const created = await createArticle(payload);
      if (seq !== loadSeqRef.current) return;
      const summary = articleToSummary(created);

      setArticles((prev) =>
        sortSummariesByUpdated([
          summary,
          ...prev.filter((item) => item.id !== summary.id),
        ]),
      );
      activeArticleIdRef.current = created.id;
      setArticle(created);
      setTranslations(created.translations);
      setBackTranslations(created.backTranslations ?? {});
      setReviewMode(false);
      setActiveId(null);
      setLoadError(null);
      setNoticeError(null);
      syncSaveErrorUI();
      writeStoredLastArticleId(created.id);
    },
    [flushPendingSave, syncSaveErrorUI],
  );

  const handleGithubImported = useCallback(async (imported: Article) => {
    const summary = articleToSummary(imported);
    setArticles((prev) =>
      sortSummariesByUpdated([
        summary,
        ...prev.filter((item) => item.id !== summary.id),
      ]),
    );
  }, []);

  const dropStaleTranslationPatches = useCallback(
    (articleId: string) => {
      pendingPatchesRef.current.delete(articleId);
      translationSaveErrorsRef.current.delete(articleId);
      syncSaveErrorUI();
    },
    [syncSaveErrorUI],
  );

  const restoreHeldTranslationPatches = useCallback((articleId: string) => {
    const held = heldTranslationPatchesRef.current.get(articleId);
    if (!held) return;
    heldTranslationPatchesRef.current.delete(articleId);
    const current = pendingPatchesRef.current.get(articleId);
    pendingPatchesRef.current.set(articleId, { ...held, ...(current ?? {}) });
  }, []);

  const handleGithubBeforeUpdate = useCallback(
    async (localArticleId: string) => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }

      const inFlightTranslations = inFlightSavesRef.current.get(localArticleId);
      if (inFlightTranslations) {
        await inFlightTranslations.catch(() => {});
      }

      const pending = pendingPatchesRef.current.get(localArticleId);
      if (pending && Object.keys(pending).length > 0) {
        heldTranslationPatchesRef.current.set(localArticleId, { ...pending });
        pendingPatchesRef.current.delete(localArticleId);
      }

      await flushBackArticle(localArticleId);
      const inFlightBack = inFlightBackSavesRef.current.get(localArticleId);
      if (inFlightBack) {
        await inFlightBack.catch(() => {});
      }

      if (
        backTranslationSaveErrorsRef.current.has(localArticleId) ||
        pendingBackPatchesRef.current.has(localArticleId)
      ) {
        restoreHeldTranslationPatches(localArticleId);
        throw new Error('请先保存当前回译，再更新文章');
      }

      if (
        pendingPatchesRef.current.size > 0 ||
        pendingBackPatchesRef.current.size > 0
      ) {
        saveTimerRef.current = window.setTimeout(() => {
          void flushPendingSave();
        }, SAVE_DEBOUNCE_MS);
      }
    },
    [flushBackArticle, flushPendingSave, restoreHeldTranslationPatches],
  );

  const handleGithubUpdateFailed = useCallback(
    (localArticleId: string) => {
      restoreHeldTranslationPatches(localArticleId);
      if (
        pendingPatchesRef.current.size > 0 ||
        pendingBackPatchesRef.current.size > 0
      ) {
        if (saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current);
        }
        saveTimerRef.current = window.setTimeout(() => {
          void flushPendingSave();
        }, SAVE_DEBOUNCE_MS);
      }
    },
    [flushPendingSave, restoreHeldTranslationPatches],
  );

  const handleGithubUpdated = useCallback(
    async (updated: Article) => {
      heldTranslationPatchesRef.current.delete(updated.id);
      dropStaleTranslationPatches(updated.id);
      setStructureUndoByArticle((prev) => {
        if (!(updated.id in prev)) return prev;
        const next = { ...prev };
        delete next[updated.id];
        return next;
      });
      const summary = articleToSummary(updated);
      setArticles((prev) =>
        sortSummariesByUpdated([
          summary,
          ...prev.filter((item) => item.id !== summary.id),
        ]),
      );
      if (activeArticleIdRef.current !== updated.id) return;

      setArticle(updated);
      setTranslations(updated.translations);
      setBackTranslations(updated.backTranslations ?? {});
      setActiveId((current) => {
        if (!current) return current;
        return collectSentenceIds(updated.paragraphs).has(current) ? current : null;
      });
      bumpLookupResetToken();
    },
    [bumpLookupResetToken, dropStaleTranslationPatches],
  );

  const handleDeleteArticle = useCallback(
    async (id: string) => {
      const pendingBackup = pendingPatchesRef.current.get(id);
      const pendingBackBackup = pendingBackPatchesRef.current.get(id);
      const translationErrorBackup = translationSaveErrorsRef.current.get(id);
      const backTranslationErrorBackup = backTranslationSaveErrorsRef.current.get(id);
      deletedIdsRef.current.add(id);
      pendingPatchesRef.current.delete(id);
      pendingBackPatchesRef.current.delete(id);
      clearArticleSaveErrors(id);
      syncSaveErrorUI();

      try {
        await deleteArticle(id);
        setStructureUndoByArticle((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
      } catch (err) {
        deletedIdsRef.current.delete(id);
        if (pendingBackup) {
          const current = pendingPatchesRef.current.get(id);
          pendingPatchesRef.current.set(id, { ...pendingBackup, ...(current ?? {}) });
        }
        if (pendingBackBackup) {
          const current = pendingBackPatchesRef.current.get(id);
          pendingBackPatchesRef.current.set(id, {
            ...pendingBackBackup,
            ...(current ?? {}),
          });
        }
        if (translationErrorBackup) {
          translationSaveErrorsRef.current.set(id, translationErrorBackup);
        }
        if (backTranslationErrorBackup) {
          backTranslationSaveErrorsRef.current.set(id, backTranslationErrorBackup);
        }
        syncSaveErrorUI();
        throw err;
      }

      const remaining = articlesRef.current.filter((item) => item.id !== id);
      articlesRef.current = remaining;
      setArticles(remaining);

      if (article?.id === id) {
        setActiveId(null);
        const nextId = remaining[0]?.id ?? null;
        if (nextId) {
          await loadArticleById(nextId);
        } else {
          activeArticleIdRef.current = null;
          setArticle(null);
          setTranslations({});
          setBackTranslations({});
          setReviewMode(false);
          writeStoredLastArticleId(null);
        }
      }
    },
    [article?.id, clearArticleSaveErrors, loadArticleById, syncSaveErrorUI],
  );

  // Global drag-and-drop for .txt / .md files anywhere on the window
  useEffect(() => {
    const resetDrag = () => {
      dragDepthRef.current = 0;
      setIsWindowDragging(false);
    };

    const handleDragEnter = (e: DragEvent) => {
      if (libraryOpen || !dragEventHasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsWindowDragging(true);
    };

    const handleDragOver = (e: DragEvent) => {
      if (!dragEventHasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
    };

    const handleDragLeave = (e: DragEvent) => {
      if (e.relatedTarget === null) {
        resetDrag();
        return;
      }
      if (dragDepthRef.current <= 0) return;
      dragDepthRef.current -= 1;
      if (dragDepthRef.current === 0) {
        setIsWindowDragging(false);
      }
    };

    const handleDrop = (e: DragEvent) => {
      if (!dragEventHasFiles(e)) return;
      e.preventDefault();
      resetDrag();
      if (libraryOpen) return;

      const file = e.dataTransfer?.files?.[0];
      if (!file) return;

      if (!isSupportedTextFile(file)) {
        setNoticeError('仅支持拖入 .txt、.md 或 .markdown 文件');
        return;
      }
      if (file.size > MAX_IMPORT_FILE_BYTES) {
        setNoticeError('拖入的文件过大，请控制在 5 MB 以内');
        return;
      }

      setNoticeError(null);
      void (async () => {
        try {
          const content = await file.text();
          if (!content.trim()) {
            setNoticeError('拖入的文件内容为空');
            return;
          }
          const title = extractTitleFromFilename(file.name);
          await handleCreateArticle({
            title: title || undefined,
            content,
          });
          closeLibrary();
        } catch (err) {
          setNoticeError(err instanceof Error ? err.message : '导入文件失败');
        }
      })();
    };

    window.addEventListener('dragenter', handleDragEnter);
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('dragleave', handleDragLeave);
    window.addEventListener('dragend', resetDrag);
    window.addEventListener('blur', resetDrag);
    window.addEventListener('drop', handleDrop);

    return () => {
      window.removeEventListener('dragenter', handleDragEnter);
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('dragleave', handleDragLeave);
      window.removeEventListener('dragend', resetDrag);
      window.removeEventListener('blur', resetDrag);
      window.removeEventListener('drop', handleDrop);
    };
  }, [libraryOpen, handleCreateArticle, closeLibrary]);

  const libraryArticles = useMemo(() => {
    if (!article) return articles;
    return articles.map((item) =>
      item.id === article.id ? { ...item, translatedCount } : item,
    );
  }, [articles, article, translatedCount]);

  const isArticleComplete = sentenceCount > 0 && translatedCount >= sentenceCount;
  const isReviewComplete =
    reviewableCount > 0 && reviewedCount >= reviewableCount;
  const canReview = reviewableCount > 0;
  const shortcutLabel = getIsMac() ? '⌘K' : 'Ctrl+K';
  const lookupKeyLabel = getIsMac() ? '⌥' : 'Alt';

  const renderInlineStatusAlert = () => {
    if (!noticeError && !saveError) return null;
    if (noticeError) {
      return (
        <p className="import-error" role="alert">
          {noticeError}{' '}
          <button
            type="button"
            className="sync-status is-error sync-retry-btn"
            onClick={() => setNoticeError(null)}
          >
            关闭
          </button>
        </p>
      );
    }
    return (
      <p className="import-error" role="alert">
        <button
          type="button"
          className="sync-status is-error sync-retry-btn"
          disabled={saveState === 'saving'}
          onClick={() => void flushPendingSave()}
        >
          {saveState === 'saving' ? '正在重试…' : saveError}
        </button>
      </p>
    );
  };

  return (
    <>
      <TopBar
        translatedCount={translatedCount}
        sentenceCount={sentenceCount}
        reviewMode={reviewModeActive}
        canReview={canReview}
        reviewedCount={reviewedCount}
        reviewableCount={reviewableCount}
        layout={layout}
        visibility={visibility}
        onLayoutChange={handleLayoutChange}
        onVisibilityChange={handleVisibilityChange}
        onToggleReview={handleToggleReview}
        onOpenLibrary={() => openLibrary('list')}
      />

      <main className="sheet">
        {isLoading ? (
          <div className="sheet-skeleton" role="status" aria-live="polite">
            <div className="sheet-skeleton-title" aria-hidden="true" />
            <div className="sheet-skeleton-group" aria-hidden="true">
              <div className="sheet-skeleton-line" style={{ width: '96%' }} />
              <div className="sheet-skeleton-line" style={{ width: '92%' }} />
              <div className="sheet-skeleton-line" style={{ width: '68%' }} />
            </div>
            <div className="sheet-skeleton-group" aria-hidden="true">
              <div className="sheet-skeleton-line" style={{ width: '94%' }} />
              <div className="sheet-skeleton-line" style={{ width: '88%' }} />
              <div className="sheet-skeleton-line" style={{ width: '81%' }} />
              <div className="sheet-skeleton-line" style={{ width: '44%' }} />
            </div>
            <p className="sheet-skeleton-caption">正在展开纸面…</p>
          </div>
        ) : loadError ? (
          <div className="sheet-state" role="alert">
            <svg
              className="sheet-state-emblem"
              width="36"
              height="36"
              viewBox="0 0 36 36"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9.5 6.5h11.5L27.5 13V28a1.5 1.5 0 0 1-1.5 1.5H9.5A1.5 1.5 0 0 1 8 28V8a1.5 1.5 0 0 1 1.5-1.5Z" />
              <path d="M21 6.5V12a1 1 0 0 0 1 1h5.5" />
              <path d="M13 18.5h10" />
              <path d="M13 23h6.5" />
            </svg>
            <h1 className="sheet-state-title">无法加载文章</h1>
            <p className="sheet-state-desc">{loadError}</p>
            <div className="sheet-state-actions">
              <button
                type="button"
                className="pill-primary"
                onClick={() => {
                  setIsLoading(true);
                  setLoadError(null);
                  void bootstrap();
                }}
              >
                重试
              </button>
              <button
                type="button"
                className="quiet-link-btn"
                onClick={() => openLibrary('list')}
              >
                打开文章库
              </button>
            </div>
            {renderInlineStatusAlert()}
          </div>
        ) : article ? (
          <>
            <div className="article-stage" key={article.id}>
              <div className="article-header">
                {(() => {
                  const hasCjk = HAS_CJK_RE.test(article.title);
                  const { main, subtitle } = splitDisplayTitle(article.title);
                  return (
                    <>
                      <h1
                        className={`article-title${hasCjk ? ' is-cjk' : ''}`}
                        lang={hasCjk ? 'zh-CN' : 'en'}
                      >
                        {main}
                      </h1>
                      {subtitle ? (
                        <p className="article-subtitle" lang="zh-CN">
                          {subtitle}
                        </p>
                      ) : null}
                    </>
                  );
                })()}
              </div>

              <ArticleReader
                articleId={article.id}
                paragraphs={article.paragraphs}
                translations={translations}
                referenceTranslations={article.referenceTranslations}
                backTranslations={backTranslations}
                isAllTranslated={isArticleComplete}
                reviewMode={reviewModeActive}
                layout={layout}
                visibility={visibility}
                activeId={activeId}
                isDialogOpen={libraryOpen}
                lookupResetToken={lookupResetToken}
                structureBusy={structureBusy}
                canUndoStructure={canUndoStructure}
                onActiveIdChange={handleActiveIdChange}
                onTranslationChange={handleTranslationChange}
                onBackTranslationChange={handleBackTranslationChange}
                onMergeSentence={handleMergeSentence}
                onSplitSentence={handleSplitSentence}
                onUndoSentenceEdit={handleUndoSentenceEdit}
              />
            </div>

            <footer className="sheet-footer">
              {reviewModeActive ? (
                isReviewComplete ? (
                  <span className="completion-note">
                    <svg
                      className="completion-icon"
                      width="14"
                      height="14"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <circle cx="8" cy="8" r="6" opacity="0.32" />
                      <path d="M5.2 8.2L7.1 10.1L10.9 6.1" />
                    </svg>
                    <span>回译已完成 · {reviewableCount} 句</span>
                  </span>
                ) : (
                  <span>
                    回译 {reviewedCount} / {reviewableCount}
                    {' · '}
                    <kbd className="kbd-key">{lookupKeyLabel}</kbd>
                    {'R 对照原文 · '}
                    <kbd className="kbd-key">Esc</kbd>
                    {' 收起'}
                  </span>
                )
              ) : isArticleComplete ? (
                <span className="completion-note">
                  <svg
                    className="completion-icon"
                    width="14"
                    height="14"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="8" cy="8" r="6" opacity="0.32" />
                    <path d="M5.2 8.2L7.1 10.1L10.9 6.1" />
                  </svg>
                  <span>全文已译完 · {sentenceCount} 句</span>
                </span>
              ) : (
                <span>
                  <kbd className="kbd-key">Tab</kbd>
                  {' / '}
                  <kbd className="kbd-key">Enter</kbd>
                  {' 切句 · '}
                  <kbd className="kbd-key">{lookupKeyLabel}</kbd>
                  {' 点词 · '}
                  <kbd className="kbd-key">Esc</kbd>
                  {' 收起 · '}
                  <kbd className="kbd-key">{shortcutLabel}</kbd>
                  {' 文章库'}
                </span>
              )}
              {noticeError ? (
                <>
                  <span className="visually-hidden" role="alert">
                    {noticeError}
                  </span>
                  <button
                    type="button"
                    className="sync-status is-error sync-retry-btn"
                    title="点击关闭"
                    onClick={() => setNoticeError(null)}
                  >
                    {noticeError}
                  </button>
                </>
              ) : saveError ? (
                <>
                  <span className="visually-hidden" role="alert">
                    {saveError}
                  </span>
                  <button
                    type="button"
                    className="sync-status is-error sync-retry-btn"
                    disabled={saveState === 'saving'}
                    onClick={() => void flushPendingSave()}
                  >
                    {saveState === 'saving' ? '正在重试…' : saveError}
                  </button>
                </>
              ) : (
                <span
                  className={`sync-status${
                    saveState === 'saving'
                      ? ' is-saving'
                      : saveState === 'saved'
                        ? ' is-saved'
                        : ''
                  }`}
                  aria-live="polite"
                >
                  {saveState === 'saving'
                    ? '正在保存…'
                    : saveState === 'saved' && lastSavedTime
                      ? `已保存 ${lastSavedTime}`
                      : '本地自动保存'}
                </span>
              )}
            </footer>
          </>
        ) : (
          <div className="sheet-state">
            <svg
              className="sheet-state-emblem"
              width="36"
              height="36"
              viewBox="0 0 36 36"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9.5 6.5h11.5L27.5 13V28a1.5 1.5 0 0 1-1.5 1.5H9.5A1.5 1.5 0 0 1 8 28V8a1.5 1.5 0 0 1 1.5-1.5Z" />
              <path d="M21 6.5V12a1 1 0 0 0 1 1h5.5" />
              <path d="M13 18.5h10" />
              <path d="M13 23h6.5" />
            </svg>
            <h1 className="sheet-state-title">纸面尚空</h1>
            <p className="sheet-state-desc">
              粘贴一篇英文文章，或直接拖入 .txt / .md 文件开始逐句慢读翻译。
            </p>
            <div className="sheet-state-actions">
              <button
                type="button"
                className="pill-primary"
                onClick={() => openLibrary('import')}
              >
                导入英文文章
              </button>
            </div>
            {renderInlineStatusAlert()}
          </div>
        )}
      </main>

      <LibrarySheet
        open={libraryOpen}
        initialTab={libraryInitialTab}
        articles={libraryArticles}
        activeArticleId={article?.id ?? null}
        onClose={closeLibrary}
        onSelectArticle={(id) => void handleSelectArticle(id)}
        onCreateArticle={handleCreateArticle}
        onDeleteArticle={handleDeleteArticle}
        onGithubImported={handleGithubImported}
        onGithubBeforeUpdate={handleGithubBeforeUpdate}
        onGithubUpdateFailed={handleGithubUpdateFailed}
        onGithubUpdated={handleGithubUpdated}
      />

      {isWindowDragging ? (
        <div className="drop-veil" aria-hidden="true">
          <div className="drop-veil-card">
            <svg
              className="drop-veil-icon"
              width="40"
              height="40"
              viewBox="0 0 40 40"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M11 6.5h12L30 13.5V32a2 2 0 0 1-2 2H11a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2Z" />
              <path d="M23 6.5V12a1.5 1.5 0 0 0 1.5 1.5H30" />
              <path d="M19.5 18.5v9" />
              <path d="M15.8 24l3.7 3.7 3.7-3.7" />
            </svg>
            <p className="drop-veil-title">松开导入英文文章</p>
            <p className="drop-veil-hint">支持 .txt、.md 与 .markdown 文件，自动分段分句</p>
          </div>
        </div>
      ) : null}
    </>
  );
}
