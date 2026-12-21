import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {staffHarness,deferred,flush} from './protected-staff-screen-test-harness.mjs';

const hook = fs.readFileSync('src/hooks/useAdminCustomerDetail.ts','utf8');
const section = fs.readFileSync('src/app/admin/customer-section.tsx','utf8');
const customer = fs.readFileSync('src/app/admin/customer.tsx','utf8');

function findCallback(source, name, path) {
  const parsed = ts.createSourceFile(path,source,ts.ScriptTarget.ES2022,true,ts.ScriptKind.TSX);
  assert.equal(parsed.parseDiagnostics.length,0,path+' has TS parse errors');
  let fn;
  function walk(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed)===name) {
      assert.ok(ts.isCallExpression(node.initializer),name+' is not a hook call');
      fn = node.initializer.arguments[0];
    }
    ts.forEachChild(node,walk);
  }
  walk(parsed);
  assert.ok(fn && ts.isArrowFunction(fn),'Cannot find real callback: '+name);
  return fn.getText(parsed);
}
function compileArrow(source,name,path) {
  const arrow=findCallback(source,name,path);
  return ts.transpileModule('exports.fn = ('+arrow+');',{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText;
}
const summary=compileArrow(section,'paymentSummary','src/app/admin/customer-section.tsx');
const record=userId=>({profile:{user_id:userId,full_name:userId},enrollments:[],payments:[],obligations:[],dogs:[],memberVisits:[],membership:null});
function harness(protectedMode=false){
 const requests=[];
 const h=staffHarness('src/hooks/useAdminCustomerDetail.ts','admin-customer-record',{
  getAdminCustomerRecord:(id,actor)=>{const d=deferred();requests.push({...d,id,actor});return d.promise;},
  projectAdminCustomerRead:r=>r,
 },{protected:protectedMode,customerId:'customer-A',variant:'customer-A'});
 return {...h,requests};
}
async function tests(){
 {
  const h=harness();const old=h.render().refresh();
  h.target.userId='customer-B';assert.equal(h.render().data,null);
  const current=h.render().refresh();
  h.requests[1].resolve(record('customer-B'));await current;
  h.requests[0].resolve(record('customer-A'));await old;
  assert.equal(h.render().data.profile.user_id,'customer-B');
  assert.equal(h.requests[1].actor,'A');
  h.session.user={id:'B'};assert.equal(h.render().data,null);
 }
 {
  const h=harness();const old=h.render().refresh(),fresh=h.render().refresh();
  h.requests[1].resolve(record('customer-A'));await fresh;
  h.requests[0].resolve({...record('customer-A'),profile:{user_id:'customer-A',full_name:'stale'}});await old;
  assert.equal(h.render().data.profile.full_name,'customer-A');
  const wrong=h.render().refresh();h.requests[2].resolve(record('customer-B'));await wrong;
  assert.equal(h.render().data,null);assert.equal(h.render().error,true);
 }
 {
  const h=harness(true);h.seed(record('customer-A'));h.session.localReadOnly=true;h.restart();
  await h.render().refresh();assert.equal(h.render().data.profile.user_id,'customer-A');assert.equal(h.render().cached,true);
  assert.equal(h.requests.length,0);h.target.userId='customer-B';await h.render().refresh();assert.equal(h.render().data,null);
  h.session.role='trainer';assert.equal(h.render().data,null);
 }
 {
  const h=harness();h.render();const cleanup=h.focus();cleanup();h.requests[0].reject(Error('obsolete'));await flush();
  assert.equal(h.render().data,null);assert.equal(h.render().error,false);
 }
  // Real payment-balance expression from the Administration payments subsection.
  const exports={};
  const scope={
    exports,Map,Math,Number,
    record:{
      payments:[
        {obligation_id:'o1',status:'paid',amount:400,voided_at:null},
        {obligation_id:'o1',status:'paid',amount:150,voided_at:'2026-10-01'},
        {obligation_id:'o2',status:'paid',amount:80,voided_at:null},
        {obligation_id:'o2',status:'pending',amount:20,voided_at:null},
      ],
      obligations:[
        {id:'o1',amount:1000,cancelled_at:null,concept:'Clase',due_date:'2026-11-01'},
        {id:'o2',amount:100,cancelled_at:null,concept:'Cuota',due_date:'2026-11-02'},
        {id:'o3',amount:300,cancelled_at:'2026-10-02',concept:'Anulado',due_date:'2026-11-03'},
      ],
    },
  };
  // The actual source uses useMemo(() => ...), so extract/evaluate its callback.
  vm.runInNewContext(summary,scope);
  const payment=scope.exports.fn();
  assert.equal(payment.balance,620,'Only nonvoided paid amounts reduce active obligations');
  assert.equal(payment.open.length,2);
  assert.equal(payment.open[0].balance,600);
  assert.equal(payment.open[1].balance,20);

  assert.ok(section.includes("payment.voided_at ? ' · Anulado' : ''") && section.includes('payment.voided_at && styles.voidedAmount'), 'Voided payment history must be visibly labeled and struck through');

  for(const [name,text] of [['customer',customer],['customer-section',section]]) {
    assert.ok(text.includes("useAdminCustomerDetail(userId)"),
      name+': must reuse common customer loader');
    assert.ok(text.includes('!loading && !error'),
      name+': do not render interactive private details in pending/error state');
    assert.ok(!text.includes('getAdminCustomerRecord(userId)'),
      name+': legacy duplicate unguarded request found');
  }
  for(const token of ["useProtectedStaffResource('admin-customer-record', userId", "result.profile.user_id !== userId", "getAdminCustomerRecord(userId, actorId)", "projectAdminCustomerRead(result)"])
    assert.ok(hook.includes(token),'Missing customer detail isolation: '+token);
  const full=fs.readFileSync('src/app/admin/customer-payments.tsx','utf8');
  for(const token of ['useAdminCustomerDetail(userId)','verifyWrite()','data.session?.user.id === actorId','visible={modalOpen && canWrite}','disabled={!canWrite || saving}'])
    assert.ok(full.includes(token),'Payment read/write boundary missing: '+token);
  for(const key of ['profile','membership','classes','attendance','payments']){
    assert.ok(section.includes("section === '"+key+"'"),'Missing Administration subsection: '+key);
  }
}
await tests();
console.log('UCAPSA admin customer sections PASS: real async loading isolation, stale/error guards, five subsections, and nonvoided financial balances.');

await import('./test-admin-customer-complete-snapshot.mjs');
