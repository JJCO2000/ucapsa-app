import { createClient } from '@supabase/supabase-js';
import type { Database } from '../../types/database.types';
import type { Announcement } from '../../types/app.types';
import { devWarn } from '../../lib/client-diagnostics';
import { DEFAULT_READ_TIMEOUT_MS } from '../../utils/async.utils';
import { selectAnnouncementView } from '../announcements.reads';
import { publicAnnouncementStore } from './public-announcement-store';
import { fetchAnnouncementFeed } from './announcement-feed-transport';
import { createPublicAnnouncementRepository } from './public-announcement-repository.core';

// Never share the auth client or its token/storage with the public transport.
async function fetchPublished(): Promise<Announcement[]> {
  const client = createClient<Database>(process.env.EXPO_PUBLIC_SUPABASE_URL ?? '', process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DEFAULT_READ_TIMEOUT_MS);
  try {
    return await fetchAnnouncementFeed(client, controller.signal);
  } finally {
    clearTimeout(timeout);
  }
}

const repository = createPublicAnnouncementRepository(publicAnnouncementStore, fetchPublished);
export async function readPublicAnnouncements(view: 'list' | 'home' = 'list') {
  try {
    const snapshot = await repository.read();
    return snapshot ? { ...snapshot, data: selectAnnouncementView(snapshot.data, view) } : null;
  } catch (error) {
    devWarn('Could not read public announcement repository.', error);
    return null;
  }
}
export async function refreshPublicAnnouncements(view: 'list' | 'home' = 'list') {
  const snapshot = await repository.refresh();
  if (!snapshot) throw new Error('Public announcement snapshot unavailable after persistence');
  return { ...snapshot, data: selectAnnouncementView(snapshot.data, view) };
}
