import { mockLocalStorage } from './support/mock-local-storage.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const load=(file,modules={})=>{
 const exports={};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,
 {exports,require:n=>{if(n==='./offline/local-storage')return mockLocalStorage(modules['@react-native-async-storage/async-storage']);assert.ok(n in modules,n);return modules[n]},Date,Promise,Error,AbortController,setTimeout,clearTimeout});
 return exports;
};
const keys=load('src/utils/keyed-async.utils.ts');
const disk=new Map();
let failDisk=false;
const cache=load('src/services/client-read-cache.service.ts',{
 '@react-native-async-storage/async-storage':{__esModule:true,default:{getItem:async k=>disk.get(k)??null,setItem:async(k,v)=>{if(failDisk)throw Error('disk');disk.set(k,v)},getAllKeys:async()=>[...disk.keys()],multiRemove:async ks=>ks.forEach(k=>disk.delete(k)),removeItem:async k=>disk.delete(k)}},
 '../lib/client-diagnostics':{devWarn(){}},'../utils/keyed-async.utils':keys,
});
const local=load('src/services/client-achievements-local.ts',{
 '../lib/client-diagnostics':{devWarn(){}},
 '../constants/programCompletion':load('src/constants/programCompletion.ts'),
 './achievements.domain':load('src/services/achievements.domain.ts'),
 './client-read-cache.service':cache,
});
const def=code=>({code,title:code,icon:'star',unlocked_title:code,sort_order:1,is_active:true});
const award=(id,dog_id,user_id='A')=>({id,user_id,dog_id,achievement_code:'puppy_completed',awarded_at:'2026-01-01',source_id:'private',awarded_by:'staff'});
let tables={achievement_definitions:[def('puppy_completed'),def('training_attendance_5')],user_achievements:[award('1','dog1'),award('2','dog2')]};
let account='A',failNetwork=false,changeDuring=false,wrongOwner=false,requests=[];
const supabase={auth:{getSession:async()=>({data:{session:account?{user:{id:account},access_token:'token-'+account}:null}})},
 from(table){let token,from,to;const query={select:()=>query,eq:()=>query,setHeader:(k,v)=>{token=v;return query},order:()=>query,range:(a,b)=>{from=a;to=b;return query},abortSignal:async()=>{requests.push({table,token,from,to});if(changeDuring)account='B';if(failNetwork)throw Error('offline');const rows=wrongOwner&&table==='user_achievements'?[award('bad','dog1','B')]:tables[table];return {data:rows.slice(from,Math.min(to+1,from+1)),count:rows.length,error:null}}};return query}
};
const repo=load('src/services/client-achievements.repository.ts',{
 '../lib/supabase':{supabase}, '../utils/async.utils':{withOperationTimeout:p=>p},'../utils/keyed-async.utils':keys,
 '../utils/complete-snapshot.utils':load('src/utils/complete-snapshot.utils.ts'),
 './client-read-cache.service':cache,'./client-achievements-local':local,
});
let published=0;local.subscribeClientAchievementCatalog('A',()=>published++);
assert.equal(await local.readClientAchievementCatalog('A'),null);
const p1=repo.syncClientAchievements('A'),p2=repo.syncClientAchievements('A');await Promise.all([p1,p2]);assert.equal(published,1);assert.equal(requests.length,4);assert.ok(requests.every(r=>r.token==='Bearer token-A'));
let snapshot=await local.readClientAchievementCatalog('A');
assert.equal(snapshot.data.awards[0].awarded_by,null);
const project=local.projectClientAchievements;
assert.equal(project(snapshot.data,'dog1').find(a=>a.unlocked).achievement.id,'1');
assert.equal(project(snapshot.data,'dog2').find(a=>a.unlocked).achievement.id,'2');
assert.ok(!project(snapshot.data,'dog3').some(a=>a.unlocked));
const programs=[{enrollment:{dog_id:'dog1'},attendances:Array(5).fill({})},{enrollment:{dog_id:'dog2'},attendances:[{}]}];
const attendance=project(snapshot.data,'dog1',programs).find(a=>a.definition.code==='training_attendance_5');
assert.equal(attendance.progressCurrent,5);assert.equal(attendance.unlocked,false);
assert.equal(project(snapshot.data,'dog2',programs).find(a=>a.definition.code==='training_attendance_5').progressCurrent,1);
assert.equal(await local.readClientAchievementCatalog('B'),null);
const original=JSON.stringify(snapshot);
failNetwork=true;await assert.rejects(repo.syncClientAchievements('A'));failNetwork=false;
tables.user_achievements=[];failDisk=true;await assert.rejects(repo.syncClientAchievements('A'));failDisk=false;
assert.equal(JSON.stringify(await local.readClientAchievementCatalog('A')),original);assert.equal(published,1);
wrongOwner=true;await assert.rejects(repo.syncClientAchievements('A'));wrongOwner=false;
changeDuring=true;await assert.rejects(repo.syncClientAchievements('A'));changeDuring=false;account='A';
assert.equal(JSON.stringify(await local.readClientAchievementCatalog('A')),original);
await repo.syncClientAchievements('A');assert.equal((await local.readClientAchievementCatalog('A')).data.awards.length,0);assert.equal(published,2);
await cache.clearClientReadCache('A');assert.equal(await local.readClientAchievementCatalog('A'),null);
console.log('PASS: achievement catalog complete paging, coalesced refresh, fixed token, dog isolation, progress never awards, last disk copy survives network/disk/wrong owner/account change, empty official snapshot, logout');

