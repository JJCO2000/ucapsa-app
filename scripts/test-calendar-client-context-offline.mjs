import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const path='src/app/(tabs)/calendar.tsx';
const source=fs.readFileSync(path,'utf8');
const parsed=ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
let loader;
function visit(n){
  if(ts.isVariableDeclaration(n)&&n.name.getText(parsed)==='loadClientClassContext')loader=n.initializer.arguments[0].getText(parsed);
  ts.forEachChild(n,visit);
}
visit(parsed);assert.ok(loader);
const code=ts.transpileModule('exports.load = '+loader,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const defer=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject}};
const dog={id:'dog-A',is_active:true,name:'A'},row={enrollment:{id:'enrollment-A',user_id:'A',dog_id:dog.id},program:{code:'puppy'}};
const drain=async()=>{for(let i=0;i<20;i++)await Promise.resolve()};
function harness({cached=true,canSync=true}={}){
  const state={dogs:[],programs:[],plans:[],ready:false,dogsKnown:false,programsKnown:false,get local(){return this.dogsKnown},error:null,dogId:null};
  const remote={dogs:defer(),programs:defer(),plans:defer()};
  const run={current:0},publication={current:0};
  let saved=cached?{data:[row]}:null;
  const exports={};
  vm.runInNewContext(code,{
    exports,Promise,Date,Error,user:{id:'A'},isStaff:false,canSync,clientClassLoadRun:run,clientProgramPublication:publication,introPublication:{current:0},setIntroSavedAt:v=>state.introSavedAt=v,
    setClientClassReady:v=>state.ready=v,setClientClassError:v=>state.error=v,setClientDogsKnown:v=>state.dogsKnown=v,setClientProgramsKnown:v=>state.programsKnown=v,setClientProgramsSavedAt:v=>state.savedAt=v,
    setClientDogs:v=>state.dogs=v,setClientEnrollments:v=>state.programs=v,setIntroPlans:v=>state.plans=v,
    setSelectedClientDogId:fn=>state.dogId=fn(state.dogId),
    clientReadKeys:{dogs:'dogs'},readClientDogs:async()=>cached?{data:[dog]}:null,readClientPrograms:async()=>saved,
    syncClientDogRows:()=>remote.dogs.promise,syncClientPrograms:()=>remote.programs.promise,
    readClientIntroAgenda:async()=>cached?{data:[{user_id:"A",status:"yes"}],saved_at:"date"}:null,syncClientIntroAgenda:()=>remote.plans.promise,todayKey:()=> 'today',toLocalDateKey:()=> 'later',devWarn(){},
  });
  return{load:exports.load,state,remote,run,publication,setSaved:v=>saved=v};
}
{
 const h=harness({canSync:false});await h.load();
 assert.equal(h.state.local,true);assert.equal(h.state.ready,false);assert.equal(h.state.programs[0].enrollment.id,row.enrollment.id);
}
{
 const h=harness(), pending=h.load();await drain();
 assert.equal(h.state.local,true);assert.equal(h.state.ready,false,'cached records do not authorize writes');
 assert.equal(h.state.plans[0].status,'yes');assert.equal(h.state.dogs[0].id,dog.id);assert.equal(h.state.programs[0].enrollment.id,row.enrollment.id);
 h.remote.dogs.reject(Error('offline'));h.remote.programs.reject(Error('offline'));h.remote.plans.reject(Error('offline'));await pending;
 assert.equal(h.state.programs[0].enrollment.id,row.enrollment.id);assert.equal(h.state.ready,false);assert.ok(h.state.error);
}
{
 const h=harness({cached:false}), pending=h.load();await drain();
 assert.equal(h.state.local,false);assert.equal(h.state.ready,false);
 h.remote.dogs.resolve([dog]);h.remote.programs.resolve({data:[{enrollment:{id:'remote-not-committed'}}]});h.remote.plans.resolve([]);
 h.setSaved({data:[row]});await pending;
 assert.equal(h.state.ready,true);assert.equal(h.state.programs[0].enrollment.id,row.enrollment.id,'reads committed source, not remote return');
}
{
 const h=harness(), pending=h.load();await drain();
 h.run.current++;h.remote.dogs.resolve([{id:'late-private',is_active:true}]);h.remote.programs.resolve({data:[]});h.remote.plans.resolve([]);await pending;
 assert.equal(h.state.ready,false);assert.equal(h.state.dogs[0].id,dog.id,'blur/account reset suppresses late results');
}
{
 const h=harness(),pending=h.load();await drain();
 h.remote.dogs.resolve([dog]);h.remote.programs.resolve({data:[row]});h.remote.plans.reject(Error('Unexpected agenda owner'));await pending;
 assert.equal(h.state.ready,false);assert.equal(h.state.plans[0].user_id,"A");
}
for(const token of ['subscribeClientPrograms(user.id','subscribeClientIntroAgenda(user.id','isOfflineDataStale(introSavedAt)','clientClassLoadRun.current += 1','!clientClassReady) return;','clientClassLocalReady && clientDogs.length > 0','const available = clientClassReady',"!rsvp.snapshot ? 'Sin descargar'","rsvp.snapshot && !rsvp.verified","const rsvpAvailable = rsvp.verified","disabled={!rsvpAvailable}"])assert.ok(source.includes(token),token);
assert.ok(!source.includes('getMyProgramEnrollments'),'no bypass of canonical program repository');
console.log('PASS: calendar local class context before network, preserved during failure, verified action gate, canonical commit, missing data, scope and blur');
let saveSource;
function findSave(node) {
  if(ts.isFunctionDeclaration(node)&&node.name?.text==='saveIntroClassChoice') saveSource=node.getText(parsed);
  ts.forEachChild(node,findSave);
}
findSave(parsed);assert.ok(saveSource);
const saveCode=ts.transpileModule(saveSource+'\nexports.save=saveIntroClassChoice;',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
for(const mode of ['confirmed-local-failure','confirmed-reminder-failure','rejected','blur']) {
  const exports={},alerts=[],run={current:0};let calls=0,reminders=0,busy=false,ready=true;
  vm.runInNewContext(saveCode,{exports,user:{id:'A'},selectedClientDogId:'dog-A',classActionBusy:false,clientClassReady:true,
    clientClassLoadRun:run,setClassActionBusy:v=>busy=v,setClientClassReady:v=>ready=v,
    saveClientIntroAgenda:async()=>{calls++;if(mode==='rejected')throw Error('rejected');if(mode==='blur')run.current++;return mode==='confirmed-local-failure'?null:{data:[]}},
    syncIntroAgendaLocalReminder:async()=>{reminders++;throw Error('reminder failure')},Alert:{alert:(...args)=>alerts.push(args)},devWarn(){},Error});
  await exports.save('2026-12-19','planned');assert.equal(calls,1);assert.equal(busy,false);
  if(mode==='confirmed-local-failure'){assert.equal(ready,false);assert.equal(reminders,0);assert.equal(alerts[0][0],'Respuesta guardada en UCAPSA');}
  if(mode==='confirmed-reminder-failure'){assert.equal(reminders,1);assert.equal(alerts[0][0],'Respuesta guardada en UCAPSA');}
  if(mode==='rejected')assert.equal(alerts[0][0],'No se pudo confirmar');
  if(mode==='blur'){assert.equal(reminders,0);assert.equal(alerts.length,0);}
}
console.log('PASS: agenda receipt vs local/notification failure, rejected write, and blur');
