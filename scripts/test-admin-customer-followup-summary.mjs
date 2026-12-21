import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const hook=fs.readFileSync('src/hooks/useAdminCustomerFollowups.ts','utf8');
const customer=fs.readFileSync('src/app/admin/customer.tsx','utf8');
const dir=fs.readFileSync('src/app/(tabs)/admin-clients.tsx','utf8');
const service=fs.readFileSync('src/services/admin-client-followups.service.ts','utf8');
const clientCheck=fs.readFileSync('scripts/check-client-followups.mjs','utf8');
const fullList=fs.readFileSync('src/app/admin/client-followups.tsx','utf8');

import {staffHarness,deferred,flush} from './protected-staff-screen-test-harness.mjs';
const row=(userId,dogName)=>({userId,dogName,puppyNoContinuity:false,inactive30d:true,inactivityDays:35,puppyDaysSinceCompletion:0});
function harness(file,protectedMode=true){
 const requests=[];
 const h=staffHarness(file,'admin-followups',{getAdminClientFollowupRows:(token)=>{
   assert.equal(token,'pinned-token');const d=deferred();requests.push(d);return d.promise;
 }},{protected:protectedMode,customerId:'A'});
 return {...h,requests};
}
async function check() {
  const start=customer.indexOf('function followupReasons(');
  const end=customer.indexOf('\nexport default function AdminCustomerScreen()',start);
  assert.ok(start>=0&&end>start,'Must reuse real UI reason formatter');
  const generated=ts.transpileModule(customer.slice(start,end)+
    '\nexports.reasonList=followupReasons;',{
      compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
    }).outputText;
  const exports={};
  vm.runInNewContext(generated,{exports});
  const realReasons=exports.reasonList;
  assert.deepEqual(JSON.parse(JSON.stringify(realReasons([
    {...row('A','Tuka'),puppyNoContinuity:true,puppyDaysSinceCompletion:18},
  ]))),[
    'Tuka: terminó Puppy hace 18 días y no tiene inscripción posterior.',
    'Tuka: 35 días sin asistencia registrada.',
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(realReasons([]))),[]);
  assert.deepEqual(JSON.parse(JSON.stringify(realReasons([{...row('A','Sin bandera'),
    inactive30d:false}]))),[]);

  assert.ok(hook.includes('row => row.userId === userId'),'Customer summary must filter the shared list by exact customer');
  for (const token of [
    'useAdminCustomerDetail(userId)',
    'useAdminCustomerFollowups(userId)',
    '<Metric label="Saldo" value={money(pendingBalance)} small />',
    'Seguimiento</Text>',
    'Requiere seguimiento',
    'Sin seguimiento',
    'No disponible',
    'reasons.slice(0, 4)',
    "router.push('/admin/client-followups'",
    "styles.followupMetric",
    "width: '100%'",
  ]) assert.ok(customer.includes(token),'Follow-up quick summary missing: '+token);
  assert.ok(dir.includes('getAdminClientFollowupRows()') &&
    service.includes("supabase.rpc('get_admin_client_followups')") &&
    clientCheck.includes('Seguimiento:'),
    'Directory, summary and Admin must continue using one Supabase RPC');
}

async function checkFullList() {
  for(const file of ['src/app/admin/client-followups.tsx','src/hooks/useAdminCustomerFollowups.ts']){
    const h=harness(file,false);
    const first=h.render().refresh(),second=h.render().refresh();
    h.requests[1].resolve([row('A','New')]);await second;
    h.requests[0].resolve([row('B','Stale')]);await first;
    assert.equal(h.render().data[0].dogName,'New');
    h.session.user={id:'B'};assert.equal(h.render().data,null);
    h.session.role='client';await h.render().refresh();assert.equal(h.requests.length,2);
    const protectedH=harness(file);protectedH.seed([row('A','Saved'),row('B','Other')]);
    protectedH.session.localReadOnly=true;protectedH.restart();
    await protectedH.render().refresh();assert.equal(protectedH.render().data[0].dogName,'Saved');
    assert.equal(protectedH.render().cached,true);assert.equal(protectedH.render().canWrite,false);
    assert.equal(protectedH.requests.length,0);
    protectedH.session.user={id:'B'};await protectedH.render().refresh();assert.equal(protectedH.render().data,null);
    const late=harness(file,false);late.render();const cleanup=late.focus();cleanup();
    late.requests[0].resolve([row('A','Closed')]);await flush();assert.equal(late.render().data,null);
  }
  const h=harness('src/app/admin/client-followups.tsx');
  h.seed([row('A','Saved')]);const pending=h.render().refresh();await flush();
  h.requests[0].reject(Object.assign(Error('Incomplete'),{code:'UCAPSA_INCOMPLETE_SNAPSHOT'}));await pending;
  assert.equal(h.render().data[0].dogName,'Saved');
  assert.equal(h.render().cached,true);
}
await check();
await checkFullList();
console.log('UCAPSA Admin followups: shared protected read, seven-day cache, stale callbacks, incomplete refresh, account and role isolation PASS');
await import('./test-protected-staff-complete-reads.mjs');
