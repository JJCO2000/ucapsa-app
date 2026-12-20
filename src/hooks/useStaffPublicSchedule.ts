import { useFocusEffect } from 'expo-router';
import { useCallback,useRef,useState } from 'react';
import { readPublicClasses,refreshPublicClasses } from '../services/offline/public-classes-repository';
import { subscribeToForegroundReadRecovery } from '../services/foreground-read-recovery.service';
import { devWarn } from '../lib/client-diagnostics';

/** The staff dashboard can render already published schedules without storing
 * roster, client, payment or private staff records. Does not authorize staff. */
export function useStaffPublicSchedule(enabled: boolean) {
  const [snapshot,setSnapshot] = useState<Awaited<ReturnType<typeof readPublicClasses>>>(null);
  const focusedRefresh = useRef<() => Promise<void>>(async()=>{});
  useFocusEffect(useCallback(()=>{
    if (!enabled) return;
    let active=true,revision=0;
    async function load() {
      const current=++revision;
      const saved=await readPublicClasses();
      if(!active||current!==revision)return;
      if(saved)setSnapshot(saved);
      try {
        const fresh=await refreshPublicClasses();
        if(active&&current===revision)setSnapshot(fresh);
      } catch(error) { devWarn('Could not refresh published staff schedule.',error); }
    }
    focusedRefresh.current=load;
    void load();
    const unsubscribe=subscribeToForegroundReadRecovery(load);
    return ()=>{active=false;focusedRefresh.current=async()=>{};unsubscribe();};
  },[enabled]));
  return {snapshot:enabled?snapshot:null,refresh:()=>focusedRefresh.current()};
}
