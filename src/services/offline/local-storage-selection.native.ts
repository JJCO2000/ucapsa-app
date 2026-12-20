import Constants from 'expo-constants';
import { Platform } from 'react-native';
import type { LocalStorageBackend } from './local-storage';
import { createNativeProtectedStorageRouter } from '../../../experiments/offline-powersync/protected-storage-native';

// Deliberate source-controlled gate. Do not flip until the device cipher
// probe passes first run and process reopen and the remaining route/read audit
// passes. No environment variable, OTA flag or runtime fallback can activate
// the private migration in the current preview or production.
const PROTECTED_ANDROID_TEST_CERTIFIED = false;

export function selectLocalStorage(legacy: LocalStorageBackend) {
  if (!PROTECTED_ANDROID_TEST_CERTIFIED || Platform.OS !== 'android'
      || process.env.EXPO_PUBLIC_UCAPSA_OFFLINE_TEST !== 'true'
      || Constants.expoConfig?.android?.package !== 'com.jjcc2000.ucapsaapp.test') {
    return { storage: legacy, router: null };
  }
  const router = createNativeProtectedStorageRouter(legacy);
  return { storage: router.storage, router };
}
