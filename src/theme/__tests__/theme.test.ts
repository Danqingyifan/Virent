import { describe, expect, it } from 'vitest';
import {
  DEFAULT_THEME_PREFERENCE,
  readThemePreference,
  resolveTheme,
} from '@/theme/themePreference';
import {
  buildHoldingPurposeMeta,
  buildStatusMeta,
  DARK_COLORS,
  getColorsForTheme,
  LIGHT_COLORS,
} from '@/theme/tokens';

describe('themePreference & palettes', () => {
  it('defaults to follow system (system)', () => {
    expect(DEFAULT_THEME_PREFERENCE).toBe('system');
    expect(readThemePreference(undefined)).toBe('system');
    expect(readThemePreference(null)).toBe('system');
    expect(readThemePreference('')).toBe('system');
    expect(readThemePreference('invalid')).toBe('system');
  });

  it('parses valid theme preferences verbatim', () => {
    expect(readThemePreference('system')).toBe('system');
    expect(readThemePreference('light')).toBe('light');
    expect(readThemePreference('dark')).toBe('dark');
  });

  it('resolves explicit light/dark and system schemes accurately', () => {
    expect(resolveTheme('light', 'dark')).toBe('light');
    expect(resolveTheme('dark', 'light')).toBe('dark');
    expect(resolveTheme('system', 'light')).toBe('light');
    expect(resolveTheme('system', 'dark')).toBe('dark');
    expect(resolveTheme('system', null)).toBe('dark');
    expect(resolveTheme('system', undefined)).toBe('dark');
  });

  it('keeps DARK_COLORS and LIGHT_COLORS keys strictly aligned with proper contrast tokens', () => {
    expect(Object.keys(DARK_COLORS).sort()).toEqual(
      Object.keys(LIGHT_COLORS).sort(),
    );
    expect(getColorsForTheme('dark')).toBe(DARK_COLORS);
    expect(getColorsForTheme('light')).toBe(LIGHT_COLORS);
    // Accent inversion: light CTA in dark mode, dark CTA in light mode
    expect(DARK_COLORS.accentText).toBe('#09090B');
    expect(LIGHT_COLORS.accentText).toBe('#FAFAFA');
    expect(DARK_COLORS.bg).not.toBe(LIGHT_COLORS.bg);
    expect(DARK_COLORS.surface).not.toBe(LIGHT_COLORS.surface);
  });

  it('builds theme-aware status and holding purpose metadata', () => {
    const darkStatus = buildStatusMeta(DARK_COLORS);
    const lightStatus = buildStatusMeta(LIGHT_COLORS);
    expect(darkStatus.RENTING.color).toBe(DARK_COLORS.green);
    expect(lightStatus.RENTING.color).toBe(LIGHT_COLORS.green);
    expect(darkStatus.RENTING.color).not.toBe(lightStatus.RENTING.color);

    const darkPurpose = buildHoldingPurposeMeta(DARK_COLORS);
    const lightPurpose = buildHoldingPurposeMeta(LIGHT_COLORS);
    expect(darkPurpose.RENTAL.color).toBe(DARK_COLORS.sky);
    expect(lightPurpose.RENTAL.color).toBe(LIGHT_COLORS.sky);
    expect(darkPurpose.APPRECIATION.color).toBe(DARK_COLORS.amber);
    expect(lightPurpose.APPRECIATION.color).toBe(LIGHT_COLORS.amber);
  });
});
