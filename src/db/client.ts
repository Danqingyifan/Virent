import type { SQLiteDatabase } from 'expo-sqlite';
import { drizzle, type ExpoSQLiteDatabase } from 'drizzle-orm/expo-sqlite';
import * as schema from '@/db/schema';
import { runDatabaseMigrations } from '@/db/migrations';
import { createWebFallbackSqlite } from '@/db/webFallbackSqlite';
import { resetActiveDisplayCurrency } from '@/engine/finance/formatters';

const DB_NAME = 'cs_investment.db';

type GlobalWithTestSqlite = typeof globalThis & {
  __CS_TEST_SQLITE_OPEN__?: (name: string) => SQLiteDatabase;
};

let cachedSqlite: SQLiteDatabase | null = null;
let cachedDrizzle: ExpoSQLiteDatabase<typeof schema> | null = null;
let initialized = false;
let warmPromise: Promise<void> | null = null;

function isWebBrowserRuntime(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

/**
 * On Expo Web, expo-sqlite runs inside a WASM WebWorker and requires awaiting
 * `openDatabaseAsync` once before synchronous queries can execute.
 * On Android/iOS native and Node/Vitest, this resolves immediately.
 */
export async function warmWebSqliteIfNeeded(): Promise<void> {
  const testOpen = (globalThis as GlobalWithTestSqlite).__CS_TEST_SQLITE_OPEN__;
  if (testOpen || cachedSqlite) return;

  if (isWebBrowserRuntime()) {
    if (warmPromise) return warmPromise;
    warmPromise = (async () => {
      try {
        if (typeof SharedArrayBuffer === 'undefined') {
          cachedSqlite = await createWebFallbackSqlite(DB_NAME);
          return;
        }
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const SQLite = require('expo-sqlite') as typeof import('expo-sqlite');
        if (typeof SQLite.openDatabaseAsync === 'function') {
          cachedSqlite = await SQLite.openDatabaseAsync(DB_NAME);
        }
      } finally {
        warmPromise = null;
      }
    })();
    return warmPromise;
  }
}

export function getSqliteDb(): SQLiteDatabase {
  if (!cachedSqlite) {
    const testOpen = (globalThis as GlobalWithTestSqlite).__CS_TEST_SQLITE_OPEN__;
    if (testOpen) {
      cachedSqlite = testOpen(DB_NAME);
    } else {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const SQLite = require('expo-sqlite') as typeof import('expo-sqlite');
      cachedSqlite = SQLite.openDatabaseSync(DB_NAME);
    }
  }
  return cachedSqlite;
}

export function getDb(): ExpoSQLiteDatabase<typeof schema> {
  if (!cachedDrizzle) {
    cachedDrizzle = drizzle(getSqliteDb(), { schema });
  }
  return cachedDrizzle;
}

export function ensureDatabaseInitialized(): void {
  if (initialized) return;
  runDatabaseMigrations(getSqliteDb());
  initialized = true;
}

const resetListeners = new Set<() => void>();

export function registerDatabaseResetListener(listener: () => void): void {
  resetListeners.add(listener);
}

export function resetDatabaseInitFlagForTests(): void {
  initialized = false;
  cachedSqlite = null;
  cachedDrizzle = null;
  warmPromise = null;
  resetActiveDisplayCurrency();
  for (const listener of resetListeners) {
    listener();
  }
}
