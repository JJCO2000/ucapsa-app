import { syncClientDeletionStatus } from './client-deletion-status.repository';
import { syncClientDogDetails } from './client-dog-details.repository';
import { syncLocalDogPhoto, pruneLocalDogPhotos } from './local-dog-photos.service';
import { syncClientAchievements } from './client-achievements.repository';
import { syncClientDogRows } from './client-dogs.repository';
import { devWarn } from '../lib/client-diagnostics';
import { supabase } from '../lib/supabase';
import { createKeyedInFlightCoalescer } from '../utils/keyed-async.utils';
import { clearAttendanceRefreshIds, readAttendanceRefreshIds, readAttendanceOutboxStrict } from './attendance-outbox.service';
import { readPendingPracticeSessionsStrict } from './practice-outbox.service';
import type { Announcement, Membership, MyPaymentOverview } from '../types/app.types';
import { warmNextClientClassRsvps } from './client-rsvp-warm.service';
import { syncClientIntroAgenda } from './client-intro-agenda.repository';
import { syncClientAnnouncements } from './client-announcements.repository';
import { flushPendingAttendanceOperations } from './attendance-sync.service';
import { getMyMemberVisits } from './client-activity.service';
import { refreshClientProgramRows, syncClientProgramRows } from './client-programs.repository';
import { refreshCompetitionLeaderboard, refreshMyCompetitionAccount, refreshMyDogCompetition } from './client-competition.service';
import {
  clientReadKeys,
  getClientCacheGeneration, assertClientCacheGeneration,
  createMembershipOfflineSummary,
  createPaymentOfflineSummary,
  writeClientResource,
} from './client-read-cache.service';
import { type BasicDog } from './dogs.service';
import { syncClientCalendar } from './client-calendar.repository';
import { mergeHomeCache } from './home-cache.service';
import { getMyMembership } from './memberships.service';
import { getMyPaymentOverview } from './payments.service';
import { flushPendingPracticeSessions, getMyPracticeActivity } from './practice.service';
import { flushPendingValueExposures } from './value-exposure-outbox.service';
import { syncClientClassSchedules } from './client-class-schedules.repository';

export type OfflineWarmResult = {
  attendanceWork: AttendanceWorkResult;
  announcements: boolean;
  calendar: boolean;
  dogs: boolean;
  dogDetails: boolean;
  dogPhotos: boolean;
  achievements: boolean;
  competition: boolean;
  programs: boolean;
  membership: boolean;
  payments: boolean;
  memberVisits: boolean;
  practiceActivity: boolean;
  attendanceOutbox: boolean;
  practiceOutbox: boolean;
  valueExposureOutbox: boolean;
};

export type AttendanceWorkResult = 'success' | 'retry' | 'awaiting_account';
export type OfflineWriteFlushResult = Pick<OfflineWarmResult, 'attendanceOutbox' | 'practiceOutbox' | 'valueExposureOutbox'> & {
  attendanceWork: AttendanceWorkResult;
};

async function cacheAnnouncements(userId: string): Promise<Announcement[]> {
  return (await syncClientAnnouncements(userId)).data;
}

async function cacheCalendar(userId: string): Promise<void> {
  const results = await Promise.allSettled([
    syncClientCalendar(userId),
    syncClientClassSchedules(userId),
    syncClientIntroAgenda(userId),
  ]);
  const failure = results.find(result => result.status === 'rejected');
  if (failure?.status === 'rejected') throw failure.reason;
}

async function cacheDogs(userId: string): Promise<BasicDog[]> {
  return syncClientDogRows(userId);
}

async function cacheCompetition(userId: string, dogs: BasicDog[]): Promise<void> {
  const [accountResult, dogResults] = await Promise.all([
    refreshMyCompetitionAccount(userId).then(
      (value) => ({ status: 'fulfilled' as const, value }),
      (reason) => ({ status: 'rejected' as const, reason }),
    ),
    Promise.allSettled(
      dogs.map((dog) => refreshMyDogCompetition(userId, dog.id)),
    ),
  ]);

  const seasonIds = new Set<string>();
  if (accountResult.status === 'fulfilled') {
    // A season remains visible in the ranking even before any dog has activity.
    for (const season of accountResult.value.data.seasons ?? []) {
      if (season.season_id) seasonIds.add(season.season_id);
    }
    for (const dog of accountResult.value.data.dogs) {
      for (const season of dog.seasons) {
        if (season.season_id) seasonIds.add(season.season_id);
      }
    }
  }
  for (const result of dogResults) {
    if (result.status !== 'fulfilled') continue;
    for (const season of result.value.data.seasons) {
      if (season.season_id) seasonIds.add(season.season_id);
    }
  }

  const leaderboardResults = await Promise.allSettled(
    [...seasonIds].map((seasonId) => refreshCompetitionLeaderboard(userId, seasonId)),
  );

  if (accountResult.status === 'rejected') throw accountResult.reason;

  const failedDog = dogResults.find((result) => result.status === 'rejected');
  if (failedDog?.status === 'rejected') throw failedDog.reason;

  const failedLeaderboard = leaderboardResults.find((result) => result.status === 'rejected');
  if (failedLeaderboard?.status === 'rejected') throw failedLeaderboard.reason;
}

// Programs and their Home projection share the same local repository.
function cachePrograms(userId: string) {
  return refreshClientProgramRows(userId);
}

const coalesceAttendanceRefresh = createKeyedInFlightCoalescer<boolean>();
export function refreshAttendanceReads(userId: string): Promise<boolean> {
  return coalesceAttendanceRefresh(userId, async () => {
    const ids = await readAttendanceRefreshIds(userId);
    if (!ids.length) return true;
    const sameAccount = async () => {
      const auth = await supabase.auth.getSession();
      return !auth.error && auth.data.session?.user.id === userId;
    };
    const auth = await supabase.auth.getSession();
    if (auth.error || auth.data.session?.user.id !== userId) return false;
    const token = auth.data.session.access_token;
    const reads = await Promise.allSettled([cachePrograms(userId), getMyMemberVisits(userId, true, token)]);
    const failure = reads.find(read => read.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
    if (!await sameAccount()) return false;
    await clearAttendanceRefreshIds(userId, ids);
    // A new acknowledgement may have arrived while the reads were running.
    return (await readAttendanceRefreshIds(userId)).length === 0;
  });
}

async function cacheMembership(userId: string): Promise<Membership | null> {
  const generation = getClientCacheGeneration(userId);
  const membership = await getMyMembership(userId);
  const auth = await supabase.auth.getSession();
  if (auth.error || auth.data.session?.user.id !== userId || (membership && membership.user_id !== userId)) throw new Error('Membership account changed.');
  assertClientCacheGeneration(userId, generation);
  const snapshot = await writeClientResource(userId, clientReadKeys.membership, createMembershipOfflineSummary(membership), true, generation);
  assertClientCacheGeneration(userId, generation);
  await mergeHomeCache(userId, { membership_status: { saved_at: snapshot.saved_at, data: snapshot.data.status } }, true);
  return membership;
}

async function cachePayments(userId: string): Promise<MyPaymentOverview> {
  const generation = getClientCacheGeneration(userId);
  const overview = await getMyPaymentOverview(userId);
  const auth = await supabase.auth.getSession();
  if (auth.error || auth.data.session?.user.id !== userId) throw new Error('Payment account changed.');
  assertClientCacheGeneration(userId, generation);
  const snapshot = await writeClientResource(userId, clientReadKeys.paymentSummary, createPaymentOfflineSummary(overview), true, generation);
  assertClientCacheGeneration(userId, generation);
  await mergeHomeCache(userId, {
    payments: { saved_at: snapshot.saved_at, data: {
      attention_total: snapshot.data.attention_total,
      legacy_membership_pending: snapshot.data.legacy_membership_pending,
    } },
  }, true);
  return overview;
}

async function cachePracticeActivity(userId: string): Promise<void> {
  // `getMyPracticeActivity` mantiene su propia caché y mezcla cualquier práctica
  // pendiente durable. Se ejecuta después del flush para evitar dos reintentos
  // concurrentes sobre la misma cola.
  const snapshot = await getMyPracticeActivity(userId);
  if (snapshot.source !== 'remote') throw new Error('Practice activity refresh did not reach remote source.');
}

// The same one-shot worker entry point for foreground and a future native
// WorkManager adapter. No React lifecycle, polling or independent auth store.
const coalesceAttendanceWork = createKeyedInFlightCoalescer<AttendanceWorkResult>();
export function runAttendanceSyncWork(userId: string): Promise<AttendanceWorkResult> {
  return coalesceAttendanceWork(userId, async () => {
    try {
      const [operations, repairs] = await Promise.all([
        readAttendanceOutboxStrict(userId), readAttendanceRefreshIds(userId),
      ]);
      if (!operations.some(operation => operation.state === 'pending') && !repairs.length) return 'success';
      const auth = await supabase.auth.getSession();
      if (auth.error) return 'retry';
      if (auth.data.session?.user.id !== userId) return 'awaiting_account';

      const batch = await flushPendingAttendanceOperations(userId);
      const repaired = await refreshAttendanceReads(userId);
      // Do not retry a signed-out or switched account indefinitely.
      const current = await supabase.auth.getSession();
      if (current.error) return 'retry';
      if (current.data.session?.user.id !== userId) return 'awaiting_account';
      const [remaining, remainingRepairs] = await Promise.all([
        readAttendanceOutboxStrict(userId), readAttendanceRefreshIds(userId),
      ]);
      return batch.pending === 0 && repaired && remainingRepairs.length === 0 && !remaining.some(operation => operation.state === 'pending')
        ? 'success' : 'retry';
    } catch (error) {
      devWarn('Attendance sync work remains pending.', error);
      return 'retry';
    }
  });
}

/**
 * Reintenta todas las escrituras locales durables. Cada cola es independiente:
 * un fallo de red o servidor en una no impide intentar la otra.
 */
const coalesceClientWrites = createKeyedInFlightCoalescer<OfflineWriteFlushResult>();
export function flushPendingClientWrites(userId: string): Promise<OfflineWriteFlushResult> {
  return coalesceClientWrites(userId, () => flushClientWritesOnce(userId));
}

async function flushClientWritesOnce(userId: string): Promise<OfflineWriteFlushResult> {
  const result: OfflineWriteFlushResult = {
    attendanceOutbox: false,
    practiceOutbox: false,
    valueExposureOutbox: false,
    attendanceWork: 'retry',
  };

  await Promise.allSettled([
    runAttendanceSyncWork(userId).then(status => {
      result.attendanceWork = status;
      result.attendanceOutbox = status === 'success';
    }),
    flushPendingPracticeSessions(userId).then(async () => {
      result.practiceOutbox = !(await readPendingPracticeSessionsStrict(userId)).some(item => item.state !== 'rejected' && !item.serverId);
    }),
    flushPendingValueExposures(userId).then(batch => { result.valueExposureOutbox = batch.pending === 0; }),
  ]);

  return result;
}

/**
 * Prepara las lecturas críticas para uso offline después de recuperar una sesión
 * válida y aprovecha ese mismo momento para vaciar escrituras locales pendientes.
 *
 * La interfaz nunca debe esperar esta función: cada recurso se sincroniza de forma
 * independiente y conserva el último valor válido si una petición falla.
 */
const coalesceWarm = createKeyedInFlightCoalescer<OfflineWarmResult>();
export function warmClientOfflineData(userId: string): Promise<OfflineWarmResult> {
  return coalesceWarm(userId, () => warmClientOfflineDataOnce(userId));
}

async function warmClientOfflineDataOnce(userId: string): Promise<OfflineWarmResult> {
  const generation = getClientCacheGeneration(userId);
  const result: OfflineWarmResult = {
    attendanceWork: 'retry',
    announcements: false,
    calendar: false,
    dogs: false,
    dogDetails: false,
    dogPhotos: false,
    achievements: false,
    competition: false,
    programs: false,
    membership: false,
    payments: false,
    memberVisits: false,
    practiceActivity: false,
    attendanceOutbox: false,
    practiceOutbox: false,
    valueExposureOutbox: false,
  };

  const auth = await supabase.auth.getSession();
  if (auth.error) return result;
  if (auth.data.session?.user.id !== userId) {
    result.attendanceWork = 'awaiting_account';
    return result;
  }

  assertClientCacheGeneration(userId, generation);
  const dogsTask = cacheDogs(userId);

  const tasks = [
    cacheAnnouncements(userId).then(() => { result.announcements = true; }),
    cacheCalendar(userId).then(() => { result.calendar = true; }),
    dogsTask.then(() => { result.dogs = true; }),
    dogsTask.then(async dogs=>{
      assertClientCacheGeneration(userId,generation);
      const details=await Promise.allSettled(dogs.map(dog=>syncClientDogDetails(userId,dog.id)));
      result.dogDetails=details.every(row=>row.status==='fulfilled');
    }),
    dogsTask.then(async dogs=>{
      assertClientCacheGeneration(userId,generation);
      const photos=await Promise.allSettled(dogs.map(dog=>syncLocalDogPhoto(userId,dog)));
      await pruneLocalDogPhotos(userId);
      result.dogPhotos=photos.every((row,index)=>row.status==='fulfilled'&&(!dogs[index].photo_path||Boolean(row.value)));
    }),
    syncClientAchievements(userId).then(() => { result.achievements = true; }),
    dogsTask
      .then((dogs) => { assertClientCacheGeneration(userId, generation); return cacheCompetition(userId, dogs); })
      .then(() => { result.competition = true; }),
    syncClientDeletionStatus(userId),
    cacheMembership(userId).then(() => { result.membership = true; }),
    cachePayments(userId).then(() => { result.payments = true; }),
    flushPendingClientWrites(userId).then(async (flushResult) => {
      result.attendanceWork = flushResult.attendanceWork;
      result.attendanceOutbox = flushResult.attendanceOutbox;
      result.practiceOutbox = flushResult.practiceOutbox;
      result.valueExposureOutbox = flushResult.valueExposureOutbox;
      assertClientCacheGeneration(userId, generation);
      await Promise.allSettled([
        syncClientProgramRows(userId).then(() => { result.programs = true; }),
        getMyMemberVisits(userId).then(() => { result.memberVisits = true; }),
        cachePracticeActivity(userId).then(() => { result.practiceActivity = true; }),
      ]);
    }),
  ];

  await Promise.allSettled(tasks);
  await Promise.allSettled([warmNextClientClassRsvps(userId)]);
  return result;
}
