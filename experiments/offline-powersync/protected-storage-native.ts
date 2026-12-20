import { PowerSyncDatabase } from '@powersync/react-native';
import { Platform } from 'react-native';
import { uuid } from 'expo-modules-core';
import { keyFromAndroidSecureUuids } from './protected-storage-key';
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
  // Reject a non-SQLCipher binary before it can create a plaintext file.
  const { isSQLCipher } = await import('@op-engineering/op-sqlite');
  if (!isSQLCipher()) throw Error('Native SQLCipher required.');
  const db = new PowerSyncDatabase({
    schema: localStorageSchema,
    database: { dbFilename: filename, sqliteOptions: { encryptionKey: key } },
  });
  try {
    await db.init();
    const rows = await db.getAll<{cipher_version?: string}>('PRAGMA cipher_version');
    const cipherVersion = rows[0]?.cipher_version ?? '';
    if (!/^\d+\.\d+/.test(cipherVersion)) throw Error('Native SQLCipher required.');
    // Reading sqlite_master forces actual decryption; cipher_version alone
    // only establishes that the library implements SQLCipher.
    await db.getAll('SELECT name FROM sqlite_master LIMIT 1');
    return { db, cipherVersion, close: () => db.close() };
  } catch (error) {
    // Initialization may itself fail; closing must not mask its original error.
    try { await db.close(); } catch { /* already failed/closed; no handle is published */ }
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
  // Expo Modules Core 57.0.22 invokes java.util.UUID.randomUUID() on Android.
  // This native bridge is already in APK #7; Hermes need not expose Web Crypto.
  if (Platform.OS === 'android') return keyFromAndroidSecureUuids(() => uuid.v4());
  const cryptoProvider = globalThis.crypto;
  if (typeof cryptoProvider?.getRandomValues !== 'function') throw Error('Native secure random unavailable.');
  try {
    const bytes = cryptoProvider.getRandomValues(new Uint8Array(32));
    if (bytes.length !== 32 || bytes.every(byte => byte === 0)) throw Error('Invalid secure random output.');
    return Array.from(bytes,value=>value.toString(16).padStart(2,'0')).join('');
  } catch {
    throw Error('Native secure random unavailable.');
  }
}

/** Native candidate; never instantiated by runtime before the device gate passes. */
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

