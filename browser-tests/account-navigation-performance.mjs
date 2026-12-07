// GitHub-only, actual account boundary; no external Auth or patient database.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
const out=resolve('test-results/account-navigation-performance');mkdirSync(out,{recursive:true});
await build({entryPoints:['browser-tests/account-navigation-performance-fixture.tsx'],bundle:true,outfile:resolve(out,'fixture.js'),jsx:'automatic',define:{'process.env.NODE_ENV':'"production"','process.env':'{}'},alias:{'@':process.cwd()},loader:{'.module.css':'local-css'},plugins:[{name:'unrelated-shell-fixtures',setup(b){
 b.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'fixture'}));
 b.onResolve({filter:/[/\\]components[/\\]overview[/\\]RecordAssistant(?:\.tsx)?$/},()=>({path:'assistant',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'jsx',resolveDir:process.cwd(),contents:a.path==='assistant'?'export default function Assistant(){return null}':"import {useSyncExternalStore} from 'react';const subscribe=fn=>{window.addEventListener('noima:test:path',fn);return()=>window.removeEventListener('noima:test:path',fn)};export const usePathname=()=>useSyncExternalStore(subscribe,()=>location.pathname);"}));
}}]});
let calls=0,active=0,maxActive=0,delay=600,documents=0;
const first={user_id:'10000000-0000-4000-8000-000000000001',email:'doctor-a@example.invalid',has_password:false,identity:{workspace_id:'30000000-0000-4000-8000-000000000001',full_name:'Γιατρός Α',can_restore:false,can_invite:false}};
let account=first;
const server=createServer(async(req,res)=>{
 res.setHeader('cache-control','no-store');const path=new URL(req.url,'http://fixture').pathname;
 if(path==='/api/pilot'){calls++;active++;maxActive=Math.max(maxActive,active);const value=account;await new Promise(r=>setTimeout(r,delay));active--;res.setHeader('content-type','application/json');return res.end(JSON.stringify(value))}
 if(path==='/fixture.js'){res.setHeader('content-type','text/javascript');return res.end(readFileSync(resolve(out,'fixture.js')))}
 if(path==='/fixture.css'){res.setHeader('content-type','text/css');return res.end(readFileSync(resolve(out,'fixture.css')))}
 res.setHeader('content-type','text/html');res.end('<!doctype html><html lang="el" data-document-id="'+(++documents)+'"><meta charset="utf-8"><div id="root"></div><script src="/fixture.js"></script></html>');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch();
try{
 const context=await browser.newContext();await context.addCookies([{name:'noima-workspace-id',value:first.identity.workspace_id,url:origin}]);await context.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/patients');assert.equal(await page.getByTestId('clinical-content').count(),0,'η κλινική προβολή περιμένει την πρώτη επαλήθευση');
 await page.getByTestId('clinical-content').waitFor();assert.equal(calls,1);
 for(let i=0;i<4;i++){await page.getByRole('button',{name:'Καρτέλα',exact:true}).click();await page.getByRole('button',{name:'Ημερολόγιο',exact:true}).click();await page.getByRole('button',{name:'Μητρώο',exact:true}).click()}
 assert.equal(calls,1,'οι εσωτερικές μεταβάσεις δεν επαναλαμβάνουν την επαλήθευση λογαριασμού');
 const bounded=page.waitForResponse(r=>r.url().endsWith('/api/pilot'));
 await page.evaluate(()=>{const original=Date.now.bind(Date);Date.now=()=>original()+31000});
 await page.getByRole('button',{name:'Καρτέλα',exact:true}).click();
 await (await bounded).finished();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 assert.equal(calls,2,'η ταυτότητα επαληθεύεται ξανά μετά το περιορισμένο διάστημα επαναχρησιμοποίησης');
 await page.evaluate(()=>{sessionStorage.setItem('noima-proposal:previous:section','φανταστική παλιά σημείωση');sessionStorage.setItem('unrelated','keep')});
 account={...first,user_id:'10000000-0000-4000-8000-000000000002',identity:{...first.identity,workspace_id:'30000000-0000-4000-8000-000000000002',full_name:'Γιατρός Β'}};delay=450;
 const oldDocumentId=await page.locator('html').getAttribute('data-document-id');
 await page.evaluate(value=>{document.cookie='noima-workspace-id='+value+'; path=/'},account.identity.workspace_id);
 await page.getByRole('button',{name:'Ημερολόγιο',exact:true}).click();
 await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('pageshow'));document.dispatchEvent(new Event('visibilitychange'))});
 await page.waitForFunction(old=>document.documentElement.dataset.documentId!==old,oldDocumentId);await page.getByTestId('clinical-content').waitFor();
 assert.equal(maxActive,1,'τα ταυτόχρονα συμβάντα ελέγχου συνενώνονται');assert.equal(calls,4,'πρώτη και περιοδική επαλήθευση, έλεγχος αλλαγής λογαριασμού και επαναφόρτωση');
 assert.deepEqual(await page.evaluate(()=>({old:sessionStorage.getItem('noima-proposal:previous:section'),other:sessionStorage.getItem('unrelated'),scope:sessionStorage.getItem('noima-account-scope')})),{old:null,other:'keep',scope:account.user_id+':'+account.identity.workspace_id});
 assert.deepEqual(errors,[]);await page.screenshot({path:resolve(out,'account-scope.png')});
 writeFileSync(resolve(out,'report.json'),JSON.stringify({locale:'el',privateTransitions:12,navigationAccountReads:1,boundedRevalidations:1,maxConcurrentChecks:maxActive,changedAccountRecoveryCleared:true},null,2));
}finally{await browser.close();await new Promise(r=>server.close(r))}
