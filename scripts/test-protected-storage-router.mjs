import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
const url = src => 'data:text/javascript,' + encodeURIComponent(src);
const keysUrl = url(stripTypeScriptTypes(fs.readFileSync('src/services/offline/local-storage-keys.ts','utf8')));
const { storageKeys: k } = await import(keysUrl);
const { createProtectedStorageRouter, protectedKeyScope } = await import(url(stripTypeScriptTypes(fs.readFileSync('experiments/offline-powersync/protected-storage-router.ts','utf8')).replace("'../../src/services/offline/local-storage-keys'", JSON.stringify(keysUrl))));
const A='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', B='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const keys=[k.clientRead(A,'dog:'+B),k.legacyCustomerValue(A),k.home(A),k.achievement(A,B),k.profile(A),k.practiceActivity(A),k.attendanceOutbox(A),k.attendanceRefresh(A),k.practiceOutbox(A),k.valueExposureOutbox(A),k.reminder(A,'today'),k.memberAppearance(A),k.practiceTargetDays(A),k.quickHelp(A),k.tabHelp(A,'classes')];
for(const key of keys) assert.equal(protectedKeyScope(key),A,key);
const globals=[k.protectedStorageInstallMarker(A),k.identityInstallMarker,k.identityGrant,k.expoPushToken,k.publicSnapshot(A),'sb-'+A+'-auth-token'];
for(const key of globals) assert.equal(protectedKeyScope(key),null,key);
function backend(map) { return {getItem:async k=>map.get(k)??null,setItem:async(k,v)=>{map.set(k,v)},removeItem:async k=>{map.delete(k)},getAllKeys:async()=>[...map.keys()],multiGet:async keys=>keys.map(k=>[k,map.get(k)??null]),multiRemove:async keys=>keys.forEach(k=>map.delete(k))}; }
const raw=new Map([...keys.map(key=>[key,'legacy']), ...globals.map(key=>[key,'global']), [k.profile(B),'foreign']]);
const legacy=backend(raw), records=new Map(), revoked=new Set();
let gate, entered, release;
let fail=false;
function factory(exclusive){
 return {
 async openAccount(access,permit){
  access.assertCurrent();
  if(revoked.has(access.scope))throw Error('revoked');
  if(fail)throw Error('device encryption failure');
  if(!records.has(access.scope)){
   if(!permit)throw Error('not provisioned');
   await exclusive(access.scope,async()=>{
    if(gate){entered();await gate;}
    access.assertCurrent();
    const rows=await legacy.multiGet((await legacy.getAllKeys()).filter(key=>protectedKeyScope(key)===access.scope));
    records.set(access.scope,new Map(rows));
   });
  }
  const inner=backend(records.get(access.scope));
  return inner;
 },lock:async()=>{},revoke:async scope=>{revoked.add(scope)} };
}
const router=createProtectedStorageRouter(legacy,factory), store=router.storage;
const access=scope=>({scope,assertCurrent(){}});
await assert.rejects(store.getItem(k.profile(A)),/locked/);
assert.equal(await store.getItem(globals[0]),'global');
assert.equal((await store.getAllKeys()).length,globals.length);
await assert.rejects(router.open(access(A),false),/not provisioned/);
fail=true;await assert.rejects(router.open(access(A),true),/encryption/);fail=false;
assert.equal(await store.getItem(globals[0]),'global');await assert.rejects(store.getItem(k.profile(A)),/locked/);
let start;
const inMigration=new Promise(r=>start=r);entered=start;gate=new Promise(r=>release=r);
const opening=router.open(access(A),true);await inMigration;
const write=store.setItem(k.profile(A),'new');
// Global identity reads and writes must finish even while private SQLCipher is waiting.
assert.equal(await store.getItem(globals[0]),'global');
await store.setItem(globals[1],'marker-update');
assert.deepEqual(await store.multiGet([globals[0],globals[1]]),[[globals[0],'global'],[globals[1],'marker-update']]);
release();await opening;await write;gate=null;
assert.equal(raw.get(k.profile(A)),'legacy');
assert.equal(await store.getItem(k.profile(A)),'new');
assert.equal((await store.getAllKeys()).length,globals.length+keys.length);
await assert.rejects(store.getItem(k.profile(B)),/locked/);
await assert.rejects(store.multiRemove([k.profile(A),k.profile(B)]),/Mixed/);
await assert.rejects(store.multiRemove([k.profile(A),globals[0]]),/Mixed/);
await store.removeItem(k.attendanceOutbox(A));
await router.lock(A);await assert.rejects(store.getItem(k.profile(A)),/locked/);
await router.open(access(A),false);assert.equal(await store.getItem(k.attendanceOutbox(A)),null);
const queued=store.setItem(k.profile(A),'old-race');const switchAccount=router.open(access(B),true);
await assert.rejects(queued,/changed/);await switchAccount;
assert.equal(await store.getItem(k.profile(B)),'foreign');await assert.rejects(store.getItem(k.profile(A)),/locked/);
await router.revoke(A);await assert.rejects(router.open(access(A),true),/revoked/);
assert.equal(raw.get(k.attendanceOutbox(A)),'legacy');
const reopened=createProtectedStorageRouter(legacy,factory);await assert.rejects(reopened.storage.getItem(k.profile(B)),/locked/);
await reopened.open(access(B),false);assert.equal(await reopened.storage.getItem(k.profile(B)),'foreign');
console.log('PASS: protected routing, exclusive transition, all account keys, no legacy fallback, pending write, account switch, restart, revocation, global keys and no resurrection');


const { legacyAccountStorageKeyMatcher } = await import(keysUrl);
const getModule = path => url(stripTypeScriptTypes(fs.readFileSync(path,'utf8')));
const staffCoreUrl = url(stripTypeScriptTypes(fs.readFileSync('src/services/offline/protected-staff-read.core.ts','utf8'))
 .replace("'./local-storage-keys'",JSON.stringify(keysUrl))
 .replace("'../../utils/keyed-async.utils'",JSON.stringify(getModule('src/utils/keyed-async.utils.ts')))
 .replace("'../../utils/async.utils'",JSON.stringify(getModule('src/utils/async.utils.ts'))));
const {createProtectedStaffRepository} = await import(staffCoreUrl);
const addr = {scope:B,role:'admin',resource:'admin-payments',variant:'attention'};
const adminKey = k.staffRead(B,'admin','admin-payments','attention');
const forgedTrainerKey = k.staffRead(B,'trainer','admin-payments','attention');
assert.equal(protectedKeyScope(adminKey),B);
assert.equal(legacyAccountStorageKeyMatcher(B)(adminKey),false);
assert.equal(legacyAccountStorageKeyMatcher(B)(forgedTrainerKey),false);
let activeRole = 'admin', authenticated = B;
const staff = createProtectedStaffRepository(reopened,(scope,role)=>scope===B&&role===activeRole,async scope=>{if(scope!==authenticated)throw Error('account changed')});
await reopened.open({...access(B),role:'admin'},false);
assert.equal(await staff.read(addr),null);
const cached = await staff.refresh(addr,async()=>[]);
assert.deepEqual(cached.data,[]);
assert.deepEqual((await staff.read(addr)).data,[]);
assert.equal(raw.has(adminKey),false);
await assert.rejects(staff.refresh(addr,async()=>{throw Error('network timeout')}),/network/);
assert.deepEqual((await staff.read(addr)).data,[]);
await assert.rejects(staff.refresh(addr,async()=>{throw Object.assign(Error('network policy denied'),{status:403})}),/denied/);
assert.equal(await staff.read(addr),null);
await staff.refresh(addr,async()=>['private']);
await assert.rejects(staff.refresh(addr,async()=>{throw Object.assign(Error('Incomplete ledger'),{code:'UCAPSA_INCOMPLETE_SNAPSHOT'})}),/Incomplete/);
assert.deepEqual((await staff.read(addr)).data,['private'],'An incomplete refresh does not destroy a previously confirmed snapshot');
const dossier = {scope:B,role:'admin',resource:'admin-customer-record',variant:A};
await staff.refresh(dossier,async()=>({profile:{user_id:A},payments:[]}));
assert.equal((await staff.read(dossier)).data.profile.user_id,A);
assert.equal(await staff.read({...dossier,variant:B}),null);
await assert.rejects(staff.read({...dossier,role:'trainer'}),/denied/);
await assert.rejects(reopened.storage.setItem(forgedTrainerKey,'forged'),/role denied/);
let started, finish;
const inFlight = new Promise(r=>started=r), held = new Promise(r=>finish=r);
const pending = staff.refresh(addr,async()=>{started();await held;return ['late private']});
await inFlight;
activeRole='trainer';
await reopened.open({...access(B),role:'trainer'},false);
finish();
await assert.rejects(pending,/changed/);
await assert.rejects(staff.read(addr),/denied/);
await assert.rejects(reopened.storage.getItem(adminKey),/role denied/);
await assert.rejects(reopened.storage.multiGet([k.profile(B),adminKey]),/role denied/);
await assert.rejects(reopened.storage.multiRemove([k.profile(B),adminKey]),/role denied/);
assert.ok(!(await reopened.storage.getAllKeys()).includes(adminKey));
await assert.rejects(staff.refresh({...addr,role:'trainer'},async()=>['forged']),/denied/);
const trainer = {scope:B,role:'trainer',resource:'trainer-home',variant:'today/tomorrow'};
await staff.refresh(trainer,async()=>['trainer-only']);
assert.deepEqual((await staff.read(trainer)).data,['trainer-only']);
await reopened.lock(B);await assert.rejects(staff.read(trainer),/locked/);
await reopened.open({...access(B),role:'trainer'},false);
assert.deepEqual((await staff.read(trainer)).data,['trainer-only']);
activeRole='client';await reopened.open({...access(B),role:'client'},false);
await assert.rejects(staff.read(trainer),/denied/);
await assert.rejects(reopened.storage.getItem(k.staffRead(B,'trainer','trainer-home','today/tomorrow')),/role denied/);
console.log('PASS: protected staff reads, confirmed empty vs missing, no plaintext, transport vs denial, late refresh, downgrade, batch bypass, cold reopen and client exclusion');

// Exercise the real shared hook with simulated React state and focus, not a
// second implementation of the local-first policy.
const ts = (await import('typescript')).default;
const vm = await import('node:vm');
const hookCode = ts.transpileModule(fs.readFileSync('src/hooks/useProtectedStaffResource.ts','utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText;
let hookSlots=[],hookIndex=0,focusEffect,session={user:{id:B},role:'admin',localReadOnly:true};
let calls=0,hookRemote,hookDisk={data:['saved'],saved_at:'2026-12-14T00:00:00Z'};
const mockReact={
 useCallback:fn=>fn,
 useRef:initial=>{const i=hookIndex++;return hookSlots[i]??(hookSlots[i]={current:initial})},
 useState:init=>{const i=hookIndex++;if(!(i in hookSlots))hookSlots[i]=typeof init==='function'?init():init;return [hookSlots[i],next=>{hookSlots[i]=typeof next==='function'?next(hookSlots[i]):next}]},
};
const hookModules={
 'react':mockReact,'expo-router':{useFocusEffect:fn=>{focusEffect=fn}},
 './useSession':{useSession:()=>session},
 '../lib/client-diagnostics':{devWarn:()=>{}},
 '../services/offline/protected-staff-read.service':{protectedStaffRepository:{
   read:async()=>hookDisk,refresh:async(_address,load)=>({data:await load(),saved_at:'2026-12-20T00:00:00Z'})
 }},
 '../services/foreground-read-recovery.service':{subscribeToForegroundReadRecovery:()=>()=>{}},
 '../utils/async.utils': await import(getModule('src/utils/async.utils.ts')),
};
const hookExports={};
vm.runInNewContext(hookCode,{exports:hookExports,require:id=>{assert.ok(id in hookModules,id);return hookModules[id]}});
const loadHook=async()=>{calls++;return hookRemote??['remote']};
const renderHook=()=>{hookIndex=0;return hookExports.useProtectedStaffResource('admin-payments','attention',true,loadHook)};
let state=renderHook();await state.refresh();state=renderHook();
assert.equal(calls,0);assert.deepEqual(state.data,['saved']);assert.equal(state.loading,false);assert.equal(state.cached,true);
session={...session,localReadOnly:false};state=renderHook();
let releaseRemote;hookRemote=new Promise(r=>releaseRemote=r);
const hookSync=state.refresh();for(let i=0;i<20;i++)await Promise.resolve();
state=renderHook();assert.deepEqual(state.data,['saved']);assert.equal(state.loading,false);
session={user:{id:A},role:'admin',localReadOnly:false};state=renderHook();
assert.equal(state.data,null,'old account hidden synchronously on rerender');
releaseRemote(['old response']);await hookSync;state=renderHook();
assert.equal(state.data,null,'old async response cannot reappear');
console.log('PASS: actual shared read hook cold local-only, saved data before remote, and late account change');

