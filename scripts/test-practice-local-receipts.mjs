import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const load=(path,modules={})=>{
 const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText,
 {exports,require:n=>{assert.ok(n in modules,n);return modules[n]},Date,Promise,Error,setTimeout,clearTimeout,console});return exports;
};
const memory=new Map();let failHistory=false,failQueue=false,failReceipt=false,account='A',generation=0,serverDown=false,serverRows=[],rpcCalls=0,fetchCalls=0,seq=0;
const storage={getItem:async k=>memory.get(k)??null,setItem:async(k,v)=>{if((failHistory&&k.includes('practice-activity'))||(failQueue&&k.includes('practice-pending'))||(failReceipt&&k.includes('practice-pending')&&v.includes('serverId')))throw Error('disk full');memory.set(k,v)},removeItem:async k=>memory.delete(k)};
const diag={devWarn(){}},keyed=load('src/utils/keyed-async.utils.ts'),asyncUtils=load('src/utils/async.utils.ts'),domain=load('src/services/practice.domain.ts'),complete=load('src/utils/complete-snapshot.utils.ts');
const backend={auth:{getSession:async()=>({data:{session:account?{user:{id:account},access_token:'token-'+account}:null},error:null})},
 rpc:(name,args)=>({setHeader:(name,token)=>{assert.equal(token,'Bearer token-A');rpcCalls++;if(serverDown)throw Error('offline');let row=serverRows.find(r=>r.client_event_id===args.p_client_event_id);if(!row){row={id:'remote-'+args.p_client_event_id,user_id:'A',client_event_id:args.p_client_event_id,dog_id:'d',enrollment_id:'e',completed_at:args.p_completed_at,difficulty:args.p_difficulty,note:args.p_note??null};serverRows.push(row)}return Promise.resolve({data:row.id,error:null})}}),
 from(table){let from=0;const builder={select:()=>builder,eq:(col,val)=>{assert.equal(val,'A');return builder},order:()=>builder,range:(f)=>{from=f;return builder},setHeader:(n,v)=>{assert.equal(v,'Bearer token-A');return builder},then(resolve){if(table==='practice_sessions')fetchCalls++;return Promise.resolve(serverDown?{error:Error('offline'),data:null,count:null}:table==='dogs'?{error:null,data:[{id:'d',name:'Bongo'}]}:{error:null,data:serverRows.slice(from,from+1),count:serverRows.length}).then(resolve)}};return builder}
};
const outbox=load('src/services/practice-outbox.service.ts',{'@react-native-async-storage/async-storage':storage,'../lib/client-diagnostics':diag,'../utils/keyed-async.utils':keyed,'../utils/async.utils':asyncUtils});
const sync=load('src/services/practice-sync.service.ts',{'../lib/client-diagnostics':diag,'../lib/supabase':{supabase:backend},'../utils/async.utils':asyncUtils,'../utils/offline-id.utils':{createOfflineUuid:()=> 'event-'+(++seq)},'../utils/keyed-async.utils':keyed,'./practice.domain':domain,'./practice-outbox.service':outbox});
const activity=()=>load('src/services/practice-activity.service.ts',{'@react-native-async-storage/async-storage':storage,'../constants/practice':{WEEKLY_PRACTICE_GOAL:3},'../lib/client-diagnostics':diag,'../lib/supabase':{supabase:backend},'../utils/async.utils':asyncUtils,'../utils/keyed-async.utils':keyed,'../utils/complete-snapshot.utils':complete,'./practice.domain':domain,'./practice-outbox.service':outbox,'./practice-sync.service':sync,'./client-read-cache.service':{getClientCacheGeneration:()=>generation,assertClientCacheGeneration:(id,v)=>{if(v!==generation)throw Error('invalidated')}}});
let repo=activity();const input={userId:'A',dogId:'d',dogName:'Bongo',enrollmentId:'e',startedAt:new Date().toISOString(),difficulty:'good'};
assert.equal(await repo.getCachedMyPracticeActivity('A'),null);
let updates=[];const stop=repo.subscribeClientPractice('A',v=>updates.push(v));
serverDown=true;const first=await sync.saveMyPracticeSession(input);assert.equal(first.syncStatus,'pending');
assert.equal((await repo.getCachedMyPracticeActivity('A')).entries[0].syncStatus,'pending');
serverDown=false;account='B';await sync.flushPendingPracticeSessions('A');assert.equal(rpcCalls,1);assert.equal((await outbox.readPendingPracticeSessionsStrict('A'))[0].serverId,undefined);
account='A';await sync.flushPendingPracticeSessions('A');assert.equal(rpcCalls,2);
const receipt=(await outbox.readPendingPracticeSessionsStrict('A'))[0];assert.equal(receipt.serverId,'remote-event-1');
serverDown=true;repo=activity();assert.equal((await repo.getCachedMyPracticeActivity('A')).entries[0].syncStatus,'synced');
assert.equal((await sync.getPendingPracticeCounts('A')).length,0);
await sync.flushPendingPracticeSessions('A');assert.equal(rpcCalls,2,'ack does not resend');
serverDown=false;failHistory=true;const fallback=await repo.getMyPracticeActivity('A');assert.notEqual(fallback.source,'remote');assert.equal(fallback.entries.length,1);assert.equal((await outbox.readPendingPracticeSessionsStrict('A')).length,1);
failHistory=false;
serverRows.push({id:'older',user_id:'A',client_event_id:null,dog_id:'d',enrollment_id:'e',completed_at:'2020-01-01T12:00:00Z',difficulty:'good',note:null});
const before=fetchCalls;
const [full,other]=await Promise.all([repo.getMyPracticeActivity('A'),repo.getMyPracticeActivity('A',3650)]);
assert.equal(full.entries.length,2);assert.equal(other.entries.length,2);assert.equal(fetchCalls-before,2,'single flight with exact count pagination');
assert.equal(full.source,'remote');assert.equal(full.complete,true);assert.equal((await outbox.readPendingPracticeSessionsStrict('A')).length,0);
repo=activity();serverDown=true;assert.equal((await repo.getCachedMyPracticeActivity('A')).entries.length,2);
assert.equal(await repo.getCachedMyPracticeActivity('B'),null);
serverDown=false;failQueue=true;await assert.rejects(sync.saveMyPracticeSession(input),/guardar/);assert.equal(rpcCalls,2,'disk failure never sends');
failQueue=false;
failReceipt=true;
const second=await sync.saveMyPracticeSession(input);
assert.equal(second.syncStatus,'pending','acknowledgement disk failure must keep original event');
assert.equal((await outbox.readPendingPracticeSessionsStrict('A'))[0].serverId,undefined);
const count=serverRows.length;
failReceipt=false;await sync.flushPendingPracticeSessions('A');
assert.equal(serverRows.length,count,'lost local ack does not duplicate server row');
assert.equal((await outbox.readPendingPracticeSessionsStrict('A'))[0].serverId,'remote-'+second.clientEventId);
await repo.getMyPracticeActivity('A');
assert.equal((await outbox.readPendingPracticeSessionsStrict('A')).length,0);
stop();
assert.ok(updates.some(u=>u.data?.entries.some(x=>x.syncStatus==='pending')));
console.log('PASS: practice durable receipt, cold reopen, no resend, account pin, disk failure, full paginated history, one flight, observer');
