import { storageKeys } from '../../src/services/offline/local-storage-keys';
import { createProtectedStorageCutover } from './protected-storage-cutover';
import { createProtectedStorageRouter } from './protected-storage-router';
import type { LocalStorageBackend } from '../../src/services/offline/local-storage';

type CutoverDependencies = Parameters<typeof createProtectedStorageCutover>[0];
type ProbeDependencies = Pick<CutoverDependencies, 'readRecord' | 'writeRecord' | 'createRandomKey' | 'open'> & {
  readCompleted: () => Promise<boolean>;
  markCompleted: () => Promise<void>;
};
const scope = '00000000-0000-0000-0000-000000000003'; // v2 probe; never overwrite v1 evidence
const fakePending = storageKeys.attendanceOutbox(scope);
const fakeReceipt = storageKeys.practiceOutbox(scope);
const synthetic = new Map([[fakePending, 'synthetic-pending-v1'], [fakeReceipt, 'synthetic-receipt-v1']]);
const check = (condition: unknown, code: string) => { if (!condition) throw Error(code); };

/** No real user, token, private DB, network or backend is accessed.
 * The injected native opener must use the probe-only file namespace.
 * An active ledger is never reset to make a failed test pass.
 */
export async function runProtectedStorageDeviceProbe(deps: ProbeDependencies) {
  let legacyReads = 0;
  // Exercise the identical router and cutover that will serve repositories,
  // not a separate direct-SQLite path. The legacy backend is synthetic only.
  const raw: LocalStorageBackend = {
    getItem: async key => synthetic.get(key) ?? null,
    setItem: async () => { throw Error('PROBE_LEGACY_WRITE'); },
    removeItem: async () => { throw Error('PROBE_LEGACY_WRITE'); },
    getAllKeys: async () => { legacyReads++; return [...synthetic.keys()]; },
    multiGet: async keys => keys.map(key => [key, synthetic.get(key) ?? null] as const),
    multiRemove: async () => { throw Error('PROBE_LEGACY_WRITE'); },
  };
  const controller = createProtectedStorageRouter(raw, exclusiveLegacy => createProtectedStorageCutover({
    ...deps,
    legacy: raw,
    exclusiveLegacy,
    open: (filename, key) => deps.open(filename.replace('ucapsa-private-', 'ucapsa-probe-'), key),
  }));
  const access = { scope, assertCurrent: () => {} };
  const previouslyCompleted = await deps.readCompleted();
  const prior = await deps.readRecord(scope);
  check(!previouslyCompleted || prior?.phase === 'active', 'PROBE_LEDGER_LOST');
  let opened = false;
  try {
    await controller.open(access, !previouslyCompleted);
    const store = controller.storage;
    opened = true;
    check(await store.getItem(fakeReceipt) === 'synthetic-receipt-v1', 'PROBE_RECEIPT_MISSING');
    if (previouslyCompleted) {
      check(await store.getItem(fakePending) === null, 'PROBE_PENDING_RESURRECTED');
      check(legacyReads === 0, 'PROBE_LEGACY_REIMPORTED');
    } else {
      // On an interrupted first pass, the pending item may already be absent.
      const pending = await store.getItem(fakePending);
      check(pending === null || pending === synthetic.get(fakePending), 'PROBE_PENDING_INVALID');
      await store.removeItem(fakePending);
    }
    const lease = controller.acquireProtectedAccount(scope);
    await controller.lock(scope);
    opened = false;
    let locked = false;
    try { await lease.getItem(fakeReceipt); } catch { locked = true; }
    check(locked, 'PROBE_STALE_LEASE_ACCEPTED');

    const ledger = await deps.readRecord(scope);
    if (!ledger || ledger.phase !== 'active') throw Error('PROBE_LEDGER_INVALID');
    const wrongKey = await deps.createRandomKey();
    check(wrongKey !== ledger.key && /^[0-9a-f]{64}$/.test(wrongKey), 'PROBE_RANDOM_INVALID');
    let wrongKeyRejected = false;
    let unexpectedConnection: Awaited<ReturnType<ProbeDependencies['open']>> | undefined;
    try {
      unexpectedConnection = await deps.open(`ucapsa-probe-${scope}.sqlite`, wrongKey);
    } catch (error) {
      // A missing file, unavailable driver or incidental I/O error must not
      // be mistaken for proof that SQLCipher rejected the wrong key.
      const message = error instanceof Error ? error.message : '';
      wrongKeyRejected = /file is not a database|SQLITE_NOTADB/i.test(message);
      if (!wrongKeyRejected) throw Error('PROBE_WRONG_KEY_UNCONFIRMED');
    } finally {
      if (unexpectedConnection) await unexpectedConnection.close();
    }
    check(wrongKeyRejected, 'PROBE_WRONG_KEY_ACCEPTED');
    await controller.open(access, false);
    const reopened = controller.storage;
    opened = true;
    check(await reopened.getItem(fakeReceipt) === 'synthetic-receipt-v1', 'PROBE_REOPEN_LOST_RECEIPT');
    check(await reopened.getItem(fakePending) === null, 'PROBE_REOPEN_RESURRECTED');
    let foreignDenied = false;
    try { await reopened.getItem(storageKeys.profile('00000000-0000-0000-0000-000000000002')); } catch { foreignDenied = true; }
    check(foreignDenied, 'PROBE_FOREIGN_SCOPE_ACCEPTED');
    await controller.lock(scope);
    opened = false;
    await deps.markCompleted();
    // The caller runs at most once per process, so PROCESS_REOPEN after a
    // completed run proves persistence beyond this module's process lifetime.
    return previouslyCompleted ? 'PASS_PROCESS_REOPEN' as const : 'PASS_FIRST_RUN' as const;
  } finally {
    if (opened) await controller.lock(scope);
  }
}

