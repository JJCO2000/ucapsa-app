import { PowerSyncDatabase } from '@powersync/react-native';
import { publicAnnouncementSchema } from './public-announcement-schema';
import { PUBLIC_SNAPSHOT_ID, PUBLIC_SNAPSHOT_READ, PUBLIC_SNAPSHOT_REPLACE, type PublicSnapshotId, type PublicSnapshotStore, type StoredPublicSnapshot } from './public-announcement-store.types';

let opening: Promise<PowerSyncDatabase> | undefined;
function openLocalDatabase() {
  if (!opening) {
    const db = new PowerSyncDatabase({ schema: publicAnnouncementSchema, database: { dbFilename: 'ucapsa-test-public-v1.sqlite', sqliteOptions: { encryptionKey: 'ucapsa-test-public-content-not-secret-v1' } } });
    opening = db.init().then(() => db).catch(async (error) => {
      opening = undefined;
      await db.close().catch(() => undefined);
      throw error;
    });
  }
  return opening;
}

export function createPublicSnapshotStore(id: PublicSnapshotId): PublicSnapshotStore {
  return {
    async read() {
      const db = await openLocalDatabase();
      return db.getOptional<StoredPublicSnapshot>(PUBLIC_SNAPSHOT_READ, [id]);
    },
    async replace(snapshot) {
      const db = await openLocalDatabase();
      await db.execute(PUBLIC_SNAPSHOT_REPLACE, [id, snapshot.payload, snapshot.saved_at]);
    },
  };
}
export const publicAnnouncementStore = createPublicSnapshotStore(PUBLIC_SNAPSHOT_ID);
