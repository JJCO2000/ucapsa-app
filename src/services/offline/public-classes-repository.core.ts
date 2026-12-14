import type { ProgramClassCancellation, ProgramSchedule, ProgramScheduleVersion, UcapsaProgram } from '../../types/app.types';
import type { CalendarClassesOfflineSnapshot } from '../client-read-cache.service';
import { buildProgramScheduleTimeline, getProgramScheduleFromTimeline } from '../programs.domain';
import type { PublicSnapshotStore } from './public-announcement-store.types';
import { createPublicSnapshotRepository } from './public-snapshot-repository.core';

export type PublicClassesBundle = {
  programs: UcapsaProgram[];
  schedules: ProgramSchedule[];
  versions: ProgramScheduleVersion[];
  cancellations: ProgramClassCancellation[];
};
const dateKey = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
function validSchedule(row: ProgramSchedule | ProgramScheduleVersion) {
  return row && text(row.id) && text(row.name) && Number.isInteger(row.day_of_week) && row.day_of_week >= 0 && row.day_of_week <= 6
    && typeof row.start_time === 'string' && /^\d{2}:\d{2}/.test(row.start_time)
    && (row.repeat_type === 'weekly' || row.repeat_type === 'biweekly') && (row.cycle_start_date === null || dateKey(row.cycle_start_date))
    && (row.repeat_type !== 'biweekly' || dateKey(row.cycle_start_date)) && Number.isInteger(row.sequence_order) && typeof row.is_active === 'boolean';
}
function unique(rows: { id: string }[]) { return new Set(rows.map(row => row.id)).size === rows.length; }

// Whitelist the persisted fields; do not serialize administrative notes, author IDs,
// nested server relations or fields added to the backend in the future.
export function validateClassesBundle(value: unknown, publicOnly: boolean): PublicClassesBundle {
  if (!value || typeof value !== 'object') throw Error('Invalid public classes bundle');
  const { programs, schedules, versions, cancellations } = value as PublicClassesBundle;
  if (![programs, schedules, versions, cancellations].every(Array.isArray)) throw Error('Invalid public classes collections');
  if (!programs.every(p => p && text(p.id) && text(p.code) && text(p.name) && typeof p.is_active === 'boolean' && (!publicOnly || p.is_active))
    || !schedules.every(s => validSchedule(s) && (!publicOnly || s.is_active) && text(s.program_id))
    || !versions.every(v => validSchedule(v) && text(v.schedule_id) && v.retired_at === null && dateKey(v.effective_from)
      && (v.effective_to === null || dateKey(v.effective_to) && v.effective_to >= v.effective_from))
    || !cancellations.every(c => c && text(c.id) && text(c.schedule_id) && dateKey(c.cancellation_date) && c.restored_at === null)) throw Error('Invalid public classes rows');
  if (![programs, schedules, versions, cancellations].every(unique)) throw Error('Duplicate public classes rows');
  const publicPrograms = new Set(programs.map(p => p.id));
  const publicSchedules = new Set(schedules.map(s => s.id));
  if (schedules.some(s => !publicPrograms.has(s.program_id)) || versions.some(v => !publicSchedules.has(v.schedule_id))
    || cancellations.some(c => !publicSchedules.has(c.schedule_id))) throw Error('Out-of-scope public class relation');
  // Reject overlapping version intervals: rendering both would duplicate a class.
  const bySchedule = new Map<string, ProgramScheduleVersion[]>();
  for (const v of versions) {
    const group = bySchedule.get(v.schedule_id) ?? [];
    group.push(v);
    bySchedule.set(v.schedule_id, group);
  }
  for (const group of bySchedule.values()) {
    group.sort((a,b) => a.effective_from.localeCompare(b.effective_from));
    for (let i=1; i<group.length; i++) {
      if (!group[i-1].effective_to || group[i-1].effective_to! >= group[i].effective_from) throw Error('Overlapping public class versions');
    }
  }
  if (new Set(cancellations.map(c => c.schedule_id + ':' + c.cancellation_date)).size !== cancellations.length) throw Error('Duplicate class cancellation date');
  return {
    programs: programs.map(p => ({ id:p.id, code:p.code, name:p.name, description:p.description, required_attendances:p.required_attendances, color_key:p.color_key, is_active:p.is_active, created_at:p.created_at, updated_at:p.updated_at })),
    schedules: schedules.map(s => ({ id:s.id, program_id:s.program_id, name:s.name, day_of_week:s.day_of_week, start_time:s.start_time, repeat_type:s.repeat_type, cycle_start_date:s.cycle_start_date, sequence_order:s.sequence_order, is_active:s.is_active, created_at:s.created_at, updated_at:s.updated_at })),
    versions: versions.map(v => ({ id:v.id, schedule_id:v.schedule_id, effective_from:v.effective_from, effective_to:v.effective_to, name:v.name, day_of_week:v.day_of_week, start_time:v.start_time, repeat_type:v.repeat_type, cycle_start_date:v.cycle_start_date, sequence_order:v.sequence_order, is_active:v.is_active, created_at:v.created_at, retired_at:null, change_note:null, created_by:null, retired_by:null })),
    cancellations: cancellations.map(c => ({ id:c.id, schedule_id:c.schedule_id, cancellation_date:c.cancellation_date, reason:c.reason, announcement_id:null, created_by:null, restored_at:null, restored_by:null, created_at:c.created_at, updated_at:c.updated_at })),
  };
}

export function validatePublicClasses(value: unknown): PublicClassesBundle {
  return validateClassesBundle(value, true);
}

export function projectPublicClasses(bundle: PublicClassesBundle): CalendarClassesOfflineSnapshot {
  const schedules = buildProgramScheduleTimeline(bundle);
  return {
    programs: [...bundle.programs].sort((a,b) => Number(b.code === 'puppy') - Number(a.code === 'puppy') || a.name.localeCompare(b.name)),
    schedules,
    cancellations: bundle.cancellations.map(c => ({ ...c, schedule: getProgramScheduleFromTimeline(schedules,c.schedule_id,c.cancellation_date) ?? bundle.schedules.find(s => s.id === c.schedule_id) ?? null })),
  };
}
export function createPublicClassesRepository(store: PublicSnapshotStore, fetchBundle: () => Promise<PublicClassesBundle>) {
  const repo = createPublicSnapshotRepository(store, fetchBundle, validatePublicClasses);
  const project = (snapshot: Awaited<ReturnType<typeof repo.read>>) => snapshot ? { ...snapshot, data: projectPublicClasses(snapshot.data) } : null;
  return { read: async () => project(await repo.read()), refresh: async () => project(await repo.refresh()) };
}
