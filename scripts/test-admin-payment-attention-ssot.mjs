import assert from 'node:assert/strict';
import fs from 'node:fs';
import {staffHarness} from './protected-staff-screen-test-harness.mjs';
const file='src/app/(tabs)/admin-payments.tsx';
const source=fs.readFileSync(file,'utf8');
function harness(attention=[],profiles=[],protectedMode=false){
 const calls={attention:0,profiles:0};
 const h=staffHarness(file,'admin-payments',{
 getAdminPaymentAttentionRows:async()=>{calls.attention++;return attention;},
 getAdminClientProfiles:async()=>{calls.profiles++;return profiles;},
 },{protected:protectedMode,variant:'attention'});return {...h,calls};
}
{
 const h=harness([],[{user_id:'member1',role:'member'}]);await h.render().refresh();
 assert.equal(h.render().data.length,0);assert.equal(h.render().error,false);assert.deepEqual(h.calls,{attention:1,profiles:1});
}
{
 const h=harness([{userId:'A',balance:30,overdue:false,partial:false,obligations:1},{userId:'B',balance:70,overdue:true,partial:true,obligations:2}],
 [{user_id:'A',full_name:'Ana'},{user_id:'B',full_name:'Beto'}]);
 await h.render().refresh();const rows=h.render().data;assert.equal(rows.length,2);assert.equal(rows[0].userId,'B');
 assert.equal(rows[0].balance,70);assert.equal(rows[0].obligations,2);assert.equal(rows[0].profile.full_name,'Beto');assert.equal(rows[1].userId,'A');
 h.session.role='client';await h.render().refresh();assert.equal(h.render().data,null);assert.equal(h.calls.attention,1);
}
{
 const h=harness([],[],true);h.seed([]);h.session.localReadOnly=true;h.restart();await h.render().refresh();assert.equal(h.render().data.length,0);
 assert.equal(h.render().cached,true);assert.equal(h.calls.attention,0);
}
for(const token of ['getAdminPaymentAttentionRows()','getAdminClientProfiles()','balance: row.balance','obligations: row.obligations','obligación','{hasData && !loading && !error','!loading && !error && filtered.map'])assert.ok(source.includes(token),token);
for(const token of ['getAdminMembershipRows','current_payment_status','legacyPending','Pago pendiente por revisar','balance: null'])assert.ok(!source.includes(token),token);
assert.ok(fs.readFileSync('src/app/(tabs)/admin-home.tsx','utf8').includes('paymentAttention: paymentAttentionRows.length'));
console.log('Admin payments: no fabricated debts, real balances, actual role guard, cold empty and shared Home SSOT PASS');
