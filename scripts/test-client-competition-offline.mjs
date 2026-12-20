import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { mockLocalStorage } from './support/mock-local-storage.mjs';
function load(file, modules={}) {
  const source=fs.readFileSync(file,'utf8');
  const result=ts.transpileModule(source,{reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});
  assert.equal(result.diagnostics?.length,0,file);
  const exports={};
  vm.runInNewContext(result.outputText,{exports,require:name=>{if(name==='./offline/local-storage')return mockLocalStorage(modules.storage);assert.ok(name in modules,name);return {...modules[name],__esModule:true}},Date,Promise,Error,setTimeout,clearTimeout});
  return exports;
}
const disk=new Map();
let failDisk=false, account='A', calls=0, response;
const storage={getItem:async k=>disk.get(k)??null,setItem:async(k,v)=>{if(failDisk)throw Error('disk');disk.set(k,v)},getAllKeys:async()=>[...disk.keys()],multiRemove:async keys=>keys.forEach(k=>disk.delete(k))};
const keyed=load('src/utils/keyed-async.utils.ts');
const cache=load('src/services/client-read-cache.service.ts',{storage,'../lib/client-diagnostics':{devWarn(){}},'../utils/keyed-async.utils':keyed});
const supabase={auth:{getSession:async()=>({data:{session:account?{user:{id:account},access_token:'token-'+account}:null}})},rpc(name,args){calls++;assert.equal(name,'get_ucapsa_competition_leaderboard');assert.equal(args.p_season_id,'S');return {setHeader(k,v){assert.equal(k,'Authorization');assert.equal(v,'Bearer token-A');return response()}}}};
const common={'../lib/supabase':{supabase},'./client-read-cache.service':cache,'../utils/keyed-async.utils':keyed};
const shared=load('src/services/client-competition-refresh.internal.ts',common);
const ranking=load('src/services/client-competition-ranking.service.ts',{...common,'./client-competition-refresh.internal':shared});
const row={season_id:'S',dog_id:'old'};
response=async()=>({data:[row]});
await ranking.refreshCompetitionLeaderboard('A','S');
account='B';await assert.rejects(ranking.refreshCompetitionLeaderboard('A','S'),/account changed/);assert.equal(calls,1);
account='A';assert.equal((await ranking.getCachedCompetitionLeaderboard('A','S')).data[0].dog_id,'old');assert.equal(calls,1);
assert.equal(await ranking.getCachedCompetitionLeaderboard('B','S'),null);
response=async()=>{throw Error('offline')};await assert.rejects(ranking.refreshCompetitionLeaderboard('A','S'),/offline/);
response=async()=>({data:[{season_id:'OTHER'}]});await assert.rejects(ranking.refreshCompetitionLeaderboard('A','S'),/Invalid/);
failDisk=true;response=async()=>({data:[]});await assert.rejects(ranking.refreshCompetitionLeaderboard('A','S'),/disk/);failDisk=false;
assert.equal((await ranking.getCachedCompetitionLeaderboard('A','S')).data[0].dog_id,'old');
let settle;response=()=>new Promise(resolve=>{settle=resolve});
const late=ranking.refreshCompetitionLeaderboard('A','S');while(!settle)await Promise.resolve();
await cache.clearClientReadCache('A');settle({data:[row]});await assert.rejects(late,/invalidated/);
assert.equal(await ranking.getCachedCompetitionLeaderboard('A','S'),null);
response=async()=>({data:[]});const empty=await ranking.refreshCompetitionLeaderboard('A','S');assert.equal(empty.data.length,0);
for(const name of ['account','summary','constancy','exam','ranking','required-exams']){
 const source=fs.readFileSync('src/services/client-competition-'+name+'.service.ts','utf8');
 assert.ok(source.includes('refreshCompetitionResource(userId,'),name);
 assert.ok(!source.includes('writeClientResource('),name);
 assert.ok(source.includes(".setHeader('Authorization', 'Bearer ' + token)"),name);
}
for(const name of ['competition-constancy','competition-exam-result','competition-ranking']){
 const source=fs.readFileSync('src/app/client/'+name+'.tsx','utf8');
 const result=ts.transpileModule(source,{reportDiagnostics:true,compilerOptions:{jsx:ts.JsxEmit.ReactJSX}});
 assert.equal(result.diagnostics?.length,0,name);
 const local=source.indexOf(name==='competition-ranking'?'setLocalReady(true);':'// Local hydration is complete');
 const remote=source.indexOf(name==='competition-ranking'?'const [rankingResult, dogsResult':'const fresh = await');
 assert.ok(local>=0 && remote>local,name);
}
console.log('PASS: competition shared durable cache, token pinning, account/generation, offline read, disk failure, invalid snapshot, local hydration order');
