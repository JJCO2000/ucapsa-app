import type { Session, User } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import type { ReactNode } from 'react';

import { getRoleCapabilities, type UcapsaCapabilities } from '../constants/roleCapabilities';
import { preregistrationEnabled } from '../constants/preregistrationFeature';
import { devWarn } from '../lib/client-diagnostics';
import { clearAchievementCacheForUser } from '../services/achievements.service';
import { getCurrentSession, getVerifiedCurrentUser, signOutLocal, subscribeToAuthState } from '../services/auth.service';
import { clearHomeCache } from '../services/home-cache.service';
import { clearLocalDogPhotos } from '../services/local-dog-photos.service';
import { clearClientReadCache } from '../services/client-read-cache.service';
import { clearPracticeActivityCache } from '../services/practice.service';
import { disableStoredExpoPushToken } from '../services/notifications.service';
import { getProfileByUserId } from '../services/profiles.service';
import { claimMyFirstPreregisteredDogs, claimMyPreregisteredDogs, previewMyPreregisteredDogs } from '../services/dog-preregistration.service';
import { requestMyPreregistrationLinkReview } from '../services/preregistration-link-requests.service';
import {
  clearVerifiedLocalUser,
  isCustomerRole,
  readVerifiedLocalUser,
  rememberVerifiedLocalUser,
  type VerifiedLocalCustomer,
  type VerifiedProtectedLocalAccount,
} from '../services/offline-identity.service';
import { protectedSessionRuntime } from '../services/offline/protected-session-runtime';
import { readCachedProfile, removeCachedProfile, writeCachedProfile } from '../services/profile-cache.service';
import type { AppRole, UserProfile } from '../types/app.types';
import { subscribeToNetworkRecovery } from '../services/network-recovery.service';
import { withOperationTimeout, isRecoverableSessionError } from '../utils/async.utils';

const LOCAL_IDENTITY_TIMEOUT_MS = 1_500;
// Encrypted disk opening can be slower than the compatibility adapter. This
// deadline is local-only and does not wait for the network.
const PROTECTED_IDENTITY_TIMEOUT_MS = 10_000;
const SESSION_BOOT_TIMEOUT_MS = 4_000;
const FIRST_PROFILE_TIMEOUT_MS = 3_500;
const PROFILE_REFRESH_TIMEOUT_MS = 6_000;
const STARTUP_ERROR_MESSAGE =
  'No pudimos recuperar tu sesion. Si estas sin internet y tu sesion necesita renovarse, conecta una vez y toca Reintentar.';

type SessionContextValue = {
  session: Session | null;
  user: User | null;
  profile: UserProfile | null;
  role: AppRole | null;
  loading: boolean;
  localIdentityReady: boolean;
  startupError: string | null;
  usingCachedProfile: boolean;
  lastProfileSyncAt: string | null;
  isOfflineFallback: boolean;
  localReadOnly: boolean;
  protectedStorageRequired: boolean;
  staffSessionContinuity: boolean;
  preregistrationSyncVersion: number;
  preregistrationLinkOffer: number | null;
  preregistrationLinkedNotice: number | null;
  dismissPreregistrationLinkedNotice: () => void;
  preregistrationLinkBusy: boolean;
  confirmPreregistrationLink: () => Promise<void>;
  dismissPreregistrationLink: () => void;
  reviewPreregistrationLink: () => Promise<'available' | 'none' | 'unverified' | 'not_applicable' | 'conflict' | 'linked' | 'requested'>;
  isAdmin: boolean;
  isTrainer: boolean;
  isStaff: boolean;
  capabilities: UcapsaCapabilities;
  refreshProfile: () => Promise<void>;
  acceptProfile: (nextProfile: UserProfile) => Promise<void>;
  retryStartup: () => void;
  signOut: () => Promise<void>;
};

type LocalGrant = VerifiedLocalCustomer | VerifiedProtectedLocalAccount;
type LocalAccount = { grant: LocalGrant; cached: NonNullable<Awaited<ReturnType<typeof readCachedProfile>>> };
function isProtectedGrant(grant: LocalGrant | null): grant is VerifiedProtectedLocalAccount {
  return Boolean(protectedSessionRuntime && grant && 'purpose' in grant && grant.purpose === 'protected-local-read');
}
function clearLocalAccess() {
  return protectedSessionRuntime ? protectedSessionRuntime.invalidate() : clearVerifiedLocalUser();
}

const SessionContext = createContext<SessionContextValue | undefined>(undefined);

type SessionProviderProps = {
  children: ReactNode;
};

type StaffRole = Extract<AppRole, 'trainer' | 'admin' | 'super_admin'>;
type VerifiedStaffSession = { userId: string; role: StaffRole };
function isStaffRole(role: unknown): role is StaffRole {
  return role === 'trainer' || role === 'admin' || role === 'super_admin';
}


function shouldReloadProfile(event: string) {
  return event === 'SIGNED_IN' || event === 'USER_UPDATED' || event === 'MFA_CHALLENGE_VERIFIED';
}

export function SessionProvider({ children }: SessionProviderProps) {
  const [session, setSessionState] = useState<Session | null>(null);
  const sessionRef = useRef<Session | null>(null);
  function setSession(next: Session | null) { sessionRef.current = next; setSessionState(next); }
  const [offlineGrant, setOfflineGrant] = useState<LocalGrant | null>(null);
  // Compatibility staff proof is process-local. A protected grant instead
  // comes only from the selected encrypted storage coordinator.
  const [verifiedStaffSession, setVerifiedStaffSession] = useState<VerifiedStaffSession | null>(null);
  const verifiedStaffRef = useRef<VerifiedStaffSession | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  // Initial disk-only check; never wait for Auth/network to choose the first view.
  const [localIdentityReady, setLocalIdentityReady] = useState(Platform.OS === 'web');
  const [startupError, setStartupError] = useState<string | null>(null);
  const [usingCachedProfile, setUsingCachedProfile] = useState(false);
  const [lastProfileSyncAt, setLastProfileSyncAt] = useState<string | null>(null);
  const [isOfflineFallback, setIsOfflineFallback] = useState(false);
  const [preregistrationSyncVersion, setPreregistrationSyncVersion] = useState(0);
  const [preregistrationLinkOffer, setPreregistrationLinkOffer] = useState<{ userId: string; count: number } | null>(null);
  const [preregistrationLinkBusy, setPreregistrationLinkBusy] = useState(false);
  const [preregistrationLinkedNotice, setPreregistrationLinkedNotice] = useState<{ userId: string; count: number } | null>(null);
  const claimAttemptKeyRef = useRef<string | null>(null);
  const [startupAttempt, setStartupAttempt] = useState(0);
  const startupRunRef = useRef(0);
  const authEventAttemptRef = useRef(0);
  const activeAccountRef = useRef<string | null>(null);
  const profileGenerationRef = useRef(0);
  const signingOutRef = useRef(false);
  const logoutAccountRef = useRef<string | null>(null);

  // The verified local identity enables the original navigation and authorized local reads; all server requests
  // still rely on Supabase Auth's real session and RLS.
  const user = session?.user ?? (isOfflineFallback ? offlineGrant?.user ?? null : null);
  // Cached profile is presentation-only and must belong to the active identity.
  const matchingProfile = profile?.user_id === user?.id ? profile : null;
  const hasVerifiedStaffSession = Platform.OS !== 'web' && Boolean(session?.user && verifiedStaffSession
    && verifiedStaffSession.userId === session.user.id && matchingProfile?.role === verifiedStaffSession.role);
  const hasVerifiedProtectedGrant = Platform.OS !== 'web' && isProtectedGrant(offlineGrant)
    && user?.id === offlineGrant.user.id && matchingProfile?.role === offlineGrant.role
    && protectedSessionRuntime!.canReadAccount(offlineGrant.user.id, offlineGrant.role);
  const hasVerifiedCustomerGrant = Platform.OS !== 'web' && Boolean(offlineGrant && user?.id === offlineGrant.user.id
    && matchingProfile?.role === offlineGrant.role && !('purpose' in offlineGrant) && isCustomerRole(offlineGrant.role));
  const protectedReadOnly = hasVerifiedProtectedGrant && (!session || usingCachedProfile || isOfflineFallback);
  const staffSessionContinuity = (hasVerifiedStaffSession && (usingCachedProfile || isOfflineFallback))
    || (protectedReadOnly && isStaffRole(offlineGrant?.role));
  const role = (usingCachedProfile || isOfflineFallback || !session)
    ? (hasVerifiedProtectedGrant ? offlineGrant!.role : staffSessionContinuity ? verifiedStaffSession!.role : hasVerifiedCustomerGrant ? offlineGrant!.role : null)
    : protectedSessionRuntime && !hasVerifiedProtectedGrant ? null : matchingProfile?.role ?? null;
  const localReadOnly = protectedReadOnly || (hasVerifiedCustomerGrant && !isProtectedGrant(offlineGrant) && isCustomerRole(role));
  const isAdmin = role === 'admin' || role === 'super_admin';
  const isTrainer = role === 'trainer';
  const isStaff = isAdmin || isTrainer;
  const capabilities = useMemo(() => getRoleCapabilities(role), [role]);

  function updateVerifiedStaffSession(proof: VerifiedStaffSession | null) {
    verifiedStaffRef.current = proof;
    setVerifiedStaffSession(proof);
  }

  // The same classification applies to boot, auth events and manual refresh.
  // Rejection is not a network failure, even if the error mentions connectivity.
  // Revoke the in-memory access synchronously; disk cleanup must not block UI.
  function invalidateLocalAccess(userId: string, error: unknown) {
    if (activeAccountRef.current !== userId) return false;
    if (isRecoverableSessionError(error)) {
      if (!protectedSessionRuntime || protectedSessionRuntime.canReadAccount(userId)) return false;
      // A timed-out local transition cannot advertise reads from a closed
      // database. Do not delete a valid persisted identity on a timeout.
      setOfflineGrant(null);
      setProfile(null);
      setUsingCachedProfile(true);
      setIsOfflineFallback(true);
      return true;
    }
    profileGenerationRef.current += 1;
    updateVerifiedStaffSession(null);
    setOfflineGrant(null);
    setProfile(null);
    setUsingCachedProfile(true);
    setLastProfileSyncAt(null);
    setIsOfflineFallback(true);
    if (Platform.OS !== 'web') {
      void clearLocalAccess().catch(cause => devWarn('Could not invalidate offline grant.', cause));
    }
    return true;
  }

  async function readProfileForStartup(userId: string) {
    try {
      return await withOperationTimeout(readCachedProfile(userId), LOCAL_IDENTITY_TIMEOUT_MS, 'local profile');
    } catch (error) {
      devWarn('Local profile unavailable during startup.', error);
      return null;
    }
  }

  async function applyFreshProfile(userId: string, nextProfile: UserProfile | null | undefined, allowStaffProof = true) {
    if (signingOutRef.current || activeAccountRef.current !== userId || (nextProfile && nextProfile.user_id !== userId)) return;
    const generation = authEventAttemptRef.current;
    const profileGeneration = ++profileGenerationRef.current;
    const current = () => profileGenerationRef.current === profileGeneration && !signingOutRef.current && activeAccountRef.current === userId && authEventAttemptRef.current === generation;
    if (!current() || (nextProfile && nextProfile.user_id !== userId)) return;
    if (protectedSessionRuntime) {
      if (nextProfile === null) {
        invalidateLocalAccess(userId, Error('Protected profile unavailable.'));
        return;
      }
      let expired = false;
      const assertCurrent = () => { if (expired || !current()) throw Error('Protected profile request changed.'); };
      try {
        // The coordinator verifies Auth + current server profile and commits
        // the encrypted profile and V3 grant before publishing the account.
        const opened = await withOperationTimeout(
          protectedSessionRuntime.openVerifiedAccount(userId, assertCurrent, true),
          PROFILE_REFRESH_TIMEOUT_MS, 'protected profile commit',
        );
        if (!current()) return;
        const cached = opened.cached;
        if (!cached || cached.profile.user_id !== userId || cached.profile.role !== opened.profile.role) {
          invalidateLocalAccess(userId, Error('Protected re-read failed.'));
          return;
        }
        setOfflineGrant({ user: opened.user, role: opened.profile.role, purpose: 'protected-local-read' });
        setProfile(cached.profile);
        setLastProfileSyncAt(cached.cachedAt);
        setUsingCachedProfile(!sessionRef.current);
        setIsOfflineFallback(!sessionRef.current);
      } catch (error) {
        expired = true;
        if (current()) {
          invalidateLocalAccess(userId, error);
          setIsOfflineFallback(true);
        }
        throw error;
      }
      return;
    }

    if (!nextProfile || !isStaffRole(nextProfile.role)
        || verifiedStaffRef.current?.userId !== userId || verifiedStaffRef.current?.role !== nextProfile.role) {
      updateVerifiedStaffSession(null);
    }
    if (nextProfile) {
      const syncedAt = await writeCachedProfile(nextProfile);
      if (!current()) return;
      setProfile(nextProfile);
      setLastProfileSyncAt(syncedAt);
    } else {
      await removeCachedProfile(userId);
      if (!current()) return;
      setProfile(null);
      setLastProfileSyncAt(null);
    }
    setUsingCachedProfile(false);
    setIsOfflineFallback(false);
    setOfflineGrant(null);
    // getSession may return a locally cached user; only getUser verifies it
    // against Auth before issuing a device-local customer read grant.
    if (Platform.OS !== 'web') {
      if (!nextProfile || !isCustomerRole(nextProfile.role)) {
        void clearLocalAccess().catch(error => devWarn('Could not invalidate local customer grant.', error));
        if (allowStaffProof && nextProfile && isStaffRole(nextProfile.role)) {
          const verifiedRole = nextProfile.role;
          void withOperationTimeout(getVerifiedCurrentUser(), PROFILE_REFRESH_TIMEOUT_MS, 'staff identity verification')
            .then(({ data, error }) => {
              if (!current()) return;
              if (!error && data.user?.id === userId) {
                updateVerifiedStaffSession({ userId, role: verifiedRole });
              } else {
                invalidateLocalAccess(userId, error ?? new Error('Verified identity mismatch'));
              }
            }).catch(error => {
              devWarn('Could not verify staff identity.', error);
              if (current()) invalidateLocalAccess(userId, error);
            });
        }
      } else {
        const verifiedRole = nextProfile.role;
        void withOperationTimeout(getVerifiedCurrentUser(), PROFILE_REFRESH_TIMEOUT_MS, 'offline identity verification')
          .then(async ({ data, error }) => {
            if (!current()) return;
            if (error || data.user?.id !== userId) {
              invalidateLocalAccess(userId, error ?? new Error('Verified identity mismatch'));
              return;
            }
            await rememberVerifiedLocalUser(data.user, verifiedRole).catch(cause => devWarn('Could not persist verified local customer grant.', cause));
          }).catch(error => {
            if (current()) invalidateLocalAccess(userId, error);
            devWarn('Could not verify local customer grant.', error);
          });
      }
    }
  }


  async function refreshServerProfile(userId: string, current: () => boolean, timeout: number, label: string) {
    if (!current()) return;
    if (protectedSessionRuntime) {
      await applyFreshProfile(userId, undefined);
      return;
    }
    const nextProfile = await withOperationTimeout(getProfileByUserId(userId), timeout, label);
    if (current()) await applyFreshProfile(userId, nextProfile);
  }

  async function acceptProfile(nextProfile: UserProfile) {
    if (!user || nextProfile.user_id !== user.id) {
      throw new Error('El perfil guardado no corresponde a la sesion activa.');
    }

    await applyFreshProfile(user.id, nextProfile, false);
  }

  async function refreshProfile() {
    if (!user) {
      setProfile(null);
      setUsingCachedProfile(false);
      setLastProfileSyncAt(null);
      setIsOfflineFallback(false);
      return;
    }

    const userId = user.id;
    const eventGeneration = authEventAttemptRef.current;
    const profileGeneration = ++profileGenerationRef.current;
    const current = () => activeAccountRef.current === userId && !signingOutRef.current
      && authEventAttemptRef.current === eventGeneration && profileGenerationRef.current === profileGeneration;
    try {
      await refreshServerProfile(userId, current, PROFILE_REFRESH_TIMEOUT_MS, 'profile refresh');
    } catch (error) {
      if (current()) {
        const denied = invalidateLocalAccess(userId, error);
        // A verified customer who loses connectivity during a running session
        // can retain the same navigation using the protected local customer grant.
        // Never derive the grant from the cached profile alone.
        if (!protectedSessionRuntime && !denied && Platform.OS !== 'web' && isCustomerRole(matchingProfile?.role) && isRecoverableSessionError(error)) {
          const grant = await withOperationTimeout(readVerifiedLocalUser(), LOCAL_IDENTITY_TIMEOUT_MS, 'local identity').catch((cause) => { devWarn('Local identity recovery failed; retaining fail-closed session state.', cause); return null; });
          if (current() && grant?.user.id === userId && grant.role === matchingProfile?.role) {
            const cached = await readProfileForStartup(userId);
            if (current() && cached?.profile.user_id === userId && cached.profile.role === grant.role) {
              setOfflineGrant(grant);
              setProfile(cached.profile);
              setUsingCachedProfile(true);
              setLastProfileSyncAt(cached.cachedAt);
            }
          }
        }
        if (current()) setIsOfflineFallback(true);
      }
      devWarn('Could not refresh profile; keeping local data.', error);
      throw error;
    }
  }

  function retryStartup() {
    if (signingOutRef.current) { void signOut().catch(error => devWarn('Logout retry failed.', error)); return; }
    if (hasVerifiedStaffSession) {
      void refreshProfile().catch(error => devWarn('Staff session recovery pending.', error));
      return;
    }
    authEventAttemptRef.current += 1;
    setStartupError(null);
    if (!isOfflineFallback) setLoading(true);
    setStartupAttempt((value) => value + 1);
  }

  async function signOut() {
    const currentUserId = user?.id ?? logoutAccountRef.current;
    logoutAccountRef.current = currentUserId;
    signingOutRef.current = true;
    authEventAttemptRef.current += 1;
    startupRunRef.current += 1;
    activeAccountRef.current = null;
    updateVerifiedStaffSession(null);
    setOfflineGrant(null);
    setSession(null);
    setProfile(null);
    setIsOfflineFallback(false);
    setUsingCachedProfile(false);
    setLoading(true);
    try { await clearLocalAccess(); } catch (error) { setStartupError('No se pudo cerrar la cuenta local. Reintenta.'); throw error; }
    try {
      await disableStoredExpoPushToken();
    } catch (error) {
      devWarn('Could not disable push token before sign out.', error);
    }

    const { error: signOutError } = await signOutLocal().catch(error => { devWarn('Local sign out failed.', error); return { error }; });
    if (signOutError) { setStartupError('No se pudo cerrar la cuenta. Reintenta.'); throw signOutError; }
    setOfflineGrant(null);
    if (currentUserId && !protectedSessionRuntime) {
      await Promise.allSettled([
        removeCachedProfile(currentUserId),
        clearHomeCache(currentUserId),
        clearAchievementCacheForUser(currentUserId),
        clearClientReadCache(currentUserId),
        clearLocalDogPhotos(currentUserId),
        clearPracticeActivityCache(currentUserId),
      ]);
    }

    setSession(null);
    setProfile(null);
    setStartupError(null);
    setUsingCachedProfile(false);
    setLastProfileSyncAt(null);
    setIsOfflineFallback(false);
    signingOutRef.current = false;
    logoutAccountRef.current = null;
    setLoading(false);
  }

  useEffect(() => {
    let isMounted = true;
    const runId = startupRunRef.current + 1;
    startupRunRef.current = runId;

    async function loadInitialSession() {
      setStartupError(null);
      updateVerifiedStaffSession(null);

      const eventGeneration = authEventAttemptRef.current;
      const current = () => isMounted && startupRunRef.current === runId && authEventAttemptRef.current === eventGeneration && !signingOutRef.current;
      // Read first, then publish only after the bounded operation resolves.
      // A late native read cannot resurrect an identity after timeout/logout.
      let localReadFailed = false;
      let openedLocally: LocalAccount | null = null;
      let diskExpired = false;
      if (Platform.OS !== 'web') {
        try {
          const local = await withOperationTimeout((async () => {
            if (protectedSessionRuntime) return protectedSessionRuntime.restoreAccount(() => {
              if (diskExpired || !current()) throw Error('Protected bootstrap cancelled.');
            });
            const grant = await readVerifiedLocalUser();
            if (!grant || !current()) return null;
            const cached = await readCachedProfile(grant.user.id);
            if (!cached || cached.profile.user_id !== grant.user.id || cached.profile.role !== grant.role) return null;
            return { grant, cached };
          })(), protectedSessionRuntime ? PROTECTED_IDENTITY_TIMEOUT_MS : LOCAL_IDENTITY_TIMEOUT_MS, 'local identity startup');
          if (local && current()) {
            activeAccountRef.current = local.grant.user.id;
            setSession(null);
            setOfflineGrant(local.grant);
            setProfile(local.cached.profile);
            setUsingCachedProfile(true);
            setLastProfileSyncAt(local.cached.cachedAt);
            setIsOfflineFallback(true);
            setLoading(false);
            openedLocally = local;
          }
        } catch (error) {
          diskExpired = true;
          localReadFailed = true;
          devWarn('Local identity check unavailable; opening public navigation.', error);
        }
      }
      if (isMounted && startupRunRef.current === runId) setLocalIdentityReady(true);
      if (!current()) return;
      if (!openedLocally) { setOfflineGrant(null); setProfile(null); setUsingCachedProfile(true); setIsOfflineFallback(false); }

      try {
        const { data, error } = await withOperationTimeout(
          getCurrentSession(),
          SESSION_BOOT_TIMEOUT_MS,
          'local session',
        );

        if (error) throw error;
        if (!current()) return;

        const nextSession = data.session ?? null;
        if (nextSession?.user) {
          if (activeAccountRef.current && activeAccountRef.current !== nextSession.user.id) {
            void clearLocalAccess().catch(cause => devWarn('Could not invalidate previous local identity.', cause));
            setProfile(null);
            setOfflineGrant(null);
          }
          activeAccountRef.current = nextSession.user.id;
          setUsingCachedProfile(true);
        }
        setSession(nextSession);

        if (!nextSession?.user) {
          // An empty local session is not itself evidence of an explicit logout
          // or remote revocation. Keep the verified read-only copy.
          if (openedLocally) return;
          if (!current()) return;
          // A timed-out disk read is not evidence that the persisted grant is
          // invalid. Do not delete it; a subsequent successful retry can read it.
          if (!localReadFailed) void clearLocalAccess().catch(cause => devWarn('Could not clear unused grant.', cause));
          activeAccountRef.current = null;
          setIsOfflineFallback(false);
          setOfflineGrant(null);
          setProfile(null);
          setUsingCachedProfile(localReadFailed);
          setLastProfileSyncAt(null);
          setLoading(false);
          return;
        }

        const userId = nextSession.user.id;
        const cached = openedLocally?.grant.user.id === userId
          ? openedLocally.cached : await readProfileForStartup(userId);

        if (!current()) return;

        if (cached) {
          setProfile(cached.profile);
          setUsingCachedProfile(true);
          setLastProfileSyncAt(cached.cachedAt);
          setLoading(false);

          const profileAttempt = ++profileGenerationRef.current;
          const currentProfile = () => current() && profileGenerationRef.current === profileAttempt;
          void refreshServerProfile(userId, currentProfile, PROFILE_REFRESH_TIMEOUT_MS, 'background profile refresh')
            .catch((error) => {
              if (!currentProfile()) return;
              invalidateLocalAccess(userId, error);
              setIsOfflineFallback(true);
              devWarn('UCAPSA background profile refresh failed.', error);
            });

          return;
        }

        const profileAttempt = ++profileGenerationRef.current;
        const currentProfile = () => current() && profileGenerationRef.current === profileAttempt;
        try {
          await refreshServerProfile(userId, currentProfile, FIRST_PROFILE_TIMEOUT_MS, 'first profile load');
        } catch (error) {
          if (!currentProfile()) return;

          // Only a recoverable transport failure can preserve locally verified access.
          // An unknown or definitive rejection cannot authorize a private route.
          const denied = invalidateLocalAccess(userId, error);
          if (!openedLocally && !denied) {
            setProfile(null);
            setUsingCachedProfile(false);
            setLastProfileSyncAt(null);
          }
          setIsOfflineFallback(true);
          devWarn('UCAPSA opened without a remote profile; offline fallback active.', error);
        } finally {
          if (current()) setLoading(false);
        }
      } catch (error) {
        if (!current()) return;

        // Supabase getSession reads local storage and only needs the network when the
        // stored session requires a refresh. Do not pretend we can safely recover an
        // authenticated identity here when no valid session snapshot was returned.
        devWarn('UCAPSA could not recover the local session.', error);
        if (openedLocally && isRecoverableSessionError(error)) return;
        if (!current()) return;
        if (!isRecoverableSessionError(error)) {
          void clearLocalAccess().catch(cause => devWarn('Could not invalidate offline grant.', cause));
        }
        profileGenerationRef.current += 1;
        updateVerifiedStaffSession(null);
        activeAccountRef.current = null;
        setSession(null);
        setOfflineGrant(null);
        setProfile(null);
        setIsOfflineFallback(false);
        setStartupError(STARTUP_ERROR_MESSAGE);
        setLoading(false);
      }
    }

    void loadInitialSession();

    return () => {
      isMounted = false;
    };
  }, [startupAttempt]);

  useEffect(() => {
    let isMounted = true;

    const { data: listener } = subscribeToAuthState((event, nextSession) => {
      if (!isMounted || event === 'INITIAL_SESSION' || signingOutRef.current) return;
      // A real auth event supersedes the pending disk identity check, but
      // don't render a public fallback before its replacement disk read.
      if (Platform.OS === 'web' || !nextSession?.user) setLocalIdentityReady(true);

      if (!nextSession?.user) {
        authEventAttemptRef.current += 1;
        startupRunRef.current += 1;
        activeAccountRef.current = null;
        updateVerifiedStaffSession(null);
        void clearLocalAccess().catch(error => devWarn('Could not invalidate local identity after sign-out.', error));
        setSession(null);
        setProfile(null);
        setStartupError(null);
        setUsingCachedProfile(false);
        setLastProfileSyncAt(null);
        setIsOfflineFallback(false);
        setOfflineGrant(null);
        setLoading(false);
        return;
      }

      const previousAccount = activeAccountRef.current;
      const switched = previousAccount !== nextSession.user.id;
      if (switched) {
        authEventAttemptRef.current += 1;
        startupRunRef.current += 1;
        activeAccountRef.current = nextSession.user.id;
        updateVerifiedStaffSession(null);
        // A native Auth event can precede disk bootstrap. An unknown active
        // account is not necessarily a different account; compare the protected
        // grant before deleting it. A known switch still invalidates immediately.
        if (previousAccount !== null || Platform.OS === 'web') {
          void clearLocalAccess().catch(error => devWarn('Could not invalidate previous local identity.', error));
        }
        setProfile(null);
        setOfflineGrant(null);
        setLastProfileSyncAt(null);
      }
      setSession(nextSession);
      setStartupError(null);
      setLoading(false);

      if (!switched && !shouldReloadProfile(event)) return;
      setUsingCachedProfile(true);

      const eventAttempt = authEventAttemptRef.current + 1;
      authEventAttemptRef.current = eventAttempt;
      startupRunRef.current += 1;
      const userId = nextSession.user.id;

      void (async () => {
        const eventCurrent = () => isMounted && authEventAttemptRef.current === eventAttempt
          && activeAccountRef.current === userId && !signingOutRef.current;
        if (protectedSessionRuntime) {
          if (previousAccount === null) {
            let expired = false;
            const local = await withOperationTimeout(
              protectedSessionRuntime.restoreAccount(() => {
                if (expired || !eventCurrent()) throw Error('Protected Auth bootstrap cancelled.');
              }, userId), PROTECTED_IDENTITY_TIMEOUT_MS, 'protected identity auth event',
            ).catch(error => { expired = true; devWarn('Protected Auth bootstrap unavailable.', error); return null; });
            if (!eventCurrent()) return;
            if (local) {
              setOfflineGrant(local.grant);
              setProfile(local.cached.profile);
              setLastProfileSyncAt(local.cached.cachedAt);
              setUsingCachedProfile(true);
              setIsOfflineFallback(true);
            }
          }
          if (!eventCurrent()) return;
        } else {
          const grant = Platform.OS !== 'web' && (!switched || previousAccount === null)
            ? await withOperationTimeout(readVerifiedLocalUser(), LOCAL_IDENTITY_TIMEOUT_MS, 'local identity auth event')
              .catch(error => { devWarn('Local identity unavailable after Auth event.', error); return null; })
            : null;
          if (!eventCurrent()) return;
          if (Platform.OS !== 'web' && (grant ? grant.user.id !== userId : previousAccount === null)) {
            // No matching protected identity: do not expose the former account.
            void clearLocalAccess().catch(error => devWarn('Could not invalidate mismatched local identity.', error));
          }
          const cached = await readProfileForStartup(userId);
          if (!eventCurrent()) return;

          if (cached && verifiedStaffRef.current?.userId !== userId) {
            setProfile(cached.profile);
            setUsingCachedProfile(true);
            setLastProfileSyncAt(cached.cachedAt);
            if (grant?.user.id === userId && cached.profile.user_id === userId && cached.profile.role === grant.role) {
              setOfflineGrant(grant);
              setIsOfflineFallback(true);
            } else {
              // A cache without a matching grant cannot confer local access.
              setOfflineGrant(null);
            }
          }
        }
        setLocalIdentityReady(true);

        const profileAttempt = ++profileGenerationRef.current;
        const currentProfile = () => isMounted && authEventAttemptRef.current === eventAttempt
          && profileGenerationRef.current === profileAttempt;
        try {
          await refreshServerProfile(userId, currentProfile, PROFILE_REFRESH_TIMEOUT_MS, `auth:${event}`);
        } catch (error) {
          if (!currentProfile()) return;
          invalidateLocalAccess(userId, error);
          setIsOfflineFallback(true);
          devWarn(`Could not refresh profile after ${event}; keeping local data.`, error);
        }
      })();
    });

    return () => {
      isMounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  // Primer expediente: coincidencia de correo Auth O telefono del perfil,
  // incluso sin OTP; el servidor atomiza el reclamo. Otro intento crea una
  // solicitud a Administracion y no transfiere datos.
  // Los expedientes posteriores esperan confirmación explícita.
  useEffect(() => {
    if (!preregistrationEnabled) return;
    const userId = session?.user.id ?? null;
    if (!userId) {
      claimAttemptKeyRef.current = null;
      setPreregistrationLinkOffer(null);
      setPreregistrationLinkedNotice(null);
      return;
    }
    if (isOfflineFallback || usingCachedProfile || profile?.user_id !== userId) return;
    const emailConfirmed = session?.user.email_confirmed_at ?? '';
    const phoneConfirmed = session?.user.phone_confirmed_at ?? '';
    const attemptKey = [userId, phoneConfirmed, emailConfirmed,
      profile?.phone ?? '', profile?.email ?? '', profile?.preregistration_contact_email ?? ''].join('|');
    if (claimAttemptKeyRef.current === attemptKey) return;
    claimAttemptKeyRef.current = attemptKey;
    let active = true;
    void (async () => {
      const result = await previewMyPreregisteredDogs();
      if (!active || claimAttemptKeyRef.current !== attemptKey) return;
      if (result.status !== 'available' || result.count < 1) {
        if (result.status === 'conflict') {
          // Un segundo intento sobre un expediente ya vinculado crea una
          // solicitud para Administración. Nunca transfiere expedientes.
          await requestMyPreregistrationLinkReview();
        }
        setPreregistrationLinkOffer(null);
        return;
      }
      if (result.autoFirst) {
        const claimed = await claimMyFirstPreregisteredDogs();
        if (!active || claimAttemptKeyRef.current !== attemptKey) return;
        if (claimed.status === 'linked' && claimed.linkedDogs > 0) {
          // Vincular una preinscripción también puede activar una membresía
          // autorizada: volver a cargar el rol del backend en esta misma sesión.
          await Promise.all([clearClientReadCache(userId), clearHomeCache(userId), clearLocalDogPhotos(userId), clearAchievementCacheForUser(userId)]);
          const nextProfile = await getProfileByUserId(userId);
          if (!active || claimAttemptKeyRef.current !== attemptKey) return;
          await applyFreshProfile(userId, nextProfile);
          if (active && claimAttemptKeyRef.current === attemptKey) {
            setPreregistrationLinkOffer(null);
            setPreregistrationLinkedNotice({ userId, count: claimed.linkedDogs });
            setPreregistrationSyncVersion((value) => value + 1);
          }
          return;
        }
        if (claimed.status === 'conflict') {
          await requestMyPreregistrationLinkReview();
        }
        if (claimed.status !== 'requires_approval') {
          setPreregistrationLinkOffer(null);
          return;
        }
      }
      // Un segundo expediente exige la decisión del titular y la aprobación
      // específica de Admin validada también por el RPC del servidor.
      setPreregistrationLinkOffer({ userId, count: result.count });
    })().catch((error) => {
      if (active && claimAttemptKeyRef.current === attemptKey) {
        claimAttemptKeyRef.current = null;
      }
      devWarn('No se pudo completar la revisión de preinscripción.', error);
    });
    return () => { active = false; };
  }, [session?.user.id, session?.user.phone_confirmed_at,
    session?.user.email_confirmed_at, profile?.user_id,
    profile?.phone, profile?.email, profile?.preregistration_contact_email,
    usingCachedProfile, isOfflineFallback]);

  async function confirmPreregistrationLink() {
    const offer = preregistrationLinkOffer;
    if (!offer || preregistrationLinkBusy || !session?.user ||
        session.user.id !== offer.userId || isOfflineFallback) return;
    setPreregistrationLinkBusy(true);
    try {
      // El servidor comprueba de nuevo la identidad y los conflictos.
      const result = await claimMyPreregisteredDogs();
      if (result.status === 'conflict') {
        throw new Error('Los contactos no coinciden de forma segura. Solicita revisión a Administración.');
      }
      if (result.status !== 'linked' && result.status !== 'none') {
        throw new Error('La preinscripción todavía no está disponible para vincularse.');
      }
      setPreregistrationLinkOffer(null);
      if (result.linkedDogs > 0) {
        await Promise.all([clearClientReadCache(offer.userId), clearHomeCache(offer.userId), clearLocalDogPhotos(offer.userId), clearAchievementCacheForUser(offer.userId)]);
        setPreregistrationLinkedNotice({ userId: offer.userId, count: result.linkedDogs });
        setPreregistrationSyncVersion((value) => value + 1);
        // El claim ya fue confirmado; un fallo al refrescar no debe parecer un fallo de vinculación.
        try {
          const nextProfile = await getProfileByUserId(offer.userId);
          if (nextProfile?.user_id === offer.userId) await applyFreshProfile(offer.userId, nextProfile);
        } catch (error) {
          devWarn('Vinculación confirmada; perfil de Socio pendiente de actualizar.', error);
        }
      }
    } finally {
      setPreregistrationLinkBusy(false);
    }
  }

  function dismissPreregistrationLink() {
    setPreregistrationLinkOffer(null);
  }

  function dismissPreregistrationLinkedNotice() {
    setPreregistrationLinkedNotice(null);
  }

  // Reapertura tras "Ahora no" y vinculo automático inicial.
  // El contacto escrito en el perfil se acepta solo en el primer reclamo.
  async function reviewPreregistrationLink():
    Promise<'available' | 'none' | 'unverified' | 'not_applicable' | 'conflict' | 'linked' | 'requested'> {
    if (!preregistrationEnabled || !session?.user || isOfflineFallback ||
        usingCachedProfile || profile?.user_id !== session.user.id) return 'not_applicable';
    const userId = session.user.id;
    // Una autorización explícita de Administración habilita la consulta
    // aunque el contacto Auth todavía no esté confirmado.
    const result = await previewMyPreregisteredDogs();
    if (result.status === 'conflict') {
      const requestStatus = await requestMyPreregistrationLinkReview();
      return requestStatus === 'requested' ? 'requested' : 'conflict';
    }
    if (result.status === 'available' && result.count > 0 && result.autoFirst) {
      const claimed = await claimMyFirstPreregisteredDogs();
      if (claimed.status === 'linked' && claimed.linkedDogs > 0) {
        await Promise.all([clearClientReadCache(userId), clearHomeCache(userId), clearLocalDogPhotos(userId), clearAchievementCacheForUser(userId)]);
        setPreregistrationLinkOffer(null);
        setPreregistrationLinkedNotice({ userId, count: claimed.linkedDogs });
        setPreregistrationSyncVersion((value) => value + 1);
        // La ruta de Ajustes también debe reflejar la membresía recién activada.
        try {
          const nextProfile = await getProfileByUserId(userId);
          if (nextProfile?.user_id === userId) await applyFreshProfile(userId, nextProfile);
        } catch (error) {
          devWarn('Vinculación desde Ajustes confirmada; perfil pendiente de actualizar.', error);
        }
        return 'linked';
      }
      if (claimed.status === 'conflict') {
        const requestStatus = await requestMyPreregistrationLinkReview();
        return requestStatus === 'requested' ? 'requested' : 'conflict';
      }
      if (claimed.status !== 'requires_approval') return claimed.status;
    }
    if (result.status === 'available' && result.count > 0) {
      setPreregistrationLinkOffer({ userId, count: result.count });
    }
    return result.status;
  }

  // Listen throughout the provider lifetime, including the first offline boot.
  // The grant still opens immediately; this only requests the existing Auth path.
  const recoveryRef = useRef(() => {});
  recoveryRef.current = () => {
    if ((isOfflineFallback || usingCachedProfile || startupError) && !loading && !signingOutRef.current) retryStartup();
  };
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') recoveryRef.current();
    });
    const unsubscribeNetwork = subscribeToNetworkRecovery(() => {
      if (AppState.currentState === 'active') recoveryRef.current();
    });
    return () => { subscription.remove(); unsubscribeNetwork(); };
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({
      session,
      user,
      profile: matchingProfile,
      role,
      loading,
      localIdentityReady,
      startupError,
      usingCachedProfile,
      lastProfileSyncAt,
      isOfflineFallback,
      localReadOnly,
      protectedStorageRequired: Boolean(protectedSessionRuntime),
      staffSessionContinuity,
      preregistrationSyncVersion,
      preregistrationLinkOffer: preregistrationLinkOffer && preregistrationLinkOffer.userId === user?.id
        ? preregistrationLinkOffer.count : null,
      preregistrationLinkBusy,
      preregistrationLinkedNotice: preregistrationLinkedNotice && preregistrationLinkedNotice.userId === user?.id
        ? preregistrationLinkedNotice.count : null,
      dismissPreregistrationLinkedNotice,
      confirmPreregistrationLink,
      dismissPreregistrationLink,
      reviewPreregistrationLink,
      isAdmin,
      isTrainer,
      isStaff,
      capabilities,
      refreshProfile,
      acceptProfile,
      retryStartup,
      signOut,
    }),
    [
      session,
      user,
      profile,
      role,
      loading,
      localIdentityReady,
      startupError,
      usingCachedProfile,
      lastProfileSyncAt,
      isOfflineFallback,
      localReadOnly,
      staffSessionContinuity,
      preregistrationSyncVersion,
      preregistrationLinkOffer,
      preregistrationLinkBusy,
      preregistrationLinkedNotice,
      isAdmin,
      isTrainer,
      isStaff,
      capabilities,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const context = useContext(SessionContext);

  if (!context) {
    throw new Error('useSession must be used inside SessionProvider.');
  }

  return context;
}


