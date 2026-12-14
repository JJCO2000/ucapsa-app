import { supabase } from '../lib/supabase';
import { devWarn } from '../lib/client-diagnostics';
import { createKeyedInFlightCoalescer } from '../utils/keyed-async.utils';
import { withOperationTimeout } from '../utils/async.utils';
import { fetchClassesBundle } from './offline/classes-bundle-transport';
import { projectPublicClasses, validateClassesBundle, type PublicClassesBundle } from './offline/public-classes-repository.core';
import {
  assertClientCacheGeneration, clientReadKeys, getClientCacheGeneration, readClientResource,
  subscribeClientResourceSnapshot, writeClientResource, type CachedResource, type CalendarClassesOfflineSnapshot,
} from './client-read-cache.service';

type Snapshot = CachedResource<CalendarClassesOfflineSnapshot>;
export type LocalClientClasses = Snapshot & { legacy: boolean };
const coalesce = createKeyedInFlightCoalescer<Snapshot>();
function project(snapshot: CachedResource<PublicClassesBundle>): Snapshot {
  return { ...snapshot, data: projectPublicClasses(validateClassesBundle(snapshot.data, false)) };
}

// Preserve an already downloaded legacy timeline without treating it as a
// verified complete bundle. Reconstruct only the display fields and validate
// the same relation/interval rules as the new raw snapshot.
function legacyProjection(data: CalendarClassesOfflineSnapshot): CalendarClassesOfflineSnapshot {
  if (!data || !Array.isArray(data.programs) || !Array.isArray(data.schedules) || !Array.isArray(data.cancellations)) throw Error('Invalid legacy schedule snapshot');
  const bases = new Map<string, PublicClassesBundle['schedules'][number]>();
  const versions: PublicClassesBundle['versions'] = [];
  const unversioned = new Set<string>();
  for (const row of data.schedules) {
    if (!row || !row.id) throw Error('Invalid legacy schedule row');
    const previous = bases.get(row.id);
    if (previous && previous.program_id !== row.program_id) throw Error('Inconsistent legacy schedule');
    if (!previous) bases.set(row.id,row);
    if (row.version_id && row.effective_from) {
      if (unversioned.has(row.id)) throw Error('Mixed legacy schedule version');
      versions.push({ ...row, id:row.version_id, schedule_id:row.id, effective_from:row.effective_from,
        effective_to:row.effective_to ?? null, retired_at:null, change_note:null, created_by:null, retired_by:null });
    } else {
      if (previous || row.version_id || row.effective_from || row.effective_to) throw Error('Invalid legacy base');
      unversioned.add(row.id);
    }
  }
  return projectPublicClasses(validateClassesBundle({programs:data.programs, schedules:[...bases.values()], versions, cancellations:data.cancellations},false));
}

export async function readClientClassSchedules(userId: string): Promise<LocalClientClasses | null> {
  const generation = getClientCacheGeneration(userId);
  try {
    const snapshot = await readClientResource<PublicClassesBundle>(userId, clientReadKeys.calendarClassBundle);
    if (snapshot) {
      assertClientCacheGeneration(userId, generation);
      return { ...project(snapshot), legacy:false };
    }
    const old = await readClientResource<CalendarClassesOfflineSnapshot>(userId, clientReadKeys.calendarClasses);
    assertClientCacheGeneration(userId, generation);
    return old ? { ...old,data:legacyProjection(old.data),legacy:true } : null;
  } catch (error) {
    devWarn('Could not read class schedule snapshot.',error);
    return null;
  }
}
export function subscribeClientClassSchedules(userId: string, listener: (snapshot: Snapshot) => void) {
  return subscribeClientResourceSnapshot<PublicClassesBundle>(userId, clientReadKeys.calendarClassBundle, snapshot => listener(project(snapshot)));
}
async function account(userId:string,generation:number) {
  assertClientCacheGeneration(userId,generation);
  const auth=await supabase.auth.getSession();
  if (auth.error || auth.data.session?.user.id !== userId || !auth.data.session.access_token) throw Error('Class schedule account changed.');
  assertClientCacheGeneration(userId,generation);
  return auth.data.session.access_token;
}
export function syncClientClassSchedules(userId:string): Promise<Snapshot> {
  const generation=getClientCacheGeneration(userId);
  return coalesce(userId+':'+generation,async()=>{
    const token=await account(userId,generation);
    const controller=new AbortController();
    const bundle=validateClassesBundle(await withOperationTimeout(fetchClassesBundle(supabase,controller.signal,token),30_000,'client-class-schedules').finally(()=>controller.abort()),false);
    await account(userId,generation);
    return project(await writeClientResource(userId,clientReadKeys.calendarClassBundle,bundle,true,generation));
  });
}
