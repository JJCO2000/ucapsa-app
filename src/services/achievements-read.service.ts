import { PROGRAM_COMPLETION_ACHIEVEMENT_CODES } from '../constants/programCompletion';
import { supabase } from '../lib/supabase';
import { getProgramEnrollmentsForUser } from './program-enrollments.service';
import { syncClientProgramRows } from './client-programs.repository';
import {
  getCachedAchievementsForDog,
  getCachedAchievementsForUser,
  persistAchievementCache,
} from './achievements-cache.service';
import {
  getTrainingAttendanceAchievementTarget,
  isTrainingAttendanceAchievementCode,
  mergeDefinitionsWithStoredAchievements,
  type AchievementDefinition,
  type AchievementWithState,
  type UserAchievement,
} from './achievements.domain';

const ACHIEVEMENT_QUERY_TIMEOUT_MS = 6000;
function withDogAttendanceProgress(
  items: AchievementWithState[],
  attendanceTotal: number | null,
) {
  if (attendanceTotal == null) return items;
  return items.map((item) => {
    const target = getTrainingAttendanceAchievementTarget(item.definition.code);
    if (target == null) return item;
    return {
      ...item,
      progressCurrent: Math.min(attendanceTotal, target),
      progressTarget: target,
    };
  });
}

function normalizeDefinition(row: unknown): AchievementDefinition {
  return row as AchievementDefinition;
}

function normalizeAchievement(row: unknown): UserAchievement {
  return row as UserAchievement;
}

function withAchievementTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('achievement_query_timeout')),
      ACHIEVEMENT_QUERY_TIMEOUT_MS,
    );
  });

  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function getCurrentUserId() {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const userId = data.session?.user?.id;
  if (!userId) throw new Error('No hay sesion activa.');
  return userId;
}

async function getAchievementDefinitions(): Promise<AchievementDefinition[]> {
  const { data, error } = await supabase
    .from('achievement_definitions')
    .select('*')
    .eq('is_active', true)
    .order('sort_order', { ascending: true });

  if (error) throw error;
  return (data ?? []).map(normalizeDefinition);
}

export async function getAchievementsForUser(
  userId: string,
): Promise<AchievementWithState[]> {
  const [definitions, achievementResult] = await Promise.all([
    getAchievementDefinitions(),
    supabase
      .from('user_achievements')
      .select('*')
      .eq('user_id', userId)
      .order('awarded_at', { ascending: false }),
  ]);

  if (achievementResult.error) throw achievementResult.error;
  const achievements = (achievementResult.data ?? []).map(normalizeAchievement);
  return mergeDefinitionsWithStoredAchievements(definitions, achievements, null);
}

export async function getAchievementsForDog(
  userId: string,
  dogId: string,
  loadPrograms = () => getProgramEnrollmentsForUser(userId),
): Promise<AchievementWithState[]> {
  const [definitions, achievementResult, enrollmentResult] = await Promise.all([
    getAchievementDefinitions(),
    supabase
      .from('user_achievements')
      .select('*')
      .eq('user_id', userId)
      .eq('dog_id', dogId)
      .order('awarded_at', { ascending: false }),
    loadPrograms().then(
      (value) => ({ status: 'fulfilled' as const, value }),
      () => ({ status: 'rejected' as const, value: [] }),
    ),
  ]);

  if (achievementResult.error) throw achievementResult.error;
  const achievements = (achievementResult.data ?? []).map(normalizeAchievement);
  const dogDefinitions = definitions.filter((definition) => (
    PROGRAM_COMPLETION_ACHIEVEMENT_CODES.includes(
      definition.code as (typeof PROGRAM_COMPLETION_ACHIEVEMENT_CODES)[number],
    )
    || isTrainingAttendanceAchievementCode(definition.code)
  ));
  const attendanceTotal = enrollmentResult.status === 'fulfilled'
    ? enrollmentResult.value
        .filter((item) => item.enrollment.dog_id === dogId)
        .reduce((sum, item) => sum + item.attendances.length, 0)
    : null;

  return withDogAttendanceProgress(
    mergeDefinitionsWithStoredAchievements(dogDefinitions, achievements, dogId),
    attendanceTotal,
  );
}

export async function refreshAchievementsForUser(
  userId: string,
): Promise<AchievementWithState[]> {
  const rows = await withAchievementTimeout(getAchievementsForUser(userId));
  await persistAchievementCache(userId, null, rows);
  return rows;
}

export async function refreshAchievementsForDog(
  userId: string,
  dogId: string,
): Promise<AchievementWithState[]> {
  const rows = await withAchievementTimeout(getAchievementsForDog(userId, dogId, () => syncClientProgramRows(userId)));
  await persistAchievementCache(userId, dogId, rows);
  return rows;
}

export async function getMyAchievements(options?: {
  userId?: string;
  forceRefresh?: boolean;
  allowCachedOnError?: boolean;
}): Promise<AchievementWithState[]> {
  const userId = options?.userId ?? await getCurrentUserId();
  const forceRefresh = options?.forceRefresh ?? false;
  const allowCachedOnError = options?.allowCachedOnError ?? true;

  if (!forceRefresh) {
    const cached = await getCachedAchievementsForUser(userId);
    if (cached) return cached;
  }

  try {
    return await refreshAchievementsForUser(userId);
  } catch (error) {
    if (allowCachedOnError) {
      const cached = await getCachedAchievementsForUser(userId);
      if (cached) return cached;
    }
    throw error;
  }
}

export async function getMyDogAchievements(
  dogId: string,
  options?: {
    userId?: string;
    forceRefresh?: boolean;
    allowCachedOnError?: boolean;
  },
): Promise<AchievementWithState[]> {
  const userId = options?.userId ?? await getCurrentUserId();
  const forceRefresh = options?.forceRefresh ?? false;
  const allowCachedOnError = options?.allowCachedOnError ?? true;

  if (!forceRefresh) {
    const cached = await getCachedAchievementsForDog(userId, dogId);
    if (cached) return cached;
  }

  try {
    return await refreshAchievementsForDog(userId, dogId);
  } catch (error) {
    if (allowCachedOnError) {
      const cached = await getCachedAchievementsForDog(userId, dogId);
      if (cached) return cached;
    }
    throw error;
  }
}
