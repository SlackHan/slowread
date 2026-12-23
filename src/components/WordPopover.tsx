import { useLayoutEffect, useRef, useState } from 'react';
import type { DictEntry } from '../types/dict.ts';
import '../styles/word-popover.css';

export interface WordAnchorRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

export type WordLookupState =
  | { status: 'loading' }
  | { status: 'found'; entry: DictEntry }
  | { status: 'not-found' }
  | { status: 'unavailable' }
  | { status: 'error' };

interface WordPopoverProps {
  query: string;
  anchorRect: WordAnchorRect;
  state: WordLookupState;
}

const VIEWPORT_MARGIN = 12;
const ANCHOR_GAP = 10;
const TOPBAR_CLEARANCE = 64;

interface PositionState {
  left: number;
  top: number;
  placement: 'above' | 'below';
}

function computePosition(
  anchor: WordAnchorRect,
  width: number,
  height: number,
): PositionState {
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  const centerX = anchor.left + anchor.width / 2;
  const rawLeft = centerX - width / 2;
  const maxLeft = Math.max(VIEWPORT_MARGIN, vw - width - VIEWPORT_MARGIN);
  const left = Math.min(Math.max(rawLeft, VIEWPORT_MARGIN), maxLeft);

  const spaceAbove = anchor.top - TOPBAR_CLEARANCE;
  const spaceBelow = vh - anchor.bottom - VIEWPORT_MARGIN;

  let placement: 'above' | 'below' = 'above';
  if (spaceAbove < height + ANCHOR_GAP && spaceBelow >= spaceAbove) {
    placement = 'below';
  }

  const rawTop =
    placement === 'above'
      ? anchor.top - height - ANCHOR_GAP
      : anchor.bottom + ANCHOR_GAP;
  const maxTop = Math.max(VIEWPORT_MARGIN, vh - height - VIEWPORT_MARGIN);
  const top = Math.min(Math.max(rawTop, VIEWPORT_MARGIN), maxTop);

  return { left, top, placement };
}

export function WordPopover({ query, anchorRect, state }: WordPopoverProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<PositionState>(() =>
    computePosition(anchorRect, 220, 88),
  );

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const next = computePosition(anchorRect, rect.width, rect.height);
    setPosition((prev) =>
      prev.left === next.left &&
      prev.top === next.top &&
      prev.placement === next.placement
        ? prev
        : next,
    );
  }, [anchorRect, query, state]);

  const headword = state.status === 'found' ? state.entry.word : query;
  const phonetic = state.status === 'found' ? state.entry.phonetic : '';
  const lemma =
    state.status === 'found' &&
    state.entry.lemma &&
    state.entry.lemma.toLowerCase() !== state.entry.word.toLowerCase()
      ? state.entry.lemma
      : null;

  return (
    <div
      ref={cardRef}
      className="word-popover"
      data-placement={position.placement}
      role="region"
      aria-label="单词释义"
      aria-live="polite"
      style={{
        left: `${Math.round(position.left)}px`,
        top: `${Math.round(position.top)}px`,
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="word-popover-head">
        <span className="word-popover-word" lang="en">
          {headword}
        </span>
        {phonetic ? (
          <span className="word-popover-phonetic" lang="en">
            /{phonetic}/
          </span>
        ) : null}
      </div>

      {lemma ? (
        <div className="word-popover-lemma">
          <span aria-hidden="true">→ </span>
          <span className="word-popover-lemma-word" lang="en">
            {lemma}
          </span>
        </div>
      ) : null}

      {state.status === 'found' ? (
        <>
          <div className="word-popover-rule" aria-hidden="true" />
          <ul className="word-popover-defs">
            {state.entry.definitions.map((def, idx) => (
              <li
                key={`${def.pos}-${idx}`}
                className={`word-popover-def${def.pos ? '' : ' has-no-pos'}`}
              >
                {def.pos ? (
                  <span className="word-popover-pos" lang="en">
                    {def.pos}
                  </span>
                ) : null}
                <span className="word-popover-gloss" lang="zh-CN">
                  {def.text}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : state.status === 'loading' ? (
        <p className="word-popover-status">查询中…</p>
      ) : state.status === 'not-found' ? (
        <p className="word-popover-status">未收录</p>
      ) : state.status === 'unavailable' ? (
        <p className="word-popover-status">本地词库未安装</p>
      ) : (
        <p className="word-popover-status">查询失败</p>
      )}
    </div>
  );
}
