import Constants from 'expo-constants';
import { Platform } from 'react-native';
import LocalStorage from '../../src/services/offline/local-storage';
import { offlineIdentityStorage } from '../../src/services/offline-identity-storage';
import { createProtectedStorageLedger } from './protected-storage-ledger';
import { createNativeProtectedStorageKey, openProtectedProbeDatabase } from './protected-storage-native';
import { runProtectedStorageDeviceProbe } from './protected-storage-device-probe.core';

const prefix = 'ucapsa.probe.v2.';
const completedKey = prefix + 'protected-storage-completed.v1';
let run: Promise<void> | undefined;

/** Existing UCAPSA Test hook. Never runs for production, web, or normal app
 * package, and never logs keys or user data. No screen or navigation changes. */
export function runPreviewProtectedStorageProbe(): Promise<void> {
  if (Platform.OS !== 'android' || process.env.EXPO_PUBLIC_UCAPSA_OFFLINE_TEST !== 'true'
    || Constants.expoConfig?.android?.package !== 'com.jjcc2000.ucapsaapp.test') return Promise.resolve();
  if (!run) run = runProtectedStorageDeviceProbe({
    ...createProtectedStorageLedger({
      read: key => offlineIdentityStorage.read(prefix + key),
      write: (key, value) => offlineIdentityStorage.write(prefix + key, value),
    }, {
      getItem: key => LocalStorage.getItem(prefix + key),
      setItem: (key, value) => LocalStorage.setItem(prefix + key, value),
    }),
    createRandomKey: createNativeProtectedStorageKey,
    open: openProtectedProbeDatabase,
    readCompleted: async () => (await LocalStorage.getItem(completedKey)) === '1',
    markCompleted: () => LocalStorage.setItem(completedKey, '1'),
  }).then(result => {
    console.info('[UCAPSA_SQLCIPHER_PROBE] ' + result);
  }).catch((error: unknown) => {
    // Whitelisted codes only: native errors can contain sensitive paths or keys.
    const message = error instanceof Error ? error.message : '';
    const known = ['PROBE_LEDGER_LOST','PROBE_RECEIPT_MISSING','PROBE_PENDING_RESURRECTED',
      'PROBE_LEGACY_REIMPORTED','PROBE_PENDING_INVALID','PROBE_LEDGER_INVALID',
      'PROBE_RANDOM_INVALID','PROBE_WRONG_KEY_ACCEPTED','PROBE_REOPEN_LOST_RECEIPT','PROBE_REOPEN_RESURRECTED','PROBE_STALE_LEASE_ACCEPTED','PROBE_FOREIGN_SCOPE_ACCEPTED','PROBE_LEGACY_WRITE'];
    const code = known.includes(message) ? message
      : message === 'Native secure random unavailable.' ? 'RANDOM_UNAVAILABLE'
      : message === 'Native SQLCipher required.' ? 'CIPHER_UNAVAILABLE'
      : 'NATIVE_OR_STORAGE_FAILURE';
    console.warn('[UCAPSA_SQLCIPHER_PROBE] FAIL ' + code);
  });
  return run;
}
