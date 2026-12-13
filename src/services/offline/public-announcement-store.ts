// Browser adapter: one persistent public snapshot, no native module in web bundle.
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PublicSnapshotStore, StoredPublicSnapshot } from './public-announcement-store.types';

const KEY = 'ucapsa:public-announcements:repository:v1';
export const publicAnnouncementStore: PublicSnapshotStore = {
  async read() {
    const value = await AsyncStorage.getItem(KEY);
    return value ? JSON.parse(value) as StoredPublicSnapshot : null;
  },
  async replace(snapshot) {
    await AsyncStorage.setItem(KEY, JSON.stringify(snapshot));
  },
};
