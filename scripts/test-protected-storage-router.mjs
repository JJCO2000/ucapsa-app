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
