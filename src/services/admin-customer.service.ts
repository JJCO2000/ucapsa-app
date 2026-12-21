import { supabase } from '../lib/supabase';
import { getCompleteProgramSchedules } from './program-schedules.service';
import { getCurrentSession } from './auth.service';
import { readCompleteSnapshot, incompleteSnapshotError } from '../utils/complete-snapshot.utils';
import { getAdminMemberVisitsForUser } from './member-visits.service';
import { getDogsForUser, type BasicDog } from './dogs.service';
import type {
  Membership,
  Payment,
  Profile,
  ProgramAttendance,
  ProgramEnrollment,
  ProgramEnrollmentWithDetails,
  ProgramSchedule,
  UcapsaProgram,
  MemberVisit,
} from '../types/app.types';

export type AdminCustomerPayment = Payment & {
  obligation_id?: string | null;
};

export type AdminCustomerPaymentObligation = {
  id: string;
  user_id: string;
  membership_id: string | null;
  obligation_type: 'membership' | 'program' | 'service' | 'purchase' | 'other' | string;
  concept: string;
  period_start: string | null;
  period_end: string | null;
  due_date: string;
  amount: number;
  currency: string;
  source: string;
  cancelled_at: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type AdminCustomerRecord = {
  profile: Profile;
  membership: Membership | null;
  payments: AdminCustomerPayment[];
  obligations: AdminCustomerPaymentObligation[];
  enrollments: ProgramEnrollmentWithDetails[];
  dogs: BasicDog[];
  memberVisits: MemberVisit[];
};

function unique(values: string[]) {
  return [...new Set(values.filter(Boolean))];
}

// Read the existing canonical tables under one pinned administrator identity.
// Exact counts and stable secondary IDs detect truncation and duplicates; these
// independent reads are not a server-side transactional snapshot.
export async function getAdminCustomerRecord(userId: string, expectedActorId?: string): Promise<AdminCustomerRecord> {
  const normalizedUserId = userId.trim();
  if (!normalizedUserId) throw new Error('Falta el usuario de la ficha.');
  const initial = await getCurrentSession();
  if (initial.error) throw initial.error;
  const actor = initial.data.session?.user.id ?? '';
  const token = initial.data.session?.access_token ?? '';
  if (!actor || !token || (expectedActorId && actor !== expectedActorId))
    throw Object.assign(new Error('Admin account changed.'), { status: 403 });
  const auth = `Bearer ${token}`;
  async function assertAdmin() {
    const current = await getCurrentSession();
    if (current.error) throw current.error;
    if (current.data.session?.user.id !== actor)
      throw Object.assign(new Error('Admin account changed.'), { status: 403 });
    const result = await supabase.from('profiles').select('user_id,role').eq('user_id', actor)
      .setHeader('Authorization', auth).maybeSingle();
    if (result.error) throw result.error;
    if (!result.data || result.data.user_id !== actor || !['admin', 'super_admin'].includes(result.data.role))
      throw Object.assign(new Error('Admin access denied.'), { status: 403 });
  }
  await assertAdmin();

  const [profileResult, membershipResult, payments, enrollments, obligations, dogs, memberVisits] = await Promise.all([
    supabase.from('profiles').select('id,user_id,full_name,email,phone,role,avatar_color,created_at,updated_at')
      .eq('user_id', normalizedUserId).setHeader('Authorization', auth).maybeSingle(),
    supabase.from('memberships').select('id,user_id,member_number,status,start_date,end_date,qr_token,approved_by,current_payment_status,last_payment_at,payment_notes,created_at,updated_at')
      .eq('user_id', normalizedUserId).setHeader('Authorization', auth).maybeSingle(),
    readCompleteSnapshot<AdminCustomerPayment>((from, to) => supabase.from('payments')
      .select('id,user_id,membership_id,obligation_id,amount,concept,status,payment_method,paid_at,registered_by,notes,period_label,voided_at,voided_by,void_reason,created_at,updated_at',{count:'exact'})
      .eq('user_id', normalizedUserId).order('created_at',{ascending:false}).order('id',{ascending:false})
      .range(from,to).setHeader('Authorization',auth)),
    readCompleteSnapshot((from,to) => supabase.from('program_enrollments')
      .select('id,user_id,program_id,schedule_id,dog_name,physical_card_number,qr_token,status,attendances_count,program_level,last_attendance_at,notes,started_at,card_started_on,card_expires_on,requirements_met_at,dog_id,access_mode,membership_id,completed_at,cancelled_at,created_at,updated_at',{count:'exact'})
      .eq('user_id',normalizedUserId).order('created_at',{ascending:false}).order('id',{ascending:false})
      .range(from,to).setHeader('Authorization',auth)).then(rows => rows as ProgramEnrollment[]),
    readCompleteSnapshot<AdminCustomerPaymentObligation>((from,to) => supabase.from('payment_obligations')
      .select('id,user_id,membership_id,obligation_type,concept,period_start,period_end,due_date,amount,currency,source,cancelled_at,notes,created_at,updated_at',{count:'exact'})
      .eq('user_id',normalizedUserId).order('due_date',{ascending:false}).order('id',{ascending:false})
      .range(from,to).setHeader('Authorization',auth)),
    getDogsForUser(normalizedUserId,token),
    getAdminMemberVisitsForUser(normalizedUserId,token),
  ]);
  if (profileResult.error) throw profileResult.error;
  if (membershipResult.error) throw membershipResult.error;
  if (!profileResult.data || profileResult.data.user_id !== normalizedUserId)
    throw new Error('El servidor devolvió la ficha de otro cliente o no disponible.');
  const profile = profileResult.data as Profile;
  const membership = membershipResult.data as Membership | null;
  if (membership && membership.user_id !== normalizedUserId ||
      [...payments,...obligations,...enrollments,...memberVisits].some(row => row.user_id !== normalizedUserId))
    throw new Error('Admin dossier contains a foreign account.');
  const obligationIds = new Set(obligations.map(row => row.id));
  if ([...payments,...obligations].some(row => row.amount == null || !Number.isFinite(Number(row.amount))) ||
      payments.some(row => row.obligation_id && !obligationIds.has(row.obligation_id)))
    throw incompleteSnapshotError('Incomplete payment ledger.');

  const programIds = unique(enrollments.map(row=>row.program_id));
  const scheduleIds = unique(enrollments.map(row=>row.schedule_id));
  const enrollmentIds = unique(enrollments.map(row=>row.id));
  const programs: UcapsaProgram[] = [];
  const attendances: ProgramAttendance[] = [];
  const schedulesPromise = getCompleteProgramSchedules(scheduleIds, token);
  const [currentSchedules] = await Promise.all([
    schedulesPromise,
    (async()=>{
      for(let i=0;i<programIds.length;i+=50) {
        const ids=programIds.slice(i,i+50);
        const rows=await readCompleteSnapshot((from,to)=>supabase.from('programs')
          .select('id,code,name,description,required_attendances,color_key,is_active,created_at,updated_at',{count:'exact'})
          .in('id',ids).order('id').range(from,to).setHeader('Authorization',auth));
        if(rows.length!==ids.length||rows.some(row=>!ids.includes(row.id)))
          throw incompleteSnapshotError('Incomplete enrollment program references.');
        programs.push(...rows as UcapsaProgram[]);
      }
    })(),
    (async()=>{
      for(let i=0;i<enrollmentIds.length;i+=50) {
        const ids=enrollmentIds.slice(i,i+50);
        const rows=await readCompleteSnapshot<ProgramAttendance>((from,to)=>supabase.from('program_attendances')
          .select('id,enrollment_id,attendance_date,session_id,source,recorded_at,marked_by,notes,outside_window,created_at,updated_at',{count:'exact'})
          .in('enrollment_id',ids).order('attendance_date',{ascending:false}).order('id',{ascending:false})
          .range(from,to).setHeader('Authorization',auth));
        if(rows.some(row=>!ids.includes(row.enrollment_id)))throw new Error('Unexpected attendance enrollment.');
        attendances.push(...rows);
      }
    })(),
  ]);
  if(new Set(attendances.map(row=>row.id)).size!==attendances.length)
    throw incompleteSnapshotError('Duplicate attendance snapshot ID.');
  const programsById=new Map(programs.map(row=>[row.id,row]));
  const schedulesById=new Map(currentSchedules.map(row=>[row.id,row]));
  const attendancesByEnrollment=new Map<string,ProgramAttendance[]>();
  for(const row of attendances) {
    const list=attendancesByEnrollment.get(row.enrollment_id)??[];
    list.push(row);attendancesByEnrollment.set(row.enrollment_id,list);
  }
  const detailedEnrollments=enrollments.map((enrollment): ProgramEnrollmentWithDetails => {
    const program=programsById.get(enrollment.program_id);
    const schedule=schedulesById.get(enrollment.schedule_id);
    if(!program||!schedule||schedule.program_id!==program.id)
      throw incompleteSnapshotError('Incomplete enrollment schedule references.');
    return {enrollment,program,schedule,profile,dog:enrollment.dog_id ? dogs.find(dog=>dog.id===enrollment.dog_id)??null:null,
      attendances:attendancesByEnrollment.get(enrollment.id)??[]};
  });
  await assertAdmin();
  return {profile,membership,payments,obligations,enrollments:detailedEnrollments,dogs,memberVisits};
}

// The local reading projection deliberately excludes QR credentials. The online
// operational editor continues to use the original service and original types.
export function projectAdminCustomerRead(record: AdminCustomerRecord) {
  const membership = record.membership ? (({qr_token: _, ...safe})=>safe)(record.membership) : null;
  const enrollments = record.enrollments.map(({enrollment,...item})=>{
    const {qr_token: _, ...safe}=enrollment;
    return {...item,enrollment:safe};
  });
  return {...record,membership,enrollments};
}
export type AdminCustomerReadRecord = ReturnType<typeof projectAdminCustomerRead>;
