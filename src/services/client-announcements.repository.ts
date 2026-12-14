import { supabase } from '../lib/supabase';
import { devWarn } from '../lib/client-diagnostics';
import type { Announcement } from '../types/app.types';
import { withOperationTimeout } from '../utils/async.utils';
import { createKeyedInFlightCoalescer } from '../utils/keyed-async.utils';
import { selectAnnouncementView } from './announcements.reads';
import { fetchAnnouncementFeed } from './offline/announcement-feed-transport';
import { validateAnnouncementRows } from './offline/public-announcement-repository.core';
import { readHomeCache } from './home-cache.service';
import {
  assertClientCacheGeneration, clientReadKeys, getClientCacheGeneration, readClientResource,
  subscribeClientResourceSnapshot, writeClientResource, type CachedResource,
} from './client-read-cache.service';

type Snapshot = CachedResource<Announcement[]>;
export type LocalClientAnnouncements = Snapshot & { legacy:boolean };
type View = 'home' | 'list';
const coalesce = createKeyedInFlightCoalescer<Snapshot>();
function project(snapshot: Snapshot, view: View): Snapshot {
  return { ...snapshot,data:selectAnnouncementView(validateAnnouncementRows(snapshot.data,false),view) };
}
export async function readClientAnnouncements(userId:string,view:View='list'): Promise<LocalClientAnnouncements|null> {
  const generation=getClientCacheGeneration(userId);
  try {
    const current=await readClientResource<Announcement[]>(userId,clientReadKeys.announcementFeed);
    if(current) {
      assertClientCacheGeneration(userId,generation);
      return {...project(current,view),legacy:false};
    }
    // Previous full-list cache was date-filtered and Home could contain one
    // ranked item only. Preserve the compatible data, never certify completeness.
    const old=await readClientResource<Announcement[]>(userId,clientReadKeys.announcements);
    const home=old?null:(await readHomeCache(userId))?.announcements;
    assertClientCacheGeneration(userId,generation);
    const legacy=old ?? (home?{...home,version:1 as const,scope:userId,resource:clientReadKeys.announcementFeed}:null);
    return legacy?{...project(legacy,view),legacy:true}:null;
  } catch(error) {
    devWarn('Could not read client announcements.',error);
    return null;
  }
}
export function subscribeClientAnnouncements(userId:string, listener:(snapshot:Snapshot)=>void,view:View='list') {
  return subscribeClientResourceSnapshot<Announcement[]>(userId,clientReadKeys.announcementFeed,snapshot=>listener(project(snapshot,view)));
}
async function account(userId:string,generation:number) {
  assertClientCacheGeneration(userId,generation);
  const auth=await supabase.auth.getSession();
  if(auth.error||auth.data.session?.user.id!==userId||!auth.data.session.access_token)throw Error('Announcement account changed.');
  assertClientCacheGeneration(userId,generation);
  return auth.data.session.access_token;
}
function syncFeed(userId:string):Promise<Snapshot> {
  const generation=getClientCacheGeneration(userId);
  return coalesce(userId+':'+generation,async()=>{
    const token=await account(userId,generation);
    const controller=new AbortController();
    const rows=validateAnnouncementRows(await withOperationTimeout(fetchAnnouncementFeed(supabase,controller.signal,token),30_000,'client-announcement-feed').finally(()=>controller.abort()),false);
    await account(userId,generation);
    return writeClientResource(userId,clientReadKeys.announcementFeed,rows,true,generation);
  });
}
export async function syncClientAnnouncements(userId:string,view:View='list'):Promise<Snapshot> {
  return project(await syncFeed(userId),view);
}
