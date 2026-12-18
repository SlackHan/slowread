import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { DragEvent, FormEvent } from 'react';
import type { ArticleSummary, CreateArticleRequest } from '../types/article.ts';

export type LibraryTab = 'list' | 'import';

interface LibrarySheetProps {
  open: boolean;
  initialTab?: LibraryTab;
  articles: ArticleSummary[];
  activeArticleId: string | null;
  onClose: () => void;
  onSelectArticle: (id: string) => void;
  onCreateArticle: (payload: CreateArticleRequest) => Promise<void>;
  onDeleteArticle: (id: string) => Promise<void>;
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

export function extractTitleFromFilename(filename: string): string {
  return filename.replace(/\.(txt|md)$/i, '').trim();
}

export function isSupportedTextFile(file: File): boolean {
  return /\.(txt|md)$/i.test(file.name);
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
}: LibrarySheetProps) {
  const idPrefix = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [tab, setTab] = useState<LibraryTab>(initialTab);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [titleInput, setTitleInput] = useState('');
  const [contentInput, setContentInput] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const requestClose = useCallback(() => {
    const dialog = dialogRef.current;
    if (dialog && dialog.open) {
      void closeTopLayerDialog(dialog);
    } else {
      onClose();
    }
  }, [onClose]);

  // Sync React open prop with native showModal() / close()
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setTab(initialTab);
      setConfirmDeleteId(null);
      setErrorMsg(null);
      setIsDragOver(false);
      dialog.removeAttribute('data-closing');
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      void closeTopLayerDialog(dialog);
    }
  }, [open, initialTab]);

  // Native dialog close / cancel + fallback light-dismiss for browsers without closedby
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.removeAttribute('data-closing');
      setConfirmDeleteId(null);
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
    const handleBackdropClick = (event: MouseEvent) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const insideDialog =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (insideDialog) return;
      void closeTopLayerDialog(dialog);
    };

    if (!hasNativeClosedBy) {
      dialog.addEventListener('click', handleBackdropClick);
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('cancel', handleCancel);
      if (!hasNativeClosedBy) {
        dialog.removeEventListener('click', handleBackdropClick);
      }
    };
  }, [onClose]);

  const handleImportFile = async (file: File) => {
    setErrorMsg(null);
    if (!isSupportedTextFile(file)) {
      setErrorMsg('仅支持 .txt 或 .md 文本文件');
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
    setDeletingId(id);
    setErrorMsg(null);
    try {
      await onDeleteArticle(id);
      setConfirmDeleteId(null);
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

        <div className="segmented" role="radiogroup" aria-label="文章库切换">
          <input
            type="radio"
            name={`${idPrefix}-sheet-tab`}
            id={`${idPrefix}-tab-list`}
            value="list"
            checked={tab === 'list'}
            onChange={() => {
              setTab('list');
              setConfirmDeleteId(null);
              setErrorMsg(null);
            }}
          />
          <label htmlFor={`${idPrefix}-tab-list`}>文章</label>

          <input
            type="radio"
            name={`${idPrefix}-sheet-tab`}
            id={`${idPrefix}-tab-import`}
            value="import"
            checked={tab === 'import'}
            onChange={() => {
              setTab('import');
              setConfirmDeleteId(null);
              setErrorMsg(null);
            }}
          />
          <label htmlFor={`${idPrefix}-tab-import`}>导入</label>
        </div>

        <button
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
        {tab === 'list' ? (
          articles.length > 0 ? (
            <>
              <ul className="article-list">
                {articles.map((item) => {
                  const isCurrent = item.id === activeArticleId;
                  const isConfirming = confirmDeleteId === item.id;
                  const isDeleting = deletingId === item.id;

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
                          <span className="article-row-title">{item.title}</span>
                        </span>
                        <span className="article-row-meta">
                          {item.translatedCount} / {item.sentenceCount}
                        </span>
                      </button>

                      <div className="article-row-actions">
                        {isConfirming ? (
                          <button
                            type="button"
                            className="row-confirm-delete"
                            disabled={isDeleting}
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
              <p>还没有保存的文章</p>
              <button
                type="button"
                className="quiet-link-btn"
                onClick={() => setTab('import')}
              >
                导入第一篇英文文章
              </button>
            </div>
          )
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
                setIsDragOver(false);
              }}
              onDrop={handleDropZoneDrop}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.md,text/plain,text/markdown"
                className="visually-hidden"
                disabled={isSubmitting}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    void handleImportFile(file);
                  }
                }}
              />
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
    </dialog>
  );
}
