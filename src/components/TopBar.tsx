import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { flushSync } from 'react-dom';
import {
  applyThemeToDocument,
  DEFAULT_THEME_ID,
  getThemeDefinition,
  isThemeId,
  readStoredTheme,
  THEME_STORAGE_KEY,
  THEMES,
  writeStoredTheme,
} from '../lib/themes.ts';
import type { ThemeId } from '../lib/themes.ts';
import { SegmentedControl } from './SegmentedControl.tsx';
import type { SegmentedOption } from './SegmentedControl.tsx';
import '../styles/topbar.css';

export type LayoutMode = 'magazine' | 'editorial';
export type VisibilityMode = 'bilingual' | 'auto-hide';

interface TopBarProps {
  translatedCount: number;
  sentenceCount: number;
  reviewMode: boolean;
  canReview: boolean;
  reviewedCount: number;
  reviewableCount: number;
  layout: LayoutMode;
  visibility: VisibilityMode;
  onLayoutChange: (layout: LayoutMode) => void;
  onVisibilityChange: (visibility: VisibilityMode) => void;
  onToggleReview: () => void;
  onOpenLibrary: () => void;
}

interface ViewTransitionLike {
  ready: Promise<void>;
  finished: Promise<void>;
}

type DocumentWithViewTransition = Document & {
  startViewTransition?: (updateCallback: () => void) => ViewTransitionLike;
};

const COLOR_SCHEME_STORAGE_KEY = 'ep-color-scheme';

const LAYOUT_OPTIONS: readonly SegmentedOption<LayoutMode>[] = [
  { value: 'magazine', label: '自然段' },
  { value: 'editorial', label: '分句流' },
];

const VISIBILITY_OPTIONS: readonly SegmentedOption<VisibilityMode>[] = [
  { value: 'bilingual', label: '常驻' },
  { value: 'auto-hide', label: '自动隐藏' },
];

type NavigatorWithUAData = Navigator & {
  userAgentData?: { platform?: string };
};

export function getIsMac(): boolean {
  if (typeof navigator === 'undefined') return false;
  const uaDataPlatform = (navigator as NavigatorWithUAData).userAgentData?.platform;
  if (uaDataPlatform) {
    return /mac|iphone|ipad|ipod/i.test(uaDataPlatform);
  }
  return /Mac|iPhone|iPad|iPod|Macintosh/i.test(navigator.userAgent);
}

function getMetaColorScheme(): HTMLMetaElement | null {
  return document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
}

function runThemeWipe(
  originEl: HTMLElement,
  applyChange: () => void,
): void {
  const doc = document as DocumentWithViewTransition;
  const root = document.documentElement;
  if (
    typeof doc.startViewTransition !== 'function' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    root.dataset.vt !== undefined
  ) {
    applyChange();
    return;
  }

  let applied = false;
  const runApply = () => {
    if (applied) return;
    applied = true;
    applyChange();
  };

  const rect = originEl.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const endRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  );

  root.dataset.vt = 'theme';

  try {
    const transition = doc.startViewTransition(runApply);
    void transition.ready
      .then(() => {
        try {
          root.animate(
            {
              clipPath: [
                `circle(0px at ${x}px ${y}px)`,
                `circle(${endRadius}px at ${x}px ${y}px)`,
              ],
            },
            {
              duration: 480,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              pseudoElement: '::view-transition-new(root)',
            },
          );
        } catch {
          // Ignore pseudo-element animation errors on partial implementations
        }
      })
      .catch(() => {});

    void transition.finished
      .catch(() => {})
      .finally(() => {
        if (root.dataset.vt === 'theme') {
          delete root.dataset.vt;
        }
      });
  } catch {
    if (root.dataset.vt === 'theme') {
      delete root.dataset.vt;
    }
    runApply();
  }
}

function MiniProgressRing({
  completed,
  total,
}: {
  completed: number;
  total: number;
}) {
  const ratio = total > 0 ? Math.min(1, Math.max(0, completed / total)) : 0;
  const isDone = total > 0 && ratio >= 1;
  const radius = 5.5;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - ratio);

  return (
    <svg
      className={`brand-ring${isDone ? ' is-done' : ''}`}
      width="14"
      height="14"
      viewBox="0 0 16 16"
      aria-hidden="true"
    >
      <circle
        className="brand-ring-track"
        cx="8"
        cy="8"
        r={radius}
        fill="none"
        strokeWidth="1.7"
      />
      {isDone ? (
        <path
          className="brand-ring-check"
          d="M5.2 8.2L7.1 10.1L10.9 6.1"
          fill="none"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : ratio > 0 ? (
        <circle
          className="brand-ring-arc"
          cx="8"
          cy="8"
          r={radius}
          fill="none"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      ) : null}
    </svg>
  );
}

export function TopBar({
  translatedCount,
  sentenceCount,
  reviewMode,
  canReview,
  reviewedCount,
  reviewableCount,
  layout,
  visibility,
  onLayoutChange,
  onVisibilityChange,
  onToggleReview,
  onOpenLibrary,
}: TopBarProps) {
  const [theme, setTheme] = useState<ThemeId>(readStoredTheme);
  const [previewThemeId, setPreviewThemeId] = useState<ThemeId | null>(null);
  const [isScrolled, setIsScrolled] = useState(false);
  const [isTicking, setIsTicking] = useState(false);
  const prevProgressRef = useRef<{ translated: number; total: number } | null>(null);
  const viewPopoverId = useId();
  const themePopoverId = useId();

  const progressCompleted = reviewMode ? reviewedCount : translatedCount;
  const progressTotal = reviewMode ? reviewableCount : sentenceCount;
  const progressPct =
    progressTotal > 0 ? Math.round((progressCompleted / progressTotal) * 100) : 0;
  const progressScale =
    progressTotal > 0 ? Math.min(1, Math.max(0, progressCompleted / progressTotal)) : 0;
  const isComplete = progressTotal > 0 && progressCompleted >= progressTotal;
  const isMac = getIsMac();
  const libraryShortcutHint = isMac ? '⌘K' : 'Ctrl+K';
  const activePreviewTheme = getThemeDefinition(previewThemeId ?? theme);

  useLayoutEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  useEffect(() => {
    const syncScroll = () => {
      const next = window.scrollY > 12;
      setIsScrolled((prev) => (prev === next ? prev : next));
    };
    syncScroll();
    window.addEventListener('scroll', syncScroll, { passive: true });
    return () => window.removeEventListener('scroll', syncScroll);
  }, []);

  useEffect(() => {
    const prev = prevProgressRef.current;
    prevProgressRef.current = { translated: progressCompleted, total: progressTotal };
    if (
      !prev ||
      prev.total !== progressTotal ||
      prev.translated === progressCompleted ||
      progressCompleted <= 0
    ) {
      return;
    }
    setIsTicking(true);
    const timer = window.setTimeout(() => setIsTicking(false), 340);
    return () => window.clearTimeout(timer);
  }, [progressCompleted, progressTotal]);

  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === COLOR_SCHEME_STORAGE_KEY) {
        const meta = getMetaColorScheme();
        if (!meta) return;
        meta.content =
          e.newValue === 'light' || e.newValue === 'dark'
            ? e.newValue
            : 'light dark';
      } else if (e.key === THEME_STORAGE_KEY) {
        setTheme(isThemeId(e.newValue) ? e.newValue : DEFAULT_THEME_ID);
      }
    };

    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const handleSelectTheme = (
    nextTheme: ThemeId,
    event: ReactMouseEvent<HTMLButtonElement>,
  ) => {
    if (nextTheme === theme) return;
    runThemeWipe(event.currentTarget, () => {
      applyThemeToDocument(nextTheme);
      writeStoredTheme(nextTheme);
      flushSync(() => {
        setTheme(nextTheme);
      });
    });
  };

  const handleToggleScheme = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const meta = getMetaColorScheme();
    if (!meta) return;

    const systemScheme = window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';

    let stored: string | null;
    try {
      stored = localStorage.getItem(COLOR_SCHEME_STORAGE_KEY);
    } catch {
      stored = null;
    }

    const rendered =
      stored === 'light' || stored === 'dark' ? stored : systemScheme;
    const target = rendered === 'dark' ? 'light' : 'dark';

    runThemeWipe(event.currentTarget, () => {
      if (target === systemScheme) {
        try {
          localStorage.removeItem(COLOR_SCHEME_STORAGE_KEY);
        } catch {
          // Ignore storage errors
        }
        meta.content = 'light dark';
      } else {
        try {
          localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, target);
        } catch {
          // Ignore storage errors
        }
        meta.content = target;
      }
    });
  };

  return (
    <>
      <div className="progress-rail" aria-hidden="true">
        <div
          className={`progress-fill${isComplete ? ' is-complete' : ''}`}
          style={{ transform: `scaleX(${progressScale})` }}
        />
      </div>

      <header className={`topbar${isScrolled ? ' is-scrolled' : ''}`}>
        <div className="topbar-inner">
          <div className="brand">
            <button
              type="button"
              className="brand-trigger"
              onClick={onOpenLibrary}
              title={`文章库与导入 (${libraryShortcutHint})`}
              aria-label="打开文章库与导入"
              aria-keyshortcuts="Control+K Meta+K"
            >
              <span className="brand-icon" aria-hidden="true">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M5 18.5A2 2 0 0 0 7 20.5H19V16.5" />
                  <path
                    className="brand-folio-leaf"
                    d="M5 18.5V5.5A2 2 0 0 1 7 3.5H19V16.5H7A2 2 0 0 0 5 18.5Z"
                  />
                  <path className="brand-folio-leaf" d="M9.5 8.5H15" strokeOpacity="0.55" />
                </svg>
              </span>
              <span className="brand-name">Slow Reading</span>
              <kbd className="brand-kbd" aria-hidden="true">
                {libraryShortcutHint}
              </kbd>
            </button>
            <span
              className={`brand-progress${isComplete ? ' is-complete' : ''}${isTicking ? ' is-ticking' : ''}`}
              role="status"
              aria-label={
                reviewMode
                  ? `回译进度 ${progressPct}%`
                  : `翻译进度 ${progressPct}%`
              }
            >
              <MiniProgressRing completed={progressCompleted} total={progressTotal} />
              <span className="brand-count">
                {progressCompleted} / {progressTotal}
              </span>
            </span>
          </div>

          <div className="controls" role="toolbar" aria-label="视图与主题控制">
            {canReview || reviewMode ? (
              <button
                type="button"
                className={`review-toggle${reviewMode ? ' is-active' : ''}`}
                aria-pressed={reviewMode}
                disabled={!canReview && !reviewMode}
                title={reviewMode ? '退出回译' : '进入回译'}
                aria-label={reviewMode ? '退出回译复习' : '进入回译复习'}
                onClick={onToggleReview}
              >
                回译
              </button>
            ) : null}

            <div className="icon-pills-group">
              <button
                type="button"
                className="icon-pill"
                popoverTarget={viewPopoverId}
                title="排版与译文显示"
                aria-label="排版与译文显示"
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
                  <line x1="4" y1="8" x2="20" y2="8" />
                  <line x1="4" y1="16" x2="20" y2="16" />
                  <circle cx="9" cy="8" r="2.2" fill="var(--pill-trough)" />
                  <circle cx="15" cy="16" r="2.2" fill="var(--pill-trough)" />
                </svg>
              </button>

              <div
                id={viewPopoverId}
                popover="auto"
                className="theme-popover view-popover"
                role="group"
                aria-label="排版与译文显示"
              >
                <div className="view-popover-row">
                  <span className="view-popover-label">排版</span>
                  <SegmentedControl
                    ariaLabel="排版形态"
                    options={LAYOUT_OPTIONS}
                    value={layout}
                    onChange={onLayoutChange}
                  />
                </div>
                <div className="view-popover-row">
                  <span className="view-popover-label">译文</span>
                  <SegmentedControl
                    ariaLabel="译文显示"
                    options={VISIBILITY_OPTIONS}
                    value={visibility}
                    onChange={onVisibilityChange}
                  />
                </div>
              </div>

              <button
                type="button"
                className="icon-pill"
                popoverTarget={themePopoverId}
                title="切换阅读配色"
                aria-label="切换阅读配色"
              >
                <span className="theme-trigger-dot" aria-hidden="true" />
              </button>

              <div
                id={themePopoverId}
                popover="auto"
                className="theme-popover"
                role="group"
                aria-label="阅读配色主题"
                onToggle={(e) => {
                  if (e.newState === 'closed') {
                    setPreviewThemeId(null);
                  }
                }}
              >
                <div className="theme-popover-head">
                  <span className="theme-popover-meta">
                    <span
                      className="theme-popover-accent-dot"
                      data-swatch={activePreviewTheme.id}
                      aria-hidden="true"
                    />
                    <span className="theme-popover-name theme-name-light">
                      {activePreviewTheme.lightName}
                    </span>
                    <span className="theme-popover-name theme-name-dark">
                      {activePreviewTheme.darkName}
                    </span>
                  </span>
                </div>
                <div
                  className="theme-grid"
                  onMouseLeave={() => setPreviewThemeId(null)}
                  onBlur={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setPreviewThemeId(null);
                    }
                  }}
                >
                  {THEMES.map((item) => {
                    const isSelected = item.id === theme;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className="theme-swatch"
                        data-swatch={item.id}
                        aria-pressed={isSelected}
                        title={`${item.lightName} / ${item.darkName}`}
                        onMouseEnter={() => setPreviewThemeId(item.id)}
                        onFocus={() => setPreviewThemeId(item.id)}
                        onClick={(e) => handleSelectTheme(item.id, e)}
                      >
                        <span className="theme-swatch-chip" aria-hidden="true">
                          <span className="theme-swatch-sheet">
                            <span className="theme-swatch-aa">Aa</span>
                            <span className="theme-swatch-bar" />
                          </span>
                        </span>
                        <span className="theme-swatch-label">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                className="icon-pill"
                onClick={handleToggleScheme}
                title="切换明暗模式"
                aria-label="切换明暗模式"
              >
                <span className="icon-moon" aria-hidden="true">
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                  </svg>
                </span>
                <span className="icon-sun" aria-hidden="true">
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
                  </svg>
                </span>
              </button>
            </div>
          </div>
        </div>
      </header>
    </>
  );
}
