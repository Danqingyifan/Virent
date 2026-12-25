// Real SQLite C-engine (node:sqlite) adapter implementing expo-sqlite's sync API
// for Vitest full-stack integration tests.
interface NodeSqliteStatement {
  columns(): unknown[];
  all(...params: BindValue[]): unknown[];
  get(...params: BindValue[]): unknown;
  run(...params: BindValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  setReturnArrays(enabled: boolean): void;
}

interface NodeSqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): NodeSqliteStatement;
  close(): void;
}

interface NodeSqliteModule {
  DatabaseSync: new (location: string) => NodeSqliteDatabase;
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
const nodeSqlite = require('node:sqlite') as NodeSqliteModule;

type BindValue = string | number | bigint | Uint8Array | null;

function normalizeBindArgs(params: unknown[]): BindValue[] {
  const flat =
    params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
  return flat.map((v) => {
    if (v === undefined || v === null) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    return v as BindValue;
  });
}

let rawDb = new nodeSqlite.DatabaseSync(':memory:');

export const testSqliteAdapter = {
  execSync(source: string) {
    rawDb.exec(source);
  },
  runSync(source: string, ...params: unknown[]) {
    const stmt = rawDb.prepare(source);
    const res = stmt.run(...normalizeBindArgs(params));
    return {
      changes: Number(res.changes),
      lastInsertRowId: Number(res.lastInsertRowid),
    };
  },
  getFirstSync<T>(source: string, ...params: unknown[]): T | null {
    const stmt = rawDb.prepare(source);
    const row = stmt.get(...normalizeBindArgs(params));
    return (row as T | undefined) ?? null;
  },
  getAllSync<T>(source: string, ...params: unknown[]): T[] {
    const stmt = rawDb.prepare(source);
    return stmt.all(...normalizeBindArgs(params)) as T[];
  },
  withTransactionSync(task: () => void) {
    rawDb.exec('BEGIN');
    try {
      task();
      rawDb.exec('COMMIT');
    } catch (err) {
      try {
        rawDb.exec('ROLLBACK');
      } catch {
        // ignore secondary rollback errors
      }
      throw err;
    }
  },
  prepareSync(source: string) {
    return {
      executeSync(...params: unknown[]) {
        const stmt = rawDb.prepare(source);
        const args = normalizeBindArgs(params);
        if (stmt.columns().length > 0) {
          const rows = stmt.all(...args);
          return {
            changes: 0,
            lastInsertRowId: 0,
            getAllSync: () => rows,
            getFirstSync: () => rows[0] ?? null,
          };
        }
        const res = stmt.run(...args);
        return {
          changes: Number(res.changes),
          lastInsertRowId: Number(res.lastInsertRowid),
          getAllSync: () => [],
          getFirstSync: () => null,
        };
      },
      executeForRawResultSync(...params: unknown[]) {
        const stmt = rawDb.prepare(source);
        stmt.setReturnArrays(true);
        const rows = stmt.all(...normalizeBindArgs(params));
        return {
          getAllSync: () => rows,
          getFirstSync: () => rows[0] ?? null,
        };
      },
      finalizeSync() {
        // no-op for node:sqlite
      },
    };
  },
};

export function openDatabaseSync() {
  return testSqliteAdapter;
}

export function addDatabaseChangeListener() {
  return { remove: () => {} };
}

export function __resetTestMemoryDatabase(): void {
  rawDb.close();
  rawDb = new nodeSqlite.DatabaseSync(':memory:');
}

export function __execRawTestSql(sql: string): void {
  rawDb.exec(sql);
}
