import type { SQLiteDatabase } from 'expo-sqlite';

type SqlPrimitive = string | number | Uint8Array | null;

interface SqlJsStatement {
  bind(values?: SqlPrimitive[]): boolean;
  step(): boolean;
  get(): SqlPrimitive[];
  getAsObject(): Record<string, SqlPrimitive>;
  free(): boolean;
}

interface SqlJsDatabase {
  exec(sql: string): unknown[];
  prepare(sql: string): SqlJsStatement;
  getRowsModified(): number;
  export(): Uint8Array;
}

interface SqlJsModule {
  Database: new (data?: Uint8Array) => SqlJsDatabase;
}

type InitSqlJsFn = (config?: {
  locateFile?: (file: string) => string;
}) => Promise<SqlJsModule>;

function normalizeArgs(params: unknown[]): SqlPrimitive[] {
  const flat =
    params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
  return flat.map((v) => {
    if (v === undefined || v === null) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    return v as SqlPrimitive;
  });
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function resolveWasmUrl(rawAsset: unknown): string {
  if (typeof rawAsset === 'string') return rawAsset;
  if (rawAsset && typeof rawAsset === 'object') {
    const rec = rawAsset as { uri?: unknown; default?: unknown };
    if (typeof rec.uri === 'string') return rec.uri;
    if (typeof rec.default === 'string') return rec.default;
  }
  return '/sql-wasm.wasm';
}

/**
 * Web-only synchronous SQLite WASM fallback (sql.js) used automatically when
 * SharedArrayBuffer is unavailable (e.g. embedded webviews or non-HTTPS LAN preview).
 */
export async function createWebFallbackSqlite(
  dbName: string,
): Promise<SQLiteDatabase | null> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const sqlJsImport = require('sql.js') as InitSqlJsFn | { default: InitSqlJsFn };
  const initSqlJs: InitSqlJsFn =
    typeof sqlJsImport === 'function' ? sqlJsImport : sqlJsImport.default;

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const wasmAsset: unknown = require('sql.js/dist/sql-wasm.wasm');
  const wasmUrl = resolveWasmUrl(wasmAsset);

  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const storageKey = `cs_sqlite_${dbName}`;

  let initialBytes: Uint8Array | undefined;
  try {
    const saved = window.localStorage.getItem(storageKey);
    if (saved) initialBytes = base64ToUint8(saved);
  } catch {
    // ignore storage access restrictions
  }

  const sqlDb = new SQL.Database(initialBytes);
  let txDepth = 0;

  const isReadOnlySql = (sql: string): boolean => {
    const trimmed = sql.trim();
    if (/^(SELECT|EXPLAIN|VALUES)\b/i.test(trimmed)) return true;
    if (/^PRAGMA\b/i.test(trimmed) && !trimmed.includes('=')) return true;
    return false;
  };

  const persist = () => {
    try {
      const exported = sqlDb.export();
      window.localStorage.setItem(storageKey, uint8ToBase64(exported));
    } catch (err) {
      console.warn('[webFallbackSqlite] Failed to persist database to localStorage:', err);
    }
  };

  const persistIfMutated = (source: string) => {
    if (txDepth === 0 && !isReadOnlySql(source)) {
      persist();
    }
  };

  const adapter = {
    execSync(source: string) {
      sqlDb.exec(source);
      persistIfMutated(source);
    },
    runSync(source: string, ...params: unknown[]) {
      const stmt = sqlDb.prepare(source);
      try {
        const args = normalizeArgs(params);
        if (args.length > 0) stmt.bind(args);
        while (stmt.step()) {
          // drain
        }
      } finally {
        stmt.free();
      }
      persistIfMutated(source);
      return { changes: sqlDb.getRowsModified(), lastInsertRowId: 0 };
    },
    getFirstSync<T>(source: string, ...params: unknown[]): T | null {
      const stmt = sqlDb.prepare(source);
      try {
        const args = normalizeArgs(params);
        if (args.length > 0) stmt.bind(args);
        return stmt.step() ? (stmt.getAsObject() as unknown as T) : null;
      } finally {
        stmt.free();
      }
    },
    getAllSync<T>(source: string, ...params: unknown[]): T[] {
      const stmt = sqlDb.prepare(source);
      const rows: T[] = [];
      try {
        const args = normalizeArgs(params);
        if (args.length > 0) stmt.bind(args);
        while (stmt.step()) {
          rows.push(stmt.getAsObject() as unknown as T);
        }
        return rows;
      } finally {
        stmt.free();
      }
    },
    withTransactionSync(task: () => void) {
      if (txDepth > 0) {
        task();
        return;
      }
      sqlDb.exec('BEGIN');
      txDepth += 1;
      try {
        task();
        txDepth -= 1;
        sqlDb.exec('COMMIT');
        persist();
      } catch (err) {
        txDepth = 0;
        try {
          sqlDb.exec('ROLLBACK');
        } catch {
          // ignore secondary rollback failure
        }
        throw err;
      }
    },
    prepareSync(source: string) {
      return {
        executeSync(...params: unknown[]) {
          const stmt = sqlDb.prepare(source);
          const rows: Record<string, SqlPrimitive>[] = [];
          try {
            const args = normalizeArgs(params);
            if (args.length > 0) stmt.bind(args);
            while (stmt.step()) {
              rows.push(stmt.getAsObject());
            }
          } finally {
            stmt.free();
          }
          persistIfMutated(source);
          return {
            changes: sqlDb.getRowsModified(),
            lastInsertRowId: 0,
            getAllSync: () => rows,
            getFirstSync: () => rows[0] ?? null,
          };
        },
        executeForRawResultSync(...params: unknown[]) {
          const stmt = sqlDb.prepare(source);
          const rows: SqlPrimitive[][] = [];
          try {
            const args = normalizeArgs(params);
            if (args.length > 0) stmt.bind(args);
            while (stmt.step()) {
              rows.push(stmt.get());
            }
          } finally {
            stmt.free();
          }
          persistIfMutated(source);
          return {
            getAllSync: () => rows,
            getFirstSync: () => rows[0] ?? null,
          };
        },
        finalizeSync() {
          // already freed per execution
        },
      };
    },
  };

  return adapter as unknown as SQLiteDatabase;
}
