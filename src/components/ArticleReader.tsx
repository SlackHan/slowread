import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { ArticleSentence } from '../types/article.ts';
import type { LayoutMode, VisibilityMode } from './TopBar.tsx';

interface ArticleReaderProps {
  articleId: string;
  paragraphs: ArticleSentence[][];
  translations: Record<string, string>;
  layout: LayoutMode;
  visibility: VisibilityMode;
  activeId: string | null;
  isDialogOpen: boolean;
  onActiveIdChange: (id: string | null) => void;
  onTranslationChange: (sentenceId: string, value: string) => void;
}

interface IndexedSentence {
  id: string;
  text: string;
  pIdx: number;
  index: number;
}

const SUPPORTS_FIELD_SIZING =
  typeof CSS !== 'undefined' &&
  typeof CSS.supports === 'function' &&
  CSS.supports('field-sizing', 'content');

function syncTextareaHeightFallback(el: HTMLTextAreaElement | null): void {
  if (!el || SUPPORTS_FIELD_SIZING) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

export function ArticleReader({
  articleId,
  paragraphs,
  translations,
  layout,
  visibility,
  activeId,
  isDialogOpen,
  onActiveIdChange,
  onTranslationChange,
}: ArticleReaderProps) {
  const isContinuous = layout === 'magazine' && visibility === 'auto-hide';

  const articleRef = useRef<HTMLElement | null>(null);
  const editorialTextareasRef = useRef<Map<string, HTMLTextAreaElement>>(
    new Map(),
  );
  const paraTextareasRef = useRef<Map<number, HTMLTextAreaElement>>(new Map());
  const lastDrawerSentenceRef = useRef<Map<number, string>>(new Map());
  const moveCaretToEndRef = useRef<boolean>(true);
  const isEditorFocusedRef = useRef<boolean>(false);
  const prevActiveIdRef = useRef<string | null>(null);
  const prevIsContinuousRef = useRef<boolean>(isContinuous);

  const { flatSentences, sentenceById } = useMemo(() => {
    const flat: IndexedSentence[] = [];
    const byId = new Map<string, IndexedSentence>();
    paragraphs.forEach((para, pIdx) => {
      para.forEach((sentence) => {
        const entry: IndexedSentence = {
          id: sentence.id,
          text: sentence.text,
          pIdx,
          index: flat.length,
        };
        flat.push(entry);
        byId.set(sentence.id, entry);
      });
    });
    return { flatSentences: flat, sentenceById: byId };
  }, [paragraphs]);

  useEffect(() => {
    lastDrawerSentenceRef.current.clear();
  }, [articleId]);

  const activeSentence = activeId !== null ? (sentenceById.get(activeId) ?? null) : null;

  useLayoutEffect(() => {
    if (activeSentence !== null) {
      lastDrawerSentenceRef.current.set(activeSentence.pIdx, activeSentence.id);
    }
  }, [activeSentence]);

  // Fallback textarea auto-height for engines without `field-sizing: content`
  const syncAllVisibleFallbackHeights = useCallback(() => {
    if (SUPPORTS_FIELD_SIZING) return;
    editorialTextareasRef.current.forEach((el) => {
      if (el.closest('.unified-slot.is-open')) {
        syncTextareaHeightFallback(el);
      }
    });
    if (activeSentence !== null) {
      const paraEl = paraTextareasRef.current.get(activeSentence.pIdx) ?? null;
      syncTextareaHeightFallback(paraEl);
    }
  }, [activeSentence]);

  useLayoutEffect(() => {
    syncAllVisibleFallbackHeights();
  }, [syncAllVisibleFallbackHeights, visibility, isContinuous, articleId, translations]);

  useLayoutEffect(() => {
    if (SUPPORTS_FIELD_SIZING) return;
    const container = articleRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(() => {
      syncAllVisibleFallbackHeights();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [syncAllVisibleFallbackHeights]);

  const activate = useCallback(
    (id: string | null, moveCaretToEnd = true) => {
      moveCaretToEndRef.current = moveCaretToEnd;
      onActiveIdChange(id);
    },
    [onActiveIdChange],
  );

  const toggleSentence = useCallback(
    (id: string) => {
      if (activeId === id) {
        activate(null);
      } else {
        activate(id, true);
      }
    },
    [activeId, activate],
  );

  const moveSentence = useCallback(
    (currentId: string, delta: number) => {
      const current = sentenceById.get(currentId);
      if (!current) {
        activate(null);
        return;
      }
      const next = flatSentences[current.index + delta];
      if (next) {
        activate(next.id, true);
      } else {
        activate(null);
      }
    },
    [flatSentences, sentenceById, activate],
  );

  // Focus & gentle auto-scroll when active sentence or render mode changes
  useLayoutEffect(() => {
    const activeChanged = activeId !== prevActiveIdRef.current;
    const modeChanged = isContinuous !== prevIsContinuousRef.current;
    prevActiveIdRef.current = activeId;
    prevIsContinuousRef.current = isContinuous;

    if (activeSentence === null) {
      const activeEl = document.activeElement;
      if (
        activeEl instanceof HTMLTextAreaElement &&
        activeEl.classList.contains('editor-textarea')
      ) {
        activeEl.blur();
      }
      isEditorFocusedRef.current = false;
      return;
    }

    const focusTarget = isContinuous
      ? paraTextareasRef.current.get(activeSentence.pIdx)
      : editorialTextareasRef.current.get(activeSentence.id);

    if (!focusTarget) return;

    syncTextareaHeightFallback(focusTarget);

    // Avoid stealing keyboard focus back from .topbar controls on mode switches
    const shouldFocus = activeChanged || (modeChanged && isEditorFocusedRef.current);
    if (!shouldFocus) return;

    focusTarget.focus({ preventScroll: true });
    if (moveCaretToEndRef.current) {
      const len = focusTarget.value.length;
      focusTarget.setSelectionRange(len, len);
    }

    const scrollTarget =
      focusTarget.closest('.sentence-block') ??
      focusTarget.closest('.para-drawer-shell') ??
      focusTarget;

    const rafId = window.requestAnimationFrame(() => {
      if (!scrollTarget.isConnected) return;
      const rect = scrollTarget.getBoundingClientRect();
      if (rect.top < 110 || rect.bottom > window.innerHeight - 90) {
        const prefersReducedMotion = window.matchMedia(
          '(prefers-reduced-motion: reduce)',
        ).matches;
        scrollTarget.scrollIntoView({
          behavior: prefersReducedMotion ? 'auto' : 'smooth',
          block: 'center',
        });
      }
    });

    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [activeId, activeSentence, isContinuous]);

  // Outside click closes active spotlight
  useEffect(() => {
    const handleDocumentClick = (e: MouseEvent) => {
      if (activeId === null || isDialogOpen) return;
      if (window.getSelection()?.toString().trim()) return;
      const target = e.target;
      if (
        target instanceof Element &&
        (target.closest('.sentence-block') ||
          target.closest('.inline-sentence') ||
          target.closest('.para-drawer-shell') ||
          target.closest('.topbar') ||
          target.closest('[popover]') ||
          target.closest('dialog'))
      ) {
        return;
      }
      activate(null);
    };

    document.addEventListener('click', handleDocumentClick);
    return () => document.removeEventListener('click', handleDocumentClick);
  }, [activeId, isDialogOpen, activate]);

  // Global Tab / Enter when nothing is active selects first untranslated sentence
  useEffect(() => {
    const handleDocumentKeyDown = (e: KeyboardEvent) => {
      if (activeId !== null || isDialogOpen) return;
      if (flatSentences.length === 0) return;

      const target = e.target;
      if (
        target instanceof Element &&
        target.closest('input, textarea, button, select, a, dialog, [popover], [role="button"]')
      ) {
        return;
      }

      if (e.key === 'Tab' || e.key === 'Enter') {
        if (e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        const firstUntranslated = flatSentences.find(
          (s) => !(translations[s.id] ?? '').trim(),
        );
        activate(
          firstUntranslated ? firstUntranslated.id : flatSentences[0].id,
          true,
        );
      }
    };

    document.addEventListener('keydown', handleDocumentKeyDown);
    return () => document.removeEventListener('keydown', handleDocumentKeyDown);
  }, [activeId, isDialogOpen, flatSentences, translations, activate]);

  const handleEditorKeyDown = (
    e: ReactKeyboardEvent<HTMLTextAreaElement>,
    sentenceId: string | null,
  ) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (sentenceId === null) return;

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      moveSentence(sentenceId, 1);
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      moveSentence(sentenceId, e.shiftKey ? -1 : 1);
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      activate(null);
    }
  };

  return (
    <article
      ref={articleRef}
      className={`article-body${activeSentence !== null ? ' has-active' : ''}`}
    >
      {paragraphs.map((para, pIdx) => {
        if (isContinuous) {
          const isDrawerOpen =
            activeSentence !== null && activeSentence.pIdx === pIdx;
          const boundSentenceId = isDrawerOpen
            ? activeSentence.id
            : (lastDrawerSentenceRef.current.get(pIdx) ?? null);
          const drawerValue = boundSentenceId
            ? (translations[boundSentenceId] ?? '')
            : '';

          return (
            <section className="paragraph" key={`${articleId}-p-${pIdx}`}>
              <p className="para-continuous" lang="en">
                {para.map((sentence, sIdx) => {
                  const isActive = activeId === sentence.id;
                  const hasText = (translations[sentence.id] ?? '').trim().length > 0;
                  const spanClasses = [
                    'inline-sentence',
                    isActive ? 'is-active' : '',
                    hasText ? 'is-translated' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');

                  return (
                    <Fragment key={sentence.id}>
                      <span
                        className={spanClasses}
                        tabIndex={0}
                        role="button"
                        aria-expanded={isActive}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSentence(sentence.id);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            e.stopPropagation();
                            toggleSentence(sentence.id);
                          }
                        }}
                      >
                        {sentence.text}
                      </span>
                      {sIdx < para.length - 1 ? ' ' : null}
                    </Fragment>
                  );
                })}
              </p>

              <div
                className={`para-drawer-collapse${isDrawerOpen ? ' is-open' : ''}`}
                aria-hidden={!isDrawerOpen}
              >
                <div className="para-drawer-inner">
                  <div className="para-drawer-shell">
                    <form
                      className="editor-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (isDrawerOpen && activeSentence) {
                          moveSentence(activeSentence.id, 1);
                        }
                      }}
                    >
                      <label
                        className="visually-hidden"
                        htmlFor={`para-editor-${pIdx}`}
                      >
                        第 {pIdx + 1} 段译文输入
                      </label>
                      <textarea
                        ref={(el) => {
                          if (el) {
                            paraTextareasRef.current.set(pIdx, el);
                          } else {
                            paraTextareasRef.current.delete(pIdx);
                          }
                        }}
                        id={`para-editor-${pIdx}`}
                        className="editor-textarea"
                        lang="zh-CN"
                        rows={1}
                        readOnly={!isDrawerOpen}
                        tabIndex={isDrawerOpen ? 0 : -1}
                        value={drawerValue}
                        onFocus={() => {
                          isEditorFocusedRef.current = true;
                        }}
                        onBlur={() => {
                          isEditorFocusedRef.current = false;
                        }}
                        onChange={(e) => {
                          syncTextareaHeightFallback(e.currentTarget);
                          if (isDrawerOpen && activeSentence) {
                            onTranslationChange(activeSentence.id, e.target.value);
                          }
                        }}
                        onKeyDown={(e) =>
                          handleEditorKeyDown(
                            e,
                            isDrawerOpen && activeSentence ? activeSentence.id : null,
                          )
                        }
                      />
                      <button
                        type="submit"
                        className="visually-hidden"
                        tabIndex={-1}
                      >
                        下一句
                      </button>
                    </form>
                  </div>
                </div>
              </div>
            </section>
          );
        }

        // Editorial mode (分句流, or whenever 常驻 is selected)
        return (
          <section className="paragraph" key={`${articleId}-p-${pIdx}`}>
            {para.map((sentence) => {
              const indexed = sentenceById.get(sentence.id);
              const sentenceNum = (indexed?.index ?? 0) + 1;
              const isActive = activeId === sentence.id;
              const rawVal = translations[sentence.id] ?? '';
              const hasText = rawVal.trim().length > 0;
              const slotVisible =
                isActive || (hasText && visibility === 'bilingual');

              const blockClasses = [
                'sentence-block',
                isActive ? 'is-active' : '',
                hasText ? 'is-translated' : '',
              ]
                .filter(Boolean)
                .join(' ');

              return (
                <div className={blockClasses} key={sentence.id}>
                  <button
                    type="button"
                    className="sentence-trigger"
                    aria-expanded={isActive}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSentence(sentence.id);
                    }}
                  >
                    <span className="sentence-text" lang="en">{sentence.text}</span>
                  </button>

                  <div
                    className={`unified-slot${slotVisible ? ' is-open' : ''}`}
                    aria-hidden={!slotVisible}
                  >
                    <div className="unified-inner">
                      <div className="writing-rule" aria-hidden="true" />
                      <form
                        className="editor-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          moveSentence(sentence.id, 1);
                        }}
                      >
                        <label
                          className="visually-hidden"
                          htmlFor={`editor-${sentence.id}`}
                        >
                          翻译第 {sentenceNum} 句
                        </label>
                        <textarea
                          ref={(el) => {
                            if (el) {
                              editorialTextareasRef.current.set(sentence.id, el);
                            } else {
                              editorialTextareasRef.current.delete(sentence.id);
                            }
                          }}
                          id={`editor-${sentence.id}`}
                          className="editor-textarea"
                          lang="zh-CN"
                          rows={1}
                          readOnly={!isActive}
                          tabIndex={isActive ? 0 : -1}
                          value={rawVal}
                          onFocus={() => {
                            isEditorFocusedRef.current = true;
                          }}
                          onBlur={() => {
                            isEditorFocusedRef.current = false;
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!isActive) {
                              activate(sentence.id, false);
                            }
                          }}
                          onChange={(e) => {
                            syncTextareaHeightFallback(e.currentTarget);
                            onTranslationChange(sentence.id, e.target.value);
                          }}
                          onKeyDown={(e) => handleEditorKeyDown(e, sentence.id)}
                        />
                        <button
                          type="submit"
                          className="visually-hidden"
                          tabIndex={-1}
                        >
                          下一句
                        </button>
                      </form>
                    </div>
                  </div>
                </div>
              );
            })}
          </section>
        );
      })}
    </article>
  );
}
