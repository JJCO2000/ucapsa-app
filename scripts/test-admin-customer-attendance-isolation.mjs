import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source=fs.readFileSync('src/app/admin/customer-attendance.tsx','utf8');
const ast=ts.createSourceFile('customer-attendance.tsx',source,ts.ScriptTarget.ES2022,true,ts.ScriptKind.TSX);
assert.equal(ast.parseDiagnostics.length,0,ast.parseDiagnostics.map(e=>ts.flattenDiagnosticMessageText(e.messageText,' ')).join('; '));
let saveFunction;
function scan(node){
  if(ts.isFunctionDeclaration(node)&&node.name?.text==='saveAttendance')saveFunction=node;
  ts.forEachChild(node,scan);
}
scan(ast);
assert.ok(saveFunction,'Real saveAttendance missing');
const compiled=ts.transpileModule('exports.makeSave=()=>('+saveFunction.getText(ast)+');',{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText;
function deferred(){
  let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
  return {promise,resolve,reject};
}
function record(id='A',enrollmentId='en1'){
  return {profile:{user_id:id},enrollments:[{enrollment:{id:enrollmentId,user_id:id},
    attendances:[{id:'att1',session_id:'session1'}]}]};
}
function harness({userId='A',initialEnrollmentId='en1',editEnrollment=null,blocked=false, canWrite=true}={}){
  const recordKey=userId+':'+initialEnrollmentId;
  const activeRecordKeyRef={current:recordKey},loadRunRef={current:0},saveRunRef={current:0};
  const reads=[],timelines=[],sessions=[],mutations=[],dialogs=[];
  const state={storedRecord:null,loadedForKey:null,schedules:[],sessions:{},
    selectedEnrollmentId:initialEnrollmentId,loading:false,error:'',saving:false,
    modalOpen:true};
  const exports={};
  const selected=editEnrollment??record(userId,initialEnrollmentId).enrollments[0];
  const ctx={
    exports,Error,Set,writeRef:{current:canWrite},context:{isCurrentWrite:()=>canWrite},userId,initialEnrollmentId,recordKey,activeRecordKeyRef,loadRunRef,saveRunRef,
    getAdminCustomerRecord:()=>{const d=deferred();reads.push(d);return d.promise;},
    getProgramScheduleTimeline:()=>{const d=deferred();timelines.push(d);return d.promise;},
    getProgramSessionScheduleMap:()=>{const d=deferred();sessions.push(d);return d.promise;},
    setStoredRecord:v=>state.storedRecord=v,
    setLoadedForKey:v=>state.loadedForKey=v,
    setSchedules:v=>state.schedules=v,
    setSessionScheduleById:v=>state.sessions=v,
    setSelectedEnrollmentId:v=>{state.selectedEnrollmentId=typeof v==='function'?v(state.selectedEnrollmentId):v;},
    setLoading:v=>state.loading=v,
    setError:v=>state.error=v,
    setSaving:v=>state.saving=v,
    setModalOpen:v=>state.modalOpen=v,
    record:blocked?null:record(userId,initialEnrollmentId),
    loading:false,saving:false,error:'',
    edit:{attendance:null,enrollment:selected,date:'2026-10-24',scheduleId:'sch1',notes:''},
    validSchedules:[{id:'sch1'}],
    registerProgramAttendance:args=>{const d=deferred();mutations.push({args,...d});return d.promise;},
    correctProgramAttendance:args=>{const d=deferred();mutations.push({args,...d});return d.promise;},
    showStaffDialog:(...a)=>dialogs.push(a),
    devWarn:()=>{},
    load:async()=>{},
  };
  vm.runInNewContext(compiled,ctx);
  return {save:exports.makeSave(),state,reads,timelines,sessions,
    mutations,dialogs,activeRecordKeyRef,loadRunRef,saveRunRef,recordKey};
}
async function run(){
  for(const settings of [{canWrite:false},{blocked:true}]) {
    const h=harness(settings);await h.save();assert.equal(h.mutations.length,0,'Cached/missing history cannot authorize writes');
  }
  {
    const h=harness({editEnrollment:record('B').enrollments[0]});
    await h.save();assert.equal(h.mutations.length,0,'Cannot write an attendance of another customer');
  }
  {
    const h=harness();const p=h.save();
    assert.equal(h.mutations.length,1);
    assert.equal(h.mutations[0].args.enrollmentId,'en1');
    h.activeRecordKeyRef.current='B:en2';h.saveRunRef.current++;
    h.mutations[0].resolve({});await p;
    assert.equal(h.state.modalOpen,true,'Old save must not close modal belonging to new route');
    assert.equal(h.dialogs.length,0);
  }
  for(const token of [
    'useAdminCustomerDetail(userId)',
    "useVerifiedStaffRead('admin-customer-attendance-context'",
    'record?.enrollments.some(item => item.enrollment.id === initialEnrollmentId)',
    'const saveRunId = ++saveRunRef.current',
    'edit.enrollment.enrollment.user_id !== userId',
    'validSchedules.some((schedule) => schedule.id === edit.scheduleId)',
    'activeRecordKeyRef.current !== boundRecordKey',
    'modalOpen && canWrite && !!record && !loading && !error',
  ])assert.ok(source.includes(token),'Missing attendance isolation contract: '+token);
  console.log('UCAPSA ADMIN ASISTENCIAS: shared dossier, protected editor context, stale writes and disabled cached actions PASS');
}
await run();
