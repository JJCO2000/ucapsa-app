import { supabase } from '../lib/supabase';
import { devWarn } from '../lib/client-diagnostics';
import type { EventOccurrenceCancellation, UcapsaEvent } from '../types/app.types';
import { readCompleteSnapshot } from '../utils/complete-snapshot.utils';
import { withOperationTimeout } from '../utils/async.utils';
import { createKeyedInFlightCoalescer } from '../utils/keyed-async.utils';
import {
  assertClientCacheGeneration, clientReadKeys, getClientCacheGeneration, readClientResource,
  subscribeClientResourceSnapshot, writeClientResource, type CachedResource,
} from './client-read-cache.service';

export type ClientCalendarAgenda = { events: UcapsaEvent[]; cancellations: EventOccurrenceCancellation[] };
type AgendaSnapshot = CachedResource<ClientCalendarAgenda>;
export type LocalClientAgenda = AgendaSnapshot & { legacy: boolean };
const coalesce = createKeyedInFlightCoalescer<AgendaSnapshot>();

const isDate = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const audiences = ['public', 'clients', 'members'];

// Never publish a cancellation without its event, a privileged or unpublished
// event, or multiple records for the same occurrence. Strip actor identifiers.
export function validateClientAgenda(value: ClientCalendarAgenda): ClientCalendarAgenda {
  if (!value || !Array.isArray(value.events) || !Array.isArray(value.cancellations)
    || !value.events.every(row => row && typeof row.id === 'string' && row.id && typeof row.title === 'string'
      && isDate(row.start_date) && (row.end_date === null || isDate(row.end_date))
      && row.is_published === true && row.archived_at === null && audiences.includes(row.audience))
    || !value.cancellations.every(row => row && typeof row.id === 'string' && row.id && typeof row.event_id === 'string'
      && isDate(row.occurrence_start) && row.restored_at === null)) throw new Error('Invalid client calendar snapshot.');
  const ids = new Set(value.events.map(row => row.id));
  const cancellationIds = new Set(value.cancellations.map(row => row.id));
  const occurrenceKeys = new Set(value.cancellations.map(row => row.event_id + ':' + new Date(row.occurrence_start).toISOString()));
  if (ids.size !== value.events.length || cancellationIds.size !== value.cancellations.length
    || occurrenceKeys.size !== value.cancellations.length || value.cancellations.some(row => !ids.has(row.event_id))) {
    throw new Error('Inconsistent client calendar snapshot.');
  }
  return {
    events: value.events.map(row => ({ ...row, created_by: null })).sort((a, b) => a.start_date.localeCompare(b.start_date)),
    cancellations: value.cancellations.map(row => ({ ...row, cancelled_by: null, restored_by: null }))
      .sort((a, b) => a.occurrence_start.localeCompare(b.occurrence_start)),
  };
}

export async function readClientCalendar(userId: string): Promise<LocalClientAgenda | null> {
  const generation = getClientCacheGeneration(userId);
  try {
    const stored = await readClientResource<ClientCalendarAgenda>(userId, clientReadKeys.calendarAgenda);
    if (stored) {
      assertClientCacheGeneration(userId, generation);
      return { ...stored, data: validateClientAgenda(stored.data), legacy: false };
    }
    // Keep the old keys untouched for rollback. A structurally valid old pair
    // remains readable, but has never been committed as one snapshot.
    const [events, cancellations] = await Promise.all([
      readClientResource<UcapsaEvent[]>(userId, clientReadKeys.calendarEvents),
      readClientResource<EventOccurrenceCancellation[]>(userId, clientReadKeys.calendarEventCancellations),
    ]);
    assertClientCacheGeneration(userId, generation);
    if (!events || !cancellations) return null;
    return { ...events, resource: clientReadKeys.calendarAgenda,
      saved_at: [events.saved_at, cancellations.saved_at].sort()[0],
      data: validateClientAgenda({ events: events.data, cancellations: cancellations.data }), legacy: true };
  } catch (error) {
    devWarn('Could not read scoped calendar agenda.', error);
    return null;
  }
}

export function subscribeClientCalendar(userId: string, listener: (snapshot: AgendaSnapshot) => void) {
  return subscribeClientResourceSnapshot<ClientCalendarAgenda>(userId, clientReadKeys.calendarAgenda, snapshot => {
    listener({ ...snapshot, data: validateClientAgenda(snapshot.data) });
  });
}

async function account(userId: string, generation: number) {
  assertClientCacheGeneration(userId, generation);
  const auth = await supabase.auth.getSession();
  if (auth.error || auth.data.session?.user.id !== userId) throw new Error('Calendar account changed.');
  assertClientCacheGeneration(userId, generation);
  return auth.data.session.access_token;
}

async function fetchAgenda(token: string, signal: AbortSignal): Promise<ClientCalendarAgenda> {
  const auth = 'Bearer ' + token;
  // Explicitly restrict the events beyond RLS: even if staff rights change
  // during the request, no administrative/draft event enters this cache.
  const [events, cancellations] = await Promise.all([
    readCompleteSnapshot((from, to) => supabase.from('events').select('*', { count: 'exact' })
      .eq('is_published', true).is('archived_at', null).in('audience', ['public', 'clients', 'members'])
      .order('id').range(from, to).setHeader('Authorization', auth).abortSignal(signal), signal),
    readCompleteSnapshot((from, to) => supabase.from('event_occurrence_cancellations').select('*', { count: 'exact' })
      .is('restored_at', null).order('id').range(from, to).setHeader('Authorization', auth).abortSignal(signal), signal),
  ]);
  return validateClientAgenda({ events: events as UcapsaEvent[], cancellations });
}

export function syncClientCalendar(userId: string): Promise<AgendaSnapshot> {
  const generation = getClientCacheGeneration(userId);
  return coalesce(userId + ':' + generation, async () => {
    const token = await account(userId, generation);
    const controller = new AbortController();
    const agenda = await withOperationTimeout(fetchAgenda(token, controller.signal), 30_000, 'client-calendar')
      .finally(() => controller.abort());
    await account(userId, generation);
    return writeClientResource(userId, clientReadKeys.calendarAgenda, agenda, true, generation);
  });
}
