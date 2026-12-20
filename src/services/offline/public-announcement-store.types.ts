export type StoredPublicSnapshot = { payload: string; saved_at: string };
export type PublicSnapshotStore = {
  read(): Promise<StoredPublicSnapshot | null>;
  replace(snapshot: StoredPublicSnapshot): Promise<void>;
};
// Local-only table: no public snapshot generates a server CRUD operation.
export const PUBLIC_SNAPSHOT_ID = 'public-announcements-v1';
export const PUBLIC_CALENDAR_SNAPSHOT_ID = 'public-calendar-events-v1';
export const PUBLIC_CLASSES_SNAPSHOT_ID = 'public-calendar-classes-v1';
export const PUBLIC_RESTAURANT_SNAPSHOT_ID = 'public-restaurant-menu-v1';
export type PublicSnapshotId = typeof PUBLIC_RESTAURANT_SNAPSHOT_ID | typeof PUBLIC_SNAPSHOT_ID | typeof PUBLIC_CALENDAR_SNAPSHOT_ID | typeof PUBLIC_CLASSES_SNAPSHOT_ID;
export const PUBLIC_SNAPSHOT_READ = 'SELECT payload, saved_at FROM public_snapshots WHERE id = ?';
export const PUBLIC_SNAPSHOT_REPLACE = 'INSERT OR REPLACE INTO public_snapshots (id, payload, saved_at) VALUES (?, ?, ?)';

