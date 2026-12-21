import { supabase } from '../lib/supabase';
import { readCompleteSnapshot, incompleteSnapshotError } from '../utils/complete-snapshot.utils';
import type { Profile, ProgramDogLink, ProgramEnrollmentWithDetails } from '../types/app.types';
import { localTodayKey, normalizeEnrollment } from './programs.domain';
import { getProgramSchedules, getPrograms } from './program-schedules.service';
import { fetchClientAttendanceHistory } from './program-history-read.internal';

/** Complete administrative list, with QR credentials removed before persistence. */
export async function getProtectedAdminProgramWorkspace(token: string) {
  const auth = 'Bearer ' + token;
  const [programs, profiles, raw, schedules] = await Promise.all([
    getPrograms(token),
    readCompleteSnapshot((from,to)=>supabase.from('profiles').select('id,user_id,full_name,email,phone,role,dog_name,avatar_color,created_at,updated_at',{count:'exact'}).order('full_name').order('id').range(from,to).setHeader('Authorization',auth)),
    readCompleteSnapshot((from,to)=>supabase.from('program_enrollments').select('*',{count:'exact'}).order('created_at',{ascending:false}).order('id').range(from,to).setHeader('Authorization',auth)),
    getProgramSchedules(localTodayKey(),undefined,token),
  ]);
  const enrollments=raw.map(row=>({...normalizeEnrollment(row),qr_token:''}));
  const dogIds=[...new Set(enrollments.flatMap(row=>row.dog_id?[row.dog_id]:[]))];
  const dogs:ProgramDogLink[]=[];
  for(let i=0;i<dogIds.length;i+=50) {
    const ids=dogIds.slice(i,i+50);
    const result=await readCompleteSnapshot((from,to)=>supabase.from('dogs').select('id,name,is_active,created_at,updated_at,user_id',{count:'exact'}).in('id',ids).order('id').range(from,to).setHeader('Authorization',auth));
    if(result.length!==ids.length || result.some(row=>!ids.includes(row.id) || enrollments.some(item=>item.dog_id===row.id && item.user_id!==row.user_id))) throw incompleteSnapshotError('Missing or foreign enrollment dog.');
    dogs.push(...result.map(({user_id:_,...dog})=>dog));
  }
  const attends=await fetchClientAttendanceHistory(enrollments.map(row=>row.id),token);
  const rows:ProgramEnrollmentWithDetails[]=enrollments.map(enrollment=>{
    const program=programs.find(row=>row.id===enrollment.program_id);
    const schedule=schedules.find(row=>row.id===enrollment.schedule_id);
    const profile=profiles.find(row=>row.user_id===enrollment.user_id) as Profile|undefined;
    const dog=dogs.find(row=>row.id===enrollment.dog_id) ?? null;
    if(!program || !schedule || schedule.program_id!==program.id || !profile || (enrollment.dog_id && !dog)) throw incompleteSnapshotError('Missing enrollment references.');
    return {enrollment,program,schedule,profile,dog,attendances:attends.filter(row=>row.enrollment_id===enrollment.id)};
  });
  return {programs,schedules,profiles:profiles as Profile[],rows};
}
