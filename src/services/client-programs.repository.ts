import { supabase } from '../lib/supabase';
import type { ProgramEnrollmentWithDetails } from '../types/app.types';
import { withOperationTimeout } from '../utils/async.utils';
import { createKeyedInFlightCoalescer, createKeyedMutationSerializer } from '../utils/keyed-async.utils';
import {
  clientReadKeys, readClientResource, sanitizeProgramRowsForCache,
  getClientCacheGeneration, assertClientCacheGeneration,
  subscribeClientResourceSnapshot, writeClientResource, type CachedResource,
} from './client-read-cache.service';
import { mergeHomeCache, type HomeProgramSummary } from './home-cache.service';
import { getProgramEnrollmentsForUser } from './programs.service';

type ProgramSnapshot = CachedResource<ProgramEnrollmentWithDetails[]>;
const serializeRefresh = createKeyedMutationSerializer();

function owned(snapshot: ProgramSnapshot | null, userId: string): ProgramSnapshot | null {
  if (!snapshot || snapshot.scope !== userId || !Array.isArray(snapshot.data)) return null;
  if (!snapshot.data.every(row => row?.enrollment?.user_id === userId && row.program && Array.isArray(row.attendances))) return null;
  return snapshot;
}

export async function readClientPrograms(userId: string): Promise<ProgramSnapshot | null> {
  return owned(await readClientResource<ProgramEnrollmentWithDetails[]>(userId, clientReadKeys.programs), userId);
}

export function subscribeClientPrograms(userId: string, listener: (snapshot: ProgramSnapshot) => void) {
  return subscribeClientResourceSnapshot<ProgramEnrollmentWithDetails[]>(userId, clientReadKeys.programs, snapshot => {
    const accepted = owned(snapshot, userId);
    if (accepted) listener(accepted);
  });
}

function toHomeProgramSummary(rows: ProgramEnrollmentWithDetails[]): HomeProgramSummary[] {
  return rows.map(item => ({
    enrollment_id: item.enrollment.id,
    enrollment_status: item.enrollment.status,
    program_code: item.program.code,
    program_name: item.program.name,
    required_attendances: item.program.required_attendances,
    attendances_count: item.attendances.length,
    dog_id: item.enrollment.dog_id,
    dog_name: item.enrollment.dog_name,
    schedule: item.schedule,
  }));
}

// Local-first repository: fetches never publish directly. Serialize the entire
// transport + commit so a read begun before an attendance acknowledgement
// cannot finish after and overwrite its repair. A repair must not join a
// refresh that was already underway.
export function refreshClientPrograms(userId: string): Promise<ProgramSnapshot> {
  const generation = getClientCacheGeneration(userId);
  return serializeRefresh(userId, async () => {
    assertClientCacheGeneration(userId, generation);
    const auth = await supabase.auth.getSession();
    if (auth.error || auth.data.session?.user.id !== userId) throw new Error('Attendance account changed.');
    // Full history may need several pages; cancellation stops further paging
    // if the bounded refresh expires. The interface keeps its local snapshot.
    const controller = new AbortController();
    const rows = await withOperationTimeout(
      getProgramEnrollmentsForUser(userId, auth.data.session.access_token, controller.signal),
      30_000, 'client-programs-repository',
    ).finally(() => controller.abort());
    const current = await supabase.auth.getSession();
    if (current.error || current.data.session?.user.id !== userId) throw new Error('Attendance account changed.');
    if (!rows.every(row => row.enrollment.user_id === userId)) throw new Error('Unexpected program owner.');
    const sanitized = sanitizeProgramRowsForCache(rows);
    const snapshot = await writeClientResource(userId, clientReadKeys.programs, sanitized, true, generation);
    assertClientCacheGeneration(userId, generation);
    await mergeHomeCache(userId, { programs: { saved_at: snapshot.saved_at, data: toHomeProgramSummary(snapshot.data) } }, true);
    assertClientCacheGeneration(userId, generation);
    return snapshot;
  });
}

export async function refreshClientProgramRows(userId: string): Promise<ProgramEnrollmentWithDetails[]> {
  return (await refreshClientPrograms(userId)).data;
}

// Normal screen/lifecycle requests share one flight, like Google's unique
// sync work. Attendance acknowledgement repairs deliberately use the serialized
// refresh above instead: they must run after any earlier network snapshot.
const coalesceSync = createKeyedInFlightCoalescer<ProgramSnapshot>();
export function syncClientPrograms(userId: string): Promise<ProgramSnapshot> {
  return coalesceSync(userId + ':' + getClientCacheGeneration(userId), () => refreshClientPrograms(userId));
}

export async function syncClientProgramRows(userId: string): Promise<ProgramEnrollmentWithDetails[]> {
  return (await syncClientPrograms(userId)).data;
}
