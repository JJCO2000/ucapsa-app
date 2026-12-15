import { mockLocalStorage } from './support/mock-local-storage.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, modules={}) {
  const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const exports={};
  vm.runInNewContext(code,{exports,require:name=>{if(name==='./offline/local-storage')return mockLocalStorage(modules['@react-native-async-storage/async-storage']);assert.ok(name in modules,name);return {...modules[name],__esModule:true}},Date,Promise,Error,setTimeout,clearTimeout,AbortController});
  return exports;
}
const disk=new Map(), keyed=load('src/utils/keyed-async.utils.ts');
const complete=load('src/utils/complete-snapshot.utils.ts');
const asynchronous=load('src/utils/async.utils.ts');
let account='A', diskFails=false, requests=[], remote={}, failTable=null, countDrift=false, hold=null;
const storage={getItem:async k=>disk.get(k)??null,setItem:async(k,v)=>{if(diskFails)throw Error('disk failed');disk.set(k,v)},removeItem:async k=>disk.delete(k),getAllKeys:async()=>[...disk.keys()],multiRemove:async keys=>keys.forEach(k=>disk.delete(k))};
const diag={devWarn(){}};
const cache=load('src/services/client-read-cache.service.ts',{'@react-native-async-storage/async-storage':{default:storage},'../lib/client-diagnostics':diag,'../utils/keyed-async.utils':keyed});
const event=(id,audience='clients')=>({id,title:id,start_date:'2026-12-20T10:00:00Z',end_date:null,audience,is_published:true,archived_at:null,created_by:'actor'});
const cancellation=(id,event_id)=>({id,event_id,occurrence_start:'2026-12-20T10:00:00Z',restored_at:null,cancelled_by:'actor',restored_by:null});
const supabase={auth:{getSession:async()=>({data:{session:account?{user:{id:account},access_token:'token-'+account}:null},error:null})},from(table){
  let from,to,token;
  const query={select(cols,opts){assert.equal(opts.count,'exact');return this},eq(k,v){assert.equal(k,'is_published');assert.equal(v,true);return this},is(){return this},in(k,values){assert.equal(k,'audience');assert.ok(!values.includes('admins'));return this},order(k){assert.equal(k,'id');return this},range(a,b){from=a;to=b;return this},setHeader(k,v){assert.equal(k,'Authorization');token=v;return this},async abortSignal(signal){
    assert.equal(token,'Bearer token-A');assert.ok(!signal.aborted);
    requests.push({table,from,to});
    if(hold)await hold;
    if(failTable===table)return {data:null,count:null,error:Error('network failed')};
    const rows=remote[table]??[];
    // Intentionally lower than requested page size.
    return {data:rows.slice(from,Math.min(to+1,from+2)),count:rows.length+(countDrift&&from>0?1:0),error:null};
  }};
  return query;
}};
const repo=load('src/services/client-calendar.repository.ts',{'../lib/supabase':{supabase},'../lib/client-diagnostics':diag,'../utils/complete-snapshot.utils':complete,'../utils/async.utils':asynchronous,'../utils/keyed-async.utils':keyed,'./client-read-cache.service':cache});
const events=[],other=[];
repo.subscribeClientCalendar('A',v=>events.push(v));repo.subscribeClientCalendar('B',v=>other.push(v));
assert.equal(await repo.readClientCalendar('A'),null);
await cache.writeClientResource('A',cache.clientReadKeys.calendarEvents,[event('old')],true,0,'2020-01-01T00:00:00Z');
assert.equal(await repo.readClientCalendar('A'),null,'one legacy resource cannot confirm the pair');
await cache.writeClientResource('A',cache.clientReadKeys.calendarEventCancellations,[cancellation('old-c','old')],true,0,'2020-01-02T00:00:00Z');
let local=await repo.readClientCalendar('A');assert.equal(local.legacy,true);assert.equal(local.saved_at,'2020-01-01T00:00:00Z');assert.equal(requests.length,0);assert.equal(local.data.events[0].created_by,null);
remote={events:[event('a'),event('b','members'),event('c','public')],event_occurrence_cancellations:[cancellation('c-a','a')]};
const normal=repo.syncClientCalendar('A');assert.equal(normal,repo.syncClientCalendar('A'));await normal;
local=await repo.readClientCalendar('A');assert.equal(local.legacy,false);assert.equal(local.data.events.length,3);assert.equal(local.data.cancellations.length,1);assert.equal(local.data.cancellations[0].cancelled_by,null);assert.equal(events.length,1);
assert.deepEqual(requests.filter(x=>x.table==='events').map(x=>x.from),[0,2]);
const old=local.saved_at;
remote.events=[event('fresh')];failTable='event_occurrence_cancellations';
await assert.rejects(repo.syncClientCalendar('A'),/network failed/);assert.equal((await repo.readClientCalendar('A')).saved_at,old);
assert.equal(events.length,1);
failTable=null;await assert.rejects(repo.syncClientCalendar('A'),/Inconsistent/);
remote.event_occurrence_cancellations=[];remote.events=[event('admin','admins')];await assert.rejects(repo.syncClientCalendar('A'),/Invalid/);
remote.events=[event('fresh')];diskFails=true;await assert.rejects(repo.syncClientCalendar('A'),/disk failed/);diskFails=false;
remote.events=[event('a'),event('b'),event('c')];countDrift=true;await assert.rejects(repo.syncClientCalendar('A'),/Incomplete or changing/);countDrift=false;
assert.equal((await repo.readClientCalendar('A')).data.events.length,3);assert.equal(events.length,1);
const drain=async()=>{for(let i=0;i<30;i++)await Promise.resolve()};
let release;hold=new Promise(r=>release=r);const switching=repo.syncClientCalendar('A');await drain();account='B';release();hold=null;await assert.rejects(switching,/account changed/);
assert.equal(await repo.readClientCalendar('B'),null);assert.equal(other.length,0);
account='A';remote={events:[],event_occurrence_cancellations:[]};await repo.syncClientCalendar('A');assert.equal((await repo.readClientCalendar('A')).data.events.length,0);
hold=new Promise(r=>release=r);const late=repo.syncClientCalendar('A');await drain();await cache.clearClientReadCache('A');release();hold=null;await assert.rejects(late,/Local cache invalidated/);
assert.equal(await repo.readClientCalendar('A'),null);assert.equal(events.length,2);
assert.ok(fs.readFileSync('src/app/(tabs)/calendar.tsx','utf8').includes('subscribeClientCalendar(cacheScope'));
console.log('PASS: calendar atomic event/cancellation snapshot, legacy migration, complete paginated reads, credential isolation, coalescence, hidden audience, disk and partial failure, authoritative empty and logout');

// Execute the actual Calendar loader without React/native runtime. No remote
// promise needs to resolve for navigation and saved events to become visible.
const file='src/app/(tabs)/calendar.tsx';
const source=fs.readFileSync(file,'utf8');
const ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
let loader;
function visit(n){if(ts.isVariableDeclaration(n)&&n.name.getText(ast)==='loadCalendarData')loader=n.initializer.arguments[0].getText(ast);ts.forEachChild(n,visit);}
visit(ast);assert.ok(loader);
const js=ts.transpileModule('exports.load='+loader,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function harness(saved){
  const state={loading:true,sources:{},agenda:{events:[],cancellations:[]},error:null};
  let resolve,reject;
  const pending=new Promise((yes,no)=>{resolve=yes;reject=no;});
  const publication={current:0}, run={current:0}, noop=()=>{};
  const exports={};
  vm.runInNewContext(js,{
    exports,Promise,Error,cacheScope:'A',clientAgenda:true,canSync:true,isStaff:false,isAdmin:false,user:{id:'A'},calendarLoadRun:run,agendaPublication:publication,classPublication:{current:0},
    setError:v=>state.error=v,setClassLoadWarning:noop,setAdminRosterWarning:noop,setPartialLoadWarning:noop,setPracticeLoadWarning:noop,setUsingSavedData:noop,
    announcementPublication:{current:0},readClientAnnouncements:async()=>null,syncClientAnnouncements:async()=>({data:[]}),setAnnouncementsSavedAt:noop,readClientCalendar:async()=>saved,readClientClassSchedules:async()=>null,readClientResource:async()=>null,clientReadKeys:{announcements:'announcements',calendarClasses:'classes'},getCachedMyPracticeActivity:async()=>null,
    setCalendarSources:v=>state.sources=typeof v==='function'?v(state.sources):v,setEventAgenda:v=>state.agenda=v,setAgendaSavedAt:noop,setClassesSavedAt:noop,setAnnouncements:noop,setPrograms:noop,setProgramSchedules:noop,setClassCancellations:noop,setPracticeActivity:noop,setSavedAt:noop,setLoading:v=>state.loading=v,
    syncClientCalendar:()=>pending,syncClientClassSchedules:async()=>({data:{programs:[],schedules:[],cancellations:[]}}),withOperationTimeout:p=>p,DEFAULT_READ_TIMEOUT_MS:10,getVisibleAnnouncements:async()=>[],getPrograms:async()=>[],getProgramScheduleTimeline:async()=>[],getProgramClassCancellations:async()=>[],getMyPracticeActivity:async()=>null,writeClientResource:async()=>{},setAdminProgramRows:noop,
    friendlyReadError:x=>String(x),
  });
  return {load:exports.load,state,resolve,reject,publication,run};
}
{
  const h=harness({legacy:true,data:{events:[event('legacy')],cancellations:[]},saved_at:'2020-01-01'});
  const task=h.load();await drain();
  assert.equal(h.state.loading,false);assert.equal(h.state.agenda.events[0].id,'legacy');assert.equal(h.state.sources.eventCancellations,false);
  h.reject(Error('offline'));await task;assert.equal(h.state.agenda.events[0].id,'legacy');assert.equal(h.state.error,null);
}
{
  const h=harness(null),task=h.load();await drain();
  assert.equal(h.state.loading,false);assert.equal(h.state.sources.events,false,'missing is not a confirmed empty calendar');
  h.publication.current++;h.state.agenda={events:[event('persisted')],cancellations:[]};
  h.resolve({data:{events:[event('not-the-latest-publication')],cancellations:[]}});await task;
  assert.equal(h.state.agenda.events[0].id,'persisted','screen consumes publication, not refresh response');
}
{
  const h=harness(null),task=h.load();await drain();
  h.run.current++;h.resolve({data:{events:[event('late')],cancellations:[]}});await task;
  assert.equal(h.state.agenda.events.length,0);
}
console.log('PASS: actual calendar loader: local display before network, no-snapshot navigation, legacy uncertainty, commit-driven UI and stale load suppression');

