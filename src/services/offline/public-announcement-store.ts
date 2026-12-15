// Browser adapter: one persistent public snapshot, no native module in web bundle.
import LocalStorage, { storageKeys } from './local-storage';
import { PUBLIC_SNAPSHOT_ID, type PublicSnapshotId, type PublicSnapshotStore, type StoredPublicSnapshot } from './public-announcement-store.types';

export function createPublicSnapshotStore(id: PublicSnapshotId): PublicSnapshotStore {
  const key = id === PUBLIC_SNAPSHOT_ID ? storageKeys.publicAnnouncements : storageKeys.publicSnapshot(id);
  return {
    async read() {
      const value = await LocalStorage.getItem(key);
      return value ? JSON.parse(value) as StoredPublicSnapshot : null;
    },
    async replace(snapshot) {
      await LocalStorage.setItem(key, JSON.stringify(snapshot));
    },
  };
}
export const publicAnnouncementStore = createPublicSnapshotStore(PUBLIC_SNAPSHOT_ID);

