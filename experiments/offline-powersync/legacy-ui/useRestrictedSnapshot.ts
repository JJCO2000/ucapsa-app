import { useEffect, useState } from 'react';
import { getClientCacheGeneration } from '../../../src/services/client-read-cache.service';
import { devWarn } from '../../../src/lib/client-diagnostics';

type ScopedSnapshot = {scope:string;saved_at:string;legacy?:boolean};
// Local-only observer used by the verified restricted shell. No network calls,
// no router, and no privileged session capabilities.
export function useRestrictedSnapshot<T extends ScopedSnapshot>(
  userId:string,
  read:(id:string)=>Promise<T|null>,
  subscribe:(id:string,listener:(value:T)=>void)=>()=>void,
  resourceKey='',
) {
  const generation=getClientCacheGeneration(userId);
  const [value,setValue]=useState<{generation:number;resourceKey:string;snapshot:T}|null>(null);
  useEffect(()=>{
    let active=true,published=false;
    const accept=(snapshot:T)=> {
      if(active && snapshot.scope===userId && getClientCacheGeneration(userId)===generation) setValue({generation,resourceKey,snapshot});
    };
    const unsubscribe=subscribe(userId,snapshot=>{
      if(snapshot.scope!==userId||getClientCacheGeneration(userId)!==generation)return;
      published=true;accept(snapshot);
    });
    void read(userId).then(snapshot=>{
      if(!published && snapshot)accept(snapshot);
    }).catch(cause=>devWarn('Restricted local read unavailable.',cause));
    return()=>{active=false;unsubscribe();};
  },[userId,generation,read,subscribe,resourceKey]);
  return value?.generation===generation && value.resourceKey===resourceKey && value.snapshot.scope===userId ? value.snapshot : null;
}
