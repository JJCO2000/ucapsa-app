import { mockLocalStorage } from './support/mock-local-storage.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
function load(file, modules={}) {
  const exports={};
  const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  vm.runInNewContext(code,{exports,require:name=>{if(name==='./offline/local-storage')return mockLocalStorage(modules['@react-native-async-storage/async-storage']);assert.ok(name in modules,name);return {...modules[name],__esModule:true}},Date,Promise,Error,setTimeout,clearTimeout,AbortController});
  return exports;
}
const disk=new Map(), keyed=load('src/utils/keyed-async.utils.ts'), complete=load('src/utils/complete-snapshot.utils.ts'), asyncUtils=load('src/utils/async.utils.ts');
let diskFails=false, account='A', queries=[], failTable=null, countDrift=false, hold=null;
const storage={getItem:async k=>disk.get(k)??null,setItem:async(k,v)=>{if(diskFails)throw Error('disk failed');disk.set(k,v)},removeItem:async k=>disk.delete(k),getAllKeys:async()=>[...disk.keys()],multiRemove:async keys=>keys.forEach(k=>disk.delete(k))};
const diag={devWarn(){}};
const cache=load('src/services/client-read-cache.service.ts',{'@react-native-async-storage/async-storage':{default:storage},'../lib/client-diagnostics':diag,'../utils/keyed-async.utils':keyed});
const now=new Date().toISOString();
const plan=(id,status='planned',extra={})=>({id,user_id:'A',dog_id:'dog-'+id,schedule_id:'s',class_date:'2026-12-19',status,created_at:now,updated_at:now,...extra});
let remote=[plan('a'),plan('b','yes'),plan('c','cancelled')],writes=0,failReceipt=false;
const supabase={auth:{getSession:async()=>({data:{session:{user:{id:account},access_token:'token-'+account}},error:null})},from(table){
 assert.equal(table,'intro_class_agenda_plans');let from,to,token,owner;
 return {select(c,o){assert.equal(o.count,'exact');assert.ok(!c.includes('*'));return this},eq(k,v){assert.equal(k,'user_id');owner=v;return this},setHeader(k,v){assert.equal(k,'Authorization');token=v;return this},order(k){assert.equal(k,'id');return this},range(a,b){from=a;to=b;return this},async abortSignal(signal){assert.equal(token,'Bearer token-A');assert.equal(owner,'A');queries.push(from);if(hold)await hold;if(failTable) return {data:null,count:null,error:Error('offline')};return {data:remote.slice(from,Math.min(to+1,from+2)),count:remote.length+(countDrift&&from>0?1:0),error:null}}};
},rpc(name,args){assert.equal(name,'save_intro_class_agenda_plan');return {async setHeader(k,v){assert.equal(v,'Bearer token-A');writes++;if(failReceipt) return {data:null,error:Error('rejected')}; const old=remote.find(x=>x.dog_id===args.p_dog_id);old.status=args.p_status;return {data:[{id:old.id,dog_id:old.dog_id,schedule_id:old.schedule_id,class_date:old.class_date,status:old.status}],error:null}}}}};
const repo=load('src/services/client-intro-agenda.repository.ts',{'../lib/supabase':{supabase},'../lib/client-diagnostics':diag,'../utils/keyed-async.utils':keyed,'../utils/async.utils':asyncUtils,'../utils/complete-snapshot.utils':complete,'./client-read-cache.service':cache});
const events=[],other=[];repo.subscribeClientIntroAgenda('A',v=>events.push(v));repo.subscribeClientIntroAgenda('B',v=>other.push(v));
assert.equal(await repo.readClientIntroAgenda('A'),null);
const f=repo.syncClientIntroAgenda('A');assert.equal(f,repo.syncClientIntroAgenda('A'));await f;
assert.equal(events.length,1);assert.deepEqual(queries,[0,2]);assert.equal((await repo.readClientIntroAgenda('A')).data.length,3);
failTable=true;await assert.rejects(repo.syncClientIntroAgenda('A'),/offline/);failTable=false;
countDrift=true;await assert.rejects(repo.syncClientIntroAgenda('A'),/Incomplete/);countDrift=false;
remote.push(plan('private','yes',{user_id:'B'}));await assert.rejects(repo.syncClientIntroAgenda('A'),/Invalid/);remote.pop();
remote.push(plan('duplicate','yes',{dog_id:'dog-a'}));await assert.rejects(repo.syncClientIntroAgenda('A'),/Duplicate/);remote.pop();
assert.equal(events.length,1);
diskFails=true;const confirmed=await repo.saveClientIntroAgenda('A','dog-a','2026-12-19','yes');assert.equal(confirmed,null);assert.equal(writes,1);assert.equal((await repo.readClientIntroAgenda('A')).data[0].status,'planned');diskFails=false;
await repo.syncClientIntroAgenda('A');assert.equal((await repo.readClientIntroAgenda('A')).data[0].status,'yes');
failReceipt=true;await assert.rejects(repo.saveClientIntroAgenda('A','dog-a','2026-12-19','no'),/rejected/);failReceipt=false;
const drain=async()=>{for(let i=0;i<30;i++)await Promise.resolve()};
let release;hold=new Promise(r=>release=r);const pending=repo.syncClientIntroAgenda('A');await drain();
const mutation=repo.saveClientIntroAgenda('A','dog-a','2026-12-19','cancelled');await drain();assert.equal(writes,2,'mutation waits for earlier download');
release();hold=null;await pending;const saved=await mutation;assert.equal(saved.data[0].status,'cancelled');assert.equal(writes,3);
hold=new Promise(r=>release=r);const switched=repo.syncClientIntroAgenda('A');await drain();account='B';release();hold=null;await assert.rejects(switched,/account changed/);assert.equal(await repo.readClientIntroAgenda('B'),null);assert.equal(other.length,0);
account='A';hold=new Promise(r=>release=r);const late=repo.syncClientIntroAgenda('A');await drain();await cache.clearClientReadCache('A');release();hold=null;await assert.rejects(late,/Local cache invalidated/);assert.equal(await repo.readClientIntroAgenda('A'),null);
remote=[];await repo.syncClientIntroAgenda('A');assert.equal((await repo.readClientIntroAgenda('A')).data.length,0);
console.log('PASS: personal agenda local read, page completeness, committed observations, receipt vs persisted state, refresh/write ordering, account isolation, logout and empty state');

