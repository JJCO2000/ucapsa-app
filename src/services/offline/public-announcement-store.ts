// Browser adapter: one persistent public snapshot, no native module in web bundle.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { PUBLIC_SNAPSHOT_ID, type PublicSnapshotId, type PublicSnapshotStore, type StoredPublicSnapshot } from './public-announcement-store.types';

export function createPublicSnapshotStore(id: PublicSnapshotId): PublicSnapshotStore {
  const key = id === PUBLIC_SNAPSHOT_ID ? 'ucapsa:public-announcements:repository:v1' : `ucapsa:public-snapshot:${id}`;
  return {
    async read() {
      const value = await AsyncStorage.getItem(key);
      return value ? JSON.parse(value) as StoredPublicSnapshot : null;
    },
    async replace(snapshot) {
      await AsyncStorage.setItem(key, JSON.stringify(snapshot));
    },
  };
}
export const publicAnnouncementStore = createPublicSnapshotStore(PUBLIC_SNAPSHOT_ID);
