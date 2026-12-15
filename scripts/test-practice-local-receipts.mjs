import { mockLocalStorage } from './support/mock-local-storage.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const load=(path,modules={})=>{
 const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true,jsx:ts.JsxEmit.ReactJSX}}).outputText,
 {exports,require:n=>{if(n==='./offline/local-storage')return mockLocalStorage(modules['@react-native-async-storage/async-storage']);assert.ok(n in modules,n);return modules[n]},Date,Promise,Error,setTimeout,clearTimeout,console});return exports;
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

// Restricted capture uses the same operation builder, outbox and confirmed
// history. It never calls the backend, even if a network is present.
let grant={user:{id:'A'},role:'member'};
const row={enrollment:{id:'e',user_id:'A',dog_id:'d',dog_name:'Bongo',status:'active'},program:{name:'Comandos'}};
let rows=[row],localScope='A',readCount=0,changeDuringSecondRead=false;
const capture=load('src/services/practice-capture.service.ts',{
 './offline-identity.service':{readVerifiedLocalUser:async()=>grant},
 './client-programs.repository':{readClientPrograms:async()=>{readCount++;if(changeDuringSecondRead&&readCount===2)grant=null;return {scope:localScope,saved_at:'2020-01-01T00:00:00Z',data:rows}}},
 './client-read-cache.service':{getClientCacheGeneration:()=>generation,assertClientCacheGeneration:(id,v)=>{if(v!==generation)throw Error('invalidated')}},
 './programs.domain':load('src/services/programs.domain.ts'),
 '../utils/offline-id.utils':{createOfflineUuid:()=> 'event-'+(++seq)},
 './practice-outbox.service':outbox,'./practice.domain':domain,
});
const draft=capture.beginOfflinePractice('A','e');
const submission={...draft,completedAt:new Date().toISOString(),difficulty:'good',note:'Práctica offline'};
const beforeCapture=rpcCalls;
failQueue=true;await assert.rejects(capture.queueOfflinePractice(submission),/guardar/);
failQueue=false;
await Promise.all([capture.queueOfflinePractice(submission),capture.queueOfflinePractice(submission)]);
let queued=await outbox.readPendingPracticeSessionsStrict('A');
assert.equal(queued.length,1,'retry and simultaneous save share the same event');
assert.equal(queued[0].clientEventId,draft.clientEventId);
assert.equal(queued[0].completedAt,submission.completedAt);
assert.equal(queued[0].dogName,'Bongo');
assert.equal(rpcCalls,beforeCapture,'local write must not call remote');
repo=activity();assert.ok((await repo.getCachedMyPracticeActivity('A')).entries.some(x=>x.clientEventId===draft.clientEventId&&x.syncStatus==='pending'));
grant={user:{id:'B'},role:'member'};await assert.rejects(capture.queueOfflinePractice(submission),/cuenta/);
grant={user:{id:'A'},role:'trainer'};await assert.rejects(capture.queueOfflinePractice(submission),/cuenta/);
grant={user:{id:'A'},role:'member'};localScope='B';await assert.rejects(capture.queueOfflinePractice(submission),/inscripción/);
localScope='A';rows=[{...row,enrollment:{...row.enrollment,status:'cancelled'}}];await assert.rejects(capture.queueOfflinePractice(submission),/inscripción/);
rows=[{...row,enrollment:{...row.enrollment,user_id:'B'}}];await assert.rejects(capture.queueOfflinePractice(submission),/inscripción/);
rows=[row];generation++;await assert.rejects(capture.queueOfflinePractice(submission),/invalidated/);
grant={user:{id:'A'},role:'member'};readCount=0;changeDuringSecondRead=false;
const revokedDraft={...capture.beginOfflinePractice('A','e'),completedAt:new Date().toISOString(),difficulty:'good',note:''};
// Simulate identity revocation between selecting an enrollment and the disk commit.
let grantReads=0;const revoked=load('src/services/practice-capture.service.ts',{
 './offline-identity.service':{readVerifiedLocalUser:async()=>++grantReads===1?grant:null},
 './client-programs.repository':{readClientPrograms:async()=>({scope:'A',data:[row]})},
 './client-read-cache.service':{getClientCacheGeneration:()=>generation,assertClientCacheGeneration:(id,v)=>{if(v!==generation)throw Error('invalidated')}},
 './programs.domain':load('src/services/programs.domain.ts'),'../utils/offline-id.utils':{createOfflineUuid:()=> 'revoked'},
 './practice-outbox.service':outbox,'./practice.domain':domain,
});
await assert.rejects(revoked.queueOfflinePractice(revokedDraft),/cuenta/);
assert.equal((await outbox.readPendingPracticeSessionsStrict('A')).length,1);assert.equal(rpcCalls,beforeCapture);
account='A';await sync.flushPendingPracticeSessions('A');assert.equal(rpcCalls,beforeCapture+1);
await repo.getMyPracticeActivity('A');assert.equal((await outbox.readPendingPracticeSessionsStrict('A')).length,0);
assert.ok((await repo.getCachedMyPracticeActivity('A')).entries.some(x=>x.clientEventId===draft.clientEventId&&x.syncStatus==='synced'));
console.log('PASS: verified local-only practice capture, old snapshot, stable retry, account/revocation/cancellation gates, same RPC after recovery');


// Exercise real React form callbacks (not just the service). The sync lock
// is synchronous and the retry keeps the original immutable submission.
const slots=[];let idx=0,effectMounted=false;
const react={
 useState(initial){const i=idx++;if(!(i in slots))slots[i]=initial;return [slots[i],v=>slots[i]=v]},
 useRef(initial){const i=idx++;if(!(i in slots))slots[i]={current:initial};return slots[i]},
 useEffect(fn){if(!effectMounted){effectMounted=true;fn()}},
};
const jsx=(type,props)=>({type,props});
let submitted=[],failure=true;
const form=load('experiments/offline-powersync/legacy-ui/LocalPracticeCapture.tsx',{
 react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
 'react-native':{Pressable:'Pressable',Text:'Text',TextInput:'TextInput',View:'View',StyleSheet:{create:x=>x}},
 '../../../src/constants/brand':{ucapsaBrand:{colors:{}}},'./useRestrictedSnapshot':{useRestrictedSnapshot:()=>({scope:'A',data:[row]})},
 '../../../src/services/client-programs.repository':{},'../../../src/services/programs.domain':load('src/services/programs.domain.ts'),
 '../../../src/services/practice-capture.service':{...capture,queueOfflinePractice:async input=>{submitted.push(input);if(failure)throw Error('disk full')}},
 '../../../src/lib/client-diagnostics':diag,
}).LocalPracticeCapture;
const nodes=v=>Array.isArray(v)?v.flatMap(nodes):v?.props?[v,...nodes(v.props.children)]:[];
const label=v=>Array.isArray(v)?v.map(label).join(''):v?.props?label(v.props.children):typeof v==='string'?v:'';
const render=()=>{idx=0;return nodes(form({userId:'A'}))};
const button=(tree,pattern)=>tree.find(v=>v.type==='Pressable'&&pattern.test(label(v)));
const tick=async()=>{for(let i=0;i<12;i++)await Promise.resolve()};
button(render(),/Practicar con Bongo/).props.onPress();
button(render(),/^Bien$/).props.onPress();
render().find(v=>v.type==='TextInput').props.onChangeText('Nota');
const save=button(render(),/^Guardar práctica$/).props.onPress;
save();save();await tick();
assert.equal(submitted.length,1,'double tap blocked before state renders');
assert.ok(render().some(v=>label(v).includes('disk full')));
assert.equal(render().find(v=>v.type==='TextInput').props.editable,false);
failure=false;button(render(),/Reintentar guardado/).props.onPress();await tick();
assert.equal(submitted.length,2);assert.equal(submitted[0],submitted[1],'retry submits exactly the frozen original object');
assert.ok(render().some(v=>label(v).includes('Pendiente de sincronizar')));
console.log('PASS: actual restricted form callbacks, synchronous double-tap lock, frozen retry and honest pending feedback');

