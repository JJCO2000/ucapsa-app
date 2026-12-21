import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const compile = source => ts.transpileModule(source, {
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText;
const hookCode = compile(fs.readFileSync('src/hooks/useProtectedStaffResource.ts','utf8'));
const utils = {};
vm.runInNewContext(compile(fs.readFileSync('src/utils/async.utils.ts','utf8')), {exports:utils, Error, setTimeout, clearTimeout});

// Extract both the actual loader and its actual binding to the shared hook.
// No duplicate implementation of the screen's aggregation or hook lifecycle.
export function staffHarness(file, resource, globals, options={}) {
  const source=fs.readFileSync(file,'utf8');
  const ast=ts.createSourceFile(file,source,ts.ScriptTarget.ES2022,true,ts.ScriptKind.TSX);
  assert.equal(ast.parseDiagnostics.length,0);
  let binding;
  const callbacks=new Map();
  function walk(node) {
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isCallExpression(node.initializer)) {
      const call=node.initializer;
      if (call.expression.getText(ast)==='useCallback' && ts.isArrowFunction(call.arguments[0])) callbacks.set(node.name.getText(ast),call.arguments[0]);
      if (['useProtectedStaffResource','useVerifiedStaffRead'].includes(call.expression.getText(ast)) && call.arguments[0]?.text===resource) binding=call;
    }
    ts.forEachChild(node,walk);
  }
  walk(ast);
  assert.ok(binding,'Screen must call shared protected hook for '+resource);
  const callback=callbacks.get(binding.arguments[3]?.getText(ast));
  assert.ok(callback,'Actual screen loader required');
  const session={user:{id:'A'},role:options.role??'admin',localReadOnly:false};
  const target={userId:options.customerId??''};
  let slots=[],index=0,focus;
  const react={
    useCallback:fn=>fn,
    useRef:initial=>{const i=index++;return slots[i]??(slots[i]={current:initial});},
    useState:initial=>{const i=index++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return [slots[i],next=>{slots[i]=typeof next==='function'?next(slots[i]):next;}];}
  };
  const disk=options.disk??new Map(), addrKey=a=>JSON.stringify([a.scope,a.role,a.resource,a.variant]);
  const repo=options.protected===false?null:{
    read:async a=>disk.get(addrKey(a))??null,
    refresh:async(a,load)=>{
      const data=await load();
      // Simulate repository's authorization boundary; real router/core tested separately.
      if (session.user?.id!==a.scope||session.role!==a.role) throw Error('Protected account changed');
      const row={data,saved_at:'2026-12-20T00:00:00Z'};
      disk.set(addrKey(a),row);return row;
    },
  };
  const mods={
    react,'expo-router':{useFocusEffect:fn=>{focus=fn;}},
    './useSession':{useSession:()=>session},
    '../lib/client-diagnostics':{devWarn:()=>{}},
    '../services/offline/protected-staff-read.service':{protectedStaffRepository:repo},
    '../services/foreground-read-recovery.service':{subscribeToForegroundReadRecovery:()=>()=>{}},
    '../utils/async.utils':utils,
  };
  const hooks={};
  vm.runInNewContext(hookCode,{exports:hooks,Error,require:id=>{assert.ok(id in mods,id);return mods[id];}});
  const screen={exports:{},Error,...globals,devWarn:()=>{}};
  Object.defineProperties(screen,{
    actorId:{get:()=>session.user?.id??''},
    userId:{get:()=>target.userId},
    isAdmin:{get:()=>['admin','super_admin'].includes(session.role)},
    capabilities:{get:()=>({canUseTrainingWorkspace:['trainer','admin','super_admin'].includes(session.role)})}
  });
  screen.useProtectedStaffResource=hooks.useProtectedStaffResource;
  const verifiedHooks={};
  const verifiedMods={...mods,'./useProtectedStaffResource':hooks,
    '../services/offline/verified-staff-read.service':{verifiedStaffRead:async(scope,role,resource,load)=>{
      assert.equal(scope,session.user?.id);assert.equal(role,session.role);
      if(!['admin','super_admin','trainer'].includes(role)) throw Object.assign(Error('denied'),{status:403});
      return load('pinned-token');
    }}};
  vm.runInNewContext(compile(fs.readFileSync('src/hooks/useVerifiedStaffRead.ts','utf8')),{exports:verifiedHooks,Error,require:id=>{assert.ok(id in verifiedMods,id);return verifiedMods[id];}});
  screen.useVerifiedStaffRead=verifiedHooks.useVerifiedStaffRead;
  vm.runInNewContext(compile('const '+binding.arguments[3].getText(ast)+'='+callback.getText(ast)+'; exports.render=()=>'+binding.getText(ast)+';'),screen);
  function render(){index=0;return screen.exports.render();}
  const seed=(data,saved_at='2026-12-13T00:00:00Z',variant=options.variant??'all')=>disk.set(addrKey({scope:session.user.id,role:session.role,resource,variant}),{data,saved_at});
  return {session,target,render,seed,disk,focus:()=>focus(),restart:()=>{slots=[];}};
}
export function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{resolve,reject,promise};}
export async function flush(){for(let i=0;i<20;i++)await Promise.resolve();}

