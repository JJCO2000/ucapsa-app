import { completeStaffRows } from './offline/verified-staff-read.service';
import { supabase } from '../lib/supabase';
import type { TableRow } from '../types/database.helpers';

export type IntroAgendaStatus = 'planned' | 'yes' | 'no' | 'cancelled';
export type IntroAgendaPlan = TableRow<'intro_class_agenda_plans'> & { status: IntroAgendaStatus };

export function isSaturdayIntroClass(input: {
  programCode?: string | null;
  dayOfWeek: number;
  time: string;
  sequenceOrder?: number | null;
}) {
  return input.programCode === 'puppy' && input.dayOfWeek === 6
    && input.time.slice(0, 5) === '10:00' && input.sequenceOrder === 1;
}

export type StaffIntroVisit = Pick<IntroAgendaPlan, 'id' | 'user_id' | 'dog_id' | 'schedule_id' | 'class_date' | 'status'> & { clientName: string; dogName: string };
export async function getStaffIntroAgendaPlans(classDate: string, token?: string): Promise<StaffIntroVisit[]> {
  const query = () => supabase.rpc('get_staff_intro_class_agenda', { p_class_date: classDate }, token ? {count:'exact'} : undefined);
  const { data, error } = token ? { error: null, data: await completeStaffRows((from,to) => query().order('id').range(from,to).setHeader('Authorization','Bearer '+token), row => row.id) } : await query();
  if (error) throw error;
  return (data ?? []).map(row => ({
    id: row.id,
    user_id: row.user_id,
    dog_id: row.dog_id,
    schedule_id: row.schedule_id,
    class_date: row.class_date,
    status: row.status as IntroAgendaStatus,
    clientName: row.client_name,
    dogName: row.dog_name,
  }));
}

