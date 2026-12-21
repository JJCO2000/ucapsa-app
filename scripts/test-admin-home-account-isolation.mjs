import assert from 'node:assert/strict';
import {staffHarness,deferred,flush} from './protected-staff-screen-test-harness.mjs';
const path='src/app/(tabs)/admin-home.tsx';
function fixture(resource='admin-home',options={}){
  const requests={};
  const make=name=>()=>{const d=deferred();(requests[name]??=[]).push(d);return d.promise;};
  const h=staffHarness(path,resource,{
    getAdminMembershipRows:make('memberships'),getAdminPaymentAttentionRows:make('payments'),
    getAdminTrainingDecisionRows:make('decisions'),getAdminClientFollowupRows:make('followups'),
    getAdminProgramInterestRequests:make('interests'),getAdminClassRsvpSummary:make('rsvp'),
    getProgramSchedules:make('schedules'),getPrograms:make('programs'),getProgramClassCancellations:make('cancellations'),
    tomorrow:'2026-12-21',
  },options);
  h.requests=requests;
  return h;
}
function complete(h,i=0,n=1,interestError=null){
  h.requests.memberships[i].resolve(Array.from({length:n},()=>({membership:{status:'pending'}})));
  h.requests.payments[i].resolve([{}]);h.requests.decisions[i].resolve([]);
  h.requests.followups[i].resolve([{userId:'a'},{userId:'a'},{userId:'b'}]);
  if(interestError)h.requests.interests[i].reject(interestError);else h.requests.interests[i].resolve([]);
}
{
 const h=fixture('admin-home',{protected:false});
 const old=h.render().refresh(),fresh=h.render().refresh();
 complete(h,1,2);await fresh;complete(h,0,10);await old;
 assert.equal(h.render().data.stats.pendingRequests,2);
 assert.equal(h.render().data.stats.clientFollowups,2);
 assert.equal(h.render().loading,false);
 const oldRefresh=h.render().refresh;const pending=oldRefresh();
 h.session.user={id:'B'};assert.equal(h.render().data,null);
 const newJob=h.render().refresh();await oldRefresh();complete(h,3,3);await newJob;
 complete(h,2,7);await pending;assert.equal(h.render().data.stats.pendingRequests,3);
 h.session.user={id:'A'};assert.equal(h.render().data,null,'A-B-A must rehydrate, not resurrect old state');
}
{
 const h=fixture('admin-home',{protected:false});
 const p=h.render().refresh();complete(h,0,1,Object.assign(Error('missing RPC'),{code:'PGRST202'}));await p;
 assert.equal(h.render().data.interestRequestsUnavailable,true);
 const bad=h.render().refresh();complete(h,1,1,Error('network error'));await bad;
 assert.equal(h.render().data,null);assert.equal(h.render().error,true);
 h.session.role='client';await h.render().refresh();assert.equal(h.requests.memberships.length,2);
}
{
 const h=fixture();h.seed({stats:{pendingRequests:4},interestRequestsUnavailable:false});
 h.session.localReadOnly=true;h.restart();await h.render().refresh();
 assert.equal(h.render().data.stats.pendingRequests,4);assert.equal(h.render().savedAt,'2026-12-13T00:00:00Z');
 assert.equal(h.render().cached,true);assert.equal(h.requests.memberships,undefined);
 h.session.localReadOnly=false;const p=h.render().refresh();await flush();assert.equal(h.render().data.stats.pendingRequests,4);
 h.requests.payments[0].reject(Error('network error'));complete(h);await p;assert.equal(h.render().data.stats.pendingRequests,4);
 h.session.user={id:'B'};assert.equal(h.render().data,null);
}
{
 const h=fixture('admin-tomorrow',{protected:false});const p=h.render().refresh();
 h.requests.schedules[0].reject(Error('network error'));
 for(const n of ['rsvp','programs','cancellations'])h.requests[n][0].resolve([]);
 await p;assert.equal(h.render().error,true);assert.equal(h.render().data,null);
 const q=h.render().refresh();h.session.user={id:'B'};h.render();
 for(const n of ['rsvp','programs','cancellations','schedules'])h.requests[n][1].resolve([]);
 await q;assert.equal(h.render().data,null);
}
console.log('Admin Home: actual shared hook and loaders, latest/account/role, unique clients, missing RPC vs transport, 7-day cold local and independent tomorrow failure PASS');
