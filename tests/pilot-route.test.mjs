import {intlTestModule} from './helpers/i18n.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFile} from 'node:fs/promises';
import {AsyncLocalStorage} from 'node:async_hooks';
const source=ts.transpileModule(await readFile('lib/pilot/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const isolationSource=ts.transpileModule(await readFile('lib/pilot/isolated-clinical-preview.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function wrapper({user={id:'actor'},identity={workspace_id:'owned'},token='verified-token',env={}}={}){
 const scope=new AsyncLocalStorage();const module={exports:{}};
 const client={auth:{getUser:async()=>({data:{user}}),getSession:async()=>({data:{session:token?{access_token:token}:null}})},rpc:async()=>({data:identity})};
 const isolation={exports:{}};
 const globals={Request,Response,URL,JSON,AbortSignal,process:{env}};
 // Execute the real pure adapter module under the same test environment. A new
 // isolation import must never silently become an always-false/no-op fixture.
 vm.runInNewContext(isolationSource,{...globals,module:isolation,exports:isolation.exports,require:id=>{throw new Error('Unexpected isolation import: '+id)}});
 const imports={'./server':{pilotClient:async()=>client},'./request-scope':{pilotScope:scope},'./isolated-clinical-preview':isolation.exports};
 vm.runInNewContext(source,{...globals,module,exports:module.exports,require:id=>{const intl=intlTestModule(id);if(intl)return intl;if(!(id in imports))throw new Error('Unexpected route import: '+id);return imports[id]}});
 return {withPilot:module.exports.withPilot,scope};
}
const request=(tester='forged')=>new Request('https://noima.test/api/patients?tester='+tester,{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://noima.test'},body:JSON.stringify({tester,action:'save'})});
test('verified ownership replaces body/query IDs and concurrent requests retain their own tokens',async()=>{
 const {withPilot,scope}=wrapper();
 const handler=withPilot(async r=>{await Promise.resolve();return Response.json({body:await r.json(),tester:new URL(r.url).searchParams.get('tester'),token:scope.getStore().token})});
 const [a,b]=await Promise.all([handler(request('forged-A')),handler(request('forged-B'))]);
 for(const response of [a,b]){assert.equal(response.headers.get('cache-control'),'private, no-store');assert.deepEqual(await response.json(),{body:{tester:'owned',action:'save'},tester:'owned',token:'verified-token'})}
});
test('missing login/membership and browser cross-site mutations fail before a clinical handler runs',async()=>{
 let calls=0;const handler=async()=>{calls++;return Response.json({ok:true})};
 assert.equal((await wrapper({user:null}).withPilot(handler)(request())).status,401);
 assert.equal((await wrapper({identity:null}).withPilot(handler)(request())).status,403);
 assert.equal((await wrapper().withPilot(handler)(new Request('https://noima.test/api/patients',{method:'POST',headers:{Origin:'https://attacker.test'}}))).status,403);
 assert.equal((await wrapper().withPilot(handler)(new Request('https://noima.test/api/patients',{method:'POST',headers:{'Sec-Fetch-Site':'cross-site'}}))).status,403);
 assert.equal(calls,0);
});
test('trusted server mutations without browser origin metadata remain available',async()=>{
 const {withPilot}=wrapper();
 const handler=withPilot(async r=>Response.json({body:await r.json(),tester:new URL(r.url).searchParams.get('tester')}));
 const response=await handler(new Request('https://noima.test/api/clinical/summary',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tester:'forged',patient_id:'patient'})}));
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{body:{tester:'owned',patient_id:'patient'},tester:'owned'});
});
test('public questionnaire permission is limited to token open/submit; assignment still needs login',async()=>{
 const {withPilot}=wrapper({user:null});let calls=0;const handler=withPilot(async()=>{calls++;return Response.json({ok:true})},true);
 for(const action of ['open','submit'])assert.equal((await handler(new Request('https://noima.test/api/psychometrics',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,token:'fictional'})}))).status,200);
 assert.equal((await handler(new Request('https://noima.test/api/psychometrics',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'assign'})}))).status,401);assert.equal(calls,2);
});

test('real and invalid data modes fail before authenticated or public handlers run',async()=>{
 let calls=0;
 for(const mode of ['real',' REAL ','unknown']){
  const {withPilot}=wrapper({env:{CLINICAL_DATA_MODE:mode}});
  const response=await withPilot(async()=>{calls++;return Response.json({ok:true})},true)(request());
  assert.equal(response.status,403);
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  assert.equal(response.headers.get('referrer-policy'),'no-referrer');
 }
 assert.equal(calls,0);
});
test('external AI switch blocks provider routes while preserving manual edits and cached reads',async()=>{
 const {withPilot}=wrapper({env:{EXTERNAL_AI_ENABLED:'false',CLINICAL_DATA_MODE:'synthetic'}});
 let calls=0;const handler=withPilot(async()=>{calls++;return Response.json({ok:true})});
 for(const path of ['/api/transcribe','/api/intake/scan','/api/clinical/summary','/api/clinical/summary/backfill','/api/clinical/extract','/api/clinical/polish','/api/clinical/closure','/api/calendar/command/parse'])
  assert.equal((await handler(new Request('https://noima.test'+path,{method:'POST'}))).status,503);
 assert.equal(calls,0);
 assert.equal((await handler(new Request('https://noima.test/api/clinical/summary'))).status,200);
 assert.equal((await handler(new Request('https://noima.test/api/clinical/writing',{method:'POST'}))).status,200);
});

test('ο απομονωμένος χώρος κρατά το actorId από επαληθευμένο Auth και όχι από το σώμα ή το workspace',async()=>{
 const actor='10000000-0000-4000-8000-000000000001',owned='20000000-0000-4000-8000-000000000001';
 const {withPilot,scope}=wrapper({user:{id:actor},identity:{workspace_id:owned},env:{VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'codex/clinical-persistence-hardening'}});
 let calls=0;
 const handler=withPilot(async r=>{calls++;await Promise.resolve();return Response.json({body:await r.json(),actorId:scope.getStore().actorId,workspace:scope.getStore().workspace})});
 const response=await handler(new Request('https://noima.test/api/patients/demo/runtime?tester=forged',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://noima.test'},body:JSON.stringify({tester:'forged',actorId:'forged-actor',action:'save'})}));
 assert.equal(response.status,200);const result=await response.json();
 assert.equal(result.actorId,actor);assert.notEqual(result.actorId,owned);assert.equal(result.workspace,owned);assert.equal(result.body.tester,owned);
 // The real branch predicate blocks other provider/API paths even when the
 // enabling flag was omitted, before calling the clinical handler.
 assert.equal((await handler(new Request('https://noima.test/api/mailbox/send',{method:'POST'}))).status,503);
 assert.equal(calls,1);
});


test('οι μετρήσεις φόρτωσης είναι ανά αίτημα και δεν περιλαμβάνουν ταυτότητες ή διαπιστευτήρια',async()=>{
 const {withPilot,scope}=wrapper();let release;const gate=new Promise(resolve=>{release=resolve});
 const handler=withPilot(async r=>{
  const value=(await r.json()).value,stats=scope.getStore().readStats;
  stats.calls=value;stats.elapsedMs=value*2;
  if(value===3)await gate;else release();
  return Response.json({ok:true});
 });
 const make=value=>new Request('https://noima.test/api/patients',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({value})});
 const [a,b]=await Promise.all([handler(make(3)),handler(make(7))]);
 for(const [response,count]of [[a,3],[b,7]]){
  const timing=response.headers.get('server-timing');
  assert.match(timing,new RegExp('db_calls;desc="'+count+'"'));
  assert.match(timing,/auth;dur=\d/);assert.match(timing,/membership;dur=\d/);
  assert.doesNotMatch(timing,/actor|owned|verified-token|Bearer|patient/i);
  assert.equal(response.headers.get('cache-control'),'private, no-store');
 }
});
