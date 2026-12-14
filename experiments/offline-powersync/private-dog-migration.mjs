import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PowerSyncDatabase } from '@powersync/node';
import * as common from '@powersync/common';
import ts from '../../node_modules/typescript/lib/typescript.js';
import vm from 'node:vm';

async function load(file) {
  const source=await readFile(new URL(file,import.meta.url),'utf8');
  const {outputText}=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});
  const exports={};vm.runInNewContext(outputText,{exports,require:name=>{assert.equal(name,'@powersync/common');return common;}});return exports;
}
const {privateDogSchema:schema}=await load('private-dog-schema.ts');
const {createPrivateDogDao}=await load('private-dog-dao.ts');
const dir=await mkdtemp(join(tmpdir(),'ucapsa-private-dog-synthetic-'));
const open=async()=>{const db=new PowerSyncDatabase({schema,database:{dbFilename:'synthetic-private.db',dbLocation:dir,readWorkerCount:1,implementation:{type:'node:sqlite'}}});await db.init();return db;};
const at='2020-01-01T00:00:00.000Z', detailAt='2019-01-01T00:00:00.000Z';
const dog=(scope,id,name)=>({id,name,avatar_key:'dog',avatar_color:'red',photo_path:scope+'/'+id+'/123.jpg',is_active:true,created_at:at,updated_at:at});
const catalog=(scope,rows)=>({dogs:{version:1,scope,resource:'dogs',saved_at:at,data:rows},details:rows.slice(0,1).map(d=>({version:1,scope,resource:'dog-details:'+d.id,saved_at:detailAt,data:{id:d.id,breed:'Synthetic',birth_date:null,sex:'male',weight_kg:0}}))});
const a=catalog('A',[dog('A','a','Dog A'),dog('A','b','Dog B')]), b=catalog('B',[dog('B','a','Other account dog')]);
const original=JSON.stringify(a);
const equal=(actual,expected)=>assert.deepEqual(JSON.parse(JSON.stringify(actual)),expected);
const allowed=()=>{};
let db;
try {
  db=await open();let dao=createPrivateDogDao(db);
  assert.equal(await dao.read('A',allowed),null);
  let checks=0;
  await assert.rejects(dao.importLegacy('A',a,()=>{if(++checks===3)throw Error('generation invalidated inside transaction')}),/generation invalidated/);
  assert.equal(await dao.read('A',allowed),null,'Failed import must not publish marker or rows');
  assert.equal((await db.getAll('SELECT id FROM private_dogs')).length,0);
  assert.equal(await dao.importLegacy('A',a,allowed),'imported');
  equal(await dao.read('A',allowed),a);
  assert.equal(JSON.stringify(a),original,'Migration does not mutate old source');
  assert.equal(await dao.read('B',allowed),null);
  await assert.rejects(dao.importLegacy('B',a,allowed),/Invalid/);
  assert.equal(await dao.importLegacy('B',b,allowed),'imported');
  equal(await dao.read('B',allowed),b);
  assert.equal(await db.getNextCrudTransaction(),null,'Local-only tables must not queue writes');
  await db.close();db=await open();dao=createPrivateDogDao(db);
  equal(await dao.read('A',allowed),a);equal(await dao.read('B',allowed),b);
  const updated=catalog('A',[dog('A','b','Updated Dog')]);
  const controller=new AbortController();
  const observed=dao.observe('A',allowed,controller.signal)[Symbol.asyncIterator]();
  const next=async()=>{let timer;try{return await Promise.race([observed.next(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('watch timed out')),5000)})]);}finally{clearTimeout(timer);}};
  try {
    equal((await next()).value,a);
    const pending=next();
    await dao.replace('A',updated,allowed);
    equal((await pending).value,updated);
  } finally {controller.abort();await observed.return();}

  assert.equal(await dao.importLegacy('A',a,allowed),'already-imported');
  equal(await dao.read('A',allowed),updated);
  await dao.replace('A',{dogs:updated.dogs,details:[]},allowed);
  equal(await dao.read('A',allowed),updated,'Missing detail refresh is not authoritative deletion');
  checks=0;await assert.rejects(dao.replace('A',a,()=>{if(++checks===2)throw Error('revoked')}),/revoked/);
  equal(await dao.read('A',allowed),updated);
  await assert.rejects(dao.replace('A',{...a,details:[...b.details]},allowed),/foreign/);
  equal(await dao.read('A',allowed),updated);equal(await dao.read('B',allowed),b);
  await dao.replace('A',catalog('A',[]),allowed);
  equal(await dao.read('A',allowed),catalog('A',[]));
  equal(await dao.read('B',allowed),b);
  assert.equal(await db.getNextCrudTransaction(),null);
  await db.execute('UPDATE dog_catalog_state SET schema_version = ? WHERE id = ?',[99,'B']);
  await assert.rejects(dao.read('B',allowed),/Unsupported/);
  await assert.rejects(dao.replace('B',b,allowed),/Unsupported/);
  assert.equal((await db.getAll('SELECT id FROM private_dog_details WHERE scope=?',['A'])).length,0);
  console.log('PASS: real SQLite normalized dog catalog, migration marker + data atomic rollback, reopen, reactive DAO, schema gate, time and zero/null parity, scope isolation, no legacy overwrite, confirmed empty/deletion, no CRUD queue');
} finally {if(db)await db.close();await rm(dir,{recursive:true,force:true});}
