import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from 'react';
import {
  DictClientError,
  getCachedWord,
  lookupWord,
} from '../api/dictClient.ts';
import {
  findAdjacentReviewableId,
  firstUnreviewedId,
  getReviewPrompt,
  isReviewableSentence,
  listReviewableSentenceIds,
} from '../lib/reviewMode.ts';
import { canMergeSentence, snapSplitOffset } from '../lib/sentenceEdit.ts';
import type { ArticleSentence } from '../types/article.ts';
import type { LayoutMode, VisibilityMode } from './TopBar.tsx';
import { WordPopover } from './WordPopover.tsx';
import type { WordAnchorRect, WordLookupState } from './WordPopover.tsx';
import '../styles/reader.css';

interface ArticleReaderProps {
  articleId: string;
  paragraphs: ArticleSentence[][];
  translations: Record<string, string>;
  referenceTranslations?: Record<string, string>;
  backTranslations: Record<string, string>;
  isAllTranslated?: boolean;
  reviewMode: boolean;
  layout: LayoutMode;
  visibility: VisibilityMode;
  activeId: string | null;
  isDialogOpen: boolean;
  lookupResetToken: number;
  structureBusy: boolean;
  canUndoStructure: boolean;
  onActiveIdChange: (id: string | null) => void;
  onTranslationChange: (sentenceId: string, value: string) => void;
  onBackTranslationChange: (sentenceId: string, value: string) => void;
  onMergeSentence: (sentenceId: string) => void;
  onSplitSentence: (sentenceId: string, offset: number) => void;
  onUndoSentenceEdit: () => void;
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

const LOADING_DELAY_MS = 120;
const SCROLL_DISMISS_DELTA_PX = 24;
const MAX_LOOKUP_LENGTH = 48;
const MAX_LOOKUP_WORDS = 3;
const WORD_CHAR_RE = /[A-Za-z0-9'\u2019-]/;

interface ActiveWordLookup {
  query: string;
  anchorRect: WordAnchorRect;
  state: WordLookupState;
}

function cleanSelectedWord(raw: string): string | null {
  const normalized = raw
    .replaceAll('\u2018', "'")
    .replaceAll('\u2019', "'")
    .replaceAll('\u201c', '"')
    .replaceAll('\u201d', '"')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9']+$/g, '')
    .replace(/'$/, '');

  if (!normalized || normalized.length > MAX_LOOKUP_LENGTH) return null;
  if (!/[A-Za-z]/.test(normalized)) return null;
  if (normalized.split(' ').length > MAX_LOOKUP_WORDS) return null;
  return normalized;
}

function readWordSelectionIn(
  container: Element,
): { query: string; anchorRect: WordAnchorRect } | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  if (!sel.anchorNode || !sel.focusNode) return null;
  if (!container.contains(sel.anchorNode) || !container.contains(sel.focusNode)) {
    return null;
  }

  const query = cleanSelectedWord(sel.toString());
  if (!query) return null;

  const range = sel.getRangeAt(0);
  const clientRects = Array.from(range.getClientRects()).filter(
    (r) => r.width > 0 && r.height > 0,
  );
  const rect =
    clientRects.length === 1 ? clientRects[0] : range.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;

  return {
    query,
    anchorRect: {
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right,
      width: rect.width,
      height: rect.height,
    },
  };
}

type DocumentWithCaretPosition = Document & {
  caretPositionFromPoint?: (
    x: number,
    y: number,
  ) => { offsetNode: Node; offset: number } | null;
  caretRangeFromPoint?: (x: number, y: number) => Range | null;
};

function readWordAtPoint(
  container: Element,
  clientX: number,
  clientY: number,
): { query: string; anchorRect: WordAnchorRect } | null {
  const doc = document as DocumentWithCaretPosition;
  let textNode: Node | null = null;
  let offset = 0;

  if (typeof doc.caretPositionFromPoint === 'function') {
    const pos = doc.caretPositionFromPoint(clientX, clientY);
    if (pos) {
      textNode = pos.offsetNode;
      offset = pos.offset;
    }
  } else if (typeof doc.caretRangeFromPoint === 'function') {
    const range = doc.caretRangeFromPoint(clientX, clientY);
    if (range) {
      textNode = range.startContainer;
      offset = range.startOffset;
    }
  }

  if (!textNode || textNode.nodeType !== Node.TEXT_NODE) return null;
  if (!container.contains(textNode)) return null;

  const text = textNode.textContent ?? '';
  if (!text) return null;

  let pivot = Math.min(Math.max(offset, 0), text.length - 1);
  if (!WORD_CHAR_RE.test(text[pivot] ?? '')) {
    if (pivot > 0 && WORD_CHAR_RE.test(text[pivot - 1] ?? '')) {
      pivot -= 1;
    } else {
      return null;
    }
  }

  let start = pivot;
  let end = pivot + 1;
  while (start > 0 && WORD_CHAR_RE.test(text[start - 1])) start -= 1;
  while (end < text.length && WORD_CHAR_RE.test(text[end])) end += 1;

  while (start < end && /['\u2019-]/.test(text[start])) start += 1;
  while (end > start && /['\u2019-]/.test(text[end - 1])) end -= 1;
  if (start >= end) return null;

  const query = cleanSelectedWord(text.slice(start, end));
  if (!query) return null;

  const range = document.createRange();
  range.setStart(textNode, start);
  range.setEnd(textNode, end);
  const clientRects = Array.from(range.getClientRects()).filter(
    (r) => r.width > 0 && r.height > 0,
  );
  const rect =
    clientRects.length === 1 ? clientRects[0] : range.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;

  return {
    query,
    anchorRect: {
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right,
      width: rect.width,
      height: rect.height,
    },
  };
}

function hasSelectionWithin(container: Element): boolean {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.toString().trim()) return false;
  return sel.anchorNode !== null && container.contains(sel.anchorNode);
}

function syncTextareaHeightFallback(el: HTMLTextAreaElement | null): void {
  if (!el || SUPPORTS_FIELD_SIZING) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

function readTextOffsetAtPoint(
  container: Element,
  clientX: number,
  clientY: number,
): number | null {
  const doc = document as DocumentWithCaretPosition;
  let textNode: Node | null = null;
  let offset = 0;

  if (typeof doc.caretPositionFromPoint === 'function') {
    const pos = doc.caretPositionFromPoint(clientX, clientY);
    if (pos) {
      textNode = pos.offsetNode;
      offset = pos.offset;
    }
  } else if (typeof doc.caretRangeFromPoint === 'function') {
    const range = doc.caretRangeFromPoint(clientX, clientY);
    if (range) {
      textNode = range.startContainer;
      offset = range.startOffset;
    }
  }

  if (!textNode || !container.contains(textNode)) return null;

  if (textNode.nodeType === Node.TEXT_NODE) {
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    let total = 0;
    let current = walker.nextNode();
    while (current) {
      if (current === textNode) {
        return total + Math.min(Math.max(offset, 0), current.textContent?.length ?? 0);
      }
      total += current.textContent?.length ?? 0;
      current = walker.nextNode();
    }
    return null;
  }

  return null;
}

interface SnappedBoundaryRect {
  offset: number;
  left: number;
  top: number;
  height: number;
}

interface ActiveSplitPreview {
  scope: string;
  sentenceId: string;
  offset: number;
  x: number;
  top: number;
  height: number;
}

interface SnipBurstState {
  x: number;
  top: number;
  height: number;
  key: number;
}

function getBoundaryRectFromIndex(
  container: Element,
  charIndex: number,
  edge: 'start' | 'end' | 'center',
): { left: number; top: number; height: number } | null {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let total = 0;
  let current = walker.nextNode();
  while (current) {
    const len = current.textContent?.length ?? 0;
    const nextTotal = total + len;
    if (charIndex >= total && charIndex < nextTotal) {
      const localOffset = charIndex - total;
      const range = document.createRange();
      range.setStart(current, localOffset);
      range.setEnd(current, localOffset + 1);
      const rects = Array.from(range.getClientRects()).filter(
        (r) => r.height > 0 && r.width > 0,
      );
      if (rects.length === 0) return null;
      const rect = rects[0];
      const left =
        edge === 'center'
          ? (rect.left + rect.right) / 2
          : edge === 'end'
            ? rect.right
            : rect.left;
      return { left, top: rect.top, height: rect.height };
    }
    total = nextTotal;
    current = walker.nextNode();
  }
  return null;
}

function readSnappedSplitBoundary(
  container: Element,
  sentenceText: string,
  clientX: number,
  clientY: number,
): SnappedBoundaryRect | null {
  const rawOffset = readTextOffsetAtPoint(container, clientX, clientY);
  if (rawOffset === null) return null;

  const boundary = snapSplitOffset(sentenceText, rawOffset);
  if (!boundary) return null;

  let rect: { left: number; top: number; height: number } | null = null;
  if (boundary.gapEnd > boundary.gapStart) {
    rect = getBoundaryRectFromIndex(container, boundary.gapStart, 'center');
  }
  if (!rect && boundary.gapStart > 0) {
    rect = getBoundaryRectFromIndex(container, boundary.gapStart - 1, 'end');
  }
  if (!rect && boundary.gapEnd < sentenceText.length) {
    rect = getBoundaryRectFromIndex(container, boundary.gapEnd, 'start');
  }
  if (!rect) return null;

  return {
    offset: boundary.offset,
    left: rect.left,
    top: rect.top,
    height: rect.height,
  };
}

function ScissorsGlyph() {
  return (
    <svg
      className="split-cut-guide-scissors"
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="6" cy="6" r="2.75" />
      <circle cx="18" cy="6" r="2.75" />
      <path d="M8.1 7.9 16.5 19" />
      <path d="M15.9 7.9 7.5 19" />
    </svg>
  );
}

function SentenceReviewActions({
  revealed,
  onToggleReveal,
}: {
  revealed: boolean;
  onToggleReveal: () => void;
}) {
  return (
    <div className="sentence-edit-actions sentence-review-actions">
      <button
        type="button"
        className={`quiet-edit-btn${revealed ? ' is-armed' : ''}`}
        aria-pressed={revealed}
        onClick={(e) => {
          e.stopPropagation();
          onToggleReveal();
        }}
      >
        {revealed ? '收起原文' : '对照原文'}
      </button>
    </div>
  );
}

function SentenceEditActions({
  canMerge,
  canUndo,
  hasReference,
  referenceRevealed,
  splitting,
  disabled,
  onToggleReference,
  onMerge,
  onToggleSplit,
  onUndo,
}: {
  canMerge: boolean;
  canUndo: boolean;
  hasReference: boolean;
  referenceRevealed: boolean;
  splitting: boolean;
  disabled: boolean;
  onToggleReference: () => void;
  onMerge: () => void;
  onToggleSplit: () => void;
  onUndo: () => void;
}) {
  return (
    <div className={`sentence-edit-actions${canUndo ? ' has-undo' : ''}`}>
      {hasReference ? (
        <>
          <button
            type="button"
            className={`quiet-edit-btn is-primary${referenceRevealed ? ' is-armed' : ''}`}
            aria-pressed={referenceRevealed}
            title={referenceRevealed ? '收起参考译文 (Alt+T)' : '查看参考译文 (Alt+T)'}
            onClick={(e) => {
              e.stopPropagation();
              onToggleReference();
            }}
          >
            {referenceRevealed ? '收起参考' : '参考'}
          </button>
          <span className="quiet-edit-sep" aria-hidden="true">·</span>
        </>
      ) : null}
      {canUndo ? (
        <button
          type="button"
          className="quiet-edit-btn is-structure quiet-undo-btn"
          disabled={disabled}
          title="撤销上次合并/拆分 (Alt+Z)"
          onClick={(e) => {
            e.stopPropagation();
            onUndo();
          }}
        >
          撤销
        </button>
      ) : null}
      <button
        type="button"
        className="quiet-edit-btn is-structure"
        disabled={disabled || !canMerge}
        title="合并相邻句 (Alt+M)"
        onClick={(e) => {
          e.stopPropagation();
          onMerge();
        }}
      >
        合并
      </button>
      <button
        type="button"
        className={`quiet-edit-btn is-structure${splitting ? ' is-armed' : ''}`}
        disabled={disabled}
        aria-pressed={splitting}
        title={splitting ? '取消拆分 (Esc)' : '拆分句子 (Alt+S)'}
        onClick={(e) => {
          e.stopPropagation();
          onToggleSplit();
        }}
      >
        {splitting ? '取消' : '拆分'}
      </button>
    </div>
  );
}

export function ArticleReader({
  articleId,
  paragraphs,
  translations,
  referenceTranslations,
  backTranslations,
  isAllTranslated = false,
  reviewMode,
  layout,
  visibility,
  activeId,
  isDialogOpen,
  lookupResetToken,
  structureBusy,
  canUndoStructure,
  onActiveIdChange,
  onTranslationChange,
  onBackTranslationChange,
  onMergeSentence,
  onSplitSentence,
  onUndoSentenceEdit,
}: ArticleReaderProps) {
  const isContinuous =
    !reviewMode && layout === 'magazine' && visibility === 'auto-hide';

  const articleRef = useRef<HTMLElement | null>(null);
  const editorialTextareasRef = useRef<Map<string, HTMLTextAreaElement>>(
    new Map(),
  );
  const paraTextareasRef = useRef<Map<number, HTMLTextAreaElement>>(new Map());
  const [lastDrawerSentenceByPIdx, setLastDrawerSentenceByPIdx] = useState<
    Record<number, string>
  >({});
  const moveCaretToEndRef = useRef<boolean>(true);
  const isEditorFocusedRef = useRef<boolean>(false);
  const prevActiveIdRef = useRef<string | null>(null);
  const prevIsContinuousRef = useRef<boolean>(isContinuous);
  const drawerBreathAnimRef = useRef<Animation | null>(null);

  const lookupScope = `${articleId}\0${activeId ?? ''}\0${layout}\0${visibility}\0${reviewMode ? '1' : '0'}\0${isDialogOpen ? '1' : '0'}\0${lookupResetToken}`;
  const [revealedOriginalId, setRevealedOriginalId] = useState<string | null>(null);
  const [revealedRefId, setRevealedRefId] = useState<string | null>(null);
  const [splitArmedScope, setSplitArmedScope] = useState<string | null>(null);
  const splitModeRef = useRef(false);
  const [splitPreview, setSplitPreview] = useState<ActiveSplitPreview | null>(null);
  const [snipBurst, setSnipBurst] = useState<SnipBurstState | null>(null);
  const snipTimerRef = useRef<number | null>(null);
  const [wordLookup, setWordLookup] = useState<(ActiveWordLookup & { scope: string }) | null>(
    null,
  );
  const visibleLookup =
    wordLookup !== null && wordLookup.scope === lookupScope ? wordLookup : null;
  const wordLookupOpenRef = useRef(false);
  const lookupSeqRef = useRef(0);
  const lookupAbortRef = useRef<AbortController | null>(null);
  const lookupLoadingTimerRef = useRef<number | null>(null);
  const lookupScrollYRef = useRef<number>(0);

  useEffect(() => {
    wordLookupOpenRef.current = visibleLookup !== null;
  }, [visibleLookup]);

  const splitMode = splitArmedScope === lookupScope;
  const visibleSplitPreview =
    splitMode &&
    !reviewMode &&
    splitPreview !== null &&
    splitPreview.scope === lookupScope &&
    splitPreview.sentenceId === activeId
      ? splitPreview
      : null;

  useEffect(() => {
    splitModeRef.current = splitMode;
  }, [splitMode]);

  useEffect(() => {
    return () => {
      if (snipTimerRef.current !== null) {
        window.clearTimeout(snipTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!splitMode) return;
    const clearPreview = () => setSplitPreview(null);
    window.addEventListener('resize', clearPreview);
    window.addEventListener('scroll', clearPreview, { passive: true });
    return () => {
      window.removeEventListener('resize', clearPreview);
      window.removeEventListener('scroll', clearPreview);
    };
  }, [splitMode]);

  const dismissLookup = useCallback(() => {
    lookupSeqRef.current += 1;
    lookupAbortRef.current?.abort();
    lookupAbortRef.current = null;
    if (lookupLoadingTimerRef.current !== null) {
      window.clearTimeout(lookupLoadingTimerRef.current);
      lookupLoadingTimerRef.current = null;
    }
    wordLookupOpenRef.current = false;
    setWordLookup(null);
  }, []);

  const openWordLookup = useCallback((query: string, anchorRect: WordAnchorRect) => {
    lookupAbortRef.current?.abort();
    if (lookupLoadingTimerRef.current !== null) {
      window.clearTimeout(lookupLoadingTimerRef.current);
      lookupLoadingTimerRef.current = null;
    }

    const seq = ++lookupSeqRef.current;
    lookupScrollYRef.current = window.scrollY;

    const cached = getCachedWord(query);
    if (cached.hit) {
      setWordLookup({
        query,
        anchorRect,
        scope: lookupScope,
        state: cached.entry
          ? { status: 'found', entry: cached.entry }
          : { status: 'not-found' },
      });
      return;
    }

    const controller = new AbortController();
    lookupAbortRef.current = controller;

    // Avoid flashing a "查询中…" card for sub-120ms local SQLite lookups
    lookupLoadingTimerRef.current = window.setTimeout(() => {
      if (lookupSeqRef.current !== seq) return;
      setWordLookup({
        query,
        anchorRect,
        scope: lookupScope,
        state: { status: 'loading' },
      });
    }, LOADING_DELAY_MS);

    void lookupWord(query, controller.signal)
      .then((res) => {
        if (lookupSeqRef.current !== seq) return;
        if (lookupLoadingTimerRef.current !== null) {
          window.clearTimeout(lookupLoadingTimerRef.current);
          lookupLoadingTimerRef.current = null;
        }
        setWordLookup({
          query: res.query,
          anchorRect,
          scope: lookupScope,
          state: res.entry
            ? { status: 'found', entry: res.entry }
            : { status: 'not-found' },
        });
      })
      .catch((err) => {
        if (lookupSeqRef.current !== seq) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (lookupLoadingTimerRef.current !== null) {
          window.clearTimeout(lookupLoadingTimerRef.current);
          lookupLoadingTimerRef.current = null;
        }
        setWordLookup({
          query,
          anchorRect,
          scope: lookupScope,
          state:
            err instanceof DictClientError && err.status === 503
              ? { status: 'unavailable' }
              : { status: 'error' },
        });
      });
  }, [lookupScope]);

  useEffect(() => {
    return () => {
      lookupAbortRef.current?.abort();
      if (lookupLoadingTimerRef.current !== null) {
        window.clearTimeout(lookupLoadingTimerRef.current);
      }
    };
  }, []);

  // Abort in-flight lookup when article, active sentence, mode, dialog, or reset token changes.
  // wordLookupOpenRef stays in sync with visibleLookup via the effect above.
  useEffect(() => {
    lookupSeqRef.current += 1;
    lookupAbortRef.current?.abort();
    lookupAbortRef.current = null;
    if (lookupLoadingTimerRef.current !== null) {
      window.clearTimeout(lookupLoadingTimerRef.current);
      lookupLoadingTimerRef.current = null;
    }
  }, [lookupScope]);

  // Dismiss word popover on meaningful scroll or viewport resize
  useEffect(() => {
    if (!visibleLookup) return;

    const handleScroll = () => {
      if (Math.abs(window.scrollY - lookupScrollYRef.current) > SCROLL_DISMISS_DELTA_PX) {
        dismissLookup();
      }
    };
    const handleResize = () => {
      dismissLookup();
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleResize);
    };
  }, [visibleLookup, dismissLookup]);

  const reviewableIds = useMemo(
    () => listReviewableSentenceIds(paragraphs, translations, referenceTranslations),
    [paragraphs, translations, referenceTranslations],
  );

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

  const revealScope = `${articleId}\0${reviewMode ? '1' : '0'}`;
  const [prevRevealScope, setPrevRevealScope] = useState(revealScope);
  if (prevRevealScope !== revealScope) {
    setPrevRevealScope(revealScope);
    setRevealedOriginalId(null);
    setRevealedRefId(null);
  }

  useEffect(() => {
    drawerBreathAnimRef.current?.cancel();
    drawerBreathAnimRef.current = null;
  }, [articleId]);

  const activeSentence = activeId !== null ? (sentenceById.get(activeId) ?? null) : null;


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
  }, [
    syncAllVisibleFallbackHeights,
    visibility,
    isContinuous,
    articleId,
    translations,
    backTranslations,
    reviewMode,
    revealedOriginalId,
  ]);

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
      dismissLookup();
      moveCaretToEndRef.current = moveCaretToEnd;
      if (id !== revealedOriginalId) {
        setRevealedOriginalId(null);
      }
      if (id !== revealedRefId) {
        setRevealedRefId(null);
      }
      if (id !== null) {
        if (
          reviewMode &&
          !isReviewableSentence(translations, id, referenceTranslations)
        ) {
          return;
        }
        const sentence = sentenceById.get(id);
        if (sentence) {
          setLastDrawerSentenceByPIdx((prev) =>
            prev[sentence.pIdx] === id ? prev : { ...prev, [sentence.pIdx]: id },
          );
        }
      }
      onActiveIdChange(id);
    },
    [
      onActiveIdChange,
      dismissLookup,
      sentenceById,
      reviewMode,
      translations,
      referenceTranslations,
      revealedOriginalId,
      revealedRefId,
    ],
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

  const handleSentenceMouseDown = useCallback((e: ReactMouseEvent<HTMLElement>) => {
    // Keep keyboard focus & caret inside the active translation <textarea> during Alt+Click lookup
    if (e.altKey) {
      e.preventDefault();
    }
  }, []);

  const handleSentenceMouseUp = useCallback(
    (e: ReactMouseEvent<HTMLElement>) => {
      if (e.altKey || splitModeRef.current) return;
      const result = readWordSelectionIn(e.currentTarget);
      if (!result) return;
      openWordLookup(result.query, result.anchorRect);
    },
    [openWordLookup],
  );

  const triggerSnipBurst = useCallback((x: number, top: number, height: number) => {
    if (snipTimerRef.current !== null) {
      window.clearTimeout(snipTimerRef.current);
    }
    setSnipBurst((prev) => ({
      x,
      top,
      height,
      key: (prev?.key ?? 0) + 1,
    }));
    snipTimerRef.current = window.setTimeout(() => {
      setSnipBurst(null);
      snipTimerRef.current = null;
    }, 260);
  }, []);

  const handleSentencePointerMove = useCallback(
    (
      id: string,
      sentenceText: string,
      e: ReactMouseEvent<HTMLElement>,
    ) => {
      if (!splitModeRef.current || reviewMode || activeId !== id) return;
      const articleEl = articleRef.current;
      if (!articleEl) return;

      const hit = readSnappedSplitBoundary(
        e.currentTarget,
        sentenceText,
        e.clientX,
        e.clientY,
      );
      if (!hit) {
        setSplitPreview((prev) => (prev === null ? prev : null));
        return;
      }

      const articleRect = articleEl.getBoundingClientRect();
      const x = Math.round((hit.left - articleRect.left) * 10) / 10;
      const top = Math.round((hit.top - articleRect.top - 2) * 10) / 10;
      const height = Math.round((hit.height + 4) * 10) / 10;

      setSplitPreview((prev) => {
        if (
          prev &&
          prev.scope === lookupScope &&
          prev.sentenceId === id &&
          prev.offset === hit.offset &&
          prev.x === x &&
          prev.top === top &&
          prev.height === height
        ) {
          return prev;
        }
        return { scope: lookupScope, sentenceId: id, offset: hit.offset, x, top, height };
      });
    },
    [activeId, lookupScope, reviewMode],
  );

  const handleSentencePointerLeave = useCallback(() => {
    setSplitPreview((prev) => (prev === null ? prev : null));
  }, []);

  const handleSentenceClick = useCallback(
    (id: string, e: ReactMouseEvent<HTMLElement>) => {
      e.stopPropagation();
      if (e.altKey) {
        e.preventDefault();
        const hit = readWordAtPoint(e.currentTarget, e.clientX, e.clientY);
        if (hit) {
          openWordLookup(hit.query, hit.anchorRect);
        }
        return;
      }
      if (hasSelectionWithin(e.currentTarget)) return;

      // Dismiss an open word popover first without expanding or collapsing any sentence
      if (wordLookupOpenRef.current) {
        dismissLookup();
        return;
      }

      if (!reviewMode && splitModeRef.current && activeId === id) {
        const sentenceText = sentenceById.get(id)?.text ?? '';
        let cutOffset: number | null =
          visibleSplitPreview && visibleSplitPreview.sentenceId === id
            ? visibleSplitPreview.offset
            : null;
        let burstCoords =
          visibleSplitPreview && visibleSplitPreview.sentenceId === id
            ? {
                x: visibleSplitPreview.x,
                top: visibleSplitPreview.top,
                height: visibleSplitPreview.height,
              }
            : null;

        if (cutOffset === null && sentenceText) {
          const hit = readSnappedSplitBoundary(
            e.currentTarget,
            sentenceText,
            e.clientX,
            e.clientY,
          );
          if (hit) {
            cutOffset = hit.offset;
            const articleRect = articleRef.current?.getBoundingClientRect();
            if (articleRect) {
              burstCoords = {
                x: hit.left - articleRect.left,
                top: hit.top - articleRect.top - 2,
                height: hit.height + 4,
              };
            }
          }
        }

        if (cutOffset !== null) {
          if (burstCoords) {
            triggerSnipBurst(burstCoords.x, burstCoords.top, burstCoords.height);
          }
          setSplitPreview(null);
          setSplitArmedScope(null);
          onSplitSentence(id, cutOffset);
        }
        return;
      }

      if (splitModeRef.current) {
        setSplitPreview(null);
        setSplitArmedScope(null);
      }

      if (reviewMode && !isReviewableSentence(translations, id, referenceTranslations)) {
        return;
      }

      // Single-click always lifts or collapses immediately (0ms, zero timers)
      toggleSentence(id);
    },
    [
      activeId,
      dismissLookup,
      onSplitSentence,
      openWordLookup,
      referenceTranslations,
      reviewMode,
      sentenceById,
      toggleSentence,
      translations,
      triggerSnipBurst,
      visibleSplitPreview,
    ],
  );

  const moveSentence = useCallback(
    (currentId: string, delta: number) => {
      if (reviewMode) {
        const nextId = findAdjacentReviewableId(reviewableIds, currentId, delta);
        if (nextId) {
          activate(nextId, true);
        } else {
          activate(null);
        }
        return;
      }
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
    [flatSentences, sentenceById, activate, reviewMode, reviewableIds],
  );

  // Focus, smooth same-paragraph cross-breath & gentle auto-scroll when active sentence or render mode changes
  useLayoutEffect(() => {
    const prevActiveId = prevActiveIdRef.current;
    const prevActiveSentence =
      prevActiveId !== null ? (sentenceById.get(prevActiveId) ?? null) : null;
    const activeChanged = activeId !== prevActiveId;
    const modeChanged = isContinuous !== prevIsContinuousRef.current;
    prevActiveIdRef.current = activeId;
    prevIsContinuousRef.current = isContinuous;

    if (activeSentence === null) {
      drawerBreathAnimRef.current?.cancel();
      drawerBreathAnimRef.current = null;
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

    const prefersReducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;

    // Gentle opacity cross-breath when switching sentences inside the same Magazine drawer
    // (preserves the persistent <textarea> node so focus, IME state & ClearType stay intact)
    if (
      isContinuous &&
      activeChanged &&
      !modeChanged &&
      prevActiveSentence !== null &&
      prevActiveSentence.pIdx === activeSentence.pIdx &&
      !prefersReducedMotion &&
      typeof focusTarget.animate === 'function'
    ) {
      drawerBreathAnimRef.current?.cancel();
      drawerBreathAnimRef.current = focusTarget.animate(
        [{ opacity: 0.22 }, { opacity: 1 }],
        { duration: 210, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      );
    }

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
      if (rect.top < 116 || rect.bottom > window.innerHeight - 104) {
        scrollTarget.scrollIntoView({
          behavior: prefersReducedMotion ? 'auto' : 'smooth',
          block: 'center',
        });
      }
    });

    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [activeId, activeSentence, isContinuous, sentenceById]);

  // Outside click closes word popover first, then active spotlight
  useEffect(() => {
    const handleDocumentClick = (e: MouseEvent) => {
      if (isDialogOpen) return;
      if (window.getSelection()?.toString().trim()) return;
      const target = e.target;
      if (
        target instanceof Element &&
        (target.closest('.word-popover') ||
          target.closest('.sentence-block') ||
          target.closest('.reference-slip') ||
          target.closest('.inline-sentence') ||
          target.closest('.para-drawer-shell') ||
          target.closest('.sentence-edit-actions') ||
          target.closest('.sentence-review-actions') ||
          target.closest('.topbar') ||
          target.closest('[popover]') ||
          target.closest('dialog'))
      ) {
        return;
      }
      if (wordLookupOpenRef.current) {
        dismissLookup();
        return;
      }
      if (activeId !== null) {
        activate(null);
      }
    };

    document.addEventListener('click', handleDocumentClick);
    return () => document.removeEventListener('click', handleDocumentClick);
  }, [activeId, isDialogOpen, activate, dismissLookup]);

  // Global Esc dismisses an open word popover first, then collapses active sentence
  useEffect(() => {
    if ((!visibleLookup && activeId === null) || isDialogOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (wordLookupOpenRef.current) {
          dismissLookup();
          return;
        }
        if (splitModeRef.current) {
          setSplitArmedScope(null);
          return;
        }
        if (reviewMode && revealedOriginalId !== null) {
          setRevealedOriginalId(null);
          return;
        }
        if (!reviewMode && revealedRefId !== null) {
          setRevealedRefId(null);
          return;
        }
        if (activeId !== null) {
          activate(null);
        }
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [
    visibleLookup,
    activeId,
    isDialogOpen,
    activate,
    dismissLookup,
    reviewMode,
    revealedOriginalId,
    revealedRefId,
  ]);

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
        if (reviewMode) {
          const nextId = firstUnreviewedId(reviewableIds, backTranslations);
          if (nextId) activate(nextId, true);
          return;
        }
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
  }, [
    activeId,
    isDialogOpen,
    flatSentences,
    translations,
    activate,
    reviewMode,
    reviewableIds,
    backTranslations,
  ]);

  const handleStructureShortcut = useCallback(
    (e: KeyboardEvent) => {
      if (!activeId || isDialogOpen || structureBusy) return false;
      if (e.isComposing || e.keyCode === 229) return false;
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;

      const isRevealKey = e.code === 'KeyR' || e.key.toLowerCase() === 'r';
      if (reviewMode && isRevealKey) {
        e.preventDefault();
        setRevealedOriginalId((prev) => (prev === activeId ? null : activeId));
        return true;
      }
      if (reviewMode) return false;

      const isRefKey = e.code === 'KeyT' || e.key.toLowerCase() === 't';
      const isMergeKey = e.code === 'KeyM' || e.key.toLowerCase() === 'm';
      const isSplitKey = e.code === 'KeyS' || e.key.toLowerCase() === 's';
      const isUndoKey = e.code === 'KeyZ' || e.key.toLowerCase() === 'z';
      if (isRefKey && (referenceTranslations?.[activeId] ?? '').trim().length > 0) {
        e.preventDefault();
        setRevealedRefId((prev) => (prev === activeId ? null : activeId));
        return true;
      }
      if (isUndoKey && canUndoStructure) {
        e.preventDefault();
        setSplitPreview(null);
        setSplitArmedScope(null);
        onUndoSentenceEdit();
        return true;
      }
      if (isMergeKey) {
        e.preventDefault();
        if (canMergeSentence(paragraphs, activeId)) {
          setSplitPreview(null);
          setSplitArmedScope(null);
          onMergeSentence(activeId);
        }
        return true;
      }
      if (isSplitKey) {
        e.preventDefault();
        setSplitPreview(null);
        setSplitArmedScope((prev) => (prev === lookupScope ? null : lookupScope));
        return true;
      }
      return false;
    },
    [
      activeId,
      canUndoStructure,
      isDialogOpen,
      lookupScope,
      onMergeSentence,
      onUndoSentenceEdit,
      paragraphs,
      referenceTranslations,
      reviewMode,
      structureBusy,
    ],
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      handleStructureShortcut(e);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [handleStructureShortcut]);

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
      if (wordLookupOpenRef.current) {
        e.stopPropagation();
        dismissLookup();
        return;
      }
      if (splitModeRef.current) {
        e.stopPropagation();
        setSplitArmedScope(null);
        return;
      }
      if (reviewMode && revealedOriginalId !== null) {
        e.stopPropagation();
        setRevealedOriginalId(null);
        return;
      }
      if (!reviewMode && revealedRefId !== null) {
        e.stopPropagation();
        setRevealedRefId(null);
        return;
      }
      activate(null);
    }
  };

  return (
    <article
      ref={articleRef}
      className={`article-body${activeSentence !== null ? ' has-active' : ''}${
        splitMode && !reviewMode ? ' is-splitting' : ''
      }${reviewMode ? ' is-review' : ''}${
        !reviewMode && isAllTranslated ? ' is-all-translated' : ''
      }`}
    >
      {paragraphs.map((para, pIdx) => {
        if (isContinuous) {
          const isDrawerOpen =
            activeSentence !== null && activeSentence.pIdx === pIdx;
          const boundSentenceId = isDrawerOpen
            ? activeSentence.id
            : (lastDrawerSentenceByPIdx[pIdx] ?? null);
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
                        onMouseDown={handleSentenceMouseDown}
                        onPointerMove={(e) =>
                          handleSentencePointerMove(sentence.id, sentence.text, e)
                        }
                        onPointerLeave={handleSentencePointerLeave}
                        onClick={(e) => handleSentenceClick(sentence.id, e)}
                        onMouseUp={handleSentenceMouseUp}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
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
                  <div className="para-drawer-stack">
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
                            dismissLookup();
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
                    {isDrawerOpen &&
                    activeSentence &&
                    (referenceTranslations?.[activeSentence.id] ?? '').trim().length >
                      0 ? (
                      <div
                        className={`reference-slip-collapse is-drawer${
                          revealedRefId === activeSentence.id ? ' is-open' : ''
                        }`}
                        aria-hidden={revealedRefId !== activeSentence.id}
                      >
                        <div className="reference-slip-inner">
                          <div className="reference-slip">
                            <p className="reference-slip-text" lang="zh-CN">
                              {referenceTranslations?.[activeSentence.id]}
                            </p>
                          </div>
                        </div>
                      </div>
                    ) : null}
                    {isDrawerOpen && activeSentence ? (
                      <SentenceEditActions
                        canMerge={canMergeSentence(paragraphs, activeSentence.id)}
                        canUndo={canUndoStructure}
                        hasReference={
                          (referenceTranslations?.[activeSentence.id] ?? '').trim()
                            .length > 0
                        }
                        referenceRevealed={revealedRefId === activeSentence.id}
                        splitting={splitMode}
                        disabled={structureBusy}
                        onToggleReference={() =>
                          setRevealedRefId((prev) =>
                            prev === activeSentence.id ? null : activeSentence.id,
                          )
                        }
                        onMerge={() => {
                          setSplitPreview(null);
                          setSplitArmedScope(null);
                          onMergeSentence(activeSentence.id);
                        }}
                        onUndo={onUndoSentenceEdit}
                        onToggleSplit={() => {
                          setSplitPreview(null);
                          setSplitArmedScope((prev) =>
                            prev === lookupScope ? null : lookupScope,
                          );
                        }}
                      />
                    ) : null}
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
              const reviewPrompt = getReviewPrompt(
                translations,
                sentence.id,
                referenceTranslations,
              );
              const reviewable = reviewPrompt !== null;
              const promptText = reviewMode
                ? (reviewPrompt ?? sentence.text)
                : sentence.text;
              const rawVal = reviewMode
                ? (backTranslations[sentence.id] ?? '')
                : (translations[sentence.id] ?? '');
              const hasText = rawVal.trim().length > 0;
              const refText = (referenceTranslations?.[sentence.id] ?? '').trim();
              const hasRef = refText.length > 0;
              const showPassiveRef =
                !reviewMode &&
                !isActive &&
                !hasText &&
                hasRef &&
                visibility === 'bilingual';
              const slotVisible = reviewMode
                ? reviewable && (isActive || (hasText && visibility === 'bilingual'))
                : isActive || (hasText && visibility === 'bilingual');
              const originalRevealed =
                reviewMode && isActive && revealedOriginalId === sentence.id;
              const refRevealed =
                !reviewMode && isActive && hasRef && revealedRefId === sentence.id;

              const blockClasses = [
                'sentence-block',
                isActive ? 'is-active' : '',
                hasText ? 'is-translated' : '',
                reviewMode && !reviewable ? 'is-unreviewable' : '',
                reviewMode && reviewable && hasText ? 'is-reviewed' : '',
              ]
                .filter(Boolean)
                .join(' ');

              return (
                <div
                  className={`sentence-slot${isActive ? ' is-active' : ''}`}
                  key={sentence.id}
                >
                  <div className={blockClasses}>
                  <div
                    className="sentence-trigger"
                    tabIndex={reviewMode && !reviewable ? -1 : 0}
                    role="button"
                    aria-expanded={isActive}
                    aria-disabled={reviewMode && !reviewable ? true : undefined}
                    onMouseDown={handleSentenceMouseDown}
                    onPointerMove={(e) => {
                      if (!reviewMode) {
                        handleSentencePointerMove(sentence.id, sentence.text, e);
                      }
                    }}
                    onPointerLeave={handleSentencePointerLeave}
                    onClick={(e) => handleSentenceClick(sentence.id, e)}
                    onMouseUp={handleSentenceMouseUp}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        e.stopPropagation();
                        if (reviewMode && !reviewable) return;
                        toggleSentence(sentence.id);
                      }
                    }}
                  >
                    <span
                      className={`sentence-text${reviewMode && reviewable ? ' is-zh-prompt' : ''}`}
                      lang={reviewMode && reviewable ? 'zh-CN' : 'en'}
                    >
                      {promptText}
                    </span>
                  </div>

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
                          {reviewMode
                            ? `回译第 ${sentenceNum} 句`
                            : `翻译第 ${sentenceNum} 句`}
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
                          className={`editor-textarea${reviewMode ? ' is-en' : ''}`}
                          lang={reviewMode ? 'en' : 'zh-CN'}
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
                            dismissLookup();
                            syncTextareaHeightFallback(e.currentTarget);
                            if (reviewMode) {
                              onBackTranslationChange(sentence.id, e.target.value);
                            } else {
                              onTranslationChange(sentence.id, e.target.value);
                            }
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

                  {showPassiveRef ? (
                    <p
                      className="reference-preview-text"
                      lang="zh-CN"
                      onClick={(e) => {
                        e.stopPropagation();
                        activate(sentence.id, false);
                      }}
                    >
                      {refText}
                    </p>
                  ) : null}
                  </div>

                  {isActive && !reviewMode && hasRef ? (
                    <div
                      className={`reference-slip-collapse${refRevealed ? ' is-open' : ''}`}
                      aria-hidden={!refRevealed}
                    >
                      <div className="reference-slip-inner">
                        <div className="reference-slip">
                          <p className="reference-slip-text" lang="zh-CN">
                            {refText}
                          </p>
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {isActive && reviewMode && reviewable ? (
                    <div
                      className={`reference-slip-collapse${originalRevealed ? ' is-open' : ''}`}
                      aria-hidden={!originalRevealed}
                    >
                      <div className="reference-slip-inner">
                        <div
                          className="reference-slip"
                          onMouseDown={handleSentenceMouseDown}
                          onMouseUp={handleSentenceMouseUp}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (e.altKey) {
                              e.preventDefault();
                              const hit = readWordAtPoint(
                                e.currentTarget,
                                e.clientX,
                                e.clientY,
                              );
                              if (hit) {
                                openWordLookup(hit.query, hit.anchorRect);
                              }
                            }
                          }}
                        >
                          <p className="reference-slip-text is-en" lang="en">
                            {sentence.text}
                          </p>
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {isActive && reviewMode && reviewable ? (
                    <SentenceReviewActions
                      revealed={originalRevealed}
                      onToggleReveal={() =>
                        setRevealedOriginalId((prev) =>
                          prev === sentence.id ? null : sentence.id,
                        )
                      }
                    />
                  ) : null}

                  {isActive && !reviewMode ? (
                    <SentenceEditActions
                      canMerge={canMergeSentence(paragraphs, sentence.id)}
                      canUndo={canUndoStructure}
                      hasReference={hasRef}
                      referenceRevealed={refRevealed}
                      splitting={splitMode}
                      disabled={structureBusy}
                      onToggleReference={() =>
                        setRevealedRefId((prev) =>
                          prev === sentence.id ? null : sentence.id,
                        )
                      }
                      onMerge={() => {
                        setSplitPreview(null);
                        setSplitArmedScope(null);
                        onMergeSentence(sentence.id);
                      }}
                      onUndo={onUndoSentenceEdit}
                      onToggleSplit={() => {
                        setSplitPreview(null);
                        setSplitArmedScope((prev) =>
                          prev === lookupScope ? null : lookupScope,
                        );
                      }}
                    />
                  ) : null}
                </div>
              );
            })}
          </section>
        );
      })}
      {visibleSplitPreview ? (
        <div
          className="split-cut-guide"
          aria-hidden="true"
          style={{
            height: `${visibleSplitPreview.height}px`,
            transform: `translate3d(${visibleSplitPreview.x}px, ${visibleSplitPreview.top}px, 0)`,
          }}
        >
          <ScissorsGlyph />
          <div className="split-cut-guide-line" />
        </div>
      ) : null}
      {snipBurst ? (
        <div
          key={snipBurst.key}
          className="split-cut-guide is-snipping"
          aria-hidden="true"
          style={{
            height: `${snipBurst.height}px`,
            transform: `translate3d(${snipBurst.x}px, ${snipBurst.top}px, 0)`,
          }}
        >
          <ScissorsGlyph />
          <div className="split-cut-guide-line" />
        </div>
      ) : null}
      {visibleLookup ? (
        <WordPopover
          query={visibleLookup.query}
          anchorRect={visibleLookup.anchorRect}
          state={visibleLookup.state}
        />
      ) : null}
    </article>
  );
}
