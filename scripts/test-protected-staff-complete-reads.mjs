import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
function load(path, modules={}) {
  const exports={};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
    {exports,Error,Map,Set,Date,require:id=>{assert.ok(id in modules,id);return modules[id];}});
  return exports;
}
const util=load('src/utils/complete-snapshot.utils.ts');
const keys=load('src/services/offline/local-storage-keys.ts');
let actor='actor-A', role='admin', failPage=false, countDrift=false, switchOnPage=false;
const source=Array.from({length:1005},(_,i)=>({user_id:'client-'+i,dog_id:'dog-'+String(i).padStart(5,'0'),customer_name:'Customer',dog_name:'Dog',inactive_30d:true,inactivity_days:40}));
const calls=[];
const supabase={
  from(table) {
    assert.equal(table,'profiles');
    const query={select:()=>query,eq:(key,value)=>{assert.equal(key,'user_id');assert.equal(value,'actor-A');return query;},setHeader:(name,value)=>{assert.equal(value,'Bearer pinned');return query;},maybeSingle:async()=>({data:{user_id:'actor-A',role},error:null})};
    return query;
  },
  rpc(name,args,options) {
    assert.equal(name,'get_admin_client_followups');
    assert.equal(options?.count,'exact');
    let offset=0,limit=0;
    const query={order:key=>{assert.equal(key,'dog_id');return query;},range:(from,to)=>{offset=from;limit=to-from+1;return query;},setHeader:(key,val)=>{assert.equal(key,'Authorization');assert.equal(val,'Bearer pinned');return query;},
      then(resolve) {
        calls.push(offset);
        if (switchOnPage && offset>0) actor='actor-B';
        return Promise.resolve(offset>0&&failPage?{error:Error('network'),data:null,count:null}:{error:null,data:source.slice(offset,offset+Math.min(limit,73)),count:source.length+(offset>0&&countDrift?1:0)}).then(resolve);
      }};
    return query;
  }
};
const transport=load('src/services/offline/verified-staff-read.service.ts',{
  '../../lib/supabase':{supabase},'../auth.service':{getCurrentSession:async()=>({data:{session:{user:{id:actor},access_token:'pinned'}},error:null})},'./local-storage-keys':keys,'../../utils/complete-snapshot.utils':util
});
const followups=load('src/services/admin-client-followups.service.ts',{'../lib/supabase':{supabase},'./offline/verified-staff-read.service':transport});
const refresh=()=>transport.verifiedStaffRead('actor-A','admin','admin-followups',followups.getAdminClientFollowupRows);
const data=await refresh();assert.equal(data.length,1005);assert.equal(new Set(data.map(row=>row.dogId)).size,1005);assert.equal(calls[1],73);
failPage=true;await assert.rejects(refresh,/network/);failPage=false;
countDrift=true;await assert.rejects(refresh,e=>e.code==='UCAPSA_INCOMPLETE_SNAPSHOT');countDrift=false;
switchOnPage=true;await assert.rejects(refresh,e=>e.status===403);switchOnPage=false;actor='actor-A';
role='trainer';await assert.rejects(refresh,e=>e.status===403);
await assert.rejects(()=>transport.verifiedStaffRead('actor-A','trainer','admin-followups',followups.getAdminClientFollowupRows),e=>e.status===403);
console.log('Protected staff transport: real followup RPC, exact pages over 1000, pinned bearer, interrupted and drifting download, role and actor denial PASS');
