import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  createArticle,
  deleteArticle,
  getArticle,
  listArticles,
  patchTranslations,
} from './api/client.ts';
import { ArticleReader } from './components/ArticleReader.tsx';
import {
  extractTitleFromFilename,
  isSupportedTextFile,
  LibrarySheet,
} from './components/LibrarySheet.tsx';
import type { LibraryTab } from './components/LibrarySheet.tsx';
import { TopBar } from './components/TopBar.tsx';
import type { LayoutMode, VisibilityMode } from './components/TopBar.tsx';
import type {
  Article,
  ArticleSummary,
  CreateArticleRequest,
} from './types/article.ts';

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

function dragEventHasFiles(e: DragEvent): boolean {
  const types = e.dataTransfer?.types;
  if (!types) return false;
  return Array.from(types).includes('Files');
}

interface PendingSave {
  articleId: string;
  patch: Record<string, string>;
}

export function App() {
  const [layout, setLayout] = useState<LayoutMode>(readStoredLayout);
  const [visibility, setVisibility] = useState<VisibilityMode>(
    readStoredVisibility,
  );

  const [articles, setArticles] = useState<ArticleSummary[]>([]);
  const [article, setArticle] = useState<Article | null>(null);
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [activeId, setActiveId] = useState<string | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryInitialTab, setLibraryInitialTab] =
    useState<LibraryTab>('list');
  const [isWindowDragging, setIsWindowDragging] = useState(false);

  const pendingSaveRef = useRef<PendingSave | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const loadSeqRef = useRef(0);
  const dragDepthRef = useRef(0);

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

  const flushPendingSave = useCallback(
    async (options?: { keepalive?: boolean }) => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }

      const pending = pendingSaveRef.current;
      if (!pending || Object.keys(pending.patch).length === 0) {
        pendingSaveRef.current = null;
        return;
      }
      pendingSaveRef.current = null;

      try {
        const res = await patchTranslations(
          pending.articleId,
          pending.patch,
          options,
        );
        setSaveError(null);
        setArticles((prev) =>
          sortSummariesByUpdated(
            prev.map((item) =>
              item.id === pending.articleId
                ? {
                    ...item,
                    updatedAt: res.updatedAt,
                    translatedCount: res.translatedCount,
                  }
                : item,
            ),
          ),
        );
      } catch {
        if (!options?.keepalive) {
          // Preserve unsaved entries that haven't been superseded by newer edits
          const currentPending = pendingSaveRef.current as PendingSave | null;
          if (currentPending && currentPending.articleId === pending.articleId) {
            pendingSaveRef.current = {
              articleId: pending.articleId,
              patch: { ...pending.patch, ...currentPending.patch },
            };
          } else if (!currentPending) {
            pendingSaveRef.current = pending;
          }
          setSaveError('保存失败，请检查本地服务');
        }
      }
    },
    [],
  );

  // Flush pending translations on tab hide or page unload
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushPendingSave({ keepalive: true });
      }
    };

    const handlePageHide = () => {
      void flushPendingSave({ keepalive: true });
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [flushPendingSave]);

  const loadArticleById = useCallback(async (id: string) => {
    const seq = ++loadSeqRef.current;
    setLoadError(null);

    try {
      const fetched = await getArticle(id);
      if (seq !== loadSeqRef.current) return;
      setArticle(fetched);
      setTranslations(fetched.translations);
      setActiveId(null);
      setSaveError(null);
      writeStoredLastArticleId(fetched.id);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setLoadError(err instanceof Error ? err.message : '无法加载文章');
    }
  }, []);

  // Initial load on mount
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      setIsLoading(true);
      setLoadError(null);
      try {
        const list = await listArticles();
        if (cancelled) return;

        setArticles(list);
        if (list.length === 0) {
          setArticle(null);
          setTranslations({});
          writeStoredLastArticleId(null);
          return;
        }

        const storedId = readStoredLastArticleId();
        const initialId =
          storedId && list.some((item) => item.id === storedId)
            ? storedId
            : list[0].id;

        const fetched = await getArticle(initialId);
        if (cancelled) return;

        setArticle(fetched);
        setTranslations(fetched.translations);
        writeStoredLastArticleId(fetched.id);
      } catch (err) {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : '无法连接本地文章服务');
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleLayoutChange = useCallback(
    (nextLayout: LayoutMode) => {
      setLayout(nextLayout);
      if (nextLayout === 'magazine' && visibility === 'bilingual') {
        setVisibility('auto-hide');
      }
    },
    [visibility],
  );

  const handleVisibilityChange = useCallback((nextVisibility: VisibilityMode) => {
    setVisibility(nextVisibility);
  }, []);

  const handleActiveIdChange = useCallback(
    (nextId: string | null) => {
      if (nextId !== activeId && pendingSaveRef.current) {
        void flushPendingSave();
      }
      setActiveId(nextId);
    },
    [activeId, flushPendingSave],
  );

  const handleTranslationChange = useCallback(
    (sentenceId: string, value: string) => {
      if (!article) return;

      setTranslations((prev) => {
        const next = { ...prev, [sentenceId]: value };
        const { translatedCount } = countStats(article.paragraphs, next);
        setArticles((prevArticles) =>
          prevArticles.map((item) =>
            item.id === article.id ? { ...item, translatedCount } : item,
          ),
        );
        return next;
      });

      const currentPending = pendingSaveRef.current;
      if (currentPending && currentPending.articleId === article.id) {
        currentPending.patch[sentenceId] = value;
      } else {
        pendingSaveRef.current = {
          articleId: article.id,
          patch: { [sentenceId]: value },
        };
      }

      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        void flushPendingSave();
      }, SAVE_DEBOUNCE_MS);
    },
    [article, flushPendingSave],
  );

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
      const created = await createArticle(payload);
      const summary = articleToSummary(created);

      setArticles((prev) =>
        sortSummariesByUpdated([
          summary,
          ...prev.filter((item) => item.id !== summary.id),
        ]),
      );
      setArticle(created);
      setTranslations(created.translations);
      setActiveId(null);
      setLoadError(null);
      setSaveError(null);
      writeStoredLastArticleId(created.id);
    },
    [flushPendingSave],
  );

  const handleDeleteArticle = useCallback(
    async (id: string) => {
      if (pendingSaveRef.current?.articleId === id) {
        if (saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        pendingSaveRef.current = null;
      }

      await deleteArticle(id);

      const remaining = articles.filter((item) => item.id !== id);
      setArticles(remaining);

      if (article?.id === id) {
        setActiveId(null);
        const nextId = remaining[0]?.id ?? null;
        if (nextId) {
          await loadArticleById(nextId);
        } else {
          setArticle(null);
          setTranslations({});
          writeStoredLastArticleId(null);
        }
      }
    },
    [articles, article?.id, loadArticleById],
  );

  // Global drag-and-drop for .txt / .md files anywhere on the window
  useEffect(() => {
    if (libraryOpen) {
      dragDepthRef.current = 0;
      setIsWindowDragging(false);
    }
  }, [libraryOpen]);

  useEffect(() => {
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

    const handleDragLeave = () => {
      if (dragDepthRef.current <= 0) return;
      dragDepthRef.current -= 1;
      if (dragDepthRef.current === 0) {
        setIsWindowDragging(false);
      }
    };

    const handleDragEnd = () => {
      dragDepthRef.current = 0;
      setIsWindowDragging(false);
    };

    const handleDrop = (e: DragEvent) => {
      if (!dragEventHasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsWindowDragging(false);

      const file = e.dataTransfer?.files?.[0];
      if (!file) return;

      if (!isSupportedTextFile(file)) {
        setSaveError('仅支持拖入 .txt 或 .md 文件');
        return;
      }

      void (async () => {
        try {
          const content = await file.text();
          if (!content.trim()) {
            setSaveError('拖入的文件内容为空');
            return;
          }
          const title = extractTitleFromFilename(file.name);
          await handleCreateArticle({
            title: title || undefined,
            content,
          });
          setLibraryOpen(false);
        } catch (err) {
          setSaveError(err instanceof Error ? err.message : '导入文件失败');
        }
      })();
    };

    window.addEventListener('dragenter', handleDragEnter);
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('dragleave', handleDragLeave);
    window.addEventListener('dragend', handleDragEnd);
    window.addEventListener('drop', handleDrop);

    return () => {
      window.removeEventListener('dragenter', handleDragEnter);
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('dragleave', handleDragLeave);
      window.removeEventListener('dragend', handleDragEnd);
      window.removeEventListener('drop', handleDrop);
    };
  }, [libraryOpen, handleCreateArticle]);

  const { sentenceCount, translatedCount } = useMemo(() => {
    if (!article) return { sentenceCount: 0, translatedCount: 0 };
    return countStats(article.paragraphs, translations);
  }, [article, translations]);

  const openLibrary = useCallback((initialTab: LibraryTab = 'list') => {
    setLibraryInitialTab(initialTab);
    setLibraryOpen(true);
  }, []);

  return (
    <>
      <TopBar
        translatedCount={translatedCount}
        sentenceCount={sentenceCount}
        layout={layout}
        visibility={visibility}
        onLayoutChange={handleLayoutChange}
        onVisibilityChange={handleVisibilityChange}
        onOpenLibrary={() => openLibrary('list')}
      />

      <main className="sheet">
        {isLoading ? (
          <div className="sheet-state">正在展开纸面…</div>
        ) : loadError ? (
          <div className="sheet-state" role="alert">
            <h1 className="sheet-state-title">无法加载文章</h1>
            <p className="sheet-state-desc">{loadError}</p>
            <button
              type="button"
              className="pill-primary"
              onClick={() => openLibrary('list')}
            >
              打开文章库
            </button>
          </div>
        ) : article ? (
          <>
            <div className="article-header">
              <h1 className="article-title">{article.title}</h1>
            </div>

            <ArticleReader
              articleId={article.id}
              paragraphs={article.paragraphs}
              translations={translations}
              layout={layout}
              visibility={visibility}
              activeId={activeId}
              isDialogOpen={libraryOpen}
              onActiveIdChange={handleActiveIdChange}
              onTranslationChange={handleTranslationChange}
            />

            <footer className="sheet-footer">
              <span>Tab / Enter 切句 · Esc 收起</span>
              {saveError ? (
                <span className="sync-status is-error" role="alert">
                  {saveError}
                </span>
              ) : (
                <span className="sync-status">本地自动保存</span>
              )}
            </footer>
          </>
        ) : (
          <div className="sheet-state">
            <h1 className="sheet-state-title">纸面尚空</h1>
            <p className="sheet-state-desc">
              粘贴一篇英文文章，或直接拖入 .txt / .md 文件开始逐句慢读翻译。
            </p>
            <button
              type="button"
              className="pill-primary"
              onClick={() => openLibrary('import')}
            >
              导入英文文章
            </button>
          </div>
        )}
      </main>

      <LibrarySheet
        open={libraryOpen}
        initialTab={libraryInitialTab}
        articles={articles}
        activeArticleId={article?.id ?? null}
        onClose={() => setLibraryOpen(false)}
        onSelectArticle={(id) => void handleSelectArticle(id)}
        onCreateArticle={handleCreateArticle}
        onDeleteArticle={handleDeleteArticle}
      />

      {isWindowDragging ? (
        <div className="drop-veil" aria-hidden="true">
          <div className="drop-veil-card">
            <p className="drop-veil-title">松开导入英文文章</p>
            <p className="drop-veil-hint">支持 .txt 与 .md 文件，自动分段分句</p>
          </div>
        </div>
      ) : null}
    </>
  );
}
