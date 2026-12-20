import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const code=ts.transpileModule(fs.readFileSync('src/hooks/useSession.tsx','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const asyncUtils={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/utils/async.utils.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{exports:asyncUtils,Error});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
const drain=async()=>{for(let i=0;i<100;i++)await Promise.resolve();};
const A='10000000-0000-0000-0000-000000000001', B='20000000-0000-0000-0000-000000000002';
const customer=(id,role='member')=>({id,user_id:id,role});
function harness({grant=null,initial=deferred(),profiles={},platform='android',verifiedUserId,timeoutLabels=[],verifiedResponse,cacheRead,protectedRuntime=null}={}) {
  let ix=0,dirty=true,state,callback,recovery,clears=0,remembers=0,fetches=0;
  const slots=[],effects=[],refs=[];
  const depsEqual=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));
  const react={
    createContext:()=>({Provider:'Provider'}),useContext:()=>state,
    useState(initial){const at=ix++;if(!(at in slots))slots[at]=initial;return [slots[at],v=>{const next=typeof v==='function'?v(slots[at]):v;if(!Object.is(slots[at],next)){slots[at]=next;dirty=true}}]},
    useRef(v){const at=ix++;return refs[at]??(refs[at]={current:v})},
    useMemo(fn){ix++;return fn()},
    useEffect(fn,deps){const at=ix++;if(!depsEqual(effects[at]?.deps,deps)){const old=effects[at];effects[at]={deps,cleanup:old?.cleanup,fn,pending:true}}},
  };
  const noop=async()=>{};
  let sessionResponse=initial.promise, currentAuthId=A;
  const timeouts=new Map();
  const cache=id=>profiles[id] ? {profile:profiles[id],cachedAt:'2026-12-13'} : null;
  const module={
    'react':react,'react/jsx-runtime':{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})},
    'react-native':{Platform:{OS:platform},AppState:{currentState:'active',addEventListener:()=>({remove(){}})}},
    '../constants/roleCapabilities':{getRoleCapabilities:role=>({isStaff:['admin','super_admin','trainer'].includes(role)})},
    '../constants/preregistrationFeature':{preregistrationEnabled:false},
    '../lib/client-diagnostics':{devWarn:()=>{}},
    '../services/achievements.service':{clearAchievementCacheForUser:noop},
    '../services/auth.service':{getCurrentSession:()=>sessionResponse,getVerifiedCurrentUser:async()=>verifiedResponse??({data:{user:{id:verifiedUserId??currentAuthId}},error:null}),signOutLocal:async()=>({error:null}),subscribeToAuthState:cb=>{callback=cb;return {data:{subscription:{unsubscribe(){}}}}}},
    '../services/network-recovery.service':{subscribeToNetworkRecovery:cb=>{recovery=cb;return ()=>{}}},
    '../services/home-cache.service':{clearHomeCache:noop},'../services/client-read-cache.service':{clearClientReadCache:noop},'../services/local-dog-photos.service':{clearLocalDogPhotos:noop},'../services/practice.service':{clearPracticeActivityCache:noop},
    '../services/notifications.service':{disableStoredExpoPushToken:noop},
    '../services/profiles.service':{getProfileByUserId:id=>{fetches++;return profiles[id]?.remote?.promise??Promise.resolve(profiles[id]??null)}},
    '../services/dog-preregistration.service':{claimMyFirstPreregisteredDogs:noop,claimMyPreregisteredDogs:noop,previewMyPreregisteredDogs:noop},
    '../services/preregistration-link-requests.service':{requestMyPreregistrationLinkReview:noop},
    '../services/offline-identity.service':{clearVerifiedLocalUser:async()=>{clears++},isCustomerRole:r=>r==='client'||r==='member',readVerifiedLocalUser:async()=>grant,rememberVerifiedLocalUser:async()=>{remembers++}},
    '../services/offline/protected-session-runtime': {protectedSessionRuntime:protectedRuntime},
    '../services/profile-cache.service':{readCachedProfile:async id=>cacheRead?cacheRead(id):cache(id),writeCachedProfile:async()=>new Date().toISOString(),removeCachedProfile:noop},
    '../utils/async.utils':{withOperationTimeout:(p,ms,label)=>{if(!timeoutLabels.includes(label))return p;const gate=deferred();timeouts.set(label,gate);return Promise.race([p,gate.promise])},isRecoverableSessionError:asyncUtils.isRecoverableSessionError},
  };
  const exports={};vm.runInNewContext(code,{exports,require:n=>{assert.ok(n in module,n);return module[n]},Date,Promise,Error,setTimeout:()=>0,clearTimeout:()=>{},setInterval:()=>0,clearInterval:()=>{}});
  async function settle(){for(let n=0;n<25;n++){if(dirty){dirty=false;ix=0;state=exports.SessionProvider({children:null}).props.value;for(const e of effects){if(e?.pending){e.pending=false;e.cleanup?.();e.cleanup=e.fn();}}}await drain();if(!dirty)break;}return state}
  return {settle,initial,reconnect:()=>recovery(),setSessionResponse:value=>{sessionResponse=Promise.resolve(value)},event:(...a)=>{currentAuthId=a[1]?.user?.id??null;callback(...a)},timeout:label=>timeouts.get(label).reject(Error(label+'_timeout')),get clears(){return clears},get remembers(){return remembers},get fetches(){return fetches}};
}
const grant={user:{id:A,created_at:new Date(Date.now()-7*86400000).toISOString()},role:'member'};
const pendingGrant=deferred();
let h=harness({grant:pendingGrant.promise,profiles:{[A]:customer(A)}});
let waiting=await h.settle();assert.equal(waiting.localIdentityReady,false);assert.equal(waiting.user,null);
pendingGrant.resolve(grant);
let s=await h.settle();assert.equal(s.localIdentityReady,true);assert.equal(s.localReadOnly,true);assert.equal(s.session,null);assert.equal(s.loading,false);assert.equal(s.role,'member');assert.equal(h.fetches,0,'local read does not wait for session');
h.initial.resolve({data:{session:null},error:Error('revoked session')});s=await h.settle();assert.equal(s.user,null);assert.equal(s.localReadOnly,false);assert.ok(h.clears);
// Empty local Auth session and transient network failures must not remove an
// old verified local account or make the saved screen disappear.
h=harness({grant,profiles:{[A]:customer(A)}});s=await h.settle();
h.initial.resolve({data:{session:null},error:null});s=await h.settle();
assert.equal(s.localReadOnly,true);assert.equal(s.user.id,A);assert.equal(h.clears,0);
h=harness({grant,profiles:{[A]:customer(A)}});s=await h.settle();
h.initial.resolve({data:{session:null},error:Error('network timeout')});s=await h.settle();
assert.equal(s.localReadOnly,true);assert.equal(s.user.id,A);assert.equal(h.clears,0);
h.setSessionResponse({data:{session:{user:{id:A}}},error:null});h.reconnect();s=await h.settle();
assert.equal(s.localReadOnly,false,'network recovery verifies original session');assert.equal(s.user.id,A);
const remote=deferred();h=harness({grant,profiles:{[A]:customer(A),[B]:{...customer(B,'admin'),remote}}});
s=await h.settle();assert.equal(s.user.id,A);
h.event('SIGNED_IN',{user:{id:B}});s=await h.settle();assert.equal(s.user.id,B);assert.equal(s.localReadOnly,false);assert.equal(s.isAdmin,false);assert.equal(s.role,null);
h.initial.resolve({data:{session:{user:{id:A}}},error:null});s=await h.settle();assert.equal(s.user.id,B,'late startup cannot restore previous account');
h.event('SIGNED_OUT',null);await h.settle();remote.resolve(customer(B,'admin'));s=await h.settle();assert.equal(s.user,null);assert.equal(s.isAdmin,false);
h=harness({grant,profiles:{[A]:customer(A,'admin')}});s=await h.settle();assert.equal(s.localReadOnly,false);assert.equal(s.user,null);
h=harness({grant,profiles:{[A]:customer(A)},platform:'web'});s=await h.settle();assert.equal(s.localReadOnly,false);assert.equal(s.user,null);
// A running customer loses connectivity while refreshing their profile: the
// verified grant restores local navigation, without needing an app restart.
const runningProfiles={[A]:customer(A)};
h=harness({grant,profiles:runningProfiles});await h.settle();
h.initial.resolve({data:{session:{user:{id:A}}},error:null});s=await h.settle();assert.equal(s.localReadOnly,false);
const failedRefresh=deferred();runningProfiles[A]={...customer(A),remote:failedRefresh};
const refresh=s.refreshProfile().catch(()=>{});failedRefresh.reject(Error('network timeout'));await refresh;s=await h.settle();
assert.equal(s.localReadOnly,true);assert.equal(s.user.id,A);assert.equal(s.isAdmin,false);
console.log('PASS: session provider local-before-network, revoked identity, late startup/account change, stale staff response, cached staff rejection, web isolation');


// Staff continuity never accepts a cached role or a different account.
for (const role of ['trainer','admin','super_admin']) {
  const staffProfiles = {[A]:customer(A,role)};
  h=harness({profiles:staffProfiles});
  await h.settle();
  h.initial.resolve({data:{session:{user:{id:A}}},error:null});
  s=await h.settle();
  assert.equal(s.role,role);
  assert.equal(s.staffSessionContinuity,false);
  const failed=deferred();staffProfiles[A]={...customer(A,role),remote:failed};
  const first=s.refreshProfile().catch(()=>{});
  failed.reject(Error('network timeout'));await first;s=await h.settle();
  assert.equal(s.staffSessionContinuity,true);
  assert.equal(s.role,role);
  assert.equal(s.session.user.id,A);
  assert.equal(s.localReadOnly,false,'staff proof is not customer grant');
  // Reconnection uses profile refresh, not a new cold boot that replaces the UI.
  const recover=deferred();staffProfiles[A]={...customer(A,role),remote:recover};
  h.reconnect();s=await h.settle();assert.equal(s.role,role);assert.equal(s.staffSessionContinuity,true);
  recover.resolve(customer(A,role));s=await h.settle();
  assert.equal(s.role,role);assert.equal(s.staffSessionContinuity,false);
  // A definitive authorization failure must remove all staff role flags.
  const denied=deferred();staffProfiles[A]={...customer(A,role),remote:denied};
  const last=s.refreshProfile().catch(()=>{});
  denied.reject(Object.assign(Error('permission denied'),{status:403}));await last;s=await h.settle();
  assert.equal(s.role,null);assert.equal(s.isStaff,false);assert.equal(s.staffSessionContinuity,false);
}
const cachedStaff=deferred();
h=harness({profiles:{[A]:{...customer(A,'admin'),remote:cachedStaff}}});await h.settle();
h.initial.resolve({data:{session:{user:{id:A}}},error:null});s=await h.settle();
assert.equal(s.isAdmin,false);cachedStaff.reject(Error('network timeout'));s=await h.settle();
assert.equal(s.staffSessionContinuity,false);assert.equal(s.role,null);
h=harness({profiles:{[A]:customer(A,'admin')},verifiedUserId:B});await h.settle();
h.initial.resolve({data:{session:{user:{id:A}}},error:null});s=await h.settle();
assert.equal(s.isAdmin,false,'mismatching verified Auth identity fails closed');
assert.equal(s.staffSessionContinuity,false);
const switchedProfiles={[A]:customer(A,'trainer'),[B]:customer(B)};
h=harness({profiles:switchedProfiles});await h.settle();
h.initial.resolve({data:{session:{user:{id:A}}},error:null});s=await h.settle();
const later=deferred();switchedProfiles[A]={...customer(A,'trainer'),remote:later};
const oldRefresh=s.refreshProfile().catch(()=>{});
h.event('SIGNED_OUT',null);s=await h.settle();
later.reject(Error('network timeout'));await oldRefresh;s=await h.settle();
assert.equal(s.user,null);assert.equal(s.staffSessionContinuity,false);assert.equal(s.isStaff,false);
console.log('PASS: staff process-local continuity across network failure/recovery, cold boot denied, Auth mismatch, definitive denial, sign-out race.');
// An explicit authorization status must override even a network-like message.
const deniedProfiles={[A]:customer(A,'super_admin')};
h=harness({profiles:deniedProfiles});await h.settle();
h.initial.resolve({data:{session:{user:{id:A}}},error:null});s=await h.settle();
const forbidden=deferred();deniedProfiles[A]={...customer(A,'super_admin'),remote:forbidden};
const forbiddenRefresh=s.refreshProfile().catch(()=>{});
forbidden.reject(Object.assign(Error('network policy denied'),{status:403}));await forbiddenRefresh;s=await h.settle();
assert.equal(s.staffSessionContinuity,false);assert.equal(s.isAdmin,false);
// Same account changed to a less privileged role on reconnection.
const downgradeProfiles={[A]:customer(A,'super_admin'),[B]:customer(B)};
h=harness({profiles:downgradeProfiles});await h.settle();
h.initial.resolve({data:{session:{user:{id:A}}},error:null});s=await h.settle();
const offlineAdmin=deferred();downgradeProfiles[A]={...customer(A,'super_admin'),remote:offlineAdmin};
const offlineRefresh=s.refreshProfile().catch(()=>{});
offlineAdmin.reject(Error('network timeout'));await offlineRefresh;s=await h.settle();
assert.equal(s.staffSessionContinuity,true);
downgradeProfiles[A]=customer(A,'trainer');h.reconnect();s=await h.settle();
assert.equal(s.role,'trainer');assert.equal(s.isAdmin,false);
const afterSwitch=deferred();downgradeProfiles[B]={...customer(B),remote:afterSwitch};
h.event('SIGNED_IN',{user:{id:B}});s=await h.settle();
assert.equal(s.user.id,B);assert.equal(s.staffSessionContinuity,false);assert.equal(s.isStaff,false);
afterSwitch.resolve(customer(B));s=await h.settle();assert.equal(s.role,'member');

// Disk-only boot is bounded, without waiting for Auth or accepting a late grant.
const stalled=deferred();
h=harness({grant:stalled.promise,profiles:{[A]:customer(A)},timeoutLabels:['local identity startup']});
s=await h.settle();assert.equal(s.localIdentityReady,false);
h.timeout('local identity startup');s=await h.settle();
assert.equal(s.localIdentityReady,true);assert.equal(s.user,null);assert.equal(s.localReadOnly,false);
stalled.resolve(grant);s=await h.settle();assert.equal(s.user,null,'late grant must never publish after expiry');
h.initial.resolve({data:{session:null},error:null});s=await h.settle();
assert.equal(h.clears,0,'disk timeout is not revocation');assert.equal(s.loading,false);
h.reconnect();s=await h.settle();assert.equal(s.localReadOnly,true,'event retry restores disk grant');
// A stalled second cache read must not prevent a remote profile load.
h=harness({cacheRead:()=>new Promise(()=>{}),profiles:{[A]:customer(A)},timeoutLabels:['local profile']});
await h.settle();h.initial.resolve({data:{session:{user:{id:A}}},error:null});
s=await h.settle();assert.equal(h.fetches,0);h.timeout('local profile');s=await h.settle();
assert.equal(s.role,'member');assert.equal(h.fetches,1);
// Same explicit rejection across initial Auth, cached profile refresh and running customer.
for(const status of [401,403]){
  const denied=()=>Object.assign(Error('network policy denied'),{status});
  h=harness({grant,profiles:{[A]:customer(A)}});await h.settle();
  h.initial.resolve({data:{session:null},error:denied()});s=await h.settle();
  assert.equal(s.localReadOnly,false);assert.equal(s.user,null);assert.ok(h.clears);
  const bootDenied=deferred();
  h=harness({grant,profiles:{[A]:{...customer(A),remote:bootDenied}}});await h.settle();
  h.initial.resolve({data:{session:{user:{id:A}}},error:null});s=await h.settle();
  assert.equal(s.localReadOnly,true);
  bootDenied.reject(denied());s=await h.settle();
  assert.equal(s.localReadOnly,false);assert.equal(s.role,null);assert.ok(h.clears);
  const p={[A]:customer(A)};
  h=harness({grant,profiles:p});await h.settle();h.initial.resolve({data:{session:{user:{id:A}}},error:null});s=await h.settle();
  const failure=deferred();p[A]={...customer(A),remote:failure};const refresh=s.refreshProfile().catch(()=>{});
  failure.reject(denied());await refresh;s=await h.settle();
  assert.equal(s.role,null);assert.equal(s.localReadOnly,false);assert.ok(h.clears);
  const eventDenied=deferred();p[A]={...customer(A),remote:eventDenied};h.event('USER_UPDATED',{user:{id:A}});await h.settle();
  eventDenied.reject(denied());s=await h.settle();assert.equal(s.role,null);assert.equal(s.localReadOnly,false);
}
h=harness({grant,profiles:{[A]:customer(A)},verifiedResponse:{data:{user:null},error:{status:403,message:'network policy denied'}}});
await h.settle();h.initial.resolve({data:{session:{user:{id:A}}},error:null});s=await h.settle();
assert.equal(s.localReadOnly,false);assert.equal(s.role,null);assert.ok(h.clears);assert.equal(h.remembers,0);
console.log('PASS: bounded disk startup, late grant discarded, event retry, bounded cached profile, explicit 401/403 and verified identity denial.');
// A late successful profile from startup must not re-authorize after a newer denial.
const staleBoot=deferred(), newestDenied=deferred();
const raceProfiles={[A]:{...customer(A),remote:staleBoot}};
h=harness({grant,profiles:raceProfiles});await h.settle();
h.initial.resolve({data:{session:{user:{id:A}}},error:null});s=await h.settle();
raceProfiles[A]={...customer(A),remote:newestDenied};
const newer=s.refreshProfile().catch(()=>{});
newestDenied.reject({status:403,message:'network policy denied'});await newer;s=await h.settle();
assert.equal(s.role,null);assert.equal(s.localReadOnly,false);
staleBoot.resolve(customer(A));s=await h.settle();
assert.equal(s.role,null);assert.equal(s.localReadOnly,false);assert.equal(h.remembers,0);
console.log('PASS: revoked identity cannot be restored by an older successful profile response.');


// Auth can emit TOKEN_REFRESHED/SIGNED_IN before the disk-only boot read
// finishes. Neither event is evidence that the saved account changed.
for (const event of ['TOKEN_REFRESHED', 'SIGNED_IN']) {
  const disk = deferred(), remote = deferred();
  h=harness({grant:disk.promise,profiles:{[A]:{...customer(A),remote}}});
  await h.settle();
  h.event(event,{user:{id:A}});
  s=await h.settle();
  assert.equal(s.localIdentityReady,false,'do not choose public fallback while replacement local read is pending');
  disk.resolve(grant);s=await h.settle();
  assert.equal(h.clears,0,'matching grant must survive early Auth event');
  assert.equal(s.localReadOnly,true,'matching grant must restore original navigation');
  remote.reject(Error('network timeout'));s=await h.settle();
  assert.equal(s.localReadOnly,true);
  assert.equal(s.role,'member');
}
// A pending disk read must never authorize another user or restore after logout.
const otherDisk=deferred(), otherRemote=deferred();
h=harness({grant:otherDisk.promise,profiles:{[A]:customer(A),[B]:{...customer(B),remote:otherRemote}}});
await h.settle();h.event('SIGNED_IN',{user:{id:B}});await h.settle();
otherDisk.resolve(grant);s=await h.settle();
assert.equal(s.user.id,B);assert.equal(s.localReadOnly,false);assert.ok(h.clears);
otherRemote.reject(Error('network timeout'));await h.settle();
const logoutDisk=deferred();
h=harness({grant:logoutDisk.promise,profiles:{[A]:customer(A)}});
await h.settle();h.event('SIGNED_IN',{user:{id:A}});await h.settle();
h.event('SIGNED_OUT',null);await h.settle();
logoutDisk.resolve(grant);s=await h.settle();
assert.equal(s.user,null);assert.equal(s.localReadOnly,false);
console.log('PASS: early Auth events preserve matching local identity, mismatched identity and logout fail closed.');

// Cached Auth and a plaintext profile cannot replace the verified device grant.
for (const role of ['client','member']) {
  const remote = deferred();
  h = harness({profiles:{[A]:{...customer(A,role),remote}}});
  await h.settle();
  h.initial.resolve({data:{session:{user:{id:A}}},error:null});
  s = await h.settle();
  assert.equal(s.role,null,'cached profile alone must not authorize private navigation');
  remote.reject(Error('network timeout'));s=await h.settle();
  assert.equal(s.role,null);assert.equal(s.localReadOnly,false);
}
// A second cached read must not promote a previously verified client.
const heldProfile=deferred();
let reads=0;
const clientGrant={user:{id:A},role:'client'};
h=harness({grant:clientGrant,profiles:{[A]:{...customer(A,'member'),remote:heldProfile}},
  cacheRead:async()=>({profile:customer(A,++reads===1?'client':'member'),cachedAt:'2026-12-13'})});
s=await h.settle();assert.equal(s.role,'client');
h.initial.resolve({data:{session:{user:{id:A}}},error:null});
s=await h.settle();
assert.notEqual(s.role,'member','cache must not elevate a verified client to member');
heldProfile.reject(Error('network timeout'));s=await h.settle();
assert.notEqual(s.role,'member');
console.log('PASS: private cold navigation requires matching verified identity and role, not cached Auth/profile alone.');

// The selected runtime uses the actual candidate coordinator and router,
// not a fabricated grant returned directly to the SessionProvider.
function importTs(file, modules={}) {
  const exports={};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,
    {exports,require:n=>{assert.ok(n in modules,n);return modules[n]},Error,Promise,Date});
  return exports;
}
const keyModule=importTs('src/services/offline/local-storage-keys.ts');
const {createProtectedStorageRouter}=importTs('experiments/offline-powersync/protected-storage-router.ts',{'../../src/services/offline/local-storage-keys':keyModule});
const {createProtectedStorageSession}=importTs('experiments/offline-powersync/protected-storage-session.core.ts');
function disk(initial=[]) {
  const m=new Map(initial);
  return {getItem:async k=>m.get(k)??null,setItem:async(k,v)=>{m.set(k,v)},removeItem:async k=>{m.delete(k)},getAllKeys:async()=>[...m.keys()],multiGet:async keys=>keys.map(k=>[k,m.get(k)??null]),multiRemove:async keys=>keys.forEach(k=>m.delete(k))};
}
function protectedFixture(role) {
  let identity={user:{id:A},role,purpose:'protected-local-read'}, remoteRole=role, remoteError, remoteCalls=0, opens=0;
  const key=keyModule.storageKeys.profile;
  const cache=({user_id,role})=>({version:1,cachedAt:'2026-12-20T00:00:00Z',profile:{user_id,role}});
  const stores=new Map([[A,disk([[key(A),JSON.stringify(cache({user_id:A,role}))]])]]);
  const router=createProtectedStorageRouter(disk(),()=>({
    async openAccount(access,permit){opens++;if(!stores.has(access.scope)){assert.ok(permit);stores.set(access.scope,disk());}return stores.get(access.scope)},
    async lock(){},async revoke(){},
  }));
  const readProfile=async(id,backend=router.storage)=>{const raw=await backend.getItem(key(id));return raw?JSON.parse(raw):null};
  const runtime=createProtectedStorageSession({router,readGrant:async()=>identity,readProfile,
    verifyRemote:async id=>{remoteCalls++;if(remoteError)throw remoteError;return {user:{id},profile:{user_id:id,role:remoteRole}}},
    isRecoverableError:asyncUtils.isRecoverableSessionError,isAppRole:r=>['client','member','trainer','admin','super_admin'].includes(r),
    writeProfile:async(profile,backend)=>{await backend.setItem(key(profile.user_id),JSON.stringify(cache(profile)));return '2026-12-20T00:00:00Z'},
    rememberGrant:async(user,role,check)=>{check();identity={user,role,purpose:'protected-local-read'}},clearGrant:async()=>{identity=null},
  });
  return {runtime,router,readProfile,setRole:r=>{remoteRole=r},setError:e=>{remoteError=e},get calls(){return remoteCalls},get opens(){return opens}};
}
for(const role of ['client','member','trainer','admin','super_admin']){
  const f=protectedFixture(role);
  h=harness({protectedRuntime:f.runtime,cacheRead:id=>f.readProfile(id),profiles:{[A]:customer(A,role)}});
  s=await h.settle();
  assert.equal(s.role,role);assert.equal(s.user.id,A);assert.equal(s.session,null);
  assert.equal(s.localReadOnly,true);assert.equal(s.loading,false);
  assert.equal(s.staffSessionContinuity,['trainer','admin','super_admin'].includes(role));
  assert.equal(f.calls,0,'protected cold startup performs no network verification');
  assert.equal(h.fetches,0,'old profile transport not used for protected startup');
  h.initial.resolve({data:{session:null},error:Error('network timeout')});s=await h.settle();
  assert.equal(s.role,role);
  const lease=f.router.acquireProtectedAccount(A), opens=f.opens;
  h.event('SIGNED_IN',{user:{id:A}});s=await h.settle();
  assert.equal(s.role,role);assert.equal(s.localReadOnly,false);assert.equal(s.session.user.id,A);
  assert.equal(f.opens,opens,'same-role Auth refresh keeps account database open');
  lease.assertCurrent(); // original lease survives successful remote revalidation
  f.setError(Error('network request failed'));
  await s.refreshProfile().catch(()=>{});s=await h.settle();
  assert.equal(s.role,role);assert.equal(s.localReadOnly,true);
  lease.assertCurrent();
  f.setError(Object.assign(Error('network request failed'),{status:403}));
  await s.refreshProfile().catch(()=>{});s=await h.settle();
  assert.equal(s.role,null);assert.equal(s.localReadOnly,false);
  assert.throws(()=>lease.assertCurrent());
  assert.equal(await f.runtime.restoreAccount(()=>{}),null);
}
// A restored staff grant is unusable by a second account and the old lease
// is revoked as soon as Auth switches, not after remote work completes.
const f=protectedFixture('admin');
h=harness({protectedRuntime:f.runtime,cacheRead:id=>f.readProfile(id),profiles:{[A]:customer(A,'admin'),[B]:customer(B,'client')}});
s=await h.settle();assert.equal(s.role,'admin');
const previousLease=f.router.acquireProtectedAccount(A);
f.setRole('client');
h.event('SIGNED_IN',{user:{id:B}});s=await h.settle();
assert.equal(s.user.id,B);assert.equal(s.role,'client');assert.equal(s.isAdmin,false);
assert.throws(()=>previousLease.assertCurrent());
await s.signOut();s=await h.settle();
assert.equal(s.user,null);assert.equal(s.role,null);
assert.equal(await f.runtime.restoreAccount(()=>{}),null);
console.log('PASS: real provider + protected coordinator/router all five roles, cold local read, no V2, no duplicate profile transport, same lease on reconnect, denial, switch and logout.');
