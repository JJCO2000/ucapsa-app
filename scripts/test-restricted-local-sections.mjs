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
 'react-native':{AppState:{},Image:'Image',Text:'Text',View:'View',StyleSheet:{create:v=>v}},
 'react-native-calendars':{Calendar:'Calendar'},'../../../src/constants/brand':{ucapsaBrand:{colors:{}}},
 './useRestrictedSnapshot':{useRestrictedSnapshot:(id,read,subscribe,resourceKey)=>{assert.equal(id,'A');const result=data[read.key??(resourceKey==='dog'?'dogDetails':'rsvp')];return result?.scope===id?result:null}},
 '../../../src/services/client-announcements.repository':repo('ClientAnnouncements','announcements'),
 '../../../src/services/client-calendar.repository':repo('ClientCalendar','calendar'),
 '../../../src/services/client-class-schedules.repository':repo('ClientClassSchedules','classes'),
 '../../../src/services/client-achievements-local':{...repo('ClientAchievementCatalog','achievements'),projectClientAchievements:(catalog,dogId)=>catalog.awards.filter(a=>a.dogId===dogId)},
 '../../../src/services/client-dog-details.repository':{readClientDogDetails:()=>{},subscribeClientDogDetails:()=>{}},
 '../../../src/services/local-dog-photos.service':{readLocalDogPhoto:()=>null},
 '../../../src/services/client-dogs.repository':repo('ClientDogs','dogs'),
 '../../../src/services/client-programs.repository':repo('ClientPrograms','programs'),
 '../../../src/services/client-intro-agenda.repository':repo('ClientIntroAgenda','intro'),
 '../../../src/services/client-class-rsvp.repository':repo('ClientClassRsvp','rsvp'),
 '../../../src/services/programs.domain':domain,'../../../src/utils/calendar-occurrences.utils':occurrences,
 '../../../src/utils/events.utils':{...events,todayKey:()=>date},'../../../src/utils/offline-freshness':freshness,
};
m['../../../src/services/client-account-summary.repository']={...repo('ClientMembershipSummary','membership'),...repo('ClientPaymentSummary','payments')};
m['../../../src/services/memberships.domain']=load('src/services/memberships.domain.ts');
m['../../../src/utils/paymentPresentation']=load('src/utils/paymentPresentation.ts');
m['../../../src/services/practice-activity.service']=repo('ClientPractice','practice');
m['./LocalPracticeCapture']={LocalPracticeCapture:'LocalPracticeCapture'};
const component=load('experiments/offline-powersync/legacy-ui/LocalCustomerReadSections.tsx',m).LocalCustomerReadSections;
const text=node=>typeof node==='string'||typeof node==='number'?String(node):Array.isArray(node)?node.map(text).join(' '):typeof node?.type==='function'?text(node.type(node.props)):node?.props?text(node.props.children):'';
const render=section=>text(component({userId:'A',section}));
let calendar=render('calendar');
assert.ok(calendar.includes('Puppy')&&calendar.includes('Cancelada')&&calendar.includes('Cerrado')&&calendar.includes('Bongo')&&calendar.includes('No asistiré')&&calendar.includes('Agendada')&&calendar.includes('Aviso oficial'));
assert.ok(calendar.includes('72 horas'));assert.ok(!calendar.includes('Evento cancelado'));assert.ok(render('announcements').includes('Texto guardado'));assert.ok(render('dogs').includes('Bongo'));
data.dogDetails=snapshot({id:'dog',breed:'Pastor alemán',birth_date:null,sex:'male',weight_kg:0});assert.ok(render('dogs').includes('Pastor alemán')&&render('dogs').includes('0 kg'));
data.dogDetails={...data.dogDetails,scope:'B'};assert.ok(!render('dogs').includes('Pastor alemán'));
data.achievements=snapshot({awards:[{dogId:'dog',definition:{code:'a',title:'Logro de Bongo'},unlocked:true},{dogId:'foreign',definition:{code:'b',title:'Logro ajeno'},unlocked:true}]});
assert.ok(render('dogs').includes('Logro de Bongo')&&!render('dogs').includes('Logro ajeno'));
data.achievements={...data.achievements,scope:'B'};
assert.ok(!render('dogs').includes('Logro de Bongo'));
data.classes={...data.classes,legacy:true};assert.ok(render('calendar').includes('Disponibilidad sin verificar'));
data.classes=null;data.calendar=null;data.announcements=null;calendar=render('calendar');assert.ok(calendar.includes('Disponibilidad sin verificar')&&!calendar.includes('Sin actividades en la última'));
data.dogs=snapshot([{id:'foreign',name:'Perro ajeno',is_active:true}],{scope:'B'});assert.ok(!render('dogs').includes('Perro ajeno'));
data={...data,classes:snapshot({programs:[],schedules:[],cancellations:[]}),calendar:snapshot({events:[],cancellations:[]}),announcements:snapshot([])};
assert.ok(render('calendar').includes('Sin actividades en la última copia'));
data.membership=snapshot({status:'active',member_number:'UC-123',start_date:'2025-01-01'});
data.payments=snapshot({outstanding_total:0,attention_total:0,future_total:0,overdue_count:0,legacy_membership_pending:true});
assert.ok(render('membership').includes('UC-123')&&render('membership').includes('72 horas'));
assert.ok(render('payments').includes('$0.00')&&render('payments').includes('en revisión'));
assert.ok(!render('payments').includes('CLABE'));
data.payments=null;
assert.ok(render('payments').includes('información sin descargar')&&!render('payments').includes('$0.00'));
data.membership=snapshot({status:'active',member_number:'FOREIGN'},{scope:'B'});
assert.ok(!render('membership').includes('FOREIGN'));
data.practice=snapshot({savedAt:saved_at,complete:true,entries:[{id:'p',dogName:'Bongo',difficulty:'good',completedAt:date,syncStatus:'pending',note:'Local'},{id:'r',dogName:'Bongo',difficulty:'hard',completedAt:date,syncStatus:'rejected'}]});
assert.ok(render('practice').includes('por sincronizar')&&render('practice').includes('Requiere revisión')&&render('practice').includes('72 horas'));
data.practice=snapshot({savedAt:null,complete:false,entries:[],queueUnavailable:true});
assert.ok(render('practice').includes('no se borraron')&&!render('practice').includes('Sin prácticas'));
const src=fs.readFileSync('experiments/offline-powersync/legacy-ui/LocalCustomerReadSections.tsx','utf8');
assert.ok(!/syncClient|refreshClient|saveClient|useClientClassRsvp|from ['"]expo-router/.test(src),'restricted views cannot synchronize, write or navigate into private router');
console.log('PASS (reference retired UI): offline section projections, class cancellation, RSVP+intro, notices, dogs, stale advisory, missing/legacy/empty distinction and no network or write path');
// Test the actual local observer, rather than the mocked view hook above.
const slots=[],queued=[];let at=0,generation=0,subscribers=[],reads=[];
const same=(a,b)=>a?.length===b?.length&&a.every((v,i)=>Object.is(v,b[i]));
const react={
 useState(initial){const i=at++;if(!slots[i])slots[i]={value:initial};return[slots[i].value,v=>{slots[i].value=v}]},
 useEffect(fn,deps){const i=at++;if(!slots[i]||!same(slots[i].deps,deps)){const before=slots[i];slots[i]={deps};queued.push(()=>{before?.cleanup?.();slots[i].cleanup=fn()})}},
};
const hook=load('experiments/offline-powersync/legacy-ui/useRestrictedSnapshot.ts',{'react':react,'../../../src/services/client-read-cache.service':{getClientCacheGeneration:()=>generation},'../../../src/lib/client-diagnostics':{devWarn(){}}}).useRestrictedSnapshot;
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

// Actual domain readers use the existing on-disk keys, validate completeness,
// and keep generation/account checks separate from data age.
let records={},listeners={};
const summaries=load('src/services/client-account-summary.repository.ts',{
 './client-read-cache.service':{
  clientReadKeys:{membership:'membership',paymentSummary:'payment-summary'},
  getClientCacheGeneration:()=>generation,
  readClientResource:async(id,key)=>records[id+':'+key]??null,
  subscribeClientResourceSnapshot:(id,key,listener)=>{listeners[id+':'+key]=listener;return()=>delete listeners[id+':'+key]},
 },
});
const payment={outstanding_total:0,attention_total:0,future_total:0,overdue_count:0,legacy_membership_pending:false};
const member={status:null,member_number:null,start_date:null,end_date:null,current_payment_status:null,last_payment_at:null,updated_at:null};
records['A:payment-summary']=snapshot(payment,{resource:'payment-summary'});
records['A:membership']=snapshot(member,{resource:'membership'});
assert.equal((await summaries.readClientPaymentSummary('A')).data.outstanding_total,0);
assert.equal((await summaries.readClientMembershipSummary('A')).data.status,null);
assert.equal(await summaries.readClientPaymentSummary('B'),null);
records['A:payment-summary']=snapshot({...payment,outstanding_total:null},{resource:'payment-summary'});
assert.equal(await summaries.readClientPaymentSummary('A'),null,'corrupt amount must not become zero');
records['A:payment-summary']=snapshot(payment,{resource:'payment-summary',scope:'B'});
assert.equal(await summaries.readClientPaymentSummary('A'),null);
let published=[];
const unsubscribe=summaries.subscribeClientPaymentSummary('A',x=>published.push(x));
listeners['A:payment-summary'](snapshot(payment,{resource:'payment-summary'}));
listeners['A:payment-summary'](snapshot({...payment,future_total:-5},{resource:'payment-summary'}));
assert.equal(published.length,1);
generation++;
listeners['A:payment-summary'](snapshot(payment,{resource:'payment-summary'}));
assert.equal(published.length,1);
unsubscribe();
console.log('PASS: actual membership and payment local summaries, known zero vs absent/corrupt, age, account and generation');

// Test the actual cache-producing transport with a session switch before
// queries execute. Authorization must stay pinned; no anonymous zero result.
let authAccount='A', verifiedAccount='A', requests=[], tokens=[];
const backend={
 auth:{
  getSession:async()=>({data:{session:authAccount?{user:{id:authAccount},access_token:'token-'+authAccount}:null},error:null}),
  getUser:async token=>{tokens.push(token);authAccount='B';return {data:{user:verifiedAccount?{id:verifiedAccount}:null},error:null}},
 },
 from(table){
  const r={table,owner:null,header:null};
  const builder={
   select:()=>builder,eq:(key,value)=>{if(key==='user_id')r.owner=value;return builder;},is:()=>builder,order:()=>builder,range:()=>builder,limit:()=>builder,maybeSingle:()=>builder,
   setHeader:(name,value)=>{assert.equal(name,'Authorization');r.header=value;return builder;},
   then:(resolve)=>{requests.push(r);return Promise.resolve({error:null,data:table==='memberships'?null:[],count:table==='memberships'?null:0}).then(resolve)},
  };
  return builder;
 },
};
const memberships=load('src/services/memberships-client.service.ts',{'../lib/supabase':{supabase:backend},'./memberships-eligibility.service':{},'./memberships.domain':{}});
const payments=load('src/services/payments-read.service.ts',{'../lib/supabase':{supabase:backend},'../utils/complete-snapshot.utils':load('src/utils/complete-snapshot.utils.ts')});
assert.equal(await memberships.getMyMembership('A'),null);
assert.equal(requests[0].header,'Bearer token-A');assert.equal(requests[0].owner,'A');
authAccount='A';assert.equal((await payments.getMyPaymentOverview('A')).outstanding_total,0);
assert.equal(requests.length,4);assert.ok(requests.every(r=>r.header==='Bearer token-A'&&r.owner==='A'));
assert.ok(tokens.every(t=>t==='token-A'));
await assert.rejects(payments.getMyPaymentOverview('A'),/Account changed/);
authAccount='A';verifiedAccount=null;await assert.rejects(memberships.getMyMembership('A'),/Account changed/);
assert.equal(requests.length,4,'wrong or missing account cannot generate an empty saved snapshot');
console.log('PASS: cache-producing account transport pinned across auth changes; missing identity fails closed');

