import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../types/database.types';
import type { ProgramClassCancellation, ProgramScheduleVersion } from '../../types/app.types';
import { readCompleteSnapshot } from '../../utils/complete-snapshot.utils';
import type { PublicClassesBundle } from './public-classes-repository.core';

const FILTER_SIZE = 50;
async function readScoped<T>(ids: string[], read: (ids: string[]) => Promise<T[]>): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += FILTER_SIZE) rows.push(...await read(ids.slice(i, i + FILTER_SIZE)));
  return rows;
}

// Same projection and completeness checks in public and account-scoped reads.
// A private authenticated request must not lose historical inactive schedules;
// only the public projection requires active bases/programs.
export async function fetchClassesBundle(client: SupabaseClient<Database>, signal: AbortSignal, accessToken?: string): Promise<PublicClassesBundle> {
  const programs = await readCompleteSnapshot((from,to) => {
    let query = client.from('programs')
      .select('id,code,name,description,required_attendances,color_key,is_active,created_at,updated_at', { count: 'exact' });
    query = accessToken ? query.setHeader('Authorization', 'Bearer ' + accessToken) : query.eq('is_active', true);
    return query.order('id').range(from,to).abortSignal(signal);
  }, signal);
  const schedules = await readScoped(programs.map(p => p.id), ids => readCompleteSnapshot((from,to) => {
    let query = client.from('program_schedules')
      .select('id,program_id,name,day_of_week,start_time,repeat_type,cycle_start_date,sequence_order,is_active,created_at,updated_at', { count: 'exact' }).in('program_id',ids);
    query = accessToken ? query.setHeader('Authorization', 'Bearer ' + accessToken) : query.eq('is_active',true);
    return query.order('id').range(from,to).abortSignal(signal);
  }, signal));
  const scheduleIds = schedules.map(s => s.id);
  const [versions, cancellations] = await Promise.all([
    readScoped(scheduleIds, ids => readCompleteSnapshot((from,to) => {
      let query = client.from('program_schedule_versions')
        .select('id,schedule_id,effective_from,effective_to,name,day_of_week,start_time,repeat_type,cycle_start_date,sequence_order,is_active,created_at,retired_at', { count: 'exact' })
        .in('schedule_id',ids).is('retired_at',null);
      if (accessToken) query = query.setHeader('Authorization', 'Bearer ' + accessToken);
      return query.order('id').range(from,to).abortSignal(signal);
    }, signal)),
    readScoped(scheduleIds, ids => readCompleteSnapshot((from,to) => {
      let query = client.from('program_class_cancellations')
        .select('id,schedule_id,cancellation_date,reason,restored_at,created_at,updated_at', { count: 'exact' })
        .in('schedule_id',ids).is('restored_at',null);
      if (accessToken) query = query.setHeader('Authorization', 'Bearer ' + accessToken);
      return query.order('id').range(from,to).abortSignal(signal);
    }, signal)),
  ]);
  return {
    programs: programs as PublicClassesBundle['programs'],
    schedules: schedules as PublicClassesBundle['schedules'],
    versions: versions.map(v => ({ ...v, change_note: null, created_by:null, retired_by:null })) as ProgramScheduleVersion[],
    cancellations: cancellations.map(c => ({ ...c, announcement_id:null, created_by:null, restored_by:null })) as ProgramClassCancellation[],
  };
}
