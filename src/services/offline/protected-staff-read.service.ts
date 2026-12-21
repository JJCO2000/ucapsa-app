import { getCurrentSession } from '../auth.service';
import { protectedStorageRouter } from './local-storage';
import { protectedSessionRuntime } from './protected-session-runtime';
import { createProtectedStaffRepository } from './protected-staff-read.core';

export const protectedStaffRepository = protectedStorageRouter && protectedSessionRuntime
  ? createProtectedStaffRepository(protectedStorageRouter,
    (scope, role) => protectedSessionRuntime!.canReadAccount(scope, role),
    async scope => {
      const result = await getCurrentSession();
      if (result.error) throw result.error;
      if (result.data.session?.user.id !== scope || !result.data.session.access_token)
        throw Error('Protected staff remote account changed.');
    })
  : null;
