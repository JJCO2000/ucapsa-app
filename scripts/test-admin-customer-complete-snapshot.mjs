import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
function load(path,modules={}){
 const exports={};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
  {exports,Error,require:id=>{assert.ok(id in modules,'Missing module: '+id);return modules[id];}});
 return exports;
}
const complete=load('src/utils/complete-snapshot.utils.ts');
const customer='customer',actor='admin';
let session=actor,role='admin',drift=false,denied=false,foreign=false,omitSchedule=false;
const rows=Array.from({length:1005},(_,i)=>({id:'payment-'+String(i).padStart(4,'0'),user_id:customer,amount:1,obligation_id:'obligation',status:'paid',voided_at:null}));
const data={
 profiles:[{id:'admin-profile',user_id:actor,role:'admin'},{id:'customer-profile',user_id:customer,role:'client'}],
 memberships:[{id:'member',user_id:customer,qr_token:'member-secret'}],
 payments:rows, payment_obligations:[{id:'obligation',user_id:customer,amount:2000}],
 program_enrollments:[{id:'enrollment',user_id:customer,program_id:'program',schedule_id:'schedule',qr_token:'class-secret',dog_id:'dog'}],
 programs:[{id:'program',code:'puppy'}], program_schedules:[{id:'schedule',program_id:'program'}], program_schedule_versions:[],
 program_attendances:Array.from({length:1005},(_,i)=>({id:'attendance-'+String(i).padStart(4,'0'),enrollment_id:'enrollment',attendance_date:'2026-12-01'})),
 dogs:[{id:'dog',user_id:customer,name:'Buddy',is_active:true}],member_visits:[{id:'visit',user_id:customer}],
};
let queries=[];
function from(table){
 let filters=[],range,header,exact=false,single=false;
 const q={
  select:(_fields,opts)=>{exact=opts?.count==='exact';return q;},
  eq:(k,v)=>{filters.push(x=>x[k]===v);return q;},
  in:(k,v)=>{filters.push(x=>v.includes(x[k]));return q;},
  is:(k,v)=>{filters.push(x=>x[k]===v);return q;},
  order:()=>q,range:(a,b)=>{range=[a,b];return q;},setHeader:(k,v)=>{assert.equal(k,'Authorization');header=v;return q;},
  maybeSingle:()=>{single=true;return q;},
  then:(yes,no)=>Promise.resolve().then(()=>{
   assert.equal(header,'Bearer token-admin','Every query must use the same pinned credential');
   queries.push({table,range,exact});
   if(denied&&table==='payments')return{data:null,error:{status:403},count:null};
   let filtered=data[table].filter(x=>filters.every(f=>f(x)));
   if(table==='profiles')filtered=filtered.map(x=>x.user_id===actor?{...x,role}:x);
   if(table==='program_schedules'&&omitSchedule)filtered=[];
   if(single)return{data:filtered[0]??null,error:null};
   assert.ok(range&&exact,'All list reads must be complete and paginated: '+table);
   const count=filtered.length+(drift&&table==='payments'&&range[0]>0?1:0);
   let page=filtered.slice(range[0],Math.min(range[1]+1,range[0]+73));
   if(foreign&&table==='payments'&&page.length)page=[{...page[0],user_id:'foreign'},...page.slice(1)];
   return{data:page,count,error:null};
  }).then(yes,no)
 };return q;
}
const lib={'../lib/supabase':{supabase:{from}},'../utils/complete-snapshot.utils':complete};
const schedules=load('src/services/program-schedules.service.ts',{...lib,'./programs.domain':{
 normalizeSchedule:x=>x,normalizeScheduleVersion:x=>x,sortProgramSchedules:x=>x,
 overlayScheduleVersion:x=>x,effectiveVersionForDate:()=>null,localTodayKey:()=>'2026-12-20',
}});
const dogs=load('src/services/dogs.service.ts',{...lib,'../constants/dogAvatar':{
 DEFAULT_DOG_AVATAR_COLOR:'neutral',DEFAULT_DOG_AVATAR_KEY:'dog',normalizeDogAvatarColor:x=>x,normalizeDogAvatarKey:x=>x,
},'./dog-photos.service':{}});
const visits=load('src/services/member-visits.service.ts',lib);
const service=load('src/services/admin-customer.service.ts',{...lib,'./program-schedules.service':schedules,'./dogs.service':dogs,'./member-visits.service':visits,
 './auth.service':{getCurrentSession:async()=>({data:{session:{user:{id:session},access_token:'token-admin'}},error:null})}});
const record=await service.getAdminCustomerRecord(customer,actor);
assert.equal(record.payments.length,1005);
assert.equal(record.enrollments[0].attendances.length,1005);
assert.equal(record.memberVisits.length,1);
assert.equal(record.obligations[0].amount-record.payments.reduce((sum,p)=>sum+p.amount,0),995);
assert.ok(queries.filter(q=>q.table==='payments').length>10);
const projected=service.projectAdminCustomerRead(record);
assert.ok(!JSON.stringify(projected).includes('member-secret'));
assert.ok(!JSON.stringify(projected).includes('class-secret'));
drift=true;await assert.rejects(service.getAdminCustomerRecord(customer,actor),e=>e.code==='UCAPSA_INCOMPLETE_SNAPSHOT');drift=false;
denied=true;await assert.rejects(service.getAdminCustomerRecord(customer,actor),e=>e.status===403);denied=false;
foreign=true;await assert.rejects(service.getAdminCustomerRecord(customer,actor),/foreign account/);foreign=false;
omitSchedule=true;await assert.rejects(service.getAdminCustomerRecord(customer,actor),e=>e.code==='UCAPSA_INCOMPLETE_SNAPSHOT');omitSchedule=false;
role='trainer';await assert.rejects(service.getAdminCustomerRecord(customer,actor),e=>e.status===403);role='admin';
session='other';await assert.rejects(service.getAdminCustomerRecord(customer,actor),e=>e.status===403);
console.log('Administrative dossier: real transports, pinned actor, complete payments/attendance (>1000), capped pages, foreign rows, missing relations, QR minimization and role denial PASS');
