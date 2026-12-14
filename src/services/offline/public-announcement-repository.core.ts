import type { Announcement } from '../../types/app.types';
import type { PublicSnapshotStore } from './public-announcement-store.types';
import { createPublicSnapshotRepository } from './public-snapshot-repository.core';

const clientAudiences = ['public', 'clients', 'members'];
function allowedAudience(value: unknown, publicOnly: boolean) {
  return publicOnly ? value === 'public' : typeof value === 'string' && clientAudiences.includes(value);
}
function validRow(value: unknown, publicOnly: boolean): value is Announcement {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<Announcement>;
  return allowedAudience(row.audience, publicOnly) && row.is_published === true && row.archived_at === null
    && typeof row.id === 'string' && row.id.length > 0 && typeof row.title === 'string' && typeof row.content === 'string'
    && typeof row.created_at === 'string' && Number.isFinite(Date.parse(row.created_at))
    && typeof row.updated_at === 'string' && Number.isFinite(Date.parse(row.updated_at));
}

// Keep the public/private projections separate, and omit actor identifiers,
// hidden linked events and server-only fields from persisted rows.
export function validateAnnouncementRows(rows: unknown, publicOnly: boolean): Announcement[] {
  if (!Array.isArray(rows) || !rows.every(row => validRow(row, publicOnly))
    || new Set(rows.map(row => row.id)).size !== rows.length) {
    throw new Error(publicOnly ? 'Invalid public announcement snapshot' : 'Invalid client announcement snapshot');
  }
  return rows.map(row => {
    const e = row.event;
    const event = e && e.id === row.event_id && allowedAudience(e.audience, publicOnly) && e.is_published === true
      && e.archived_at === null && typeof e.start_date === 'string' && Number.isFinite(Date.parse(e.start_date))
      ? { id:e.id,title:e.title,description:e.description,location:e.location,start_date:e.start_date,end_date:e.end_date,
        audience:e.audience,is_published:e.is_published,archived_at:e.archived_at,repeat_type:e.repeat_type,
        repeat_interval_days:e.repeat_interval_days,repeat_limit:e.repeat_limit,has_time:e.has_time,recurrence_key:e.recurrence_key,
        recurrence_label:e.recurrence_label,color_key:e.color_key,priority:e.priority,created_by:null,created_at:e.created_at,updated_at:e.updated_at } : null;
    return { id:row.id,title:row.title,content:row.content,audience:row.audience,is_pinned:row.is_pinned,
      is_published:row.is_published,archived_at:row.archived_at,event_id:row.event_id,announcement_date:row.announcement_date,
      color_key:row.color_key,priority:row.priority,created_by:null,created_at:row.created_at,updated_at:row.updated_at,event };
  });
}

export function createPublicAnnouncementRepository(store: PublicSnapshotStore, fetchPublished: () => Promise<Announcement[]>) {
  return createPublicSnapshotRepository(store, fetchPublished, rows => validateAnnouncementRows(rows, true));
}
