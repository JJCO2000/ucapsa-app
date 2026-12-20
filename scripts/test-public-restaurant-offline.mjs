import fs from 'node:fs';
import assert from 'node:assert/strict';
import {stripTypeScriptTypes} from 'node:module';
const url=(p)=>'data:text/javascript,'+encodeURIComponent(stripTypeScriptTypes(fs.readFileSync(p,'utf8')));
const source=stripTypeScriptTypes(fs.readFileSync('src/services/offline/public-restaurant-repository.core.ts','utf8'))
 .replace("'./public-snapshot-repository.core'",JSON.stringify(url('src/services/offline/public-snapshot-repository.core.ts')))
 .replace("'../../utils/keyed-async.utils'",JSON.stringify(url('src/utils/keyed-async.utils.ts')));
const {createPublicRestaurantRepository,validatePublicRestaurant}=await import('data:text/javascript,'+encodeURIComponent(source));
let saved=null,fetches=0,failDisk=false,fetcher;
const store={read:async()=>saved,replace:async row=>{if(failDisk)throw Error('disk');saved=row}};
const repo=createPublicRestaurantRepository(store,()=>{fetches++;return fetcher()});
const published={published:true,sections:[{category:{id:'c',name:'Menu',is_active:true,created_by:'private'},items:[{id:'i',category_id:'c',name:'Food',price:10,description:null,created_by:'private'}]}]};
assert.equal(await repo.read(),null);assert.equal(fetches,0);
fetcher=async()=>published;await repo.refresh();assert.ok(!saved.payload.includes('private'));
fetcher=async()=>{throw Error('offline')};assert.equal((await repo.read()).data.sections[0].items[0].price,10);await assert.rejects(repo.refresh(),/offline/);
assert.equal((await repo.read()).data.published,true);
assert.throws(()=>validatePublicRestaurant({...published,published:false}),/Hidden/);
fetcher=async()=>({published:true,sections:[]});failDisk=true;await assert.rejects(repo.refresh(),/disk/);assert.equal((await repo.read()).data.sections.length,1);
fetcher=async()=>({published:false,sections:[]});await assert.rejects(repo.refresh(),/disk/);assert.equal((await repo.read()).data.published,false);
failDisk=false;await repo.refresh();assert.equal((await repo.read()).data.published,false);
const reopened=createPublicRestaurantRepository(store,()=>{throw Error('must not call server')});assert.equal((await reopened.read()).data.published,false);
let release;fetcher=()=>new Promise(r=>{release=r});const pending=repo.refresh();while(!release)await Promise.resolve();
const hide=repo.hide();release(published);assert.equal((await pending).data.published,false);await hide;assert.equal(JSON.parse(saved.payload).published,false);
assert.equal((await repo.read()).data.sections.length,0);
const screen=fs.readFileSync('src/app/restaurant.tsx','utf8');assert.ok(screen.indexOf('await readPublicRestaurantMenu()')<screen.indexOf('await refreshPublicRestaurantMenu()'));assert.ok(screen.includes('subscribeToForegroundReadRecovery'));
console.log('PASS: public restaurant local-first, explicit unknown/hidden/empty, sanitization, disk failure, persisted tombstone, admin race and reconnect');
