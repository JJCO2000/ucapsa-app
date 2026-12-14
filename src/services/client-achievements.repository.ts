import { supabase } from '../lib/supabase';
import { withOperationTimeout } from '../utils/async.utils';
import { createKeyedInFlightCoalescer } from '../utils/keyed-async.utils';
import { readCompleteSnapshot } from '../utils/complete-snapshot.utils';
import { assertClientCacheGeneration, clientReadKeys, getClientCacheGeneration, writeClientResource, type CachedResource } from './client-read-cache.service';
import { validateAchievementCatalog, type AchievementCatalog } from './client-achievements-local';

const coalesce=createKeyedInFlightCoalescer<CachedResource<AchievementCatalog>>();
async function account(userId:string,generation:number) {
  assertClientCacheGeneration(userId,generation);
  const auth=await supabase.auth.getSession();
  if(auth.error||auth.data.session?.user.id!==userId||!auth.data.session.access_token)throw Error('Achievement account changed.');
  assertClientCacheGeneration(userId,generation);
  return auth.data.session.access_token;
}
export function syncClientAchievements(userId:string) {
  const generation=getClientCacheGeneration(userId);
  return coalesce(userId+':'+generation,async()=>{
    const token=await account(userId,generation);
    const controller=new AbortController();
    const {signal}=controller;
    const definitions=readCompleteSnapshot(async(from,to)=>{
      const result=await supabase.from('achievement_definitions').select('*',{count:'exact'}).eq('is_active',true)
        .setHeader('Authorization','Bearer '+token).order('code').range(from,to).abortSignal(signal);
      return {...result,data:result.data?.map(row=>({...row,id:row.code}))??null};
    },signal);
    const awards=readCompleteSnapshot((from,to)=>supabase.from('user_achievements').select('*',{count:'exact'}).eq('user_id',userId)
      .setHeader('Authorization','Bearer '+token).order('id').range(from,to).abortSignal(signal),signal);
    const [defs,rows]=await withOperationTimeout(Promise.all([definitions,awards]),30_000,'client-achievements').finally(()=>controller.abort());
    const data=validateAchievementCatalog({
      definitions:defs.map(({id:_,...row})=>row) as AchievementCatalog['definitions'],
      awards:rows.map(row=>({...row,source_id:null,awarded_by:null})) as AchievementCatalog['awards'],
    },userId);
    await account(userId,generation);
    return writeClientResource(userId,clientReadKeys.achievementCatalog,data,true,generation);
  });
}
