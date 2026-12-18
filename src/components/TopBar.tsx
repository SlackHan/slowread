import { useEffect } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { SegmentedControl } from './SegmentedControl.tsx';
import type { SegmentedOption } from './SegmentedControl.tsx';

export type LayoutMode = 'magazine' | 'editorial';
export type VisibilityMode = 'bilingual' | 'auto-hide';

interface TopBarProps {
  translatedCount: number;
  sentenceCount: number;
  layout: LayoutMode;
  visibility: VisibilityMode;
  onLayoutChange: (layout: LayoutMode) => void;
  onVisibilityChange: (visibility: VisibilityMode) => void;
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

export function TopBar({
  translatedCount,
  sentenceCount,
  layout,
  visibility,
  onLayoutChange,
  onVisibilityChange,
  onOpenLibrary,
}: TopBarProps) {
  const progressPct =
    sentenceCount > 0 ? Math.round((translatedCount / sentenceCount) * 100) : 0;
  const progressScale =
    sentenceCount > 0 ? Math.min(1, Math.max(0, translatedCount / sentenceCount)) : 0;
  const isComplete = sentenceCount > 0 && translatedCount >= sentenceCount;
  const isMac = getIsMac();
  const libraryShortcutHint = isMac ? '⌘K' : 'Ctrl+K';

  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key !== COLOR_SCHEME_STORAGE_KEY) return;
      const meta = getMetaColorScheme();
      if (!meta) return;
      meta.content =
        e.newValue === 'light' || e.newValue === 'dark'
          ? e.newValue
          : 'light dark';
    };

    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const handleToggleScheme = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const meta = getMetaColorScheme();
    if (!meta) return;

    const systemScheme = window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';

    let stored: string | null = null;
    try {
      stored = localStorage.getItem(COLOR_SCHEME_STORAGE_KEY);
    } catch {
      stored = null;
    }

    const rendered =
      stored === 'light' || stored === 'dark' ? stored : systemScheme;
    const target = rendered === 'dark' ? 'light' : 'dark';

    let applied = false;
    const applyScheme = () => {
      if (applied) return;
      applied = true;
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
    };

    const doc = document as DocumentWithViewTransition;
    const root = document.documentElement;
    if (
      typeof doc.startViewTransition !== 'function' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      root.dataset.vt !== undefined
    ) {
      applyScheme();
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const endRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );

    root.dataset.vt = 'theme';

    try {
      const transition = doc.startViewTransition(applyScheme);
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
      applyScheme();
    }
  };

  return (
    <>
      <div className="progress-rail" aria-hidden="true">
        <div
          className={`progress-fill${isComplete ? ' is-complete' : ''}`}
          style={{ transform: `scaleX(${progressScale})` }}
        />
      </div>

      <header className="topbar">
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
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                  <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
                </svg>
              </span>
              <span className="brand-name">Slow Reading</span>
            </button>
            <span
              className={`brand-progress${isComplete ? ' is-complete' : ''}`}
              role="status"
              aria-label={`翻译进度 ${progressPct}%`}
            >
              {translatedCount} / {sentenceCount}
            </span>
          </div>

          <div className="controls" role="toolbar" aria-label="视图与主题控制">
            <SegmentedControl
              ariaLabel="排版形态"
              options={LAYOUT_OPTIONS}
              value={layout}
              onChange={onLayoutChange}
            />

            <SegmentedControl
              ariaLabel="译文显示"
              options={VISIBILITY_OPTIONS}
              value={visibility}
              onChange={onVisibilityChange}
            />

            <button
              type="button"
              className="icon-pill"
              onClick={handleToggleScheme}
              title="切换明暗主题"
              aria-label="切换明暗主题"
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
      </header>
    </>
  );
}
