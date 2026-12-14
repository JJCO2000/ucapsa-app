import { supabase } from '../lib/supabase';
import { devWarn } from '../lib/client-diagnostics';
import { withOperationTimeout } from '../utils/async.utils';
import { readCompleteSnapshot } from '../utils/complete-snapshot.utils';
import { createKeyedInFlightCoalescer, createKeyedMutationSerializer } from '../utils/keyed-async.utils';
import type { IntroAgendaPlan, IntroAgendaStatus } from './intro-class-agenda.service';
import {
  assertClientCacheGeneration, clientReadKeys, getClientCacheGeneration, readClientResource,
  subscribeClientResourceSnapshot, writeClientResource, type CachedResource,
} from './client-read-cache.service';

type Snapshot = CachedResource<IntroAgendaPlan[]>;
const coalesce = createKeyedInFlightCoalescer<Snapshot>();
const serialize = createKeyedMutationSerializer();
const statuses = ['planned', 'yes', 'no', 'cancelled'];
function validDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
}
function validate(rows: unknown, userId: string): IntroAgendaPlan[] {
  if (!Array.isArray(rows)) throw Error('Invalid personal agenda');
  const ids = new Set<string>(), keys = new Set<string>();
  return rows.map(row => {
    if (!row || row.user_id !== userId || ![row.id,row.dog_id,row.schedule_id].every(id => typeof id === 'string' && id.length)
      || !validDate(row.class_date) || !statuses.includes(row.status)
      || !Number.isFinite(Date.parse(row.created_at)) || !Number.isFinite(Date.parse(row.updated_at))
      || ids.has(row.id)) throw Error('Invalid personal agenda row');
    const key = JSON.stringify([row.dog_id,row.schedule_id,row.class_date]);
    if(keys.has(key)) throw Error('Duplicate personal agenda plan');
    ids.add(row.id); keys.add(key);
    return {id:row.id,user_id:userId,dog_id:row.dog_id,schedule_id:row.schedule_id,class_date:row.class_date,
      status:row.status,created_at:row.created_at,updated_at:row.updated_at};
  });
}
export async function readClientIntroAgenda(userId:string): Promise<Snapshot|null> {
  const generation = getClientCacheGeneration(userId);
  try {
    const snapshot = await readClientResource<IntroAgendaPlan[]>(userId,clientReadKeys.introAgenda);
    assertClientCacheGeneration(userId,generation);
    return snapshot ? {...snapshot,data:validate(snapshot.data,userId)} : null;
  } catch(error) {
    devWarn('Could not read personal agenda.',error); return null;
  }
}
export function subscribeClientIntroAgenda(userId:string,listener:(value:Snapshot)=>void) {
  return subscribeClientResourceSnapshot<IntroAgendaPlan[]>(userId,clientReadKeys.introAgenda,snapshot=>listener({...snapshot,data:validate(snapshot.data,userId)}));
}
async function account(userId:string,generation:number) {
  assertClientCacheGeneration(userId,generation);
  const auth=await supabase.auth.getSession();
  if(auth.error || auth.data.session?.user.id!==userId || !auth.data.session.access_token) throw Error('Personal agenda account changed.');
  assertClientCacheGeneration(userId,generation);
  return auth.data.session.access_token;
}
async function fetchAndPersist(userId:string,generation:number):Promise<Snapshot> {
  const token=await account(userId,generation);
  const controller=new AbortController();
  const rows=await withOperationTimeout(readCompleteSnapshot((from,to)=>supabase.from('intro_class_agenda_plans')
    .select('id,user_id,dog_id,schedule_id,class_date,status,created_at,updated_at',{count:'exact'})
    .eq('user_id',userId).setHeader('Authorization','Bearer '+token).order('id').range(from,to).abortSignal(controller.signal),
    controller.signal),30_000,'personal-agenda').finally(()=>controller.abort());
  const verified=validate(rows,userId);
  await account(userId,generation);
  return writeClientResource(userId,clientReadKeys.introAgenda,verified,true,generation);
}
export function syncClientIntroAgenda(userId:string):Promise<Snapshot> {
  const generation=getClientCacheGeneration(userId);
  return coalesce(userId+':'+generation,()=>serialize(userId,()=>fetchAndPersist(userId,generation)));
}
// Mutation stays online-authorized. The RPC returns a receipt, not a complete
// row; only a separate complete persisted read may update local projections.
export async function saveClientIntroAgenda(userId:string,dogId:string,classDate:string,status:IntroAgendaStatus):Promise<Snapshot|null> {
  const generation=getClientCacheGeneration(userId);
  return serialize(userId,async()=>{
    const token=await account(userId,generation);
    const {data,error}=await supabase.rpc('save_intro_class_agenda_plan',{p_dog_id:dogId,p_class_date:classDate,p_status:status})
      .setHeader('Authorization','Bearer '+token);
    if(error) throw error;
    const row=data?.[0];
    if(!row || row.dog_id!==dogId || row.class_date!==classDate || row.status!==status) throw Error('No pudimos confirmar que la visita se guardó.');
    try {
      return await fetchAndPersist(userId,generation);
    } catch(cause) {
      // The server already confirmed the operation. Never ask to repeat it
      // merely because persistence/refresh failed.
      devWarn('Personal agenda confirmed; local reconciliation pending.',cause);
      return null;
    }
  });
}
