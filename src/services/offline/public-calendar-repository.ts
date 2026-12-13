import { createClient } from '@supabase/supabase-js';
import type { Database } from '../../types/database.types';
import type { EventOccurrenceCancellation, UcapsaEvent } from '../../types/app.types';
import { DEFAULT_READ_TIMEOUT_MS } from '../../utils/async.utils';
import { devWarn } from '../../lib/client-diagnostics';
import { createPublicSnapshotStore } from './public-announcement-store';
import { PUBLIC_CALENDAR_SNAPSHOT_ID } from './public-announcement-store.types';
import { createPublicCalendarRepository, type PublicCalendarSnapshot } from './public-calendar-repository.core';

const PAGE_SIZE = 200;
async function readPages<T>(fetchPage: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const result = await fetchPage(offset, offset + PAGE_SIZE - 1);
    if (result.error) throw result.error;
    const page = (result.data ?? []) as T[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}
async function fetchPublicCalendar(): Promise<PublicCalendarSnapshot> {
  const client = createClient<Database>(process.env.EXPO_PUBLIC_SUPABASE_URL ?? '', process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DEFAULT_READ_TIMEOUT_MS);
  try {
    const [events, cancellations] = await Promise.all([
      readPages<UcapsaEvent>((from, to) => client.from('events').select('*').eq('audience', 'public').eq('is_published', true).is('archived_at', null).order('id').range(from, to).abortSignal(controller.signal)),
      // The anonymous RLS policy restricts cancellation rows to public events.
      // The repository independently verifies the event reference before writing.
      readPages<EventOccurrenceCancellation>((from, to) => client.from('event_occurrence_cancellations').select('*').is('restored_at', null).order('id').range(from, to).abortSignal(controller.signal)),
    ]);
    events.sort((a, b) => a.start_date.localeCompare(b.start_date));
    cancellations.sort((a, b) => a.occurrence_start.localeCompare(b.occurrence_start));
    return { events, cancellations };
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}
const repository = createPublicCalendarRepository(createPublicSnapshotStore(PUBLIC_CALENDAR_SNAPSHOT_ID), fetchPublicCalendar);
export async function readPublicCalendar() {
  try { return await repository.read(); }
  catch (error) { devWarn('Could not read public calendar repository.', error); return null; }
}
export async function refreshPublicCalendar() {
  const snapshot = await repository.refresh();
  if (!snapshot) throw new Error('Public calendar snapshot unavailable after persistence');
  return snapshot;
}
