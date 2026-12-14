import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const provision='scripts/provision-google-play-review.mjs';
const seed='scripts/seed-google-play-review.mjs';
const source=fs.readFileSync(provision,'utf8');
const fixture=fs.readFileSync(seed,'utf8');
const envCheck=fs.readFileSync('scripts/check-build-env.mjs','utf8');
const client=fs.readFileSync('src/lib/supabase.ts','utf8');
const eas=JSON.parse(fs.readFileSync('eas.json','utf8'));
const review=eas.build.playReview;
assert.equal(review.extends,'production');
assert.equal(review.environment,'preview');
assert.equal(review.channel,'play-review');
assert.equal(review.env.EXPO_PUBLIC_UCAPSA_REVIEW_BUILD,'true');
assert.equal(review.android.buildType,'app-bundle');
assert.match(envCheck,/EXPO_PUBLIC_UCAPSA_REVIEW_BUILD/);
assert.match(envCheck,/hrfecmviyiluubymsoeq\.supabase\.co/);
assert.match(client,/Build de revision sin entorno de demostracion aislado/);
for (const text of [
  'admin.auth.admin.createUser({',
  'email_confirm: true',
  'randomBytes(24)',
  'app_metadata:',
  "tester.rpc('get_my_role')",
  'PLAY_REVIEW_PROJECT_REF',
  "branchRef === 'hrfecmviyiluubymsoeq'",
  "mode !== 'apply'",
  'existing.some(',
]) assert.ok(source.includes(text),'Falta control en alta: '+text);
for (const text of [
  'PLAY_REVIEW_PROJECT_REF',
  'if (!process.argv.includes',
  'page.users.length !== 4',
  'ucapsa_play_review',
  'program_enrollments',
  'membership_dog_access',
  'DEMO',
]) assert.ok(fixture.includes(text),'Falta control en seed: '+text);

const sandbox={
  ...process.env,
  PLAY_REVIEW_INBOX:'mockreview@gmail.com',
  PLAY_REVIEW_PROJECT_REF:'abcdefghijklmnopqrst',
  SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY:'',
  SUPABASE_SECRET_KEY:'',
};
for(const script of [provision,seed]){
  const result=execFileSync(process.execPath,[script],{env:sandbox,encoding:'utf8'});
  assert.match(result,/DRY RUN|Simulación: ningún cambio/);
}
const preview=execFileSync(process.execPath,[provision],{env:sandbox,encoding:'utf8'});
for(const role of ['client','member','trainer','admin'])assert.ok(preview.includes('ucapsa-play-'+role));

const forbidden={...sandbox,
  PLAY_REVIEW_PROJECT_REF:'hrfecmviyiluubymsoeq',
  SUPABASE_URL:'https://hrfecmviyiluubymsoeq.supabase.co'
};
for(const script of [provision,seed]){
  try {
    execFileSync(process.execPath,[script,'--apply'],{env:forbidden,stdio:'pipe'});
    throw Error('La ejecución en producción NO fue rechazada: '+script);
  }catch(error){
    if(String(error.message).includes('NO fue rechazada'))throw error;
    assert.notEqual(error.status,0);
  }
}
// No actual credentials: synthetic JWT claims test only the configuration guard.
const fakeJwt = (ref, role) => 'e30.' + Buffer.from(JSON.stringify({ref,role})).toString('base64url') + '.mock';
const prodRef = 'hrfecmviyiluubymsoeq';
const prodUrl = 'https://' + prodRef + '.supabase.co';
const previewEnv = eas.build.preview.env;
assert.equal(previewEnv.EXPO_PUBLIC_UCAPSA_REVIEW_BUILD,'false');
assert.equal(previewEnv.EXPO_PUBLIC_UCAPSA_LIVE_TEST,'true');
assert.equal(previewEnv.EXPO_PUBLIC_UCAPSA_OFFLINE_TEST,'true');
assert.equal(Object.hasOwn(previewEnv,'EXPO_PUBLIC_SUPABASE_ANON_KEY'),false);
const live = {...sandbox,...previewEnv,EXPO_PUBLIC_SUPABASE_URL:prodUrl,EXPO_PUBLIC_SUPABASE_ANON_KEY:fakeJwt(prodRef,'anon'),EAS_BUILD_PROFILE:'preview',EAS_BUILD_PLATFORM:'android'};
for(const [name,patch,expected] of [
  ['authorized live preview',{},0],
  ['publishable key',{EXPO_PUBLIC_SUPABASE_ANON_KEY:'sb_publishable_mock'},0],
  ['review production forbidden',{EXPO_PUBLIC_UCAPSA_REVIEW_BUILD:'true'},1],
  ['review other project forbidden on this branch',{EXPO_PUBLIC_UCAPSA_REVIEW_BUILD:'true',EXPO_PUBLIC_SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co'},1],
  ['no live authorization',{EXPO_PUBLIC_UCAPSA_LIVE_TEST:'false'},1],
  ['wrong backend',{EXPO_PUBLIC_SUPABASE_URL:'https://wolfqldljqpqouowebpb.supabase.co'},1],
  ['lookalike backend',{EXPO_PUBLIC_SUPABASE_URL:prodUrl+'.example.org'},1],
  ['service role forbidden',{EXPO_PUBLIC_SUPABASE_ANON_KEY:fakeJwt(prodRef,'service_role')},1],
  ['wrong key project',{EXPO_PUBLIC_SUPABASE_ANON_KEY:fakeJwt('abcdefghijklmnopqrst','anon')},1],
  ['production profile forbidden',{EAS_BUILD_PROFILE:'production'},1],
  ['non-Android forbidden',{EAS_BUILD_PLATFORM:'ios'},1],
]) {
  const result=spawnSync(process.execPath,['scripts/check-build-env.mjs'],{env:{...live,...patch},encoding:'utf8'});
  assert.equal(result.status,expected,name+' '+result.stderr);
}
console.log('UCAPSA live APK guard and review isolation, synthetic credentials only: PASS');
