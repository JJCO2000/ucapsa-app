import AsyncStorage from '@react-native-async-storage/async-storage';

import { devWarn } from '../lib/client-diagnostics';
import { createKeyedMutationSerializer } from '../utils/keyed-async.utils';

import type {
  MemberVisit,
  Membership,
  MembershipStatus,
  MyPaymentOverview,
  ProgramClassCancellation,
  ProgramEnrollmentWithDetails,
  ProgramSchedule,
  UcapsaProgram,
} from '../types/app.types';

const serializeCacheMutation = createKeyedMutationSerializer();
const cacheGenerations = new Map<string, number>();

export function getClientCacheGeneration(scope: string): number {
  return cacheGenerations.get(scope) ?? 0;
}

export function assertClientCacheGeneration(scope: string, generation: number): void {
  if (getClientCacheGeneration(scope) !== generation) throw new Error('Local cache invalidated.');
}

export type CachedResource<T> = {
  version: 1;
  scope: string;
  resource: string;
  saved_at: string;
  data: T;
};

export type CalendarClassesOfflineSnapshot = {
  programs: UcapsaProgram[];
  schedules: ProgramSchedule[];
  cancellations: ProgramClassCancellation[];
};

export type MembershipOfflineSummary = {
  member_number: string | null;
  status: MembershipStatus | null;
  start_date: string | null;
  end_date: string | null;
  current_payment_status: Membership['current_payment_status'];
  last_payment_at: string | null;
  updated_at: string | null;
};

export type PaymentOfflineSummary = Pick<
  MyPaymentOverview,
  | 'outstanding_total'
  | 'attention_total'
  | 'future_total'
  | 'overdue_count'
  | 'legacy_membership_pending'
>;

export type MemberVisitOfflineSummary = Pick<MemberVisit, 'id' | 'visit_date' | 'visited_at' | 'source'>;

const CACHE_PREFIX = 'ucapsa:client-read:v1:';

// Legacy read key stays byte-for-byte identical until the verified migration.
export function legacyCustomerValueCacheKey(scope: string): string {
  return `ucapsa:customer-value:v1:${scope}`;
}

export const clientReadKeys = {
  announcements: 'announcements',
  announcementFeed: 'announcement-feed',
  introAgenda: 'intro-agenda',
  calendarAgenda: 'calendar-agenda',
  calendarEvents: 'calendar-events',
  calendarEventCancellations: 'calendar-event-cancellations',
  calendarClasses: 'calendar-classes',
  calendarClassBundle: 'calendar-class-bundle',
  programs: 'programs',
  dogs: 'dogs',
  achievementCatalog: 'achievement-catalog',
  membership: 'membership',
  deletionStatus: 'deletion-status',
  paymentSummary: 'payment-summary',
  memberVisits: 'member-visits',
  customerValue: 'customer-value',
} as const;

function key(scope: string, resource: string) {
  return `${CACHE_PREFIX}${scope}:${resource}`;
}

const observers = new Map<string, Set<(snapshot: CachedResource<unknown>) => void>>();

export function subscribeClientResource<T>(scope: string, resource: string, listener: (data: T) => void): () => void {
  return subscribeClientResourceSnapshot<T>(scope, resource, snapshot => listener(snapshot.data));
}

export function subscribeClientResourceSnapshot<T>(scope: string, resource: string, listener: (snapshot: CachedResource<T>) => void): () => void {
  const resourceKey = key(scope, resource);
  const group = observers.get(resourceKey) ?? new Set();
  const notify = (snapshot: CachedResource<unknown>) => listener(snapshot as CachedResource<T>);
  group.add(notify);
  observers.set(resourceKey, group);
  return () => { group.delete(notify); if (group.size === 0) observers.delete(resourceKey); };
}

function publishResource(scope: string, resource: string, snapshot: CachedResource<unknown>) {
  for (const listener of observers.get(key(scope, resource)) ?? []) {
    try { listener(snapshot); } catch (error) { devWarn('Could not notify local cache observer.', error); }
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export async function readClientResource<T>(scope: string, resource: string): Promise<CachedResource<T> | null> {
  const generation = getClientCacheGeneration(scope);
  try {
    const raw = await AsyncStorage.getItem(key(scope, resource));
    // A read that began before logout/revocation cannot return private data.
    assertClientCacheGeneration(scope, generation);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!isObject(parsed) || parsed.version !== 1 || parsed.scope !== scope || parsed.resource !== resource || typeof parsed.saved_at !== 'string' || !Object.prototype.hasOwnProperty.call(parsed, 'data')) {
      // A read must never delete a concurrent committed write or a future
      // schema version. Leave invalid data unread; a verified write replaces it.
      return null;
    }
    return parsed as CachedResource<T>;
  } catch (error) {
    devWarn('Could not read client resource cache.', error);
    return null;
  }
}

export async function writeClientResource<T>(scope: string, resource: string, data: T, strict = false, generation = getClientCacheGeneration(scope), savedAt?: string): Promise<CachedResource<T>> {
  return serializeCacheMutation(scope, async () => {
    assertClientCacheGeneration(scope, generation);
    const payload: CachedResource<T> = {
      version: 1,
      scope,
      resource,
      saved_at: savedAt ?? new Date().toISOString(),
      data,
    };
    let persisted = false;
    try {
      await AsyncStorage.setItem(key(scope, resource), JSON.stringify(payload));
      persisted = true;
    } catch (error) {
      // La cache offline nunca debe convertir una lectura remota correcta en error.
      devWarn('Could not persist client resource cache.', error);
      if (strict) throw error;
    }
    assertClientCacheGeneration(scope, generation);
    // Invalidation must not publish an expired snapshot, even on a successful disk write.
    // The queued clear removes it before logout completes.
    if (persisted) publishResource(scope, resource, payload);
    return payload;
  });
}

export async function clearClientReadCache(scope: string): Promise<void> {
  cacheGenerations.set(scope, getClientCacheGeneration(scope) + 1);
  return serializeCacheMutation(scope, async () => {
    try {
      const keys = await AsyncStorage.getAllKeys();
      const prefix = `${CACHE_PREFIX}${scope}:`;
      const matches = keys.filter((item) => item.startsWith(prefix) || item === legacyCustomerValueCacheKey(scope));
      if (matches.length > 0) await AsyncStorage.multiRemove(matches);
    } catch (error) {
      // No bloquear logout por un fallo del almacenamiento local.
      devWarn('Could not clear client resource cache.', error);
    }
  });
}

export function sanitizeProgramRowsForCache(rows: ProgramEnrollmentWithDetails[]): ProgramEnrollmentWithDetails[] {
  return rows.map((row) => ({
    ...row,
    enrollment: {
      ...row.enrollment,
      qr_token: '',
      notes: null,
    },
    profile: row.profile
      ? {
          ...row.profile,
          email: '',
          phone: null,
        }
      : null,
    attendances: row.attendances.map((attendance) => ({
      ...attendance,
      notes: null,
    })),
  }));
}

export function createMembershipOfflineSummary(membership: Membership | null): MembershipOfflineSummary {
  return {
    member_number: membership?.member_number ?? null,
    status: membership?.status ?? null,
    start_date: membership?.start_date ?? null,
    end_date: membership?.end_date ?? null,
    current_payment_status: membership?.current_payment_status ?? null,
    last_payment_at: membership?.last_payment_at ?? null,
    updated_at: membership?.updated_at ?? null,
  };
}

export function createPaymentOfflineSummary(overview: MyPaymentOverview): PaymentOfflineSummary {
  return {
    outstanding_total: overview.outstanding_total,
    attention_total: overview.attention_total,
    future_total: overview.future_total,
    overdue_count: overview.overdue_count,
    legacy_membership_pending: overview.legacy_membership_pending,
  };
}
