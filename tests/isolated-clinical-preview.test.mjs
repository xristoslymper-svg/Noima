import test from 'node:test';
import assert from 'node:assert/strict';
import {isolatedClinicalRequest,isolatedPreviewRequired,previewOperation} from '../lib/pilot/isolated-clinical-preview.ts';
const actor='10000000-0000-4000-8000-000000000001',workspace='20000000-0000-4000-8000-000000000001';
const scope={actorId:actor,workspace};
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'codex/clinical-persistence-hardening',NOIMA_ISOLATED_CLINICAL_PREVIEW:'true',NOIMA_PREVIEW_SUPABASE_URL:'https://hphxfviibhvdpkogpebw.supabase.co',NOIMA_PREVIEW_SUPABASE_PUBLISHABLE_KEY:'fixture-publishable',NOIMA_PREVIEW_CLINICAL_ACCESS_TOKEN:'a'.repeat(64)};
test('το απομονωμένο preview αποτυγχάνει κλειστά χωρίς ρυθμίσεις, ταυτότητα ή ασφαλή προορισμό',async()=>{
 let writes=0;const deny=async()=>{writes++;throw new Error('Δεν πρέπει να γίνει κλήση')};
 for(const patch of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'main'},{NOIMA_ISOLATED_CLINICAL_PREVIEW:undefined},{NOIMA_PREVIEW_SUPABASE_URL:undefined},{NOIMA_PREVIEW_SUPABASE_URL:'https://mgpnaxaquzeoomxdzhic.supabase.co'},{NOIMA_PREVIEW_SUPABASE_URL:'https://yncfbugkneywrwotuyls.supabase.co'},{NOIMA_PREVIEW_SUPABASE_URL:'https://hphxfviibhvdpkogpebw.supabase.co.attacker.invalid'},{NOIMA_PREVIEW_CLINICAL_ACCESS_TOKEN:''}])await assert.rejects(isolatedClinicalRequest('demo_patients',{},scope,{...env,...patch},deny),/isolated_preview/);
 await assert.rejects(isolatedClinicalRequest('demo_patients',{},undefined,env,deny),/identity_required/);assert.equal(writes,0);
 assert.equal(isolatedPreviewRequired({...env,NOIMA_ISOLATED_CLINICAL_PREVIEW:undefined}),true);
});
test('ο προσαρμογέας στέλνει μόνο την επαληθευμένη ταυτότητα στον συγκεκριμένο απομονωμένο προορισμό',async()=>{
 let captured;const fake=async(url,init)=>{captured={url,init,body:JSON.parse(init.body)};return Response.json([{id:'ασθενής'}])};
 const result=await isolatedClinicalRequest('demo_patients?select=id,first_name&tester_id=eq.'+workspace+'&order=created_at.desc',{headers:{Authorization:'Bearer μην-προωθηθεί'}},scope,env,fake);
 assert.deepEqual(result,[{id:'ασθενής'}]);assert.equal(captured.url,env.NOIMA_PREVIEW_SUPABASE_URL+'/rest/v1/rpc/preview_clinical_gateway');
 assert.equal(captured.body.p_actor,actor);assert.equal(captured.body.p_workspace,workspace);assert.equal(captured.body.p_operation,'read');
 assert.equal(captured.init.headers.Authorization,undefined);assert.equal(captured.init.cache,'no-store');
 assert.equal(captured.body.p_args.table,'demo_patients');assert.deepEqual(captured.body.p_args.filters,[]);assert.deepEqual(captured.body.p_args.projection,['id','first_name']);
});
test('ο προσαρμογέας απορρίπτει ξένο χώρο, αυθαίρετη SQL και μη επιτρεπόμενες ενέργειες',()=>{
 const post=body=>({method:'POST',body:JSON.stringify(body)});
 for(const path of ['https://prod.invalid/x','/demo_patients','rpc/pilot_reset_workspace','rpc/preview_clinical_gateway','auth.users?select=*','demo_patients?or=(id.eq.x)','demo_patients?order=id.desc;delete'])assert.throws(()=>previewOperation(path,post({}),workspace));
 assert.throws(()=>previewOperation('rpc/demo_patient_create_retry',post({p_tester:actor}),workspace),/workspace_mismatch/);
 assert.throws(()=>previewOperation('rpc/demo_patient_create_retry',post({p_actor:actor}),workspace),/invalid_preview_arguments/);
 assert.throws(()=>previewOperation('demo_patients?tester_id=eq.'+actor,{},workspace),/workspace_mismatch/);
});

test('η προβολή περιορίζει το περιεχόμενο χωρίς να δέχεται εκφράσεις SQL',()=>{
 const path='demo_patients?tester_id=eq.'+workspace;
 assert.deepEqual(previewOperation(path+'&select=id,first_name,id',{},workspace).args.projection,['id','first_name']);
 assert.equal(previewOperation(path+'&select=*',{},workspace).args.projection,undefined);
 for(const select of ['id,*','id,,first_name','id;delete','id.name','id:secret','count()',''])assert.throws(()=>previewOperation(path+'&select='+encodeURIComponent(select),{},workspace),/invalid_preview_projection/);
 for(const name of ['demo_prior_course_get','demo_intake_list'])assert.equal(previewOperation('rpc/'+name,{method:'POST',body:JSON.stringify({p_tester:workspace,p_patient:actor})},workspace).operation,name);
});


test('η επισκόπηση περνά από τον ίδιο απομονωμένο προσαρμογέα χωρίς εμπιστοσύνη σε ταυτότητα browser',()=>{
 assert.deepEqual(previewOperation('rpc/demo_overview_state',{method:'POST',body:'{}'},workspace),{operation:'demo_overview_state',args:{p_tester:workspace}});
 assert.throws(()=>previewOperation('rpc/demo_overview_state',{method:'POST',body:JSON.stringify({p_tester:actor})},workspace),/preview_workspace_mismatch/);
 assert.throws(()=>previewOperation('rpc/demo_overview_state',{method:'POST',body:JSON.stringify({p_actor:actor})},workspace),/invalid_preview_arguments/);
});
