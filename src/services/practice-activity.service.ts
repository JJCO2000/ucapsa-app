import AsyncStorage from '@react-native-async-storage/async-storage';

import { WEEKLY_PRACTICE_GOAL } from '../constants/practice';
import { devWarn } from '../lib/client-diagnostics';
import { supabase } from '../lib/supabase';
import { getClientCacheGeneration, assertClientCacheGeneration } from './client-read-cache.service';
import { createKeyedMutationSerializer, createKeyedInFlightCoalescer } from '../utils/keyed-async.utils';
import { readCompleteSnapshot } from '../utils/complete-snapshot.utils';
import { withOperationTimeout, DEFAULT_READ_TIMEOUT_MS } from '../utils/async.utils';
import type { PracticeSession } from '../types/app.types';
import {
  buildPracticeEngagementStats,
  localDateKey,
  startOfLocalWeek,
  type PracticeActivityEntry,
  type PracticeActivitySnapshot,
} from './practice.domain';
import {
  readPendingPracticeSessionsStrict as readPending,
  subscribePracticeOutbox, reconcilePracticeReceipts,
  type PendingPracticeSession,
} from './practice-outbox.service';
import { flushPendingPracticeSessions } from './practice-sync.service';

export type WeeklyPracticeSummary = {
  count: number;
  goal: number;
  weekStart: string;
  sessions: PracticeSession[];
};

const PRACTICE_ACTIVITY_CACHE_PREFIX = 'ucapsa:practice-activity:v1:';
const serializeActivity = createKeyedMutationSerializer();
const coalesceActivity = createKeyedInFlightCoalescer<PracticeActivitySnapshot>();
const listeners = new Map<string, Set<() => void>>();
function publish(userId: string) {
  for (const listener of listeners.get(userId) ?? []) {
    try { listener(); } catch (error) { devWarn('Practice activity observer failed.', error); }
  }
}
function validEntry(item: PracticeActivityEntry) {
  return item && typeof item.id === 'string' && Number.isFinite(Date.parse(item.completedAt))
    && ['easy','good','hard'].includes(item.difficulty) && item.syncStatus === 'synced'
    && (item.clientEventId === null || typeof item.clientEventId === 'string')
    && (item.dogId === null || typeof item.dogId === 'string')
    && (item.dogName === null || typeof item.dogName === 'string')
    && (item.enrollmentId === null || typeof item.enrollmentId === 'string')
    && (item.note === null || typeof item.note === 'string');
}

type PracticeActivityCache = {
  version: 1;
  userId: string;
  savedAt: string;
  entries: PracticeActivityEntry[];
  complete?: boolean;
};

function practiceActivityCacheKey(userId: string) {
  return `${PRACTICE_ACTIVITY_CACHE_PREFIX}${userId}`;
}

async function readPracticeActivityCache(userId: string): Promise<PracticeActivityCache | null> {
  try {
    const raw = await AsyncStorage.getItem(practiceActivityCacheKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PracticeActivityCache>;
    if (
      parsed.version !== 1
      || parsed.userId !== userId
      || typeof parsed.savedAt !== 'string'
      || !Number.isFinite(Date.parse(parsed.savedAt))
      || !Array.isArray(parsed.entries) || !parsed.entries.every(validEntry)
    ) return null;
    return parsed as PracticeActivityCache;
  } catch (error) {
    devWarn('Practice activity cache could not be read; continuing without cached activity.', error);
    return null;
  }
}

async function writePracticeActivityCache(userId: string, entries: PracticeActivityEntry[], generation: number) {
  assertClientCacheGeneration(userId, generation);
  const payload: PracticeActivityCache = {
    version: 1,
    userId,
    savedAt: new Date().toISOString(),
    entries, complete: true,
  };
  try {
    await AsyncStorage.setItem(practiceActivityCacheKey(userId), JSON.stringify(payload));
  } catch (error) {
    devWarn('Practice activity cache could not be written; retaining the previous snapshot.', error);
    throw error;
  }
  assertClientCacheGeneration(userId, generation);
  publish(userId);
  return payload;
}

function mergeActivityEntries(
  remote: PracticeActivityEntry[],
  pending: PendingPracticeSession[],
  dogNames: Map<string, string>,
) {
  const byKey = new Map<string, PracticeActivityEntry>();
  for (const item of remote) {
    byKey.set(item.clientEventId || item.id, item);
  }
  for (const item of pending) {
    const key = item.clientEventId;
    if (byKey.has(key)) continue;
    byKey.set(key, {
      id: item.serverId ?? `pending:${item.clientEventId}`,
      clientEventId: item.clientEventId,
      dogId: item.dogId,
      dogName: item.dogName ?? (item.dogId ? dogNames.get(item.dogId) ?? null : null),
      enrollmentId: item.enrollmentId,
      completedAt: item.completedAt,
      difficulty: item.difficulty,
      note: item.note,
      syncStatus: item.serverId ? 'synced' : item.state === 'rejected' ? 'rejected' : 'pending',
      syncMessage: item.message ?? null,
    });
  }
  return [...byKey.values()].sort((a, b) => b.completedAt.localeCompare(a.completedAt));
}

export async function clearPracticeActivityCache(userId: string): Promise<void> {
  return serializeActivity(userId, async () => {
    try { await AsyncStorage.removeItem(practiceActivityCacheKey(userId)); }
    catch (error) { devWarn('Practice activity cache could not be cleared during logout.', error); }
  });
}

export async function getCachedMyPracticeActivity(userId: string): Promise<PracticeActivitySnapshot | null> {
  const generation = getClientCacheGeneration(userId);
  // Read the outbox first: a receipt can only be removed after its cache is
  // persisted. The reverse order could miss both copies during reconciliation.
  let queueUnavailable = false;
  const pending = await readPending(userId).catch(error => {
    queueUnavailable = true; devWarn('Practice queue unavailable; preserving local records.', error); return [];
  });
  const cached = await readPracticeActivityCache(userId);
  assertClientCacheGeneration(userId, generation);
  const dogNames = new Map<string, string>();
  for (const item of cached?.entries ?? []) {
    if (item.dogId && item.dogName) dogNames.set(item.dogId, item.dogName);
  }
  const entries = mergeActivityEntries(cached?.entries ?? [], pending, dogNames);
  if (!cached && entries.length === 0 && !queueUnavailable) return null;
  return {
    entries, stats: buildPracticeEngagementStats(entries),
    source: cached ? 'cached' : 'local', savedAt: cached?.savedAt ?? null,
    complete: cached?.complete === true, queueUnavailable,
  };
}

export type LocalPracticeSnapshot = { scope: string; saved_at: string; data: PracticeActivitySnapshot | null };
export async function readClientPractice(userId: string): Promise<LocalPracticeSnapshot> {
  const data = await getCachedMyPracticeActivity(userId);
  return { scope: userId, saved_at: data?.savedAt ?? '', data };
}

export function subscribeClientPractice(userId: string, listener: (snapshot: LocalPracticeSnapshot) => void) {
  const generation = getClientCacheGeneration(userId);
  let active = true, sequence = 0;
  const changed = () => {
    const run = ++sequence;
    void readClientPractice(userId).then(snapshot => {
      if (active && run === sequence && getClientCacheGeneration(userId) === generation) listener(snapshot);
    }).catch(error => devWarn('Practice local observation failed.', error));
  };
  const group = listeners.get(userId) ?? new Set<() => void>();
  group.add(changed); listeners.set(userId, group);
  const unsubscribe = subscribePracticeOutbox(userId, changed);
  return () => { active = false; unsubscribe(); group.delete(changed); if (!group.size) listeners.delete(userId); };
}

// All consumers and foreground warm share one complete history. No shorter
// request may replace an older, longer locally saved history.
export async function getMyPracticeActivity(userId: string, _daysBack?: number): Promise<PracticeActivitySnapshot> {
  const generation = getClientCacheGeneration(userId);
  const fallback = await getCachedMyPracticeActivity(userId);
  try {
    return await coalesceActivity(userId + ':' + generation, () => serializeActivity(userId, async () => {
      assertClientCacheGeneration(userId, generation);
      const auth = await supabase.auth.getSession();
      if (auth.error || auth.data.session?.user.id !== userId) throw new Error('Practice account changed.');
      const token = auth.data.session.access_token;
      await flushPendingPracticeSessions(userId).catch(error => {
        devWarn('Best-effort practice flush failed before activity read; continuing with local/remote merge.', error);
      });
      const cached = await readPracticeActivityCache(userId);
      const dogNames = new Map<string, string>();
      for (const item of cached?.entries ?? []) if (item.dogId && item.dogName) dogNames.set(item.dogId, item.dogName);
      const rows = await readCompleteSnapshot<PracticeSession>((from,to) => {
        assertClientCacheGeneration(userId, generation);
        return withOperationTimeout(supabase.from('practice_sessions').select('*', {count:'exact'})
          .eq('user_id',userId).order('id').range(from,to).setHeader('Authorization','Bearer '+token),
        DEFAULT_READ_TIMEOUT_MS,'practice-history-page').then(page => ({...page,data:page.data as PracticeSession[] | null}));
      });
      if (!rows.every(row => row.user_id === userId)) throw new Error('Practice history owner changed.');
      const dogResult = await withOperationTimeout(supabase.from('dogs').select('id,name').eq('user_id',userId)
        .setHeader('Authorization','Bearer '+token), DEFAULT_READ_TIMEOUT_MS,'practice-dogs').catch(error => {
          devWarn('Practice dog names unavailable.', error); return null;
        });
      if (dogResult && !dogResult.error) for (const row of dogResult.data ?? []) dogNames.set(row.id,row.name);
      const remote = rows.map<PracticeActivityEntry>(item => ({
        id:item.id, clientEventId:item.client_event_id, dogId:item.dog_id,
        dogName:item.dog_id ? dogNames.get(item.dog_id) ?? null : null,
        enrollmentId:item.enrollment_id, completedAt:item.completed_at, difficulty:item.difficulty,
        note:item.note, syncStatus:'synced',
      }));
      if (!remote.every(validEntry)) throw new Error('Invalid practice history.');
      const current = await supabase.auth.getSession();
      if (current.error || current.data.session?.user.id !== userId) throw new Error('Practice account changed.');
      const stored = await writePracticeActivityCache(userId,remote,generation);
      await reconcilePracticeReceipts(userId,new Map(remote.filter(row => row.clientEventId).map(row => [row.clientEventId!,row.id])))
        .catch(error => devWarn('Practice receipts remain durable until reconciliation.',error));
      const local = await getCachedMyPracticeActivity(userId);
      if (!local?.complete || local.savedAt !== stored.savedAt) throw new Error('Practice history not available after persistence.');
      return {...local,source:'remote'};
    }));
  } catch (error) {
    assertClientCacheGeneration(userId,generation);
    const local = await getCachedMyPracticeActivity(userId);
    if (local || fallback) return local ?? fallback!;
    throw error;
  }
}

export async function getMyWeeklyPracticeSummary(input?: {
  enrollmentId?: string | null;
  dogId?: string | null;
}): Promise<WeeklyPracticeSummary> {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  const userId = sessionData.session?.user.id;
  if (!userId) {
    return {
      count: 0,
      goal: WEEKLY_PRACTICE_GOAL,
      weekStart: localDateKey(startOfLocalWeek()),
      sessions: [],
    };
  }

  await flushPendingPracticeSessions(userId).catch((error) => {
    devWarn('Best-effort practice flush failed before weekly summary read; continuing with the current remote/local view.', error);
  });

  const weekStart = startOfLocalWeek();
  let query = supabase
    .from('practice_sessions')
    .select('*')
    .eq('user_id', userId)
    .gte('completed_at', weekStart.toISOString())
    .order('completed_at', { ascending: false });

  if (input?.enrollmentId) query = query.eq('enrollment_id', input.enrollmentId);
  else if (input?.dogId) query = query.eq('dog_id', input.dogId);

  const { data, error } = await query;
  if (error) throw error;
  const sessions = (data ?? []) as PracticeSession[];
  return {
    count: sessions.length,
    goal: WEEKLY_PRACTICE_GOAL,
    weekStart: localDateKey(weekStart),
    sessions,
  };
}
