import { supabase } from '../lib/supabase';
import { createAccountSessionGuard, createKeyedMutationSerializer } from '../utils/keyed-async.utils';
import { assertClientCacheGeneration, getClientCacheGeneration, writeClientResource } from './client-read-cache.service';

const requireAccount = createAccountSessionGuard(() => supabase.auth.getSession(), assertClientCacheGeneration, 'Competition');
const serialize = createKeyedMutationSerializer();

// Only a durable, account-bound response can replace a saved snapshot.
// The transport pins the token on every request; RLS still authorizes reads.
export function refreshCompetitionResource<T>(userId: string, resource: string, fetch: (token: string) => Promise<T>) {
  const generation = getClientCacheGeneration(userId);
  return serialize(JSON.stringify([userId, resource]), async () => {
    const token = await requireAccount(userId, generation);
    const data = await fetch(token);
    await requireAccount(userId, generation);
    return writeClientResource(userId, resource, data, true, generation);
  });
}
