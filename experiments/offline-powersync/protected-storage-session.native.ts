import { getVerifiedCurrentUser } from '../../src/services/auth.service';
import { getProfileByUserId } from '../../src/services/profiles.service';
import { isAppRole, readVerifiedProtectedUser, rememberVerifiedProtectedUser, clearVerifiedLocalUser } from '../../src/services/offline-identity.service';
import { readCachedProfile, writeCachedProfileToBackend } from '../../src/services/profile-cache.service';
import { createProtectedStorageSession } from './protected-storage-session.core';
import type { createNativeProtectedStorageRouter } from './protected-storage-native';

// No application import until the SQLCipher device gate is certified. Both
// identity and profile must be verified by the existing server services before
// first provisioning; no new token handling or permission model.
export function createNativeProtectedStorageSession(router: ReturnType<typeof createNativeProtectedStorageRouter>) {
  return createProtectedStorageSession({
    router,
    readGrant: readVerifiedProtectedUser,
    readProfile: readCachedProfile,
    isAppRole,
    writeProfile: writeCachedProfileToBackend,
    rememberGrant: rememberVerifiedProtectedUser,
    clearGrant: clearVerifiedLocalUser,
    async verifyRemote(scope) {
      const {data, error} = await getVerifiedCurrentUser();
      if (error || data.user?.id !== scope) throw Error('Protected provisioning identity not verified.');
      const profile = await getProfileByUserId(scope);
      // Recheck identity after the profile request, not just before it.
      const verified = await getVerifiedCurrentUser();
      if (verified.error || verified.data.user?.id !== scope || !profile || profile.user_id !== scope) {
        throw Error('Protected provisioning account changed.');
      }
      return {user: verified.data.user, profile};
    },
  });
}

