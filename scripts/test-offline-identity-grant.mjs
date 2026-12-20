import { mockLocalStorage } from './support/mock-local-storage.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const code=ts.transpileModule(fs.readFileSync('src/services/offline-identity.service.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;
const values=new Map(),secure=new Map();
let delayWrite=null;
const asyncStorage={getItem:async k=>values.get(k)??null,setItem:async(k,v)=>{values.set(k,v)},removeItem:async k=>{values.delete(k)},multiRemove:async ks=>{for(const k of ks)values.delete(k)}};
const secureStorage={read:async k=>secure.get(k)??null,write:async(k,v)=>{if(delayWrite)await delayWrite;secure.set(k,v)},remove:async k=>{secure.delete(k)}};
const id='10000000-0000-0000-0000-000000000001';
const user={id,email:'not-persisted@example.invalid',app_metadata:{role:'admin'}};
function load(){const exports={};vm.runInNewContext(code,{exports,Date,JSON,Number,Error,Promise,setTimeout,clearTimeout,AbortController,process:{env:{}},require:name=>{
if(name==='./offline/local-storage')return mockLocalStorage(asyncStorage);
if(name==='../lib/client-diagnostics')return {devWarn:()=>{}};
if(name==='./offline-identity-storage')return {offlineIdentityStorage:secureStorage};
throw Error(name);
}});return exports}
let grant=load();
values.set('ucapsa:offline-last-verified-user:v1',JSON.stringify({version:1,user_id:id,verified_at:new Date().toISOString()}));
assert.equal(await grant.readVerifiedLocalUser(),null,'legacy storage cannot grant identity');
await grant.rememberVerifiedLocalUser(user,'member');assert.equal((await grant.readVerifiedLocalUser()).role,'member');
assert.equal((await grant.readVerifiedLocalUser()).user.id,id);
assert.ok(!JSON.stringify([...secure.values()]).includes('not-persisted'));
assert.ok(!JSON.stringify([...secure.values()]).includes('admin'));
grant=load();assert.equal((await grant.readVerifiedLocalUser()).user.id,id);
const saved=[...secure.values()][0];const [key]=secure.keys();const [marker]=values.keys();
values.delete(marker);assert.equal(await grant.readVerifiedLocalUser(),null,'reinstall cannot revive keychain record');
values.set(marker,JSON.parse(saved).verified_at);
for(const bad of [{...JSON.parse(saved),role:'admin'},{...JSON.parse(saved),user_id:'invalid'},{...JSON.parse(saved),verified_at:'invalid'}]){
  secure.set(key,JSON.stringify(bad));values.set(marker,bad.verified_at);assert.equal(await grant.readVerifiedLocalUser(),null);
}
// A weekly visit, months offline, or a changed device clock never expires the grant.
for(const offsetDays of [3,7,31,365,-1]) {
  const old={...JSON.parse(saved),verified_at:new Date(Date.now()-offsetDays*86400000).toISOString()};
  secure.set(key,JSON.stringify(old));values.set(marker,old.verified_at);
  grant=load();
  assert.equal((await grant.readVerifiedLocalUser()).user.id,id,`retained at ${offsetDays} days`);
  assert.equal((await grant.readVerifiedLocalUser()).role,'member');
}
await grant.rememberVerifiedLocalUser(user,'admin');assert.equal(await grant.readVerifiedLocalUser(),null);
let release;delayWrite=new Promise(resolve=>{release=resolve});
const writing=grant.rememberVerifiedLocalUser(user,'client');await Promise.resolve();
const clearing=grant.clearVerifiedLocalUser();release();await Promise.all([writing,clearing]);
assert.equal(await grant.readVerifiedLocalUser(),null,'concurrent logout wins over pending write');
delayWrite=null;await grant.rememberVerifiedLocalUser(user,'client');await grant.clearVerifiedLocalUser();assert.equal(await grant.readVerifiedLocalUser(),null);
console.log('PASS: secure grant, no legacy trust, weekly/year-old grant retained, reinstall, no staff access, no email or tokens, logout race');



// Version 3 uses the SAME slot and marker. Existing runtime must not accept it.
for(const role of ['client','member','trainer','admin','super_admin']){
  await grant.rememberVerifiedProtectedUser(user,role,()=>{});
  assert.equal(secure.size,1);assert.equal(values.size,1);
  grant=load();
  assert.equal(await grant.readVerifiedLocalUser(),null);
  const protectedAccount=await grant.readVerifiedProtectedUser();
  assert.equal(protectedAccount.role,role);
  assert.equal(protectedAccount.purpose,'protected-local-read');
  assert.equal(protectedAccount.user.id,id);
  assert.equal(protectedAccount.user.email,undefined);
  assert.equal(protectedAccount.user.app_metadata.role,undefined);
}
await grant.clearVerifiedLocalUser();
assert.equal(await grant.readVerifiedProtectedUser(),null);
let unlockProtected;
delayWrite=new Promise(resolve=>{unlockProtected=resolve});
const protectedWrite=grant.rememberVerifiedProtectedUser(user,'admin',()=>{});
const rejected=assert.rejects(protectedWrite,/changed/);
await Promise.resolve();await Promise.resolve();
const logout=grant.clearVerifiedLocalUser();
unlockProtected();await rejected;await logout;
assert.equal(await grant.readVerifiedProtectedUser(),null);
delayWrite=null;
await grant.rememberVerifiedProtectedUser(user,'trainer',()=>{});
const v3=[...secure.values()][0];
secure.set(key,JSON.stringify({...JSON.parse(v3),purpose:'remote-write'}));
assert.equal(await grant.readVerifiedProtectedUser(),null);
secure.set(key,v3);values.delete(marker);
assert.equal(await grant.readVerifiedProtectedUser(),null);
console.log('PASS: single grant storage for all five roles, V3 cannot unlock compatibility runtime, no credentials, logout race and installation loss');
