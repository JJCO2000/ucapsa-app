import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const code=ts.transpileModule(fs.readFileSync('src/hooks/useClientClassRsvp.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const defer=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject}};
const tick=async()=>{for(let i=0;i<20;i++)await Promise.resolve()};
let slots=[],index=0,queued=[],scopeArgs=['A','e','2026-12-20'],gen=0;
const same=(a,b)=>a?.length===b?.length&&a.every((x,i)=>Object.is(x,b[i]));
function useState(initial){const n=index++;if(!slots[n])slots[n]={value:initial};return [slots[n].value,v=>{slots[n].value=typeof v==='function'?v(slots[n].value):v}]}
function useRef(value){const n=index++;return slots[n]??(slots[n]={current:value})}
function useCallback(fn,deps){const n=index++;if(!slots[n]||!same(slots[n].deps,deps))slots[n]={value:fn,deps};return slots[n].value}
function useEffect(fn,deps){const n=index++;if(!slots[n]||!same(slots[n].deps,deps)){const prev=slots[n];slots[n]={deps};queued.push(()=>{prev?.cleanup?.();slots[n].cleanup=fn()})}}
const reads=[],syncs=[],saves=[],listeners=new Map();
const repo={readClientClassRsvp:(...args)=>{const d=defer();reads.push({args,...d});return d.promise},syncClientClassRsvp:(...args)=>{const d=defer();syncs.push({args,...d});return d.promise},
subscribeClientClassRsvp:(...args)=>{const listener=args.pop(),key=JSON.stringify(args);listeners.set(key,listener);return()=>listeners.delete(key)},
saveClientClassRsvp:(...args)=>{const d=defer();saves.push({args,...d});return d.promise}};
const mods={react:{useState,useRef,useCallback,useEffect},'expo-router':{useFocusEffect:fn=>useEffect(fn,[fn])},'../lib/client-diagnostics':{devWarn(){}},'../services/client-read-cache.service':{getClientCacheGeneration:()=>gen},'../services/client-class-rsvp.repository':repo};
const exports={};vm.runInNewContext(code,{exports,require:n=>{assert.ok(n in mods,n);return mods[n]},Promise,Error});
const render=(args=scopeArgs)=>{scopeArgs=args;index=0;const v=exports.useClientClassRsvp(...scopeArgs);const effects=queued;queued=[];effects.forEach(fn=>fn());return v};
const data=(response)=>({data:response===null?null:{response},saved_at:'2026-12-13T00:00:00Z'});
assert.equal(render().snapshot,null);
reads[0].resolve(data('yes'));await tick();let v=render();assert.equal(v.snapshot.data.response,'yes');assert.equal(v.verified,false);assert.equal(syncs.length,1);
syncs[0].reject(Error('offline'));await tick();assert.equal(render().snapshot.data.response,'yes');
assert.equal(await render().save('no'),'ignored');assert.equal(saves.length,0);
const pub=()=>listeners.get(JSON.stringify(scopeArgs));pub()(data('yes'));v=render();assert.equal(v.verified,true);
const saving=v.save('no');assert.equal(render().saving,true);assert.equal(await render().save('no'),'ignored');saves[0].resolve(null);assert.equal(await saving,'reconcile');v=render();assert.equal(v.snapshot.data.response,'yes');assert.equal(v.verified,false);
pub()(data('no'));v=render();assert.equal(v.snapshot.data.response,'no');assert.equal(v.verified,true);
const late=v.save('yes');const switched=render(['B','e','2026-12-20']);assert.equal(switched.snapshot,null);assert.equal(switched.verified,false);saves[1].reject(Error('late'));assert.equal(await late,'ignored');
// A newer committed publication must win over a delayed first disk read.
pub()(data(null));reads[1].resolve(data('yes'));await tick();v=render();assert.equal(v.snapshot.data,null);
assert.equal(v.verified,true);syncs[1].resolve({});await tick();
gen++;v=render();assert.equal(v.snapshot,null);assert.equal(v.verified,false,'new cache generation cannot show previous session');
const beforeLocal=syncs.length;
v=render(['C','e','2026-12-20',false]);reads.at(-1).resolve(data('yes'));await tick();v=render();
assert.equal(v.snapshot.data.response,'yes');assert.equal(v.verified,false);assert.equal(syncs.length,beforeLocal);
assert.equal(await v.save('no'),'ignored');await v.refresh();assert.equal(syncs.length,beforeLocal);
v=render(['C','e','2026-12-20',true]);assert.equal(v.verified,false);
listeners.get(JSON.stringify(['C','e','2026-12-20']))(data('no'));assert.equal(render().verified,true);
assert.equal(render(['C','e','2026-12-20',false]).verified,false);
assert.equal(render(['C','e','2026-12-20',true]).verified,false,'reconnect must reverify instead of reinstating cached write authority');
console.log('PASS: RSVP hook local-first display, unknown vs verified empty, write gate, duplicate taps, disk refresh failure, scope/generation and late hydration');
