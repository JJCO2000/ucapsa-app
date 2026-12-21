import { useCallback } from 'react';
import { useSession } from './useSession';
import { useVerifiedStaffRead } from './useVerifiedStaffRead';
import { getAdminClientFollowupRows } from '../services/admin-client-followups.service';

/** Filter the same complete protected follow-up list by the selected customer. */
export function useAdminCustomerFollowups(userId: string) {
  const { isAdmin } = useSession();
  const fetch = useCallback((token: string) => getAdminClientFollowupRows(token), []);
  const read = useVerifiedStaffRead('admin-followups', 'all', isAdmin && Boolean(userId), fetch);
  const rows = (read.data ?? []).filter(row => row.userId === userId);
  return {rows, loading: read.loading, error: read.error ? 'No pudimos verificar el seguimiento.' : null, refresh: read.refresh, cached: read.cached, savedAt: read.savedAt};
}
