import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const path = 'src/app/client/dog-profile.tsx';
const source=fs.readFileSync(path,'utf8');
const parsed=ts.createSourceFile(path,source,ts.ScriptTarget.ES2022,true,ts.ScriptKind.TSX);
assert.equal(parsed.parseDiagnostics.length,0,'Dog profile TSX syntax must remain valid');
let initializer;
function walk(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed)==='load') initializer=node.initializer;
  ts.forEachChild(node,walk);
}
walk(parsed);
assert.ok(initializer && ts.isCallExpression(initializer),'Real dog-profile load must be a useCallback');
const callback=initializer.arguments[0];
assert.ok(callback && ts.isArrowFunction(callback),'Real load callback must be an arrow');
const js=ts.transpileModule('exports.makeLoad = () => ('+callback.getText(parsed)+');',{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText;

function deferred(){
  let resolve,reject;
  const promise=new Promise((a,b)=>{resolve=a;reject=b;});
  return {promise,resolve,reject};
}
function harness(){
  const state={profile:null,loadedKey:null,draft:null,photoUrl:'old-photo',loading:false,
    error:false,avatarKey:null,avatarColor:null,cameraOpen:true,avatarError:null};
  const loadRunRef={current:0},activeProfileKeyRef={current:'user-A:dog-A'};
  const desiredAvatar={current:{key:'old',color:'old'}};
  const persistedAvatar={current:{key:'old',color:'old'}};
  const profiles=[],photos=[]; let local=null;
  const ctx={
    Error,user:{id:'user-A'},dogId:'dog-A',isAdmin:false,profileKey:'user-A:dog-A',
    loadRunRef,activeProfileKeyRef,desiredAvatar,persistedAvatar,
    EMPTY_DRAFT:{name:''},
    setLoading:v=>state.loading=v,
    setLoadError:v=>state.error=v,
    setProfile:v=>state.profile=v,
    setLoadedProfileKey:v=>state.loadedKey=v,
    setDraft:v=>state.draft=v,
    setPhotoUrl:v=>state.photoUrl=v,
    setAvatarKey:v=>state.avatarKey=v,
    setAvatarColor:v=>state.avatarColor=v,
    setAvatarError:v=>state.avatarError=v,
    setCameraOpen:v=>state.cameraOpen=v,
    draftFromProfile:v=>({name:v.name}),
    setVerified:v=>state.verified=v,setSavedAt:v=>state.savedAt=v,
    devWarn(){},Platform:{OS:'android'},
    readClientDogProfile:async()=>local,readClientDogs:async()=>null,
    readLocalDogPhoto:()=>local?'file://local-photo':null,
    syncClientDogProfile:()=>{const d=deferred();profiles.push(d);return d.promise;},
    syncLocalDogPhoto:()=>{const d=deferred();photos.push(d);return d.promise;},
  };
  const exports={};
  vm.runInNewContext(js,{exports,...ctx});
  return {load:exports.makeLoad(),state,loadRunRef,activeProfileKeyRef,profiles,photos,desiredAvatar,persistedAvatar,setLocal:v=>local=v};
}
const dog=(name='Dog A')=>({name,avatar_key:'dog',avatar_color:'green',photo_path:'private-photo'});
async function flush(){for(let i=0;i<6;i++)await Promise.resolve();}
const snapshot=(name)=>({data:dog(name),saved_at:'2020-01-01'});
{
 const h=harness();const p=h.load();await flush();
 assert.equal(h.state.profile,null);assert.equal(h.state.photoUrl,null);assert.equal(h.state.cameraOpen,false);
 h.activeProfileKeyRef.current='user-B:dog-A';h.loadRunRef.current++;
 h.profiles[0].resolve(snapshot());await p;assert.equal(h.state.profile,null);assert.equal(h.photos.length,0);
}
{
 const h=harness();h.setLocal(snapshot('Saved'));const p=h.load();await flush();
 assert.equal(h.state.profile.name,'Saved');assert.equal(h.state.loading,false);assert.equal(h.state.verified,false);
 assert.equal(h.state.photoUrl,'file://local-photo');
 h.profiles[0].reject(Error('Offline'));await p;assert.equal(h.state.profile.name,'Saved');assert.equal(h.state.error,false);
}
{
 const h=harness();const p=h.load();await flush();
 h.profiles[0].resolve(snapshot('Fresh'));await flush();
 assert.equal(h.state.profile.name,'Fresh');assert.equal(h.state.verified,true);assert.equal(h.state.loading,false);
 h.photos[0].reject(Error('Photo offline'));await p;assert.equal(h.state.profile.name,'Fresh');assert.equal(h.state.error,false);
}
{
 const h=harness();const older=h.load();await flush();const latest=h.load();await flush();
 h.profiles[1].resolve(snapshot('Latest'));await flush();h.photos[0].resolve('file://latest');await latest;
 h.profiles[0].resolve(snapshot('Older'));await older;assert.equal(h.state.profile.name,'Latest');assert.equal(h.state.photoUrl,'file://latest');
}
{
 const h=harness();const p=h.load();await flush();h.profiles[0].resolve(snapshot());await flush();
 h.activeProfileKeyRef.current='user-B:dog-A';h.loadRunRef.current++;h.photos[0].resolve('file://private');await p;
 assert.equal(h.state.photoUrl,null,'Late private photo must not publish to another account');
}
{
 const h=harness();const p=h.load();await flush();h.profiles[0].reject(Error('Offline'));await p;
 assert.equal(h.state.error,true);assert.equal(h.state.loading,false);assert.equal(h.state.profile,null);
}
for (const token of [
  'const profile = loadedProfileKey === profileKey ? storedProfile : null',
  'activeProfileKeyRef.current === requestedKey',
  'runId === loadRunRef.current',
  'setLoadedProfileKey(requestedKey)',
  'setLoadedProfileKey(null)',
  'return () => { loadRunRef.current += 1; }',
  'loading || (!profile && !loadError)',
  'if (activeProfileKeyRef.current !== requestedKey) return;',
  'if (!verified || !dogId || !user || !profile || isAdmin) return;',
  'setCameraOpen(false)',
]) assert.ok(source.includes(token),'Profile/photo/session safety contract missing: '+token);
assert.ok((source.match(/if \(activeProfileKeyRef\.current !== requestedKey\) return;/g)||[]).length>=7,
  'Old avatar, photo, camera and profile mutations must not replace a newly opened dog');
console.log('UCAPSA client dog profile identity + signed photo + late mutation UI guards PASS');
