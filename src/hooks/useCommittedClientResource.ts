import { useEffect, useRef, useState } from 'react';
import { devWarn } from '../lib/client-diagnostics';
import { getClientCacheGeneration, type CachedResource } from '../services/client-read-cache.service';

// Same repository observation regardless of connectivity. An in-flight disk
// hydration cannot replace a more recent committed publication.
export function useCommittedClientResource<T>(
  userId: string | null,
  read: (userId: string) => Promise<CachedResource<T> | null>,
  subscribe: (userId: string, listener: (value: CachedResource<T>) => void) => () => void,
) {
  const generation = userId ? getClientCacheGeneration(userId) : 0;
  const identity = useRef({ userId, generation });
  identity.current = { userId, generation };
  const [state, setState] = useState<{ userId: string; generation: number; value: CachedResource<T> | null } | null>(null);
  useEffect(() => {
    if (!userId) return;
    let active = true;
    let published = false;
    const current = () => active && identity.current.userId === userId && identity.current.generation === generation
      && getClientCacheGeneration(userId) === generation;
    const accept = (value: CachedResource<T> | null) => {
      if (current() && (!value || value.scope === userId)) setState({ userId, generation, value });
    };
    const stop = subscribe(userId, value => {
      if (!current() || value.scope !== userId) return;
      published = true;
      accept(value);
    });
    void read(userId).then(value => {
      if (!published) accept(value);
    }).catch(error => {
      devWarn('Could not read committed resource.', error);
      if (!published) accept(null);
    });
    return () => { active = false; stop(); };
  }, [userId, generation, read, subscribe]);
  const resolved = state?.userId === userId && state.generation === generation ? state : null;
  return { snapshot: resolved?.value ?? null, ready: Boolean(resolved) };
}
