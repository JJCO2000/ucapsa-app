import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
function load(file, dependencies={}, globals={}) {
  const exports={};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{exports,JSON,Date,Array,Set,Map,Error,Number,...globals,require:name=>{assert.ok(name in dependencies,name);return dependencies[name];}});
  return exports;
}
const common=load('src/services/offline/public-snapshot-repository.core.ts');
const domain=load('src/services/programs.domain.ts');
const complete=load('src/utils/complete-snapshot.utils.ts');
const transport=load('src/services/offline/classes-bundle-transport.ts',{'../../utils/complete-snapshot.utils':complete});
const core=load('src/services/offline/public-classes-repository.core.ts',{'./public-snapshot-repository.core':common,'../programs.domain':domain});
const program={id:'p',code:'puppy',name:'Puppy',is_active:true,secret:'must not persist'};
const base={id:'s',program_id:'p',name:'Base',day_of_week:0,start_time:'10:00',repeat_type:'weekly',cycle_start_date:null,sequence_order:1,is_active:true,change_note:'private'};
const version=(id,start,end,time,extra={})=>({...base,id,schedule_id:'s',effective_from:start,effective_to:end,start_time:time,retired_at:null,created_by:'staff',change_note:'private',...extra});
const cancellation={id:'c',schedule_id:'s',cancellation_date:'2026-12-20',reason:'public',restored_at:null,created_by:'staff',announcement_id:'private',schedule:{secret:'private'}};
const old=version('v1','2026-11-01','2026-12-12','09:00');
const current=version('v2','2026-12-13','2026-12-26','11:00',{repeat_type:'biweekly',cycle_start_date:'2026-12-06'});
const future=version('v3','2026-12-27',null,'11:00',{is_active:false});
const bundle={programs:[program],schedules:[base],versions:[old,current,future],cancellations:[cancellation]};
let saved=null,calls=0,fail=false,diskFail=false,next=bundle;
const store={read:async()=>saved,replace:async value=>{if(diskFail)throw Error('disk');saved=value;}};
const fetch=async()=>{calls++;if(fail)throw Error('network');return next;};
let repo=core.createPublicClassesRepository(store,fetch);
assert.equal(await repo.read(),null);assert.equal(calls,0);
const [a,b]=await Promise.all([repo.refresh(),repo.refresh()]);assert.equal(calls,1);
assert.equal(a.data.schedules.length,3);assert.equal(b.data.cancellations[0].schedule.start_time,'11:00');
assert.equal(domain.getProgramSchedulesForDate(a.data.schedules,'2026-12-06')[0].start_time,'09:00');
assert.equal(domain.getProgramSchedulesForDate(a.data.schedules,'2026-12-13').length,0);
assert.equal(domain.getProgramSchedulesForDate(a.data.schedules,'2026-12-20')[0].start_time,'11:00');
assert.equal(domain.getProgramSchedulesForDate(a.data.schedules,'2026-12-27').length,0);
assert.ok(!saved.payload.includes('private')&&!saved.payload.includes('staff')&&!saved.payload.includes('secret'));
repo=core.createPublicClassesRepository(store,fetch);fail=true;
assert.equal((await repo.read()).data.schedules.length,3);assert.equal(calls,1);
await assert.rejects(repo.refresh(),/network/);assert.equal((await repo.read()).data.cancellations.length,1);
fail=false;
for(const [bad,regex] of [
  [{...bundle,programs:[{...program,is_active:false}]},/Invalid/],
  [{...bundle,versions:[{...old,schedule_id:'hidden'}]},/Out-of-scope/],
  [{...bundle,cancellations:[{...cancellation,schedule_id:'hidden'}]},/Out-of-scope/],
  [{...bundle,versions:[old,{...current,effective_from:'2026-12-12'}]},/Overlapping/],
  [{...bundle,cancellations:[cancellation,{...cancellation,id:'dup'}]},/Duplicate class cancellation/],
  [{...bundle,versions:[{...current,cycle_start_date:null}]},/Invalid/],
]) {next=bad;await assert.rejects(repo.refresh(),regex);assert.equal((await repo.read()).data.cancellations.length,1);}
next={...bundle,cancellations:[]};diskFail=true;await assert.rejects(repo.refresh(),/disk/);
assert.equal((await repo.read()).data.cancellations.length,1);
diskFail=false;await repo.refresh();assert.equal((await repo.read()).data.cancellations.length,0);
next={programs:[],schedules:[],versions:[],cancellations:[]};await repo.refresh();assert.equal((await repo.read()).data.schedules.length,0);
// Exercise actual transport with a fake anonymous client. It must only query
// versions and cancellations by permitted base IDs and exclude private columns.
let queries=[];
const rows={programs:[program,{...program,id:'inactive',is_active:false}],program_schedules:[base,{...base,id:'hidden',program_id:'inactive'}],program_schedule_versions:[old,current,future,{...old,id:'hidden-v',schedule_id:'hidden'}],program_class_cancellations:[cancellation,{...cancellation,id:'hidden-c',schedule_id:'hidden'}]};
const client={from(table){const q={table,filters:[],cols:'',select(cols){this.cols=cols;return this},eq(k,v){this.filters.push([k,x=>x===v]);return this},in(k,vs){this.filters.push([k,x=>vs.includes(x)]);return this},is(k,v){return this.eq(k,v)},order(){return this},range(from,to){this.fromIndex=from;this.toIndex=to;return this},abortSignal(){return this},then(resolve){queries.push(this);const filtered=rows[table].filter(r=>this.filters.every(([k,f])=>f(r[k])));return Promise.resolve({error:null,count:filtered.length,data:filtered.slice(this.fromIndex,Math.min(this.toIndex+1,this.fromIndex+2)).map(r=>Object.fromEntries(this.cols.split(',').map(k=>[k,r[k]])))}).then(resolve)}};return q}};
let transportStore=null;
const real=load('src/services/offline/public-classes-repository.ts',{
  '@supabase/supabase-js':{createClient:(url,key,options)=>{assert.equal(options.auth.persistSession,false);return client}},
  '../../utils/async.utils':{DEFAULT_READ_TIMEOUT_MS:1000},
  '../../lib/client-diagnostics':{devWarn:()=>{}},
  './public-announcement-store':{createPublicSnapshotStore:()=>({read:async()=>transportStore,replace:async x=>{transportStore=x}})},
  './public-announcement-store.types':{PUBLIC_CLASSES_SNAPSHOT_ID:'classes'},
  './public-classes-repository.core':core,
  './classes-bundle-transport':transport,
},{process:{env:{}},AbortController,setTimeout,clearTimeout});
assert.equal((await real.refreshPublicClasses()).data.schedules.length,3);
assert.equal(queries.length,5);
for(const q of queries.filter(q=>q.table==='program_schedule_versions'||q.table==='program_class_cancellations')){
  assert.ok(q.filters.some(([k,f])=>k==='schedule_id'&&f('s')&&!f('hidden')));
  assert.ok(!/created_by|change_note|restored_by|announcement_id|\*/.test(q.cols));
}
rows.programs=[];queries=[];assert.equal((await real.refreshPublicClasses()).data.schedules.length,0);assert.equal(queries.length,1);
console.log('PASS: public classes scoped transport, version history, biweekly cycle, inactive version, cancellation/restore, persistence, retry and field minimization');
