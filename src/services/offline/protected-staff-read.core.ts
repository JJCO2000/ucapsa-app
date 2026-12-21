import type { AppRole } from '../../types/app.types';
import type { createProtectedStorageRouter } from '../../../experiments/offline-powersync/protected-storage-router';
import { storageKeys, staffResourceRoles, type StaffResource } from './local-storage-keys';
import { createKeyedMutationSerializer } from '../../utils/keyed-async.utils';
import { isRecoverableStaffReadError } from '../../utils/async.utils';

export type { StaffResource } from './local-storage-keys';
export type StaffAddress = { scope: string; role: AppRole; resource: StaffResource; variant: string };
export type StaffSnapshot<T> = StaffAddress & { version: 1; saved_at: string; data: T };

export function createProtectedStaffRepository(
  router: ReturnType<typeof createProtectedStorageRouter>,
  canRead: (scope: string, role: AppRole) => boolean,
  requireRemoteAccount: (scope: string) => Promise<void>,
) {
  const serialize = createKeyedMutationSerializer();
  function access(address: StaffAddress) {
    const { scope, role, resource, variant } = address;
    if (!Object.prototype.hasOwnProperty.call(staffResourceRoles, resource) || !staffResourceRoles[resource].includes(role) || !variant || !canRead(scope, role))
      throw Error('Protected staff access denied.');
    const lease = router.acquireProtectedAccount(scope);
    const assertCurrent = () => {
      lease.assertCurrent();
      if (!canRead(scope, role)) throw Error('Protected staff access changed.');
    };
    const key = storageKeys.staffRead(scope, role, resource, variant);
    return { lease, key, assertCurrent };
  }
  return {
    async read<T>(address: StaffAddress): Promise<StaffSnapshot<T> | null> {
      const { lease, key, assertCurrent } = access(address);
      const raw = await lease.getItem(key);
      assertCurrent();
      if (raw === null || raw === 'null') return null;
      const row = JSON.parse(raw) as StaffSnapshot<T>;
      if (row?.version !== 1 || row.scope !== address.scope || row.role !== address.role ||
          row.resource !== address.resource || row.variant !== address.variant ||
          !Number.isFinite(Date.parse(row.saved_at)) || row.data === undefined || row.data === null)
        throw Error('Invalid protected staff snapshot.');
      return row;
    },
    async refresh<T>(address: StaffAddress, load: () => Promise<T>): Promise<StaffSnapshot<T>> {
      const { lease, key, assertCurrent } = access(address);
      return serialize(key, async () => {
        assertCurrent();
        try {
          await requireRemoteAccount(address.scope);
          assertCurrent();
          const data = await load();
          await requireRemoteAccount(address.scope);
          assertCurrent();
          if (data === undefined || data === null) throw Error('Missing protected staff response.');
          const row: StaffSnapshot<T> = { ...address, version: 1, saved_at: new Date().toISOString(), data };
          await lease.setItem(key, JSON.stringify(row));
          assertCurrent();
          return row;
        } catch (error) {
          assertCurrent();
          // Never resurrect a snapshot after a definitive rejection. This is
          // only local cache invalidation, never a mutation of server data.
          if (!isRecoverableStaffReadError(error)) await lease.setItem(key, 'null');
          throw error;
        }
      });
    },
  };
}

