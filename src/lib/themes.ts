export type ThemeId = 'paper' | 'quiet' | 'graphite' | 'notes' | 'starlight';

export interface ThemePreviewColors {
  bg: string;
  card: string;
  ink: string;
  accent: string;
}

export interface ThemeDefinition {
  id: ThemeId;
  label: string;
  lightName: string;
  darkName: string;
  light: ThemePreviewColors;
  dark: ThemePreviewColors;
}

export const THEME_STORAGE_KEY = 'ep-theme';
export const DEFAULT_THEME_ID: ThemeId = 'paper';

export const THEMES: readonly ThemeDefinition[] = [
  {
    id: 'paper',
    label: '暖纸',
    lightName: 'Warm Paper 暖棉纸',
    darkName: 'Warm Twilight 暖暮炭灰',
    light: { bg: '#F7F5F0', card: '#FFFEFB', ink: '#1D1B18', accent: '#3D5C4B' },
    dark: { bg: '#1D1B18', card: '#262420', ink: '#C9C2B5', accent: '#84A994' },
  },
  {
    id: 'quiet',
    label: '静谧',
    lightName: 'Apple Quiet 静谧浅灰',
    darkName: 'Apple Quiet 静谧深灰',
    light: { bg: '#EBEBEF', card: '#F7F7FA', ink: '#232326', accent: '#3D6286' },
    dark: { bg: '#2B2B2D', card: '#363639', ink: '#D2D2D6', accent: '#88AED0' },
  },
  {
    id: 'graphite',
    label: '石墨',
    lightName: 'Apple Original 原版白',
    darkName: 'macOS Graphite 石墨深灰',
    light: { bg: '#FBFBFD', card: '#FFFFFF', ink: '#1D1D1F', accent: '#0066CC' },
    dark: { bg: '#1C1C1E', card: '#28282B', ink: '#D8D8DE', accent: '#64A2F0' },
  },
  {
    id: 'notes',
    label: '备忘录',
    lightName: 'Apple Notes 备忘录暖金',
    darkName: 'Apple Notes 备忘录暗金',
    light: { bg: '#F7F6F2', card: '#FFFFFF', ink: '#1D1D1F', accent: '#9A670A' },
    dark: { bg: '#1E1E1E', card: '#2A2A2C', ink: '#D4D4D6', accent: '#DFAD3C' },
  },
  {
    id: 'starlight',
    label: '星夜',
    lightName: 'Apple Starlight 星光香槟',
    darkName: 'Apple Midnight 午夜深蓝',
    light: { bg: '#EFECE6', card: '#FAF8F4', ink: '#242220', accent: '#4A5D6F' },
    dark: { bg: '#1B1F27', card: '#252A35', ink: '#CFD5DF', accent: '#7FA7D6' },
  },
] as const;

const THEME_ID_SET = new Set<string>(THEMES.map((t) => t.id));

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && THEME_ID_SET.has(value);
}

export function getThemeDefinition(id: ThemeId): ThemeDefinition {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

export function readStoredTheme(): ThemeId {
  try {
    const val = localStorage.getItem(THEME_STORAGE_KEY);
    if (isThemeId(val)) return val;
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_THEME_ID;
}

export function applyThemeToDocument(id: ThemeId): void {
  const root = document.documentElement;
  if (id === DEFAULT_THEME_ID) {
    delete root.dataset.theme;
  } else {
    root.dataset.theme = id;
  }
}

export function writeStoredTheme(id: ThemeId): void {
  try {
    if (id === DEFAULT_THEME_ID) {
      localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      localStorage.setItem(THEME_STORAGE_KEY, id);
    }
  } catch {
    // Ignore storage errors
  }
}
