import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {staffHarness,deferred,flush} from './protected-staff-screen-test-harness.mjs';
const file='src/app/(tabs)/admin-clients.tsx';
const screen=fs.readFileSync(file,'utf8');
function harness(protectedMode=false){
 const calls={profiles:[],members:[],followups:[],dogs:[]};
 const make=name=>()=>{const d=deferred();calls[name].push(d);return d.promise;};
 const h=staffHarness(file,'admin-directory',{
   getAdminClientProfiles:make('profiles'),getAdminActiveMembershipUserIds:make('members'),getAdminClientFollowupRows:make('followups'),
   getActiveDogNamesByUserIds:ids=>{const d=deferred();d.ids=ids;calls.dogs.push(d);return d.promise;},
 },{protected:protectedMode});
 return {...h,calls};
}
async function fulfill(h,i,id){
 h.calls.profiles[i].resolve([{user_id:id,role:'client'}]);h.calls.members[i].resolve([id]);
 h.calls.followups[i].resolve([{userId:id,dogName:'Buddy'},{userId:id,dogName:'Buddy'}]);await flush();
 h.calls.dogs.find(d=>d.ids.includes(id)).resolve({[id]:['Buddy']});
}
{
 const h=harness();const first=h.render().refresh(),newest=h.render().refresh();
 await fulfill(h,1,'B');await newest;await fulfill(h,0,'A');await first;
 const d=h.render().data;assert.equal(d.profileRows[0].user_id,'B');assert.equal(d.memberIds[0],'B');
 assert.equal(d.nextDogNames.B[0],'Buddy');assert.equal(d.nextFollowupDogNames.B.length,1);
 const cleanup=h.focus();cleanup();await fulfill(h,2,'C');await flush();assert.equal(h.render().data.profileRows[0].user_id,'B');
}
{
 const h=harness();const p=h.render().refresh();
 h.calls.profiles[0].reject(Error('offline'));h.calls.members[0].resolve([]);h.calls.followups[0].resolve([]);await p;
 assert.equal(h.render().data,null);assert.equal(h.render().error,true);assert.equal(h.render().loading,false);
}
{
 const h=harness(true);h.seed({profileRows:[{user_id:'A'}],memberIds:[],nextDogNames:{},nextFollowupDogNames:{}});
 h.session.localReadOnly=true;h.restart();await h.render().refresh();assert.equal(h.render().data.profileRows[0].user_id,'A');
 h.session.user={id:'B'};assert.equal(h.render().data,null);await h.render().refresh();assert.equal(h.render().data,null);
 assert.equal(h.calls.profiles.length,0);
}
const domain={};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/services/admin-directory-classification.domain.ts','utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText,{exports:domain,module:{exports:domain}});
const active=new Set(['active-client']);
assert.equal(domain.matchesDirectoryFilter({user_id:'former',role:'member'},'members',active),false);
assert.equal(domain.matchesDirectoryFilter({user_id:'active-client',role:'client'},'members',active),true);
assert.equal(domain.directoryStatusLabel({user_id:'former',role:'member'},active),'Cliente');
for(const token of ['getAdminActiveMembershipUserIds()','matchesDirectoryFilter(profile,','directoryStatusLabel(profile, activeMemberIds)','const isSocio = activeMemberIds.has(profile.user_id)','!loading && !error && hasData ? <View'])assert.ok(screen.includes(token),token);
assert.ok(!screen.includes("profile.role !== 'member'")&&!screen.includes("profile.role === 'member'"));
console.log('Admin directory: actual hook, concurrent/blur/account, offline cold, error and membership SSOT PASS');
