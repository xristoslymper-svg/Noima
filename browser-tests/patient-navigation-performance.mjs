// GitHub Actions only. Actual Greek workspace, delayed fictional HTTP data.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
const out=resolve('test-results/patient-navigation-performance');mkdirSync(out,{recursive:true});
const original=JSON.parse(readFileSync('browser-tests/fixtures/warm-patient.json','utf8'));
const first=original.patient.id,second='10000000-0000-4000-8000-000000000007',owner='10000000-0000-4000-8000-000000000001';
let delay=150,revision=1,active=0,maximumActive=0,aborted=0,writes=0;
const reads=[],shells=[],timings=[],readPosts=[],mutations=[],unexpectedGets=[];
function chart(patient){
 const copy=JSON.parse(JSON.stringify(original));
 const name=patient===second?'Δανάη':'Ελένη';
 copy.patient={...copy.patient,id:patient,tester_id:owner,first_name:name,last_name:revision===1?'Δοκιμή':revision===3?'Νεότερη ενημέρωση':'Ενημέρωση',updated_at:'2030-01-01T00:00:'+String(revision).padStart(2,'0')+'Z'};
 for(const value of Object.values(copy))if(Array.isArray(value))for(const row of value){if(row&&typeof row==='object'){if('patient_id'in row)row.patient_id=patient;if('tester_id'in row)row.tester_id=owner}}
 if(copy.history)copy.history.patient_id=patient;
 // Match the consolidated runtime response. Passive child panels consume the
 // same verified patient/workspace/day snapshot instead of their legacy reads.
 copy.readPresentation={version:1,patient_id:patient,workspace_id:owner,
  clinical_day:new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),
  summary:{status:'unavailable'},reportedHistories:{status:'ready',records:[]},priorCourse:{status:'ready',record:null}};
 return copy;
}
await build({entryPoints:['browser-tests/patient-navigation-performance-fixture.tsx'],bundle:true,outfile:resolve(out,'fixture.js'),jsx:'automatic',define:{'process.env':'{}','process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_NOIMA_MOBILE_V2':'"0"'},alias:{'@':process.cwd()},loader:{'.module.css':'local-css'},plugins:[{name:'fixture-navigation',setup(b){
 b.onResolve({filter:/^next\/(link|navigation)$/},args=>({path:args.path,namespace:'fixture-navigation'}));
 b.onLoad({filter:/.*/,namespace:'fixture-navigation'},args=>({loader:'jsx',resolveDir:process.cwd(),contents:args.path==='next/link'?"import React from 'react';export default function Link({children,...props}){return <a {...props}>{children}</a>}":"export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);export const useRouter=()=>({push:u=>location.assign(u),replace:u=>location.replace(u),refresh:()=>location.reload()});"}));
}}]});
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://fixture');res.setHeader('cache-control','no-store');
 if(url.pathname.startsWith('/api/')){
  res.setHeader('content-type','application/json');
  if(req.method!=='GET'){
   let raw='';for await(const chunk of req)raw+=chunk;
   let body={};try{body=JSON.parse(raw)}catch{}
   // The existing intake list contract is POST but does not mutate records.
   // Keep its classification explicit; every other unexpected POST fails.
   if(req.method==='POST'&&url.pathname==='/api/intake'&&body.action==='list'){
    readPosts.push({path:url.pathname,action:body.action});return res.end(JSON.stringify({intakes:[]}));
   }
   writes++;mutations.push({method:req.method,path:url.pathname,action:body.action||null});
   res.statusCode=500;return res.end(JSON.stringify({error:'Η δοκιμή δεν επιτρέπει εγγραφές.'}));
  }
  if(url.pathname==='/api/patients/demo/runtime'){
   const patient=url.searchParams.get('patient'),snapshot=chart(patient);reads.push({patient,revision});
   active++;maximumActive=Math.max(maximumActive,active);let settled=false;
   const finish=()=>{if(!settled){settled=true;active--}};
   res.once('close',()=>{if(!res.writableEnded)aborted++;finish()});
   await new Promise(resolve=>setTimeout(resolve,patient===second?100:delay));
   if(!res.destroyed)res.end(JSON.stringify({bundle:snapshot}));
   finish();return;
  }
  if(url.pathname==='/api/patients/demo/visit'){shells.push(url.href);return res.end(JSON.stringify({bundle:chart(url.searchParams.get('patient'))}))}
  if(url.pathname==='/api/pilot')return res.end(JSON.stringify({user_id:owner,email:'',has_password:true,identity:{workspace_id:owner,full_name:'Δοκιμή γιατρού'}}));
  unexpectedGets.push(url.pathname);
  if(url.pathname.includes('summary')){res.statusCode=404;return res.end(JSON.stringify({error:'Δεν υπάρχει αποθηκευμένη σύνοψη.',code:'summary_unavailable'}))}
  if(url.pathname==='/api/intake')return res.end(JSON.stringify({intakes:[]}));

  return res.end(JSON.stringify({}));
 }
 if(url.pathname==='/fixture.js'||url.pathname==='/fixture.css'){res.setHeader('content-type',url.pathname.endsWith('.css')?'text/css':'text/javascript');return res.end(readFileSync(resolve(out,url.pathname.slice(1))))}
 res.setHeader('content-type','text/html');res.end('<!doctype html><html lang="el"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script></html>');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch();
try{
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 await context.addCookies([{name:'noima-workspace-id',value:owner,url:origin}]);
 await context.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
 const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.accept());
 await page.goto(origin+'/patients/demo/'+first+'?tab=summary');
 await page.locator('.patient-hero h1').filter({hasText:'Ελένη Δοκιμή'}).waitFor();
 await page.getByRole('navigation',{name:'Καρτέλες φακέλου'}).waitFor();
 assert.equal(reads.length,1,'ένα πλήρες αρχικό αίτημα');
 assert.equal(shells.length,0,'χωρίς δεύτερη αρχική ανάγνωση κελύφους');
 delay=3000;revision=2;
 const beforeRefresh=reads.length;
 await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('focus'))});
 // Observe the delayed fixture request without waiting for its response.
 for(let i=0;i<100&&active===0;i++)await new Promise(resolve=>setTimeout(resolve,10));
 assert.equal(active,1,'ταυτόχρονα συμβάντα focus μοιράζονται μία ανάγνωση');
 assert.equal(reads.length,beforeRefresh+1);
 const pendingCount=reads.length;
 const timedTab=async label=>{
  const elapsed=await page.evaluate(async label=>{
   const button=[...document.querySelectorAll('nav[aria-label="Καρτέλες φακέλου"] > button')].find(node=>node.textContent.trim()===label);
   if(!button)throw new Error('Δεν βρέθηκε καρτέλα '+label);
   const started=performance.now();button.click();
   for(;;){
    await new Promise(resolve=>requestAnimationFrame(resolve));
    if(button.getAttribute('aria-current')==='page')return performance.now()-started;
    if(performance.now()-started>1000)throw new Error('Η καρτέλα περιμένει την πλήρη ανάγνωση.');
   }
  },label);
  assert.ok(elapsed<200,label+': '+elapsed.toFixed(1)+'ms με εκκρεμή απόκριση 3000ms');
  timings.push({tab:label,elapsedMs:elapsed});
 };
 for(const label of ['Θεραπευτικό πλάνο','Επισκέψεις','Στοιχεία & ιστορικό'])await timedTab(label);
 assert.equal(reads.length,pendingCount,'η αλλαγή καρτέλας δεν ξαναδιαβάζει όλο τον φάκελο');
 assert.equal(maximumActive,1,'τα παθητικά refresh δεν επικαλύπτονται');
 await page.locator('.patient-hero h1').filter({hasText:'Ελένη Ενημέρωση'}).waitFor();
 // Fresh tabs reuse their already verified snapshot. Entering a tab after
 // bounded staleness still paints immediately, then refreshes in the background.
 const freshCount=reads.length;
 await timedTab('Επισκέψεις');assert.equal(reads.length,freshCount);
 await page.evaluate(()=>{const realNow=Date.now.bind(Date);Date.now=()=>realNow()+31000});
 revision=3;delay=3000;
 await timedTab('Θεραπευτικό πλάνο');
 for(let i=0;i<100&&reads.length===freshCount;i++)await new Promise(resolve=>setTimeout(resolve,10));
 assert.equal(reads.length,freshCount+1,'η παλιά καρτέλα ανανεώνεται στο παρασκήνιο');
 assert.equal(active,1);
 await page.locator('.patient-hero h1').filter({hasText:'Ελένη Νεότερη ενημέρωση'}).waitFor();
 const refreshedCount=reads.length;
 await timedTab('Στοιχεία & ιστορικό');assert.equal(reads.length,refreshedCount,'η φρέσκια καρτέλα δεν ξαναδιαβάζει τον φάκελο');
 // Back/Forward use the same bounded refresh policy and keep paint immediate.
 await page.evaluate(()=>{const previousNow=Date.now.bind(Date);Date.now=()=>previousNow()+31000});
 revision=4;const beforeHistory=reads.length;
 const timedHistory=async(direction,label)=>{
  const elapsed=await page.evaluate(async({direction,label})=>{
   const started=performance.now();history[direction]();
   for(;;){
    await new Promise(resolve=>requestAnimationFrame(resolve));
    const button=[...document.querySelectorAll('nav[aria-label="Καρτέλες φακέλου"] > button')].find(node=>node.textContent.trim()===label);
    if(button?.getAttribute('aria-current')==='page')return performance.now()-started;
    if(performance.now()-started>1000)throw new Error('Η πλοήγηση ιστορικού περιμένει την πλήρη ανάγνωση.');
   }
  },{direction,label});
  assert.ok(elapsed<200,direction+': '+elapsed.toFixed(1)+'ms με εκκρεμή απόκριση 3000ms');
  timings.push({tab:direction+'/'+label,elapsedMs:elapsed});
 };
 await timedHistory('back','Θεραπευτικό πλάνο');
 for(let i=0;i<100&&reads.length===beforeHistory;i++)await new Promise(resolve=>setTimeout(resolve,10));
 assert.equal(reads.length,beforeHistory+1);
 await timedHistory('forward','Στοιχεία & ιστορικό');
 assert.equal(reads.length,beforeHistory+1,'Back και Forward μοιράζονται την εκκρεμή ανανέωση');
 await page.locator('.patient-hero h1').filter({hasText:'Ελένη Ενημέρωση'}).waitFor();
 // A superseded response from another patient must never replace the new chart.
 await page.getByRole('navigation',{name:'Καρτέλες φακέλου'}).getByRole('button',{name:'Σύνοψη',exact:true}).click();
 delay=3000;revision=5;const beforeSwitch=reads.length;
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
 for(let i=0;i<100&&reads.length===beforeSwitch;i++)await new Promise(resolve=>setTimeout(resolve,10));
 assert.equal(reads.length,beforeSwitch+1);
 await page.evaluate(id=>window.dispatchEvent(new CustomEvent('qa-patient-change',{detail:id})),second);
 await page.locator('.patient-hero h1').filter({hasText:'Δανάη Ενημέρωση'}).waitFor();
 await new Promise(resolve=>setTimeout(resolve,3100));
 assert.equal(await page.locator('.patient-hero h1').innerText(),'Δανάη Ενημέρωση');
 assert.ok(aborted>=1,'η παλιά ανάγνωση ακυρώθηκε κατά την αλλαγή ασθενή');
 assert.equal(shells.length,0);assert.deepEqual(mutations,[],'καμία απρόσμενη κλινική εγγραφή');assert.equal(writes,0);
 assert.deepEqual(readPosts,[],'το συγκεντρωτικό στιγμιότυπο αποφεύγει τις παλιές αναγνώσεις υποενοτήτων');assert.deepEqual(unexpectedGets,[],'η προηγούμενη πορεία και η σύνοψη δεν κάνουν κρυφές πρόσθετες αναγνώσεις');assert.deepEqual(errors,[]);
 await page.screenshot({path:resolve(out,'greek-navigation.png'),fullPage:true});
 writeFileSync(resolve(out,'report.json'),JSON.stringify({locale:'el',scenarios:['one initial full read','no shell/full duplicate','passive refresh deduplication','instant tabs during delayed network','fresh tabs do not refetch','stale tab paints immediately and refreshes in background','fresh data reaches same chart','Back/Forward paint immediately and share stale refresh','old-patient response aborted and ignored'],delayedNetworkMs:3000,tabPaintBudgetMs:200,timings,reads,shells:shells.length,writes,readPosts,mutations,aborted,externalConnections:false},null,2));
}finally{await browser.close();await new Promise(resolve=>server.close(resolve))}

