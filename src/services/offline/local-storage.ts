import AsyncStorage from '@react-native-async-storage/async-storage';
import { selectLocalStorage } from './local-storage-selection';
export { storageKeys } from './local-storage-keys';

/** Common persistence contract for the existing local repositories and outboxes. */
export interface LocalStorageBackend {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys(): Promise<readonly string[]>;
  multiGet(keys: readonly string[]): Promise<readonly (readonly [string, string | null])[]>;
  multiRemove(keys: readonly string[]): Promise<void>;
}

// Compatibility adapter. Native protected SQLite must pass the device migration
// gate before this implementation is replaced. No silent fallback or dual writes.
const legacyStorage: LocalStorageBackend = {
  getItem: key => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: key => AsyncStorage.removeItem(key),
  getAllKeys: () => AsyncStorage.getAllKeys(),
  multiGet: keys => AsyncStorage.multiGet([...keys]),
  multiRemove: keys => AsyncStorage.multiRemove([...keys]),
};
const selection = selectLocalStorage(legacyStorage);
export const protectedStorageRouter = selection.router;
export default selection.storage;

