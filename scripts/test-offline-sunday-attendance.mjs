import { mockLocalStorage } from './support/mock-local-storage.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const A='customer-a', B='customer-b';
const disk = new Map();
let failingDisk=false, account=null, online=false, dropAnswer=false, rejectOld=false, sends=0;
const accepted = new Map();
const storage = {
  getItem:async key=>disk.get(key)??null,
  setItem:async (key,value)=>{ if(failingDisk) throw Error('disk full'); disk.set(key,value); },
  removeItem:async key=>disk.delete(key),
};
function load(file, modules={}) {
  const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const exports={};
  vm.runInNewContext(code,{exports,require:name=>{if(name==='./offline/local-storage')return mockLocalStorage(modules['@react-native-async-storage/async-storage']);assert.ok(name in modules, name);return {...modules[name],__esModule:true}},Date,Promise,Error,setTimeout,clearTimeout,AbortController,setInterval:()=>0,clearInterval:()=>{}});
  return exports;
}
const keyed=load('src/utils/keyed-async.utils.ts');
const asyncUtils=load('src/utils/async.utils.ts');
const ids=load('src/utils/offline-id.utils.ts',{'expo-constants':{default:{sessionId:'synthetic-device'}}});
const diag={devWarn(){}};
function reopen() {
  return load('src/services/attendance-outbox.service.ts',{
    '@react-native-async-storage/async-storage':{default:storage},
    '../lib/client-diagnostics':diag,'../utils/async.utils':asyncUtils,
    '../utils/keyed-async.utils':keyed,'../utils/offline-id.utils':ids,
  });
}
const backend={
  auth:{getSession:async()=>({data:{session:account?{user:{id:account},access_token:account}:null},error:null})},
  rpc(name,args) {
    return {setHeader(header,value){
      assert.equal(header,'Authorization'); assert.equal(value,'Bearer '+A);
      return Promise.resolve().then(()=>{
        sends++;
        assert.ok(disk.get('ucapsa:attendance-outbox:v1:'+A)?.includes(args.p_client_event_id),'persist before send');
        if(!online) throw Error('network error');
        if(rejectOld) return {data:[{result:'offline_capture_too_old',message:'Revisión UCAPSA'}]};
        const id=args.p_client_event_id;
        const duplicate=accepted.has(id);
        if(!duplicate) accepted.set(id,{name,args});
        if(dropAnswer) {dropAnswer=false;throw Error('network error');}
        return {data:[{result:duplicate?'already_registered':'registered',message:'Confirmada'}]};
      });
    }};
  },
};
const visits=load('src/services/member-visits.service.ts',{'../lib/supabase':{supabase:backend},'../utils/complete-snapshot.utils':load('src/utils/complete-snapshot.utils.ts')});
function syncFor(outbox) {
  return load('src/services/attendance-sync.service.ts',{
    '../lib/client-diagnostics':diag,'../lib/supabase':{supabase:backend},
    '../utils/async.utils':asyncUtils,'../utils/keyed-async.utils':keyed,
    './attendance-outbox.service':outbox,'./member-visits.service':visits,
  });
}
let outbox=reopen(), sync=syncFor(outbox);
// Exercise the actual shared camera component, not a separate capture function.
let index=0, dirty=true, tree, stateSlots=[], refs=[], effects=[];
const equal=(x,y)=>x&&y&&x.length===y.length&&x.every((a,i)=>Object.is(a,y[i]));
const jsx=(type,props)=>({type,props});
const react={
  useState(value){const i=index++;if(!(i in stateSlots))stateSlots[i]=typeof value==='function'?value():value;return [stateSlots[i],next=>{const v=typeof next==='function'?next(stateSlots[i]):next;if(!Object.is(v,stateSlots[i])){stateSlots[i]=v;dirty=true}}]},
  useRef(v){const i=index++;return refs[i]??(refs[i]={current:v})},
  useMemo(fn){index++;return fn()},
  useCallback(fn,deps){const i=index++;const prev=stateSlots[i];if(!prev||!equal(prev.deps,deps))stateSlots[i]={fn,deps};return stateSlots[i].fn},
  useEffect(fn,deps){const i=index++;const prev=effects[i];if(!prev||!equal(prev.deps,deps))effects[i]={fn,deps,cleanup:prev?.cleanup,pending:true}},
};
const user={id:A};
const row={enrollment:{id:'dog-card',user_id:A,status:'active',access_mode:'card',program_level:'principiante'},program:{code:'comandos',required_attendances:6},attendances:[]};
const qrDomain=load('src/services/programs.domain.ts');
const camera='CameraView', format={key:'client'};
const failNetwork=()=>{throw Error('restricted scanner made a remote call')};
const scanner=load('src/components/attendance/AttendanceScanner.tsx',{
  'react':react,'react/jsx-runtime':{jsx,jsxs:jsx},
  'react-native':{ActivityIndicator:'ActivityIndicator',Animated:{Value:class {setValue(){}}},Pressable:'Pressable',Text:'Text',View:'View',StyleSheet:{create:x=>x,absoluteFill:{}}},
  '@expo/vector-icons/MaterialCommunityIcons':{default:'MC'},'@expo/vector-icons/MaterialIcons':{default:'MI'},
  'expo-camera':{CameraView:camera,useCameraPermissions:()=>[{granted:true},()=>{}]},
  '../ui/KeyboardAwareScreen':{KeyboardAwareScreen:'Screen'},
  '../../constants/brand':{ucapsaBrand:{colors:{}},withAlpha:()=>''},
  '../../constants/ucapsaFormats':{resolveUcapsaFormat:()=>format},
  '../../lib/client-diagnostics':diag,
  '../../hooks/useSession':{useSession:()=>({user,role:'member',isAdmin:false,loading:true,localReadOnly:true,isOfflineFallback:true,usingCachedProfile:true})},
  '../../services/attendance-outbox.service':outbox,
  '../../services/client-offline-sync.service':{runAttendanceSyncWork:failNetwork},
  '../../services/client-programs.repository':{refreshClientProgramRows:failNetwork},
  '../../services/attendance-sync.service':{flushPendingAttendanceOperations:failNetwork,syncAttendanceOperation:failNetwork,confirmPendingClassAttendance:failNetwork},
  '../../services/client-read-cache.service':{clientReadKeys:{programs:'programs',membership:'membership'},subscribeClientResource:()=>()=>{},readClientResource:async (_,key)=>({data:key==='programs'?[row]:{status:'active'}})},
  '../../services/memberships.service':{getMyMembership:failNetwork},
  '../../services/programs.service':{...qrDomain,getMyProgramEnrollments:failNetwork,getProgramEnrollmentDogName:()=> 'Perro',getProgramLevelLabel:()=> 'Básico'},
  '../../utils/async.utils':asyncUtils,
}).AttendanceScanner;
const drain=async()=>{for(let n=0;n<30;n++)await Promise.resolve()};
async function render(){for(let n=0;n<25;n++){if(dirty){dirty=false;index=0;tree=scanner({screenFocused:true,onBack(){}});for(const effect of effects){if(effect?.pending){effect.pending=false;effect.cleanup?.();effect.cleanup=effect.fn()}}}await drain();if(!dirty)break;}return tree;}
const flatten=node=>node==null?[]:Array.isArray(node)?node.flatMap(flatten):typeof node==='object'?[node,...flatten(node.props?.children)]:[node];
await render();
const barcode=flatten(tree).find(n=>n.type===camera);
assert.ok(barcode,'camera mounts before Auth and without remote reads');
barcode.props.onBarcodeScanned({data:'ucapsa-attendance:comandos:official-qr'});
await drain();await render();
assert.ok(flatten(tree).includes('Registro guardado sin conexión'));
let queued=await outbox.readAttendanceOutboxStrict(A);
assert.equal(queued.length,2,'class plus member visit');
assert.equal(sends,0);
const capture=queued[0];
assert.equal((await outbox.queueClassAttendance({userId:A,token:'official-qr',enrollmentId:row.enrollment.id})).id,capture.id,'double scan coalesced');
outbox=reopen();sync=syncFor(outbox);
let observedA=0, observedB=0, lastOutbox;
const unsubscribeA=outbox.subscribeAttendanceOutbox(A,items=>{observedA++;lastOutbox=items});
const unsubscribeB=outbox.subscribeAttendanceOutbox(B,()=>{observedB++});
assert.equal((await outbox.readAttendanceOutboxStrict(A)).length,2,'restart preserves captures');
assert.equal((await outbox.readAttendanceOutboxStrict(B)).length,0);
account=B;online=true;
await sync.flushPendingAttendanceOperations(A);
assert.equal(sends,0,'wrong account cannot submit either operation');
account=A;online=false;
await sync.flushPendingAttendanceOperations(A);
assert.equal((await outbox.readAttendanceOutboxStrict(A)).length,2);
online=true;dropAnswer=true;
await sync.flushPendingAttendanceOperations(A);
assert.equal(accepted.size,1,'server accepted first despite lost reply');
assert.equal((await outbox.readAttendanceOutboxStrict(A)).length,2);
await Promise.all([sync.flushPendingAttendanceOperations(A),sync.flushPendingAttendanceOperations(A)]);
assert.equal(accepted.size,2,'exactly one server record per class/visit');
assert.equal((await outbox.readAttendanceOutboxStrict(A)).length,0);
assert.equal(lastOutbox.length,0, 'observer receives queue removal after durable sync');
assert.equal((await reopen().readAttendanceRefreshIds(A)).length,2,'restart preserves read repair intent after server ack');
assert.equal((await outbox.readAttendanceRefreshIds(B)).length,0);
assert.equal(observedB,0, 'other accounts do not receive changes');
assert.equal(accepted.get(capture.id).args.p_captured_at,capture.capturedAt);
const old=await outbox.queueClassAttendance({userId:A,token:'qr',enrollmentId:'old-card'});
rejectOld=true;await sync.flushPendingAttendanceOperations(A);
assert.equal((await outbox.readAttendanceOutboxStrict(A))[0].state,'rejected');
assert.equal((await outbox.readAttendanceOutboxStrict(A))[0].id,old.id);
const changesBeforeDiskFailure=observedA;
failingDisk=true;
await assert.rejects(outbox.queueClassAttendance({userId:A,token:'qr',enrollmentId:'other-card'}),/no se pudo guardar/i);
assert.equal((await outbox.readAttendanceOutboxStrict(A)).length,1);
assert.equal(observedA,changesBeforeDiskFailure,'no event on failed persistence');
unsubscribeA();unsubscribeB();
failingDisk=false;
const cache=load('src/services/client-read-cache.service.ts',{'@react-native-async-storage/async-storage':{default:storage},'../lib/client-diagnostics':diag,'../utils/keyed-async.utils':load('src/utils/keyed-async.utils.ts')});
let updated,otherEvents=0;
const stopCache=cache.subscribeClientResource(A,cache.clientReadKeys.programs,data=>{updated=data});
const stopOther=cache.subscribeClientResource(B,cache.clientReadKeys.programs,()=>{otherEvents++});
await cache.writeClientResource(A,cache.clientReadKeys.programs,[{confirmed:1}]);
assert.equal(updated[0].confirmed,1);assert.equal(otherEvents,0);
failingDisk=true;await cache.writeClientResource(A,cache.clientReadKeys.programs,[{confirmed:2}]);
assert.equal(updated[0].confirmed,1,'no speculative update when disk fails');
stopCache();stopOther();
console.log('PASS: restricted native camera, class + visit, immediate local feedback, disk/restart, double scan, account isolation, lost ack/replay, preserved rejection and failed disk');

// Exercise the actual coordinator with real persistence and simulated remote reads.
let failRead = true, repairReads = 0, failPractice = true, exposePending = 1;
let addDuringRepair = false, lateId = 'later-ack';
const dummy = {};
let announcementsReads=0, warmReadFails=false;
const programRepository = load('src/services/client-programs.repository.ts', {
  '../lib/supabase':{supabase:backend},'../utils/async.utils':asyncUtils,'../utils/keyed-async.utils':keyed,
  './client-read-cache.service':{...cache,sanitizeProgramRowsForCache:rows=>rows},
  './home-cache.service':{mergeHomeCache:async()=>{if(failingDisk)throw Error('disk full')}},
  './programs.service':{getProgramEnrollmentsForUser:async (id,token)=>{assert.equal(id,A);assert.equal(token,A);return []}},
});
const coordinator = load('src/services/client-offline-sync.service.ts', {
  './client-deletion-status.repository':{syncClientDeletionStatus:async()=>{}},
  './client-dog-details.repository':{syncClientDogDetails:async()=>{}}, './local-dog-photos.service':{syncLocalDogPhoto:async()=>null,pruneLocalDogPhotos:async()=>{}},
  './client-achievements.repository':{syncClientAchievements:async()=>({data:{definitions:[],awards:[]}})},
  '../lib/client-diagnostics': diag, '../lib/supabase':{supabase:backend},
  '../utils/keyed-async.utils':keyed, './attendance-outbox.service':outbox,
  './attendance-sync.service':sync, './practice-outbox.service':{readPendingPracticeSessionsStrict:async()=>failPractice?[{state:'pending'}]:[]},
  './client-programs.repository':programRepository,
  './client-announcements.repository':{syncClientAnnouncements:async id=>{announcementsReads++;if(warmReadFails)throw Error('offline');return cache.writeClientResource(id,cache.clientReadKeys.announcementFeed,[],true)}}, './client-activity.service':{getMyMemberVisits:async (id,strict=true,token)=>{
    assert.equal(id,A);assert.equal(strict,true);assert.ok(token===A||token===undefined);
    if(failRead)throw Error('remote read failed');
    repairReads++;
    if(addDuringRepair) {addDuringRepair=false;await outbox.acknowledgeAttendanceOperation(A,lateId);}
  }},
  './client-competition.service':{refreshMyCompetitionAccount:async()=>({data:{seasons:[],dogs:[]}})}, './client-read-cache.service':{...cache,sanitizeProgramRowsForCache:rows=>rows},
  './client-rsvp-warm.service':{warmNextClientClassRsvps:async()=>{}}, './client-intro-agenda.repository':{syncClientIntroAgenda:async()=>({data:[]})}, './client-dogs.repository':{syncClientDogRows:async()=>[]}, './client-calendar.repository':{syncClientCalendar:async()=>({data:{events:[],cancellations:[]}})}, './client-class-schedules.repository':{syncClientClassSchedules:async()=>({data:{programs:[],schedules:[],cancellations:[]}})},
  './home-cache.service':{createHomeCacheSource:data=>({data}),mergeHomeCache:async()=>{if(failingDisk)throw Error('disk full')}},
  './memberships.service':{getMyMembership:async()=>null},'./payments.service':{getMyPaymentOverview:async()=>({})},
  './practice.service':{flushPendingPracticeSessions:async()=>0,getMyPracticeActivity:async()=>({source:'remote'})},
  './value-exposure-outbox.service':{flushPendingValueExposures:async()=>({pending:exposePending})},
  './programs.service':{getPrograms:async()=>[],getProgramScheduleTimeline:async()=>[],getProgramClassCancellations:async()=>[]},
});
account=A;failingDisk=false;
let result=await coordinator.flushPendingClientWrites(A);
assert.equal(result.attendanceOutbox,false,'failed projection must not report success');
assert.equal(result.practiceOutbox,false,'pending practice must not report success');
assert.equal(result.valueExposureOutbox,false,'pending exposure must not report success');
assert.equal((await outbox.readAttendanceRefreshIds(A)).length,2);
failRead=false;failingDisk=true;
result=await coordinator.flushPendingClientWrites(A);
assert.equal(result.attendanceOutbox,false,'failed disk must not clear repair marker');
assert.equal((await outbox.readAttendanceRefreshIds(A)).length,2);
failingDisk=false;failPractice=false;exposePending=0;
account=B;
assert.equal(await coordinator.refreshAttendanceReads(A),false,'wrong account cannot repair');
assert.equal(await coordinator.runAttendanceSyncWork(A),'awaiting_account','wrong account is not a retry loop');
account=A;addDuringRepair=true;
const readsBefore=repairReads;
const [first,second]=await Promise.all([coordinator.flushPendingClientWrites(A),coordinator.flushPendingClientWrites(A)]);
assert.equal(first,second,'concurrent startup and foreground share one flight');
assert.equal(repairReads,readsBefore+1);
assert.equal(first.attendanceOutbox,false,'new acknowledgement during repair remains pending');
assert.equal((await outbox.readAttendanceRefreshIds(A))[0],lateId);
assert.equal((await coordinator.flushPendingClientWrites(A)).attendanceOutbox,true);
assert.equal((await outbox.readAttendanceRefreshIds(A)).length,0);
account=null;const idleSends=sends;assert.equal(await coordinator.runAttendanceSyncWork(A),'success','no pending work needs no session');assert.equal(sends,idleSends);
assert.equal((await outbox.readAttendanceOutboxStrict(A))[0].state,'rejected','repair must not remove business review');
console.log('PASS: durable read repair, failed reads/disk, account guard, single flight, concurrent ack and precise queue status');

// The lifecycle worker refreshes reads even when every outbox is already empty.
account=A;const [warm1,warm2]=await Promise.all([coordinator.warmClientOfflineData(A),coordinator.warmClientOfflineData(A)]);
assert.equal(warm1,warm2,'concurrent lifecycle events share one read refresh');
assert.equal(warm1.announcements,true);assert.equal(warm1.calendar,true);assert.equal(warm1.programs,true);assert.equal(warm1.attendanceWork,'success');
assert.equal(announcementsReads,1);
warmReadFails=true;
const failedWarm=await coordinator.warmClientOfflineData(A);
assert.equal(failedWarm.announcements,false);assert.equal(failedWarm.programs,true);
assert.ok(await cache.readClientResource(A,cache.clientReadKeys.announcementFeed),'last local copy survives read failure');
account=B;
const mismatch=await coordinator.warmClientOfflineData(A);
assert.equal(mismatch.attendanceWork,'awaiting_account');assert.equal(announcementsReads,2);
console.log('PASS: lifecycle reads update with empty outbox, coalesced work, partial failure preserves local snapshot, account guard');


