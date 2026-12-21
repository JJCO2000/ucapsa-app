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
  isRecoverableError: (error: unknown) => boolean;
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
  let verification = 0;
  let scope: string | null = null;
  let activeRole: AppRole | null = null;
  function lock() {
    const previous = scope;
    scope = null;
    activeRole = null;
    generation++;
    return previous ? deps.router.lock(previous) : Promise.resolve();
  }

  function begin(assertCallerCurrent: () => void) {
    const closing = lock();
    const g = generation;
    let published = false;
    const assertCurrent = () => {
      if (g !== generation) throw Error('Protected session changed.');
      if (!published) assertCallerCurrent();
    };
    const publish = () => { assertCurrent(); published = true; };
    return { g, closing, assertCurrent, publish };
  }

  async function restoreAccount(assertCallerCurrent: () => void, expectedAccount?: string) {
    const attempt = begin(assertCallerCurrent);
    try {
      await attempt.closing;
      attempt.assertCurrent();
      const grant = await deps.readGrant();
      attempt.assertCurrent();
      if (!grant || grant.purpose !== 'protected-local-read' || !deps.isAppRole(grant.role)) return null;
      if (expectedAccount && grant.user.id !== expectedAccount) {
        await deps.clearGrant();
        return null;
      }
      scope = grant.user.id;
      const validated: { cached?: CachedProfileRecord } = {};
      await deps.router.open({ scope, role: grant.role, assertCurrent: attempt.assertCurrent }, false, async candidate => {
        const record = await deps.readProfile(grant.user.id, candidate);
        attempt.assertCurrent();
        if (!record || record.profile.user_id !== grant.user.id || record.profile.role !== grant.role) {
          throw Error('Protected profile does not match verified grant.');
        }
        validated.cached = record;
      });
      attempt.assertCurrent();
      if (!validated.cached) throw Error('Protected profile not validated.');
      attempt.publish();
      activeRole = grant.role;
      return { grant, cached: validated.cached };
    } catch (error) {
      if (attempt.g === generation) await lock();
      throw error;
    }
  }

  async function openVerifiedAccount(userId: string, assertCallerCurrent: () => void, permitProvision: boolean) {
    // Verification is network work, not a prerequisite for continued local
    // reads of the already opened same account. Never lock it merely because
    // the connection failed. Known account changes still lock immediately.
    if (scope && scope !== userId) await invalidate();
    const verificationId = ++verification;
    const baseline = generation;
    const assertVerificationCurrent = () => {
      if (verificationId !== verification || baseline !== generation) throw Error('Protected session changed.');
      assertCallerCurrent();
    };
    let verified: Awaited<ReturnType<Dependencies['verifyRemote']>>;
    try {
      assertVerificationCurrent();
      verified = await deps.verifyRemote(userId);
      assertVerificationCurrent();
      if (verified.user.id !== userId || verified.profile.user_id !== userId || !deps.isAppRole(verified.profile.role)) {
        throw Error('Protected provisioning requires verified account identity.');
      }
    } catch (error) {
      // An explicit rejection cannot leave a valid grant for the next cold
      // boot. A stale request must never revoke a newer account or attempt.
      if (generation === baseline && verificationId === verification) {
        assertCallerCurrent();
        if (!deps.isRecoverableError(error)) await invalidate();
      }
      throw error;
    }
    const {user, profile} = verified;
    // Refresh a matching open account in place. A routine reconnect does not
    // close the router, remount navigation, or interrupt concurrent reads.
    if (scope === userId && activeRole === profile.role) {
      const lease = deps.router.acquireProtectedAccount(userId);
      try {
        assertVerificationCurrent();
        lease.assertCurrent();
        await deps.writeProfile(profile, deps.router.storage);
        assertVerificationCurrent();
        lease.assertCurrent();
        const cached = await deps.readProfile(userId, deps.router.storage);
        assertVerificationCurrent();
        lease.assertCurrent();
        if (!cached || cached.profile.user_id !== userId || cached.profile.role !== profile.role) {
          throw Error('Protected profile commit not verified.');
        }
        return { user, profile: cached.profile, cached };
      } catch (error) {
        if (generation === baseline && verificationId === verification) {
          assertCallerCurrent();
          await invalidate();
        }
        throw error;
      }
    }

    const attempt = begin(assertCallerCurrent);
    try {
      await attempt.closing;
      attempt.assertCurrent();
      scope = userId;
      // No target DB is exposed and no grant is issued until fresh profile
      // is durably committed and read back in the encrypted candidate.
      await deps.clearGrant();
      attempt.assertCurrent();
      const validated: { cached?: CachedProfileRecord } = {};
      await deps.router.open({ scope, role: profile.role, assertCurrent: attempt.assertCurrent }, permitProvision, async candidate => {
        await deps.writeProfile(profile, candidate);
        attempt.assertCurrent();
        const committed = await deps.readProfile(userId, candidate);
        attempt.assertCurrent();
        if (!committed || committed.profile.user_id !== userId || committed.profile.role !== profile.role) {
          throw Error('Protected profile commit not verified.');
        }
        validated.cached = committed;
        await deps.rememberGrant(user, profile.role, attempt.assertCurrent);
        attempt.assertCurrent();
      });
      attempt.assertCurrent();
      if (!validated.cached) throw Error('Protected profile not validated.');
      attempt.publish();
      activeRole = profile.role;
      return { user, profile: validated.cached.profile, cached: validated.cached };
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

  function canReadAccount(userId: string, role?: AppRole) {
    if (scope !== userId || !activeRole || (role && activeRole !== role)) return false;
    try { deps.router.acquireProtectedAccount(userId).assertCurrent(); return true; }
    catch { return false; }
  }

  return { restoreAccount, openVerifiedAccount, lock, invalidate, canReadAccount };
}

