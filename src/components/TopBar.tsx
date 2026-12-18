import { useEffect, useId } from 'react';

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

const COLOR_SCHEME_STORAGE_KEY = 'ep-color-scheme';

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
  const idPrefix = useId();
  const progressPct =
    sentenceCount > 0 ? Math.round((translatedCount / sentenceCount) * 100) : 0;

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

  const handleToggleScheme = () => {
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

  return (
    <>
      <div className="progress-rail" aria-hidden="true">
        <div
          className="progress-fill"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <button
              type="button"
              className="brand-trigger"
              onClick={onOpenLibrary}
              aria-label="打开文章库与导入"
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
            <span className="brand-progress" aria-label="翻译进度">
              {translatedCount} / {sentenceCount}
            </span>
          </div>

          <div className="controls" role="toolbar" aria-label="视图与主题控制">
            <div className="segmented" role="radiogroup" aria-label="排版形态">
              <input
                type="radio"
                name={`${idPrefix}-layout`}
                id={`${idPrefix}-layout-magazine`}
                value="magazine"
                checked={layout === 'magazine'}
                onChange={() => onLayoutChange('magazine')}
              />
              <label htmlFor={`${idPrefix}-layout-magazine`}>自然段</label>

              <input
                type="radio"
                name={`${idPrefix}-layout`}
                id={`${idPrefix}-layout-editorial`}
                value="editorial"
                checked={layout === 'editorial'}
                onChange={() => onLayoutChange('editorial')}
              />
              <label htmlFor={`${idPrefix}-layout-editorial`}>分句流</label>
            </div>

            <div className="segmented" role="radiogroup" aria-label="译文显示">
              <input
                type="radio"
                name={`${idPrefix}-visibility`}
                id={`${idPrefix}-vis-bilingual`}
                value="bilingual"
                checked={visibility === 'bilingual'}
                onChange={() => onVisibilityChange('bilingual')}
              />
              <label htmlFor={`${idPrefix}-vis-bilingual`}>常驻</label>

              <input
                type="radio"
                name={`${idPrefix}-visibility`}
                id={`${idPrefix}-vis-hide`}
                value="auto-hide"
                checked={visibility === 'auto-hide'}
                onChange={() => onVisibilityChange('auto-hide')}
              />
              <label htmlFor={`${idPrefix}-vis-hide`}>自动隐藏</label>
            </div>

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
