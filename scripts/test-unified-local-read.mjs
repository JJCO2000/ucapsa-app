import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

// Run the real, type-erased TS modules without Expo/native storage or network.
const dataUrl = source => 'data:text/javascript,' + encodeURIComponent(source);
const source = path => stripTypeScriptTypes(fs.readFileSync(path, 'utf8'));
const keyedUrl = dataUrl(source('src/utils/keyed-async.utils.ts'));
const { createAccountSessionGuard } = await import(keyedUrl);
let generation = 0;
let calls = 0;
let response = { data: { session: { user: { id: 'A' }, access_token: 'token-A' } } };
let gate;
const assertGeneration = (_id, g) => { if (g !== generation) throw Error('invalid generation'); };
const guard = createAccountSessionGuard(async () => {
  calls++;
  if (gate) await gate;
  return response;
}, assertGeneration, 'Test');
assert.equal(await guard('A', 0), 'token-A');
for (const session of [null, { user: { id: 'B' }, access_token: 'foreign' },
  { user: { id: 'A' }, access_token: '' }, { user: { id: 'A' }, access_token: ' ' },
  { user: { id: 'A' } }]) {
  response = { data: { session } };
  await assert.rejects(guard('A', 0), /account changed/);
}
response = { data: { session: { user: { id: 'A' }, access_token: 'token-A' } }, error: Error('auth') };
await assert.rejects(guard('A', 0), /account changed/);
response = { data: { session: { user: { id: 'A' }, access_token: 'token-A' } } };
let release;
gate = new Promise(resolve => { release = resolve; });
const pending = guard('A', 0);
generation++;
release();
await assert.rejects(pending, /invalid generation/);
const before = calls;
await assert.rejects(guard('A', 0), /invalid generation/);
assert.equal(calls, before, 'invalid generation must not start an auth request');

// Actual cache service against deterministic storage. Delayed reads simulate
// a logout or a newer valid commit while an old disk snapshot is in flight.
const disk = new Map();
let delayRead;
let removals = 0;
globalThis.__ucapsaLocalReadTestStorage = {
  async getItem(key) {
    const captured = disk.get(key) ?? null;
    if (delayRead) await delayRead;
    return captured;
  },
  async setItem(key, value) { disk.set(key, value); },
  async removeItem(key) { removals++; disk.delete(key); },
  async getAllKeys() { return [...disk.keys()]; },
  async multiRemove(keys) { keys.forEach(key => disk.delete(key)); }
};
try {
  const keysUrl = dataUrl(source('src/services/offline/local-storage-keys.ts'));
  const adapterSource = source('src/services/offline/local-storage.ts')
    .replace("'@react-native-async-storage/async-storage'", JSON.stringify(dataUrl('export default globalThis.__ucapsaLocalReadTestStorage;')))
    .replace("'./local-storage-keys'", JSON.stringify(keysUrl))
    .replace("'./local-storage-selection'", JSON.stringify(dataUrl(source('src/services/offline/local-storage-selection.ts'))));
  const cacheSource = source('src/services/client-read-cache.service.ts')
    .replace("'./offline/local-storage'", JSON.stringify(dataUrl(adapterSource)))
    .replace("'../lib/client-diagnostics'", JSON.stringify(dataUrl('export function devWarn() {}')))
    .replace("'../utils/keyed-async.utils'", JSON.stringify(keyedUrl));
  const cache = await import(dataUrl(cacheSource));
  const resource = cache.clientReadKeys.dogs;
  await cache.writeClientResource('A', resource, ['A']);
  await cache.writeClientResource('B', resource, ['B']);
  delayRead = new Promise(resolve => { release = resolve; });
  const stale = cache.readClientResource('A', resource);
  await cache.clearClientReadCache('A');
  release();
  assert.equal(await stale, null);
  delayRead = undefined;
  assert.deepEqual((await cache.readClientResource('B', resource)).data, ['B']);
  const key = 'ucapsa:client-read:v1:A:' + resource;
  disk.set(key, JSON.stringify({ version: 99, scope: 'A', resource, saved_at: '2026-01-01', data: [] }));
  delayRead = new Promise(resolve => { release = resolve; });
  const oldSchema = cache.readClientResource('A', resource);
  await cache.writeClientResource('A', resource, ['new']);
  release();
  assert.equal(await oldSchema, null);
  delayRead = undefined;
  assert.equal(removals, 0, 'reading must never delete a newer commit');
  assert.deepEqual((await cache.readClientResource('A', resource)).data, ['new']);
  assert.equal(cache.legacyCustomerValueCacheKey('A'), 'ucapsa:customer-value:v1:A');
  disk.set(cache.legacyCustomerValueCacheKey('A'), 'legacy');
  disk.set(cache.legacyCustomerValueCacheKey('B'), 'legacy-B');
  await cache.clearClientReadCache('A');
  assert.equal(disk.has(cache.legacyCustomerValueCacheKey('A')), false);
  assert.equal(disk.get(cache.legacyCustomerValueCacheKey('B')), 'legacy-B');
} finally {
  delete globalThis.__ucapsaLocalReadTestStorage;
}
for (const name of ['achievements', 'announcements', 'calendar', 'class-rsvp',
  'class-schedules', 'dog-details', 'dogs', 'intro-agenda', 'programs']) {
  const code = fs.readFileSync('src/services/client-' + name + '.repository.ts', 'utf8');
  assert.match(code, /const account = createAccountSessionGuard\(/);
  assert.doesNotMatch(code, /async function account\(/);
  assert.equal((code.match(/supabase\.auth\.getSession\(/g) ?? []).length, 1);
}
console.log('PASS: unified account guard; no token, foreign account, auth error, invalid generation, delayed logout read, old schema vs new commit and legacy key isolation');

