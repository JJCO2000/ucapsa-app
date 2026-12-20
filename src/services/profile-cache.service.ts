import LocalStorage, { storageKeys, type LocalStorageBackend } from './offline/local-storage';

import { devWarn } from '../lib/client-diagnostics';
import type { UserProfile } from '../types/app.types';

export type CachedProfileRecord = {
  version: 1;
  cachedAt: string;
  profile: UserProfile;
};

function profileCacheKey(userId: string) {
  return storageKeys.profile(userId);
}

export async function readCachedProfile(userId: string, backend: Pick<LocalStorageBackend, 'getItem' | 'removeItem'> = LocalStorage): Promise<CachedProfileRecord | null> {
  try {
    const raw = await backend.getItem(profileCacheKey(userId));
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<CachedProfileRecord> | null;
    const cachedProfile = parsed?.profile as UserProfile | undefined;

    if (
      parsed?.version !== 1 ||
      typeof parsed.cachedAt !== 'string' ||
      !cachedProfile ||
      cachedProfile.user_id !== userId
    ) {
      await backend.removeItem(profileCacheKey(userId));
      return null;
    }

    return {
      version: 1,
      cachedAt: parsed.cachedAt,
      profile: cachedProfile,
    };
  } catch (error) {
    devWarn('Could not read cached UCAPSA profile.', error);
    return null;
  }
}

// Strict writer for protected provisioning. A failed commit must not issue
// an identity grant; the caller supplies the still-unpublished SQLCipher backend.
export async function writeCachedProfileToBackend(profile: UserProfile, backend: Pick<LocalStorageBackend, 'setItem'>): Promise<string> {
  const cachedAt = new Date().toISOString();
  const record: CachedProfileRecord = { version: 1, cachedAt, profile };
  await backend.setItem(profileCacheKey(profile.user_id), JSON.stringify(record));
  return cachedAt;
}

export async function writeCachedProfile(profile: UserProfile): Promise<string> {
  try {
    return await writeCachedProfileToBackend(profile, LocalStorage);
  } catch (error) {
    devWarn('Could not cache UCAPSA profile.', error);
    return new Date().toISOString();
  }
}

export async function removeCachedProfile(userId: string): Promise<void> {
  try {
    await LocalStorage.removeItem(profileCacheKey(userId));
  } catch (error) {
    devWarn('Could not remove cached UCAPSA profile.', error);
  }
}


