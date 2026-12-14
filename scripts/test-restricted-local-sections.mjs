import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const jsx=(type,props)=>({type,props});
const load=(file,modules={})=>{
  const exports={};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,
    {exports,require:n=>{assert.ok(n in modules,n);return modules[n]},Date,Promise,Error,setTimeout:()=>0,clearTimeout:()=>{}});
  return exports;
};
const domain=load('src/services/programs.domain.ts');
const events=load('src/utils/events.utils.ts');
const occurrences=load('src/utils/calendar-occurrences.utils.ts',{'../services/programs.domain':domain,'./events.utils':events});
const freshness=load('src/utils/offline-freshness.ts');
const date='2026-12-20',saved_at='2020-01-01T00:00:00Z';
const snapshot=(data,extra={})=>({scope:'A',saved_at,data,...extra});
const program={id:'p',code:'puppy',name:'Puppy',is_active:true};
const schedule={id:'s',program_id:'p',name:'Domingo',day_of_week:0,start_time:'10:00',repeat_type:'weekly',cycle_start_date:null,sequence_order:1,is_active:true};
const row={enrollment:{id:'e',user_id:'A',dog_id:'dog',dog_name:'Bongo',status:'active',schedule_id:'s',access_mode:'membership'}};
let data={announcements:snapshot([{id:'a',title:'Aviso oficial',content:'Texto guardado',announcement_date:date}]),calendar:snapshot({events:[{id:'ev',title:'Evento cancelado',start_date:date+'T12:00:00Z',repeat_type:'none'}],cancellations:[{event_id:'ev',occurrence_start:date+'T12:00:00Z',restored_at:null}]}),
classes:snapshot({programs:[program],schedules:[schedule],cancellations:[{id:'c',schedule_id:'s',cancellation_date:date,restored_at:null,reason:'Cerrado'}]}),dogs:snapshot([{id:'dog',name:'Bongo',is_active:true}]),programs:snapshot([row]),intro:snapshot([{id:'i',user_id:'A',dog_id:'dog',schedule_id:'s',class_date:date,status:'planned'}]),rsvp:snapshot({response:'no'})};
const repo=(name,key)=>({['read'+name]:Object.assign(()=>{throw Error('unexpected direct read')},{key}),['subscribe'+name]:()=>{throw Error('unexpected direct subscribe')}});
const mockReact={useState:init=>[typeof init==='function'?(init.name==='todayKey'?date:init()):init,()=>{}],useCallback:fn=>fn,useEffect:()=>{}};
const m={
 'react':mockReact,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
 'react-native':{AppState:{},Text:'Text',View:'View',StyleSheet:{create:v=>v}},
 'react-native-calendars':{Calendar:'Calendar'},'../../constants/brand':{ucapsaBrand:{colors:{}}},
 '../../hooks/useRestrictedSnapshot':{useRestrictedSnapshot:(id,read)=>{assert.equal(id,'A');const result=data[read.key??'rsvp'];return result?.scope===id?result:null}},
 '../../services/client-announcements.repository':repo('ClientAnnouncements','announcements'),
 '../../services/client-calendar.repository':repo('ClientCalendar','calendar'),
 '../../services/client-class-schedules.repository':repo('ClientClassSchedules','classes'),
 '../../services/client-dogs.repository':repo('ClientDogs','dogs'),
 '../../services/client-programs.repository':repo('ClientPrograms','programs'),
 '../../services/client-intro-agenda.repository':repo('ClientIntroAgenda','intro'),
 '../../services/client-class-rsvp.repository':repo('ClientClassRsvp','rsvp'),
 '../../services/programs.domain':domain,'../../utils/calendar-occurrences.utils':occurrences,
 '../../utils/events.utils':{...events,todayKey:()=>date},'../../utils/offline-freshness':freshness,
};
const component=load('src/components/layout/LocalCustomerReadSections.tsx',m).LocalCustomerReadSections;
const text=node=>typeof node==='string'||typeof node==='number'?String(node):Array.isArray(node)?node.map(text).join(' '):typeof node?.type==='function'?text(node.type(node.props)):node?.props?text(node.props.children):'';
const render=section=>text(component({userId:'A',section}));
let calendar=render('calendar');
assert.ok(calendar.includes('Puppy')&&calendar.includes('Cancelada')&&calendar.includes('Cerrado')&&calendar.includes('Bongo')&&calendar.includes('No asistiré')&&calendar.includes('Agendada')&&calendar.includes('Aviso oficial'));
assert.ok(calendar.includes('72 horas'));assert.ok(!calendar.includes('Evento cancelado'));assert.ok(render('announcements').includes('Texto guardado'));assert.ok(render('dogs').includes('Bongo'));
data.classes={...data.classes,legacy:true};assert.ok(render('calendar').includes('Disponibilidad sin verificar'));
data.classes=null;data.calendar=null;data.announcements=null;calendar=render('calendar');assert.ok(calendar.includes('Disponibilidad sin verificar')&&!calendar.includes('Sin actividades en la última'));
data.dogs=snapshot([{id:'foreign',name:'Perro ajeno',is_active:true}],{scope:'B'});assert.ok(!render('dogs').includes('Perro ajeno'));
data={...data,classes:snapshot({programs:[],schedules:[],cancellations:[]}),calendar:snapshot({events:[],cancellations:[]}),announcements:snapshot([])};
assert.ok(render('calendar').includes('Sin actividades en la última copia'));
const src=fs.readFileSync('src/components/layout/LocalCustomerReadSections.tsx','utf8');
assert.ok(!/syncClient|refreshClient|saveClient|useClientClassRsvp|from ['"]expo-router/.test(src),'restricted views cannot synchronize, write or navigate into private router');
console.log('PASS: real offline section projections, class cancellation, RSVP+intro, notices, dogs, stale advisory, missing/legacy/empty distinction and no network or write path');
// Test the actual local observer, rather than the mocked view hook above.
const slots=[],queued=[];let at=0,generation=0,subscribers=[],reads=[];
const same=(a,b)=>a?.length===b?.length&&a.every((v,i)=>Object.is(v,b[i]));
const react={
 useState(initial){const i=at++;if(!slots[i])slots[i]={value:initial};return[slots[i].value,v=>{slots[i].value=v}]},
 useEffect(fn,deps){const i=at++;if(!slots[i]||!same(slots[i].deps,deps)){const before=slots[i];slots[i]={deps};queued.push(()=>{before?.cleanup?.();slots[i].cleanup=fn()})}},
};
const hook=load('src/hooks/useRestrictedSnapshot.ts',{'react':react,'../services/client-read-cache.service':{getClientCacheGeneration:()=>generation},'../lib/client-diagnostics':{devWarn(){}}}).useRestrictedSnapshot;
const read=id=>new Promise(resolve=>reads.push({id,resolve}));
const subscribe=(id,listener)=>{const entry={id,listener,active:true};subscribers.push(entry);return()=>entry.active=false;};
const observe=(id,resource='')=>{at=0;const v=hook(id,read,subscribe,resource);queued.splice(0).forEach(fn=>fn());return v;};
const tick=async()=>{for(let i=0;i<10;i++)await Promise.resolve()};
assert.equal(observe('A'),null);
subscribers[0].listener(snapshot(['fresh']));
reads[0].resolve(snapshot(['old']));await tick();assert.equal(observe('A').data[0],'fresh','late disk read cannot overwrite persisted notification');
assert.equal(observe('B'),null,'scope is checked before effects');
subscribers[0].listener(snapshot(['late A']));reads[1].resolve(snapshot(['foreign']));await tick();assert.equal(observe('B'),null);
subscribers[1].listener(snapshot(['B'],{scope:'B'}));assert.equal(observe('B').data[0],'B');
generation++;assert.equal(observe('B'),null,'invalidation immediately hides old generation');
subscribers[1].listener(snapshot(['late B'],{scope:'B'}));reads[2].resolve(snapshot(['new B'],{scope:'B'}));await tick();assert.equal(observe('B').data[0],'new B');
assert.equal(observe('B','next-date'),null,'different occurrence cannot reuse previous response');
console.log('PASS: real local observer publication ordering, account, resource and generation isolation');
