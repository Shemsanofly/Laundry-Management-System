import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { OutboxItem } from './types';

/**
 * The device's own storage for field work: the outbox of writes waiting to reach the server and
 * the last copy of the screens a driver needs on the road. It holds no tokens or passwords.
 */
interface OfflineDb extends DBSchema {
  outbox: { key: string; value: OutboxItem; indexes: { 'by-seq': number } };
  cache: {
    key: string;
    value: { key: string; userId: string; data: unknown; savedAt: number };
    indexes: { 'by-user': string };
  };
}

export type OfflineDatabase = IDBPDatabase<OfflineDb>;

const DB_NAME = 'linenflow-offline';
let dbPromise: Promise<OfflineDatabase> | null = null;

export function offlineDb(): Promise<OfflineDatabase> {
  if (!dbPromise) {
    dbPromise = openDB<OfflineDb>(DB_NAME, 1, {
      upgrade(db) {
        const outbox = db.createObjectStore('outbox', { keyPath: 'id' });
        outbox.createIndex('by-seq', 'seq');
        const cache = db.createObjectStore('cache', { keyPath: 'key' });
        cache.createIndex('by-user', 'userId');
      },
      // Another tab upgraded the schema: let it proceed and reopen on next use.
      blocking() {
        void dbPromise?.then((db) => db.close());
        dbPromise = null;
      },
    });
  }
  return dbPromise;
}

/** Test helper: forget the open connection (fake-indexeddb is reset between tests). */
export async function resetOfflineDbForTests() {
  if (dbPromise) (await dbPromise).close();
  dbPromise = null;
}
