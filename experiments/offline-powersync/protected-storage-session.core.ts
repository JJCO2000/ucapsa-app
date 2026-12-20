import type { User } from '@supabase/supabase-js';
import type { AppRole, UserProfile } from '../../src/types/app.types';
import type { CachedProfileRecord } from '../../src/services/profile-cache.service';
import type { VerifiedProtectedLocalAccount } from '../../src/services/offline-identity.service';
import type { LocalStorageBackend } from '../../src/services/offline/local-storage';
import type { createProtectedStorageRouter } from './protected-storage-router';

type Router = ReturnType<typeof createProtectedStorageRouter>;
type Dependencies = {
  router: Router;
  readGrant: () => Promise<VerifiedProtectedLocalAccount | null>;
  readProfile: (scope: string, backend: LocalStorageBackend) => Promise<CachedProfileRecord | null>;
  verifyRemote: (scope: string) => Promise<{ user: User; profile: UserProfile }>;
  isAppRole: (role: unknown) => boolean;
  writeProfile: (profile: UserProfile, backend: LocalStorageBackend) => Promise<string>;
  rememberGrant: (user: User, role: AppRole, assertCurrent: () => void) => Promise<void>;
  clearGrant: () => Promise<void>;
};

/** Candidate session bridge. A cold boot reads the secure grant BEFORE the
 * encrypted profile (which otherwise creates a circular startup dependency).
 * Neither a cached profile nor a locally cached Auth token provisions a DB.
 * The caller must use the same router for every account repository and call
 * lock immediately on account change/logout/timeout. No runtime activation.
 */
export function createProtectedStorageSession(deps: Dependencies) {
  let generation = 0;
  let scope: string | null = null;
  function lock() {
    const previous = scope;
    scope = null;
    generation++;
    return previous ? deps.router.lock(previous) : Promise.resolve();
  }

  function begin(assertCallerCurrent: () => void) {
    const closing = lock();
    const g = generation;
    const assertCurrent = () => {
      if (g !== generation) throw Error('Protected session changed.');
      assertCallerCurrent();
    };
    return { g, closing, assertCurrent };
  }

  async function restoreAccount(assertCallerCurrent: () => void) {
    const attempt = begin(assertCallerCurrent);
    try {
      await attempt.closing;
      attempt.assertCurrent();
      const grant = await deps.readGrant();
      attempt.assertCurrent();
      if (!grant || grant.purpose !== 'protected-local-read' || !deps.isAppRole(grant.role)) return null;
      scope = grant.user.id;
      const validated: { cached?: CachedProfileRecord } = {};
      await deps.router.open({ scope, assertCurrent: attempt.assertCurrent }, false, async candidate => {
        const record = await deps.readProfile(grant.user.id, candidate);
        attempt.assertCurrent();
        if (!record || record.profile.user_id !== grant.user.id || record.profile.role !== grant.role) {
          throw Error('Protected profile does not match verified grant.');
        }
        validated.cached = record;
      });
      attempt.assertCurrent();
      if (!validated.cached) throw Error('Protected profile not validated.');
      return { grant, cached: validated.cached };
    } catch (error) {
      if (attempt.g === generation) await lock();
      throw error;
    }
  }

  async function openVerifiedAccount(userId: string, assertCallerCurrent: () => void, permitProvision: boolean) {
    const attempt = begin(assertCallerCurrent);
    try {
      await attempt.closing;
      attempt.assertCurrent();
      const {user, profile} = await deps.verifyRemote(userId);
      attempt.assertCurrent();
      if (user.id !== userId || profile.user_id !== userId || !deps.isAppRole(profile.role)) {
        throw Error('Protected provisioning requires verified account identity.');
      }
      scope = userId;
      // No target DB is exposed and no grant is issued until fresh profile
      // is durably committed and read back in the encrypted candidate.
      await deps.clearGrant();
      attempt.assertCurrent();
      await deps.router.open({ scope, assertCurrent: attempt.assertCurrent }, permitProvision, async candidate => {
        await deps.writeProfile(profile, candidate);
        attempt.assertCurrent();
        const committed = await deps.readProfile(userId, candidate);
        attempt.assertCurrent();
        if (!committed || committed.profile.user_id !== userId || committed.profile.role !== profile.role) {
          throw Error('Protected profile commit not verified.');
        }
        await deps.rememberGrant(user, profile.role, attempt.assertCurrent);
        attempt.assertCurrent();
      });
      attempt.assertCurrent();
      return {user, profile};
    } catch (error) {
      if (attempt.g === generation) await lock();
      throw error;
    }
  }

  // Explicit logout/account switch or definitive server denial: invalidate
  // both the storage lease and the shared grant. Do not erase pending records.
  async function invalidate() {
    const closing = lock();
    const clearing = deps.clearGrant();
    await Promise.all([closing, clearing]);
  }

  return { restoreAccount, openVerifiedAccount, lock, invalidate };
}

