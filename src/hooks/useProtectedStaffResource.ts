import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useSession } from './useSession';
import { devWarn } from '../lib/client-diagnostics';
import { protectedStaffRepository } from '../services/offline/protected-staff-read.service';
import type { StaffResource } from '../services/offline/protected-staff-read.core';
import { subscribeToForegroundReadRecovery } from '../services/foreground-read-recovery.service';
import { DEFAULT_READ_TIMEOUT_MS, isRecoverableStaffReadError, withOperationTimeout } from '../utils/async.utils';

type State<T> = { key: string; data: T | null; savedAt: string | null; cached: boolean; loading: boolean; refreshing: boolean; error: boolean };
function initial<T>(key: string): State<T> {
  return { key, data: null, savedAt: null, cached: false, loading: true, refreshing: false, error: false };
}

/** One local-first lifecycle for original staff screens. No compatibility
 * persistence when the protected runtime is not selected. */
export function useProtectedStaffResource<T>(resource: StaffResource, variant: string, enabled: boolean, load: () => Promise<T>) {
  const { user, role, localReadOnly } = useSession();
  const scope = user?.id ?? '';
  const addressKey = JSON.stringify([scope, role, resource, variant, enabled]);
  const identity = useRef({ addressKey, epoch: 0 });
  const generation = useRef(0);
  if (identity.current.addressKey !== addressKey) {
    identity.current = { addressKey, epoch: identity.current.epoch + 1 };
    generation.current++;
  }
  // A → B → A is a new view identity, not permission to reuse A's old UI state.
  const key = JSON.stringify([addressKey, identity.current.epoch]);
  const currentKey = useRef(key);
  currentKey.current = key;
  const [stored, setStored] = useState<State<T>>(() => initial(key));
  const refresh = useCallback(async () => {
    if (!enabled || !scope || !role || currentKey.current !== key) return;
    const run = ++generation.current;
    const current = () => currentKey.current === key && generation.current === run;
    const publish = (state: State<T>) => { if (current()) setStored(state); };
    const address = { scope, role, resource, variant };
    const empty = initial<T>(key);
    let cached: State<T> | null = null;
    if (current()) setStored(previous => previous.key === key && previous.data !== null ? { ...previous, refreshing: true } : { ...empty, refreshing: true });
    try {
      if (protectedStaffRepository) {
        const snapshot = await protectedStaffRepository.read<T>(address);
        if (!current()) return;
        if (snapshot) {
          cached = { ...empty, data: snapshot.data, savedAt: snapshot.saved_at, cached: true, loading: false, refreshing: !localReadOnly };
          publish(cached);
        }
      }
      if (!current()) return;
      if (localReadOnly) {
        if (!cached) publish({ ...empty, loading: false, error: true });
        return;
      }
      const boundedLoad = () => withOperationTimeout(load(), DEFAULT_READ_TIMEOUT_MS, resource);
      if (protectedStaffRepository) {
        const snapshot = await protectedStaffRepository.refresh(address, boundedLoad);
        publish({ ...empty, data: snapshot.data, savedAt: snapshot.saved_at, loading: false });
      } else {
        const data = await boundedLoad();
        publish({ ...empty, data, loading: false });
      }
    } catch (error) {
      if (!current()) return;
      devWarn('Could not refresh protected staff resource.', resource);
      publish(cached && isRecoverableStaffReadError(error) ? { ...cached, refreshing: false } : { ...empty, loading: false, error: true });
    }
  }, [enabled, scope, role, resource, variant, key, localReadOnly, load]);

  useFocusEffect(useCallback(() => {
    void refresh();
    const unsubscribe = enabled ? subscribeToForegroundReadRecovery(refresh) : undefined;
    return () => { generation.current++; unsubscribe?.(); };
  }, [enabled, refresh]));

  const state = stored.key === key && enabled ? stored : initial<T>(key);
  const viewGeneration = generation.current;
  const isCurrentView = () => enabled && currentKey.current === key && generation.current === viewGeneration;
  return { ...state, refresh, isCurrentView };
}

