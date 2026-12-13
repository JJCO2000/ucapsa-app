import type { Announcement } from '../../types/app.types';
import type { PublicSnapshotStore } from './public-announcement-store.types';

function isPublic(value: unknown): value is Announcement {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<Announcement>;
  return row.audience === 'public' && row.is_published === true && row.archived_at === null
    && typeof row.id === 'string' && typeof row.title === 'string' && typeof row.content === 'string'
    && typeof row.created_at === 'string' && typeof row.updated_at === 'string';
}

function publicRows(rows: unknown): Announcement[] {
  if (!Array.isArray(rows) || !rows.every(isPublic)) throw new Error('Invalid public announcement snapshot');
  return rows.map(row => ({ ...row, created_by: null,
    event: row.event?.audience === 'public' && row.event.is_published === true && row.event.archived_at === null
      ? { ...row.event, created_by: null } : null,
  }));
}

export function createPublicAnnouncementRepository(store: PublicSnapshotStore, fetchPublished: () => Promise<Announcement[]>) {
  async function read() {
    const row = await store.read();
    if (!row) return null;
    if (typeof row.saved_at !== 'string') throw new Error('Invalid snapshot timestamp');
    return { data: publicRows(JSON.parse(row.payload)), saved_at: row.saved_at };
  }
  let inFlight: ReturnType<typeof read> | null = null;
  function refresh() {
    if (inFlight) return inFlight;
    inFlight = (async () => {
      const rows = publicRows(await fetchPublished());
      await store.replace({ payload: JSON.stringify(rows), saved_at: new Date().toISOString() });
      // UI receives the persisted source, not the network response.
      return read();
    })().finally(() => { inFlight = null; });
    return inFlight;
  }
  return { read, refresh };
}
