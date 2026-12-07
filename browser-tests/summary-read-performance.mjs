// GitHub Actions only. Actual Greek read components, synthetic verified snapshot.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
const out=resolve('test-results/summary-read-performance');mkdirSync(out,{recursive:true});
await build({entryPoints:['browser-tests/summary-read-performance-fixture.tsx'],bundle:true,format:'esm',outfile:resolve(out,'fixture.js'),jsx:'automatic',define:{'process.env':'{}','process.env.NODE_ENV':'"production"'},alias:{'@':process.cwd()},loader:{'.module.css':'local-css'},plugins:[{name:'navigation',setup(b){
 b.onResolve({filter:/^next\/(link|navigation)$/},a=>({path:a.path,namespace:'navigation'}));
 b.onLoad({filter:/.*/,namespace:'navigation'},a=>({loader:'jsx',resolveDir:process.cwd(),contents:a.path==='next/link'?"import React from 'react';export default function Link({children,...p}){return <a {...p}>{children}</a>}":"export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);export const useRouter=()=>({push:u=>location.assign(u),replace:u=>location.replace(u),refresh:()=>location.reload()});"}));
}}]});
const calls=[];let releaseManual;const manualGate=new Promise(resolve=>releaseManual=resolve);let manualPayload;
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://fixture');res.setHeader('cache-control','no-store');
 if(url.pathname.startsWith('/api/')){
  calls.push({path:url.pathname,method:req.method});
  if(url.pathname==='/api/patients/demo/prior-course'&&req.method==='GET'){assert.equal(url.searchParams.get('tester'),'10000000-0000-4000-8000-000000000001');assert.equal(url.searchParams.get('patient_id'),'20000000-0000-4000-8000-000000000001');res.setHeader('content-type','application/json');return res.end(JSON.stringify({priorCourse:{id:'60000000-0000-4000-8000-000000000001',tester_id:'10000000-0000-4000-8000-000000000001',patient_id:'20000000-0000-4000-8000-000000000001',version:2,period_label:'2024–2025',content:'Προηγούμενη πορεία για Μαρία: σταθερή παρακολούθηση.',created_at:'2026-10-01T10:00:00Z'}}))}
  if(url.pathname==='/api/clinical/summary'&&req.method==='POST'){await manualGate;res.setHeader('content-type','application/json');return res.end(JSON.stringify(manualPayload))}
  // Any duplicate request incurs real delay and fails closed. Ready content
  // must not depend on these redundant endpoints once the workspace owns it.
  await new Promise(resolve=>setTimeout(resolve,3000));res.statusCode=503;res.setHeader('content-type','application/json');return res.end(JSON.stringify({error:'Μη αναμενόμενο επαναλαμβανόμενο αίτημα'}));
 }
 if(url.pathname==='/fixture.js'||url.pathname==='/fixture.css'){res.setHeader('content-type',url.pathname.endsWith('.css')?'text/css':'text/javascript');return res.end(readFileSync(resolve(out,url.pathname.slice(1))))}
 res.setHeader('content-type','text/html');res.end('<!doctype html><html lang="el"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script></html>');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch();
try{
 const context=await browser.newContext({viewport:{width:1440,height:1000}});await context.addCookies([{name:'noima-workspace-id',value:'10000000-0000-4000-8000-000000000001',url:origin}]);
 await context.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
 const page=await context.newPage(),errors=[];page.on('dialog',dialog=>dialog.accept());page.on('pageerror',e=>errors.push(e.message));await page.clock.install();
 await page.goto(origin);await page.getByText('Λόγοι προσέλευσης: Εργάζεται ως εκπαιδευτικός.',{exact:false}).waitFor();await page.locator('[data-summary-brief]').waitFor();
 await page.getByText('Προηγούμενη πορεία για Μαρία: σταθερή παρακολούθηση.',{exact:true}).waitFor();
 const prior=page.getByRole('region',{name:'Προηγούμενη κλινική πορεία',exact:true});
 await prior.getByRole('button',{name:'Επεξεργασία',exact:true}).click();await prior.getByRole('textbox',{name:'Κλινική πορεία',exact:true}).fill('Σημείωση που παραμένει ανοιχτή και δεν πρέπει να χαθεί.');
 assert.equal(calls.length,0,'η έτοιμη σύνοψη και το ιστορικό δεν περιμένουν δεύτερο API');
 for(let i=0;i<5;i++)await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
 await page.clock.runFor(61_000);assert.equal(calls.length,0,'δεν ξεκινά ανεξάρτητο focus ή χρονόμετρο 60 δευτερολέπτων');
 // An explicit refresh owns one network intent even while the parent supplies
 // a newly refreshed snapshot with a DIFFERENT clinical context hash.
 const manualStarted=page.waitForRequest(r=>r.url().includes('/api/clinical/summary')&&r.method()==='POST');
 await page.locator('[data-summary-generate]').click();await manualStarted;
 await page.getByRole('button',{name:'Ενημέρωση φακέλου',exact:true}).click();
 await page.getByText('Λόγοι προσέλευσης: Νεότερη πληροφορία από τον φάκελο.',{exact:false}).waitFor();await page.waitForTimeout(100);
 assert.equal(calls.filter(c=>c.path==='/api/clinical/summary'&&c.method==='POST').length,1);
 assert.equal(await prior.getByRole('textbox',{name:'Κλινική πορεία',exact:true}).inputValue(),'Σημείωση που παραμένει ανοιχτή και δεν πρέπει να χαθεί.');
 await prior.getByText('Υπάρχει νεότερη αποθηκευμένη έκδοση. Το κείμενό σας διατηρήθηκε.',{exact:false}).waitFor();
 manualPayload=await page.evaluate(()=>window.__summaryPerformanceResult);
 manualPayload={...manualPayload,mode:'synthesis',reason:null,card:{...manualPayload.card,synthesized:true},findings:[{key:'verified-manual',origin:'synthesis',label:'Τρέχουσα εικόνα',text:'Η νεότερη επιβεβαιωμένη σύνοψη παραμένει ορατή.',source_ids:[manualPayload.card.sources[0]?.id||'fixture'],attention:false}]};
 releaseManual();await page.getByText('Η νεότερη επιβεβαιωμένη σύνοψη παραμένει ορατή.',{exact:true}).waitFor();assert.equal(calls.length,1);
 await page.getByRole('button',{name:'Άλλος ασθενής',exact:true}).click();await page.getByTestId('patient-name').filter({hasText:'Νίκος'}).waitFor();
 await page.getByText('Λόγοι προσέλευσης: Εργάζεται ως μηχανικός.',{exact:false}).waitFor();
 assert.equal(await page.getByText('Λόγοι προσέλευσης: Νεότερη πληροφορία από τον φάκελο.',{exact:false}).count(),0);
 assert.equal(calls.length,1);assert.equal(await page.getByText('Η νεότερη επιβεβαιωμένη σύνοψη παραμένει ορατή.',{exact:true}).count(),0);
 await page.getByText('Προηγούμενη πορεία για Νίκος: σταθερή παρακολούθηση.',{exact:true}).waitFor();assert.equal(await prior.getByRole('textbox',{name:'Κλινική πορεία',exact:true}).count(),0);
 await page.getByRole('button',{name:'Επιστροφή στον ασθενή',exact:true}).click();
 await prior.getByRole('textbox',{name:'Κλινική πορεία',exact:true}).waitFor();assert.equal(await prior.getByRole('textbox',{name:'Κλινική πορεία',exact:true}).inputValue(),'Σημείωση που παραμένει ανοιχτή και δεν πρέπει να χαθεί.');
 await prior.getByRole('button',{name:'Φόρτωση αποθηκευμένης έκδοσης',exact:true}).click();await prior.getByText('Προηγούμενη πορεία για Μαρία: σταθερή παρακολούθηση.',{exact:true}).waitFor();
 assert.equal(await page.locator('main').getAttribute('data-prior-settled'),'1','η ρητή φόρτωση ενημερώνει και τον ιδιοκτήτη του κοινού στιγμιότυπου');
 assert.equal(calls.filter(c=>c.path==='/api/patients/demo/prior-course'&&c.method==='GET').length,1,'μόνο η ρητή φόρτωση ζητά δεύτερη ανάγνωση');assert.equal(calls.length,2);assert.deepEqual(errors,[]);
 await page.screenshot({path:resolve(out,'greek-managed-summary.png'),fullPage:true});
 writeFileSync(resolve(out,'report.json'),JSON.stringify({locale:'el',duplicateApiRequests:calls.length-2,explicitGenerationRequests:1,explicitPriorReloads:1,delayedEndpointMs:3000,simulatedPassiveIntervalMs:61000,scenarios:['έτοιμη σύνοψη χωρίς δεύτερο αίτημα','focus και χρονόμετρο χωρίς διπλότυπα','ανανέωση φρέσκων απαντήσεων','ένα αίτημα χειροκίνητης σύνοψης κατά την ανανέωση φακέλου','απομόνωση αλλαγής ασθενή','προηγούμενη πορεία χωρίς αρχικό GET','διατήρηση ανοιχτού κειμένου σε νεότερο snapshot','ανάκτηση και ρητή φόρτωση αποθηκευμένης πορείας'],externalConnections:false},null,2));
}finally{await browser.close();await new Promise(r=>server.close(r))}



