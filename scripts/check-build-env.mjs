// This branch can build only the dedicated Android test application.
const required = ['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY'];
const missing = required.filter(name => !String(process.env[name] ?? '').trim());
function fail(message) {
  console.error('BUILD ENV FAIL: ' + message);
  process.exit(1);
}
if (missing.length) fail('faltan variables requeridas: ' + missing.join(', '));
if (process.env.EXPO_PUBLIC_UCAPSA_OFFLINE_TEST !== 'true' ||
    process.env.EXPO_PUBLIC_UCAPSA_REVIEW_BUILD !== 'true') {
  fail('UCAPSA TEST requiere el perfil preview aislado.');
}

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(url)) {
  fail('EXPO_PUBLIC_SUPABASE_URL no tiene el formato esperado.');
}
const host = new URL(url).hostname;
if (host === 'hrfecmviyiluubymsoeq.supabase.co') fail('el build de revision no puede conectarse a produccion.');
if (host !== 'wolfqldljqpqouowebpb.supabase.co') fail('UCAPSA TEST requiere su proyecto de prueba exacto.');

// The preview profile uses a public legacy anon JWT, never a privileged key.
// Decoding is only a configuration check; Supabase validates its signature.
try {
  const claims = JSON.parse(Buffer.from(process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY.split('.')[1], 'base64url').toString('utf8'));
  if (claims.ref !== 'wolfqldljqpqouowebpb' || claims.role !== 'anon') throw Error('wrong project or role');
} catch {
  fail('la clave publica anon no corresponde a ucapsa-test.');
}
console.log('BUILD ENV OK: UCAPSA TEST aislado, destino y clave anon verificados.');
