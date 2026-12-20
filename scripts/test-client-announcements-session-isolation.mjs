import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source=fs.readFileSync('src/app/(tabs)/announcements.tsx','utf8');
const parsed=ts.createSourceFile('announcements.tsx',source,ts.ScriptTarget.ES2022,true,ts.ScriptKind.TSX);
assert.equal(parsed.parseDiagnostics.length,0,
  parsed.parseDiagnostics.map(x=>ts.flattenDiagnosticMessageText(x.messageText,' ')).join('; '));
let initializer;
function visit(node){
  if(ts.isVariableDeclaration(node)&&node.name.getText(parsed)==='loadAnnouncements')initializer=node.initializer;
  ts.forEachChild(node,visit);
}
visit(parsed);
assert.ok(initializer&&ts.isCallExpression(initializer),'Need actual announcements loader');
const callback=initializer.arguments[0];
assert.ok(callback&&ts.isArrowFunction(callback),'Need async callback from production component');
const transpiled=ts.transpileModule('exports.makeLoad=()=>('+callback.getText(parsed)+');',{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText;
function deferred(){
  let resolve,reject;
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
  return {promise,resolve,reject};
}
function harness(scope='A'){
  const calls={cache:[],remote:[]};
  const state={storedAnnouncements:[],loadedForScope:null,readyForScope:null,savedAt:null,legacy:false,offlineEmpty:false};
  const loadRunRef={current:0},activeScopeRef={current:scope},publication={current:0};
  const exports={};
  vm.runInNewContext(transpiled,{
    exports,cacheScope:scope,clientFeed:true,publication,loadRunRef,activeScopeRef,Error,
    setAnnouncements:v=>state.storedAnnouncements=v,
    setLoadedForScope:v=>state.loadedForScope=v,
    setReadyForScope:v=>state.readyForScope=v,
    setSavedAt:v=>state.savedAt=v,
    setLegacy:v=>state.legacy=v,
    setOfflineEmpty:v=>state.offlineEmpty=v,
    readClientAnnouncements:()=>{const p=deferred();calls.cache.push(p);return p.promise;},
    syncClientAnnouncements:()=>{const p=deferred();calls.remote.push(p);return p.promise;},
  });
  function publish(data){publication.current++;Object.assign(state,{storedAnnouncements:data,loadedForScope:scope,readyForScope:scope,savedAt:'new',legacy:false,offlineEmpty:false});}
  return {load:exports.makeLoad(),state,calls,loadRunRef,activeScopeRef,publish};
}
async function tick(){for(let i=0;i<8;i++)await Promise.resolve();}
function settle(h,i,data=null){h.calls.cache[i].resolve(data?{data,saved_at:'cache-date',legacy:true}:null);}
{
  const h=harness(),p=h.load();h.activeScopeRef.current='B';h.loadRunRef.current++;
  settle(h,0,[{id:'private-A'}]);await p;
  assert.equal(h.calls.remote.length,0);assert.equal(h.state.loadedForScope,null);
}
{
  const h=harness(),a=h.load(),b=h.load();settle(h,1);await tick();
  h.publish([{id:'latest'}]);h.calls.remote[0].resolve({});await b;
  settle(h,0,[{id:'stale'}]);await a;assert.equal(h.state.storedAnnouncements[0].id,'latest');
}
{
  const h=harness(),p=h.load();settle(h,0,[{id:'offline'}]);await tick();
  h.calls.remote[0].reject(Error('offline'));await p;
  assert.equal(h.state.storedAnnouncements[0].id,'offline');assert.equal(h.state.legacy,true);assert.equal(h.state.offlineEmpty,false);
}
{
  const h=harness(),p=h.load();h.calls.cache[0].reject(Error('storage'));await tick();
  assert.equal(h.calls.remote.length,1);h.publish([{id:'online'}]);h.calls.remote[0].resolve({});await p;
  assert.equal(h.state.storedAnnouncements[0].id,'online');
}
{
  const h=harness(),p=h.load();h.publish([{id:'new'}]);settle(h,0,[{id:'old'}]);await tick();
  h.calls.remote[0].reject(Error('offline'));await p;assert.equal(h.state.storedAnnouncements[0].id,'new');
}
{
  const h=harness(),p=h.load();settle(h,0);await tick();h.calls.remote[0].reject(Error('offline'));await p;
  assert.equal(h.state.offlineEmpty,true);assert.equal(h.state.storedAnnouncements.length,0);
}
for(const token of ['const announcements = loadedForScope === cacheScope ? storedAnnouncements : [];','selectedAnnouncement?.scope === cacheScope','announcements.find','subscribeClientAnnouncements(cacheScope','isOfflineDataStale(savedAt)','return () => { unsubscribe?.(); loadRunRef.current += 1; };','if (!isCurrentRun()) return;','Promise.allSettled','visible={Boolean(activeSelectedAnnouncement)}'])
  assert.ok(source.includes(token),'Announcement guard missing: '+token);
assert.ok(!source.includes('writeClientResource('));
console.log('PASS: local announcement scope, concurrent reads, persisted publications, cache failure and empty state');
