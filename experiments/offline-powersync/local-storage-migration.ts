import type { CommonPowerSyncDatabase, Transaction } from '@powersync/common';
import type { LocalStorageBackend } from '../../src/services/offline/local-storage';
import { accountStorageKeyMatcher, legacyAccountStorageKeyMatcher } from '../../src/services/offline/local-storage-keys';

type Database = Pick<CommonPowerSyncDatabase, 'getAll' | 'getOptional' | 'writeTransaction'>;
type Row = { storage_key: string; storage_value: string };
type Marker = { version: number };
const VERSION = 1;
const markerQuery = 'SELECT version FROM local_storage_migrations WHERE id = ?';
const entryQuery = 'SELECT storage_key, storage_value FROM local_storage_entries WHERE scope = ? AND storage_key = ?';
const allQuery = 'SELECT storage_key, storage_value FROM local_storage_entries WHERE scope = ? ORDER BY storage_key';
const insertQuery = 'INSERT OR REPLACE INTO local_storage_entries (id, scope, storage_key, storage_value) VALUES (?, ?, ?, ?)';
const deleteQuery = 'DELETE FROM local_storage_entries WHERE scope = ? AND storage_key = ?';
const rowId = (scope: string, key: string) => JSON.stringify([scope, key]);

/**
 * Candidate migration adapter. Caller must open an authorized, separately
 * encrypted database for this account. The shared registry restricts keys.
 * Installation-wide secrets and auth tokens must NOT enter this bridge.
 * No active runtime integration until native encryption/device validation passes.
 */
export function createSqliteLocalStorage(
  db: Database,
  scope: string,
  assertCurrent: () => void,
) {
  const permitsKey = accountStorageKeyMatcher(scope);
  const checkKey = (key: string) => {
    assertCurrent();
    if (!key || !permitsKey(key)) throw new Error('Key outside storage scope.');
  };
  const checkMarker = (marker: Marker | null) => {
    if (!marker || marker.version !== VERSION) throw new Error('Storage migration not verified.');
  };
  const verifyReady = async () => {
    assertCurrent();
    checkMarker(await db.getOptional<Marker>(markerQuery, [scope]));
    assertCurrent();
  };
  const write = async <T>(operation: (tx: Transaction) => Promise<T>): Promise<T> => {
    assertCurrent();
    return db.writeTransaction(async tx => {
      checkMarker(await tx.getOptional<Marker>(markerQuery, [scope]));
      assertCurrent();
      const value = await operation(tx);
      assertCurrent();
      return value;
    });
  };
  const storage: LocalStorageBackend = {
    async getItem(key) {
      checkKey(key);
      await verifyReady();
      const row = await db.getOptional<Row>(entryQuery, [scope, key]);
      assertCurrent();
      return row?.storage_value ?? null;
    },
    async setItem(key, value) {
      checkKey(key);
      await write(async tx => { await tx.execute(insertQuery, [rowId(scope, key), scope, key, value]); });
    },
    async removeItem(key) {
      checkKey(key);
      await write(async tx => { await tx.execute(deleteQuery, [scope, key]); });
    },
    async getAllKeys() {
      await verifyReady();
      const rows = await db.getAll<Row>(allQuery, [scope]);
      assertCurrent();
      if (!rows.every(row => permitsKey(row.storage_key))) throw new Error('Foreign storage key.');
      return rows.map(row => row.storage_key);
    },
    async multiGet(keys) {
      keys.forEach(checkKey);
      await verifyReady();
      const rows = await db.getAll<Row>(allQuery, [scope]);
      assertCurrent();
      if (!rows.every(row => permitsKey(row.storage_key))) throw new Error('Foreign storage key.');
      const entries = new Map(rows.map(row => [row.storage_key, row.storage_value]));
      return keys.map(key => [key, entries.get(key) ?? null] as const);
    },
    async multiRemove(keys) {
      keys.forEach(checkKey);
      await write(async tx => {
        for (const key of keys) await tx.execute(deleteQuery, [scope, key]);
      });
    },
  };

  return {
    storage,
    verifyReady,
    // Call while all legacy writers for this scope are stopped. The old store
    // remains intact; the marker and exact snapshot commit in one transaction.
    async importLegacy(legacy: Pick<LocalStorageBackend, 'getAllKeys' | 'multiGet'>) {
      assertCurrent();
      const existing = await db.getOptional<Marker>(markerQuery, [scope]);
      assertCurrent();
      if (existing) { checkMarker(existing); return 'already-imported' as const; }
      const keys = (await legacy.getAllKeys()).filter(legacyAccountStorageKeyMatcher(scope));
      assertCurrent();
      if (new Set(keys).size !== keys.length) throw new Error('Duplicate legacy key.');
      const entries = keys.length ? await legacy.multiGet(keys) : [];
      assertCurrent();
      const expected = new Set(keys);
      if (entries.length !== keys.length || entries.some(([key, value]) => !expected.delete(key) || typeof value !== 'string') || expected.size) {
        throw new Error('Incomplete legacy snapshot.');
      }
      return db.writeTransaction(async tx => {
        assertCurrent();
        const marker = await tx.getOptional<Marker>(markerQuery, [scope]);
        if (marker) { checkMarker(marker); assertCurrent(); return 'already-imported' as const; }
        if ((await tx.getAll<Row>(allQuery, [scope])).length) throw new Error('Unmarked target is not empty.');
        for (const [key, value] of entries) {
          checkKey(key);
          await tx.execute(insertQuery, [rowId(scope, key), scope, key, value]);
        }
        const saved = await tx.getAll<Row>(allQuery, [scope]);
        const snapshot = new Map(entries);
        if (saved.length !== entries.length || saved.some(row => snapshot.get(row.storage_key) !== row.storage_value)) {
          throw new Error('Migration parity check failed.');
        }
        assertCurrent();
        await tx.execute('INSERT INTO local_storage_migrations (id, version) VALUES (?, ?)', [scope, VERSION]);
        assertCurrent();
        return 'imported' as const;
      });
    },
  };
}
