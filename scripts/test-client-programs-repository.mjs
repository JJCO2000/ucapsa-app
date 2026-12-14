import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, modules={}) {
  const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const exports={};
  vm.runInNewContext(code,{exports,require:name=>{assert.ok(name in modules,name);return {...modules[name],__esModule:true}},Date,Promise,Error,setTimeout,clearTimeout});
  return exports;
}
const disk=new Map();
let diskFails=false, homeFails=false, account='A', calls=0, nextReads=[];
const storage={
  getItem:async key=>disk.get(key)??null,
  setItem:async(key,value)=>{if(diskFails)throw Error('disk failed');disk.set(key,value);},
  removeItem:async key=>disk.delete(key),
};
const diag={devWarn(){}};
const cache=load('src/services/client-read-cache.service.ts',{'@react-native-async-storage/async-storage':{default:storage},'../lib/client-diagnostics':diag});
const keyed=load('src/utils/keyed-async.utils.ts');
const asynchronous=load('src/utils/async.utils.ts');
const supabase={auth:{getSession:async()=>({data:{session:account?{user:{id:account},access_token:'token-'+account}:null},error:null})}};
const projections=[];
const repository=load('src/services/client-programs.repository.ts',{
  '../lib/supabase':{supabase},'../utils/keyed-async.utils':keyed,'../utils/async.utils':asynchronous,
  './client-read-cache.service':cache,
  './home-cache.service':{mergeHomeCache:async(id,updates,strict)=>{assert.equal(id,'A');assert.equal(strict,true);if(homeFails)throw Error('home failed');projections.push(updates.programs);}},
  './programs.service':{getProgramEnrollmentsForUser:async(id,token)=>{assert.equal(id,'A');assert.equal(token,'token-A');calls++;const fn=nextReads.shift();assert.ok(fn,'unexpected request');return fn();}},
});
const events=[],other=[];
const unsubscribe=repository.subscribeClientPrograms('A',x=>events.push(x));
const stopB=repository.subscribeClientPrograms('B',x=>other.push(x));
const row=(count,owner='A')=>({enrollment:{id:'card',user_id:owner,status:'active',dog_name:'Perro',qr_token:'SECRET',notes:'private'},program:{code:'comandos',name:'Comandos',required_attendances:4},schedule:{},profile:{email:'private',phone:'private'},attendances:Array.from({length:count},(_,i)=>({id:'att-'+i,notes:'private'}))});
const drain=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
assert.equal(await repository.readClientPrograms('A'),null);
nextReads.push(async()=>[row(1)]);
await repository.refreshClientPrograms('A');
assert.equal(events[0].data[0].attendances.length,1);
assert.equal(events[0].data[0].enrollment.qr_token,'');
assert.equal(events[0].data[0].attendances[0].notes,null);
assert.equal(projections[0].saved_at,events[0].saved_at);
assert.equal(other.length,0);
diskFails=true;nextReads.push(async()=>[row(2)]);
await assert.rejects(repository.refreshClientPrograms('A'),/disk failed/);
assert.equal(events.length,1);assert.equal((await repository.readClientPrograms('A')).data[0].attendances.length,1);
diskFails=false;
let resolveOld;nextReads.push(()=>new Promise(resolve=>{resolveOld=resolve;}),async()=>[row(2)]);
const old=repository.refreshClientPrograms('A');await drain();
const repair=repository.refreshClientPrograms('A');await drain();
assert.equal(calls,3,'repair must not join or overtake an earlier fetch');
resolveOld([row(1)]);await Promise.all([old,repair]);
assert.equal((await repository.readClientPrograms('A')).data[0].attendances.length,2);
assert.equal(projections.at(-1).data[0].attendances_count,2);
let resolveSwitch;nextReads.push(()=>new Promise(resolve=>{resolveSwitch=resolve;}));
const switched=repository.refreshClientPrograms('A');await drain();account='B';
resolveSwitch([]);await assert.rejects(switched,/account changed/);
assert.equal((await repository.readClientPrograms('A')).data[0].attendances.length,2);
assert.equal(await repository.readClientPrograms('B'),null);
account='A';nextReads.push(async()=>[row(7,'B')]);
await assert.rejects(repository.refreshClientPrograms('A'),/Unexpected program owner/);
assert.equal((await repository.readClientPrograms('A')).data[0].attendances.length,2);
homeFails=true;nextReads.push(async()=>[row(3)]);
await assert.rejects(repository.refreshClientPrograms('A'),/home failed/);
assert.equal((await repository.readClientPrograms('A')).data[0].attendances.length,3,'confirmed local data remains readable if projection fails');
homeFails=false;nextReads.push(async()=>[]);
await repository.refreshClientPrograms('A');
assert.equal((await repository.readClientPrograms('A')).data.length,0,'authoritative empty snapshot replaces earlier history');
unsubscribe();stopB();assert.equal(other.length,0);
// Guard against another screen adding a writer to the shared canonical key.
const files=fs.readdirSync('src',{recursive:true});
for(const file of files.filter(f=>/\.tsx?$/.test(f)&&!f.includes('client-programs.repository.ts'))) {
 const source=fs.readFileSync('src/'+file,'utf8');
 assert.ok(!/writeClientResource\s*\([\s\S]{0,100}?clientReadKeys\.programs\s*,/.test(source),file+' bypasses canonical programs repository');
}
console.log('PASS: program repository single writer, committed observations, stale read/reconciliation order, account scope, sanitization, disk and Home failure');
