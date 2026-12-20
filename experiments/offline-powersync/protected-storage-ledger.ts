import { storageKeys } from '../../src/services/offline/local-storage-keys';
import type { ProtectedStorageRecord } from './protected-storage-cutover';
import type { LocalStorageBackend } from '../../src/services/offline/local-storage';

type SecureLedgerStore = {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
};
const installationMarker = '1';
const validate = (scope: string) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(scope)) throw Error('Invalid account scope');
};
function parseRecord(raw: string): ProtectedStorageRecord {
  const data = JSON.parse(raw);
  if (data?.phase === 'revoked' && Object.keys(data).length === 1) return {phase:'revoked'};
  if (['preparing','active'].includes(data?.phase) && typeof data.key === 'string' && /^[0-9a-f]{64}$/.test(data.key) && Object.keys(data).length === 2) {
    return {phase:data.phase,key:data.key};
  }
  throw Error('Invalid protected storage record.');
}

/** Device-bound secure ledger + installation marker, both outside account DB.
 * A unilateral loss is an error, not permission to generate another key.
 * Never place the encryption key in the compatibility adapter.
 */
export function createProtectedStorageLedger(
  secure: SecureLedgerStore,
  install: Pick<LocalStorageBackend,'getItem' | 'setItem'>,
) {
  async function readRecord(scope: string): Promise<ProtectedStorageRecord | null> {
    validate(scope);
    const raw = await secure.read(storageKeys.protectedStorageRecord(scope));
    const marker = await install.getItem(storageKeys.protectedStorageInstallMarker(scope));
    if (raw === null && marker === null) return null;
    if (raw === null || marker !== installationMarker) throw Error('Protected storage installation or key lost.');
    return parseRecord(raw);
  }
  async function writeRecord(scope: string, record: ProtectedStorageRecord): Promise<void> {
    validate(scope);
    const next = parseRecord(JSON.stringify(record));
    const prior = await readRecord(scope);
    if (prior?.phase === 'revoked' && next.phase !== 'revoked') throw Error('Protected storage revoked.');
    if (next.phase !== 'revoked') {
      if (prior && prior.phase !== 'revoked' && prior.key !== next.key) throw Error('Protected storage key replacement denied.');
      if (next.phase === 'active' && !prior) throw Error('Protected storage not prepared.');
      if (prior?.phase === 'active' && next.phase !== 'active') throw Error('Protected storage downgrade denied.');
    }
    if (!prior) await install.setItem(storageKeys.protectedStorageInstallMarker(scope),installationMarker);
    // An interrupted first write leaves a marker without a key and fails closed.
    await secure.write(storageKeys.protectedStorageRecord(scope),JSON.stringify(next));
  }
  return {readRecord,writeRecord};
}
