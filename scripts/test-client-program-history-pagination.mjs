import { mockLocalStorage } from './support/mock-local-storage.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, modules={}) {
  const exports={};
  const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(code,{exports,require:name=>{if(name==='./offline/local-storage')return mockLocalStorage(modules['@react-native-async-storage/async-storage']);assert.ok(name in modules,name);return {...modules[name],__esModule:true}},Date,Promise,Error,setTimeout,clearTimeout,AbortController});
  return exports;
}
const owner='A', token='token-A';
const enrollments=Array.from({length:51},(_,i)=>({id:'enr-'+i,user_id:owner,program_id:'p',schedule_id:'s',dog_id:null,created_at:'same'}));
const attendance=Array.from({length:1007},(_,i)=>({id:'att-'+i,enrollment_id:i===1006?'enr-50':'enr-0',attendance_date:'same'}));
const tables={program_enrollments:enrollments,program_attendances:attendance,programs:[{id:'p',code:'comandos',name:'Comandos',required_attendances:4}],profiles:[{id:'profile',user_id:owner}]};
const requests=[];
let mode='normal';
const supabase={
  auth:{getSession:async()=>({data:{session:{user:{id:owner},access_token:token}},error:null})},
  from(table){
    assert.ok(table in tables,table);
    let rows=tables[table], count=false, from=0,to=Infinity, pinned=false, order=[];
    return {
      select(fields,options){count=options?.count==='exact';return this;},
      eq(field,value){rows=rows.filter(r=>r[field]===value);return this;},
      in(field,values){if(table==='program_attendances')assert.ok(values.length<=50);rows=rows.filter(r=>values.includes(r[field]));return this;},
      order(field){order.push(field);return this;},
      range(a,b){from=a;to=b;return this;},
      abortSignal(signal){assert.equal(signal.aborted,false);return this;},
      setHeader(name,value){assert.equal(name,'Authorization');assert.equal(value,'Bearer '+token);pinned=true;return this;},
      then(resolve,reject){
        try {
          assert.ok(pinned,'all client transport must pin account');
          if(count)assert.deepEqual(order,table==='program_enrollments'?['created_at','id']:['attendance_date','id']);
          requests.push({table,from,to,count});
          const page=rows.slice(from,Math.min(to+1,from+73));
          let result={data:page,count:count?rows.length:null,error:null};
          if(table==='program_attendances'&&from>0){
            if(mode==='drift')result.count++;
            if(mode==='duplicate')result.data=[rows[0],...page.slice(1)];
            if(mode==='missing')result.data=[];
            if(mode==='network')result={data:null,count:null,error:Error('network failed')};
          }
          return Promise.resolve(result).then(resolve,reject);
        }catch(error){return Promise.reject(error).then(resolve,reject);}
      },
    };
  },
};
const pages=load('src/utils/complete-snapshot.utils.ts');
const transport=load('src/services/program-history-read.internal.ts',{'../lib/supabase':{supabase},'../utils/complete-snapshot.utils':pages});
const service=load('src/services/program-enrollments.service.ts',{
  '../lib/supabase':{supabase},'./program-history-read.internal':transport,
  './programs.domain':{localTodayKey:()=> 'today',normalizeEnrollment:r=>r},
  './program-schedules.service':{getProgramSchedules:async(date,ids,t)=>{assert.equal(t,token);return [{id:'s'}];}},
  './programs-session.internal':{},
});
const disk=new Map(), storage={getItem:async k=>disk.get(k)??null,setItem:async(k,v)=>disk.set(k,v),removeItem:async k=>disk.delete(k)};
const keyed=load('src/utils/keyed-async.utils.ts'),diag={devWarn(){}};
const cache=load('src/services/client-read-cache.service.ts',{'@react-native-async-storage/async-storage':{default:storage},'../lib/client-diagnostics':diag,'../utils/keyed-async.utils':keyed});
const repo=load('src/services/client-programs.repository.ts',{
  '../lib/supabase':{supabase},'../utils/keyed-async.utils':keyed,'../utils/async.utils':load('src/utils/async.utils.ts'),
  './client-read-cache.service':cache,'./home-cache.service':{mergeHomeCache:async()=>{}},'./programs.service':service,
});
const snapshot=await repo.refreshClientPrograms(owner);
assert.equal(snapshot.data.length,51);
assert.equal(snapshot.data.reduce((n,r)=>n+r.attendances.length,0),1007);
assert.ok(requests.some(r=>r.table==='program_attendances'&&r.from===73),'server cap lower than request size must be followed');
const serialized=JSON.stringify(snapshot);
for(const failure of ['drift','duplicate','missing','network']){
  mode=failure;
  await assert.rejects(repo.refreshClientPrograms(owner),/snapshot|network/);
  assert.equal(JSON.stringify(await repo.readClientPrograms(owner)),serialized,'failed page cannot replace local snapshot');
}
mode='normal';
enrollments.length=0;
const empty=await repo.refreshClientPrograms(owner);
assert.equal(empty.data.length,0,'authoritative empty history is distinct from incomplete page');
console.log('PASS: real client program transport + repository, >1000 attendance rows, bounded filters, server row cap, exact count, drift/duplicate/missing/network failure, atomic local replacement');

const cancellation=new AbortController();
let cancelledPages=0;
await assert.rejects(pages.readCompleteSnapshot(async()=>{
  cancelledPages++;
  cancellation.abort();
  return {data:[{id:'1'}],count:2,error:null};
},cancellation.signal),/cancelled/);
assert.equal(cancelledPages,1,'cancelled synchronization must not request further pages');

