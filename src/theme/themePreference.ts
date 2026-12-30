import { getSqliteDb } from '@/db/client';
import { saveAppSetting } from '@/db/repositories/portfolioRepo';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const DEFAULT_THEME_PREFERENCE: ThemePreference = 'system';
export const THEME_SETTING_KEY = 'theme_preference';

export const THEME_OPTIONS: readonly ThemePreference[] = [
  'system',
  'light',
  'dark',
];

const WEB_THEME_KEY = 'cs_investment.theme_preference';

type GlobalWithTestSqlite = typeof globalThis & {
  __CS_TEST_SQLITE_OPEN__?: unknown;
};

export function readThemePreference(raw?: string | null): ThemePreference {
  if (raw === 'light' || raw === 'dark' || raw === 'system') {
    return raw;
  }
  return DEFAULT_THEME_PREFERENCE;
}

export function resolveTheme(
  preference: ThemePreference,
  systemScheme?: string | null,
): ResolvedTheme {
  if (preference === 'light') return 'light';
  if (preference === 'dark') return 'dark';
  return systemScheme === 'light' ? 'light' : 'dark';
}

/**
 * Synchronously reads the persisted theme preference before the first render
 * so cold launch never flashes the wrong theme.
 */
export function readInitialThemePreference(): ThemePreference {
  if (typeof document !== 'undefined') {
    try {
      const stored = window.localStorage.getItem(WEB_THEME_KEY);
      if (stored !== null) return readThemePreference(stored);
    } catch {
      // Ignore storage errors and fall back to default.
    }
    return DEFAULT_THEME_PREFERENCE;
  }

  if ((globalThis as GlobalWithTestSqlite).__CS_TEST_SQLITE_OPEN__) {
    return DEFAULT_THEME_PREFERENCE;
  }

  try {
    const row = getSqliteDb().getFirstSync<{ value: string }>(
      `SELECT value FROM app_settings WHERE key = '${THEME_SETTING_KEY}';`,
    );
    return readThemePreference(row?.value);
  } catch {
    return DEFAULT_THEME_PREFERENCE;
  }
}

export function loadThemePreference(
  ledgerPreference: ThemePreference,
): ThemePreference {
  if (typeof document !== 'undefined') {
    try {
      const stored = window.localStorage.getItem(WEB_THEME_KEY);
      if (stored !== null) return readThemePreference(stored);
    } catch {
      // Use the ledger preference when browser storage is unavailable.
    }
  }
  return ledgerPreference;
}

export function saveThemePreference(preference: ThemePreference): void {
  const safe = readThemePreference(preference);
  if (typeof document !== 'undefined') {
    try {
      window.localStorage.setItem(WEB_THEME_KEY, safe);
    } catch {
      // Ignore storage errors and still persist to SQLite below.
    }
    try {
      saveAppSetting(THEME_SETTING_KEY, safe);
    } catch {
      // Ignore if web SQLite is not warmed yet; localStorage already has the choice.
    }
    return;
  }
  saveAppSetting(THEME_SETTING_KEY, safe);
}
