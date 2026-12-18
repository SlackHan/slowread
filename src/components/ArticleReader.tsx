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

  const editorialTextareasRef = useRef<Map<string, HTMLTextAreaElement>>(
    new Map(),
  );
  const paraTextareasRef = useRef<Map<number, HTMLTextAreaElement>>(new Map());
  const lastDrawerSentenceRef = useRef<Map<number, string>>(new Map());
  const moveCaretToEndRef = useRef<boolean>(true);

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

  if (activeSentence !== null) {
    lastDrawerSentenceRef.current.set(activeSentence.pIdx, activeSentence.id);
  }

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
    if (activeSentence === null) {
      const activeEl = document.activeElement;
      if (
        activeEl instanceof HTMLTextAreaElement &&
        activeEl.classList.contains('editor-textarea')
      ) {
        activeEl.blur();
      }
      return;
    }

    const focusTarget = isContinuous
      ? paraTextareasRef.current.get(activeSentence.pIdx)
      : editorialTextareasRef.current.get(activeSentence.id);

    if (!focusTarget) return;

    focusTarget.focus({ preventScroll: true });
    if (moveCaretToEndRef.current) {
      const len = focusTarget.value.length;
      focusTarget.setSelectionRange(len, len);
    }

    const rect = focusTarget.getBoundingClientRect();
    if (rect.top < 110 || rect.bottom > window.innerHeight - 90) {
      focusTarget.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeSentence, isContinuous]);

  // Outside click closes active spotlight
  useEffect(() => {
    const handleDocumentClick = (e: MouseEvent) => {
      if (activeId === null || isDialogOpen) return;
      const target = e.target;
      if (
        target instanceof Element &&
        (target.closest('.sentence-block') ||
          target.closest('.inline-sentence') ||
          target.closest('.para-drawer-shell') ||
          target.closest('.topbar') ||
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
        target.closest('input, textarea, button, select, a, dialog')
      ) {
        return;
      }

      if (e.key === 'Tab' || e.key === 'Enter') {
        e.preventDefault();
        if (e.isComposing || e.keyCode === 229) return;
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
    if (sentenceId === null) return;

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      moveSentence(sentenceId, 1);
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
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
              <p className="para-continuous">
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
                        rows={1}
                        readOnly={!isDrawerOpen}
                        tabIndex={isDrawerOpen ? 0 : -1}
                        value={drawerValue}
                        onChange={(e) => {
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
                    <span className="sentence-text">{sentence.text}</span>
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
                          rows={1}
                          readOnly={!isActive}
                          tabIndex={isActive ? 0 : -1}
                          value={rawVal}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!isActive) {
                              activate(sentence.id, false);
                            }
                          }}
                          onChange={(e) => {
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
