import { useCallback } from 'react';
import { getAdminCustomerRecord, projectAdminCustomerRead } from '../services/admin-customer.service';
import { useProtectedStaffResource } from './useProtectedStaffResource';
import { useSession } from './useSession';

/** One protected reading projection for the expediente, its five subsections,
 * and the payment history. The actor and viewed customer are independent keys. */
export function useAdminCustomerDetail(userId: string) {
  const {user, isAdmin, localReadOnly} = useSession();
  const actorId = user?.id ?? '';
  const load = useCallback(async () => {
    const result = await getAdminCustomerRecord(userId, actorId);
    if (result.profile.user_id !== userId) throw new Error('El servidor devolvió la ficha de otro cliente.');
    return projectAdminCustomerRead(result);
  },[userId, actorId]);
  const read = useProtectedStaffResource('admin-customer-record', userId, Boolean(userId && actorId && isAdmin), load);
  const record = read.data?.profile.user_id === userId ? read.data : null;
  return {
    record, loading: Boolean(userId && isAdmin && read.loading), refreshing: read.refreshing,
    error: read.error || (!isAdmin && userId) || (read.data && !record) ? 'No se pudo cargar el expediente del cliente.' : '',
    cached: read.cached, savedAt: read.savedAt, refresh: read.refresh,
    canWrite: Boolean(record && isAdmin && !localReadOnly && !read.cached && !read.loading && !read.refreshing && !read.error),
  };
}
