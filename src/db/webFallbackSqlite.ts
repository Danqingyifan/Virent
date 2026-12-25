import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * Native (Android / iOS) stub.
 * Metro resolves `.web.ts` only on Web, ensuring 0 bytes of sql.js ever enter
 * the Android/iOS native app bundle.
 */
export async function createWebFallbackSqlite(
  _dbName: string,
): Promise<SQLiteDatabase | null> {
  return null;
}
