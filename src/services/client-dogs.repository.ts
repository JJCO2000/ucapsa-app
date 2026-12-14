import { supabase } from '../lib/supabase';
import { devWarn } from '../lib/client-diagnostics';
import { withOperationTimeout } from '../utils/async.utils';
import { createKeyedInFlightCoalescer, createKeyedMutationSerializer } from '../utils/keyed-async.utils';
import {
  assertClientCacheGeneration, clientReadKeys, getClientCacheGeneration,
  readClientResource, subscribeClientResourceSnapshot, writeClientResource, type CachedResource,
} from './client-read-cache.service';
import { createMyDog, fetchMyDogsSnapshot, type BasicDog } from './dogs.service';

type DogSnapshot = CachedResource<BasicDog[]>;
const serialize = createKeyedMutationSerializer();
const coalesce = createKeyedInFlightCoalescer<DogSnapshot>();

function owned(snapshot: DogSnapshot | null, userId: string): DogSnapshot | null {
  if (!snapshot || snapshot.scope !== userId || !Array.isArray(snapshot.data)
    || !snapshot.data.every(row => row && typeof row.id === 'string' && typeof row.name === 'string')
    || new Set(snapshot.data.map(row => row.id)).size !== snapshot.data.length) return null;
  return snapshot;
}

export async function readClientDogs(userId: string): Promise<DogSnapshot | null> {
  return owned(await readClientResource<BasicDog[]>(userId, clientReadKeys.dogs), userId);
}

export function subscribeClientDogs(userId: string, listener: (snapshot: DogSnapshot) => void) {
  return subscribeClientResourceSnapshot<BasicDog[]>(userId, clientReadKeys.dogs, snapshot => {
    const accepted = owned(snapshot, userId);
    if (accepted) listener(accepted);
  });
}

async function account(userId: string, generation: number) {
  assertClientCacheGeneration(userId, generation);
  const result = await supabase.auth.getSession();
  if (result.error || result.data.session?.user.id !== userId) throw new Error('Dog account changed.');
  assertClientCacheGeneration(userId, generation);
  return result.data.session.access_token;
}

export function refreshClientDogs(userId: string): Promise<DogSnapshot> {
  const generation = getClientCacheGeneration(userId);
  return serialize(userId, async () => {
    const token = await account(userId, generation);
    const controller = new AbortController();
    const rows = await withOperationTimeout(fetchMyDogsSnapshot(token, controller.signal), 30_000, 'client-dogs')
      .finally(() => controller.abort());
    await account(userId, generation);
    return writeClientResource(userId, clientReadKeys.dogs, rows, true, generation);
  });
}

export function syncClientDogs(userId: string): Promise<DogSnapshot> {
  return coalesce(userId + ':' + getClientCacheGeneration(userId), () => refreshClientDogs(userId));
}
export async function syncClientDogRows(userId: string): Promise<BasicDog[]> {
  return (await syncClientDogs(userId)).data;
}

// Creation remains online-only (the existing RPC is not idempotent).
// Serialize it with reads; patch only an existing complete snapshot after
// acknowledgement, preserving its original full-sync freshness timestamp.
export function createClientDog(userId: string, name: string) {
  const generation = getClientCacheGeneration(userId);
  return serialize(userId, async () => {
    const token = await account(userId, generation);
    const created = await createMyDog(name, token);
    let snapshot: DogSnapshot | null = null;
    try {
      await account(userId, generation);
      const previous = await readClientDogs(userId);
      if (previous) snapshot = await writeClientResource(userId, clientReadKeys.dogs,
        [...previous.data.filter(row => row.id !== created.id), created], true, generation, previous.saved_at);
    } catch (error) {
      // Creation succeeded remotely; do not suggest another create on a local failure.
      devWarn('Confirmed dog creation could not update local snapshot.', error);
    }
    return { created, snapshot };
  });
}
