import { mockLocalStorage } from './support/mock-local-storage.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, modules={}) {
  const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const exports={};
  vm.runInNewContext(code,{exports,require:name=>{if(name==='./offline/local-storage')return mockLocalStorage(modules['@react-native-async-storage/async-storage']);assert.ok(name in modules,name);return {...modules[name],__esModule:true}},Date,Promise,Error,setTimeout,clearTimeout});
  return exports;
}
const disk=new Map();
let diskFails=false, account='A', calls=0, nextReads=[], beforeWrite=null;
const storage={
  getItem:async key=>disk.get(key)??null,
  setItem:async(key,value)=>{if(diskFails)throw Error('disk failed');if(beforeWrite)await beforeWrite();disk.set(key,value);},
  removeItem:async key=>disk.delete(key),
  getAllKeys:async()=>[...disk.keys()],multiRemove:async keys=>keys.forEach(key=>disk.delete(key)),
};
const diag={devWarn(){}};
const cache=load('src/services/client-read-cache.service.ts',{'@react-native-async-storage/async-storage':{default:storage},'../lib/client-diagnostics':diag,'../utils/keyed-async.utils':load('src/utils/keyed-async.utils.ts')});
const keyed=load('src/utils/keyed-async.utils.ts');
const supabase={
  auth:{getSession:async()=>({data:{session:account?{user:{id:account},access_token:'token-'+account}:null},error:null})},
  from(table){
    assert.equal(table,'member_visits');
    return {
      select(fields,options){assert.equal(fields,'id,visit_date,visited_at,source');assert.equal(options.count,'exact');return this;},eq(field,id){assert.equal(field,'user_id');assert.equal(id,'A');return this;},
      order(){return this;},range(from,to){this.from=from;this.to=to;return this;},
      setHeader(name,value){assert.equal(name,'Authorization');assert.equal(value,'Bearer token-A');calls++;const fn=nextReads.shift();assert.ok(fn,'unexpected request');return Promise.resolve(fn(this.from,this.to)).then(r=>({...r,count:r.count??r.data?.length??null}));},
    };
  },
};
const repository=load('src/services/client-activity.service.ts',{
  '../lib/supabase':{supabase},'../utils/keyed-async.utils':keyed,'../utils/complete-snapshot.utils':load('src/utils/complete-snapshot.utils.ts'),'../utils/async.utils':load('src/utils/async.utils.ts'),'./client-read-cache.service':cache,
  './client-programs.repository':{},'./client-dogs.repository':{},'./practice.domain':{},'./practice.service':{},
});
const events=[],other=[];
const stop=repository.subscribeMyMemberVisits('A',x=>events.push(x));
const stopB=repository.subscribeMyMemberVisits('B',x=>other.push(x));
const row=id=>({id,visit_date:'2026-12-13',visited_at:'2026-12-13T18:00:00Z',source:'qr_member'});
const drain=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
assert.equal(await repository.getCachedMyMemberVisits('A'),null);
nextReads.push(async()=>({data:[row('one')],error:null}));
await repository.refreshMyMemberVisits('A');
assert.equal(events[0].data[0].id,'one');assert.ok(events[0].saved_at);
assert.equal((await repository.getCachedMyMemberVisits('A')).data[0].id,'one');
assert.equal(other.length,0);
diskFails=true;nextReads.push(async()=>({data:[row('not-persisted')],error:null}));
await assert.rejects(repository.refreshMyMemberVisits('A'),/disk failed/);
assert.equal(events.length,1);assert.equal((await repository.getCachedMyMemberVisits('A')).data[0].id,'one');
diskFails=false;
let resolveOld;nextReads.push(()=>new Promise(resolve=>{resolveOld=resolve;}),async()=>({data:[row('new'),row('one')],error:null}));
const old=repository.refreshMyMemberVisits('A');await drain();
const repair=repository.getMyMemberVisits('A',true,'token-A');await drain();
assert.equal(calls,3,'repair cannot share or overtake an earlier fetch');
resolveOld({data:[row('one')],error:null});await Promise.all([old,repair]);
assert.equal((await repository.getCachedMyMemberVisits('A')).data[0].id,'new');
let resolveSwitch;nextReads.push(()=>new Promise(resolve=>{resolveSwitch=resolve;}));
const switched=repository.refreshMyMemberVisits('A');await drain();account='B';
resolveSwitch({data:[],error:null});await assert.rejects(switched,/account changed/);
assert.equal((await repository.getCachedMyMemberVisits('A')).data[0].id,'new');
assert.equal(await repository.getCachedMyMemberVisits('B'),null);
await assert.rejects(repository.refreshMyMemberVisits('A'),/account changed/);
account='A';nextReads.push(async()=>({data:[],error:null}));
await repository.refreshMyMemberVisits('A');
assert.equal((await repository.getCachedMyMemberVisits('A')).data.length,0,'authoritative empty list replaces previous history');
// The real transport must read all 601 rows, even with a server cap smaller
// than the requested page size; incomplete pages must never overwrite them.
const history=Array.from({length:601},(_,i)=>row('visit-'+i));
for(let from=0;from<history.length;from+=73) nextReads.push(async(start,end)=>{
  assert.equal(start,from);assert.equal(end,start+199);
  return {data:history.slice(start,start+73),count:history.length,error:null};
});
await repository.refreshMyMemberVisits('A');
assert.equal((await repository.getCachedMyMemberVisits('A')).data.length,601);
const beforeFailure=events.length;
nextReads.push(async()=>({data:history.slice(0,73),count:601,error:null}),async()=>({data:[],count:601,error:null}));
await assert.rejects(repository.refreshMyMemberVisits('A'),/Incomplete server snapshot/);
assert.equal(events.length,beforeFailure);assert.equal((await repository.getCachedMyMemberVisits('A')).data.length,601);
let enter,release;const entered=new Promise(resolve=>enter=resolve);
beforeWrite=async()=>{enter();await new Promise(resolve=>release=resolve);};
nextReads.push(async()=>({data:[row('late')],error:null}));
const pending=repository.refreshMyMemberVisits('A');await entered;
const eventCount=events.length;account=null;
const clear=cache.clearClientReadCache('A');beforeWrite=null;release();
await assert.rejects(pending,/Local cache invalidated/);await clear;
assert.equal(await repository.getCachedMyMemberVisits('A'),null);
assert.equal(events.length,eventCount);
stop();stopB();assert.equal(other.length,0);
console.log('PASS: member visits local snapshot, persist before publish, timestamp, account guard, serialized repair, authoritative empty history');

