// This branch can build only the owner-authorized live Android test APK.
// The separate Google Play review profile must never be used with production.
import fs from 'node:fs';
import ota from '../config/ucapsa-test-ota.cjs';
const productionUrl = 'https://hrfecmviyiluubymsoeq.supabase.co';
const isProduction = value => value === productionUrl || value === productionUrl + '/';
const required = ['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY'];
const missing = required.filter(name => !String(process.env[name] ?? '').trim());
function fail(message) {
  console.error('BUILD ENV FAIL: ' + message);
  process.exit(1);
}
if (process.env.EXPO_PUBLIC_UCAPSA_REVIEW_BUILD === 'true') {
  if (isProduction(process.env.EXPO_PUBLIC_SUPABASE_URL)) {
    fail('el build de revision no puede conectarse a produccion.');
  }
  fail('esta rama solo permite el APK privado UCAPSA TEST, no Google Play review.');
}
if (missing.length) fail('faltan variables requeridas: ' + missing.join(', '));
if (process.env.EXPO_PUBLIC_UCAPSA_OFFLINE_TEST !== 'true' ||
    process.env.EXPO_PUBLIC_UCAPSA_REVIEW_BUILD !== 'false' ||
    process.env.EXPO_PUBLIC_UCAPSA_LIVE_TEST !== 'true') {
  fail('UCAPSA TEST requiere autorizacion explicita del perfil preview real.');
}
const app = JSON.parse(fs.readFileSync('app.json', 'utf8')).expo;
const profiles = JSON.parse(fs.readFileSync('eas.json', 'utf8')).build;
const profileName = process.env.EAS_BUILD_PROFILE || 'preview';
const isOta = profileName === ota.PROFILE;
const profile = isOta ? { ...profiles.preview, ...profiles[ota.PROFILE] } : profiles.preview;
let resolved;
try { resolved = ota.resolveTestOta(app, process.env); }
catch { fail('configuracion OTA TEST no autorizada.'); }
if (app.android.package !== ota.TEST_PACKAGE || app.name !== 'UCAPSA TEST' ||
    app.updates.enabled !== false || app.android.allowBackup !== false ||
    profile.android.buildType !== 'apk' || profile.distribution !== 'internal' ||
    !['preview', ota.PROFILE].includes(profileName) ||
    (process.env.EAS_BUILD_PLATFORM && process.env.EAS_BUILD_PLATFORM !== 'android') ||
    (isOta ? (profile.channel !== ota.CHANNEL || resolved.updates.enabled !== true ||
      resolved.runtimeVersion.policy !== 'fingerprint' || resolved.updates.fallbackToCacheTimeout !== 0 ||
      resolved.updates.useEmbeddedUpdate !== true)
      : (profile.channel !== 'preview' || resolved.updates.enabled !== false))) {
  fail('identidad, canal o formato Android TEST incorrecto.');
}
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
if (!isProduction(url)) {
  fail('UCAPSA TEST requiere el Supabase habitual exacto.');
}
// Public publishable keys or legacy anon JWTs only; never service-role keys.
// Decode JWT claims only for a config sanity check; Supabase validates signatures.
// Modern keys cannot be decoded; the authenticated public GET in preflight
// confirms the key/destination pairing against the real project.
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) {
  try {
    const claims = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8'));
    if (claims.ref !== 'hrfecmviyiluubymsoeq' || claims.role !== 'anon') throw Error('wrong project or role');
  } catch {
    fail('la clave debe ser publica anon/publishable del proyecto autorizado.');
  }
}
console.log('BUILD ENV OK: UCAPSA TEST privado, destino real autorizado, clave publica, APK separado; registros reales al sincronizar.');
