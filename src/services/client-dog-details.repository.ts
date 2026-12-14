import { supabase } from '../lib/supabase';
import { devWarn } from '../lib/client-diagnostics';
import { withOperationTimeout } from '../utils/async.utils';
import { createKeyedInFlightCoalescer, createKeyedMutationSerializer } from '../utils/keyed-async.utils';
import { assertClientCacheGeneration, getClientCacheGeneration, readClientResource, subscribeClientResourceSnapshot, writeClientResource, type CachedResource } from './client-read-cache.service';
import { readClientDogs, syncClientDogs } from './client-dogs.repository';
import type { BasicDog, DogProfile } from './dogs.service';

type Details = Pick<DogProfile,'id'|'breed'|'birth_date'|'sex'|'weight_kg'>;
type Snapshot=CachedResource<Details>;
const resource=(dogId:string)=>'dog-details:'+dogId;
const coalesce=createKeyedInFlightCoalescer<Snapshot>();
const serialize=createKeyedMutationSerializer();

function validate(row:Details,dogId:string):Details {
  if(!row||row.id!==dogId||!(row.breed===null||typeof row.breed==='string')||
    !(row.birth_date===null||typeof row.birth_date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(row.birth_date))||
    ![null,'female','male','unknown'].includes(row.sex)||
    !(row.weight_kg===null||Number.isFinite(row.weight_kg)&&row.weight_kg>=0))throw Error('Invalid dog details.');
  return {id:row.id,breed:row.breed,birth_date:row.birth_date,sex:row.sex,weight_kg:row.weight_kg};
}
function accept(snapshot:Snapshot|null,userId:string,dogId:string) {
  if(!snapshot||snapshot.scope!==userId||snapshot.resource!==resource(dogId)||!Number.isFinite(Date.parse(snapshot.saved_at)))return null;
  try {return {...snapshot,data:validate(snapshot.data,dogId)};}catch(error){devWarn('Invalid local dog details.',error);return null;}
}
export async function readClientDogDetails(userId:string,dogId:string) {
  return accept(await readClientResource<Details>(userId,resource(dogId)),userId,dogId);
}
export function subscribeClientDogDetails(userId:string,dogId:string,listener:(snapshot:Snapshot)=>void) {
  return subscribeClientResourceSnapshot<Details>(userId,resource(dogId),snapshot=>{const valid=accept(snapshot,userId,dogId);if(valid)listener(valid);});
}
function compose(dog:BasicDog,details:Details):DogProfile {
  return {...dog,...details,allergies:null,medications:null,feeding_notes:null,behavior_notes:null,veterinarian_name:null,veterinarian_phone:null,emergency_contact_name:null,emergency_contact_phone:null,notes:null};
}
export async function readClientDogProfile(userId:string,dogId:string) {
  const generation=getClientCacheGeneration(userId);
  const [dogs,details]=await Promise.all([readClientDogs(userId),readClientDogDetails(userId,dogId)]);
  const dog=dogs?.data.find(d=>d.id===dogId&&d.is_active);
  if(!dog||!details||getClientCacheGeneration(userId)!==generation)return null;
  return {data:compose(dog,details.data),saved_at:Date.parse(dogs!.saved_at)<Date.parse(details.saved_at)?dogs!.saved_at:details.saved_at};
}
async function account(userId:string,generation:number) {
  assertClientCacheGeneration(userId,generation);
  const auth=await supabase.auth.getSession();
  if(auth.error||auth.data.session?.user.id!==userId||!auth.data.session.access_token)throw Error('Dog details account changed.');
  assertClientCacheGeneration(userId,generation);
  return auth.data.session.access_token;
}
export function refreshClientDogDetails(userId:string,dogId:string) {
  const generation=getClientCacheGeneration(userId);
  return serialize(JSON.stringify([userId,dogId]),async()=>{
    const token=await account(userId,generation);
    if(!(await readClientDogs(userId))?.data.some(d=>d.id===dogId&&d.is_active))throw Error('Dog not in local catalog.');
    const controller=new AbortController();
    const result=await withOperationTimeout(Promise.resolve(supabase.rpc('get_my_basic_dog_profile',{p_dog_id:dogId})
      .setHeader('Authorization','Bearer '+token).abortSignal(controller.signal)),30_000,'dog-details').finally(()=>controller.abort());
    if(result.error)throw result.error;
    if(result.data?.length!==1||result.data[0].id!==dogId||result.data[0].is_active!==true)throw Error('Dog details unavailable.');
    const data=validate(result.data[0] as Details,dogId);
    await account(userId,generation);
    if(!(await readClientDogs(userId))?.data.some(d=>d.id===dogId&&d.is_active))throw Error('Dog removed from catalog.');
    return writeClientResource(userId,resource(dogId),data,true,generation);
  });
}
export function syncClientDogDetails(userId:string,dogId:string) {
  return coalesce(JSON.stringify([userId,dogId,getClientCacheGeneration(userId)]),()=>refreshClientDogDetails(userId,dogId));
}
export async function syncClientDogProfile(userId:string,dogId:string) {
  await syncClientDogs(userId);
  await syncClientDogDetails(userId,dogId);
  const snapshot=await readClientDogProfile(userId,dogId);
  if(!snapshot)throw Error('Dog profile unavailable.');
  return snapshot;
}
