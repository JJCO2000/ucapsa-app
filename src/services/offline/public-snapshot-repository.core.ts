import type { PublicSnapshotStore } from './public-announcement-store.types';

export function createPublicSnapshotRepository<T>(store: PublicSnapshotStore, fetchPublished: () => Promise<T>, validate: (value: unknown) => T) {
  async function read() {
    const row = await store.read();
    if (!row) return null;
    if (typeof row.saved_at !== 'string') throw new Error('Invalid snapshot timestamp');
    return { data: validate(JSON.parse(row.payload)), saved_at: row.saved_at };
  }
  let inFlight: ReturnType<typeof read> | null = null;
  function refresh() {
    if (inFlight) return inFlight;
    inFlight = (async () => {
      const rows = validate(await fetchPublished());
      await store.replace({ payload: JSON.stringify(rows), saved_at: new Date().toISOString() });
      // UI receives the persisted source, not the network response.
      return read();
    })().finally(() => { inFlight = null; });
    return inFlight;
  }
  return { read, refresh };
}
