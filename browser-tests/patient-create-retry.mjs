// GitHub Actions only: Greek production component, synthetic HTTP, no shared DB.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
const out=resolve('test-results/patient-create-retry');mkdirSync(out,{recursive:true});
const owner='10000000-0000-4000-8000-000000000001';
const ledger=new Map(),patients=[],attempts=[];let loseNextResponse=true;
await build({entryPoints:['browser-tests/patient-create-retry-fixture.tsx'],bundle:true,outfile:resolve(out,'fixture.js'),jsx:'automatic',define:{'process.env':'{}','process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_NOIMA_MOBILE_V2':'"0"'},alias:{'@':process.cwd()},loader:{'.module.css':'local-css'},plugins:[{name:'navigation',setup(b){
 b.onResolve({filter:/^next\/(link|navigation)$/},a=>({path:a.path,namespace:'navigation'}));
 b.onLoad({filter:/.*/,namespace:'navigation'},a=>({loader:'jsx',resolveDir:process.cwd(),contents:a.path==='next/link'?"import React from 'react';export default function Link({children,...p}){return <a {...p}>{children}</a>}":"export const useRouter=()=>({push:u=>{if(new URLSearchParams(location.search).get('slow_navigation')==='1'){document.documentElement.dataset.pendingNavigation=u;setTimeout(()=>location.assign(u),2000)}else location.assign(u)}});"}));
}}]});
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://fixture');res.setHeader('cache-control','no-store');
 if(url.pathname==='/api/patients/demo/runtime'){
  res.setHeader('content-type','application/json');
  if(req.method==='GET')return res.end(JSON.stringify({patients}));
  let raw='';for await(const part of req)raw+=part;const body=JSON.parse(raw);attempts.push(body);
  assert.equal(body.action,'create_patient');assert.equal(body.tester,owner);assert.match(body.request_id,/^[0-9a-f-]{36}$/i);
  const key=body.tester+':'+body.request_id;
  const payload=JSON.stringify(Object.fromEntries(['first_name','last_name','age','phone','landline','contact_phone','amka','address','email','chief_complaint'].map(k=>[k,String(body[k]??'').trim()])));
  let saved=ledger.get(key);
  if(saved&&saved.payload!==payload){res.statusCode=409;return res.end(JSON.stringify({error:'Η ενέργεια δεν αποθηκεύτηκε. Δοκιμάστε ξανά.',code:'request_conflict'}))}
  if(!saved){
   const patient={id:'20000000-0000-4000-8000-'+String(patients.length+1).padStart(12,'0'),first_name:body.first_name,last_name:body.last_name,phone:body.phone,email:body.email,reported_age:null,registry_number:patients.length+1};
   saved={payload,patient};ledger.set(key,saved);patients.push(patient);
  }
  return res.end(JSON.stringify({patient:saved.patient}));
 }
 if(url.pathname==='/fixture.js'||url.pathname==='/fixture.css'){res.setHeader('content-type',url.pathname.endsWith('.css')?'text/css':'text/javascript');return res.end(readFileSync(resolve(out,url.pathname.slice(1))))}
 res.setHeader('content-type','text/html');res.end('<!doctype html><html lang="el"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script></html>');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch();
try{
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 await context.addCookies([{name:'noima-workspace-id',value:owner,url:origin}]);
 await context.route('**/*',async route=>{
  const request=route.request();
  if(!request.url().startsWith(origin))return route.abort();
  if(request.method()==='POST'&&new URL(request.url()).pathname==='/api/patients/demo/runtime'&&loseNextResponse){
   loseNextResponse=false;
   // The real fixture handler commits and responds. Withhold its acknowledgement
   // at the browser transport boundary; a TCP close can cause Chromium to retry.
   const committed=await route.fetch();assert.equal(committed.status(),200);
   return route.abort('failed');
  }
  return route.continue();
 });
 const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.accept());
 const fill=async(first,last,phone)=>{await page.getByLabel('Όνομα *',{exact:true}).fill(first);await page.getByLabel('Επώνυμο',{exact:true}).fill(last);await page.getByLabel('Κινητό',{exact:true}).fill(phone)};
 const submit=()=>page.getByRole('button',{name:'Δημιουργία φακέλου',exact:true}).click();
 await page.goto(origin+'/patients/new?slow_navigation=1');await fill('Μαρία','Δείγμα','6900000001');await submit();
 await page.getByRole('alert').waitFor();assert.equal(ledger.size,1);const originalRequest=attempts[0].request_id;
 await page.reload();assert.equal(await page.getByLabel('Κινητό',{exact:true}).inputValue(),'6900000001');
 await submit();await page.waitForFunction(()=>Boolean(document.documentElement.dataset.pendingNavigation));
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 // The server acknowledged creation but navigation has not finished. A second
 // physical click must stay disabled and must not mint another creation intent.
 const createButton=page.locator('.intake-footer .save-intake'),acceptedAttempts=attempts.length;
 assert.equal(await createButton.isDisabled(),true);const box=await createButton.boundingBox();assert.ok(box);await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
 await page.getByTestId('patient-created').waitFor();assert.equal(attempts.length,acceptedAttempts);
 assert.equal(ledger.size,1);assert.equal(attempts.at(-1).request_id,originalRequest);
 assert.equal(await page.evaluate(key=>sessionStorage.getItem(key),'noima-new-patient:'+owner),null);
 assert.equal(await page.evaluate(key=>sessionStorage.getItem(key),'noima-new-patient-request:'+owner),null);
 // A genuinely separate same-name patient remains possible with explicit review.
 await page.goto(origin+'/patients/new');await fill('Μαρία','Δείγμα','6900000002');await submit();
 await page.getByRole('button',{name:'Είναι διαφορετικός ασθενής — δημιουργία'}).click();await page.getByTestId('patient-created').waitFor();
 assert.equal(ledger.size,2);assert.notEqual(attempts.at(-1).request_id,originalRequest);
 // More than 24 hours after an uncertain commit, an open form still retains
 // its values. Clinical recovery expires, but retry must not mint another UUID.
 loseNextResponse=true;await page.goto(origin+'/patients/new');await fill('Αλεξάνδρα','Παράδειγμα','6900000005');await submit();
 await page.getByRole('alert').waitFor();assert.equal(ledger.size,3);const expiredRequest=attempts.at(-1).request_id;
 await page.evaluate(key=>sessionStorage.setItem(key+':expires',String(Date.now()-25*60*60*1000)),'noima-new-patient:'+owner);
 await submit();await page.getByTestId('patient-created').waitFor();
 assert.equal(attempts.at(-1).request_id,expiredRequest);assert.equal(ledger.size,3);
 assert.equal(await page.evaluate(key=>sessionStorage.getItem(key),'noima-new-patient-request:'+owner),null);
 // An uncertain write stays bound to its key if fields change before retry.
 loseNextResponse=true;await page.goto(origin+'/patients/new');await fill('Νικόλαος','Παράδειγμα','6900000003');await submit();
 await page.getByRole('alert').waitFor();assert.equal(ledger.size,4);const uncertainRequest=attempts.at(-1).request_id;
 await page.getByLabel('Κινητό',{exact:true}).fill('6900000004');let rejected=page.waitForResponse(r=>r.url().endsWith('/api/patients/demo/runtime')&&r.request().method()==='POST');await submit();assert.equal((await rejected).status(),409);await page.getByRole('alert').waitFor();
 assert.equal(attempts.at(-1).request_id,uncertainRequest);assert.equal(ledger.size,4);
 assert.equal(patients.at(-1).phone,'6900000003');assert.equal(await page.getByLabel('Κινητό',{exact:true}).inputValue(),'6900000004');
 await page.reload();assert.equal(await page.getByLabel('Κινητό',{exact:true}).inputValue(),'6900000004');rejected=page.waitForResponse(r=>r.url().endsWith('/api/patients/demo/runtime')&&r.request().method()==='POST');await submit();assert.equal((await rejected).status(),409);await page.getByRole('alert').waitFor();
 assert.equal(attempts.at(-1).request_id,uncertainRequest);assert.equal(ledger.size,4);
 assert.deepEqual(errors,[]);
 await page.screenshot({path:resolve(out,'changed-payload-retained.png'),fullPage:true});
 writeFileSync(resolve(out,'report.json'),JSON.stringify({locale:'el',scenarios:['lost acknowledgement + refresh reuse one request and one patient','successful acknowledgement keeps submission latched during delayed navigation and a second click','legitimate same-name patient gets a distinct intent','expired clinical recovery after25hours retains pending UUID and does not create another patient','changed payload with same key returns409 and retains fields'],patients:patients.length,attempts:attempts.length,externalConnections:false},null,2));
}finally{await browser.close();await new Promise(r=>server.close(r))}


