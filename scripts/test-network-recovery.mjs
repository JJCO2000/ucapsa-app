import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const code=ts.transpileModule(fs.readFileSync('src/services/network-recovery.service.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
function mock() {
  let callback, resolve, removed=0, recoveries=0;
  const exports={};
  vm.runInNewContext(code,{exports,require:n=>{
    if(n==='expo-network')return {
      addNetworkStateListener:fn=>{callback=fn;return {remove(){removed++}}},
      getNetworkStateAsync:()=>new Promise(r=>{resolve=r}),
    };
    if(n==='../lib/client-diagnostics')return {devWarn(){}};
    throw Error(n);
  }});
  const stop=exports.subscribeToNetworkRecovery(()=>{recoveries++});
  return {stop,initial:s=>resolve(s),event:s=>callback(s),get recoveries(){return recoveries},get removed(){return removed}};
}
const down={isConnected:false,isInternetReachable:false}, up={isConnected:true,isInternetReachable:true}, captive={isConnected:true,isInternetReachable:false};
let a=mock();a.initial(down);await Promise.resolve();
a.event(down);assert.equal(a.recoveries,0);
a.event(captive);assert.equal(a.recoveries,0);
a.event(up);a.event(up);assert.equal(a.recoveries,1);
a.event(down);a.event(up);assert.equal(a.recoveries,2);
a.stop();a.event(down);a.event(up);assert.equal(a.recoveries,2);assert.equal(a.removed,1);
a=mock();a.event(down);a.event(up);a.initial(down);await Promise.resolve();a.event(up);
assert.equal(a.recoveries,1,'late snapshot cannot create fake reconnect');
a.stop();
a=mock();a.initial(up);await Promise.resolve();a.event(up);assert.equal(a.recoveries,0,'no sync on stable online state');a.stop();
for(const file of ['src/app/_layout.tsx','src/hooks/useSession.tsx','src/components/attendance/AttendanceScanner.tsx','src/services/network-recovery.service.ts']){
  assert.ok(!/setInterval\s*\(/.test(fs.readFileSync(file,'utf8')),file+' must not poll');
}
console.log('PASS: event-driven recovery, stable/captive/offline suppression, repeated transition, cleanup, late snapshot, no polling');
