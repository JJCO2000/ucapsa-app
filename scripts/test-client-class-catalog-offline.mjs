import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = fs.readFileSync('src/hooks/useClientClassCatalog.ts', 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => {resolve=a; reject=b;}); return {promise,resolve,reject}; };
const ticks = async () => { for(let i=0;i<12;i++) await Promise.resolve(); };
const programs = (scope, ids) => ({scope, saved_at:'2020-01-01T00:00:00Z',data:ids.map(id=>({enrollment:{id,user_id:scope,status:'active'}}))});
const schedule = (scope, label) => ({scope, saved_at:'2020-01-01T00:00:00Z',data:{schedules:[label],cancellations:[]},legacy:false});
function harness() {
  let cursor=0,focusPending=false,focusDeps,focusCallback,cleanup,generation=0;
  const slots=[],reads=[],writes=[],listeners=[];
  const equal=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));
  const react={
    useState(initial){const i=cursor++;if(!(i in slots))slots[i]=initial;return [slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v}];},
    useRef(initial){const i=cursor++;return slots[i]??(slots[i]={current:initial});},
    useCallback(fn,deps){const i=cursor++;if(!equal(slots[i]?.deps,deps))slots[i]={fn,deps};return slots[i].fn;},
  };
  function read(kind,id){const d=deferred();reads.push({kind,id,...d});return d.promise;}
  function subscribe(kind,id,fn){const item={kind,id,fn,active:true};listeners.push(item);return ()=>{item.active=false};}
  function sync(kind,id){const d=deferred();writes.push({kind,id,...d});return d.promise;}
  const modules={
    react,'expo-router':{useFocusEffect(fn){if(fn!==focusDeps){focusDeps=fn;focusCallback=fn;focusPending=true;}}},
    '../lib/client-diagnostics':{devWarn(){}},
    '../services/client-read-cache.service':{getClientCacheGeneration:()=>generation},
    '../services/client-programs.repository':{readClientPrograms:id=>read('program',id),subscribeClientPrograms:(id,fn)=>subscribe('program',id,fn),syncClientPrograms:id=>sync('program',id)},
    '../services/client-class-schedules.repository':{readClientClassSchedules:id=>read('schedule',id),subscribeClientClassSchedules:(id,fn)=>subscribe('schedule',id,fn),syncClientClassSchedules:id=>sync('schedule',id)},
    '../services/program-next-session.service':{resolveNextProgramSessions:(rows,context)=>Object.fromEntries(rows.map(row=>[row.enrollment.id,context.timeline[0]]))},
  };
  const exports={};vm.runInNewContext(code,{exports,Promise,require:n=>{assert.ok(n in modules,n);return modules[n];}});
  function render(id,online){cursor=0;return exports.useClientClassCatalog(id,online);}
  function flushFocus(){if(focusPending){focusPending=false;cleanup?.();cleanup=focusCallback();}}
  function publish(kind,id,value){for(const l of listeners)if(l.active&&l.kind===kind&&l.id===id)l.fn(value);}
  return {render,flushFocus,publish,reads,writes,listeners,revoke(){generation++;},blur(){cleanup?.();focusDeps=null;}};
}
const h=harness();
let view=h.render('A',false);h.flushFocus();assert.equal(view.ready,false);assert.equal(h.writes.length,0);
// The original screen can hydrate without a session or network.
h.reads[0].resolve(programs('A',['old']));h.reads[1].resolve(schedule('A','Sunday'));await ticks();
view=h.render('A',false);assert.equal(view.ready,true);assert.equal(view.rows[0].enrollment.id,'old');assert.equal(view.nextSessions.old,'Sunday');assert.equal(h.writes.length,0);
await view.refresh();assert.equal(h.writes.length,0,'local-only refresh cannot call network');
// Reconnection keeps the same saved view while refreshing; a network result
// alone cannot update UI. Only committed repository notifications do.
view=h.render('A',true);assert.equal(view.rows[0].enrollment.id,'old');h.flushFocus();
h.publish('program','A',programs('A',['confirmed']));h.publish('schedule','A',schedule('A','Monday'));
h.reads[2].resolve(programs('A',['old']));h.reads[3].resolve(schedule('A','Sunday'));await ticks();
view=h.render('A',true);assert.equal(view.rows[0].enrollment.id,'confirmed');assert.equal(view.nextSessions.confirmed,'Monday');assert.equal(h.writes.length,2);
h.writes[0].resolve(programs('A',['uncommitted']));h.writes[1].reject(Error('network'));await ticks();
assert.equal(h.render('A',true).rows[0].enrollment.id,'confirmed');
h.publish('program','A',programs('A',[]));assert.equal(h.render('A',true).rows.length,0);assert.ok(h.render('A',true).programs,'committed empty is known');
h.publish('program','A',programs('A',['private']));
// Before effects run, no old account data may be rendered.
view=h.render('B',false);assert.equal(view.rows.length,0);assert.equal(view.programs,null);assert.equal(view.ready,false);h.flushFocus();
h.reads[4].resolve(null);h.reads[5].resolve(null);await ticks();view=h.render('B',false);assert.equal(view.ready,true);assert.equal(view.programs,null);
h.publish('program','B',programs('A',['foreign']));assert.equal(h.render('B',false).rows.length,0);
h.publish('program','B',programs('B',['own']));assert.equal(h.render('B',false).rows[0].enrollment.id,'own');h.revoke();assert.equal(h.render('B',false).rows.length,0);
h.blur();assert.ok(h.listeners.every(x=>!x.active));
console.log('PASS: original Classes catalog local-only startup, reconnect without clearing, publication-only UI, stale disk race, known empty, account/generation isolation, no unverified sync');
