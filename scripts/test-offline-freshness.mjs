import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const transpile = (file,jsx=false)=>ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:jsx?ts.JsxEmit.ReactJSX:undefined}}).outputText;
const util={};vm.runInNewContext(transpile('src/utils/offline-freshness.ts'),{exports:util,Date,Number});
const {isOfflineDataStale,OFFLINE_STALE_AFTER_MS}=util;
const now=Date.UTC(2026,11,13,19);
const stamp=age=>new Date(now-age).toISOString();
assert.equal(isOfflineDataStale(stamp(0),now),false);
assert.equal(isOfflineDataStale(stamp(OFFLINE_STALE_AFTER_MS-1),now),false);
assert.equal(isOfflineDataStale(stamp(OFFLINE_STALE_AFTER_MS),now),true);
assert.equal(isOfflineDataStale(stamp(7*86400000),now),true);
assert.equal(isOfflineDataStale(stamp(365*86400000),now),true);
assert.equal(isOfflineDataStale(null,now),false);
assert.equal(isOfflineDataStale('invalid',now),false);
assert.equal(isOfflineDataStale(stamp(-1000),now),false);

let cache,idx;
const jsx=(type,props)=>({type,props});
const exports={};
vm.runInNewContext(transpile('src/components/layout/LocalCustomerReadShell.tsx',true),{
  exports,Date,Number,Array,Boolean,Promise,setTimeout:()=>0,clearTimeout:()=>{},
  require(name){
    if(name==='react/jsx-runtime')return {jsx,jsxs:jsx};
    if(name==='react')return {useEffect:()=>{},useState:()=>[[cache,false,false,now][idx++],()=>{}]};
    if(name==='react-native')return {AppState:{addEventListener:()=>({remove(){}})},Pressable:'Pressable',Text:'Text',View:'View',StyleSheet:{create:x=>x}};
    if(name==='../../constants/brand')return {ucapsaBrand:{colors:{}}};
    if(name==='../../services/attendance-outbox.service')return {readAttendanceOutboxStrict:async()=>[]};
    if(name==='../../services/home-cache.service')return {readHomeCache:async()=>cache};
    if(name==='../ui/Screen')return {Screen:'Screen'};
    if(name==='../../utils/offline-freshness')return util;
    throw Error(name);
  }
});
const text=node=>typeof node==='string'||typeof node==='number'?String(node):Array.isArray(node)?node.flatMap(text).join(' '):node?.props?text(node.props.children):'';
function render(age,scope='A'){
  idx=0;
  cache=age===null?null:{scope,programs:{saved_at:stamp(age),data:[{program_code:'puppy',enrollment_id:'enrollment',attendances_count:3,required_attendances:8}]}};
  return text(exports.LocalCustomerReadShell({userId:'A',onRetry:()=>{},onSignOut:async()=>{}}));
}
for(const age of [0,OFFLINE_STALE_AFTER_MS-1,OFFLINE_STALE_AFTER_MS,7*86400000,365*86400000]){
  const visible=render(age);
  assert.ok(visible.includes('Puppy') && /3\s+asistencias registradas/.test(visible), 'saved information stays visible');
  assert.equal(visible.includes('72 horas'),age>=OFFLINE_STALE_AFTER_MS,'warning only at/after threshold');
}
assert.ok(!render(null).includes('72 horas'));
assert.ok(!render(7*86400000,'B').includes('Puppy'),'another account snapshot never appears');
console.log('PASS: 72h advisory only, weekly and year-old data remain visible, missing data distinct, scope isolation');
