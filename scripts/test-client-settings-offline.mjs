import { mockLocalStorage } from './support/mock-local-storage.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(path, modules, globals={}) {
  const exports={};
  const js=ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  vm.runInNewContext(js,{exports,Promise,Date,Error,Map,Set,JSON,require:n=>{if(n==='./offline/local-storage')return mockLocalStorage(modules['@react-native-async-storage/async-storage']);assert.ok(n in modules,n);return modules[n];},...globals});
  return exports;
}
const diag={devWarn(){}}, disk=new Map();
let failDisk=false, account='A', remoteCalls=0, response=null, gate=null;
const storage={getItem:async k=>disk.get(k)??null,setItem:async(k,v)=>{if(failDisk)throw Error('disk');disk.set(k,v);},
  getAllKeys:async()=>[...disk.keys()],multiRemove:async keys=>keys.forEach(k=>disk.delete(k)),removeItem:async k=>disk.delete(k)};
const keyed=load('src/utils/keyed-async.utils.ts',{});
const cache=load('src/services/client-read-cache.service.ts',{'@react-native-async-storage/async-storage':storage,'../lib/client-diagnostics':diag,'../utils/keyed-async.utils':keyed});
const repo=load('src/services/client-deletion-status.repository.ts',{
  '../lib/supabase':{supabase:{auth:{getSession:async()=>({data:{session:{user:{id:account}}}})}}},
  '../utils/keyed-async.utils':keyed,'./client-read-cache.service':cache,
  './account-deletion.service':{getMyAccountDeletionRequest:async id=>{assert.equal(id,'A');remoteCalls++;if(gate)await gate;return response;}}
});
const request={user_id:'A',status:'blocked',retention_until:'2027-01-01',resolution_note:'Visible to owner',internal_id:'secret'};
assert.equal(await repo.readClientDeletionStatus('A'),null);
let notifications=[];
const stop=repo.subscribeClientDeletionStatus('A',snapshot=>notifications.push(snapshot));
response=request;
let snapshot=await repo.syncClientDeletionStatus('A');
assert.equal(snapshot.data.status,'blocked');assert.equal(snapshot.data.internal_id,undefined);
assert.equal(notifications.length,1);
assert.equal((await repo.readClientDeletionStatus('A')).data.status,'blocked');
assert.equal(await repo.readClientDeletionStatus('B'),null);
response=null;failDisk=true;
await assert.rejects(repo.syncClientDeletionStatus('A'),/disk/);
assert.equal((await repo.readClientDeletionStatus('A')).data.status,'blocked');assert.equal(notifications.length,1);
failDisk=false;response={...request,user_id:'B'};
await assert.rejects(repo.syncClientDeletionStatus('A'),/Account changed/);
response=null;
const before=remoteCalls;
await Promise.all([repo.syncClientDeletionStatus('A'),repo.syncClientDeletionStatus('A')]);
assert.equal(remoteCalls,before+1);
assert.equal((await repo.readClientDeletionStatus('A')).data,null,'known empty distinct from missing');
let release;gate=new Promise(r=>release=r);response=request;
const pending=repo.syncClientDeletionStatus('A');await Promise.resolve();
await cache.clearClientReadCache('A');release();
await assert.rejects(pending,/invalidated/);
assert.equal(await repo.readClientDeletionStatus('A'),null);stop();

// Exercise real observation hook: render scope changes, commit before disk
// hydration, ignore obsolete disk and unsubscribed account callback.
let state=null, ref=null, cleanup=null, effect, listener, pendingRead;
const react={
  useState:()=>[state,v=>{state=v;}],
  useRef:value=>ref??(ref={current:value}),
  useEffect:fn=>{effect=fn;},
};
const hook=load('src/hooks/useCommittedClientResource.ts',{
  react,'../lib/client-diagnostics':diag,'../services/client-read-cache.service':cache,
}).useCommittedClientResource;
const read=()=>new Promise(r=>{pendingRead=r;});
const subscribe=(_id,fn)=>{listener=fn;return ()=>{};};
let result=hook('A',read,subscribe);assert.equal(result.ready,false);
cleanup=effect();const oldRead=pendingRead, oldListener=listener;
listener({scope:'A',data:'new'});oldRead({scope:'A',data:'old'});
await Promise.resolve();result=hook('A',read,subscribe);assert.equal(result.snapshot.data,'new');
result=hook('B',read,subscribe);assert.equal(result.snapshot,null);
oldListener({scope:'A',data:'late'});assert.equal(hook('B',read,subscribe).snapshot,null);
cleanup();cleanup=effect();listener({scope:'B',data:null});assert.equal(hook('B',read,subscribe).snapshot.data,null);cleanup();
const screen=fs.readFileSync('src/app/account-settings.tsx','utf8');
assert.ok(screen.includes('key={user?.id'));
assert.ok(screen.includes('!localReadOnly && !isOfflineFallback && !usingCachedProfile'));
assert.ok(screen.includes('!deletionVerified || !canPerformRemoteAction()'));
assert.ok(screen.includes('if (editing) return;'));
assert.ok(screen.includes('isOfflineDataStale(lastProfileSyncAt)'));
console.log('PASS: account settings local membership/status observation, known empty, strict persistence, coalescence, logout, late/foreign isolation; remote action and draft guards');


// Run the physical-navigation regression without changing the APK's fingerprinted package scripts.
await import('./test-account-settings-navigation.mjs');
