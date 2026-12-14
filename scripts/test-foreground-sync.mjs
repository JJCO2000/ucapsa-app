import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const timers = new Map();
let nextId = 0, active = true, connected = true, pending = false, waiting = false, attempts = 0, release;
const exports = {};
const code = ts.transpileModule(fs.readFileSync('src/services/foreground-sync.service.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
vm.runInNewContext(code,{exports,Promise,setTimeout:(fn,delay)=>{const id=++nextId;timers.set(id,{fn,delay});return id;},clearTimeout:id=>timers.delete(id)});
const scheduler = exports.createForegroundSyncScheduler({
  isActive:()=>active,isConnected:async()=>connected,
  flush:async()=>{attempts++;if(release)await release;return {attendanceWork:waiting?'awaiting_account':pending?'retry':'success'};},
  reportClientDiagnostic:error=>{throw error;},
});
const drain=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
async function fire(delay){
  assert.equal(timers.size,1);
  const [id,task]=[...timers][0];assert.equal(task.delay,delay);
  timers.delete(id);task.fn();await drain();
}
await scheduler.request();assert.equal(attempts,1);assert.equal(timers.size,0,'idle has no timer');
pending=true;connected=false;await scheduler.request();assert.equal(attempts,1);assert.equal(timers.size,0,'offline has no timer');
connected=true;await scheduler.request();assert.equal(attempts,2);
await fire(30000);await fire(60000);await fire(120000);
assert.equal(attempts,5);assert.equal(timers.size,0,'bounded failed-work retry');
await scheduler.request();assert.equal(timers.size,1);
active=false;scheduler.pause();assert.equal(timers.size,0);
await scheduler.request();assert.equal(attempts,6);
active=true;pending=false;await scheduler.request();assert.equal(timers.size,0);
let unblock;release=new Promise(resolve=>{unblock=resolve;});
const first=scheduler.request();await drain();
await scheduler.request();await scheduler.request();assert.equal(attempts,8,'only one active run');
release=undefined;unblock();await first;await drain();assert.equal(attempts,9,'additional events coalesce into a single rerun');
waiting=true;pending=true;await scheduler.request();assert.equal(attempts,10);assert.equal(timers.size,0,'wrong account requires login event, never retry timer');
scheduler.stop();await scheduler.request();assert.equal(attempts,10);assert.equal(timers.size,0);
console.log('PASS: idle/offline no timers, bounded retry only after failed work, pause, coalesced events, cleanup');
