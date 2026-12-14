import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const load=(file,modules={})=>{const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{exports,require:n=>{assert.ok(n in modules,n);return modules[n]},Date,Promise,Error,AbortController,setTimeout,clearTimeout});return exports;};
const keyed=load('src/utils/keyed-async.utils.ts'), diag={devWarn(){}};
let generation=0,account='A',failDisk=false,failNetwork=false,records=new Map(),requests=0;
const assertGen=(id,g)=>{if(g!==generation)throw Error('invalid generation')};
const cache={getClientCacheGeneration:()=>generation,assertClientCacheGeneration:assertGen,
 readClientResource:async(id,key)=>records.get(id+':'+key)??null,
 writeClientResource:async(id,key,data,strict,g)=>{assertGen(id,g);if(failDisk)throw Error('disk');const s={scope:id,resource:key,data,saved_at:'2020-01-01'};records.set(id+':'+key,s);return s;},
 subscribeClientResourceSnapshot:()=>()=>{}};
const dog={id:'dog',name:'Bongo',is_active:true,photo_path:'A/dog/123.jpg'};
let dogs=[dog];const dogsRepo={readClientDogs:async(id)=>id==='A'?{scope:id,data:dogs,saved_at:'2020-01-01'}:null,syncClientDogs:async()=>{}};
let details={id:'dog',breed:'Pastor',birth_date:null,sex:'male',weight_kg:0,is_active:true,notes:'private'};
const supabase={auth:{getSession:async()=>({data:{session:account?{user:{id:account},access_token:'token-'+account}:null}})},rpc:(name,args)=>{requests++;assert.equal(name,'get_my_basic_dog_profile');assert.equal(args.p_dog_id,'dog');return {setHeader:(key,value)=>{assert.equal(value,'Bearer token-A');return {abortSignal:async()=>{if(failNetwork)throw Error('offline');return {data:[details],error:null}}}}}}};
const repo=load('src/services/client-dog-details.repository.ts',{'../lib/supabase':{supabase},'../lib/client-diagnostics':diag,'../utils/async.utils':{withOperationTimeout:p=>p},'../utils/keyed-async.utils':keyed,'./client-read-cache.service':cache,'./client-dogs.repository':dogsRepo});
assert.equal(await repo.readClientDogProfile('A','dog'),null);assert.equal(requests,0);
await Promise.all([repo.syncClientDogDetails('A','dog'),repo.syncClientDogDetails('A','dog')]);assert.equal(requests,1);
const saved=await repo.readClientDogProfile('A','dog');assert.equal(saved.data.name,'Bongo');assert.equal(saved.data.weight_kg,0);assert.equal(saved.data.notes,null);
failNetwork=true;await assert.rejects(repo.syncClientDogDetails('A','dog'));failNetwork=false;
details={...details,breed:'Changed'};failDisk=true;await assert.rejects(repo.syncClientDogDetails('A','dog'));failDisk=false;
assert.equal((await repo.readClientDogProfile('A','dog')).data.breed,'Pastor');
account='B';await assert.rejects(repo.syncClientDogDetails('A','dog'));assert.equal(await repo.readClientDogProfile('B','dog'),null);account='A';
dogs=[];assert.equal(await repo.readClientDogProfile('A','dog'),null);dogs=[dog];
const files=new Map(),folders=new Set();let downloads=0,downloadFailure=false,changeDuring=false;
const join=(...p)=>p.map(x=>typeof x==='string'?x:x.uri).join('/');
class Directory{constructor(...p){this.uri=join(...p)}get exists(){return folders.has(this.uri)}create(){folders.add(this.uri)}list(){return [...files.keys()].filter(k=>k.startsWith(this.uri+'/')).map(k=>new File(k))}delete(){for(const k of files.keys())if(k.startsWith(this.uri+'/'))files.delete(k);folders.delete(this.uri)}}
class File{constructor(...p){this.uri=join(...p)}get name(){return this.uri.split('/').at(-1)}get exists(){return files.has(this.uri)}get size(){return files.get(this.uri)??0}delete(){files.delete(this.uri)}move(dest){files.set(dest.uri,this.size);files.delete(this.uri);this.uri=dest.uri}static async downloadFileAsync(url,dest){downloads++;files.set(dest.uri,200);if(downloadFailure)throw Error('partial');if(changeDuring){generation++;account='B'}return dest}}
let signed=0;const photo=load('src/services/local-dog-photos.service.ts',{'expo-file-system':{Directory,File,Paths:{document:'file://document'}},'react-native':{Platform:{OS:'android'}},'../lib/supabase':{supabase},'../lib/client-diagnostics':diag,'../utils/async.utils':{withOperationTimeout:p=>p},'../utils/keyed-async.utils':keyed,'./client-read-cache.service':cache,'./client-dogs.repository':dogsRepo,'./dog-photos.service':{getPrivateDogPhotoUrl:async()=>{signed++;return 'https://example.test/signed'}}});
assert.equal(photo.readLocalDogPhoto('A',dog),null);assert.equal(signed,0);
const uri=await photo.syncLocalDogPhoto('A',dog);assert.ok(uri.startsWith('file://'));assert.equal(photo.readLocalDogPhoto('A',dog),uri);
await photo.syncLocalDogPhoto('A',dog);assert.equal(downloads,1);assert.equal(signed,1);
assert.equal(photo.readLocalDogPhoto('B',dog),null);assert.equal(photo.readLocalDogPhoto('A',{...dog,photo_path:'A/dog/../123.jpg'}),null);
const newDog={...dog,photo_path:'A/dog/124.jpg'};dogs=[newDog];downloadFailure=true;await assert.rejects(photo.syncLocalDogPhoto('A',newDog));downloadFailure=false;assert.equal(photo.readLocalDogPhoto('A',newDog),null);assert.ok(![...files.keys()].some(x=>x.endsWith('.part')));
changeDuring=true;await assert.rejects(photo.syncLocalDogPhoto('A',newDog));assert.equal(photo.readLocalDogPhoto('A',newDog),null);changeDuring=false;account='A';
await photo.syncLocalDogPhoto('A',newDog);assert.equal(photo.readLocalDogPhoto('A',dog),null);assert.ok(photo.readLocalDogPhoto('A',newDog));
dogs=[{...dog,photo_path:null}];await photo.pruneLocalDogPhotos('A');assert.equal(files.size,0);
dogs=[dog];await photo.syncLocalDogPhoto('A',dog);generation++;await photo.clearLocalDogPhotos('A');assert.equal(files.size,0);
console.log('PASS: dog details local-first, official ownership, isolated account, no clinical data, zero, network/disk retention; private versioned photo, no repeated download, partial cleanup, revocation during download, pruning and logout');
