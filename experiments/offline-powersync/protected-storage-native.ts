import { PowerSyncDatabase } from '@powersync/react-native';
import type { LocalStorageBackend } from '../../src/services/offline/local-storage';
import { createProtectedStorageRouter } from './protected-storage-router';
import { offlineIdentityStorage } from '../../src/services/offline-identity-storage';
import { createProtectedStorageCutover } from './protected-storage-cutover';
import { createProtectedStorageLedger } from './protected-storage-ledger';
import { localStorageSchema } from './local-storage-schema';

/**
 * Native candidate, using the same installed PowerSync/OP-SQLite engine.
 * Caller must supply a random key from a verified platform CSPRNG, kept in
 * device-bound SecureStore. No hardcoded key and no plaintext fallback.
 * A successful init alone is insufficient: inspect the actual cipher.
 * Device test (wrong key, restart, loss and backups) remains mandatory.
 */
async function openEncryptedDatabase(filename: string, key: string, namespace: 'private' | 'probe') {
  const pattern = new RegExp('^ucapsa-' + namespace + '-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.sqlite$');
  if (!pattern.test(filename) || !/^[0-9a-f]{64}$/.test(key)) {
    throw Error('Invalid protected database configuration.');
  }
  const db = new PowerSyncDatabase({
    schema: localStorageSchema,
    database: { dbFilename: filename, sqliteOptions: { encryptionKey: key } },
  });
  try {
    await db.init();
    const rows = await db.getAll<{cipher_version?: string}>('PRAGMA cipher_version');
    const cipherVersion = rows[0]?.cipher_version ?? '';
    if (!/^\d+\.\d+/.test(cipherVersion)) throw Error('Native SQLCipher required.');
    return { db, cipherVersion, close: () => db.close() };
  } catch (error) {
    await db.close();
    throw error;
  }
}

export function openProtectedAccountDatabase(filename: string, key: string) {
  return openEncryptedDatabase(filename, key, 'private');
}

// Synthetic probe files use a distinct physical namespace; no customer DB.
export function openProtectedProbeDatabase(filename: string, key: string) {
  return openEncryptedDatabase(filename, key, 'probe');
}

// Provisioning is intentionally outside the current runtime. The caller must
// verify platform randomness and reserve exclusive access before cutover.
export async function createNativeProtectedStorageKey(): Promise<string> {
  const cryptoProvider = globalThis.crypto;
  if (typeof cryptoProvider?.getRandomValues !== 'function') throw Error('Native secure random unavailable.');
  const bytes = cryptoProvider.getRandomValues(new Uint8Array(32));
  return Array.from(bytes,value=>value.toString(16).padStart(2,'0')).join('');
}

/** Only native candidate; not imported by runtime until the device gate passes. */
function createNativeProtectedStorageCutover(legacy: LocalStorageBackend, exclusiveLegacy: <T>(scope: string, callback: () => Promise<T>) => Promise<T>) {
  return createProtectedStorageCutover({
    ...createProtectedStorageLedger(offlineIdentityStorage, legacy),
    createRandomKey: createNativeProtectedStorageKey,
    open: openProtectedAccountDatabase,
    exclusiveLegacy,
    legacy,
  });
}

// At a future certified cold-start cutover, construct this once with the raw
// compatibility backend, never the public router itself (no recursion).
export function createNativeProtectedStorageRouter(legacy: LocalStorageBackend) {
  return createProtectedStorageRouter(legacy, exclusive => createNativeProtectedStorageCutover(legacy, exclusive));
}
