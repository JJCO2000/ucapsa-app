import AsyncStorage from '@react-native-async-storage/async-storage';
import { devWarn } from '../lib/client-diagnostics';
import type { User } from '@supabase/supabase-js';
import type { AppRole } from '../types/app.types';
import { offlineIdentityStorage } from './offline-identity-storage';

const KEY = 'ucapsa.offline.customer.v2';
const INSTALL_MARKER = 'ucapsa:offline-customer-install:v2';
const LEGACY_KEY = 'ucapsa:offline-last-verified-user:v1';
type CustomerRole = Extract<AppRole, 'client' | 'member'>;
type LocalIdentity = { version: 2; user_id: string; role: CustomerRole; verified_at: string };
export type VerifiedLocalCustomer = { user: User; role: CustomerRole };
export function isCustomerRole(role: unknown): role is CustomerRole { return role === 'client' || role === 'member'; }
let epoch = 0;
let pending: Promise<unknown> = Promise.resolve();
function serial<T>(operation: () => Promise<T>): Promise<T> {
  const next = pending.then(operation, operation);
  pending = next.catch(error => { devWarn('Local identity mutation failed.', error); });
  return next;
}

// Call only after server-verified identity and a fresh profile for that same user.
// No tokens, contact details or staff roles belong in this local grant.
export async function rememberVerifiedLocalUser(user: User, role: AppRole): Promise<void> {
  if (!isCustomerRole(role)) { await clearVerifiedLocalUser(); return; }
  const generation = epoch;
  await serial(async () => {
    if (epoch !== generation) return;
    const record: LocalIdentity = { version: 2, user_id: user.id, role, verified_at: new Date().toISOString() };
    const raw = JSON.stringify(record);
    await offlineIdentityStorage.write(KEY, raw);
    // The installation marker prevents a Keychain entry that survived uninstall
    // from enabling offline identity in a new installation.
    await AsyncStorage.setItem(INSTALL_MARKER, record.verified_at);
    await AsyncStorage.removeItem(LEGACY_KEY);
  });
}
export async function readVerifiedLocalUser(): Promise<VerifiedLocalCustomer | null> {
  const generation = epoch;
  try {
    return await serial(async () => {
      const raw = await offlineIdentityStorage.read(KEY);
      const marker = await AsyncStorage.getItem(INSTALL_MARKER);
      if (!raw || !marker || epoch !== generation) return null;
      const record = JSON.parse(raw) as Partial<LocalIdentity>;
      // Timestamp is provenance, not a local-access deadline. Clock changes
      // and old snapshots must never revoke a verified customer grant.
      const verified = Date.parse(record.verified_at ?? '');
      if (record.version !== 2 || typeof record.user_id !== 'string'
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(record.user_id)
        || !isCustomerRole(record.role) || marker !== record.verified_at
        || !Number.isFinite(verified)) return null;
      return { user: { id: record.user_id, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: record.verified_at! }, role: record.role };
    });
  } catch (error) {
    devWarn('Cannot read offline verified identity; no local fallback.', error);
    return null;
  }
}

export async function clearVerifiedLocalUser(): Promise<void> {
  epoch += 1;
  await serial(async () => {
    // Removing the marker first also invalidates a grant if native deletion fails.
    await AsyncStorage.multiRemove([INSTALL_MARKER, LEGACY_KEY]);
    await offlineIdentityStorage.remove(KEY);
  });
}
