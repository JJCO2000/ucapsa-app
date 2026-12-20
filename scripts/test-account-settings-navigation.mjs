import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

let focus, listener, removed, calls;
const module = { exports: {} };
const code = ts.transpileModule(fs.readFileSync('src/hooks/useAccountSettingsNavigation.ts','utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;
const dependencies = {
  react: { useCallback: fn => fn },
  'expo-router': {
    router: {
      dismissTo: target => calls.push(['dismissTo',target]),
      setParams: params => calls.push(['setParams',params.section]),
      back: () => assert.fail('settings must not rely on navigation history'),
    },
    useFocusEffect: fn => { focus = fn; },
  },
  'react-native': {
    BackHandler: {
      addEventListener: (event, callback) => {
        assert.equal(event,'hardwareBackPress');
        listener = callback;
        return { remove: () => { removed = true; listener = null; } };
      },
    },
  },
};
vm.runInNewContext(code,{exports:module.exports,require:name=>dependencies[name]});
const {useAccountSettingsNavigation} = module.exports;
const defaults = {isAdmin:false,isTrainer:false,fromProfile:false,hasSection:false};
for (const [input, expected] of [
  [{}, ['dismissTo','/home']],
  [{fromProfile:true}, ['dismissTo','/profile']],
  [{fromProfile:true,hasSection:true}, ['dismissTo','/profile']],
  [{hasSection:true}, ['setParams','']],
  [{isAdmin:true}, ['dismissTo','/admin-more']],
  [{isTrainer:true}, ['dismissTo','/trainer-more']],
  [{isAdmin:true,fromProfile:true}, ['dismissTo','/admin-more']],
  [{isTrainer:true,fromProfile:true}, ['dismissTo','/trainer-more']],
  [{isAdmin:true,hasSection:true}, ['setParams','']],
  [{isTrainer:true,hasSection:true}, ['setParams','']],
]) {
  calls=[];removed=false;
  const back = useAccountSettingsNavigation({...defaults,...input});
  const cleanup = focus();
  back();
  assert.deepEqual(calls,[expected]);
  assert.equal(listener(),true);
  assert.deepEqual(calls,[expected,expected],'hardware and visible back must use the same route');
  cleanup();
  assert.equal(removed,true);
  assert.equal(listener,null);
}
const screen = fs.readFileSync('src/app/account-settings.tsx','utf8');
assert.ok(screen.includes('const back = useAccountSettingsNavigation('));
assert.ok(screen.includes('onBack={back}'));
assert.ok(screen.includes('router.setParams({ section: next })'));
assert.ok(!screen.includes('router.back()'));
// The same package-gated SQLCipher status must be visible for staff; their Profile tab is hidden.
assert.ok(screen.includes('<ProtectedStorageTestStatus color={format.muted} />'));
assert.ok(!screen.includes('isStaff ? <ProtectedStorageTestStatus'), 'diagnostic is available for every role; its own TEST package gate remains mandatory');
const probeStatus = fs.readFileSync('experiments/offline-powersync/ProtectedStorageTestStatus.tsx','utf8');
assert.ok(probeStatus.includes('if (!isPreviewProtectedStorageProbeEnabled()) return null;'));
console.log('PASS: settings back for staff/customer/visitor, subsection, missing stack history, same hardware/visible callback, focus cleanup');

