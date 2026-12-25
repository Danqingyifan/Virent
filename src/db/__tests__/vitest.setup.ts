import { testSqliteAdapter } from '@/db/__tests__/mockExpoSqlite';

(
  globalThis as unknown as {
    __CS_TEST_SQLITE_OPEN__?: () => typeof testSqliteAdapter;
  }
).__CS_TEST_SQLITE_OPEN__ = () => testSqliteAdapter;
