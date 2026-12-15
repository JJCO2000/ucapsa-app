import { mockLocalStorage } from './support/mock-local-storage.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const source=fs.readFileSync('src/screens/home/HomeExperienceScreen.tsx','utf8');
const ast=ts.createSourceFile('home.tsx',source,ts.ScriptTarget.ES2022,true,ts.ScriptKind.TSX);
let load;
function visit(node){if(ts.isVariableDeclaration(node)&&node.name.getText(ast)==='load')load=node.initializer.arguments[0];ts.forEachChild(node,visit);}
visit(ast);assert.ok(load);
const code=ts.transpileModule('exports.load='+load.getText(ast),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const defer=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject};};
const ticks=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
const snapshot=(id='A',label='saved')=>({userId:id,sourceStatus:{programs:'ok'},label});
function harness({canSync=false,cached=true}={}){
 const data={snapshot:null,loading:true,state:'idle',scope:null,practice:null,savedAt:null};
 const remote=defer(),commit=defer(),calls=[]; const activeScope={current:'A'};
 const exports={};
 vm.runInNewContext(code,{exports,Promise,Object,Boolean,isStaff:false,user:{id:'A'},canSync,activeScope,getClientCacheGeneration:()=>0,
  loadRunRef:{current:0},cacheScopeRef:{current:null},announcementPublication:{current:0},
  DEFAULT_PRACTICE_TARGET_DAYS:[1,2,3],DEFAULT_READ_TIMEOUT_MS:1000,
  readClientAnnouncements:async()=>null,readPublicAnnouncements:async()=>null,
  readCustomerValueSnapshotCache:async()=>cached?{snapshot:snapshot(),savedAt:'2020-01-01'}:null,
  getCachedMyPracticeActivity:async()=>({entries:[]}),getPracticeTargetDays:async()=>[],
  syncClientAnnouncements:async()=>{calls.push('announcements');return null;},
  getMyCustomerValueSnapshot:()=>{calls.push('summary');return remote.promise;},
  getMyPracticeActivity:async()=>{calls.push('practice');return {source:'remote'};},
  withOperationTimeout:p=>p,mergeCustomerValueSnapshotWithCache:r=>r,
  writeCustomerValueSnapshotCache:()=>{calls.push('persist');return commit.promise;},
  setSnapshot:v=>data.snapshot=v,setSnapshotState:v=>data.state=typeof v==='function'?v(data.state):v,
  setLoading:v=>data.loading=v,setLoadedForScope:v=>data.scope=v,setSummarySavedAt:v=>data.savedAt=v,
  setPractice:v=>data.practice=v,setTargetDays(){},setAnnouncementSnapshot(){},setSelectedAnnouncement(){},
 });
 return {data,remote,commit,calls,activeScope,load:exports.load};
}
let h=harness();await h.load();assert.equal(h.data.snapshot.label,'saved');assert.equal(h.data.loading,false);assert.equal(h.data.scope,'A');assert.equal(h.calls.length,0);
h=harness({cached:false});await h.load();assert.equal(h.data.snapshot,null);assert.equal(h.data.loading,false);assert.equal(h.data.state,'error');assert.equal(h.calls.length,0);
h=harness({canSync:true});let pending=h.load();await ticks();assert.equal(h.data.snapshot.label,'saved');assert.equal(h.data.loading,false);h.remote.resolve(snapshot('A','new'));await ticks();assert.equal(h.data.snapshot.label,'saved');assert.ok(h.calls.includes('persist'));h.commit.resolve({snapshot:snapshot('A','committed'),savedAt:'today'});await pending;assert.equal(h.data.snapshot.label,'committed');
h=harness({canSync:true});pending=h.load();await ticks();h.remote.resolve(snapshot('A','not persisted'));await ticks();h.commit.resolve(null);await pending;assert.equal(h.data.snapshot.label,'saved');
h=harness({canSync:true});pending=h.load();await ticks();h.activeScope.current='B';h.remote.resolve(snapshot('A','late'));await pending;assert.equal(h.calls.includes('persist'),false);
h=harness({canSync:true});pending=h.load();await ticks();h.remote.resolve(snapshot('B','foreign'));await pending;assert.equal(h.calls.includes('persist'),false);assert.equal(h.data.snapshot.label,'saved');
h=harness({canSync:true,cached:false});pending=h.load();await ticks();
h.remote.resolve({...snapshot('A','partial'),sourceStatus:{programs:'error'}});await pending;
assert.equal(h.calls.includes('persist'),false);assert.equal(h.data.snapshot,null);assert.equal(h.data.state,'error');
assert.ok(source.includes('scopeReady && storedSnapshot?.userId === user?.id'));
console.log('PASS: original Home local identity, missing data without network wait, saved summary before remote, commit-before-display, storage failure and late/foreign account isolation');

// Real persistence contract (with simulated disk): legacy read, strict write,
// freshness timestamp, and removal through the shared cache generation boundary.
function moduleFrom(path,modules) {
 const exports={};const js=ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 vm.runInNewContext(js,{exports,Promise,Date,Error,Map,Set,JSON,require:n=>{if(n==='./offline/local-storage')return mockLocalStorage(modules['@react-native-async-storage/async-storage']);assert.ok(n in modules,n);return modules[n];}});return exports;
}
const disk=new Map(),diag={devWarn(){}};let failDisk=false;
const storage={getItem:async k=>disk.get(k)??null,setItem:async(k,v)=>{if(failDisk)throw Error('disk failure');disk.set(k,v);},getAllKeys:async()=>[...disk.keys()],multiRemove:async keys=>keys.forEach(k=>disk.delete(k)),removeItem:async k=>disk.delete(k)};
const cache=moduleFrom('src/services/client-read-cache.service.ts',{'@react-native-async-storage/async-storage':storage,'../lib/client-diagnostics':diag,'../utils/keyed-async.utils':moduleFrom('src/utils/keyed-async.utils.ts',{})});
const homeCache=moduleFrom('src/services/customer-value-cache.service.ts',{'@react-native-async-storage/async-storage':storage,'../lib/client-diagnostics':diag,'./client-read-cache.service':cache,'./customer-value-merge.service':{normalizeLifetimeMembershipSnapshot:v=>v}});
const legacyKey='ucapsa:customer-value:v1:A';
const old={version:1,...snapshot('A','old')};
disk.set(legacyKey,JSON.stringify({version:1,user_id:'A',saved_at:'2020-01-01',snapshot:old}));
assert.equal((await homeCache.readCustomerValueSnapshotCache('A')).snapshot.label,'old');
failDisk=true;assert.equal(await homeCache.writeCustomerValueSnapshotCache({...old,label:'failed'}),null);
assert.equal((await homeCache.readCustomerValueSnapshotCache('A')).snapshot.label,'old');
failDisk=false;const generation=cache.getClientCacheGeneration('A');
assert.equal((await homeCache.writeCustomerValueSnapshotCache({...old,label:'new'},generation,'2020-01-01')).savedAt,'2020-01-01');
assert.equal((await homeCache.readCustomerValueSnapshotCache('A')).snapshot.label,'new');
assert.equal(await homeCache.readCustomerValueSnapshotCache('B'),null);
await cache.clearClientReadCache('A');assert.equal(await homeCache.readCustomerValueSnapshotCache('A'),null);
assert.equal(await homeCache.writeCustomerValueSnapshotCache(old,generation),null);
console.log('PASS: Home strict persistence, legacy migration, preserved freshness, logout clears both keys and rejects old generation');

