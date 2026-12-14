import { createClient } from '@supabase/supabase-js';
import type { Database } from '../../types/database.types';
import { fetchClassesBundle } from './classes-bundle-transport';
import { DEFAULT_READ_TIMEOUT_MS } from '../../utils/async.utils';
import { devWarn } from '../../lib/client-diagnostics';
import { createPublicSnapshotStore } from './public-announcement-store';
import { PUBLIC_CLASSES_SNAPSHOT_ID } from './public-announcement-store.types';
import { createPublicClassesRepository, type PublicClassesBundle } from './public-classes-repository.core';

async function fetchPublicClasses(): Promise<PublicClassesBundle> {
  const client = createClient<Database>(process.env.EXPO_PUBLIC_SUPABASE_URL ?? '', process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DEFAULT_READ_TIMEOUT_MS);
  try {
    return await fetchClassesBundle(client, controller.signal);
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}
const repository = createPublicClassesRepository(createPublicSnapshotStore(PUBLIC_CLASSES_SNAPSHOT_ID), fetchPublicClasses);
export async function readPublicClasses() {
  try { return await repository.read(); }
  catch (error) { devWarn('Could not read public classes repository.', error); return null; }
}
export async function refreshPublicClasses() {
  const snapshot = await repository.refresh();
  if (!snapshot) throw Error('Public classes snapshot unavailable after persistence');
  return snapshot;
}
