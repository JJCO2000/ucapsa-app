import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';
function load(path, modules={}) {
 const exports={};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{exports,require:name=>{assert.ok(name in modules,name);return modules[name]},Date,Promise,Error,AbortController});
 return exports;
}
const A='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const keyModule=load('src/services/offline/local-storage-keys.ts');
const keys=keyModule.storageKeys;
const complete=load('src/utils/complete-snapshot.utils.ts');
const keyed=load('src/utils/keyed-async.utils.ts');
let account=A, mode='ok', calls=[];
const payments=Array.from({length:1201},(_,i)=>({id:'p'+i,user_id:A,amount:1,concept:'Class',status:'paid',payment_method:'transfer',paid_at:null,period_label:null,notes:null,voided_at:null,registered_by:'private-admin',obligation_id:'c'}));
const obligations=[{id:'c',user_id:A,amount:2000,concept:'Class',cancelled_at:null,period_start:null,period_end:null,due_date:'2020-01-01',currency:'MXN',notes:'Authorized note'}];
const backend={auth:{getSession:async()=>({data:{session:account?{user:{id:account},access_token:'token-'+account}:null}}),getUser:async token=>{assert.equal(token,'token-'+A);return {data:{user:{id:A}}}}},from(table){
 let start=0,end=199,owner,header,single=false,signalAttached=false;
 const builder={select(_fields,options){if(table!=='memberships')assert.equal(options.count,'exact');return builder},eq(k,v){if(k==='user_id')owner=v;return builder},is(){return builder},order(){return builder},range(a,b){start=a;end=b;return builder},limit(){return builder},maybeSingle(){single=true;return builder},abortSignal(signal){assert.ok(!single,'abortSignal must precede maybeSingle');assert.ok(signal instanceof AbortSignal);signalAttached=true;return builder},setHeader(k,v){header=v;return builder},
 then(resolve,reject){calls.push({table,owner,header,start,end,signalAttached});assert.equal(owner,A);assert.equal(header,'Bearer token-'+A);
  let data=table==='payments'?payments:obligations;
  let count=data.length;data=data.slice(start,Math.min(start+73,end+1)); // server row cap
  if(mode==='drift'&&table==='payments'&&start>0)count++;
  if(mode==='foreign'&&table==='payments'&&start===0)data=[{...data[0],user_id:B},...data.slice(1)];
  if(mode==='duplicate'&&table==='payments'&&start>0)data=[payments[0],...data.slice(1)];
  if(mode==='error'&&table==='payments')return Promise.resolve({error:Error('offline')}).then(resolve,reject);
  return Promise.resolve(table==='memberships'?{data:null,error:null}:{data,count,error:null}).then(resolve,reject);
 }};
 return builder;
}};
const transport=load('src/services/payments-read.service.ts',{'../lib/supabase':{supabase:backend},'../utils/complete-snapshot.utils':complete});
const overview=await transport.getMyPaymentOverview(A,new AbortController().signal);
assert.ok(calls.every(call=>call.signalAttached),'every remote query must carry cancellation');
assert.equal(overview.payments.length,1201);assert.equal(overview.outstanding_total,799);assert.equal(overview.overdue_count,1);assert.ok(calls.length>16);
for(const invalid of ['drift','foreign','duplicate','error']){mode=invalid;await assert.rejects(transport.getMyPaymentOverview(A));}
mode='ok';account=B;await assert.rejects(transport.getMyPaymentOverview(A),/Account changed/);account=A;
const routerFactory=load('experiments/offline-powersync/protected-storage-router.ts',{'../../src/services/offline/local-storage-keys':keyModule});
const candidate=load('experiments/offline-powersync/protected-payment-repository.ts',{'../../src/services/offline/local-storage-keys':keyModule,'../../src/utils/keyed-async.utils':keyed});
const raw=new Map([[keys.protectedPaymentOverview(A),'malicious stale plaintext']]),stores=new Map(),revoked=new Set();
function memory(map){return {getItem:async k=>map.get(k)??null,setItem:async(k,v)=>{map.set(k,v)},removeItem:async k=>{map.delete(k)},getAllKeys:async()=>[...map.keys()],multiGet:async keys=>keys.map(k=>[k,map.get(k)??null]),multiRemove:async keys=>keys.forEach(k=>map.delete(k))};}
let diskFails=false;
const router=routerFactory.createProtectedStorageRouter(memory(raw),()=>({openAccount:async access=>{if(revoked.has(access.scope))throw Error('revoked');if(!stores.has(access.scope))stores.set(access.scope,new Map());const store=memory(stores.get(access.scope));return {...store,setItem:async(k,v)=>{if(diskFails)throw Error('disk');await store.setItem(k,v)}}},lock:async()=>{},revoke:async scope=>{revoked.add(scope)}}));
let fetch=async()=>overview, remoteAccount=A, fetches=0;
const repo=candidate.createProtectedPaymentRepository(router,scope=>{fetches++;return fetch(scope)},async scope=>{if(scope!==remoteAccount)throw Error('account changed');});
const access=scope=>({scope,assertCurrent(){}});
await assert.rejects(repo.read(A),/locked/);await assert.rejects(repo.refresh(A),/locked/);assert.equal(fetches,0);
await router.open(access(A),true);
assert.equal(await repo.read(A),null);
await repo.refresh(A);const snapshot=await repo.read(A);assert.equal(snapshot.data.outstanding_total,799);assert.equal(snapshot.data.payments.length,1201);
assert.ok(!stores.get(A).get(keys.protectedPaymentOverview(A)).includes('private-admin'));assert.equal(raw.get(keys.protectedPaymentOverview(A)),'malicious stale plaintext');
const before=fetches;remoteAccount=B;assert.equal((await repo.read(A)).data.outstanding_total,799);assert.equal(fetches,before);
await assert.rejects(repo.refresh(A),/account changed/);remoteAccount=A;
fetch=async()=>({...overview,outstanding_total:0});await assert.rejects(repo.refresh(A),/totals/);assert.equal((await repo.read(A)).data.outstanding_total,799);
fetch=async()=>({...overview,payments:[{...overview.payments[0],user_id:B}]});await assert.rejects(repo.refresh(A),/Invalid protected payment/);
fetch=async()=>({...overview,payments:[],obligations:[],outstanding_total:0,attention_total:0,future_total:0,overdue_count:0});diskFails=true;await assert.rejects(repo.refresh(A),/disk/);diskFails=false;assert.equal((await repo.read(A)).data.outstanding_total,799);
let release;fetch=()=>new Promise(r=>release=r);
const late=repo.refresh(A);while(!release)await Promise.resolve();
await router.lock(A);await router.open(access(A),false);release(overview);await assert.rejects(late,/changed/);
assert.equal((await repo.read(A)).data.outstanding_total,799);
await router.open(access(B),true);await assert.rejects(repo.read(A),/locked/);assert.equal(await repo.read(B),null);
await router.revoke(B);await assert.rejects(repo.read(B),/locked/);
assert.ok(!keyModule.legacyAccountStorageKeyMatcher(A)(keys.protectedPaymentOverview(A)));
console.log('PASS: complete pinned payment transport (>1000 rows), cap, drift, duplicate, foreign account, protected-only history, known absent, no plaintext writes, disk failure, same-account reopen and revocation');
