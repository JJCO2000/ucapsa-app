import { createSqliteLocalStorage } from './local-storage-migration';
import type { LocalStorageBackend } from '../../src/services/offline/local-storage';

type Database = Parameters<typeof createSqliteLocalStorage>[0];
export type ProtectedStorageRecord = { phase: 'preparing' | 'active'; key: string } | { phase: 'revoked' };
type Connection = { db: Database; close: () => Promise<void>; cipherVersion: string };
type Dependencies = {
  // Separate durable protected ledger; never stored in the account database.
  readRecord: (scope: string) => Promise<ProtectedStorageRecord | null>;
  writeRecord: (scope: string, record: ProtectedStorageRecord) => Promise<void>;
  createRandomKey: () => Promise<string>;
  open: (filename: string, key: string) => Promise<Connection>;
  // Must stop and drain ALL legacy writers before entering callback.
  exclusiveLegacy: <T>(scope: string, callback: () => Promise<T>) => Promise<T>;
  legacy: Pick<LocalStorageBackend, 'getAllKeys' | 'multiGet'>;
};
type Access = { scope: string; assertCurrent: () => void };
const validScope = (scope: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(scope);
const validKey = (key: string) => /^[0-9a-f]{64}$/.test(key);

/** Candidate only. No UI or runtime store switches until native device gate.
 * A verified local account is required for reads. Explicit online provisioning
 * is required for first migration, never inferred from the presence of legacy keys.
 */
export function createProtectedStorageCutover(deps: Dependencies) {
  const generations = new Map<string, number>();
  const operations = new Map<string, Promise<unknown>>();
  const handles = new Map<string, Connection>();
  const blocked = new Set<string>();
  const serialize = <T>(scope: string, fn: () => Promise<T>): Promise<T> => {
    const next = (operations.get(scope) ?? Promise.resolve()).then(fn, fn);
    operations.set(scope, next.catch(() => {}));
    return next;
  };
  const validate = (scope: string) => { if (!validScope(scope)) throw Error('Invalid account scope'); };
  const invalidate = (scope: string) => generations.set(scope, (generations.get(scope) ?? 0) + 1);
  const close = async (scope: string) => {
    const handle = handles.get(scope);
    handles.delete(scope);
    if (handle) await handle.close();
  };
  function openAccount(access: Access, permitProvision: boolean) {
    const {scope} = access;
    validate(scope);
    if (blocked.has(scope)) throw Error('Protected storage revoked.');
    invalidate(scope);
    const generation = generations.get(scope) ?? 0;
    const assertCurrent = () => {
      access.assertCurrent();
      if ((generations.get(scope) ?? 0) !== generation) throw Error('Account access revoked.');
    };
    return serialize(scope, async () => {
      assertCurrent();
      let record = await deps.readRecord(scope);
      assertCurrent();
      if (record?.phase === 'revoked') throw Error('Protected storage revoked.');
      if (!record) {
        if (!permitProvision) throw Error('Protected storage not provisioned.');
        const key = await deps.createRandomKey();
        assertCurrent();
        if (!validKey(key)) throw Error('Invalid protected storage key.');
        record = {phase:'preparing',key};
        // Persist key before opening DB; never replace a key on an open error.
        await deps.writeRecord(scope,record);
        assertCurrent();
      }
      if (!validKey(record.key) || !['preparing','active'].includes(record.phase)) throw Error('Invalid protected storage record.');
      if (record.phase === 'preparing' && !permitProvision) throw Error('Protected migration incomplete.');
      await close(scope);
      assertCurrent();
      const connection = await deps.open(`ucapsa-private-${scope}.sqlite`, record.key);
      try {
        assertCurrent();
        if (!/^\d+\.\d+/.test(connection.cipherVersion)) throw Error('Native SQLCipher required.');
        const candidate = createSqliteLocalStorage(connection.db,scope,assertCurrent);
        if (record.phase === 'preparing') {
          // No application writes to the target until BOTH markers exist.
          await deps.exclusiveLegacy(scope,async()=>{
            assertCurrent();
            await candidate.importLegacy(deps.legacy, true);
            assertCurrent();
            await candidate.verifyReady();
            await deps.writeRecord(scope,{phase:'active',key:record.key});
            assertCurrent();
          });
        } else {
          // An active ledger plus a missing DB marker means corruption/loss.
          // NEVER reimport old operations or read from legacy in this state.
          await candidate.verifyReady();
        }
        assertCurrent();
        handles.set(scope,connection);
        return candidate.storage;
      } catch(error) {
        await connection.close();
        throw error;
      }
    });
  }
  return {
    openAccount,
    // Account switch locks before asynchronous close. No disk deletion.
    lock(scope: string) { validate(scope); invalidate(scope); return serialize(scope,()=>close(scope)); },
    // Revocation is durable before close, does not erase or reimport legacy.
    revoke(scope: string) {
      validate(scope); blocked.add(scope); invalidate(scope);
      return serialize(scope,async()=>{
        try { await deps.writeRecord(scope,{phase:'revoked'}); }
        finally { await close(scope); }
      });
    },
  };
}
