import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite(),token='a'.repeat(64),actor=randomUUID(),workspace=randomUUID(),other=randomUUID(),otherWorkspace=randomUUID();
const sql=async(q,args=[])=>(await db.query(q,args)).rows;
async function call(who,space,operation,args={},access=token){
 await db.exec('begin;set local role anon;');
 try{const [r]=await sql('select public.preview_clinical_gateway($1,$2,$3,$4,$5) result',[access,who,space,operation,JSON.stringify(args)]);await db.exec('commit');return r.result}
 catch(e){await db.exec('rollback');throw e}
}
before(async()=>{
 await db.exec(`create role anon nologin;create role authenticated nologin;create schema auth;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,aud text,role text,raw_user_meta_data jsonb,raw_app_meta_data jsonb,created_at timestamptz,updated_at timestamptz);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth,public to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;`);
 for(const file of (await readdir('supabase/migrations')).filter(f=>f.endsWith('.sql')).sort())await db.exec(await readFile('supabase/migrations/'+file,'utf8'));
 await db.exec(await readFile('docs/sql/preview-clinical-gateway.sql','utf8'));
 await sql("insert into private.preview_clinical_access(project_ref,token_hash,expires_at) values('hphxfviibhvdpkogpebw',encode(sha256(convert_to($1,'UTF8')),'hex'),now()+interval '1 day')",[token]);
});
after(()=>db.close());
test('ο απομονωμένος gateway απορρίπτει λανθασμένο ή ληγμένο δικαίωμα πριν δημιουργήσει ταυτότητα',async()=>{
 for(const bad of [null,'','b'.repeat(64)])await assert.rejects(call(actor,workspace,'demo_tester_bootstrap',{},bad),/preview_access_denied/);
 await assert.rejects(call(null,workspace,'demo_tester_bootstrap'),/preview_identity_required/);
 assert.equal((await sql('select count(*)::int n from private.pilot_members'))[0].n,0);
 await sql("update private.preview_clinical_access set expires_at=now()-interval '1 minute'");
 await assert.rejects(call(actor,workspace,'demo_tester_bootstrap'),/preview_access_denied/);
 await sql("update private.preview_clinical_access set expires_at=now()+interval '1 day'");
 await assert.rejects(call(actor,workspace,'arbitrary_sql',{query:'delete from demo_patients'}),/preview_operation_unavailable/);
 assert.equal((await sql('select count(*)::int n from private.pilot_members'))[0].n,0);
});
test('ο πραγματικός SQL gateway διατηρεί προαιρετική ενότητα στην ίδια επίσκεψη και καταγράφει τον γιατρό',async()=>{
 await call(actor,workspace,'demo_tester_bootstrap');
 const identity=(await sql('select email,raw_user_meta_data from auth.users where id=$1',[actor]))[0];assert.equal(identity.email,null);assert.deepEqual(identity.raw_user_meta_data,{});
 const args={p_request:randomUUID(),p_first_name:'Μαρία',p_last_name:'Δοκιμή',p_age:34,p_phone:'',p_landline:'',p_contact_phone:'',p_amka:'',p_address:'',p_email:'',p_complaint:''};
 const patient=await call(actor,workspace,'demo_patient_create_retry',args);assert.equal((await call(actor,workspace,'demo_patient_create_retry',args)).id,patient.id);
 const visit=await call(actor,workspace,'demo_visit_create',{p_patient:patient.id,p_type:'follow_up',p_request:randomUUID(),p_appointment:null});
 const custom=await call(actor,workspace,'demo_visit_custom_save',{p_session:visit.id,p_section:'custom:'+randomUUID(),p_title:'Ύπνος',p_content:'Σταθερό ωράριο ύπνου.',p_expected_version:null});
 const read=await call(actor,workspace,'read',{table:'demo_session_sections',filters:[{column:'session_id',operator:'eq',value:visit.id}],orders:[],limit:500,offset:0});assert.equal(read[0].content,'Ύπνος\n\nΣταθερό ωράριο ύπνου.');
 await assert.rejects(call(actor,workspace,'demo_visit_custom_save',{p_session:visit.id,p_section:custom.section_key,p_title:'Ύπνος',p_content:'Παρωχημένη αλλαγή',p_expected_version:0}),/stale_section/);
 const session=(await call(actor,workspace,'read',{table:'demo_sessions',filters:[{column:'id',operator:'eq',value:visit.id}],orders:[],limit:1,offset:0}))[0];
 await call(actor,workspace,'demo_visit_register',{p_session:visit.id,p_expected_version:session.version,p_confirmed:true,p_expected_closure_version:null});
 const addendum=await call(actor,workspace,'demo_addendum_create',{p_session:visit.id,p_request:randomUUID(),p_kind:'addendum',p_reason:'Συμπληρωματική καταγραφή',p_content:'Νεότερη πληροφορία'});assert.equal(addendum.actor_id,actor);assert.notEqual(addendum.actor_id,workspace);
 await call(other,otherWorkspace,'demo_tester_bootstrap');
 assert.deepEqual(await call(other,otherWorkspace,'read',{table:'demo_patients',filters:[],orders:[],limit:500,offset:0}),[]);
 await assert.rejects(call(other,otherWorkspace,'demo_visit_custom_save',{p_session:visit.id,p_section:custom.section_key,p_title:'Ύπνος',p_content:'Ξένη αλλαγή',p_expected_version:custom.version}),/session_unavailable/);
 await assert.rejects(call(actor,otherWorkspace,'demo_tester_bootstrap'),/preview_identity_mismatch/);
 await assert.rejects(call(actor,workspace,'demo_visit_create',{p_tester:otherWorkspace}),/preview_workspace_mismatch/);
 await db.exec('begin;set local role anon;');await assert.rejects(sql('select * from public.demo_patients'),/permission denied/);await db.exec('rollback');
});
