import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import ota from '../config/ucapsa-test-ota.cjs';

const TARGET_BUILD='99541f83-6b02-490d-8d69-c73617b7b77e';
const TARGET_COMMIT='0c7728f8e77299162c291fb8aa7eb0a9fa915edf';
const PROJECT='9c843f3d-169a-4e32-a437-a780878ec8e0';

function verify(build,channels,fingerprint,runtime) {
  assert.equal(build.id,TARGET_BUILD,'Unexpected APK');
  assert.equal(build.gitCommitHash,TARGET_COMMIT,'Unexpected APK commit');
  assert.equal(build.project.id,PROJECT);
  assert.equal(build.project.ownerAccount.name,'jjcc2000');
  assert.equal(build.status,'FINISHED');
  assert.equal(build.platform,'ANDROID');
  assert.equal(build.distribution,'INTERNAL');
  assert.equal(build.buildProfile,ota.PROFILE);
  assert.equal(build.channel,ota.CHANNEL);
  assert.match(fingerprint.hash,/^[a-f0-9]{40}$/i);
  assert.equal(runtime.workflow,'managed');
  assert.ok(Array.isArray(runtime.fingerprintSources) && runtime.fingerprintSources.length>0,'Runtime must be derived from native fingerprint');
  assert.match(runtime.runtimeVersion,/^[a-f0-9]{40}$/i);
  console.log('Runtime APK: '+build.runtimeVersion+'; runtime OTA: '+runtime.runtimeVersion+'; native APK: '+build.fingerprint?.hash+'; native candidate: '+fingerprint.hash);
  assert.equal(runtime.runtimeVersion,build.runtimeVersion,'Actual OTA runtime differs; do not publish or build');
  assert.equal(fingerprint.hash,build.fingerprint?.hash,'Native fingerprint differs; do not publish');
  const all=channels.currentPage;
  assert.ok(Array.isArray(all) && all.length<25,'Channel list incomplete; do not publish');
  const targets=all.filter(c=>c.name===ota.CHANNEL);
  assert.equal(targets.length,1);
  const target=targets[0];
  assert.equal(target.isPaused,false);
  assert.equal(target.updateBranches.length,1);
  const branch=target.updateBranches[0];
  assert.equal(branch.name,ota.CHANNEL);
  const mapping=JSON.parse(target.branchMapping);
  assert.equal(mapping.version,0);
  assert.deepEqual(mapping.data,[{branchId:branch.id,branchMappingLogic:'true'}]);
  for(const channel of all.filter(c=>c!==target)) {
    assert.ok(Array.isArray(channel.updateBranches));
    assert.ok(!channel.updateBranches.some(b=>b.id===branch.id),'Shared channel; do not publish');
    const other=JSON.parse(channel.branchMapping);
    assert.ok(Array.isArray(other.data));
    assert.ok(!other.data.some(b=>b.branchId===branch.id),'Shared branch mapping; do not publish');
  }
}

export function runSelfTests(){
  const hash='a'.repeat(40);
  const runtime={workflow:'managed',runtimeVersion:'c'.repeat(40),fingerprintSources:[{}]};
  const b={id:TARGET_BUILD,gitCommitHash:TARGET_COMMIT,project:{id:PROJECT,ownerAccount:{name:'jjcc2000'}},status:'FINISHED',platform:'ANDROID',distribution:'INTERNAL',buildProfile:ota.PROFILE,channel:ota.CHANNEL,runtimeVersion:runtime.runtimeVersion,fingerprint:{hash}};
  const branch={id:'test-id',name:ota.CHANNEL};
  const target={name:ota.CHANNEL,isPaused:false,updateBranches:[branch],branchMapping:JSON.stringify({version:0,data:[{branchId:branch.id,branchMappingLogic:'true'}]})};
  const channels={currentPage:[target]};
  verify(b,channels,{hash},runtime);
  for(const patch of [{id:'other'},{channel:'production'},{runtimeVersion:'b'.repeat(40)},{gitCommitHash:'other'},{platform:'IOS'}]) assert.throws(()=>verify({...b,...patch},channels,{hash},runtime));
  assert.throws(()=>verify(b,channels,{hash:'b'.repeat(40)},runtime));
  assert.throws(()=>verify(b,channels,{hash},{...runtime,runtimeVersion:'b'.repeat(40)}));
  assert.throws(()=>verify(b,channels,{hash},{...runtime,fingerprintSources:null}));
  assert.throws(()=>verify(b,{currentPage:[target,{...target,name:'production'}]},{hash},runtime));
  assert.throws(()=>verify(b,{currentPage:[{...target,isPaused:true}]},{hash},runtime));
  assert.throws(()=>verify(b,{currentPage:[{...target,updateBranches:[{id:'other',name:'production'}]}]},{hash},runtime));
  console.log('PASS: test OTA metadata fails closed for wrong build, role of channel, runtime, fingerprint, shared branch and paused channel');
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
if(process.argv[2]==='--env'){
  const profiles=JSON.parse(fs.readFileSync('eas.json','utf8')).build;
  const base=profiles.preview, candidate=profiles[ota.PROFILE];
  assert.equal(candidate.extends,'preview');
  assert.equal(candidate.channel,ota.CHANNEL);
  assert.equal(base.environment,'preview');
  const env={...base.env,...candidate.env,EAS_BUILD_PROFILE:ota.PROFILE,EAS_BUILD_PLATFORM:'android'};
  const app=JSON.parse(fs.readFileSync('app.json','utf8')).expo;
  const effective=ota.resolveTestOta(app,env);
  assert.equal(effective.extra.eas.projectId,PROJECT);
  assert.equal(effective.android.package,ota.TEST_PACKAGE);
  assert.equal(effective.runtimeVersion.policy,'fingerprint');
  for(const [k,v] of Object.entries(env)){
    assert.match(k,/^[A-Z_][A-Z0-9_]*$/);
    assert.match(v,/^[a-zA-Z0-9_.-]+$/);
    console.log(k+'='+v);
  }
}else if(process.argv[2]==='--self-test'){
  runSelfTests();
}else{
  assert.equal(process.argv.length,6);
  const [build,channels,fingerprint,runtime]=process.argv.slice(2).map(file=>JSON.parse(fs.readFileSync(file,'utf8')));
  verify(build,channels,fingerprint,runtime);
  console.log('PASS: installed Android TEST APK runtime and isolated channel match; no APK generated');
}

}
