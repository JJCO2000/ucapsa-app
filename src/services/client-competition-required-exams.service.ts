import { refreshCompetitionResource } from './client-competition-refresh.internal';
import { supabase } from '../lib/supabase';
import { readClientResource, type CachedResource } from './client-read-cache.service';

export type RequiredCompetitionExam = { id: string; title: string; code: string };

function resourceKey(seasonId: string) {
  return 'competition-required-exams:' + seasonId;
}

export async function getCachedRequiredCompetitionExams(
  userId: string, seasonId: string,
): Promise<CachedResource<RequiredCompetitionExam[]> | null> {
  return readClientResource<RequiredCompetitionExam[]>(userId, resourceKey(seasonId));
}

export async function refreshRequiredCompetitionExams(
  userId: string, seasonId: string,
): Promise<CachedResource<RequiredCompetitionExam[]>> {
  if (!userId || !seasonId) throw new Error('Falta usuario o temporada.');
  return refreshCompetitionResource(userId, resourceKey(seasonId), async token => {
    const { data, error, count } = await supabase.from('ucapsa_exams')
      .select('id,title,code', { count: 'exact' }).setHeader('Authorization', 'Bearer ' + token)
      .eq('season_id', seasonId)
      .eq('status', 'published')
      .eq('is_required_for_ranking', true)
      .order('sort_order', { ascending: true });
    if (error) throw error;
    if (!Array.isArray(data) || count !== data.length) throw new Error('Incomplete required exams snapshot.');
    return data;
  });
}

