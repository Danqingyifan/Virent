import { getSqliteDb } from '@/db/client';
import { saveAppSetting } from '@/db/repositories/portfolioRepo';
import {
  DEFAULT_LANGUAGE,
  LANGUAGE_SETTING_KEY,
  readAppLanguage,
  type AppLanguage,
} from '@/i18n/language';

const WEB_LANGUAGE_KEY = 'cs_investment.app_language';

type GlobalWithTestSqlite = typeof globalThis & {
  __CS_TEST_SQLITE_OPEN__?: unknown;
};

/**
 * Synchronously reads the persisted language before the first render so cold
 * launch never flashes the default language when the user chose English.
 */
export function readInitialAppLanguage(): AppLanguage {
  if (typeof document !== 'undefined') {
    try {
      const language = window.localStorage.getItem(WEB_LANGUAGE_KEY);
      if (language !== null) return readAppLanguage(language);
    } catch {
      // Ignore storage errors and fall back to default.
    }
    return DEFAULT_LANGUAGE;
  }

  if ((globalThis as GlobalWithTestSqlite).__CS_TEST_SQLITE_OPEN__) {
    return DEFAULT_LANGUAGE;
  }

  try {
    const row = getSqliteDb().getFirstSync<{ value: string }>(
      `SELECT value FROM app_settings WHERE key = '${LANGUAGE_SETTING_KEY}';`,
    );
    return readAppLanguage(row?.value);
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

export function loadLanguagePreference(ledgerLanguage: AppLanguage): AppLanguage {
  if (typeof document !== 'undefined') {
    try {
      const language = window.localStorage.getItem(WEB_LANGUAGE_KEY);
      if (language !== null) return readAppLanguage(language);
    } catch {
      // Use the ledger preference when browser storage is unavailable.
    }
  }
  return ledgerLanguage;
}

export function saveLanguagePreference(language: AppLanguage): void {
  if (typeof document !== 'undefined') {
    try {
      window.localStorage.setItem(WEB_LANGUAGE_KEY, language);
    } catch {
      // Ignore storage errors and still persist to SQLite below.
    }
    try {
      saveAppSetting(LANGUAGE_SETTING_KEY, language);
    } catch {
      // Ignore if web SQLite is not warmed yet; localStorage already has the choice.
    }
    return;
  }
  saveAppSetting(LANGUAGE_SETTING_KEY, language);
}
