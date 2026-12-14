import { supabase } from '../lib/supabase';
import type { TableRow } from '../types/database.helpers';
import type { ProgramAttendance } from '../types/app.types';
import { readCompleteSnapshot } from '../utils/complete-snapshot.utils';

// Pure transport for the account-scoped programs repository. No local writer
// or second source of truth. Pin every page to the original session token.
export async function fetchClientEnrollmentHistory(userId: string, token: string, signal?: AbortSignal) {
  const rows = await readCompleteSnapshot<TableRow<'program_enrollments'>>((from, to) => {
    const query = supabase.from('program_enrollments')
      .select('*', { count: 'exact' })
      .eq('user_id', userId)
      .order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(from, to).setHeader('Authorization', `Bearer ${token}`);
    return signal ? query.abortSignal(signal) : query;
  }, signal);
  if (rows.some(row => row.user_id !== userId)) throw new Error('Unexpected program owner.');
  return rows;
}

export async function fetchClientAttendanceHistory(enrollmentIds: string[], token: string, signal?: AbortSignal): Promise<ProgramAttendance[]> {
  const rows: ProgramAttendance[] = [];
  // Limit the URL's filter size, as in the public classes transport.
  for (let i = 0; i < enrollmentIds.length; i += 50) {
    const ids = enrollmentIds.slice(i, i + 50);
    const pageRows = await readCompleteSnapshot<ProgramAttendance>((from, to) => {
      const query = supabase.from('program_attendances')
        .select('*', { count: 'exact' }).in('enrollment_id', ids)
        .order('attendance_date', { ascending: false }).order('id', { ascending: false })
        .range(from, to).setHeader('Authorization', `Bearer ${token}`);
      return signal ? query.abortSignal(signal) : query;
    }, signal);
    const batchIds = new Set(ids);
    if (pageRows.some(row => !batchIds.has(row.enrollment_id))) throw new Error('Unexpected attendance enrollment.');
    rows.push(...pageRows);
  }
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('Duplicate attendance snapshot ID.');
  return rows;
}
