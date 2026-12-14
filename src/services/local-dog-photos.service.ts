import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import { devWarn } from '../lib/client-diagnostics';
import { withOperationTimeout } from '../utils/async.utils';
import { createKeyedMutationSerializer } from '../utils/keyed-async.utils';
import { assertClientCacheGeneration, getClientCacheGeneration } from './client-read-cache.service';
import { readClientDogs } from './client-dogs.repository';
import { getPrivateDogPhotoUrl } from './dog-photos.service';
import type { BasicDog } from './dogs.service';

const serialize=createKeyedMutationSerializer();
const MAX_BYTES=3*1024*1024;
const safe=(value:string)=>/^[a-zA-Z0-9_-]+$/.test(value);
function directory(userId:string) {return new Directory(Paths.document,'ucapsa-private-dog-photos',userId);}
function destination(userId:string,dog:Pick<BasicDog,'id'|'photo_path'>) {
  if(Platform.OS==='web'||!safe(userId)||!safe(dog.id)||!dog.photo_path)return null;
  const parts=dog.photo_path.split('/');
  if(parts.length!==3||parts[0]!==userId||parts[1]!==dog.id||!/^\d+\.(jpg|png|webp)$/.test(parts[2]))return null;
  return new File(directory(userId),dog.id+'-'+parts[2]);
}
function valid(file:File) {return file.exists&&file.size>0&&file.size<=MAX_BYTES;}
export function readLocalDogPhoto(userId:string,dog:Pick<BasicDog,'id'|'photo_path'>):string|null {
  try {const file=destination(userId,dog);return file&&valid(file)?file.uri:null;}
  catch(error){devWarn('Local dog photo unavailable.',error);return null;}
}
async function ownsCurrent(userId:string,dog:Pick<BasicDog,'id'|'photo_path'>,generation:number) {
  assertClientCacheGeneration(userId,generation);
  const auth=await supabase.auth.getSession();
  if(auth.error||auth.data.session?.user.id!==userId)throw Error('Photo account changed.');
  const dogs=await readClientDogs(userId);
  if(!dogs?.data.some(row=>row.id===dog.id&&row.is_active&&row.photo_path===dog.photo_path))throw Error('Photo path changed.');
  assertClientCacheGeneration(userId,generation);
}
export function syncLocalDogPhoto(userId:string,dog:Pick<BasicDog,'id'|'photo_path'>) {
  const generation=getClientCacheGeneration(userId);
  return serialize(userId,async()=>{
    const file=destination(userId,dog);
    if(!file)return null;
    await ownsCurrent(userId,dog,generation);
    if(valid(file))return file.uri;
    const folder=directory(userId);
    folder.create({intermediates:true,idempotent:true});
    const temp=new File(folder,dog.id+'-download.part');
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),30_000);
    try {
      if(temp.exists)temp.delete();
      const url=await withOperationTimeout(getPrivateDogPhotoUrl(dog.photo_path),15_000,'dog-photo-url');
      if(!url)throw Error('Photo URL unavailable.');
      await ownsCurrent(userId,dog,generation);
      await File.downloadFileAsync(url,temp,{signal:controller.signal});
      if(!valid(temp))throw Error('Invalid downloaded photo size.');
      await ownsCurrent(userId,dog,generation);
      if(file.exists)file.delete();
      temp.move(file);
      for(const old of folder.list())if(old instanceof File&&old.name.startsWith(dog.id+'-')&&old.uri!==file.uri)old.delete();
      return file.uri;
    } finally {
      clearTimeout(timer);
      // On Android a failed download can leave a partial file.
      if(temp.exists&&temp.uri!==file.uri)temp.delete();
    }
  });
}
// Called after the generation is invalidated; serialized with download commit.
export function clearLocalDogPhotos(userId:string) {
  if(Platform.OS==='web'||!safe(userId))return Promise.resolve();
  return serialize(userId,async()=>{
    try {const folder=directory(userId);if(folder.exists)folder.delete();}
    catch(error){devWarn('Could not clear private local dog photos.',error);}
  });
}

// Reconcile against a successfully persisted authoritative catalog. Never prune
// from failed fetches or snapshots of a different account.
export function pruneLocalDogPhotos(userId:string) {
  const generation=getClientCacheGeneration(userId);
  if(Platform.OS==='web'||!safe(userId))return Promise.resolve();
  return serialize(userId,async()=>{
    const auth=await supabase.auth.getSession();
    if(auth.error||auth.data.session?.user.id!==userId)return;
    const dogs=await readClientDogs(userId);
    if(!dogs)return;
    assertClientCacheGeneration(userId,generation);
    const keep=new Set(dogs.data.map(dog=>destination(userId,dog)?.uri));
    const folder=directory(userId);
    if(folder.exists)for(const old of folder.list())if(old instanceof File&&!keep.has(old.uri))old.delete();
  });
}
