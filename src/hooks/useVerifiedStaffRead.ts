import { useCallback, useRef } from 'react';
import { useSession } from './useSession';
import { useProtectedStaffResource } from './useProtectedStaffResource';
import { verifiedStaffRead } from '../services/offline/verified-staff-read.service';
import type { StaffResource } from '../services/offline/local-storage-keys';

export function useVerifiedStaffRead<T>(resource: StaffResource, variant: string, enabled: boolean, load: (token: string) => Promise<T>) {
  const { user, role, localReadOnly } = useSession();
  const scope = user?.id ?? '';
  const fetch = useCallback(() => {
    if (!role) throw new Error('Missing staff role.');
    return verifiedStaffRead(scope, role, resource, load);
  }, [scope, role, resource, load]);
  const read = useProtectedStaffResource(resource, variant, enabled && Boolean(scope && role), fetch);
  const canWrite = Boolean(enabled && read.data !== null && !localReadOnly && !read.cached && !read.refreshing && !read.loading && !read.error);
  const current = useRef({ scope, role, resource, variant, data: read.data, canWrite, epoch: 0 });
  const prior = current.current;
  if (prior.scope !== scope || prior.role !== role || prior.resource !== resource || prior.variant !== variant || prior.data !== read.data || prior.canWrite !== canWrite)
    current.current = { scope, role, resource, variant, data: read.data, canWrite, epoch: prior.epoch + 1 };
  const epoch = current.current.epoch;
  const isCurrentWrite = () => read.isCurrentView() && current.current.canWrite && current.current.epoch === epoch;
  return { ...read, loading: enabled && read.loading, canWrite, isCurrentWrite };
}
