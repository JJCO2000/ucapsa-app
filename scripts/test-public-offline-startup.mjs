import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

// P0 regression: the preview at d2e84dc mounted a second customer interface
// when localReadOnly became true. Do not allow the retired implementation
// back into the runtime source tree, even through an intermediary component.
const retiredCustomerUi = /(?:LocalCustomerReadShell|LocalCustomerReadSections|LocalPracticeCapture|useRestrictedSnapshot|legacy-ui)/;
function retiredCustomerUiReferences(source, filename) {
  const tree = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true);
  const hits = [];
  function visit(node) {
    if ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && retiredCustomerUi.test(node.text)) {
      hits.push(`${filename}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1}: ${node.text}`);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return hits;
}
function auditRuntimeTree(dir) {
  return fs.readdirSync(dir, {withFileTypes:true}).flatMap(entry => {
    const filename = path.join(dir, entry.name);
    if (entry.isDirectory()) return auditRuntimeTree(filename);
    if (!entry.isFile() || !/\.[cm]?[jt]sx?$/.test(entry.name)) return [];
    return retiredCustomerUiReferences(fs.readFileSync(filename, 'utf8'), filename);
  });
}
// Negative controls reproduce the old root and a lazy intermediary import.
assert.ok(retiredCustomerUiReferences('if (localReadOnly && user) return <LocalCustomerReadShell />;', 'old-root.tsx').length > 0);
assert.ok(retiredCustomerUiReferences("const View = () => import('../../experiments/offline-powersync/legacy-ui/LocalCustomerReadShell');", 'lazy.tsx').length > 0);
assert.deepEqual(retiredCustomerUiReferences('if (localReadOnly) return <OfflineDataNotice />;', 'ordinary-route.tsx'), []);
const retiredReferences = auditRuntimeTree('src');
assert.equal(retiredReferences.length, 0, `P0: retired offline customer UI returned to runtime code:\n${retiredReferences.join('\n')}`);

// Execute the real components with lightweight JSX and hook doubles. This is not
// a native renderer nor proof of Android device behavior.
const jsx = (type, props) => ({ type, props });
const runtime = { jsx, jsxs: jsx, Fragment: 'Fragment' };
function load(path, modules, suffix = '') {
  const source = fs.readFileSync(path, 'utf8');
  const code = ts.transpileModule(source + suffix, {compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  }}).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require(name) {
    if (name === 'react/jsx-runtime') return runtime;
    assert.ok(Object.hasOwn(modules, name), `Unexpected dependency ${name} in ${path}`);
    return modules[name];
  }, Boolean });
  return exports;
}
const catalog = load('src/constants/guestServices.ts', {});
const brand = load('src/constants/brand.ts', {});
let selected = null;
const PublicStartupShell = load('src/components/layout/PublicStartupShell.tsx', {
  '@expo/vector-icons/MaterialIcons': 'Icon',
  'react': { useState: () => [selected, (fn) => { selected = fn(selected); }] },
  'react-native': { Pressable: 'Pressable', Text: 'Text', View: 'View', StyleSheet: { create: x => x } },
  '../../constants/brand': brand,
  '../../constants/guestServices': catalog,
  '../ui/Screen': { Screen: 'Screen' },
}).PublicStartupShell;
function flatten(node) {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  return [node, ...flatten(node.props?.children)];
}
const getButtons = tree => flatten(tree).filter(n => n.type === 'Pressable');
const textOf = tree => flatten(tree).filter(n => n.type === 'Text').map(n => n.props.children).join(' ');
let retryCount = 0;
const onRetry = () => { retryCount++; };
let tree = PublicStartupShell({startupError:null,onRetry});
assert.equal(getButtons(tree).length, 3);
assert.ok(textOf(tree).includes('Construir las bases'));
getButtons(tree)[1].props.onPress();
tree = PublicStartupShell({startupError:null,onRetry});
assert.ok(textOf(tree).includes(catalog.guestServices.school.description));
assert.equal(getButtons(tree)[1].props.accessibilityState.expanded, true);
getButtons(tree)[1].props.onPress();
assert.equal(selected,null);
tree = PublicStartupShell({startupError:'timeout',onRetry});
assert.equal(getButtons(tree).length, 4);
getButtons(tree)[0].props.onPress();
assert.equal(retryCount,1);
assert.ok(textOf(tree).includes('sin conexión'));

let state, platform;
const noop = () => {};
const native = { AppState: { currentState: 'active' }, Platform: {get OS(){return platform;}} };
const Stack = Object.assign(() => null, {Screen:'StackScreen',Protected:'ProtectedStack'});
const root = load('src/app/_layout.tsx', {
  'expo-router': {Stack}, 'expo-status-bar':{StatusBar:'StatusBar'},
  '../../experiments/offline-powersync/OfflinePreviewPanel':{OfflinePreviewPanel:'OfflinePreviewPanel'},
  'react': {useEffect:noop,useRef:value=>({current:value})}, 'react-native':native,
  '../components/domain/PreregistrationLinkPrompt':{PreregistrationLinkPrompt:'PreregistrationLinkPrompt'},
  '../components/layout/PublicStartupShell':{PublicStartupShell},
  'expo-network':{},
  '../services/foreground-sync.service':{},
  '../services/attendance-outbox.service':{subscribeAttendanceOutbox:()=>noop},
  '../services/network-recovery.service':{subscribeToNetworkRecovery:()=>noop},
  '../components/layout/WebAppShell':{WebAppShell:'WebAppShell'},
  '../components/ui/LoadingScreen':{LoadingScreen:'LoadingScreen'},
  '../lib/client-diagnostics':{devWarn:noop},
  '../hooks/useNotificationNavigation':{useNotificationNavigation:noop},
  '../hooks/useSession':{useSession:()=>state,SessionProvider:'SessionProvider'},
  '../hooks/useMemberAppearance':{MemberAppearanceProvider:'MemberAppearanceProvider'},
  '../services/attendance-sync.service':{flushPendingAttendanceOperations:noop},
  '../services/client-offline-sync.service':{warmClientOfflineData:noop},
  '../services/practice.service':{flushPendingPracticeSessions:noop},
  '../services/value-exposure-outbox.service':{flushPendingValueExposures:noop},
}, '\nexports.testRoot = RootNavigator;').testRoot;
for (platform of ['android','ios','web']) {
  for (const [loading,startupError] of [[true,null],[false,'timeout'],[false,null]]) {
    // Even a stale privileged role must not open the router during the gate.
    state = {loading,localIdentityReady:true,startupError,retryStartup:onRetry,user:{id:'synthetic'},isStaff:true,isTrainer:false,isOfflineFallback:false};
    const actual = root();
    if (loading || startupError) {
      assert.equal(actual.type, platform === 'web' ? 'LoadingScreen' : PublicStartupShell);
      assert.ok(!flatten(actual).some(n => n.type === Stack || n.type === 'PreregistrationLinkPrompt'));
    } else {
      assert.equal(actual.type,'WebAppShell');
      assert.ok(flatten(actual).some(n=>n.type===Stack));
    }
  }
}
// Same original navigator during local startup, loss of network and recovery.
// A JSX test double checks component identity, not a physical Android renderer.
for (platform of ['android','ios']) {
  const verified={loading:false,localIdentityReady:true,startupError:null,retryStartup:onRetry,user:{id:'customer'},isStaff:false,isTrainer:false,isOfflineFallback:false,localReadOnly:false,usingCachedProfile:false};
  state={...verified,user:null,loading:true,localIdentityReady:false};
  assert.equal(root().type,'LoadingScreen','disk identity resolution must not flash public alternative');
  state=verified;
  const online=root();
  assert.equal(online.type,'WebAppShell');
  const originalStack=flatten(online).find(n=>n.type===Stack);
  assert.ok(originalStack);
  for (const loading of [false,true]) {
    state={...verified,loading,isOfflineFallback:true,localReadOnly:true,usingCachedProfile:true};
    const offline=root();
    assert.equal(offline.type,online.type);
    assert.deepEqual(flatten(offline).find(n=>n.type===Stack),originalStack);
    assert.ok(!flatten(offline).some(n=>n.type==='PreregistrationLinkPrompt'));
  }
  state=verified;
  assert.deepEqual(flatten(root()).find(n=>n.type===Stack),originalStack);
  // A cached profile alone, a missing identity, or stale staff privileges
  // do not constitute a verified local customer grant.
  for (const patch of [
    {localReadOnly:false}, {isStaff:true}, {startupError:'revoked'},
  ]) {
    state={...verified,isOfflineFallback:true,usingCachedProfile:true,localReadOnly:true,...patch};
    const result=root();
    assert.equal(result.type,PublicStartupShell);
    assert.ok(!flatten(result).some(n=>n.type===Stack));
  }
}
// A staff role freshly verified in this process keeps the original Stack
// on transient failure. Cold cached staff and revoked staff remain blocked.
for (platform of ['android','ios']) {
  const verifiedStaff={loading:false,localIdentityReady:true,startupError:null,retryStartup:onRetry,user:{id:'staff'},isStaff:true,isTrainer:true,isOfflineFallback:false,localReadOnly:false,usingCachedProfile:false,staffSessionContinuity:false};
  state=verifiedStaff;
  const original=flatten(root()).find(n=>n.type===Stack);
  state={...verifiedStaff,isOfflineFallback:true,usingCachedProfile:true,staffSessionContinuity:true};
  assert.deepEqual(flatten(root()).find(n=>n.type===Stack),original);
  assert.ok(!flatten(root()).some(n=>n.type==='PreregistrationLinkPrompt'));
  state={...state,staffSessionContinuity:false};assert.equal(root().type,PublicStartupShell);
  state={...state,staffSessionContinuity:true,startupError:'revoked'};assert.equal(root().type,PublicStartupShell);
}
// The original visitor navigator stays mounted after disk identity resolution,
// even before Auth answers, during a timeout, or after reconnect. Private links
// must be denied by the navigator, not merely hidden from the tab bar.
const allowed = node => {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(allowed);
  if (['ProtectedStack','ProtectedTabs'].includes(node.type) && !node.props.guard) return [];
  return [node,...allowed(node.props?.children)];
};
const publicRootRoutes = ['(tabs)','index','+not-found','auth/login','auth/register','auth/forgot-password','auth/update-password','guest-service','privacy','terms','restaurant','reviews'];
function rootRoutes(dir='src/app',prefix='') {
  return fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry => {
    const name=prefix+entry.name;
    if (entry.isDirectory()) return fs.existsSync(path.join(dir,entry.name,'_layout.tsx')) ? [name] : rootRoutes(path.join(dir,entry.name),name+'/');
    return entry.isFile() && /\.tsx$/.test(name) && entry.name!=='_layout.tsx' ? [name.slice(0,-4)] : [];
  });
}
for (platform of ['android','ios']) {
  const visitor={user:null,role:null,isStaff:false,isAdmin:false,isTrainer:false,localIdentityReady:true,localReadOnly:false,usingCachedProfile:false,isOfflineFallback:false,loading:false,startupError:null,retryStartup:onRetry};
  state=visitor;
  const online=flatten(root()).find(n=>n.type===Stack);
  assert.ok(online);
  assert.equal(flatten(online).find(n=>n.type==='StackScreen').props.name,'index','the first registered route must be public, never account settings');
  const denied=flatten(online).filter(n=>n.type==='ProtectedStack'&&!n.props.guard).flatMap(n=>flatten(n).filter(c=>c.type==='StackScreen').map(c=>c.props.name));
  assert.deepEqual([...publicRootRoutes,...denied].sort(),rootRoutes().sort(),'new root routes require explicit public/private classification');
  for (const patch of [{loading:true,usingCachedProfile:true},{startupError:'timeout',usingCachedProfile:true},{isOfflineFallback:true},{}]) {
    state={...visitor,...patch};
    const actual=root();
    assert.equal(actual.type,'WebAppShell');
    assert.deepEqual(flatten(actual).find(n=>n.type===Stack),online);
    assert.deepEqual(allowed(actual).filter(n=>n.type==='StackScreen').map(n=>n.props.name),['index'],'only the public entry is explicitly available to visitors');
    assert.ok(!flatten(actual).some(n=>n.type==='PreregistrationLinkPrompt'));
  }
}
// Exercise the real tab layout for both customer roles, not merely the root.
const Tabs = Object.assign(() => null, {Screen:'TabScreen',Protected:'ProtectedTabs'});
const tabLayout = load('src/app/(tabs)/_layout.tsx', {
  '@expo/vector-icons/MaterialIcons':'Icon', 'expo-router':{Tabs,Slot:'Slot'},
  'react-native':{...native,View:'View'}, 'react-native-safe-area-context':{useSafeAreaInsets:()=>({bottom:20})},
  '../../constants/brand':brand, '../../constants/ucapsaFormats':{resolveUcapsaFormat:({role})=>({key:role,accent:'red'})},
  '../../hooks/useSession':{useSession:()=>state},
  '../../hooks/useMemberAppearance':{useMemberAppearance:()=>({memberTheme:'default'})},
}).default;
for (platform of ['android','ios']) for (const role of ['client','member']) {
  state={user:{id:'customer'},role,isStaff:false,isAdmin:false,isTrainer:false,localReadOnly:false};
  const visible=()=>flatten(tabLayout()).filter(n=>n.type==='TabScreen'&&n.props.options.href!==null).map(n=>[n.props.name,n.props.options.title,n.props.options.href]);
  const online=visible();
  assert.deepEqual(online.map(n=>n[0]),['home','classes','calendar','dog','profile']);
  state={...state,localReadOnly:true,isOfflineFallback:true,usingCachedProfile:true};
  assert.deepEqual(visible(),online);
  state={...state,localReadOnly:false,isOfflineFallback:false,usingCachedProfile:false};
  assert.deepEqual(visible(),online);
}
for (platform of ['android','ios']) {
  state={user:null,role:null,isStaff:false,isAdmin:false,isTrainer:false};
  const visitorTabs=tabLayout();
  const publicTabs=allowed(visitorTabs).filter(n=>n.type==='TabScreen').map(n=>n.props.name);
  assert.deepEqual(publicTabs,['home','calendar','profile','services','announcements']);
  const allTabs=flatten(visitorTabs).filter(n=>n.type==='TabScreen').map(n=>n.props.name);
  assert.deepEqual(allTabs.sort(),fs.readdirSync('src/app/(tabs)').filter(n=>n.endsWith('.tsx')&&n!=='_layout.tsx').map(n=>n.slice(0,-4)).sort(),'new tab routes require explicit public/private classification');
  for (const patch of [{loading:true},{startupError:'timeout',isOfflineFallback:true},{}]) {
    state={...state,...patch};
    assert.deepEqual(allowed(tabLayout()).filter(n=>n.type==='TabScreen').map(n=>n.props.name),publicTabs);
  }
}
// The guest guard must not change the authorized staff navigation or expose
// staff-only routes to a customer. This does not grant staff offline access.
for (platform of ['android','ios']) for (const role of ['trainer','admin','super_admin']) {
  const admin=role!=='trainer';
  state={user:{id:'authorized-staff'},role,isStaff:true,isAdmin:admin,isTrainer:!admin};
  const tree=tabLayout();
  const visible=allowed(tree).filter(n=>n.type==='TabScreen'&&n.props.options.href!==null).map(n=>n.props.name);
  assert.deepEqual(visible,admin?['admin-home','admin-clients','admin-classes','admin-payments','admin-more']:['trainer-home','trainer-classes','trainer-exams','trainer-more']);
  assert.ok(!allowed(tree).some(n=>n.type==='TabScreen'&&n.props.name===(admin?'trainer-home':'admin-home')));
  if(admin) for(const name of ['trainer-classes','trainer-exams']) assert.ok(allowed(tree).some(n=>n.type==='TabScreen'&&n.props.name===name),'Admin retains shared training deep links');
}
// The same original Root and Tabs are used after protected cold boot.
for (platform of ['android']) for (const role of ['client','member','trainer','admin','super_admin']) {
  const isTrainer=role==='trainer',isAdmin=role==='admin'||role==='super_admin',isStaff=isTrainer||isAdmin;
  state={role,user:{id:'verified'},protectedStorageRequired:true,isStaff,isAdmin,isTrainer,loading:false,localIdentityReady:true,startupError:null,
    localReadOnly:false,staffSessionContinuity:false,isOfflineFallback:false,usingCachedProfile:false};
  const rootOnline=flatten(root()).find(n=>n.type===Stack);
  const tabsOnline=allowed(tabLayout()).filter(n=>n.type==='TabScreen').map(n=>n.props.name);
  const visibleOnline=allowed(tabLayout()).filter(n=>n.type==='TabScreen'&&n.props.options.href!==null).map(n=>n.props.name);
  const initialOnline=tabLayout().props.initialRouteName;
  state={...state,loading:true,localReadOnly:true,staffSessionContinuity:isStaff,isOfflineFallback:true,usingCachedProfile:true};
  assert.deepEqual(flatten(root()).find(n=>n.type===Stack),rootOnline);
  assert.deepEqual(allowed(tabLayout()).filter(n=>n.type==='TabScreen').map(n=>n.props.name),tabsOnline);
  assert.deepEqual(allowed(tabLayout()).filter(n=>n.type==='TabScreen'&&n.props.options.href!==null).map(n=>n.props.name),visibleOnline);
  assert.equal(tabLayout().props.initialRouteName,initialOnline);
  assert.ok(!flatten(root()).some(n=>n.type==='PreregistrationLinkPrompt'));
  state={...state,loading:false,localReadOnly:false,staffSessionContinuity:false,role:null};
  assert.equal(root().type,PublicStartupShell,'revoked local identity cannot keep private routes');
  state={...state,usingCachedProfile:false,isOfflineFallback:false};
  assert.equal(root().type,PublicStartupShell,'Auth alone cannot enter the private tabs when protected storage is selected');
}
// The real visitor profile must offer the original actions instead of an
// Auth-wait spinner, including an inline retry after failed recovery.
const profile=load('src/app/(tabs)/profile.tsx',{
  '../../../experiments/offline-powersync/ProtectedStorageTestStatus':{ProtectedStorageTestStatus:'ProtectedStorageTestStatus'},
  '@expo/vector-icons/MaterialIcons':'Icon','expo-router':{Redirect:'Redirect',router:{}},
  'react-native':{...native,Image:'Image',Pressable:'Pressable',Text:'Text',View:'View',StyleSheet:{create:x=>x}},
  '../../components/ui/KeyboardAwareScreen':{KeyboardAwareScreen:'Screen'},
  '../../components/ui/ContextualHelpTip':{ContextualHelpTip:'Help'},
  '../../components/ui/SocialLinksRow':{SocialLinksRow:'Social'},
  '../../components/ui/OfflineDataNotice':{OfflineDataNotice:'Notice'},
  '../../constants/brand':brand,'../../constants/ucapsaFormats':{resolveUcapsaFormat:()=>({key:'visitor'})},
  '../../hooks/useSession':{useSession:()=>state},'../../hooks/useMemberAppearance':{useMemberAppearance:()=>({memberTheme:'classic'})},
  '../../../assets/images/brand/ucapsa-wordmark.png':'image',
}).default;
for (platform of ['android','ios']) {
  state={user:null,loading:true,localIdentityReady:true,startupError:null,retryStartup:onRetry};
  assert.ok(textOf(profile()).includes('Iniciar sesión'));
  assert.ok(!textOf(profile()).includes('Cargando sesión'));
  state={...state,loading:false,startupError:'timeout'};
  const retry=flatten(profile()).find(n=>n.type==='Notice');
  assert.equal(retry.props.onRetry,onRetry);
}
// All public readers share a single focus-scoped lifecycle/network trigger.
let lifecycleListener, networkListener, removals=0, refreshCount=0;
const appState={currentState:'active',addEventListener(_event,fn){lifecycleListener=fn;return {remove(){removals++;}};}};
const recover=load('src/services/foreground-read-recovery.service.ts',{
  'react-native':{AppState:appState},'../lib/client-diagnostics':{devWarn:noop},
  './network-recovery.service':{subscribeToNetworkRecovery(fn){networkListener=fn;return ()=>{removals++;};}},
}).subscribeToForegroundReadRecovery;
const unsubscribe=recover(async()=>{refreshCount++;});
assert.equal(refreshCount,0,'no implicit polling or duplicate initial read');
networkListener(); assert.equal(refreshCount,1);
appState.currentState='background';lifecycleListener('background');networkListener();assert.equal(refreshCount,1);
appState.currentState='active';lifecycleListener('active');assert.equal(refreshCount,2);
lifecycleListener('active');assert.equal(refreshCount,2);
unsubscribe();networkListener();appState.currentState='background';lifecycleListener('background');appState.currentState='active';lifecycleListener('active');
assert.equal(refreshCount,2);assert.equal(removals,2);
for(const path of ['src/screens/home/HomeExperienceScreen.tsx','src/app/(tabs)/announcements.tsx','src/app/(tabs)/calendar.tsx']) {
  assert.ok(fs.readFileSync(path,'utf8').includes('subscribeToForegroundReadRecovery('),`${path} must reuse the focused recovery trigger`);
}
// Canonical admin/trainer aggregation: reuse one grouping and one RPC shape.
const programDomain=load('src/services/programs.domain.ts',{});
const staffDomain=load('src/services/staff-class-summary.domain.ts',{'./programs.domain':programDomain});
const dateKey='2026-12-20'; // Sunday, no production data.
const programs=[{id:'p',code:'comandos',name:'Comandos',is_active:true}];
const schedules=[{id:'s',program_id:'p',name:'Horario',day_of_week:0,start_time:'11:30:00',repeat_type:'weekly',is_active:true}];
const publicGroups=staffDomain.groupPublicStaffSchedules(schedules,programs,[],dateKey);
assert.equal(publicGroups.length,1);assert.equal(publicGroups[0].rosterKnown,false);
for(const key of ['eligibleCount','confirmedCount','declinedCount','noResponseCount','levels']) assert.ok(!(key in publicGroups[0]),'Public data cannot invent a count: '+key);
assert.equal(staffDomain.groupPublicStaffSchedules(schedules,programs,[{schedule_id:'s',cancellation_date:dateKey,restored_at:null}],dateKey).length,0);
assert.equal(staffDomain.groupPublicStaffSchedules(schedules,programs,[],'2026-12-21').length,0);
const row=staffDomain.normalizeStaffClassSummary({schedule_id:'s',program_code:'comandos',program_name:'Comandos',program_level:'medio',schedule_name:'Horario',start_time:'11:30:00',eligible_count:2,confirmed_count:1,declined_count:0,no_response_count:1});
const groups=staffDomain.groupOfficialStaffClasses([row,row],schedules,programs,[],dateKey);
assert.equal(groups[0].eligibleCount,4);assert.equal(groups[0].confirmedCount,2);assert.equal(groups[0].levels[0].label,'Intermedio');assert.equal(groups[0].rosterKnown,true);
const empty=staffDomain.groupOfficialStaffClasses([],schedules,programs,[],dateKey,true)[0];
assert.equal(empty.eligibleCount,0);assert.equal(empty.rosterKnown,true);assert.equal(empty.levels.length,3);
for(const filename of ['src/app/(tabs)/admin-home.tsx','src/app/(tabs)/trainer-home.tsx']) {
  const source=fs.readFileSync(filename,'utf8');
  assert.ok(source.includes('groupOfficialStaffClasses(')&&source.includes('groupPublicStaffSchedules(')&&source.includes('item.rosterKnown'),'both staff dashboards must distinguish public schedules from official counts');
}
for(const filename of ['src/services/class-rsvp.service.ts','src/services/trainer-staff.service.ts']) assert.ok(fs.readFileSync(filename,'utf8').includes('.map(normalizeStaffClassSummary)'),'both official RPCs share one row mapper');
assert.ok(fs.readFileSync('src/app/(tabs)/trainer-home.tsx','utf8').includes('key={`${user?.id'),'trainer account switch remounts private state');
// Staff public preview reads committed disk state first; a network failure
// cannot erase it or publish a private roster. Blurred work cannot publish.
let focusedEffect, staffRecovery, publicState=null, refreshRef={current:async()=>{}};
const savedSchedule={data:{programs,schedules,cancellations:[]},saved_at:'2026-12-14T00:00:00Z'};
let reads=0,refreshCalls=0,resolvePublic,rejectPublic;
const staffHook=load('src/hooks/useStaffPublicSchedule.ts',{
  'expo-router':{useFocusEffect(fn){focusedEffect=fn;}},
  react:{useCallback:fn=>fn,useRef:()=>refreshRef,useState:()=>[publicState,v=>{publicState=v;}]},
  '../services/offline/public-classes-repository':{readPublicClasses:async()=>{reads++;return savedSchedule;},refreshPublicClasses:()=>{refreshCalls++;return new Promise((resolve,reject)=>{resolvePublic=resolve;rejectPublic=reject;});}},
  '../services/foreground-read-recovery.service':{subscribeToForegroundReadRecovery(fn){staffRecovery=fn;return noop;}},
  '../lib/client-diagnostics':{devWarn:noop},
}).useStaffPublicSchedule;
const drain=async()=>{for(let i=0;i<10;i++)await Promise.resolve();};
assert.equal(staffHook(false).snapshot,null);focusedEffect();assert.equal(reads,0);
staffHook(true);const blur=focusedEffect();await drain();assert.equal(publicState,savedSchedule);assert.equal(refreshCalls,1);
rejectPublic(Error('offline'));await drain();assert.equal(publicState,savedSchedule);
const job=staffRecovery();await drain();assert.equal(refreshCalls,2);blur();resolvePublic({data:{},saved_at:'later'});await job;assert.equal(publicState,savedSchedule);
// Real original roster JSX: public disk rows must never expose a private roster or fake zero.
let slots=[], cursor=0, rosterFocus=[], rosterRecovery=[], rosterDialog, rosterWrites=0, rosterSession={user:{id:'A'},role:'trainer',isAdmin:false,capabilities:{canUseTrainingWorkspace:true}};
const privateRow={scheduleId:'s',programCode:'comandos',scheduleName:'Horario',startTime:'11:30',programLevel:'medio',dogName:'PRIVATE DOG',clientName:'PRIVATE OWNER',dogId:'d',userId:'u',enrollmentId:'e',rsvpResponse:'yes'};
let remoteOnline=false;
const fetchRoster=async value=>{if(!remoteOnline)throw Error('offline');return value;};
const rosterReact={useCallback:fn=>fn,useMemo:fn=>fn(),useRef:initial=>{const i=cursor++;return slots[i]??(slots[i]={current:initial});},
  useState:initial=>{const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return [slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v;}];}};
const rosterRouter={Redirect:'Redirect',router:{},useLocalSearchParams:()=>({date:dateKey,scheduleId:'s'}),useFocusEffect:fn=>{rosterFocus.push(fn);}};
const protectedHook=load('src/hooks/useProtectedStaffResource.ts',{
 react:rosterReact,'expo-router':rosterRouter,'./useSession':{useSession:()=>rosterSession},
 '../lib/client-diagnostics':{devWarn:noop},'../services/offline/protected-staff-read.service':{protectedStaffRepository:null},
 '../services/foreground-read-recovery.service':{subscribeToForegroundReadRecovery:fn=>{rosterRecovery.push(fn);return noop;}},
 '../utils/async.utils':{DEFAULT_READ_TIMEOUT_MS:10,withOperationTimeout:promise=>promise,isRecoverableStaffReadError:()=>true},
});
const verifiedHook=load('src/hooks/useVerifiedStaffRead.ts',{
 react:rosterReact,'./useSession':{useSession:()=>rosterSession},'./useProtectedStaffResource':protectedHook,
 '../services/offline/verified-staff-read.service':{verifiedStaffRead:(_actor,_role,_resource,fn)=>fn('pinned-token')},
});
const rosterModule=load('src/app/(tabs)/trainer-classes.tsx',{
  '@expo/vector-icons/MaterialIcons':'Icon','expo-router':rosterRouter,
  react:rosterReact,'../../hooks/useVerifiedStaffRead':verifiedHook,
  'react-native':{ActivityIndicator:'Spinner',Pressable:'Pressable',RefreshControl:'Refresh',Text:'Text',View:'View',StyleSheet:{create:x=>x}},
  'react-native-calendars':{Calendar:'Calendar'},'../../components/ui/KeyboardAwareScreen':{KeyboardAwareScreen:'Screen'},
  '../../constants/brand':brand,'../../utils/staff-dialog':{showStaffDialog:(_title,_message,buttons)=>{rosterDialog=buttons;}},
  '../../lib/client-diagnostics':{devWarn:noop},'../../constants/preregistrationFeature':{preregistrationEnabled:true},
  '../../services/intro-class-agenda.service':{getStaffIntroAgendaPlans:()=>fetchRoster([])},
  '../../services/program-cancellations.service':{getProgramClassCancellations:()=>fetchRoster([])},
  '../../services/preregistration-roster.service':{getStaffPreregisteredRoster:()=>fetchRoster([]),registerStaffPreregisteredAttendance:()=>{rosterWrites++;}},
  '../../services/program-schedules.service':{getPrograms:()=>fetchRoster(programs),getProgramSchedules:()=>fetchRoster(schedules)},
  '../../services/staff-class-summary.domain':staffDomain,'../../hooks/useStaffPublicSchedule':{useStaffPublicSchedule:enabled=>({snapshot:enabled?savedSchedule:null,refresh:async()=>{}})},
  '../../components/ui/OfflineDataNotice':{OfflineDataNotice:'Notice'},
  '../../utils/offline-freshness':{isOfflineDataStale:()=>true},
  '../../utils/async.utils':{DEFAULT_READ_TIMEOUT_MS:10,withOperationTimeout:promise=>promise},
  '../../hooks/useSession':{useSession:()=>rosterSession},
  '../../services/trainer-staff.service':{getStaffClassRoster:()=>fetchRoster([privateRow]),localDateKey:()=>dateKey,tomorrowKey:()=>dateKey,markStaffAbsence:()=>{rosterWrites++;},registerStaffAttendance:()=>{rosterWrites++;},requestMembershipReviewFromStaff:()=>{rosterWrites++;}},
},'\nexports.content = TrainerClassesContent;');
function renderRoster(){cursor=0;rosterFocus=[];return rosterModule.content();}
let rosterTree=renderRoster();
const rosterBlur=rosterFocus.map(fn=>fn());
await drain();
rosterTree=renderRoster();
assert.equal(rosterTree.type,'Screen');
assert.ok(textOf(rosterTree).includes('Inscripciones sin verificar'));
assert.ok(!textOf(rosterTree).includes('Sin alumnos inscritos'));
assert.ok(!textOf(rosterTree).includes('PRIVATE'));
assert.ok(!textOf(rosterTree).includes('0 / 0'));
assert.ok(flatten(rosterTree).find(n=>n.type==='Notice').props.label.includes('72 h'));
remoteOnline=true;await Promise.all(rosterRecovery.map(fn=>fn()));rosterTree=renderRoster();
assert.ok(textOf(rosterTree).includes('PRIVATE DOG'));
assert.ok(textOf(rosterTree).includes('1 / 1 confirmados'));
const attendance=getButtons(rosterTree).find(n=>textOf(n).includes('Asistió'));
assert.ok(attendance&&!attendance.props.disabled);
attendance.props.onPress();
assert.ok(rosterDialog);
rosterBlur.forEach(fn=>fn());await rosterDialog.at(-1).onPress();assert.equal(rosterWrites,0,'stale dialog must not write after blur');
remoteOnline=false;await Promise.all(rosterRecovery.map(fn=>fn()));rosterTree=renderRoster();
assert.ok(!textOf(rosterTree).includes('PRIVATE'));
assert.ok(textOf(rosterTree).includes('Inscripciones sin verificar'));
rosterSession={...rosterSession,user:{id:'B'},role:'admin',isAdmin:true};
assert.ok(fs.readFileSync('src/app/(tabs)/trainer-classes.tsx','utf8').includes('key={`${user?.id'), 'account and role changes remount private roster');
rosterSession={...rosterSession,capabilities:{canUseTrainingWorkspace:false}};
assert.equal(renderRoster().type,'Redirect');
console.log('PASS: staff original roster, public disk fallback, no invented counts, reconnection, disabled private writes.');
console.log('PASS: original native visitor/customer navigator online/offline/reconnect, private deep links denied, visitor retry, web unchanged.');


