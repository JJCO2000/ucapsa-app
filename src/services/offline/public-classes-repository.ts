import { createClient } from '@supabase/supabase-js';
import type { Database } from '../../types/database.types';
import type { ProgramClassCancellation, ProgramSchedule, ProgramScheduleVersion, UcapsaProgram } from '../../types/app.types';
import { DEFAULT_READ_TIMEOUT_MS } from '../../utils/async.utils';
import { devWarn } from '../../lib/client-diagnostics';
import { createPublicSnapshotStore } from './public-announcement-store';
import { PUBLIC_CLASSES_SNAPSHOT_ID } from './public-announcement-store.types';
import { createPublicClassesRepository, type PublicClassesBundle } from './public-classes-repository.core';

const PAGE_SIZE = 200;
const FILTER_SIZE = 50;
async function readPages<T>(fetchPage: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const result = await fetchPage(offset, offset + PAGE_SIZE - 1);
    if (result.error) throw result.error;
    if (!Array.isArray(result.data)) throw Error('Missing public class page');
    rows.push(...result.data as T[]);
    if (result.data.length < PAGE_SIZE) return rows;
  }
}
async function readScoped<T>(ids: string[], read: (ids: string[]) => Promise<T[]>): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += FILTER_SIZE) rows.push(...await read(ids.slice(i, i + FILTER_SIZE)));
  return rows;
}
async function fetchPublicClasses(): Promise<PublicClassesBundle> {
  const client = createClient<Database>(process.env.EXPO_PUBLIC_SUPABASE_URL ?? '', process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DEFAULT_READ_TIMEOUT_MS);
  try {
    const programs = await readPages<UcapsaProgram>((from,to) => client.from('programs')
      .select('id,code,name,description,required_attendances,color_key,is_active,created_at,updated_at').eq('is_active',true)
      .order('id').range(from,to).abortSignal(controller.signal));
    const schedules = await readScoped(programs.map(p => p.id), ids => readPages<ProgramSchedule>((from,to) => client.from('program_schedules')
      .select('id,program_id,name,day_of_week,start_time,repeat_type,cycle_start_date,sequence_order,is_active,created_at,updated_at')
      .in('program_id',ids).eq('is_active',true).order('id').range(from,to).abortSignal(controller.signal)));
    // The version table has broader anonymous RLS than base schedules. Never
    // fetch versions/cancellations outside the explicitly allowed base IDs.
    const scheduleIds = schedules.map(s => s.id);
    const [versions, cancellations] = await Promise.all([
      readScoped(scheduleIds, ids => readPages<ProgramScheduleVersion>((from,to) => client.from('program_schedule_versions')
        .select('id,schedule_id,effective_from,effective_to,name,day_of_week,start_time,repeat_type,cycle_start_date,sequence_order,is_active,created_at,retired_at')
        .in('schedule_id',ids).is('retired_at',null).order('id').range(from,to).abortSignal(controller.signal))),
      readScoped(scheduleIds, ids => readPages<ProgramClassCancellation>((from,to) => client.from('program_class_cancellations')
        .select('id,schedule_id,cancellation_date,reason,restored_at,created_at,updated_at')
        .in('schedule_id',ids).is('restored_at',null).order('id').range(from,to).abortSignal(controller.signal))),
    ]);
    return { programs, schedules, versions, cancellations };
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}
const repository = createPublicClassesRepository(createPublicSnapshotStore(PUBLIC_CLASSES_SNAPSHOT_ID), fetchPublicClasses);
export async function readPublicClasses() {
  try { return await repository.read(); }
  catch (error) { devWarn('Could not read public classes repository.', error); return null; }
}
export async function refreshPublicClasses() {
  const snapshot = await repository.refresh();
  if (!snapshot) throw Error('Public classes snapshot unavailable after persistence');
  return snapshot;
}
