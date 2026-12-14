import { devWarn } from '../lib/client-diagnostics';
import { supabase } from '../lib/supabase';
import { createKeyedInFlightCoalescer } from '../utils/keyed-async.utils';
import { clearAttendanceRefreshIds, readAttendanceRefreshIds, readAttendanceOutboxStrict } from './attendance-outbox.service';
import { readPendingPracticeSessionsStrict } from './practice-outbox.service';
import type { Announcement, Membership, MyPaymentOverview, ProgramEnrollmentWithDetails } from '../types/app.types';
import { getVisibleAnnouncements } from './announcements.service';
import { flushPendingAttendanceOperations } from './attendance-sync.service';
import { getMyMemberVisits } from './client-activity.service';
import { refreshCompetitionLeaderboard, refreshMyCompetitionAccount, refreshMyDogCompetition } from './client-competition.service';
import {
  clientReadKeys,
  createMembershipOfflineSummary,
  createPaymentOfflineSummary,
  sanitizeProgramRowsForCache,
  writeClientResource,
  type CalendarClassesOfflineSnapshot,
} from './client-read-cache.service';
import { getMyDogs, type BasicDog } from './dogs.service';
import { getVisibleEventOccurrenceCancellations } from './event-occurrence-cancellations.service';
import { getVisibleEvents } from './events.service';
import { createHomeCacheSource, mergeHomeCache, type HomeProgramSummary } from './home-cache.service';
import { getMyMembership } from './memberships.service';
import { getMyPaymentOverview } from './payments.service';
import { flushPendingPracticeSessions, getMyPracticeActivity } from './practice.service';
import { flushPendingValueExposures } from './value-exposure-outbox.service';
import {
  getProgramEnrollmentsForUser,
  getProgramClassCancellations,
  getProgramScheduleTimeline,
  getPrograms,
} from './programs.service';

export type OfflineWarmResult = {
  announcements: boolean;
  calendar: boolean;
  dogs: boolean;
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

function toHomeProgramSummary(rows: ProgramEnrollmentWithDetails[]): HomeProgramSummary[] {
  return rows.map((item) => ({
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

async function cacheAnnouncements(userId: string): Promise<Announcement[]> {
  const rows = await getVisibleAnnouncements();
  await Promise.all([
    writeClientResource(userId, clientReadKeys.announcements, rows),
    mergeHomeCache(userId, { announcements: createHomeCacheSource(rows) }),
  ]);
  return rows;
}

async function cacheCalendar(userId: string): Promise<void> {
  const [events, programs, schedules, cancellations] = await Promise.all([
    getVisibleEvents(),
    getPrograms(),
    getProgramScheduleTimeline(),
    getProgramClassCancellations(),
  ]);
  const classes: CalendarClassesOfflineSnapshot = { programs, schedules, cancellations };
  const eventCancellationResult = await Promise.allSettled([
    getVisibleEventOccurrenceCancellations(),
  ]);

  const writes: Promise<unknown>[] = [
    writeClientResource(userId, clientReadKeys.calendarEvents, events),
    writeClientResource(userId, clientReadKeys.calendarClasses, classes),
  ];

  const eventCancellation = eventCancellationResult[0];
  if (eventCancellation.status === 'fulfilled') {
    writes.push(
      writeClientResource(
        userId,
        clientReadKeys.calendarEventCancellations,
        eventCancellation.value,
      ),
    );
  } else {
    devWarn('Could not warm event occurrence cancellations for offline calendar.', eventCancellation.reason);
  }

  await Promise.all(writes);
}

async function cacheDogs(userId: string): Promise<BasicDog[]> {
  const rows = await getMyDogs();
  await writeClientResource(userId, clientReadKeys.dogs, rows);
  return rows;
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

async function cachePrograms(userId: string, strict = false, accessToken?: string): Promise<ProgramEnrollmentWithDetails[]> {
  const rows = await getProgramEnrollmentsForUser(userId, accessToken);
  if (accessToken && (await supabase.auth.getSession()).data.session?.user.id !== userId) throw new Error('Attendance account changed.');
  const sanitized = sanitizeProgramRowsForCache(rows);
  await Promise.all([
    writeClientResource(userId, clientReadKeys.programs, sanitized, strict),
    mergeHomeCache(userId, { programs: createHomeCacheSource(toHomeProgramSummary(sanitized)) }, strict),
  ]);
  return sanitized;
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
    const reads = await Promise.allSettled([cachePrograms(userId, true, token), getMyMemberVisits(userId, 500, true, token)]);
    const failure = reads.find(read => read.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
    if (!await sameAccount()) return false;
    await clearAttendanceRefreshIds(userId, ids);
    // A new acknowledgement may have arrived while the reads were running.
    return (await readAttendanceRefreshIds(userId)).length === 0;
  });
}

async function cacheMembership(userId: string): Promise<Membership | null> {
  const membership = await getMyMembership();
  await Promise.all([
    writeClientResource(userId, clientReadKeys.membership, createMembershipOfflineSummary(membership)),
    mergeHomeCache(userId, { membership_status: createHomeCacheSource(membership?.status ?? null) }),
  ]);
  return membership;
}

async function cachePayments(userId: string): Promise<MyPaymentOverview> {
  const overview = await getMyPaymentOverview();
  await Promise.all([
    writeClientResource(userId, clientReadKeys.paymentSummary, createPaymentOfflineSummary(overview)),
    mergeHomeCache(userId, {
      payments: createHomeCacheSource({
        attention_total: overview.attention_total,
        legacy_membership_pending: overview.legacy_membership_pending,
      }),
    }),
  ]);
  return overview;
}

async function cachePracticeActivity(userId: string): Promise<void> {
  // `getMyPracticeActivity` mantiene su propia caché y mezcla cualquier práctica
  // pendiente durable. Se ejecuta después del flush para evitar dos reintentos
  // concurrentes sobre la misma cola.
  await getMyPracticeActivity(userId);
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
      result.practiceOutbox = !(await readPendingPracticeSessionsStrict(userId)).some(item => item.state !== 'rejected');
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
export async function warmClientOfflineData(userId: string): Promise<OfflineWarmResult> {
  const result: OfflineWarmResult = {
    announcements: false,
    calendar: false,
    dogs: false,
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

  const dogsTask = cacheDogs(userId);

  const tasks = [
    cacheAnnouncements(userId).then(() => { result.announcements = true; }),
    cacheCalendar(userId).then(() => { result.calendar = true; }),
    dogsTask.then(() => { result.dogs = true; }),
    dogsTask
      .then((dogs) => cacheCompetition(userId, dogs))
      .then(() => { result.competition = true; }),
    cacheMembership(userId).then(() => { result.membership = true; }),
    cachePayments(userId).then(() => { result.payments = true; }),
    flushPendingClientWrites(userId).then(async (flushResult) => {
      result.attendanceOutbox = flushResult.attendanceOutbox;
      result.practiceOutbox = flushResult.practiceOutbox;
      result.valueExposureOutbox = flushResult.valueExposureOutbox;
      await Promise.allSettled([
        cachePrograms(userId).then(() => { result.programs = true; }),
        getMyMemberVisits(userId, 500).then(() => { result.memberVisits = true; }),
        cachePracticeActivity(userId).then(() => { result.practiceActivity = true; }),
      ]);
    }),
  ];

  await Promise.allSettled(tasks);
  return result;
}
