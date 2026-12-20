import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { stripTypeScriptTypes } from 'node:module';

const keysUrl = 'data:text/javascript,' + encodeURIComponent(stripTypeScriptTypes(fs.readFileSync('src/services/offline/local-storage-keys.ts', 'utf8')));
const { storageKeys: keys } = await import(keysUrl);
const migrationCode = stripTypeScriptTypes(fs.readFileSync('experiments/offline-powersync/local-storage-migration.ts', 'utf8'))
  .replace("'../../src/services/offline/local-storage-keys'", JSON.stringify(keysUrl));
const { createSqliteLocalStorage } = await import('data:text/javascript,' + encodeURIComponent(migrationCode));
// Existing installations must keep the exact physical key strings.
const expectedAccountKeys = [
  [keys.clientRead('A', 'dogs'), 'ucapsa:client-read:v1:A:dogs'],
  [keys.legacyCustomerValue('A'), 'ucapsa:customer-value:v1:A'],
  [keys.home('A'), 'ucapsa:home:v1:A'],
  [keys.achievement('A', null), 'ucapsa:achievements:v2:A:all'],
  [keys.profile('A'), 'ucapsa:profile-cache:v1:A'],
  [keys.practiceActivity('A'), 'ucapsa:practice-activity:v1:A'],
  [keys.attendanceOutbox('A'), 'ucapsa:attendance-outbox:v1:A'],
  [keys.attendanceRefresh('A'), 'ucapsa:attendance-refresh:v1:A'],
  [keys.practiceOutbox('A'), 'ucapsa:practice-pending:v1:A'],
  [keys.valueExposureOutbox('A'), 'ucapsa:value-exposure-outbox:v1:A'],
  [keys.reminder('A', '2026-12-15'), '@ucapsa:intro-reminder:A:2026-12-15'],
  [keys.memberAppearance('A'), '@ucapsa/member-appearance/A'],
  [keys.practiceTargetDays('A'), 'ucapsa:practice-target-days:A'],
  [keys.quickHelp('A'), 'ucapsa-quick-help-v1:A'],
  [keys.tabHelp('A', 'classes'), 'ucapsa-tab-help-v1:A:classes'],
];
for (const [actual, expected] of expectedAccountKeys) assert.equal(actual, expected);
assert.equal(keys.identityGrant, 'ucapsa.offline.customer.v2');
assert.equal(keys.identityInstallMarker, 'ucapsa:offline-customer-install:v2');
assert.equal(keys.legacyIdentity, 'ucapsa:offline-last-verified-user:v1');
assert.equal(keys.expoPushToken, 'ucapsa:expoPushToken');
assert.equal(keys.publicAnnouncements, 'ucapsa:public-announcements:repository:v1');
assert.equal(keys.publicSnapshot('public-classes-v1'), 'ucapsa:public-snapshot:public-classes-v1');
assert.equal(keys.restaurantMenu, '@ucapsa:restaurant-menu:v1');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const name = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(name) : /\.tsx?$/.test(name) ? [name] : [];
  });
}
const direct = walk('src').filter(name => fs.readFileSync(name,'utf8').includes('@react-native-async-storage/async-storage'));
assert.deepEqual(direct, [path.join('src','services','offline','local-storage.ts')]);
const consumers = walk('src').filter(name => /import LocalStorage(?:,| from)/.test(fs.readFileSync(name,'utf8')));
assert.ok(consumers.length >= 17, 'remaining original consumers use the common adapter');
assert.ok(fs.readFileSync('src/services/offline/public-restaurant-repository.ts','utf8').includes('createPublicSnapshotStore(PUBLIC_RESTAURANT_SNAPSHOT_ID)'), 'restaurant migrated to public SQLite store');
assert.ok(!fs.readFileSync('src/services/restaurant-menu.service.ts','utf8').includes('LocalStorage'), 'restaurant no longer reads legacy cache');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ucapsa-storage-migration-'));
const file = path.join(dir, 'synthetic.sqlite');
let nativeDb;
let failOnWrite = false;
let invalidateOnWrite = false;
let current = true;
function open() {
  nativeDb = new DatabaseSync(file);
  nativeDb.exec('CREATE TABLE IF NOT EXISTS local_storage_entries (id TEXT PRIMARY KEY, scope TEXT, storage_key TEXT, storage_value TEXT); CREATE TABLE IF NOT EXISTS local_storage_migrations (id TEXT PRIMARY KEY, version INTEGER);');
  const query = {
    getAll: async (sql, args) => nativeDb.prepare(sql).all(...args),
    getOptional: async (sql, args) => nativeDb.prepare(sql).get(...args) ?? null,
    execute: async (sql, args) => {
      if (failOnWrite && sql.includes('local_storage_migrations')) throw Error('simulated disk failure');
      nativeDb.prepare(sql).run(...args);
      if (invalidateOnWrite && sql.includes('local_storage_entries')) current = false;
    },
  };
  return { ...query, async writeTransaction(fn) {
    nativeDb.exec('BEGIN IMMEDIATE');
    try { const value = await fn(query); nativeDb.exec('COMMIT'); return value; }
    catch (error) { nativeDb.exec('ROLLBACK'); throw error; }
  } };
}
const saved = new Map([
  [keys.clientRead('A','dogs'), JSON.stringify({ data: [{ id: 'dog-1' }], saved_at: '2026-01-01' })],
  [keys.attendanceOutbox('A'), '[{"id":"op-1","status":"pending"}]'],
  [keys.attendanceRefresh('A'), '["op-1"]'],
  [keys.practiceOutbox('A'), '[{"id":"op-2"}]'],
  [keys.valueExposureOutbox('A'), '[{"id":"op-3"}]'],
  [keys.profile('B'), 'foreign'],
  [keys.identityGrant, 'not-for-sqlite'],
  [keys.expoPushToken, 'not-for-sqlite'],
  ['sb-example-auth-token', 'not-for-sqlite'],
  [keys.restaurantMenu, 'public'],
  [keys.clientRead('AB','dogs'), 'prefix-collision'],
]);
for (const [key] of expectedAccountKeys) if (!saved.has(key)) saved.set(key, 'legacy:' + key);
const legacy = {
  getAllKeys: async () => [...saved.keys()],
  multiGet: async requested => requested.map(key => [key, saved.get(key) ?? null]),
};
const assertCurrent = () => { if (!current) throw Error('revoked'); };
let db;
try {
  db = open();
  let a = createSqliteLocalStorage(db, 'A', assertCurrent);
  await assert.rejects(a.storage.getItem(keys.clientRead('A','dogs')), /not verified/);
  await assert.rejects(a.storage.getItem(keys.profile('B')), /outside storage scope/);
  await assert.rejects(a.storage.setItem(keys.identityGrant,'secret'), /outside storage scope/);
  failOnWrite = true;
  await assert.rejects(a.importLegacy(legacy), /disk failure/);
  failOnWrite = false;
  assert.equal((await db.getAll('SELECT id FROM local_storage_entries', [])).length, 0);
  assert.equal((await db.getAll('SELECT id FROM local_storage_migrations', [])).length, 0);
  invalidateOnWrite = true;
  await assert.rejects(a.importLegacy(legacy), /revoked/);
  invalidateOnWrite = false; current = true;
  assert.equal((await db.getAll('SELECT id FROM local_storage_entries', [])).length, 0);
  assert.equal(await a.importLegacy(legacy), 'imported');
  assert.equal((await a.storage.getAllKeys()).length, expectedAccountKeys.length);
  assert.equal(await a.storage.getItem(keys.attendanceOutbox('A')), saved.get(keys.attendanceOutbox('A')));
  assert.deepEqual(await a.storage.multiGet([keys.practiceOutbox('A'), keys.clientRead('A','not-downloaded')]), [[keys.practiceOutbox('A'),saved.get(keys.practiceOutbox('A'))],[keys.clientRead('A','not-downloaded'),null]]);
  await a.storage.removeItem(keys.attendanceOutbox('A'));
  await a.storage.setItem(keys.practiceOutbox('A'), '[{"id":"op-2","status":"confirmed"}]');
  assert.equal(await a.importLegacy(legacy), 'already-imported');
  assert.equal(await a.storage.getItem(keys.attendanceOutbox('A')), null, 'must not resurrect a removed outbox');
  assert.ok(saved.has(keys.attendanceOutbox('A')), 'legacy preserved');
  nativeDb.close(); nativeDb = undefined;
  db = open(); a = createSqliteLocalStorage(db, 'A', assertCurrent);
  assert.match(await a.storage.getItem(keys.practiceOutbox('A')), /confirmed/);
  const b = createSqliteLocalStorage(db, 'B', assertCurrent);
  assert.equal(await b.importLegacy(legacy), 'imported');
  assert.equal(await b.storage.getItem(keys.profile('B')), 'foreign');
  await assert.rejects(b.storage.getItem(keys.practiceOutbox('A')), /outside storage scope/);
  await a.storage.multiRemove([keys.practiceOutbox('A'),keys.valueExposureOutbox('A')]);
  assert.equal(await b.storage.getItem(keys.profile('B')), 'foreign');
  // No account data, auth credential, device token or public snapshot crosses scope.
  assert.ok(!(await a.storage.getAllKeys()).includes(keys.identityGrant));
  assert.ok(!(await a.storage.getAllKeys()).includes(keys.clientRead('AB','dogs')));
  const empty = createSqliteLocalStorage(db, 'C', assertCurrent);
  assert.equal(await empty.importLegacy(legacy), 'imported');
  assert.deepEqual(await empty.storage.getAllKeys(), []);
} finally {
  nativeDb?.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('PASS: real synthetic SQLite migration, legacy preserved, atomic rollback, scope isolation, exact parity, durable reopen, no resurrection or secret import');

// Account database cutover: synthetic SQLite + simulated secure ledger and
// cipher capability. Host SQLite does NOT prove native SQLCipher encryption.
const migrationUrl='data:text/javascript,'+encodeURIComponent(migrationCode);
const cutoverCode=stripTypeScriptTypes(fs.readFileSync('experiments/offline-powersync/protected-storage-cutover.ts','utf8'))
  .replace("'./local-storage-migration'",JSON.stringify(migrationUrl));
const {createProtectedStorageCutover}=await import('data:text/javascript,'+encodeURIComponent(cutoverCode));
const vaultDir=fs.mkdtempSync(path.join(os.tmpdir(),'ucapsa-protected-cutover-'));
const accountA='10000000-0000-0000-0000-000000000001',accountB='10000000-0000-0000-0000-000000000002';
const accountKey=keys.attendanceOutbox(accountA);
const legacyVault=new Map([[accountKey,'pending original'],[keys.profile(accountB),'other account']]);
const registry=new Map(), databaseKeys=new Map();
let legacyReads=0,generated=0,cipher=true,failActivation=false;
const connections=new Set();
const dependencies={
  readRecord:async scope=>registry.get(scope)??null,
  writeRecord:async(scope,record)=>{if(failActivation&&record.phase==='active')throw Error('ledger commit interrupted');registry.set(scope,record);},
  createRandomKey:async()=>String(++generated).padStart(64,'0'), // synthetic only
  exclusiveLegacy:async(_scope,fn)=>fn(),
  legacy:{getAllKeys:async()=>{legacyReads++;return [...legacyVault.keys()];},multiGet:async ks=>ks.map(k=>[k,legacyVault.get(k)??null])},
  async open(filename,key){
    if(databaseKeys.has(filename)&&databaseKeys.get(filename)!==key)throw Error('wrong key');
    databaseKeys.set(filename,key);
    const connection=new DatabaseSync(path.join(vaultDir,filename));connections.add(connection);
    connection.exec('CREATE TABLE IF NOT EXISTS local_storage_entries (id TEXT PRIMARY KEY, scope TEXT, storage_key TEXT, storage_value TEXT); CREATE TABLE IF NOT EXISTS local_storage_migrations (id TEXT PRIMARY KEY, version INTEGER);');
    const query={
      getAll:async(sql,args)=>connection.prepare(sql).all(...args),
      getOptional:async(sql,args)=>connection.prepare(sql).get(...args)??null,
      execute:async(sql,args)=>connection.prepare(sql).run(...args),
    };
    return {cipherVersion:cipher?'4.6.1':'',close:async()=>{connection.close();connections.delete(connection);},
      db:{...query,async writeTransaction(fn){connection.exec('BEGIN IMMEDIATE');try{const result=await fn(query);connection.exec('COMMIT');return result;}catch(e){connection.exec('ROLLBACK');throw e;}}}};
  },
};
const access=scope=>({scope,assertCurrent:()=>{}});
try {
  let controller=createProtectedStorageCutover(dependencies);
  await assert.rejects(controller.openAccount(access(accountA),false),/not provisioned/);
  assert.equal(generated,0);assert.equal(legacyReads,0);
  cipher=false;await assert.rejects(controller.openAccount(access(accountA),true),/SQLCipher required/);
  assert.equal(legacyReads,0,'no private copy before cipher check');
  assert.equal(registry.get(accountA).phase,'preparing');assert.equal(generated,1);
  cipher=true;failActivation=true;
  await assert.rejects(controller.openAccount(access(accountA),true),/ledger commit interrupted/);
  assert.equal(registry.get(accountA).phase,'preparing');
  await assert.rejects(controller.openAccount(access(accountA),false),/migration incomplete/);
  failActivation=false;
  // An older app or interruption may change legacy while the ledger is preparing.
  legacyVault.set(accountKey,'new pending operation since interruption');
  await assert.rejects(controller.openAccount(access(accountA),true),/parity check failed/);
  assert.equal(registry.get(accountA).phase,'preparing');
  assert.equal(legacyVault.get(accountKey),'new pending operation since interruption');
  legacyVault.set(accountKey,'pending original');
  const local=await controller.openAccount(access(accountA),true);
  assert.equal(registry.get(accountA).phase,'active');assert.equal(generated,1);
  assert.equal(await local.getItem(accountKey),'pending original');
  await local.removeItem(accountKey);
  await controller.lock(accountA);
  await assert.rejects(local.getItem(accountKey),/revoked/);
  const readsBefore=legacyReads;
  controller=createProtectedStorageCutover(dependencies);
  const reopened=await controller.openAccount(access(accountA),false);
  assert.equal(await reopened.getItem(accountKey),null);
  assert.equal(legacyReads,readsBefore);
  const b=await controller.openAccount(access(accountB),true);
  assert.equal(await b.getItem(keys.profile(accountB)),'other account');
  await assert.rejects(b.getItem(accountKey),/outside storage scope/);
  await controller.revoke(accountB);
  await assert.rejects(b.getItem(keys.profile(accountB)),/revoked/);
  await assert.rejects(createProtectedStorageCutover(dependencies).openAccount(access(accountB),true),/revoked/);
  await controller.lock(accountA);
  const correct=registry.get(accountA);
  registry.set(accountA,{phase:'active',key:'f'.repeat(64)});
  await assert.rejects(controller.openAccount(access(accountA),true),/wrong key/);
  assert.equal(generated,2,'wrong key never generates replacement');
  registry.set(accountA,correct);
  fs.unlinkSync(path.join(vaultDir,`ucapsa-private-${accountA}.sqlite`));
  const beforeLoss=legacyReads;
  await assert.rejects(controller.openAccount(access(accountA),true),/not verified/);
  assert.equal(legacyReads,beforeLoss,'missing active database must never resurrect old writes');
  assert.equal(legacyVault.get(accountKey),'pending original','legacy is preserved');
  // Exercise the actual router, coordinator, and SQLite transaction together.
  const routerCode=stripTypeScriptTypes(fs.readFileSync('experiments/offline-powersync/protected-storage-router.ts','utf8'))
    .replace("'../../src/services/offline/local-storage-keys'",JSON.stringify(keysUrl));
  const {createProtectedStorageRouter}=await import('data:text/javascript,'+encodeURIComponent(routerCode));
  const accountC='cccccccc-cccc-cccc-cccc-cccccccccccc', keyC=keys.attendanceOutbox(accountC);
  legacyVault.set(keyC,'original queued operation');
  const protectedPaymentKeyC=keys.protectedPaymentOverview(accountC);
  legacyVault.set(protectedPaymentKeyC,'untrusted plaintext history');
  const raw={...dependencies.legacy,getItem:async key=>legacyVault.get(key)??null,setItem:async(key,value)=>{legacyVault.set(key,value)},removeItem:async key=>{legacyVault.delete(key)},multiRemove:async list=>list.forEach(key=>legacyVault.delete(key))};
  const makeRouter=()=>createProtectedStorageRouter(raw, exclusiveLegacy=>createProtectedStorageCutover({...dependencies,exclusiveLegacy,legacy:raw}));
  let router=makeRouter();
  const opening=router.open(access(accountC),true);
  const duringMigration=router.storage.setItem(keyC,'new operation after migration');
  await opening;await duringMigration;
  assert.equal(await router.storage.getItem(keyC),'new operation after migration');
  assert.equal(await router.storage.getItem(protectedPaymentKeyC),null,'protected-only resource must never migrate from legacy');
  const paymentLease=router.acquireProtectedAccount(accountC);
  await paymentLease.setItem(protectedPaymentKeyC,'verified encrypted candidate');
  assert.equal(legacyVault.get(keyC),'original queued operation');
  await router.storage.removeItem(keyC);
  await router.lock(accountC);
  router=makeRouter();
  await assert.rejects(router.storage.getItem(keyC),/locked/);
  await router.open(access(accountC),false);
  await assert.rejects(paymentLease.getItem(protectedPaymentKeyC),/changed/);
  assert.equal(await router.acquireProtectedAccount(accountC).getItem(protectedPaymentKeyC),'verified encrypted candidate');
  assert.equal(legacyVault.get(protectedPaymentKeyC),'untrusted plaintext history');
  assert.equal(await router.storage.getItem(keyC),null);
  await router.revoke(accountC);
  await assert.rejects(router.open(access(accountC),true),/revoked/);
  console.log('PASS: integrated router + coordinator + real synthetic SQLite, queued writer, restart, no resurrection, revocation');

  // One shared startup path: verified grant -> encrypted open -> same profile decoder.
  const asUrl=source=>'data:text/javascript,'+encodeURIComponent(source);
  const {createProtectedStorageSession}=await import(asUrl(stripTypeScriptTypes(fs.readFileSync('experiments/offline-powersync/protected-storage-session.core.ts','utf8'))));
  const rawAdapterUrl=asUrl(`export {storageKeys} from ${JSON.stringify(keysUrl)}; export default {getItem(){throw Error('candidate used plaintext profile')},removeItem(){throw Error('candidate used plaintext profile')}}`);
  const profileCode=stripTypeScriptTypes(fs.readFileSync('src/services/profile-cache.service.ts','utf8'))
    .replace("'./offline/local-storage'",JSON.stringify(rawAdapterUrl))
    .replace("'../lib/client-diagnostics'",JSON.stringify(asUrl('export const devWarn=()=>{}')));
  const {readCachedProfile,writeCachedProfileToBackend}=await import(asUrl(profileCode));
  const D='dddddddd-dddd-dddd-dddd-dddddddddddd', E='eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
  const profile={user_id:D,role:'member'}, cache={version:1,cachedAt:'2026-12-13T00:00:00Z',profile};
  legacyVault.set(keys.profile(D),JSON.stringify(cache));
  legacyVault.set(keys.practiceOutbox(D),'pending after logout');
  router=makeRouter();
  let grant={user:{id:D},role:'member',purpose:'protected-local-read'}, verified={user:{id:D},profile}, remoteCalls=0;
  let grantRead=async()=>grant;
  let remoteError=null, remoteOverride=null;
  const {isRecoverableSessionError}=await import(asUrl(stripTypeScriptTypes(fs.readFileSync('src/utils/async.utils.ts','utf8'))));
  const sessionDeps={router,readGrant:()=>grantRead(),readProfile:readCachedProfile,
    verifyRemote:async()=>{remoteCalls++;if(remoteOverride)return remoteOverride;if(remoteError)throw remoteError;return verified},isRecoverableError:isRecoverableSessionError,isAppRole:role=>['client','member','trainer','admin','super_admin'].includes(role),
    writeProfile:writeCachedProfileToBackend,
    rememberGrant:async(user,role,assertCurrent)=>{assertCurrent();grant={user,role,purpose:'protected-local-read'}},
    clearGrant:async()=>{grant=null}};
  let bridge=createProtectedStorageSession(sessionDeps);
  await assert.rejects(bridge.restoreAccount(()=>{}),/not provisioned/);
  assert.equal(remoteCalls,0,'cold reopen must not verify remote');
  await assert.rejects(router.storage.getItem(keys.profile(D)),/locked/);
  verified={user:{id:E},profile};
  await assert.rejects(bridge.openVerifiedAccount(D,()=>{},true),/requires verified account/);
  assert.equal(registry.has(D),false);
  verified={user:{id:D},profile:{...profile,role:'unknown'}};
  await assert.rejects(bridge.openVerifiedAccount(D,()=>{},true),/requires verified account/);
  verified={user:{id:D},profile};
  await bridge.openVerifiedAccount(D,()=>{},true);
  assert.equal(await router.storage.getItem(keys.practiceOutbox(D)),'pending after logout');
  await bridge.lock();
  await assert.rejects(router.storage.getItem(keys.profile(D)),/locked/);
  const oldRemote=remoteCalls;
  const restored=await bridge.restoreAccount(()=>{});
  assert.equal(restored.cached.profile.user_id,D);
  assert.equal(remoteCalls,oldRemote);
  assert.equal(await router.storage.getItem(keys.practiceOutbox(D)),'pending after logout');
  remoteError=Error('network request failed');
  await assert.rejects(bridge.openVerifiedAccount(D,()=>{},false),/network request failed/);
  assert.equal(grant.role,'member','transient refresh preserves persistent grant');
  assert.equal(await router.storage.getItem(keys.practiceOutbox(D)),'pending after logout');
  remoteError=Object.assign(Error('network request failed'),{status:403});
  await assert.rejects(bridge.openVerifiedAccount(D,()=>{},false),/network request failed/);
  assert.equal(grant,null,'explicit denial revokes persistent grant');
  assert.equal(await bridge.restoreAccount(()=>{}),null);
  await assert.rejects(router.storage.getItem(keys.profile(D)),/locked/);
  remoteError=null;
  await bridge.openVerifiedAccount(D,()=>{},false);
  grant={user:{id:D},role:'client',purpose:'protected-local-read'};
  await assert.rejects(bridge.restoreAccount(()=>{}),/does not match/);
  let profileEntered, profileRelease;
  const enteredProfile=new Promise(resolve=>profileEntered=resolve);
  const delayedProfile=new Promise(resolve=>profileRelease=resolve);
  const gatedBridge=createProtectedStorageSession({...sessionDeps,readProfile:async(scope,backend)=>{
    profileEntered();await delayedProfile;return readCachedProfile(scope,backend);
  }});
  const provisional=gatedBridge.restoreAccount(()=>{});
  await enteredProfile;
  // Global access remains available, but no private reader can see this DB.
  assert.equal(await router.storage.getItem(keys.identityInstallMarker),null);
  assert.throws(()=>router.acquireProtectedAccount(D),/locked/);
  const queuedPrivate=router.storage.getItem(keys.practiceOutbox(D));
  const rejected=assert.rejects(queuedPrivate,/locked|changed/);
  profileRelease();
  await assert.rejects(provisional,/does not match/);
  await rejected;
  await assert.rejects(router.storage.getItem(keys.profile(D)),/locked/);
  grant={user:{id:D},role:'member',purpose:'protected-local-read'};
  let releaseGrant;
  grantRead=()=>new Promise(resolve=>{releaseGrant=resolve});
  const stale=bridge.restoreAccount(()=>{});
  // Wait for the pending grant read and invalidate it, as on timeout/logout.
  while(!releaseGrant) await Promise.resolve();
  await bridge.lock();releaseGrant(grant);
  await assert.rejects(stale,/session changed/);
  await assert.rejects(router.storage.getItem(keys.profile(D)),/locked/);
  grantRead=async()=>grant;
  await bridge.restoreAccount(()=>{});
  await bridge.lock();
  // Every role uses the exact same encrypted profile, grant and router.
  for(const role of ['client','member','trainer','admin','super_admin']){
    verified={user:{id:D},profile:{...profile,role}};
    await bridge.openVerifiedAccount(D,()=>{},false);
    assert.equal(grant.role,role);
    assert.equal(grant.purpose,'protected-local-read');
    await bridge.lock();
    const before=remoteCalls;
    bridge=createProtectedStorageSession(sessionDeps); // new process state
    const local=await bridge.restoreAccount(()=>{});
    assert.equal(local.cached.profile.role,role);
    assert.equal(local.grant.role,role);
    assert.equal(remoteCalls,before,'cold restore performs zero remote calls');
    assert.equal(await router.storage.getItem(keys.practiceOutbox(D)),'pending after logout');
    remoteError=Error('network request failed');
    await assert.rejects(bridge.openVerifiedAccount(D,()=>{},false),/network request failed/);
    assert.equal(grant.role,role,'transient revalidation never replaces the existing role');
    assert.equal(await router.storage.getItem(keys.practiceOutbox(D)),'pending after logout');
    remoteError=null;
    // Old denial arriving after a new successful verification cannot revoke it.
    let rejectOld;
    remoteOverride=new Promise((_,reject)=>{rejectOld=reject});
    const old=bridge.openVerifiedAccount(D,()=>{},false);
    const oldRejected=assert.rejects(old,/Protected session changed|permission denied/);
    remoteOverride=null;
    await bridge.openVerifiedAccount(D,()=>{},false);
    rejectOld(Object.assign(Error('permission denied'),{status:403}));
    await oldRejected;
    assert.equal(grant.role,role);
    await bridge.invalidate();
    assert.equal(grant,null);
    assert.equal(await bridge.restoreAccount(()=>{}),null);
    await assert.rejects(router.storage.getItem(keys.profile(D)),/locked/);
  }
  // A protected-profile commit failure must never issue access, even when
  // Auth and the role were verified successfully.
  const failedBridge=createProtectedStorageSession({...sessionDeps,writeProfile:async()=>{throw Error('profile disk failure')}});
  await assert.rejects(failedBridge.openVerifiedAccount(D,()=>{},false),/profile disk failure/);
  assert.equal(grant,null);
  await assert.rejects(router.storage.getItem(keys.profile(D)),/locked/);
  grant={user:{id:D},role:'super_admin'}; // old/unscoped role is not a V3 grant
  assert.equal(await bridge.restoreAccount(()=>{}),null);
  await assert.rejects(router.storage.getItem(keys.profile(D)),/locked/);
  console.log('PASS: shared protected bootstrap for five roles, no remote cold calls, strict commit, role mismatch, no legacy access, logout, pending operation and late grant lock');


} finally {
  for(const connection of connections)connection.close();
  fs.rmSync(vaultDir,{recursive:true,force:true});
}
console.log('PASS: cutover candidate, provision gate, cipher capability gate, interruption recovery, account locks, revocation, wrong key and missing DB fail closed');

const ledgerCode=stripTypeScriptTypes(fs.readFileSync('experiments/offline-powersync/protected-storage-ledger.ts','utf8'))
  .replace("'../../src/services/offline/local-storage-keys'",JSON.stringify(keysUrl));
const {createProtectedStorageLedger}=await import('data:text/javascript,'+encodeURIComponent(ledgerCode));
const secureRecords=new Map(),installMarkers=new Map();
const ledger=createProtectedStorageLedger(
  {read:async k=>secureRecords.get(k)??null,write:async(k,v)=>{secureRecords.set(k,v);}},
  {getItem:async k=>installMarkers.get(k)??null,setItem:async(k,v)=>{installMarkers.set(k,v);}},
);
const secret='a'.repeat(64);
assert.equal(await ledger.readRecord(accountA),null);
await assert.rejects(ledger.writeRecord(accountA,{phase:'active',key:secret}),/not prepared/);
await ledger.writeRecord(accountA,{phase:'preparing',key:secret});
await ledger.writeRecord(accountA,{phase:'active',key:secret});
assert.deepEqual(await ledger.readRecord(accountA),{phase:'active',key:secret});
assert.ok(!JSON.stringify([...installMarkers]).includes(secret),'key cannot enter AsyncStorage');
assert.ok(!keys.protectedStorageRecord(accountA).includes(':client-read:'));
await assert.rejects(ledger.writeRecord(accountA,{phase:'preparing',key:secret}),/downgrade denied/);
await assert.rejects(ledger.writeRecord(accountA,{phase:'active',key:'b'.repeat(64)}),/replacement denied/);
assert.equal(await ledger.readRecord(accountB),null);
installMarkers.delete(keys.protectedStorageInstallMarker(accountA));
await assert.rejects(ledger.readRecord(accountA),/installation or key lost/);
await assert.rejects(ledger.writeRecord(accountA,{phase:'preparing',key:secret}),/installation or key lost/);
installMarkers.set(keys.protectedStorageInstallMarker(accountA),'1');
await ledger.writeRecord(accountA,{phase:'revoked'});
assert.deepEqual(await ledger.readRecord(accountA),{phase:'revoked'});
assert.ok(!JSON.stringify([...secureRecords]).includes(secret),'revocation removes key from ledger');
await assert.rejects(ledger.writeRecord(accountA,{phase:'preparing',key:secret}),/revoked/);
await ledger.writeRecord(accountB,{phase:'preparing',key:'c'.repeat(64)});
secureRecords.delete(keys.protectedStorageRecord(accountB));
await assert.rejects(ledger.readRecord(accountB),/installation or key lost/);
assert.ok(!expectedAccountKeys.map(x=>x[0]).includes(keys.protectedStorageRecord(accountA)));
console.log('PASS: protected ledger isolates key from legacy, prevents downgrade, reinstallation, key loss and revoked access');

// Native preview probe core uses real synthetic SQLite and fake cipher/key
// behavior; only a device run of the native implementation can certify SQLCipher.
const probeCode=stripTypeScriptTypes(fs.readFileSync('experiments/offline-powersync/protected-storage-device-probe.core.ts','utf8'))
  .replace("'../../src/services/offline/local-storage-keys'",JSON.stringify(keysUrl))
  .replace("'./protected-storage-cutover'",JSON.stringify('data:text/javascript,'+encodeURIComponent(cutoverCode)))
  .replace("'./protected-storage-router'",JSON.stringify('data:text/javascript,'+encodeURIComponent(stripTypeScriptTypes(fs.readFileSync('experiments/offline-powersync/protected-storage-router.ts','utf8')).replace("'../../src/services/offline/local-storage-keys'",JSON.stringify(keysUrl)))));
const {runProtectedStorageDeviceProbe}=await import('data:text/javascript,'+encodeURIComponent(probeCode));
fs.mkdirSync(vaultDir);
let completed=false;
const probeRegistry=new Map();
const probeDeps={
  ...dependencies,
  readRecord:async scope=>probeRegistry.get(scope)??null,
  writeRecord:async(scope,record)=>{probeRegistry.set(scope,record);},
  readCompleted:async()=>completed,
  markCompleted:async()=>{completed=true;},
  open:async(filename,key)=>{
    assert.ok(filename.startsWith('ucapsa-probe-'),'probe cannot open private account DB');
    try { return await dependencies.open(filename,key); }
    catch (error) {
      // Synthetic SQLite does not implement encryption; model its native
      // rejection explicitly instead of treating arbitrary exceptions as PASS.
      if (error.message === 'wrong key') throw Error('file is not a database');
      throw error;
    }
  },
};
try {
  assert.equal(await runProtectedStorageDeviceProbe(probeDeps),'PASS_FIRST_RUN');
  assert.equal(await runProtectedStorageDeviceProbe(probeDeps),'PASS_PROCESS_REOPEN');
  assert.equal(connections.size,0,'all probe connections closed');
  // Simulate a driver accepting an incorrect key. Must never produce PASS.
  await assert.rejects(runProtectedStorageDeviceProbe({...probeDeps,
    open:(filename,_key)=>dependencies.open(filename,databaseKeys.get(filename)),
  }),/PROBE_WRONG_KEY_ACCEPTED/);
  await assert.rejects(runProtectedStorageDeviceProbe({...probeDeps,
    open:async(filename,key)=>{
      if(databaseKeys.get(filename)!==key)throw Error('unrelated I/O failure');
      return dependencies.open(filename,key);
    },
  }),/PROBE_WRONG_KEY_UNCONFIRMED/);
  const record=[...probeRegistry.values()][0];probeRegistry.clear();
  await assert.rejects(runProtectedStorageDeviceProbe(probeDeps),/PROBE_LEDGER_LOST/);
  assert.equal(record.phase,'active');
} finally {
  for(const connection of connections)connection.close();
  fs.rmSync(vaultDir,{recursive:true,force:true});
}
const probeNative=fs.readFileSync('experiments/offline-powersync/protected-storage-device-probe.native.ts','utf8');
assert.ok(probeNative.includes("Platform.OS === 'android'") && probeNative.includes("EXPO_PUBLIC_UCAPSA_OFFLINE_TEST === 'true'") && probeNative.includes("com.jjcc2000.ucapsaapp.test"));
assert.ok(probeNative.includes('prefix + key'));
// Metro selects .native.tsx on Android: verify both entries delegate to
// the same invisible bootstrap, rather than running a stale native pilot.
for (const entry of ['OfflinePreviewPanel.tsx','OfflinePreviewPanel.native.tsx']) {
  const source=fs.readFileSync('experiments/offline-powersync/'+entry,'utf8');
  assert.ok(source.includes("export { OfflinePreviewPanel } from './OfflinePreviewProbe'"),entry);
  assert.ok(!/runPilot|<Modal|<Button/.test(source),entry+' cannot render a legacy pilot');
}
const sharedMount=fs.readFileSync('experiments/offline-powersync/OfflinePreviewProbe.tsx','utf8');
assert.ok(sharedMount.includes('return null;'));
const mountUrl=src=>'data:text/javascript,'+encodeURIComponent(src);
const mountReactUrl=mountUrl('export function useEffect(effect){effect()}');
const mountProbeUrl=mountUrl('export let count=0; export async function runPreviewProtectedStorageProbe(){count++}');
const mountModule=await import(mountUrl(stripTypeScriptTypes(sharedMount)
  .replace("'react'",JSON.stringify(mountReactUrl))
  .replace("'./protected-storage-device-probe'",JSON.stringify(mountProbeUrl))));
assert.equal(mountModule.OfflinePreviewPanel(),null);
assert.equal((await import(mountProbeUrl)).count,1,'bootstrap starts the probe in the actual shared mount');
assert.ok(fs.readFileSync('experiments/offline-powersync/ProtectedStorageTestStatus.tsx','utf8').includes('usePreviewProtectedStorageProbe();'),'visible diagnostic invokes the same idempotent startup hook');
assert.ok(probeNative.includes('if (!run) {'),'native probe has one process-local execution');
console.log('PASS: isolated preview probe orchestration, reopen, wrong-key negative control, missing ledger, no alternate UI (native execution pending)');

// The diagnostic is process-local and only reports whitelisted codes.
const statusSource=stripTypeScriptTypes(fs.readFileSync('experiments/offline-powersync/protected-storage-probe-status.ts','utf8'));
const statusUrl='data:text/javascript,'+encodeURIComponent(statusSource);
const statusStore=await import(statusUrl);
assert.equal(statusStore.readProbeStatus(),'NOT_STARTED');
let notifications=0;
const stop=statusStore.subscribeProbeStatus(()=>{notifications++});
statusStore.publishProbeStatus('RUNNING');statusStore.publishProbeStatus('RUNNING');
assert.equal(notifications,1);
statusStore.publishProbeStatus('PASS_FIRST_RUN');assert.equal(statusStore.readProbeStatus(),'PASS_FIRST_RUN');
stop();statusStore.publishProbeStatus('PASS_PROCESS_REOPEN');assert.equal(notifications,2);
const newProcess=await import(statusUrl+'#new-process');
assert.equal(newProcess.readProbeStatus(),'NOT_STARTED','never display old PASS as a new process result');
assert.equal(statusStore.safeProbeFailure(Error('Native SQLCipher required.')),'FAIL CIPHER_UNAVAILABLE');
assert.equal(statusStore.safeProbeFailure(Error('secret-key-and-private-path')),'FAIL NATIVE_OR_STORAGE_FAILURE');
assert.equal(statusStore.safeProbeFailure(Error('PROBE_WRONG_KEY_ACCEPTED')),'FAIL PROBE_WRONG_KEY_ACCEPTED');
console.log('PASS: isolated in-app probe status, current process only and no secret error disclosure');


// Exercise the actual Android key entry point without Web Crypto and verify
// the native cipher preflight, schema read and failed-init cleanup together.
const nativeKeyCode=stripTypeScriptTypes(fs.readFileSync('experiments/offline-powersync/protected-storage-key.ts','utf8'));
const {keyFromAndroidSecureUuids}=await import(mountUrl(nativeKeyCode));
const fixtureUuids=[
  '01234567-89ab-4cde-8fff-12345678abcd',
  '456789ab-cdef-4123-9aaa-123456780123',
  '89abcdef-0123-4456-abbb-123456784567',
  'cdef0123-4567-489a-bccc-1234567889ab',
];
const expectedKey='0123456789ababcd456789abcdef012389abcdef01234567cdef0123456789ab';
assert.equal(expectedKey.length,64);
let uuidIndex=0;
assert.equal(keyFromAndroidSecureUuids(()=>fixtureUuids[uuidIndex++]),expectedKey);
assert.equal(uuidIndex,4);
for(const bad of [
  ()=>fixtureUuids[0],
  ()=>undefined,
  ()=>fixtureUuids[0].replace('-4cde-','-5cde-'),
  ()=>fixtureUuids[0].replace('-8fff-','-7fff-'),
  ()=>{throw Error('private native details')},
]) assert.throws(()=>keyFromAndroidSecureUuids(bad),/^Error: Native secure random unavailable\.$/);

const {default:ts}=await import('typescript');
const {default:vm}=await import('node:vm');
const nativeSource=fs.readFileSync('experiments/offline-powersync/protected-storage-native.ts','utf8');
const nativeJs=ts.transpileModule(nativeSource,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
let nativeConstructed=0, nativeClosed=0, nativeChecks=[], cipherEnabled=true, pragmaVersion='4.6.1', pageError=null, initError=null, closeError=null;
class NativeDbDouble {
  constructor(options){nativeConstructed++;assert.equal(options.database.sqliteOptions.encryptionKey,expectedKey);}
  async init(){if(initError)throw initError;}
  async getAll(query){nativeChecks.push(query);if(query==='PRAGMA cipher_version')return [{cipher_version:pragmaVersion}];if(pageError)throw pageError;return [{name:'test'}];}
  async close(){nativeClosed++;if(closeError)throw closeError;}
}
uuidIndex=0;
const nativeExports={};
const nativeMocks={
  '@powersync/react-native':{PowerSyncDatabase:NativeDbDouble},
  'react-native':{Platform:{OS:'android'}},
  'expo-modules-core':{uuid:{v4:()=>fixtureUuids[uuidIndex++]}},
  './protected-storage-key':{keyFromAndroidSecureUuids},
  './protected-storage-router':{},
  '../../src/services/offline-identity-storage':{},
  './protected-storage-cutover':{},
  './protected-storage-ledger':{},
  './local-storage-schema':{localStorageSchema:{}},
  '@op-engineering/op-sqlite':{isSQLCipher:()=>cipherEnabled},
};
vm.runInNewContext(nativeJs,{exports:nativeExports,crypto:undefined,require:name=>{
  assert.ok(name in nativeMocks,name);return nativeMocks[name];
}});
assert.equal(await nativeExports.createNativeProtectedStorageKey(),expectedKey,'actual Android path needs no Web Crypto');
assert.equal(uuidIndex,4);
await assert.rejects(nativeExports.createNativeProtectedStorageKey(),/Native secure random unavailable/);
const probeFilename='ucapsa-probe-00000000-0000-0000-0000-000000000003.sqlite';
cipherEnabled=false;
await assert.rejects(nativeExports.openProtectedProbeDatabase(probeFilename,expectedKey),/Native SQLCipher required/);
assert.equal(nativeConstructed,0,'plaintext binary cannot create any DB');
cipherEnabled=true;
await assert.rejects(nativeExports.openProtectedProbeDatabase('ucapsa-private-00000000-0000-0000-0000-000000000003.sqlite',expectedKey),/Invalid protected database configuration/);
assert.equal(nativeConstructed,0,'probe cannot open account namespace');
pragmaVersion='';
await assert.rejects(nativeExports.openProtectedProbeDatabase(probeFilename,expectedKey),/Native SQLCipher required/);
assert.equal(nativeClosed,1);
pragmaVersion='4.6.1';
pageError=Error('file is not a database');
await assert.rejects(nativeExports.openProtectedProbeDatabase(probeFilename,expectedKey),/file is not a database/);
assert.equal(nativeClosed,2);
pageError=null;
initError=Error('initialization failed');closeError=Error('close failed');
await assert.rejects(nativeExports.openProtectedProbeDatabase(probeFilename,expectedKey),/initialization failed/);
initError=null;closeError=null;
const nativeOpened=await nativeExports.openProtectedProbeDatabase(probeFilename,expectedKey);
assert.equal(nativeOpened.cipherVersion,'4.6.1');
assert.equal(nativeChecks.at(-1),'SELECT name FROM sqlite_master LIMIT 1');
await nativeOpened.close();
console.log('PASS: Android bridge without Web Crypto, four native random chunks, invalid/repeated UUIDs, unavailable source, native cipher preflight, forced page read, namespace, cleanup and exact error preservation (native doubles)');

// Source-gated selection occurs once at module startup; both the adapter
// and session runtime consume exactly the selected router, never two stores.
const selectionSource=fs.readFileSync('src/services/offline/local-storage-selection.native.ts','utf8');
assert.ok(selectionSource.includes('const PROTECTED_ANDROID_TEST_CERTIFIED = false;'),'manual device certification is required before enabling migration');
let selectionCalls=0;
const nativeSelection=(certified,platform,pkg,flag)=>{
  const source=certified?selectionSource.replace('PROTECTED_ANDROID_TEST_CERTIFIED = false','PROTECTED_ANDROID_TEST_CERTIFIED = true'):selectionSource;
  const exports={};
  const modules={
    'expo-constants':{__esModule:true,default:{expoConfig:{android:{package:pkg}}}},
    'react-native':{Platform:{OS:platform}},
    '../../../experiments/offline-powersync/protected-storage-native':{createNativeProtectedStorageRouter:legacy=>{selectionCalls++;return {storage:{protected:true},legacy}}},
  };
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,
    {exports,require:n=>{assert.ok(n in modules,n);return modules[n]},process:{env:{EXPO_PUBLIC_UCAPSA_OFFLINE_TEST:flag}}});
  return exports;
};
const legacyDouble={};
for(const [certified,platform,pkg,flag] of [
  [false,'android','com.jjcc2000.ucapsaapp.test','true'],
  [true,'android','com.jjcc2000.ucapsaapp','true'],
  [true,'ios','com.jjcc2000.ucapsaapp.test','true'],
  [true,'android','com.jjcc2000.ucapsaapp.test','false'],
]){
  const choice=nativeSelection(certified,platform,pkg,flag).selectLocalStorage(legacyDouble);
  assert.equal(choice.router,null);assert.equal(choice.storage,legacyDouble);
}
assert.equal(selectionCalls,0);
const choice=nativeSelection(true,'android','com.jjcc2000.ucapsaapp.test','true').selectLocalStorage(legacyDouble);
assert.equal(choice.storage,choice.router.storage);
assert.equal(choice.router.legacy,legacyDouble);
assert.equal(selectionCalls,1);
const sessionSelectionSource=fs.readFileSync('src/services/offline/protected-session-runtime.native.ts','utf8');
const sessionSelectionJs=ts.transpileModule(sessionSelectionSource,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
let bridgeCalls=0;
for(const router of [null,choice.router]){
  const exports={};vm.runInNewContext(sessionSelectionJs,{exports,require:n=>({
    './local-storage':{protectedStorageRouter:router},
    '../../../experiments/offline-powersync/protected-storage-session.native':{createNativeProtectedStorageSession:r=>{bridgeCalls++;assert.equal(r,choice.router);return {router:r}}},
  })[n]});
  assert.equal(exports.protectedSessionRuntime?.router??null,router);
}
assert.equal(bridgeCalls,1);
console.log('PASS: migration selection locked by source, Android TEST only, adapter and session share one router, no secondary storage.');
