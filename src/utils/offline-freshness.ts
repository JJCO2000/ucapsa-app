// The freshness window is advisory only. It must never be used as a
// retention limit, identity expiry or a condition for rendering local data.
export const OFFLINE_STALE_AFTER_MS = 72 * 60 * 60 * 1000;

export function isOfflineDataStale(savedAt: string | null | undefined, now = Date.now()): boolean {
  if (!savedAt) return false;
  const saved = Date.parse(savedAt);
  return Number.isFinite(saved) && Number.isFinite(now) && now - saved >= OFFLINE_STALE_AFTER_MS;
}
