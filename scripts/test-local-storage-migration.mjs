import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { stripTypeScriptTypes } from 'node:module';

const keysUrl = 'data:text/javascript,' + encodeURIComponent(stripTypeScriptTypes(fs.readFileSync('src/services/offline/local-storage-keys.ts', 'utf8')));
const { storageKeys: keys } = await import(keysUrl);
const migrationCode = stripTypeScriptTypes(fs.readFileSync('experiments/offline-powersync/local-storage-migration.ts', 'utf8'))
  .replace("'../../src/services/offline/local-storage-keys'", JSON.stringify(keysUrl));
const { createSqliteLocalStorage } = await import('data:text/javascript,' + encodeURIComponent(migrationCode));
// Existing installations must keep the exact physical key strings.
const expectedAccountKeys = [
  [keys.clientRead('A', 'dogs'), 'ucapsa:client-read:v1:A:dogs'],
  [keys.legacyCustomerValue('A'), 'ucapsa:customer-value:v1:A'],
  [keys.home('A'), 'ucapsa:home:v1:A'],
  [keys.achievement('A', null), 'ucapsa:achievements:v2:A:all'],
  [keys.profile('A'), 'ucapsa:profile-cache:v1:A'],
  [keys.practiceActivity('A'), 'ucapsa:practice-activity:v1:A'],
  [keys.attendanceOutbox('A'), 'ucapsa:attendance-outbox:v1:A'],
  [keys.attendanceRefresh('A'), 'ucapsa:attendance-refresh:v1:A'],
  [keys.practiceOutbox('A'), 'ucapsa:practice-pending:v1:A'],
  [keys.valueExposureOutbox('A'), 'ucapsa:value-exposure-outbox:v1:A'],
  [keys.reminder('A', '2026-12-15'), '@ucapsa:intro-reminder:A:2026-12-15'],
  [keys.memberAppearance('A'), '@ucapsa/member-appearance/A'],
  [keys.practiceTargetDays('A'), 'ucapsa:practice-target-days:A'],
  [keys.quickHelp('A'), 'ucapsa-quick-help-v1:A'],
  [keys.tabHelp('A', 'classes'), 'ucapsa-tab-help-v1:A:classes'],
];
for (const [actual, expected] of expectedAccountKeys) assert.equal(actual, expected);
assert.equal(keys.identityGrant, 'ucapsa.offline.customer.v2');
assert.equal(keys.identityInstallMarker, 'ucapsa:offline-customer-install:v2');
assert.equal(keys.legacyIdentity, 'ucapsa:offline-last-verified-user:v1');
assert.equal(keys.expoPushToken, 'ucapsa:expoPushToken');
assert.equal(keys.publicAnnouncements, 'ucapsa:public-announcements:repository:v1');
assert.equal(keys.publicSnapshot('public-classes-v1'), 'ucapsa:public-snapshot:public-classes-v1');
assert.equal(keys.restaurantMenu, '@ucapsa:restaurant-menu:v1');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const name = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(name) : /\.tsx?$/.test(name) ? [name] : [];
  });
}
const direct = walk('src').filter(name => fs.readFileSync(name,'utf8').includes('@react-native-async-storage/async-storage'));
assert.deepEqual(direct, [path.join('src','services','offline','local-storage.ts')]);
const consumers = walk('src').filter(name => /import LocalStorage(?:,| from)/.test(fs.readFileSync(name,'utf8')));
assert.ok(consumers.length >= 18, 'all original consumers use the common adapter');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ucapsa-storage-migration-'));
const file = path.join(dir, 'synthetic.sqlite');
let nativeDb;
let failOnWrite = false;
let invalidateOnWrite = false;
let current = true;
function open() {
  nativeDb = new DatabaseSync(file);
  nativeDb.exec('CREATE TABLE IF NOT EXISTS local_storage_entries (id TEXT PRIMARY KEY, scope TEXT, storage_key TEXT, storage_value TEXT); CREATE TABLE IF NOT EXISTS local_storage_migrations (id TEXT PRIMARY KEY, version INTEGER);');
  const query = {
    getAll: async (sql, args) => nativeDb.prepare(sql).all(...args),
    getOptional: async (sql, args) => nativeDb.prepare(sql).get(...args) ?? null,
    execute: async (sql, args) => {
      if (failOnWrite && sql.includes('local_storage_migrations')) throw Error('simulated disk failure');
      nativeDb.prepare(sql).run(...args);
      if (invalidateOnWrite && sql.includes('local_storage_entries')) current = false;
    },
  };
  return { ...query, async writeTransaction(fn) {
    nativeDb.exec('BEGIN IMMEDIATE');
    try { const value = await fn(query); nativeDb.exec('COMMIT'); return value; }
    catch (error) { nativeDb.exec('ROLLBACK'); throw error; }
  } };
}
const saved = new Map([
  [keys.clientRead('A','dogs'), JSON.stringify({ data: [{ id: 'dog-1' }], saved_at: '2026-01-01' })],
  [keys.attendanceOutbox('A'), '[{"id":"op-1","status":"pending"}]'],
  [keys.attendanceRefresh('A'), '["op-1"]'],
  [keys.practiceOutbox('A'), '[{"id":"op-2"}]'],
  [keys.valueExposureOutbox('A'), '[{"id":"op-3"}]'],
  [keys.profile('B'), 'foreign'],
  [keys.identityGrant, 'not-for-sqlite'],
  [keys.expoPushToken, 'not-for-sqlite'],
  ['sb-example-auth-token', 'not-for-sqlite'],
  [keys.restaurantMenu, 'public'],
  [keys.clientRead('AB','dogs'), 'prefix-collision'],
]);
for (const [key] of expectedAccountKeys) if (!saved.has(key)) saved.set(key, 'legacy:' + key);
const legacy = {
  getAllKeys: async () => [...saved.keys()],
  multiGet: async requested => requested.map(key => [key, saved.get(key) ?? null]),
};
const assertCurrent = () => { if (!current) throw Error('revoked'); };
let db;
try {
  db = open();
  let a = createSqliteLocalStorage(db, 'A', assertCurrent);
  await assert.rejects(a.storage.getItem(keys.clientRead('A','dogs')), /not verified/);
  await assert.rejects(a.storage.getItem(keys.profile('B')), /outside storage scope/);
  await assert.rejects(a.storage.setItem(keys.identityGrant,'secret'), /outside storage scope/);
  failOnWrite = true;
  await assert.rejects(a.importLegacy(legacy), /disk failure/);
  failOnWrite = false;
  assert.equal((await db.getAll('SELECT id FROM local_storage_entries', [])).length, 0);
  assert.equal((await db.getAll('SELECT id FROM local_storage_migrations', [])).length, 0);
  invalidateOnWrite = true;
  await assert.rejects(a.importLegacy(legacy), /revoked/);
  invalidateOnWrite = false; current = true;
  assert.equal((await db.getAll('SELECT id FROM local_storage_entries', [])).length, 0);
  assert.equal(await a.importLegacy(legacy), 'imported');
  assert.equal((await a.storage.getAllKeys()).length, expectedAccountKeys.length);
  assert.equal(await a.storage.getItem(keys.attendanceOutbox('A')), saved.get(keys.attendanceOutbox('A')));
  assert.deepEqual(await a.storage.multiGet([keys.practiceOutbox('A'), keys.clientRead('A','not-downloaded')]), [[keys.practiceOutbox('A'),saved.get(keys.practiceOutbox('A'))],[keys.clientRead('A','not-downloaded'),null]]);
  await a.storage.removeItem(keys.attendanceOutbox('A'));
  await a.storage.setItem(keys.practiceOutbox('A'), '[{"id":"op-2","status":"confirmed"}]');
  assert.equal(await a.importLegacy(legacy), 'already-imported');
  assert.equal(await a.storage.getItem(keys.attendanceOutbox('A')), null, 'must not resurrect a removed outbox');
  assert.ok(saved.has(keys.attendanceOutbox('A')), 'legacy preserved');
  nativeDb.close(); nativeDb = undefined;
  db = open(); a = createSqliteLocalStorage(db, 'A', assertCurrent);
  assert.match(await a.storage.getItem(keys.practiceOutbox('A')), /confirmed/);
  const b = createSqliteLocalStorage(db, 'B', assertCurrent);
  assert.equal(await b.importLegacy(legacy), 'imported');
  assert.equal(await b.storage.getItem(keys.profile('B')), 'foreign');
  await assert.rejects(b.storage.getItem(keys.practiceOutbox('A')), /outside storage scope/);
  await a.storage.multiRemove([keys.practiceOutbox('A'),keys.valueExposureOutbox('A')]);
  assert.equal(await b.storage.getItem(keys.profile('B')), 'foreign');
  // No account data, auth credential, device token or public snapshot crosses scope.
  assert.ok(!(await a.storage.getAllKeys()).includes(keys.identityGrant));
  assert.ok(!(await a.storage.getAllKeys()).includes(keys.clientRead('AB','dogs')));
  const empty = createSqliteLocalStorage(db, 'C', assertCurrent);
  assert.equal(await empty.importLegacy(legacy), 'imported');
  assert.deepEqual(await empty.storage.getAllKeys(), []);
} finally {
  nativeDb?.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('PASS: real synthetic SQLite migration, legacy preserved, atomic rollback, scope isolation, exact parity, durable reopen, no resurrection or secret import');
