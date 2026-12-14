import { supabase } from '../lib/supabase';

export type ClassRsvpResponse = 'yes' | 'no';

export type MyClassRsvp = {
  enrollmentId: string;
  classDate: string;
  response: ClassRsvpResponse;
  respondedAt: string;
};

export type AdminClassRsvpSummary = {
  scheduleId: string;
  programCode: string;
  programName: string;
  programLevel: string;
  scheduleName: string;
  startTime: string;
  eligibleCount: number;
  confirmedCount: number;
  declinedCount: number;
  noResponseCount: number;
};

export function localDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function tomorrowDateKey(date = new Date()) {
  return localDateKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1, 12, 0, 0, 0));
}

export async function getAdminClassRsvpSummary(
  classDate = tomorrowDateKey(),
): Promise<AdminClassRsvpSummary[]> {
  const { data, error } = await supabase.rpc('get_admin_class_rsvp_summary', {
    p_class_date: classDate,
  });
  if (error) throw error;

  return (data ?? []).map((row) => ({
    scheduleId: row.schedule_id,
    programCode: row.program_code,
    programName: row.program_name,
    programLevel: row.program_level,
    scheduleName: row.schedule_name,
    startTime: String(row.start_time ?? '').slice(0, 5),
    eligibleCount: Number(row.eligible_count ?? 0),
    confirmedCount: Number(row.confirmed_count ?? 0),
    declinedCount: Number(row.declined_count ?? 0),
    noResponseCount: Number(row.no_response_count ?? 0),
  }));
}
