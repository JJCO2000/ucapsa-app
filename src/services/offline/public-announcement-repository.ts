import { createClient } from '@supabase/supabase-js';
import type { Database } from '../../types/database.types';
import type { Announcement } from '../../types/app.types';
import { devWarn } from '../../lib/client-diagnostics';
import { DEFAULT_READ_TIMEOUT_MS } from '../../utils/async.utils';
import { rankHomeAnnouncements, selectVisibleAnnouncements } from '../announcements.reads';
import { publicAnnouncementStore } from './public-announcement-store';
import { createPublicAnnouncementRepository } from './public-announcement-repository.core';

// Never share the auth client or its token/storage with the public transport.
async function fetchPublished(): Promise<Announcement[]> {
  const client = createClient<Database>(process.env.EXPO_PUBLIC_SUPABASE_URL ?? '', process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const pageSize = 200;
  const rows: Announcement[] = [];
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DEFAULT_READ_TIMEOUT_MS);
  try {
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await client.from('announcements').select('*, event:events(*)')
        .eq('audience', 'public').eq('is_published', true).is('archived_at', null)
        .order('id').range(offset, offset + pageSize - 1).abortSignal(controller.signal);
      if (error) throw error;
      const page = (data ?? []) as Announcement[];
      rows.push(...page);
      if (page.length < pageSize) return rows;
    }
  } finally {
    clearTimeout(timeout);
  }
}

const repository = createPublicAnnouncementRepository(publicAnnouncementStore, fetchPublished);
function select(rows: Announcement[], view: 'list' | 'home') {
  return view === 'home'
    ? rankHomeAnnouncements([...rows].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 100), 1)
    : selectVisibleAnnouncements(rows);
}
export async function readPublicAnnouncements(view: 'list' | 'home' = 'list') {
  try {
    const snapshot = await repository.read();
    return snapshot ? { ...snapshot, data: select(snapshot.data, view) } : null;
  } catch (error) {
    devWarn('Could not read public announcement repository.', error);
    return null;
  }
}
export async function refreshPublicAnnouncements(view: 'list' | 'home' = 'list') {
  const snapshot = await repository.refresh();
  if (!snapshot) throw new Error('Public announcement snapshot unavailable after persistence');
  return { ...snapshot, data: select(snapshot.data, view) };
}
