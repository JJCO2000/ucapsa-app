import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const code=ts.transpileModule(fs.readFileSync('src/hooks/useSession.tsx','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
const drain=async()=>{for(let i=0;i<15;i++)await Promise.resolve();};
const A='10000000-0000-0000-0000-000000000001', B='20000000-0000-0000-0000-000000000002';
const customer=(id,role='member')=>({id,user_id:id,role});
function harness({grant=null,initial=deferred(),profiles={},platform='android',verifiedUserId=A}={}) {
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
  let sessionResponse=initial.promise;
  const cache=id=>profiles[id] ? {profile:profiles[id],cachedAt:'2026-12-13'} : null;
  const module={
    'react':react,'react/jsx-runtime':{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})},
    'react-native':{Platform:{OS:platform},AppState:{currentState:'active',addEventListener:()=>({remove(){}})}},
    '../constants/roleCapabilities':{getRoleCapabilities:role=>({isStaff:['admin','super_admin','trainer'].includes(role)})},
    '../constants/preregistrationFeature':{preregistrationEnabled:false},
    '../lib/client-diagnostics':{devWarn:()=>{}},
    '../services/achievements.service':{clearAchievementCacheForUser:noop},
    '../services/auth.service':{getCurrentSession:()=>sessionResponse,getVerifiedCurrentUser:async()=>({data:{user:{id:verifiedUserId}},error:null}),signOutLocal:async()=>({error:null}),subscribeToAuthState:cb=>{callback=cb;return {data:{subscription:{unsubscribe(){}}}}}},
    '../services/network-recovery.service':{subscribeToNetworkRecovery:cb=>{recovery=cb;return ()=>{}}},
    '../services/home-cache.service':{clearHomeCache:noop},'../services/client-read-cache.service':{clearClientReadCache:noop},'../services/local-dog-photos.service':{clearLocalDogPhotos:noop},'../services/practice.service':{clearPracticeActivityCache:noop},
    '../services/notifications.service':{disableStoredExpoPushToken:noop},
    '../services/profiles.service':{getProfileByUserId:id=>{fetches++;return profiles[id]?.remote?.promise??Promise.resolve(profiles[id]??null)}},
    '../services/dog-preregistration.service':{claimMyFirstPreregisteredDogs:noop,claimMyPreregisteredDogs:noop,previewMyPreregisteredDogs:noop},
    '../services/preregistration-link-requests.service':{requestMyPreregistrationLinkReview:noop},
    '../services/offline-identity.service':{clearVerifiedLocalUser:async()=>{clears++},isCustomerRole:r=>r==='client'||r==='member',readVerifiedLocalUser:async()=>grant,rememberVerifiedLocalUser:async()=>{remembers++}},
    '../services/profile-cache.service':{readCachedProfile:async id=>cache(id),writeCachedProfile:async()=>new Date().toISOString(),removeCachedProfile:noop},
    '../utils/async.utils':{withOperationTimeout:p=>p,isLikelyNetworkError:e=>String(e).includes('network')},
  };
  const exports={};vm.runInNewContext(code,{exports,require:n=>{assert.ok(n in module,n);return module[n]},Date,Promise,Error,setTimeout:()=>0,clearTimeout:()=>{},setInterval:()=>0,clearInterval:()=>{}});
  async function settle(){for(let n=0;n<25;n++){if(dirty){dirty=false;ix=0;state=exports.SessionProvider({children:null}).props.value;for(const e of effects){if(e?.pending){e.pending=false;e.cleanup?.();e.cleanup=e.fn();}}}await drain();if(!dirty)break;}return state}
  return {settle,initial,reconnect:()=>recovery(),setSessionResponse:value=>{sessionResponse=Promise.resolve(value)},event:(...a)=>callback(...a),get clears(){return clears},get remembers(){return remembers},get fetches(){return fetches}};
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
