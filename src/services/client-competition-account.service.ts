import { refreshCompetitionResource } from './client-competition-refresh.internal';
import { syncClientDogRows } from './client-dogs.repository';
import { supabase } from '../lib/supabase';
import {
  getPublishedCompetitionSeasons,
  type ClientAccountCompetitionSeason,
} from './client-competition-season.service';
import {
  readClientResource,
  type CachedResource,
} from './client-read-cache.service';
import type {
  ClientCompetitionInput,
  ClientOfficialExamResult,
} from './client-competition.types';

export type ClientAccountCompetitionDog = {
  dog_id: string;
  dog_name: string;
  seasons: ClientCompetitionInput[];
  official_exams: ClientOfficialExamResult[];
};

export type ClientAccountCompetitionSnapshot = {
  dogs: ClientAccountCompetitionDog[];
  // Consulta independiente del perro: la temporada puede existir sin registros competitivos.
  seasons?: ClientAccountCompetitionSeason[];
};

const RESOURCE_KEY = 'competition-account';

function isSnapshot(value: unknown): value is ClientAccountCompetitionSnapshot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Partial<ClientAccountCompetitionSnapshot>;
  return Array.isArray(candidate.dogs)
    && candidate.dogs.every((dog) => (
      dog
      && typeof dog === 'object'
      && typeof dog.dog_id === 'string'
      && typeof dog.dog_name === 'string'
      && Array.isArray(dog.seasons)
      && Array.isArray(dog.official_exams)
    ));
}

export async function getCachedMyCompetitionAccount(
  userId: string,
): Promise<CachedResource<ClientAccountCompetitionSnapshot> | null> {
  if (!userId.trim()) return null;
  const cached = await readClientResource<ClientAccountCompetitionSnapshot>(userId, RESOURCE_KEY);
  return cached && isSnapshot(cached.data) ? cached : null;
}

async function fetchMyCompetitionAccount(
  userId: string,
  token: string,
): Promise<ClientAccountCompetitionSnapshot> {
  const cleanUserId = userId.trim();
  if (!cleanUserId) throw new Error('Falta el usuario.');

  const [dogs, seasons] = await Promise.all([syncClientDogRows(cleanUserId), getPublishedCompetitionSeasons(token)]);
  if (dogs.length === 0) return { dogs: [], seasons };

  const dogIds = dogs.map((dog) => dog.id);
  const [rangesResult, examsResult] = await Promise.all([
    supabase
      .from('ucapsa_competition_ranges')
      .select('*').setHeader('Authorization', 'Bearer ' + token)
      .eq('owner_user_id', cleanUserId)
      .in('dog_id', dogIds)
      .order('season_starts_at', { ascending: false }),
    supabase
      .from('ucapsa_exam_official_results')
      .select('*').setHeader('Authorization', 'Bearer ' + token)
      .in('dog_id', dogIds)
      .order('published_at', { ascending: false }),
  ]);

  if (rangesResult.error) throw rangesResult.error;
  if (examsResult.error) throw examsResult.error;

  const ranges = (rangesResult.data ?? []) as ClientCompetitionInput[];
  const exams = (examsResult.data ?? []) as ClientOfficialExamResult[];

  return {
    seasons,
    dogs: dogs.map((dog) => ({
      dog_id: dog.id,
      dog_name: dog.name,
      seasons: ranges.filter((row) => row.dog_id === dog.id),
      official_exams: exams.filter((row) => row.dog_id === dog.id),
    })),
  };
}

export async function refreshMyCompetitionAccount(
  userId: string,
): Promise<CachedResource<ClientAccountCompetitionSnapshot>> {
  return refreshCompetitionResource(userId, RESOURCE_KEY, token => fetchMyCompetitionAccount(userId, token));
}

export async function getMyCompetitionAccount(
  options: {
    userId: string;
    forceRefresh?: boolean;
    allowCachedOnError?: boolean;
  },
): Promise<ClientAccountCompetitionSnapshot> {
  const userId = options.userId;
  const forceRefresh = options.forceRefresh ?? false;
  const allowCachedOnError = options.allowCachedOnError ?? true;

  if (!forceRefresh) {
    const cached = await getCachedMyCompetitionAccount(userId);
    if (cached) return cached.data;
  }

  try {
    const refreshed = await refreshMyCompetitionAccount(userId);
    return refreshed.data;
  } catch (error) {
    if (allowCachedOnError) {
      const cached = await getCachedMyCompetitionAccount(userId);
      if (cached) return cached.data;
    }
    throw error;
  }
}

export function getAccountCompetitionSeasons(
  snapshot: ClientAccountCompetitionSnapshot,
): ClientCompetitionInput[] {
  const bySeason = new Map<string, ClientCompetitionInput>();
  for (const dog of snapshot.dogs) {
    for (const season of dog.seasons) {
      if (!season.season_id || bySeason.has(season.season_id)) continue;
      bySeason.set(season.season_id, season);
    }
  }

  return [...bySeason.values()].sort((left, right) =>
    String(right.season_starts_at ?? '').localeCompare(String(left.season_starts_at ?? '')),
  );
}

