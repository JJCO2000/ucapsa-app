import { readClientDogs, syncClientDogRows } from './client-dogs.repository';
import { supabase } from '../lib/supabase';
import { createKeyedMutationSerializer } from '../utils/keyed-async.utils';
import { readCompleteSnapshot } from '../utils/complete-snapshot.utils';
import { DEFAULT_READ_TIMEOUT_MS, withOperationTimeout } from '../utils/async.utils';
import type { ProgramEnrollmentWithDetails } from '../types/app.types';
import {
  clientReadKeys, getClientCacheGeneration, assertClientCacheGeneration,
  readClientResource,
  subscribeClientResourceSnapshot,
  writeClientResource,
  type MemberVisitOfflineSummary,
  type CachedResource,
} from './client-read-cache.service';
import { refreshClientProgramRows } from './client-programs.repository';
import { buildPracticeEngagementStats } from './practice.domain';
import {
  getCachedMyPracticeActivity,
  getMyPracticeActivity,
  type PracticeActivitySnapshot,
} from './practice.service';

export type ClientActivityFacts = {
  attendanceTotal: number;
  memberVisitsTotal: number;
  practiceTotal: number;
  currentPracticeStreak: number;
  longestPracticeStreak: number;
};

export type CachedClientActivityFacts = {
  data: ClientActivityFacts;
  saved_at: string;
};

function buildClientActivityFacts(
  programs: ProgramEnrollmentWithDetails[],
  visits: MemberVisitOfflineSummary[],
  practice: PracticeActivitySnapshot,
): ClientActivityFacts {
  return {
    attendanceTotal: programs.reduce((sum, item) => sum + item.attendances.length, 0),
    memberVisitsTotal: visits.length,
    practiceTotal: practice.entries.filter(item => item.syncStatus !== 'rejected').length,
    currentPracticeStreak: practice.stats.currentStreak,
    longestPracticeStreak: practice.stats.longestStreak,
  };
}

export async function getCachedMyMemberVisits(userId: string) {
  return readClientResource<MemberVisitOfflineSummary[]>(userId, clientReadKeys.memberVisits);
}

export async function getCachedMyClientActivityFacts(userId: string): Promise<CachedClientActivityFacts | null> {
  const [programCache, visitCache, practice] = await Promise.all([
    readClientResource<ProgramEnrollmentWithDetails[]>(userId, clientReadKeys.programs),
    getCachedMyMemberVisits(userId),
    getCachedMyPracticeActivity(userId),
  ]);

  // No inventar ceros cuando una fuente nunca se ha sincronizado. El resumen sólo
  // es válido offline cuando existen las tres fuentes canónicas.
  if (!programCache || !visitCache || !practice || !practice.savedAt) return null;

  const savedAt = [programCache.saved_at, visitCache.saved_at, practice.savedAt].sort()[0];
  return {
    data: buildClientActivityFacts(programCache.data, visitCache.data, practice),
    saved_at: savedAt,
  };
}

// All callers update the same local history. Serialize fetch + persistence
// so a read started before an acknowledgement cannot overwrite its repair.
const serializeMemberVisitRefresh = createKeyedMutationSerializer();
export async function getMyMemberVisits(userId: string, strict = true, accessToken?: string): Promise<MemberVisitOfflineSummary[]> {
  const generation = getClientCacheGeneration(userId);
  return serializeMemberVisitRefresh(userId, async () => {
    assertClientCacheGeneration(userId, generation);
    const auth = await supabase.auth.getSession();
    if (auth.error || auth.data.session?.user.id !== userId) throw new Error('Attendance account changed.');
    const token = accessToken ?? auth.data.session.access_token;
    const visits = await readCompleteSnapshot<MemberVisitOfflineSummary>((from, to) => {
      assertClientCacheGeneration(userId, generation);
      return withOperationTimeout(supabase
        .from('member_visits')
        .select('id,visit_date,visited_at,source', { count: 'exact' })
        .eq('user_id', userId)
        .order('visited_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to)
        .setHeader('Authorization', `Bearer ${token}`), DEFAULT_READ_TIMEOUT_MS, 'member-visits-page');
    });
    const current = await supabase.auth.getSession();
    if (current.error || current.data.session?.user.id !== userId) throw new Error('Attendance account changed.');

    await writeClientResource(userId, clientReadKeys.memberVisits, visits, strict, generation);
    return visits;
  });
}

export function subscribeMyMemberVisits(userId: string, listener: (snapshot: CachedResource<MemberVisitOfflineSummary[]>) => void) {
  return subscribeClientResourceSnapshot<MemberVisitOfflineSummary[]>(userId, clientReadKeys.memberVisits, listener);
}

/** Refresh only the local source; the screen reads or observes that source. */
export async function refreshMyMemberVisits(userId: string): Promise<void> {
  await getMyMemberVisits(userId, true);
}

export async function getMyClientActivityFacts(userId: string): Promise<ClientActivityFacts> {
  const [programs, visits, practice] = await Promise.all([
    refreshClientProgramRows(userId),
    getMyMemberVisits(userId),
    getMyPracticeActivity(userId, 3650),
  ]);

  return buildClientActivityFacts(programs, visits, practice);
}


/** El detalle de insignias del perro no debe mezclar actividad de toda la cuenta. */
export function buildDogActivityFacts(
  dogId: string,
  dogName: string,
  programs: ProgramEnrollmentWithDetails[],
  practice: PracticeActivitySnapshot,
): ClientActivityFacts {
  const sameName = (name: string | null | undefined) =>
    (name ?? '').trim().toLocaleLowerCase('es-MX') === dogName.trim().toLocaleLowerCase('es-MX');
  const dogPrograms = programs.filter((item) =>
    item.enrollment.dog_id ? item.enrollment.dog_id === dogId : sameName(item.enrollment.dog_name)
  );
  const dogPractices = practice.entries.filter((item) =>
    item.dogId ? item.dogId === dogId : sameName(item.dogName)
  );
  const stats = buildPracticeEngagementStats(dogPractices);
  return {
    attendanceTotal: dogPrograms.reduce((sum, item) => sum + item.attendances.length, 0),
    memberVisitsTotal: 0, // Las visitas se atribuyen al socio, no a un perro específico.
    practiceTotal: dogPractices.filter(item => item.syncStatus !== 'rejected').length,
    currentPracticeStreak: stats.currentStreak,
    longestPracticeStreak: stats.longestStreak,
  };
}

export async function getCachedDogActivityFacts(userId: string, dogId: string): Promise<CachedClientActivityFacts | null> {
  const [programCache, dogCache, practice] = await Promise.all([
    readClientResource<ProgramEnrollmentWithDetails[]>(userId, clientReadKeys.programs),
    readClientDogs(userId),
    getCachedMyPracticeActivity(userId),
  ]);
  const dog = dogCache?.data.find((item) => item.id === dogId);
  if (!programCache || !dogCache || !dog || !practice?.savedAt) return null;
  return {
    data: buildDogActivityFacts(dogId, dog.name, programCache.data, practice),
    saved_at: [programCache.saved_at, dogCache.saved_at, practice.savedAt].sort()[0],
  };
}

export async function getMyDogActivityFacts(userId: string, dogId: string): Promise<ClientActivityFacts> {
  const [programs, practice, dogs] = await Promise.all([
    refreshClientProgramRows(userId),
    getMyPracticeActivity(userId, 3650),
    syncClientDogRows(userId),
  ]);
  const dog = dogs.find((item) => item.id === dogId);
  if (!dog) throw new Error('Este perro no está disponible en tu cuenta.');
  return buildDogActivityFacts(dogId, dog.name, programs, practice);
}
