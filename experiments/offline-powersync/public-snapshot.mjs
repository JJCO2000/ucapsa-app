import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PowerSyncDatabase } from '@powersync/node';
import * as common from '@powersync/common';
import ts from '../../node_modules/typescript/lib/typescript.js';
import vm from 'node:vm';
async function load(file) {
  const source = await readFile(new URL(`../../src/services/offline/${file}`,import.meta.url),'utf8');
  const {outputText}=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});
  const exports={}; vm.runInNewContext(outputText,{exports,require:name=>{assert.equal(name,'@powersync/common');return common;}}); return exports;
}
const {publicAnnouncementSchema:schema}=await load('public-announcement-schema.ts');
const {PUBLIC_SNAPSHOT_ID:id,PUBLIC_CALENDAR_SNAPSHOT_ID:calendarId,PUBLIC_CLASSES_SNAPSHOT_ID:classesId,PUBLIC_SNAPSHOT_READ:read,PUBLIC_SNAPSHOT_REPLACE:replace}=await load('public-announcement-store.types.ts');
const dir=await mkdtemp(join(tmpdir(),'ucapsa-public-snapshot-'));
const open=async()=>{const db=new PowerSyncDatabase({schema,database:{dbFilename:'public.db',dbLocation:dir,readWorkerCount:1,implementation:{type:'node:sqlite'}}});await db.init();return db;};
let db;
try {
  db=await open();assert.equal(await db.getOptional(read,[id]),null);
  await db.execute(replace,[id,'[{"id":"synthetic"}]','first']);
  assert.equal((await db.getOptional(read,[id])).saved_at,'first');
  await db.execute(replace,[calendarId,'{"events":[],"cancellations":[]}','calendar']);
  assert.equal((await db.getOptional(read,[calendarId])).saved_at,'calendar');
  await db.execute(replace,[classesId,'{"programs":[],"schedules":[],"versions":[],"cancellations":[]}','classes']);
  assert.equal(await db.getNextCrudTransaction(),null,'Public local-only snapshots must never enter upload queue');
  await db.close();db=await open();assert.equal((await db.getOptional(read,[id])).saved_at,'first');
  await db.execute(replace,[id,'[]','second']);assert.equal((await db.getOptional(read,[id])).payload,'[]');
  assert.equal((await db.getOptional(read,[calendarId])).saved_at,'calendar');
  assert.equal((await db.getOptional(read,[classesId])).saved_at,'classes');
  assert.equal(await db.getNextCrudTransaction(),null);
  console.log('PASS: production schema and SQL on actual PowerSync Node SQLite; restart, replace/delete visibility and no CRUD uploads');
} finally {if(db)await db.close();await rm(dir,{recursive:true,force:true});}
