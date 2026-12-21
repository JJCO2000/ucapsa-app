import { readCompleteSnapshot, incompleteSnapshotError } from '../utils/complete-snapshot.utils';
import { supabase } from '../lib/supabase';
import type { MemberVisit, Profile } from '../types/app.types';

export type RegisterMemberVisitFromQrResult = {
  visit_id: string | null;
  result: 'registered' | 'already_registered' | 'invalid_qr' | 'membership_not_active' | 'not_authenticated' | string;
  message: string;
};

export type MemberVisitMonthlyStat = {
  month_start: string;
  total_visits: number;
  unique_members: number;
};

export type MemberVisitSummary = {
  total: number;
  thisMonth: number;
  lastVisitedAt: string | null;
};

function startOfCurrentMonthKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`;
}

export type AdminMemberVisitRow = MemberVisit & { profile: Profile | null };

export async function registerMyMemberVisitFromQr(
  token: string,
  clientEventId?: string | null,
  capturedAt?: string | null,
  accessToken?: string,
): Promise<RegisterMemberVisitFromQrResult> {
  const normalized = token.trim();
  if (!normalized) throw new Error('QR de socio vacio.');

  const request = clientEventId && capturedAt
    ? supabase.rpc('register_member_visit_from_qr', {
        p_qr_token: normalized,
        p_client_event_id: clientEventId,
        p_captured_at: capturedAt,
      })
    : clientEventId
      ? supabase.rpc('register_member_visit_from_qr', {
          p_qr_token: normalized,
          p_client_event_id: clientEventId,
        })
      : supabase.rpc('register_member_visit_from_qr', { p_qr_token: normalized });

  const response = await (accessToken ? request.setHeader('Authorization', `Bearer ${accessToken}`) : request);
  if (response.error) throw response.error;
  const first = Array.isArray(response.data) ? response.data[0] : response.data;
  if (!first) throw new Error('Supabase no devolvio resultado del registro de visita.');
  return first as RegisterMemberVisitFromQrResult;
}

export async function getMemberVisitSummaryForUser(userId: string): Promise<MemberVisitSummary> {
  const monthStart = startOfCurrentMonthKey();
  const [totalResult, monthResult, latestResult] = await Promise.all([
    supabase.from('member_visits').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    supabase.from('member_visits').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('visit_date', monthStart),
    supabase.from('member_visits').select('visited_at').eq('user_id', userId).order('visited_at', { ascending: false }).limit(1).maybeSingle(),
  ]);

  if (totalResult.error) throw totalResult.error;
  if (monthResult.error) throw monthResult.error;
  if (latestResult.error) throw latestResult.error;

  return {
    total: totalResult.count ?? 0,
    thisMonth: monthResult.count ?? 0,
    lastVisitedAt: latestResult.data?.visited_at ?? null,
  };
}

export async function getAdminMemberVisitMonthlyStats(months = 12): Promise<MemberVisitMonthlyStat[]> {
  const { data, error } = await supabase.rpc('get_admin_member_visit_monthly_stats', { p_months: Math.max(2, Math.min(24, Math.round(months))) });
  if (error) throw error;
  return (data ?? []).map((row) => ({
    month_start: String(row.month_start),
    total_visits: Number(row.total_visits ?? 0),
    unique_members: Number(row.unique_members ?? 0),
  }));
}

export async function getAdminMemberVisits(limit = 100): Promise<AdminMemberVisitRow[]> {
  const { data, error } = await supabase.from('member_visits').select('*').order('visited_at', { ascending: false }).limit(Math.max(1, Math.min(500, limit)));
  if (error) throw error;
  const visits = (data ?? []) as MemberVisit[];
  if (visits.length === 0) return [];
  const userIds = [...new Set(visits.map((item) => item.user_id))];
  const profilesResult = await supabase.from('profiles').select('*').in('user_id', userIds);
  if (profilesResult.error) throw profilesResult.error;
  const profiles = ((profilesResult.data ?? []) as Profile[]).reduce<Record<string, Profile>>((acc, profile) => {
    acc[profile.user_id] = profile;
    return acc;
  }, {});
  return visits.map((visit) => ({ ...visit, profile: profiles[visit.user_id] ?? null }));
}

export async function getAdminMemberVisitsForUser(userId: string, accessToken?: string): Promise<MemberVisit[]> {
  if (accessToken) {
    const rows = await readCompleteSnapshot<MemberVisit>((from, to) => supabase.from('member_visits')
      .select('id,user_id,membership_id,visited_at,visit_date,source,recorded_by,notes,created_at,updated_at', { count: 'exact' })
      .eq('user_id', userId).order('visited_at', { ascending: false }).order('id', { ascending: false })
      .range(from, to).setHeader('Authorization', `Bearer ${accessToken}`));
    if (rows.some(row => row.user_id !== userId)) throw incompleteSnapshotError('Unexpected visit owner.');
    return rows;
  }
  const { data, error } = await supabase.from('member_visits').select('*').eq('user_id', userId).order('visited_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as MemberVisit[];
}

export async function registerMemberVisitAdmin(input: { userId: string; visitedAt?: string; notes?: string | null }): Promise<string> {
  const { data, error } = await supabase.rpc('register_member_visit_admin', {
    p_user_id: input.userId,
    p_visited_at: input.visitedAt ?? new Date().toISOString(),
    p_notes: input.notes?.trim() || undefined,
  });
  if (error) throw error;
  if (!data) throw new Error('No se pudo crear la visita.');
  return String(data);
}

export async function correctMemberVisitAdmin(input: { visitId: string; visitedAt: string; notes?: string | null }): Promise<void> {
  const { error } = await supabase.rpc('correct_member_visit_admin', {
    p_visit_id: input.visitId,
    p_visited_at: input.visitedAt,
    p_notes: input.notes?.trim() || undefined,
  });
  if (error) throw error;
}

export async function deleteMemberVisitAdmin(visitId: string): Promise<void> {
  const { error } = await supabase.rpc('delete_member_visit_admin', { p_visit_id: visitId });
  if (error) throw error;
}

