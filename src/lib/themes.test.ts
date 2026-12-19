import { describe, expect, it } from 'vitest';
import {
  DEFAULT_THEME_ID,
  getThemeDefinition,
  isThemeId,
  THEMES,
} from './themes.ts';

describe('themes registry', () => {
  it('exposes the default Warm Paper pair plus the 4 Apple paired themes', () => {
    expect(THEMES.map((t) => t.id)).toEqual([
      'paper',
      'quiet',
      'graphite',
      'notes',
      'starlight',
    ]);
    expect(DEFAULT_THEME_ID).toBe('paper');
  });

  it('validates theme IDs strictly', () => {
    for (const theme of THEMES) {
      expect(isThemeId(theme.id)).toBe(true);
    }
    expect(isThemeId('unknown')).toBe(false);
    expect(isThemeId('')).toBe(false);
    expect(isThemeId(null)).toBe(false);
    expect(isThemeId(undefined)).toBe(false);
  });

  it('defines valid hex preview colors for both light and dark modes on every theme', () => {
    const hexPattern = /^#[0-9A-Fa-f]{6}$/;
    for (const theme of THEMES) {
      for (const scheme of [theme.light, theme.dark]) {
        expect(scheme.bg).toMatch(hexPattern);
        expect(scheme.card).toMatch(hexPattern);
        expect(scheme.ink).toMatch(hexPattern);
        expect(scheme.accent).toMatch(hexPattern);
      }
      expect(getThemeDefinition(theme.id)).toBe(theme);
    }
  });
});
