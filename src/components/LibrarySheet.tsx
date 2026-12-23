import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent, FormEvent } from 'react';
import '../styles/library.css';
import type { Article, ArticleSummary, CreateArticleRequest } from '../types/article.ts';
import { GithubLibraryPanel } from './GithubLibraryPanel.tsx';
import { SegmentedControl } from './SegmentedControl.tsx';
import type { SegmentedOption } from './SegmentedControl.tsx';

export type LibraryTab = 'list' | 'import' | 'github';

const TAB_OPTIONS: readonly SegmentedOption<LibraryTab>[] = [
  { value: 'list', label: '文章' },
  { value: 'import', label: '导入' },
  { value: 'github', label: '文库' },
];

interface LibrarySheetProps {
  open: boolean;
  initialTab?: LibraryTab;
  articles: ArticleSummary[];
  activeArticleId: string | null;
  onClose: () => void;
  onSelectArticle: (id: string) => void;
  onCreateArticle: (payload: CreateArticleRequest) => Promise<void>;
  onDeleteArticle: (id: string) => Promise<void>;
  onGithubImported: (article: Article) => Promise<void> | void;
  onGithubBeforeUpdate: (localArticleId: string) => Promise<void> | void;
  onGithubUpdateFailed: (localArticleId: string) => Promise<void> | void;
  onGithubUpdated: (article: Article) => Promise<void> | void;
}

let cachedDisplayTransitionSupport: boolean | undefined;

function canTransitionDisplay(): boolean {
  if (cachedDisplayTransitionSupport !== undefined) {
    return cachedDisplayTransitionSupport;
  }
  if (
    !window.CSS?.supports?.('transition-behavior', 'allow-discrete') ||
    !document.body
  ) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText =
    'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  void getComputedStyle(probe).display;
  probe.style.display = 'none';
  cachedDisplayTransitionSupport = getComputedStyle(probe).display === 'block';
  probe.remove();
  return cachedDisplayTransitionSupport;
}

function supportsTopLayerExit(): boolean {
  return Boolean(
    window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay(),
  );
}

async function closeTopLayerDialog(dialog: HTMLDialogElement): Promise<void> {
  if (!dialog.open) return;

  if (!supportsTopLayerExit()) {
    if (dialog.hasAttribute('data-closing')) return;
    dialog.setAttribute('data-closing', '');
    const animations = dialog.getAnimations({ subtree: true });
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((resolve) => window.setTimeout(resolve, 400)),
      ]);
    }
    if (!dialog.hasAttribute('data-closing')) return;
    dialog.removeAttribute('data-closing');
  }

  if (dialog.open) {
    dialog.close();
  }
}

export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;

export function extractTitleFromFilename(filename: string): string {
  return filename.replace(/\.(txt|md|markdown)$/i, '').trim();
}

export function isSupportedTextFile(file: File): boolean {
  return /\.(txt|md|markdown)$/i.test(file.name);
}

function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';

  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  if (diffMs >= -60_000 && diffMs < 60_000) {
    return '刚刚';
  }

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfDate) / 86_400_000);

  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  if (dayDiff === 0) {
    return `今天 ${hh}:${mm}`;
  }
  if (dayDiff === 1) {
    return '昨天';
  }

  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  if (date.getFullYear() === now.getFullYear()) {
    return `${month}月${day}日`;
  }
  return `${date.getFullYear()}年${month}月${day}日`;
}

function computePasteStats(text: string): { paragraphs: number; words: number } {
  const trimmed = text.trim();
  if (!trimmed) return { paragraphs: 0, words: 0 };
  const paragraphs = trimmed.split(/\r?\n\s*\r?\n+/).filter((p) => p.trim().length > 0).length;
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  return { paragraphs, words };
}

function ProgressRing({ completed, total }: { completed: number; total: number }) {
  const ratio = total > 0 ? Math.min(1, Math.max(0, completed / total)) : 0;
  const isDone = total > 0 && ratio >= 1;
  const radius = 5.5;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - ratio);

  return (
    <svg
      className={`progress-ring${isDone ? ' is-done' : ''}`}
      width="15"
      height="15"
      viewBox="0 0 16 16"
      aria-hidden="true"
    >
      <circle
        className="progress-ring-track"
        cx="8"
        cy="8"
        r={radius}
        fill="none"
        strokeWidth="1.6"
      />
      {isDone ? (
        <path
          className="progress-ring-check"
          d="M5.2 8.2L7.1 10.1L10.9 6.1"
          fill="none"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : ratio > 0 ? (
        <circle
          className="progress-ring-arc"
          cx="8"
          cy="8"
          r={radius}
          fill="none"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform="rotate(-90 8 8)"
        />
      ) : null}
    </svg>
  );
}

export function LibrarySheet({
  open,
  initialTab = 'list',
  articles,
  activeArticleId,
  onClose,
  onSelectArticle,
  onCreateArticle,
  onDeleteArticle,
  onGithubImported,
  onGithubBeforeUpdate,
  onGithubUpdateFailed,
  onGithubUpdated,
}: LibrarySheetProps) {
  const idPrefix = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  const [tab, setTab] = useState<LibraryTab>(initialTab);
  const [tabFollowsInitial, setTabFollowsInitial] = useState(true);
  const visibleTab = tabFollowsInitial ? initialTab : tab;
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [titleInput, setTitleInput] = useState('');
  const [contentInput, setContentInput] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const pasteStats = useMemo(() => computePasteStats(contentInput), [contentInput]);

  const requestClose = useCallback(() => {
    const dialog = dialogRef.current;
    if (dialog && dialog.open) {
      void closeTopLayerDialog(dialog);
    } else {
      onClose();
    }
  }, [onClose]);

  // Sync React open prop with native showModal() / close() before paint so tab never flashes or slides on open
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        dialog.removeAttribute('data-closing');
        dialog.showModal();
        const rafId = requestAnimationFrame(() => {
          const currentBtn = dialog.querySelector<HTMLElement>('[aria-current="page"]');
          currentBtn?.scrollIntoView({ block: 'nearest' });
        });
        return () => cancelAnimationFrame(rafId);
      }
    } else if (dialog.open) {
      void closeTopLayerDialog(dialog);
    }
  }, [open]);

  // Auto-focus inline delete confirmation button when revealed
  useEffect(() => {
    if (confirmDeleteId === null) return;
    const btn = dialogRef.current?.querySelector<HTMLButtonElement>('.row-confirm-delete');
    btn?.focus();
  }, [confirmDeleteId]);

  // Native dialog close / cancel + fallback light-dismiss for browsers without closedby
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.removeAttribute('data-closing');
      setConfirmDeleteId(null);
      setErrorMsg(null);
      setIsDragOver(false);
      setTab('list');
      setTabFollowsInitial(true);
      onClose();
    };

    const handleCancel = (event: Event) => {
      if (!supportsTopLayerExit()) {
        event.preventDefault();
        void closeTopLayerDialog(dialog);
      }
    };

    dialog.addEventListener('close', handleClose);
    dialog.addEventListener('cancel', handleCancel);

    const hasNativeClosedBy = 'closedBy' in HTMLDialogElement.prototype;
    let pointerDownOnBackdrop = false;

    const isOutsideDialog = (event: MouseEvent | PointerEvent): boolean => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientY < rect.top ||
        event.clientY > rect.top + rect.height ||
        event.clientX < rect.left ||
        event.clientX > rect.left + rect.width
      );
    };

    const handleBackdropPointerDown = (event: PointerEvent) => {
      pointerDownOnBackdrop = event.target === dialog && isOutsideDialog(event);
    };

    const handleBackdropClick = (event: MouseEvent) => {
      const startedOnBackdrop = pointerDownOnBackdrop;
      pointerDownOnBackdrop = false;
      if (!startedOnBackdrop || event.target !== dialog || !isOutsideDialog(event)) {
        return;
      }
      void closeTopLayerDialog(dialog);
    };

    if (!hasNativeClosedBy) {
      dialog.addEventListener('pointerdown', handleBackdropPointerDown);
      dialog.addEventListener('click', handleBackdropClick);
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('cancel', handleCancel);
      if (!hasNativeClosedBy) {
        dialog.removeEventListener('pointerdown', handleBackdropPointerDown);
        dialog.removeEventListener('click', handleBackdropClick);
      }
    };
  }, [onClose]);

  const handleImportFile = async (file: File) => {
    setErrorMsg(null);
    if (!isSupportedTextFile(file)) {
      setErrorMsg('仅支持 .txt、.md 或 .markdown 文本文件');
      return;
    }
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setErrorMsg('文件过大，请控制在 5 MB 以内');
      return;
    }

    setIsSubmitting(true);
    try {
      const content = await file.text();
      if (!content.trim()) {
        setErrorMsg('文件内容为空');
        return;
      }
      const title = extractTitleFromFilename(file.name);
      await onCreateArticle({
        title: title || undefined,
        content,
      });
      setTitleInput('');
      setContentInput('');
      requestClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '导入失败，请重试');
    } finally {
      setIsSubmitting(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handlePasteSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!contentInput.trim()) {
      setErrorMsg('请先粘贴英文内容');
      return;
    }

    setIsSubmitting(true);
    try {
      await onCreateArticle({
        title: titleInput.trim() || undefined,
        content: contentInput,
      });
      setTitleInput('');
      setContentInput('');
      requestClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '创建失败，请重试');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDelete = async (id: string) => {
    if (deletingId !== null) return;
    const deletedIndex = articles.findIndex((item) => item.id === id);
    setDeletingId(id);
    setErrorMsg(null);
    try {
      await onDeleteArticle(id);
      setConfirmDeleteId(null);
      requestAnimationFrame(() => {
        const dialog = dialogRef.current;
        if (!dialog || !dialog.open) return;
        const rows = dialog.querySelectorAll<HTMLButtonElement>('.article-row-main');
        if (rows.length > 0) {
          const nextIdx =
            deletedIndex >= 0 ? Math.min(deletedIndex, rows.length - 1) : 0;
          rows[nextIdx]?.focus();
          return;
        }
        const emptyCta = dialog.querySelector<HTMLButtonElement>(
          '.library-empty .quiet-link-btn',
        );
        if (emptyCta) {
          emptyCta.focus();
          return;
        }
        closeBtnRef.current?.focus();
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '删除失败，请重试');
    } finally {
      setDeletingId(null);
    }
  };

  const handleDropZoneDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleImportFile(file);
    }
  };

  const closedByProps = { closedby: 'any' } as Record<string, string>;

  return (
    <dialog
      ref={dialogRef}
      className="library-dialog"
      aria-labelledby={`${idPrefix}-dialog-title`}
      {...closedByProps}
    >
      <div className="sheet-dialog-header">
        <h2 id={`${idPrefix}-dialog-title`} className="visually-hidden">
          文章库与导入
        </h2>

        <div className="sheet-dialog-header-left">
          <SegmentedControl
            name={`${idPrefix}-sheet-tab`}
            ariaLabel="文章库切换"
            options={TAB_OPTIONS}
            value={visibleTab}
            onChange={(nextTab) => {
              setTabFollowsInitial(false);
              setTab(nextTab);
              setConfirmDeleteId(null);
              setErrorMsg(null);
            }}
          />
          {articles.length > 0 ? (
            <span className="sheet-dialog-count" aria-label={`共 ${articles.length} 篇文章`}>
              {articles.length} 篇
            </span>
          ) : null}
        </div>

        <button
          ref={closeBtnRef}
          type="button"
          className="icon-pill"
          onClick={requestClose}
          aria-label="关闭"
          title="关闭"
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M18 6L6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div
        className="sheet-dialog-body"
        onClick={(e) => {
          if (
            confirmDeleteId !== null &&
            !(e.target instanceof Element && e.target.closest('.article-row-actions'))
          ) {
            setConfirmDeleteId(null);
          }
        }}
      >
        <div className="sheet-tab-panel" key={visibleTab}>
          {visibleTab === 'list' ? (
          articles.length > 0 ? (
            <>
              <ul className="article-list">
                {articles.map((item) => {
                  const isCurrent = item.id === activeArticleId;
                  const isConfirming = confirmDeleteId === item.id;
                  const isDeleting = deletingId === item.id;
                  const isComplete =
                    item.sentenceCount > 0 && item.translatedCount >= item.sentenceCount;
                  const relativeTime = formatRelativeTime(item.updatedAt);

                  return (
                    <li className="article-row" key={item.id}>
                      <button
                        type="button"
                        className="article-row-main"
                        aria-current={isCurrent ? 'page' : undefined}
                        onClick={() => {
                          onSelectArticle(item.id);
                          requestClose();
                        }}
                      >
                        <span className="article-row-title-wrap">
                          {isCurrent ? (
                            <span
                              className="article-active-dot"
                              aria-hidden="true"
                            />
                          ) : null}
                          <span className="article-row-text">
                            <span className="article-row-title" lang="en">{item.title}</span>
                            {relativeTime ? (
                              <span className="article-row-sub">{relativeTime}</span>
                            ) : null}
                          </span>
                        </span>
                        <span className={`article-row-meta${isComplete ? ' is-complete' : ''}`}>
                          <ProgressRing
                            completed={item.translatedCount}
                            total={item.sentenceCount}
                          />
                          <span>
                            {item.translatedCount} / {item.sentenceCount}
                          </span>
                        </span>
                      </button>

                      <div className="article-row-actions">
                        {isConfirming ? (
                          <button
                            type="button"
                            className="row-confirm-delete"
                            disabled={deletingId !== null}
                            onClick={() => void handleConfirmDelete(item.id)}
                          >
                            {isDeleting ? '删除中…' : '确认删除'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="row-delete-icon"
                            aria-label={`删除文章 ${item.title}`}
                            title="删除文章"
                            disabled={deletingId !== null}
                            onClick={() => setConfirmDeleteId(item.id)}
                          >
                            <svg
                              width="15"
                              height="15"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d="M3 6h18" />
                              <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
                              <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                            </svg>
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              {errorMsg ? (
                <p className="import-error" role="alert">
                  {errorMsg}
                </p>
              ) : null}
            </>
          ) : (
            <div className="library-empty">
              <svg
                className="library-empty-icon"
                width="32"
                height="32"
                viewBox="0 0 36 36"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M9.5 6.5h11.5L27.5 13V28a1.5 1.5 0 0 1-1.5 1.5H9.5A1.5 1.5 0 0 1 8 28V8a1.5 1.5 0 0 1 1.5-1.5Z" />
                <path d="M21 6.5V12a1 1 0 0 0 1 1h5.5" />
                <path d="M13 18.5h10" />
                <path d="M13 23h6.5" />
              </svg>
              <p>还没有保存的文章</p>
              <button
                type="button"
                className="quiet-link-btn"
                onClick={() => {
                  setTabFollowsInitial(false);
                  setTab('import');
                }}
              >
                导入第一篇英文文章
              </button>
            </div>
          )
        ) : visibleTab === 'github' ? (
          <GithubLibraryPanel
            articles={articles}
            onImported={onGithubImported}
            onBeforeUpdate={onGithubBeforeUpdate}
            onUpdateFailed={onGithubUpdateFailed}
            onUpdated={onGithubUpdated}
          />
        ) : (
          <div className="import-panel">
            <label
              className={`file-dropzone${isDragOver ? ' is-drag-over' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDragOver(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  return;
                }
                setIsDragOver(false);
              }}
              onDrop={handleDropZoneDrop}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.md,.markdown,text/plain,text/markdown"
                className="visually-hidden"
                disabled={isSubmitting}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    void handleImportFile(file);
                  }
                }}
              />
              <svg
                className="file-dropzone-icon"
                width="28"
                height="28"
                viewBox="0 0 28 28"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M7.5 4.5h8.5L22 10.5V22a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 6 22V6a1.5 1.5 0 0 1 1.5-1.5Z" />
                <path d="M16 4.5V9.3a1.2 1.2 0 0 0 1.2 1.2H22" />
                <path d="M14 19v-6.2" />
                <path d="M11.3 15.4 14 12.7l2.7 2.7" />
              </svg>
              <span className="file-dropzone-title">
                {isSubmitting ? '正在导入…' : '选择或拖入 .txt / .md 文件'}
              </span>
              <span className="file-dropzone-sub">
                自动按自然段与英文标点分句并立即打开
              </span>
            </label>

            <form className="import-form" onSubmit={(e) => void handlePasteSubmit(e)}>
              <div className="import-field">
                <label className="import-label" htmlFor={`${idPrefix}-title`}>
                  标题（可选）
                </label>
                <input
                  id={`${idPrefix}-title`}
                  type="text"
                  className="import-input"
                  value={titleInput}
                  disabled={isSubmitting}
                  placeholder="留空则自动识别首行或首句"
                  onChange={(e) => setTitleInput(e.target.value)}
                />
              </div>

              <div className="import-field">
                <label className="import-label" htmlFor={`${idPrefix}-content`}>
                  英文原文
                </label>
                <textarea
                  id={`${idPrefix}-content`}
                  className="import-textarea"
                  value={contentInput}
                  disabled={isSubmitting}
                  placeholder="粘贴英文文章，空行分隔自然段…"
                  onChange={(e) => setContentInput(e.target.value)}
                />
              </div>

              <div className="import-footer">
                {errorMsg ? (
                  <p className="import-error" role="alert">
                    {errorMsg}
                  </p>
                ) : pasteStats.words > 0 ? (
                  <span className="import-stats" aria-live="polite">
                    {pasteStats.paragraphs} 段 · {pasteStats.words} 词
                  </span>
                ) : (
                  <span />
                )}
                <button
                  type="submit"
                  className="pill-primary"
                  disabled={isSubmitting || !contentInput.trim()}
                >
                  {isSubmitting ? '正在创建…' : '开始翻译'}
                </button>
              </div>
            </form>
          </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
