import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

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
let scannerAccount=null;
const root = load('src/app/_layout.tsx', {
  'expo-router': {Stack:'Stack'}, 'expo-status-bar':{StatusBar:'StatusBar'},
  '../../experiments/offline-powersync/OfflinePreviewPanel':{OfflinePreviewPanel:'OfflinePreviewPanel'},
  'react': {useEffect:noop,useState:()=>[scannerAccount,v=>{scannerAccount=v}],useRef:value=>({current:value})}, 'react-native':native,
  '../components/domain/PreregistrationLinkPrompt':{PreregistrationLinkPrompt:'PreregistrationLinkPrompt'},
  '../components/layout/PublicStartupShell':{PublicStartupShell},
  '../components/attendance/AttendanceScanner':{AttendanceScanner:'AttendanceScanner'},
  'expo-network':{},
  '../services/foreground-sync.service':{},
  '../services/attendance-outbox.service':{subscribeAttendanceOutbox:()=>noop},
  '../services/network-recovery.service':{subscribeToNetworkRecovery:()=>noop},
  '../components/layout/LocalCustomerReadShell':{LocalCustomerReadShell:'LocalCustomerReadShell'},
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
    state = {loading,startupError,retryStartup:onRetry,user:{id:'synthetic'},isStaff:true,isTrainer:false,isOfflineFallback:false};
    const actual = root();
    if (loading || startupError) {
      assert.equal(actual.type, platform === 'web' ? 'LoadingScreen' : PublicStartupShell);
      assert.ok(!flatten(actual).some(n => n.type === 'Stack' || n.type === 'PreregistrationLinkPrompt'));
    } else {
      assert.equal(actual.type,'WebAppShell');
      assert.ok(flatten(actual).some(n=>n.type==='Stack'));
    }
  }
}
platform='android';
state={loading:false,startupError:null,retryStartup:onRetry,user:{id:'customer'},isStaff:false,isTrainer:false,isOfflineFallback:true,localReadOnly:true,usingCachedProfile:true};
assert.equal(root().type,'LocalCustomerReadShell');
root().props.onAttendance();
assert.equal(root().type,'AttendanceScanner');
state={...state,localReadOnly:false,usingCachedProfile:false,isOfflineFallback:false};
assert.equal(root().type,'AttendanceScanner','do not close camera on reconnect');
root().props.onBack();
assert.equal(root().type,'WebAppShell');
state={...state,user:{id:'staff'},isStaff:true,localReadOnly:false,isOfflineFallback:true,usingCachedProfile:true};
assert.equal(root().type,PublicStartupShell);
assert.ok(!flatten(root()).some(n=>n.type==='Stack'));
console.log('PASS: native public startup catalog, expand/collapse, retry, no private router while identity unresolved, web unchanged.');
