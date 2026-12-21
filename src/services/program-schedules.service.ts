import { supabase } from '../lib/supabase';
import { readCompleteSnapshot, incompleteSnapshotError } from '../utils/complete-snapshot.utils';
import type { ProgramSchedule, ProgramScheduleVersion, UcapsaProgram } from '../types/app.types';
import {
  buildProgramScheduleTimeline,
  effectiveVersionForDate,
  localTodayKey,
  normalizeProgram,
  normalizeSchedule,
  normalizeScheduleVersion,
  overlayScheduleVersion,
  sortProgramSchedules,
} from './programs.domain';

export type UpdateProgramScheduleInput = {
  name?: string;
  dayOfWeek?: number;
  startTime?: string;
  repeatType?: 'weekly' | 'biweekly';
  cycleStartDate?: string | null;
  sequenceOrder?: number;
  isActive?: boolean;
};

async function loadScheduleBasesAndVersions(
  scheduleIds?: string[],
  accessToken?: string,
): Promise<{ schedules: ProgramSchedule[]; versions: ProgramScheduleVersion[] }> {
  if (accessToken && !scheduleIds) {
    const [bases, revisions] = await Promise.all([
      readCompleteSnapshot((from,to) => supabase.from('program_schedules').select('*', {count:'exact'}).order('id').range(from,to).setHeader('Authorization', 'Bearer ' + accessToken)),
      readCompleteSnapshot((from,to) => supabase.from('program_schedule_versions').select('*', {count:'exact'}).is('retired_at',null).order('id').range(from,to).setHeader('Authorization', 'Bearer ' + accessToken)),
    ]);
    const ids = new Set(bases.map(row => row.id));
    if (revisions.some(row => !ids.has(row.schedule_id))) throw incompleteSnapshotError('Incomplete schedule timeline.');
    return { schedules: bases.map(normalizeSchedule), versions: revisions.map(normalizeScheduleVersion) };
  }
  let scheduleQuery = supabase.from('program_schedules').select('*');
  let versionQuery = supabase.from('program_schedule_versions').select('*').is('retired_at', null);

  if (scheduleIds && scheduleIds.length > 0) {
    scheduleQuery = scheduleQuery.in('id', scheduleIds);
    versionQuery = versionQuery.in('schedule_id', scheduleIds);
  }

  if (accessToken) {
    scheduleQuery = scheduleQuery.setHeader('Authorization', `Bearer ${accessToken}`);
    versionQuery = versionQuery.setHeader('Authorization', `Bearer ${accessToken}`);
  }
  const [scheduleResult, versionResult] = await Promise.all([scheduleQuery, versionQuery]);
  if (scheduleResult.error) throw scheduleResult.error;
  if (versionResult.error) throw versionResult.error;

  return {
    schedules: (scheduleResult.data ?? []).map(normalizeSchedule),
    versions: (versionResult.data ?? []).map(normalizeScheduleVersion),
  };
}

export async function getPrograms(accessToken?: string): Promise<UcapsaProgram[]> {
  if (accessToken) {
    const rows = await readCompleteSnapshot((from,to) => supabase.from('programs').select('*',{count:'exact'}).order('name').order('id').range(from,to).setHeader('Authorization','Bearer '+accessToken));
    return rows.map(normalizeProgram).sort((a,b) => (a.code === 'puppy' ? -1 : 1) - (b.code === 'puppy' ? -1 : 1));
  }
  const { data, error } = await supabase
    .from('programs')
    .select('*')
    .order('name', { ascending: true });

  if (error) throw error;
  return (data ?? [])
    .map(normalizeProgram)
    .sort((a, b) => (a.code === 'puppy' ? -1 : 1) - (b.code === 'puppy' ? -1 : 1));
}

export async function getProgramSchedules(
  dateKey = localTodayKey(),
  scheduleIds?: string[],
  accessToken?: string,
): Promise<ProgramSchedule[]> {
  const bundle = await loadScheduleBasesAndVersions(scheduleIds, accessToken);
  return sortProgramSchedules(
    bundle.schedules.map((schedule) =>
      overlayScheduleVersion(schedule, effectiveVersionForDate(bundle.versions, schedule.id, dateKey)),
    ),
  );
}


// An administrative dossier must not omit historical/inactive schedule references.
// Use the same effective-version projection, with pinned, exact-count pages.
export async function getCompleteProgramSchedules(scheduleIds: string[], accessToken: string): Promise<ProgramSchedule[]> {
  const schedules: ProgramSchedule[] = [];
  const versions: ProgramScheduleVersion[] = [];
  for (let i = 0; i < scheduleIds.length; i += 50) {
    const ids = scheduleIds.slice(i, i + 50);
    const [bases, revisions] = await Promise.all([
      readCompleteSnapshot((from, to) => supabase.from('program_schedules')
        .select('id,program_id,name,day_of_week,start_time,repeat_type,cycle_start_date,sequence_order,is_active,created_at,updated_at', { count: 'exact' })
        .in('id', ids).order('id').range(from, to).setHeader('Authorization', `Bearer ${accessToken}`)),
      readCompleteSnapshot((from, to) => supabase.from('program_schedule_versions')
        .select('id,schedule_id,effective_from,effective_to,name,day_of_week,start_time,repeat_type,cycle_start_date,sequence_order,is_active,change_note,created_by,created_at,retired_at,retired_by', { count: 'exact' })
        .in('schedule_id', ids).is('retired_at', null).order('id').range(from, to).setHeader('Authorization', `Bearer ${accessToken}`)),
    ]);
    if (bases.length !== ids.length || bases.some(row => !ids.includes(row.id)) ||
        revisions.some(row => !ids.includes(row.schedule_id)))
      throw incompleteSnapshotError('Incomplete administrative schedule references.');
    schedules.push(...bases.map(normalizeSchedule));
    versions.push(...revisions.map(normalizeScheduleVersion));
  }
  const dateKey = localTodayKey();
  return sortProgramSchedules(schedules.map(schedule =>
    overlayScheduleVersion(schedule, effectiveVersionForDate(versions, schedule.id, dateKey))));
}

export async function getProgramScheduleTimeline(accessToken?: string): Promise<ProgramSchedule[]> {
  const bundle = await loadScheduleBasesAndVersions(undefined, accessToken);
  return buildProgramScheduleTimeline(bundle);
}

export { getProgramScheduleFromTimeline } from './programs.domain';

export async function changeProgramScheduleFromDate(
  scheduleId: string,
  effectiveFrom: string,
  input: UpdateProgramScheduleInput & { changeNote?: string | null },
): Promise<string> {
  const current = (await getProgramSchedules(effectiveFrom, [scheduleId]))
    .find((schedule) => schedule.id === scheduleId);
  if (!current) throw new Error('Horario no encontrado para esa fecha.');

  const dayOfWeek = 'dayOfWeek' in input
    ? Math.max(0, Math.min(6, Number(input.dayOfWeek ?? current.day_of_week)))
    : current.day_of_week;
  const repeatType = input.repeatType ?? current.repeat_type;
  const cycleStartDate = repeatType === 'biweekly'
    ? (input.cycleStartDate || effectiveFrom)
    : null;

  const { data, error } = await supabase.rpc('admin_change_program_schedule_from_date', {
    p_schedule_id: scheduleId,
    p_effective_from: effectiveFrom,
    p_name: input.name?.trim() || current.name,
    p_day_of_week: dayOfWeek,
    p_start_time: input.startTime || String(current.start_time).slice(0, 8),
    p_repeat_type: repeatType,
    p_cycle_start_date: cycleStartDate ?? undefined,
    p_sequence_order: Math.max(1, Number(input.sequenceOrder ?? current.sequence_order)),
    p_is_active: input.isActive ?? current.is_active,
    p_change_note: input.changeNote?.trim() || undefined,
  });

  if (error) throw error;
  if (!data) throw new Error('Supabase no devolvio la nueva version del horario.');
  return String(data);
}

export async function updateProgramSchedule(
  scheduleId: string,
  input: UpdateProgramScheduleInput,
): Promise<void> {
  await changeProgramScheduleFromDate(scheduleId, localTodayKey(), input);
}


export async function getProtectedScheduleBundle(token: string) {
  const [programs, bundle] = await Promise.all([getPrograms(token), loadScheduleBasesAndVersions(undefined, token)]);
  if (bundle.schedules.some(row => !programs.some(program => program.id === row.program_id)))
    throw incompleteSnapshotError('Missing program for schedule.');
  const timeline = buildProgramScheduleTimeline(bundle);
  return { programs, timeline, bases: bundle.schedules };
}
