import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PowerSyncDatabase, Schema, Table, column } from '@powersync/node';
const dir = await mkdtemp(join(tmpdir(), 'ucapsa-powersync-'));
const schema = new Schema({
  practice_drafts: new Table({ owner_id: column.text, note: column.text }),
});
const open = async (scope) => {
  const db = new PowerSyncDatabase({schema, database: { dbFilename: `${scope}.db`, dbLocation: dir, readWorkerCount: 1, implementation: {type: 'node:sqlite'} }});
  await db.init();
  return db;
};
let db;
try {
  // No connector, credentials or server; each operation must work locally.
  db = await open('test-account-a');
  assert.deepEqual(await db.getAll('SELECT * FROM practice_drafts'), []);
  console.log('PASS cold launch without a network connection');
  const id = 'd18f1d4b-8f96-4c2b-831f-099be14c6ca3';
  await db.execute('INSERT INTO practice_drafts (id, owner_id, note) VALUES (?, ?, ?)', [id,'account-a','synthetic practice']);
  assert.equal((await db.getAll('SELECT * FROM practice_drafts'))[0].id, id);
  const first = await db.getNextCrudTransaction();
  assert.equal(first.crud.length, 1); assert.equal(first.crud[0].id, id);
  console.log('PASS local write + SDK-generated durable upload queue');
  await db.close(); db = await open('test-account-a');
  assert.equal((await db.getAll('SELECT * FROM practice_drafts'))[0].id, id);
  const replay = await db.getNextCrudTransaction();
  assert.equal(replay.crud.length, 1); assert.equal(replay.crud[0].id, id);
  console.log('PASS restart preserves data and unacknowledged operation ID');
  await db.close(); db = await open('test-account-b');
  assert.deepEqual(await db.getAll('SELECT * FROM practice_drafts'), []);
  assert.equal(await db.getNextCrudTransaction(), null);
  console.log('PASS separate database files isolate two synthetic accounts');
  await db.close(); db = await open('test-account-a');
  assert.equal((await db.getNextCrudTransaction()).crud[0].id, id);
  console.log('PASS switching files preserves pending write in original account');
} finally { if (db) await db.close(); await rm(dir, {recursive:true,force:true}); }
