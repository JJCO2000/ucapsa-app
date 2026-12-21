import assert from 'node:assert/strict';
import {staffHarness,deferred,flush} from './protected-staff-screen-test-harness.mjs';
function harness(protectedMode=false){
 const calls=[];
 const make=name=>date=>{const d=deferred();calls.push({name,date,...d});return d.promise;};
 const h=staffHarness('src/app/(tabs)/trainer-home.tsx','trainer-home',{
  today:'2026-12-20',tomorrow:'2026-12-21',
  getStaffClassSummary:make('summary'),getProgramSchedules:make('schedule'),
  getPrograms:make('programs'),getProgramClassCancellations:make('cancellations'),
  mergeOfficialSchedules:(rows,schedules)=>rows.map(r=>({scheduleId:r.id,official:schedules.length})),
 },{role:'trainer',protected:protectedMode,variant:'2026-12-20/2026-12-21'});
 return {...h,calls,settle:(i,mark)=>{for(const c of calls.slice(i,i+6))c.resolve(['summary','schedule'].includes(c.name)?[{id:mark}]:[]);}};
}
{
 const h=harness();const first=h.render().refresh(),second=h.render().refresh();
 assert.equal(h.calls.length,12);h.settle(6,'new');await second;h.settle(0,'old');await first;
 assert.equal(h.render().data[0].groups[0].scheduleId,'new');
 assert.equal(h.render().data[1].groups[0].scheduleId,'new');
 assert.equal(h.render().error,false);
 const cleanup=h.focus();h.render();cleanup();h.settle(12,'late');await flush();assert.equal(h.render().data[0].groups[0].scheduleId,'new');
}
{
 const h=harness();const p=h.render().refresh();h.calls[0].reject(Error('network error'));h.settle(0,'private');await p;
 assert.equal(h.render().data,null);assert.equal(h.render().error,true);assert.equal(h.render().loading,false);
}
{
 const h=harness(true);h.seed([{label:'HOY',groups:[{scheduleId:'saved'}]}]);
 h.session.localReadOnly=true;h.restart();await h.render().refresh();
 assert.equal(h.calls.length,0);assert.equal(h.render().data[0].groups[0].scheduleId,'saved');
 h.session.role='client';assert.equal(h.render().data,null);await h.render().refresh();assert.equal(h.calls.length,0);
}
console.log('Trainer Home: real shared hook, canonical grouping, out-of-order/blur/role, failure and cold local PASS');
