import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import ota from '../config/ucapsa-test-ota.cjs';
const app = JSON.parse(fs.readFileSync('app.json','utf8')).expo;
const profiles = JSON.parse(fs.readFileSync('eas.json','utf8')).build;
const candidate = profiles[ota.PROFILE];
assert.equal(candidate.extends, 'preview');
assert.equal(candidate.channel, ota.CHANNEL);
assert.ok(!['production','preview','play-review'].includes(candidate.channel));
assert.equal(profiles.preview.channel,'preview');
assert.equal(profiles.production.channel,'production');
assert.equal(app.updates.enabled,false);
assert.equal(profiles.preview.android.buildType,'apk');
assert.equal(profiles.preview.distribution,'internal');
assert.equal(app.android.allowBackup,false);
assert.deepEqual(ota.resolveTestOta(app,{}),app);
const env={...profiles.preview.env,...candidate.env,EAS_BUILD_PROFILE:ota.PROFILE,EAS_BUILD_PLATFORM:'android'};
const resolved=ota.resolveTestOta(app,env);
assert.equal(resolved.updates.enabled,true);
assert.equal(resolved.updates.fallbackToCacheTimeout,0);
assert.equal(resolved.updates.useEmbeddedUpdate,true);
assert.equal(resolved.updates.checkAutomatically,'ON_LOAD');
assert.equal(resolved.runtimeVersion.policy,'fingerprint');
assert.equal(resolved.android.package,app.android.package);
assert.equal(resolved.android.allowBackup,false);
assert.equal(app.updates.enabled,false,'base config cannot mutate');
for(const patch of [
  {EAS_BUILD_PROFILE:'production'},{EAS_BUILD_PROFILE:'preview'},{EAS_BUILD_PLATFORM:'ios'},
  {UCAPSA_TEST_OTA:'false'},{UCAPSA_TEST_OTA_TARGET:'ios'},
  {EXPO_PUBLIC_UCAPSA_REVIEW_BUILD:'true'},{EXPO_PUBLIC_UCAPSA_LIVE_TEST:'false'},
  {EXPO_PUBLIC_UCAPSA_OFFLINE_TEST:'false'},
]) assert.throws(()=>ota.resolveTestOta(app,{...env,...patch}),/TEST OTA/);
assert.throws(()=>ota.resolveTestOta({...app,android:{...app.android,package:'com.jjcc2000.ucapsaapp'}},env),/denied/);
assert.throws(()=>ota.resolveTestOta({...app,android:{...app.android,allowBackup:true}},env),/denied/);
// The build guard uses fake public configuration only; it never contacts Supabase.
const fakeBackend={EXPO_PUBLIC_SUPABASE_URL:'https://hrfecmviyiluubymsoeq.supabase.co',EXPO_PUBLIC_SUPABASE_ANON_KEY:'sb_publishable_mock'};
const guard=extra=>spawnSync(process.execPath,['scripts/check-build-env.mjs'],{env:{...env,...fakeBackend,...extra},encoding:'utf8'});
assert.equal(guard({}).status,0);
for(const patch of [{EAS_BUILD_PROFILE:'production'},{EAS_BUILD_PROFILE:'preview'},{UCAPSA_TEST_OTA:'false'},{EAS_BUILD_PLATFORM:'ios'}]) assert.notEqual(guard(patch).status,0);
const original=guard({EAS_BUILD_PROFILE:'preview',UCAPSA_TEST_OTA:'false'});assert.equal(original.status,0);
const workflow=fs.readFileSync('.github/workflows/build-preview-android.yml','utf8');
for(const token of ["workflow_dispatch:","github.actor == 'JJCO2000'","github.ref == 'refs/heads/fix/offline-unified-navigation-p0'","inputs.enable_test_ota && inputs.confirm_free_quota","--profile preview-ota","npm run verify:release"]) assert.ok(workflow.includes(token),token);
assert.ok(!/^\s*(push|pull_request|schedule):/m.test(workflow),'No automatic build trigger.');
console.log('PASS: UCAPSA TEST OTA isolation, startup no network wait, fingerprint, old profiles unchanged, explicit Android/owner/manual build gate');

import { runSelfTests } from './verify-test-ota-target.mjs';
runSelfTests();

assert.ok(workflow.includes("((inputs.test_ota_action == '' || inputs.test_ota_action == 'none') && !inputs.confirm_free_quota)"),'Missing action from mobile defaults to verification only on P0 branch and without quota confirmation');
assert.ok(workflow.includes("inputs.test_ota_action == 'publish' && inputs.confirm_free_quota"),'Publication always requires explicit named action');
