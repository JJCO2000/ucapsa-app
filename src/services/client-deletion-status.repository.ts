import { supabase } from '../lib/supabase';
import { createKeyedInFlightCoalescer } from '../utils/keyed-async.utils';
import { getMyAccountDeletionRequest, type AccountDeletionRequest } from './account-deletion.service';
import { assertClientCacheGeneration, clientReadKeys, getClientCacheGeneration, readClientResource, subscribeClientResourceSnapshot, writeClientResource, type CachedResource } from './client-read-cache.service';

// Save only the status needed by the original settings screen; never store
// administrator IDs, request reasons or the deletion request's full payload.
// The resolution note is already shown to the request owner by this screen.
export type DeletionStatus = Pick<AccountDeletionRequest, 'status' | 'retention_until' | 'resolution_note'>;
type Snapshot = CachedResource<DeletionStatus | null>;
const resource = clientReadKeys.deletionStatus;
const coalesce = createKeyedInFlightCoalescer<Snapshot>();
function valid(snapshot: Snapshot | null, userId: string, generation: number): snapshot is Snapshot {
  return Boolean(snapshot && snapshot.scope === userId && snapshot.resource === resource
    && generation === getClientCacheGeneration(userId) && Number.isFinite(Date.parse(snapshot.saved_at))
    && (snapshot.data === null || (['pending', 'in_review', 'blocked', 'rejected', 'completed'].includes(snapshot.data?.status)
      && (snapshot.data.retention_until === null || typeof snapshot.data.retention_until === 'string')
      && (snapshot.data.resolution_note === null || typeof snapshot.data.resolution_note === 'string'))));
}

export async function readClientDeletionStatus(userId: string) {
  const generation = getClientCacheGeneration(userId);
  const snapshot = await readClientResource<DeletionStatus | null>(userId, resource);
  return valid(snapshot, userId, generation) ? snapshot : null;
}

export function subscribeClientDeletionStatus(userId: string, listener: (value: Snapshot) => void) {
  const generation = getClientCacheGeneration(userId);
  return subscribeClientResourceSnapshot<DeletionStatus | null>(userId, resource, snapshot => {
    if (valid(snapshot, userId, generation)) listener(snapshot);
  });
}

export function syncClientDeletionStatus(userId: string) {
  const generation = getClientCacheGeneration(userId);
  return coalesce(userId + ':' + generation, async () => {
    const request = await getMyAccountDeletionRequest(userId);
    const auth = await supabase.auth.getSession();
    if (auth.error || auth.data.session?.user.id !== userId || (request && request.user_id !== userId)) throw Error('Account changed.');
    assertClientCacheGeneration(userId, generation);
    const data = request ? { status: request.status, retention_until: request.retention_until, resolution_note: request.resolution_note } : null;
    const candidate = { version: 1 as const, scope: userId, resource, saved_at: new Date().toISOString(), data };
    if (!valid(candidate, userId, generation)) throw Error('Invalid deletion status.');
    return writeClientResource(userId, resource, data, true, generation);
  });
}
