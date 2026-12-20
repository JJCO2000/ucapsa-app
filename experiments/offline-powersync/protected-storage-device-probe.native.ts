import Constants from 'expo-constants';
import { Platform } from 'react-native';
import LocalStorage from '../../src/services/offline/local-storage';
import { offlineIdentityStorage } from '../../src/services/offline-identity-storage';
import { createProtectedStorageLedger } from './protected-storage-ledger';
import { createNativeProtectedStorageKey, openProtectedProbeDatabase } from './protected-storage-native';
import { runProtectedStorageDeviceProbe } from './protected-storage-device-probe.core';
import { publishProbeStatus, safeProbeFailure } from './protected-storage-probe-status';

const prefix = 'ucapsa.probe.v2.';
const completedKey = prefix + 'protected-storage-completed.v1';
let run: Promise<void> | undefined;

/** Single gate shared by execution and the existing Profile test indicator. */
export function isPreviewProtectedStorageProbeEnabled(): boolean {
  return Platform.OS === 'android' && process.env.EXPO_PUBLIC_UCAPSA_OFFLINE_TEST === 'true'
    && Constants.expoConfig?.android?.package === 'com.jjcc2000.ucapsaapp.test';
}

/** Never runs for production, web, or normal app package. No keys or user data
 * are logged or published to the process-local test indicator. */
export function runPreviewProtectedStorageProbe(): Promise<void> {
  if (!isPreviewProtectedStorageProbeEnabled()) return Promise.resolve();
  if (!run) {
    publishProbeStatus('RUNNING');
    run = runProtectedStorageDeviceProbe({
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
      publishProbeStatus(result);
      console.info('[UCAPSA_SQLCIPHER_PROBE] ' + result);
    }).catch((error: unknown) => {
      const status = safeProbeFailure(error);
      publishProbeStatus(status);
      console.warn('[UCAPSA_SQLCIPHER_PROBE] ' + status);
    });
  }
  return run;
}
