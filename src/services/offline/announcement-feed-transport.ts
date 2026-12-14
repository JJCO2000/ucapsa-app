import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../types/database.types';
import type { Announcement } from '../../types/app.types';
import { readCompleteSnapshot } from '../../utils/complete-snapshot.utils';

export async function fetchAnnouncementFeed(client: SupabaseClient<Database>, signal: AbortSignal, accessToken?: string): Promise<Announcement[]> {
  const rows = await readCompleteSnapshot((from,to) => {
    let query = client.from('announcements')
      .select('id,title,content,audience,is_pinned,is_published,archived_at,event_id,announcement_date,color_key,priority,created_at,updated_at,event:events(id,title,description,location,start_date,end_date,audience,is_published,archived_at,repeat_type,repeat_interval_days,repeat_limit,has_time,recurrence_key,recurrence_label,color_key,priority,created_at,updated_at)', { count:'exact' })
      .eq('is_published',true).is('archived_at',null);
    query = accessToken ? query.in('audience',['public','clients','members']).setHeader('Authorization','Bearer '+accessToken) : query.eq('audience','public');
    return query.order('id').range(from,to).abortSignal(signal);
  },signal);
  return rows.map(row => ({ ...row, created_by:null, event:row.event ? { ...row.event, created_by:null } : null })) as Announcement[];
}
