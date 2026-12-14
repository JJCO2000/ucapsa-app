// Read-only preflight (no credentials, login, test records or writes).
// Run through eas env:exec preview before using an EAS build slot.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
const profileEnv = JSON.parse(fs.readFileSync('eas.json', 'utf8')).build.preview.env;
const env = { ...process.env, ...profileEnv };
const guard = spawnSync(process.execPath, ['scripts/check-build-env.mjs'], { env, stdio: 'inherit' });
if (guard.status !== 0) process.exit(1);
const base = 'https://hrfecmviyiluubymsoeq.supabase.co';
try {
  for (const path of ['programs?select=id&limit=1','announcements?select=id&limit=1']) {
    const response = await fetch(base + '/rest/v1/' + path, {
      method: 'GET', headers: { apikey: env.EXPO_PUBLIC_SUPABASE_ANON_KEY },
      redirect: 'error', signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw Error('HTTP ' + response.status);
    if (!Array.isArray(await response.json())) throw Error('respuesta inesperada');
  }
  console.log('PREVIEW BACKEND OK: acceso publico al proyecto real, sin escrituras.');
} catch {
  console.error('PREVIEW BACKEND FAIL: revisa variables EAS preview y acceso publico; no se inicia EAS.');
  process.exit(1);
}
