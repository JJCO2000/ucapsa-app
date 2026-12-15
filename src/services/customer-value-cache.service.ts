import AsyncStorage from '@react-native-async-storage/async-storage';

import { devWarn } from '../lib/client-diagnostics';
import { getClientCacheGeneration, assertClientCacheGeneration, clientReadKeys, readClientResource, writeClientResource } from './client-read-cache.service';

import { normalizeLifetimeMembershipSnapshot } from './customer-value-merge.service';
import type { CustomerValueSnapshot } from './customer-value.service';

type CustomerValueCachePayload = {
  version: 1;
  user_id: string;
  saved_at: string;
  snapshot: CustomerValueSnapshot;
};

const CUSTOMER_VALUE_CACHE_PREFIX = 'ucapsa:customer-value:v1:';

function cacheKey(userId: string) {
  return `${CUSTOMER_VALUE_CACHE_PREFIX}${userId}`;
}

function isCachePayload(value: unknown, userId: string): value is CustomerValueCachePayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Partial<CustomerValueCachePayload>;
  return Boolean(
    candidate.version === 1 &&
    candidate.user_id === userId &&
    typeof candidate.saved_at === 'string' &&
    candidate.snapshot &&
    candidate.snapshot.version === 1 &&
    candidate.snapshot.userId === userId,
  );
}

export async function readCustomerValueSnapshotCache(
  userId: string,
): Promise<{ savedAt: string; snapshot: CustomerValueSnapshot } | null> {
  try {
    const generation = getClientCacheGeneration(userId);
    const current = await readClientResource<CustomerValueSnapshot>(userId, clientReadKeys.customerValue);
    assertClientCacheGeneration(userId, generation);
    if (current?.data.userId === userId && current.data.version === 1) {
      return { savedAt: current.saved_at, snapshot: normalizeLifetimeMembershipSnapshot(current.data) };
    }
    // Read old installs until the first successful committed write. Never
    // erase the predecessor on a failed refresh.
    const raw = await AsyncStorage.getItem(cacheKey(userId));
    assertClientCacheGeneration(userId, generation);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as unknown;
    if (!isCachePayload(parsed, userId)) {
      await AsyncStorage.removeItem(cacheKey(userId));
      return null;
    }

    return {
      savedAt: parsed.saved_at,
      snapshot: normalizeLifetimeMembershipSnapshot(parsed.snapshot),
    };
  } catch (error) {
    devWarn('Could not read customer value cache.', error);
    return null;
  }
}

// Never publish an uncommitted remote projection to Home. A partial refresh
// preserves the previous freshness timestamp instead of resetting the 72h clock.
export async function writeCustomerValueSnapshotCache(
  snapshot: CustomerValueSnapshot,
  generation = getClientCacheGeneration(snapshot.userId),
  savedAt = new Date().toISOString(),
): Promise<{ savedAt: string; snapshot: CustomerValueSnapshot } | null> {
  try {
    const normalizedSnapshot = normalizeLifetimeMembershipSnapshot(snapshot);
    const committed = await writeClientResource(snapshot.userId, clientReadKeys.customerValue,
      normalizedSnapshot, true, generation, savedAt);
    return { savedAt: committed.saved_at, snapshot: committed.data };
  } catch (error) {
    devWarn('Could not persist customer value cache.', error);
    return null;
  }
}
