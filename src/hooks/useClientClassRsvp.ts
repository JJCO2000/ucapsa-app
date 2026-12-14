import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { devWarn } from '../lib/client-diagnostics';
import { getClientCacheGeneration } from '../services/client-read-cache.service';
import type { ClassRsvpResponse } from '../services/class-rsvp.service';
import { readClientClassRsvp, subscribeClientClassRsvp, syncClientClassRsvp, saveClientClassRsvp, type ClassRsvpSnapshot } from '../services/client-class-rsvp.repository';

export function useClientClassRsvp(userId:string|null,enrollmentId:string|null,date:string|null) {
  const scope=userId&&enrollmentId&&date?JSON.stringify([userId,enrollmentId,date,getClientCacheGeneration(userId)]):null;
  const scopeRef=useRef(scope); scopeRef.current=scope;
  const [local,setLocal]=useState<{scope:string;snapshot:ClassRsvpSnapshot}|null>(null);
  const [verifiedScope,setVerifiedScope]=useState<string|null>(null);
  const [savingScope,setSavingScope]=useState<string|null>(null);
  const saveLock=useRef(new Set<string>());
  const revision=useRef(0);
  const run=useRef(0);
  useEffect(()=>{
    if(!scope||!userId||!enrollmentId||!date)return;
    return subscribeClientClassRsvp(userId,enrollmentId,date,snapshot=>{
      if(scopeRef.current!==scope)return;
      revision.current+=1;
      setLocal({scope,snapshot});
      setVerifiedScope(scope);
    });
  },[scope,userId,enrollmentId,date]);
  useFocusEffect(useCallback(()=>{
    if(!scope||!userId||!enrollmentId||!date)return;
    const id=++run.current,seen=revision.current;
    const active=()=>run.current===id&&scopeRef.current===scope;
    setVerifiedScope(null);
    void (async()=>{
      const cached=await readClientClassRsvp(userId,enrollmentId,date);
      if(!active())return;
      if(revision.current===seen && cached)setLocal({scope,snapshot:cached});
      try { await syncClientClassRsvp(userId,enrollmentId,date); }
      catch(cause) { devWarn('RSVP could not synchronize.',cause); }
    })();
    return ()=>{run.current+=1;};
  },[scope,userId,enrollmentId,date]));
  const snapshot=local?.scope===scope?local.snapshot:null;
  const verified=scope!==null&&verifiedScope===scope;
  const saving=scope!==null&&savingScope===scope;
  const save=useCallback(async(response:ClassRsvpResponse):Promise<'confirmed'|'reconcile'|'ignored'>=>{
    if(!scope||!userId||!enrollmentId||!date||!verified||saveLock.current.has(scope))return 'ignored';
    saveLock.current.add(scope);
    setSavingScope(scope);
    const currentRun=run.current;
    try {
      const saved=await saveClientClassRsvp(userId,enrollmentId,date,response);
      if(scopeRef.current!==scope||run.current!==currentRun)return 'ignored';
      if(!saved){setVerifiedScope(null);return 'reconcile';}
      return 'confirmed';
    } catch(error) {
      if(scopeRef.current!==scope||run.current!==currentRun)return 'ignored';
      throw error;
    } finally {
      saveLock.current.delete(scope);
      if(scopeRef.current===scope)setSavingScope(null);
    }
  },[scope,userId,enrollmentId,date,verified]);
  const refresh=useCallback(async()=>{
    if(!scope||!userId||!enrollmentId||!date)return;
    try { await syncClientClassRsvp(userId,enrollmentId,date); }
    catch(cause) { devWarn('RSVP refresh failed.',cause); }
  },[scope,userId,enrollmentId,date]);
  return {snapshot,verified,saving,save,refresh};
}
