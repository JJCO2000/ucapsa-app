import type { LocalStorageBackend } from './local-storage';
import type { createProtectedStorageRouter } from '../../../experiments/offline-powersync/protected-storage-router';

export type LocalStorageSelection = {
  storage: LocalStorageBackend;
  router: ReturnType<typeof createProtectedStorageRouter> | null;
};

// Web and non-native resolution never import the encrypted native engine.
export function selectLocalStorage(legacy: LocalStorageBackend): LocalStorageSelection {
  return { storage: legacy, router: null };
}
