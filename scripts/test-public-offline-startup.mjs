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
const root = load('src/app/_layout.tsx', {
  'expo-router': {Stack:'Stack'}, 'expo-status-bar':{StatusBar:'StatusBar'},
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
      assert.ok(!flatten(actual).some(n => n.type === 'Stack' || n.type === 'PreregistrationLinkPrompt'));
    } else {
      assert.equal(actual.type,'WebAppShell');
      assert.ok(flatten(actual).some(n=>n.type==='Stack'));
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
  const originalStack=flatten(online).find(n=>n.type==='Stack');
  assert.ok(originalStack);
  for (const loading of [false,true]) {
    state={...verified,loading,isOfflineFallback:true,localReadOnly:true,usingCachedProfile:true};
    const offline=root();
    assert.equal(offline.type,online.type);
    assert.deepEqual(flatten(offline).find(n=>n.type==='Stack'),originalStack);
    assert.ok(!flatten(offline).some(n=>n.type==='PreregistrationLinkPrompt'));
  }
  state=verified;
  assert.deepEqual(flatten(root()).find(n=>n.type==='Stack'),originalStack);
  // A cached profile alone, a missing identity, or stale staff privileges
  // do not constitute a verified local customer grant.
  for (const patch of [
    {localReadOnly:false}, {user:null,loading:true}, {isStaff:true}, {startupError:'revoked'},
  ]) {
    state={...verified,isOfflineFallback:true,usingCachedProfile:true,localReadOnly:true,...patch};
    const result=root();
    assert.equal(result.type,PublicStartupShell);
    assert.ok(!flatten(result).some(n=>n.type==='Stack'));
  }
}
// Exercise the real tab layout for both customer roles, not merely the root.
const Tabs = Object.assign(() => null, {Screen:'TabScreen'});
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
console.log('PASS: native public startup, original customer navigator online/offline/reconnect, no unverified private router, web unchanged.');
