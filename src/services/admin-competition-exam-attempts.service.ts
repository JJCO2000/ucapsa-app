import { readCompleteSnapshot, incompleteSnapshotError } from '../utils/complete-snapshot.utils';
import { completeStaffRows } from './offline/verified-staff-read.service';
import { supabase } from '../lib/supabase';
import type { Database } from '../types/database.types';

import {
  getAdminCompetitionSeasons,
  type CompetitionSeason,
} from './admin-competition-seasons.service';
import {
  type CompetitionExam,
  type CompetitionExamItem,
} from './admin-competition-exam-definition.service';

export type CompetitionExamAttempt = Database['public']['Tables']['ucapsa_exam_attempts']['Row'];
export type CompetitionExamItemResult = Database['public']['Tables']['ucapsa_exam_item_results']['Row'];
export type CompetitionExamAttemptSummary = Database['public']['Views']['ucapsa_exam_attempt_summary']['Row'];

export type CompetitionExamDog = Pick<
  Database['public']['Tables']['dogs']['Row'],
  'id' | 'name' | 'user_id' | 'is_active'
> & {
  ownerName: string | null;
};

export type AdminCompetitionExamAttemptRow = {
  attempt: CompetitionExamAttempt;
  summary: CompetitionExamAttemptSummary;
  dogName: string;
  ownerName: string | null;
};

export type AdminCompetitionExamAttemptsWorkspace = {
  exam: CompetitionExam;
  season: CompetitionSeason | null;
  dogs: CompetitionExamDog[];
  attempts: AdminCompetitionExamAttemptRow[];
};

export type AdminCompetitionExamAttemptDetail = {
  attempt: CompetitionExamAttempt;
  exam: CompetitionExam;
  season: CompetitionSeason | null;
  dog: CompetitionExamDog;
  items: CompetitionExamItem[];
  results: CompetitionExamItemResult[];
  totalPointsAwarded: number;
  maxPoints: number;
  isComplete: boolean;
};

async function getCompetitionExamDogsWithOwners(token?: string): Promise<CompetitionExamDog[]> {
  const dogsResult = token ? {error:null, data: await readCompleteSnapshot((from,to) => supabase.from('dogs').select('id,name,user_id,is_active',{count:'exact'}).order('name').order('id').range(from,to).setHeader('Authorization','Bearer '+token))} : await supabase
    .from('dogs')
    .select('id,name,user_id,is_active')
    .order('name', { ascending: true })
    .limit(1000);
  if (dogsResult.error) throw dogsResult.error;

  const dogs = dogsResult.data ?? [];
  const ownerIds = [...new Set(dogs.map((dog) => dog.user_id).filter(Boolean))];
  let profiles: Array<Pick<Database['public']['Tables']['profiles']['Row'], 'user_id' | 'full_name' | 'email'>> = [];

  if (token) {
    for (let i=0;i<ownerIds.length;i+=50) {
      const ids=ownerIds.slice(i,i+50);
      profiles.push(...await completeStaffRows((from,to) => supabase.from('profiles').select('user_id,full_name,email',{count:'exact'}).in('user_id',ids).order('user_id').range(from,to).setHeader('Authorization','Bearer '+token), row=>row.user_id));
    }
    if (profiles.length !== ownerIds.length) throw incompleteSnapshotError('Missing exam dog owners.');
  } else if (ownerIds.length > 0) {
    const profilesResult = await supabase
      .from('profiles')
      .select('user_id,full_name,email')
      .in('user_id', ownerIds);
    if (profilesResult.error) throw profilesResult.error;
    profiles = profilesResult.data ?? [];
  }

  const profileByUserId = new Map(profiles.map((profile) => [profile.user_id, profile]));
  return dogs.map((dog) => {
    const profile = profileByUserId.get(dog.user_id);
    return {
      ...dog,
      ownerName: profile?.full_name?.trim() || profile?.email?.trim() || null,
    };
  });
}

export async function getAdminCompetitionExamAttemptsWorkspace(
  examId: string,
  token?: string,
): Promise<AdminCompetitionExamAttemptsWorkspace> {
  const cleanExamId = examId.trim();
  if (!cleanExamId) throw new Error('Falta el examen.');

  const pin = <T extends {setHeader(name:string,value:string):T}>(query:T):T => token ? query.setHeader('Authorization','Bearer '+token) : query;
  const [examResult, seasons, dogs, attemptsResult, rawAttemptsResult] = await Promise.all([
    pin(supabase.from('ucapsa_exams').select('*').eq('id', cleanExamId).single()),
    getAdminCompetitionSeasons(token),
    getCompetitionExamDogsWithOwners(token),
    token ? completeStaffRows((from,to)=>supabase.from('ucapsa_exam_attempt_summary').select('*',{count:'exact'}).eq('exam_id',cleanExamId).order('presented_at',{ascending:false}).order('attempt_id').range(from,to).setHeader('Authorization','Bearer '+token), row=>row.attempt_id ?? '').then(data=>({data,error:null})) : supabase
      .from('ucapsa_exam_attempt_summary')
      .select('*')
      .eq('exam_id', cleanExamId)
      .order('presented_at', { ascending: false }),
    token ? readCompleteSnapshot((from,to)=>supabase.from('ucapsa_exam_attempts').select('*',{count:'exact'}).eq('exam_id',cleanExamId).order('presented_at',{ascending:false}).order('id').range(from,to).setHeader('Authorization','Bearer '+token)).then(data=>({data,error:null})) : supabase
      .from('ucapsa_exam_attempts')
      .select('*')
      .eq('exam_id', cleanExamId)
      .order('presented_at', { ascending: false }),
  ]);

  if (examResult.error) throw examResult.error;
  if (attemptsResult.error) throw attemptsResult.error;
  if (rawAttemptsResult.error) throw rawAttemptsResult.error;

  const dogById = new Map(dogs.map((dog) => [dog.id, dog]));
  const rawAttemptById = new Map((rawAttemptsResult.data ?? []).map((attempt) => [attempt.id, attempt]));
  const attempts = (attemptsResult.data ?? []).flatMap<AdminCompetitionExamAttemptRow>((summary) => {
    if (!summary.attempt_id) return [];
    const attempt = rawAttemptById.get(summary.attempt_id);
    if (!attempt) return [];
    const dog = summary.dog_id ? dogById.get(summary.dog_id) : null;
    return [{
      attempt,
      summary,
      dogName: dog?.name ?? 'Perro no disponible',
      ownerName: dog?.ownerName ?? null,
    }];
  });

  if (token && (examResult.data.id !== cleanExamId || !seasons.some(season=>season.id===examResult.data.season_id) || attempts.length !== rawAttemptById.size || attempts.length !== (attemptsResult.data ?? []).length || attempts.some(row=>row.attempt.exam_id !== cleanExamId || !dogById.has(row.attempt.dog_id)))) throw incompleteSnapshotError('Incomplete exam attempt references.');
  return {
    exam: examResult.data,
    season: seasons.find((season) => season.id === examResult.data.season_id) ?? null,
    dogs,
    attempts,
  };
}

export async function getAdminCompetitionExamAttemptDetail(
  attemptId: string,
  token?: string,
): Promise<AdminCompetitionExamAttemptDetail> {
  const cleanAttemptId = attemptId.trim();
  if (!cleanAttemptId) throw new Error('Falta el intento.');

  const pin = <T extends {setHeader(name:string,value:string):T}>(query:T):T => token ? query.setHeader('Authorization','Bearer '+token) : query;
  const attemptResult = await pin(supabase
    .from('ucapsa_exam_attempts')
    .select('*')
    .eq('id', cleanAttemptId)
    .single());
  if (attemptResult.error) throw attemptResult.error;

  const attempt = attemptResult.data;
  const [examResult, itemsResult, resultsResult, dogResult, seasons] = await Promise.all([
    pin(supabase.from('ucapsa_exams').select('*').eq('id', attempt.exam_id).single()),
    token ? readCompleteSnapshot((from,to)=>supabase.from('ucapsa_exam_items').select('*',{count:'exact'}).eq('exam_id',attempt.exam_id).order('sort_order').order('item_number').order('id').range(from,to).setHeader('Authorization','Bearer '+token)).then(data=>({data,error:null})) : supabase
      .from('ucapsa_exam_items')
      .select('*')
      .eq('exam_id', attempt.exam_id)
      .order('sort_order', { ascending: true })
      .order('item_number', { ascending: true }),
    token ? completeStaffRows((from,to)=>supabase.from('ucapsa_exam_item_results').select('*',{count:'exact'}).eq('attempt_id',cleanAttemptId).order('exam_item_id').range(from,to).setHeader('Authorization','Bearer '+token),row=>row.exam_item_id).then(data=>({data,error:null})) : supabase
      .from('ucapsa_exam_item_results')
      .select('*')
      .eq('attempt_id', cleanAttemptId),
    pin(supabase
      .from('dogs')
      .select('id,name,user_id,is_active')
      .eq('id', attempt.dog_id)
      .single()),
    getAdminCompetitionSeasons(token),
  ]);

  if (examResult.error) throw examResult.error;
  if (itemsResult.error) throw itemsResult.error;
  if (resultsResult.error) throw resultsResult.error;
  if (dogResult.error) throw dogResult.error;

  const profileResult = await pin(supabase
    .from('profiles')
    .select('user_id,full_name,email')
    .eq('user_id', dogResult.data.user_id)
    .maybeSingle());
  if (profileResult.error) throw profileResult.error;

  const dog: CompetitionExamDog = {
    ...dogResult.data,
    ownerName: profileResult.data?.full_name?.trim() || profileResult.data?.email?.trim() || null,
  };
  const items = itemsResult.data ?? [];
  const results = resultsResult.data ?? [];
  const itemIds = new Set(items.map((item) => item.id));
  const validResults = results.filter((result) => itemIds.has(result.exam_item_id));
  if (token && (attempt.id !== cleanAttemptId || examResult.data.id !== attempt.exam_id || dog.id !== attempt.dog_id || !profileResult.data || !seasons.some(season=>season.id===examResult.data.season_id) || validResults.length !== results.length || new Set(results.map(row=>row.exam_item_id)).size !== results.length || items.some(item=>item.exam_id!==attempt.exam_id) || results.some(row=>row.attempt_id!==cleanAttemptId))) throw incompleteSnapshotError('Incomplete exam results.');
  const totalPointsAwarded = validResults.reduce((sum, result) => sum + Number(result.points_awarded ?? 0), 0);
  const maxPoints = items.reduce((sum, item) => sum + Number(item.max_points ?? 0), 0);

  return {
    attempt,
    exam: examResult.data,
    season: seasons.find((season) => season.id === examResult.data.season_id) ?? null,
    dog,
    items,
    results: validResults,
    totalPointsAwarded,
    maxPoints,
    isComplete: items.length > 0 && validResults.length === items.length,
  };
}

export async function createCompetitionExamAttempt(input: {
  examId: string;
  dogId: string;
  presentedAt?: string | null;
}) {
  const examId = input.examId.trim();
  const dogId = input.dogId.trim();
  if (!examId || !dogId) throw new Error('Selecciona examen y perro.');

  const args: Database['public']['Functions']['admin_create_ucapsa_exam_attempt']['Args'] = {
    p_exam_id: examId,
    p_dog_id: dogId,
  };
  const presentedAt = input.presentedAt?.trim();
  if (presentedAt) args.p_presented_at = presentedAt;

  const { data, error } = await supabase.rpc('admin_create_ucapsa_exam_attempt', args);
  if (error) throw error;
  return data;
}

export async function saveCompetitionExamItemResult(input: {
  attemptId: string;
  examItemId: string;
  pointsAwarded: number;
  evaluatorNote?: string | null;
}) {
  const attemptId = input.attemptId.trim();
  const examItemId = input.examItemId.trim();
  if (!attemptId || !examItemId) throw new Error('Falta el intento o el ejercicio.');
  if (!Number.isFinite(input.pointsAwarded) || input.pointsAwarded < 0) {
    throw new Error('La puntuación debe ser cero o mayor.');
  }

  const { data, error } = await supabase.rpc('admin_upsert_ucapsa_exam_item_result', {
    p_attempt_id: attemptId,
    p_exam_item_id: examItemId,
    p_points_awarded: input.pointsAwarded,
    p_evaluator_note: input.evaluatorNote?.trim() || undefined,
  });
  if (error) throw error;
  return data;
}

export async function deleteCompetitionExamItemResult(input: {
  attemptId: string;
  examItemId: string;
}) {
  const attemptId = input.attemptId.trim();
  const examItemId = input.examItemId.trim();
  if (!attemptId || !examItemId) throw new Error('Falta el intento o el ejercicio.');

  const { data, error } = await supabase.rpc('admin_delete_ucapsa_exam_item_result', {
    p_attempt_id: attemptId,
    p_exam_item_id: examItemId,
  });
  if (error) throw error;
  return data;
}

export async function reviewCompetitionExamAttempt(attemptId: string) {
  const cleanId = attemptId.trim();
  if (!cleanId) throw new Error('Falta el intento.');
  const { data, error } = await supabase.rpc('admin_review_ucapsa_exam_attempt', { p_attempt_id: cleanId });
  if (error) throw error;
  return data;
}

export async function publishCompetitionExamAttempt(input: {
  attemptId: string;
  makeOfficial: boolean;
}) {
  const attemptId = input.attemptId.trim();
  if (!attemptId) throw new Error('Falta el intento.');
  const { data, error } = await supabase.rpc('admin_publish_ucapsa_exam_attempt', {
    p_attempt_id: attemptId,
    p_make_official: input.makeOfficial,
  });
  if (error) throw error;
  return data;
}

export async function setCompetitionExamOfficialAttempt(attemptId: string) {
  const cleanId = attemptId.trim();
  if (!cleanId) throw new Error('Falta el intento.');
  const { data, error } = await supabase.rpc('admin_set_ucapsa_exam_official_attempt', {
    p_attempt_id: cleanId,
  });
  if (error) throw error;
  return data;
}

export async function voidCompetitionExamAttempt(attemptId: string) {
  const cleanId = attemptId.trim();
  if (!cleanId) throw new Error('Falta el intento.');
  const { data, error } = await supabase.rpc('admin_void_ucapsa_exam_attempt', {
    p_attempt_id: cleanId,
  });
  if (error) throw error;
  return data;
}

