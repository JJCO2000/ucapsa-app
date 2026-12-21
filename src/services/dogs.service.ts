import {
  DEFAULT_DOG_AVATAR_COLOR,
  DEFAULT_DOG_AVATAR_KEY,
  normalizeDogAvatarColor,
  normalizeDogAvatarKey,
  type DogAvatarColor,
  type DogAvatarKey,
} from '../constants/dogAvatar';
import { supabase } from '../lib/supabase';
import { readCompleteSnapshot, incompleteSnapshotError } from '../utils/complete-snapshot.utils';
import { getMyDogPhotoPaths } from './dog-photos.service';

export type BasicDog = {
  id: string;
  name: string;
  avatar_key: DogAvatarKey;
  avatar_color: DogAvatarColor;
  photo_path: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type DogProfile = BasicDog & {
  breed: string | null;
  birth_date: string | null;
  sex: 'female' | 'male' | 'unknown' | null;
  weight_kg: number | null;
  allergies: string | null;
  medications: string | null;
  feeding_notes: string | null;
  behavior_notes: string | null;
  veterinarian_name: string | null;
  veterinarian_phone: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  notes: string | null;
};

export type DogProfileInput = {
  name: string;
  breed?: string | null;
  birth_date?: string | null;
  sex?: DogProfile['sex'];
  weight_kg?: number | null;
  avatar_key?: DogAvatarKey | null;
  avatar_color?: DogAvatarColor | null;
};

function normalizeRows(data: unknown): BasicDog[] {
  if (!Array.isArray(data)) return [];
  return data
    .map((item) => item as Partial<BasicDog>)
    .filter((item): item is BasicDog => Boolean(item.id && item.name))
    .map((item) => ({
      id: String(item.id),
      name: String(item.name),
      avatar_key: normalizeDogAvatarKey(item.avatar_key ?? DEFAULT_DOG_AVATAR_KEY),
      avatar_color: normalizeDogAvatarColor(item.avatar_color ?? DEFAULT_DOG_AVATAR_COLOR),
      photo_path: item.photo_path ? String(item.photo_path) : null,
      is_active: item.is_active !== false,
      created_at: String(item.created_at ?? ''),
      updated_at: String(item.updated_at ?? ''),
    }));
}

function normalizeNullableText(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text || null;
}

function normalizeDogProfile(data: unknown): DogProfile {
  const item = data as Partial<DogProfile> | null;
  if (!item?.id || !item.name) throw new Error('No se encontro el perro.');

  const sex = item.sex === 'female' || item.sex === 'male' || item.sex === 'unknown' ? item.sex : null;
  const numericWeight = item.weight_kg == null ? null : Number(item.weight_kg);

  return {
    id: String(item.id),
    name: String(item.name),
    avatar_key: normalizeDogAvatarKey(item.avatar_key ?? DEFAULT_DOG_AVATAR_KEY),
    avatar_color: normalizeDogAvatarColor(item.avatar_color ?? DEFAULT_DOG_AVATAR_COLOR),
    photo_path: item.photo_path ? String(item.photo_path) : null,
    breed: normalizeNullableText(item.breed),
    birth_date: normalizeNullableText(item.birth_date),
    sex,
    weight_kg: numericWeight != null && Number.isFinite(numericWeight) ? numericWeight : null,
    allergies: normalizeNullableText(item.allergies),
    medications: normalizeNullableText(item.medications),
    feeding_notes: normalizeNullableText(item.feeding_notes),
    behavior_notes: normalizeNullableText(item.behavior_notes),
    veterinarian_name: normalizeNullableText(item.veterinarian_name),
    veterinarian_phone: normalizeNullableText(item.veterinarian_phone),
    emergency_contact_name: normalizeNullableText(item.emergency_contact_name),
    emergency_contact_phone: normalizeNullableText(item.emergency_contact_phone),
    notes: normalizeNullableText(item.notes),
    is_active: item.is_active !== false,
    created_at: String(item.created_at ?? ''),
    updated_at: String(item.updated_at ?? ''),
  };
}

// Both RPCs are scoped by auth.uid(). Pin the same credential for both
// requests and require complete matching results before replacing local data.
export async function fetchMyDogsSnapshot(accessToken: string, signal: AbortSignal): Promise<BasicDog[]> {
  const [dogs, photos] = await Promise.all([
    supabase.rpc('get_my_basic_dogs', undefined, { count: 'exact' })
      .setHeader('Authorization', 'Bearer ' + accessToken).abortSignal(signal),
    supabase.rpc('get_my_dog_photo_paths', undefined, { count: 'exact' })
      .setHeader('Authorization', 'Bearer ' + accessToken).abortSignal(signal),
  ]);
  if (dogs.error) throw dogs.error;
  if (photos.error) throw photos.error;
  if (!Array.isArray(dogs.data) || !Array.isArray(photos.data)
    || dogs.count !== dogs.data.length || photos.count !== photos.data.length
    || !dogs.data.every(row => row && typeof row.id === 'string' && typeof row.name === 'string' && row.name.trim() && row.is_active === true)
    || !photos.data.every(row => row && typeof row.dog_id === 'string' && (row.photo_path === null || typeof row.photo_path === 'string'))) {
    throw new Error('Incomplete dog snapshot.');
  }
  const paths = new Map(photos.data.map(row => [row.dog_id, row.photo_path]));
  const rows = normalizeRows(dogs.data);
  if (paths.size !== photos.data.length || paths.size !== rows.length
    || new Set(rows.map(row => row.id)).size !== rows.length || rows.some(row => !paths.has(row.id))) {
    throw new Error('Inconsistent dog snapshot.');
  }
  return rows.map(row => ({ ...row, photo_path: paths.get(row.id) ?? null }));
}

export async function getMyDogProfile(dogId: string): Promise<DogProfile> {
  const cleanDogId = dogId.trim();
  if (!cleanDogId) throw new Error('No se encontro el perro.');

  const { data, error } = await supabase.rpc('get_my_basic_dog_profile', {
    p_dog_id: cleanDogId,
  });
  if (error) throw error;
  if (!data?.[0]) throw new Error('No se encontro el perro.');
  const profile = normalizeDogProfile(data[0]);
  const photoPaths = await getMyDogPhotoPaths();
  return { ...profile, photo_path: photoPaths[profile.id] ?? null };
}

export async function createMyDog(name: string, accessToken?: string): Promise<BasicDog> {
  const cleanName = name.trim();
  if (!cleanName) throw new Error('Escribe el nombre de tu perro.');

  const request = supabase.rpc('create_my_basic_dog', { p_name: cleanName });
  const { data, error } = await (accessToken ? request.setHeader('Authorization', 'Bearer ' + accessToken) : request);
  if (error) throw error;

  const rows = normalizeRows(data);
  if (!rows[0]) throw new Error('No se pudo crear el perro.');
  return rows[0];
}

export async function renameMyDog(dogId: string, name: string): Promise<BasicDog> {
  const cleanName = name.trim();
  if (!dogId) throw new Error('No se encontro el perro.');
  if (!cleanName) throw new Error('Escribe el nombre de tu perro.');

  const { data, error } = await supabase.rpc('rename_my_basic_dog', { p_dog_id: dogId, p_name: cleanName });
  if (error) throw error;

  const rows = normalizeRows(data);
  if (!rows[0]) throw new Error('No se pudo actualizar el perro.');
  return rows[0];
}

export async function updateMyDogProfile(dogId: string, input: DogProfileInput): Promise<DogProfile> {
  const cleanDogId = dogId.trim();
  const cleanName = input.name.trim();
  if (!cleanDogId) throw new Error('No se encontro el perro.');
  if (!cleanName) throw new Error('Escribe el nombre de tu perro.');

  const weight = input.weight_kg == null ? null : Number(input.weight_kg);
  if (weight != null && (!Number.isFinite(weight) || weight < 0)) {
    throw new Error('El peso debe ser un numero igual o mayor a cero.');
  }

  const { data, error } = await supabase.rpc('update_my_basic_dog_profile', {
    p_dog_id: cleanDogId,
    p_name: cleanName,
    p_breed: normalizeNullableText(input.breed) ?? undefined,
    p_birth_date: normalizeNullableText(input.birth_date) ?? undefined,
    p_sex: input.sex ?? undefined,
    p_weight_kg: weight ?? undefined,
    p_avatar_key: input.avatar_key ?? undefined,
    p_avatar_color: input.avatar_color ?? undefined,
  });

  if (error) throw error;
  if (!data?.[0]) throw new Error('No se pudo actualizar el perro.');
  const profile = normalizeDogProfile(data[0]);
  const photoPaths = await getMyDogPhotoPaths();
  return { ...profile, photo_path: photoPaths[profile.id] ?? null };
}

/**
 * Guarda únicamente el avatar seleccionado y su color de fondo.
 * La operación en Supabase valida auth.uid() y que el perro pertenezca
 * a esa cuenta; no habilita la edición general de dogs ni necesita
 * activar la función avanzada dog_profiles.
 */
export async function updateMyDogAvatar(dogId: string, avatarKey: DogAvatarKey, avatarColor: DogAvatarColor):
  Promise<Pick<BasicDog, 'avatar_key' | 'avatar_color'>> {
  const id = dogId.trim();
  if (!id) throw new Error('No se encontró el perro.');
  const { data, error } = await supabase.rpc('set_my_dog_avatar_basic', {
    p_dog_id: id,
    p_avatar_key: avatarKey,
    p_avatar_color: avatarColor,
  });
  if (error) throw error;
  const saved = data?.[0];
  if (!saved) throw new Error('No se pudo guardar el avatar.');
  return {
    avatar_key: normalizeDogAvatarKey(saved.avatar_key),
    avatar_color: normalizeDogAvatarColor(saved.avatar_color),
  };
}

export async function createDogForUserAdmin(userId: string, name: string): Promise<BasicDog> {
  const cleanUserId = userId.trim();
  const cleanName = name.trim();
  if (!cleanUserId) throw new Error('No se encontro el cliente.');
  if (!cleanName) throw new Error('Escribe el nombre del perro.');

  const { data, error } = await supabase.rpc('admin_create_basic_dog', {
    p_user_id: cleanUserId,
    p_name: cleanName,
  });
  if (error) throw error;

  const rows = normalizeRows(data);
  if (!rows[0]) throw new Error('No se pudo registrar el perro en la cuenta del cliente.');
  return rows[0];
}

export async function getActiveDogNamesByUserIds(userIds: string[]): Promise<Record<string, string[]>> {
  const ids = [...new Set(userIds.map((value) => value.trim()).filter(Boolean))];
  if (ids.length === 0) return {};

  const { data, error } = await supabase
    .from('dogs')
    .select('user_id,name')
    .in('user_id', ids)
    .eq('is_active', true)
    .order('created_at', { ascending: true });

  if (error) throw error;

  const namesByUser: Record<string, string[]> = {};
  for (const row of (data ?? []) as Array<{ user_id: string; name: string }>) {
    namesByUser[row.user_id] = namesByUser[row.user_id] ?? [];
    if (!namesByUser[row.user_id].includes(row.name)) namesByUser[row.user_id].push(row.name);
  }
  return namesByUser;
}

export async function getDogsForUser(userId: string, accessToken?: string): Promise<BasicDog[]> {
  const cleanUserId = userId.trim();
  if (!cleanUserId) return [];

  if (accessToken) {
    const rows = await readCompleteSnapshot((from, to) => supabase.from('dogs')
      .select('id,user_id,name,avatar_key,avatar_color,photo_path,is_active,created_at,updated_at', { count: 'exact' })
      .eq('user_id', cleanUserId).eq('is_active', true)
      .order('created_at', { ascending: true }).order('id', { ascending: true })
      .range(from, to).setHeader('Authorization', `Bearer ${accessToken}`));
    if (rows.some(row => row.user_id !== cleanUserId || !row.is_active || !row.name))
      throw incompleteSnapshotError('Invalid dog snapshot.');
    return normalizeRows(rows);
  }
  const { data, error } = await supabase
    .from('dogs')
    .select('id,name,avatar_key,avatar_color,photo_path,is_active,created_at,updated_at')
    .eq('user_id', cleanUserId)
    .eq('is_active', true)
    .order('created_at', { ascending: true });

  if (error) throw error;
  return normalizeRows(data);
}

