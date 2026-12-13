import type { EventOccurrenceCancellation, UcapsaEvent } from '../../types/app.types';
import type { PublicSnapshotStore } from './public-announcement-store.types';
import { createPublicSnapshotRepository } from './public-snapshot-repository.core';

export type PublicCalendarSnapshot = { events: UcapsaEvent[]; cancellations: EventOccurrenceCancellation[] };
function isPublicEvent(value: unknown): value is UcapsaEvent {
  if (!value || typeof value !== 'object') return false;
  const event = value as Partial<UcapsaEvent>;
  return event.audience === 'public' && event.is_published === true && event.archived_at === null
    && typeof event.id === 'string' && typeof event.title === 'string'
    && typeof event.start_date === 'string' && Number.isFinite(Date.parse(event.start_date));
}
function isActiveCancellation(value: unknown): value is EventOccurrenceCancellation {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<EventOccurrenceCancellation>;
  return row.restored_at === null && typeof row.id === 'string' && typeof row.event_id === 'string'
    && typeof row.occurrence_start === 'string' && Number.isFinite(Date.parse(row.occurrence_start));
}
export function validatePublicCalendar(value: unknown): PublicCalendarSnapshot {
  if (!value || typeof value !== 'object') throw new Error('Invalid public calendar snapshot');
  const { events, cancellations } = value as Partial<PublicCalendarSnapshot>;
  if (!Array.isArray(events) || !events.every(isPublicEvent) || !Array.isArray(cancellations) || !cancellations.every(isActiveCancellation)) {
    throw new Error('Invalid public calendar data');
  }
  const eventIds = new Set(events.map(event => event.id));
  if (eventIds.size !== events.length || new Set(cancellations.map(row => row.id)).size !== cancellations.length) throw new Error('Duplicate public calendar rows');
  // A cancellation without its public event may be evidence of a concurrent
  // publication change or a mis-scoped query; never persist a partial pair.
  if (cancellations.some(row => !eventIds.has(row.event_id))) throw new Error('Cancellation not in public event snapshot');
  return {
    events: events.map(event => ({ ...event, created_by: null })),
    cancellations: cancellations.map(row => ({ ...row, cancelled_by: null, restored_by: null })),
  };
}
export function createPublicCalendarRepository(store: PublicSnapshotStore, fetchCalendar: () => Promise<PublicCalendarSnapshot>) {
  return createPublicSnapshotRepository(store, fetchCalendar, validatePublicCalendar);
}
