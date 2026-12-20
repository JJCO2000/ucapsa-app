import { supabase } from '../lib/supabase';

export type ClassRsvpResponse = 'yes' | 'no';

export type MyClassRsvp = {
  enrollmentId: string;
  classDate: string;
  response: ClassRsvpResponse;
  respondedAt: string;
};

import { normalizeStaffClassSummary, type StaffClassSummaryRow } from './staff-class-summary.domain';
export type AdminClassRsvpSummary = StaffClassSummaryRow;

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

  return (data ?? []).map(normalizeStaffClassSummary);
}
