// Fail before spending an EAS build slot if the test backend is not ready.
// Only the known test project and its public anon key are ever contacted.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const env = JSON.parse(fs.readFileSync('eas.json', 'utf8')).build.preview.env;
const guard = spawnSync(process.execPath, ['scripts/check-build-env.mjs'], {
  env: { ...process.env, ...env }, stdio: 'inherit'
});
if (guard.status !== 0) process.exit(1);
const base = 'https://wolfqldljqpqouowebpb.supabase.co';
async function read(path) {
  const response = await fetch(base + '/rest/v1/' + path, {
    headers: { apikey: env.EXPO_PUBLIC_SUPABASE_ANON_KEY },
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw Error('HTTP ' + response.status);
  return response.json();
}

try {
  const programs = await read('programs?select=code,name&is_active=eq.true&limit=20');
  for (const code of ['puppy', 'comandos']) {
    if (!programs.some(row => row.code === code && /DEMO/i.test(row.name))) {
      throw Error('programa DEMO no encontrado: ' + code);
    }
  }
  const notices = await read('announcements?select=title&audience=eq.public&is_published=eq.true&limit=50');
  if (!notices.some(row => /DEMO/i.test(row.title))) throw Error('aviso DEMO ausente');
  console.log('PREVIEW BACKEND OK: catalogo sintetico publico disponible.');
} catch (error) {
  console.error('PREVIEW BACKEND FAIL: ucapsa-test aun no esta listo; no se inicia EAS. ' + error.message);
  process.exit(1);
}
