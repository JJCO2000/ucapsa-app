import { supabase } from '../lib/supabase';
import { devWarn } from '../lib/client-diagnostics';
import { createKeyedInFlightCoalescer, createKeyedMutationSerializer } from '../utils/keyed-async.utils';
import { withOperationTimeout } from '../utils/async.utils';
import type { MyClassRsvp, ClassRsvpResponse } from './class-rsvp.service';
import {
  readClientResource, writeClientResource, subscribeClientResourceSnapshot,
  getClientCacheGeneration, assertClientCacheGeneration, type CachedResource,
} from './client-read-cache.service';

export type ClassRsvpSnapshot = CachedResource<MyClassRsvp | null>;
const coalesce = createKeyedInFlightCoalescer<ClassRsvpSnapshot>();
const serialize = createKeyedMutationSerializer();
const resource = (enrollmentId:string,date:string) => 'class-rsvp:'+encodeURIComponent(enrollmentId)+':'+encodeURIComponent(date);
function validDate(date:string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))
    && new Date(date).toISOString().slice(0,10)===date;
}
function validate(value:MyClassRsvp|null,enrollmentId:string,date:string):MyClassRsvp|null {
  if(!validDate(date)) throw Error('Invalid RSVP date.');
  if(value===null) return null;
  if(!value || value.enrollmentId!==enrollmentId || value.classDate!==date || !validDate(date)
    || !['yes','no'].includes(value.response) || !Number.isFinite(Date.parse(value.respondedAt))) throw Error('Invalid RSVP receipt.');
  return {enrollmentId,classDate:date,response:value.response,respondedAt:value.respondedAt};
}
function parseRpc(data:unknown,enrollmentId:string,date:string):MyClassRsvp|null {
  if(!Array.isArray(data) || data.length>1) throw Error('Invalid RSVP response.');
  if(data.length===0) return null;
  const row=data[0];
  if(!row || typeof row!=='object') throw Error('Invalid RSVP receipt.');
  return validate({enrollmentId:row.enrollment_id,classDate:row.class_date,response:row.response,respondedAt:row.responded_at},enrollmentId,date);
}
export async function readClientClassRsvp(userId:string,enrollmentId:string,date:string):Promise<ClassRsvpSnapshot|null> {
  const generation=getClientCacheGeneration(userId);
  try {
    const snapshot=await readClientResource<MyClassRsvp|null>(userId,resource(enrollmentId,date));
    assertClientCacheGeneration(userId,generation);
    return snapshot?{...snapshot,data:validate(snapshot.data,enrollmentId,date)}:null;
  } catch(error) { devWarn('Could not read local RSVP.',error);return null; }
}
export function subscribeClientClassRsvp(userId:string,enrollmentId:string,date:string,listener:(snapshot:ClassRsvpSnapshot)=>void) {
  return subscribeClientResourceSnapshot<MyClassRsvp|null>(userId,resource(enrollmentId,date),snapshot=>listener({...snapshot,data:validate(snapshot.data,enrollmentId,date)}));
}
async function account(userId:string,generation:number) {
  assertClientCacheGeneration(userId,generation);
  const auth=await supabase.auth.getSession();
  if(auth.error||auth.data.session?.user.id!==userId||!auth.data.session.access_token)throw Error('RSVP account changed.');
  assertClientCacheGeneration(userId,generation);
  return auth.data.session.access_token;
}
// No direct table access: the existing RPC verifies both RSVP and enrollment owner.
export function syncClientClassRsvp(userId:string,enrollmentId:string,date:string):Promise<ClassRsvpSnapshot> {
  const generation=getClientCacheGeneration(userId),key=resource(enrollmentId,date),scope=JSON.stringify([userId,key]);
  return coalesce(scope+':'+generation,()=>serialize(scope,async()=>{
    const token=await account(userId,generation);
    const controller=new AbortController();
    const {data,error}=await withOperationTimeout(Promise.resolve(supabase.rpc('get_my_class_rsvp',{p_enrollment_id:enrollmentId,p_class_date:date})
      .setHeader('Authorization','Bearer '+token).abortSignal(controller.signal)),10_000,'class-rsvp').finally(()=>controller.abort());
    if(error)throw error;
    const verified=parseRpc(data,enrollmentId,date);
    await account(userId,generation);
    return writeClientResource(userId,key,verified,true,generation);
  }));
}
// RPC returns the complete single-occurrence state, not a partial catalog.
// Writes stay online-only: the server checks active enrollment, class date,
// schedule, cancellation and access validity. Do not replay old intentions.
export function saveClientClassRsvp(userId:string,enrollmentId:string,date:string,response:ClassRsvpResponse):Promise<ClassRsvpSnapshot|null> {
  const generation=getClientCacheGeneration(userId),key=resource(enrollmentId,date),scope=JSON.stringify([userId,key]);
  return serialize(scope,async()=>{
    const token=await account(userId,generation);
    const {data,error}=await supabase.rpc('set_my_class_rsvp',{p_enrollment_id:enrollmentId,p_class_date:date,p_response:response})
      .setHeader('Authorization','Bearer '+token);
    if(error)throw error;
    const receipt=parseRpc(data,enrollmentId,date);
    if(!receipt || receipt.response!==response)throw Error('No pudimos confirmar tu respuesta.');
    try {
      await account(userId,generation);
      return await writeClientResource(userId,key,receipt,true,generation);
    } catch(cause) {
      devWarn('RSVP confirmed; local reconciliation pending.',cause);
      return null;
    }
  });
}
