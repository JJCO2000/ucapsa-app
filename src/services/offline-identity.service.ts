import LocalStorage, { storageKeys } from './offline/local-storage';
import { devWarn } from '../lib/client-diagnostics';
import type { User } from '@supabase/supabase-js';
import type { AppRole } from '../types/app.types';
import { offlineIdentityStorage } from './offline-identity-storage';

const KEY = storageKeys.identityGrant;
const INSTALL_MARKER = storageKeys.identityInstallMarker;
const LEGACY_KEY = storageKeys.legacyIdentity;
type CustomerRole = Extract<AppRole, 'client' | 'member'>;
type LocalIdentity = { version: 2; user_id: string; role: CustomerRole; verified_at: string }
  | { version: 3; user_id: string; role: AppRole; verified_at: string; purpose: 'protected-local-read' };
export type VerifiedLocalCustomer = { user: User; role: CustomerRole };
export type VerifiedProtectedLocalAccount = { user: User; role: AppRole; purpose: 'protected-local-read' };
export function isCustomerRole(role: unknown): role is CustomerRole { return role === 'client' || role === 'member'; }
export function isAppRole(role: unknown): role is AppRole {
  return isCustomerRole(role) || role === 'trainer' || role === 'admin' || role === 'super_admin';
}
let epoch = 0;
let pending: Promise<unknown> = Promise.resolve();
function serial<T>(operation: () => Promise<T>): Promise<T> {
  const next = pending.then(operation, operation);
  pending = next.catch(error => { devWarn('Local identity mutation failed.', error); });
  return next;
}

// Both formats share one physical slot, installation marker and mutation queue.
// V2 remains the compatibility customer-only grant; V3 belongs exclusively to
// the protected storage candidate and cannot unlock the current runtime.
async function persistIdentity(record: LocalIdentity, assertCurrent: () => void = () => {}) {
  const generation = epoch;
  await serial(async () => {
    if (epoch !== generation) {
      if (record.version === 3) throw Error('Local identity changed.');
      return;
    }
    assertCurrent();
    // Changing to protected format invalidates the previous marker even if
    // storage fails during issuance. No same-millisecond marker can revive it.
    if (record.version === 3) await LocalStorage.removeItem(INSTALL_MARKER);
    try {
      await offlineIdentityStorage.write(KEY, JSON.stringify(record));
      assertCurrent();
      if (epoch !== generation) {
        if (record.version === 3) throw Error('Local identity changed.');
        return;
      }
      await LocalStorage.setItem(INSTALL_MARKER, record.verified_at);
      assertCurrent();
      if (epoch !== generation) {
        if (record.version === 3) throw Error('Local identity changed.');
        return;
      }
      await LocalStorage.removeItem(LEGACY_KEY);
    } catch (error) {
      // A partial or cancelled issuance must not leave a usable marker.
      if (record.version === 3) await LocalStorage.removeItem(INSTALL_MARKER);
      throw error;
    }
  });
}

// Call only after server-verified identity and a fresh profile for that same user.
export async function rememberVerifiedLocalUser(user: User, role: AppRole): Promise<void> {
  if (!isCustomerRole(role)) { await clearVerifiedLocalUser(); return; }
  await persistIdentity({ version: 2, user_id: user.id, role, verified_at: new Date().toISOString() });
}

// Candidate only: call after fresh server identity/profile AND committed
// encrypted profile validation. This is NOT a token or permission to write
// remotely, and the existing app never consumes this grant.
export async function rememberVerifiedProtectedUser(user: User, role: AppRole, assertCurrent: () => void): Promise<void> {
  if (!isAppRole(role)) throw Error('Invalid protected local role.');
  await persistIdentity({ version: 3, user_id: user.id, role, verified_at: new Date().toISOString(), purpose: 'protected-local-read' }, assertCurrent);
}

async function readIdentity(): Promise<{record: LocalIdentity; user: User} | null> {
  const generation = epoch;
  try {
    return await serial(async () => {
      const raw = await offlineIdentityStorage.read(KEY);
      const marker = await LocalStorage.getItem(INSTALL_MARKER);
      if (!raw || !marker || epoch !== generation) return null;
      const record = JSON.parse(raw) as Partial<LocalIdentity>;
      const validFormat = (record.version === 2 && isCustomerRole(record.role))
        || (record.version === 3 && record.purpose === 'protected-local-read' && isAppRole(record.role));
      // Timestamp is provenance, not an access deadline.
      const verified = Date.parse(record.verified_at ?? '');
      if (!validFormat || typeof record.user_id !== 'string'
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(record.user_id)
        || marker !== record.verified_at || !Number.isFinite(verified)) return null;
      return { record: record as LocalIdentity, user: { id: record.user_id, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: record.verified_at! } };
    });
  } catch (error) {
    devWarn('Cannot read offline verified identity; no local fallback.', error);
    return null;
  }
}

export async function readVerifiedLocalUser(): Promise<VerifiedLocalCustomer | null> {
  const local = await readIdentity();
  return local?.record.version === 2 ? {user: local.user, role: local.record.role} : null;
}

export async function readVerifiedProtectedUser(): Promise<VerifiedProtectedLocalAccount | null> {
  const local = await readIdentity();
  return local?.record.version === 3 ? {user: local.user, role: local.record.role, purpose: local.record.purpose} : null;
}

export async function clearVerifiedLocalUser(): Promise<void> {
  epoch += 1;
  await serial(async () => {
    // Removing the marker first also invalidates a grant if native deletion fails.
    await LocalStorage.multiRemove([INSTALL_MARKER, LEGACY_KEY]);
    await offlineIdentityStorage.remove(KEY);
  });
}


