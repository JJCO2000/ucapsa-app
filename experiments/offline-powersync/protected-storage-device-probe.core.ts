import { storageKeys } from '../../src/services/offline/local-storage-keys';
import { createProtectedStorageCutover } from './protected-storage-cutover';

type CutoverDependencies = Parameters<typeof createProtectedStorageCutover>[0];
type ProbeDependencies = Pick<CutoverDependencies, 'readRecord' | 'writeRecord' | 'createRandomKey' | 'open'> & {
  readCompleted: () => Promise<boolean>;
  markCompleted: () => Promise<void>;
};
const scope = '00000000-0000-0000-0000-000000000001';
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
  const controller = createProtectedStorageCutover({
    ...deps,
    legacy: {
      getAllKeys: async () => { legacyReads++; return [...synthetic.keys()]; },
      multiGet: async keys => keys.map(key => [key, synthetic.get(key) ?? null] as const),
    },
    exclusiveLegacy: async (_scope, callback) => callback(), // no other synthetic writers
    open: (filename, key) => deps.open(filename.replace('ucapsa-private-', 'ucapsa-probe-'), key),
  });
  const access = { scope, assertCurrent: () => {} };
  const previouslyCompleted = await deps.readCompleted();
  const prior = await deps.readRecord(scope);
  check(!previouslyCompleted || prior?.phase === 'active', 'PROBE_LEDGER_LOST');
  let opened = false;
  try {
    const store = await controller.openAccount(access, !previouslyCompleted);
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
    await controller.lock(scope);
    opened = false;

    const ledger = await deps.readRecord(scope);
    if (!ledger || ledger.phase !== 'active') throw Error('PROBE_LEDGER_INVALID');
    const wrongKey = await deps.createRandomKey();
    check(wrongKey !== ledger.key && /^[0-9a-f]{64}$/.test(wrongKey), 'PROBE_RANDOM_INVALID');
    let wrongKeyRejected = false;
    let unexpectedConnection: Awaited<ReturnType<ProbeDependencies['open']>> | undefined;
    try {
      unexpectedConnection = await deps.open(`ucapsa-probe-${scope}.sqlite`, wrongKey);
    } catch {
      wrongKeyRejected = true;
    } finally {
      if (unexpectedConnection) await unexpectedConnection.close();
    }
    check(wrongKeyRejected, 'PROBE_WRONG_KEY_ACCEPTED');
    const reopened = await controller.openAccount(access, false);
    opened = true;
    check(await reopened.getItem(fakeReceipt) === 'synthetic-receipt-v1', 'PROBE_REOPEN_LOST_RECEIPT');
    check(await reopened.getItem(fakePending) === null, 'PROBE_REOPEN_RESURRECTED');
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
