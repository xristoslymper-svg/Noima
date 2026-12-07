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

test('οι φιλτραρισμένες αναγνώσεις επιστρέφουν μόνο τις ζητούμενες στήλες του σωστού χώρου',async()=>{
 const make=first=>call(actor,workspace,'demo_patient_create_retry',{p_request:randomUUID(),p_first_name:first,p_last_name:'Προβολή',p_age:null,p_phone:'',p_landline:'',p_contact_phone:'',p_amka:'',p_address:'',p_email:'',p_complaint:''});
 const a=await make('Άννα'),b=await make('Βασίλης');
 await sql("update public.demo_patients set created_at=case id when $1::uuid then '2026-01-01T10:00:00Z'::timestamptz else '2026-02-01T10:00:00Z'::timestamptz end where id in ($1,$2)",[a.id,b.id]);
 const read={table:'demo_patients',filters:[{column:'id',operator:'eq',value:a.id}],orders:[{column:'created_at',direction:'desc'}],projection:['id','first_name'],limit:10,offset:0};
 assert.deepEqual(await call(actor,workspace,'read',read),[{id:a.id,first_name:'Άννα'}]);
 assert.deepEqual(await call(other,otherWorkspace,'read',read),[]);
 const recent=await call(actor,workspace,'read',{...read,filters:[{column:'created_at',operator:'gte',value:'2026-02-01T00:00:00+02:00'}],projection:['id']});
 assert.ok(recent.some(x=>x.id===b.id));assert.ok(!recent.some(x=>x.id===a.id));
 const chronological=await call(actor,workspace,'read',{...read,filters:[{column:'created_at',operator:'lt',value:'2026-03-01T00:00:00Z'}],projection:['id'],limit:1});
 assert.deepEqual(chronological,[{id:b.id}]);
});
test('οι προβολές και τα φίλτρα απορρίπτουν μη επιτρεπόμενα ονόματα χωρίς επέκταση πρόσβασης',async()=>{
 const read={table:'demo_patients',filters:[],orders:[],limit:10,offset:0};
 for(const projection of [[],['id;delete from demo_patients'],['token_hash'],['*'],['id',null]])await assert.rejects(call(actor,workspace,'read',{...read,projection}),/invalid_preview_projection/);
 for(const filters of [[{column:'tester_id',operator:'eq',value:otherWorkspace}],[{column:'id;select',operator:'eq',value:actor}],[{column:'id',operator:'lt',value:actor}],[{column:'id',operator:'eq',value:"');delete from demo_patients;--"}]])await assert.rejects(call(actor,workspace,'read',{...read,filters}));
 await assert.rejects(call(actor,workspace,'read',{...read,table:'auth.users'}),/preview_operation_unavailable/);
 await assert.rejects(call(actor,workspace,'read',{...read,orders:[{column:'id;select',direction:'asc'}]}),/invalid_preview_order/);
 await assert.rejects(call(actor,workspace,'read',{...read,orders:[{column:'id',direction:'desc;select'}]}),/invalid_preview_order/);
 await assert.rejects(call(actor,workspace,'read',{...read,filters:[{column:'session_id',operator:'eq',value:actor}]}),/invalid_preview_filter/);
 assert.ok((await call(actor,workspace,'read',read)).length>=3);
});
test('η γρήγορη ανάγνωση δεν επανενεργοποιεί απενεργοποιημένη ταυτότητα ούτε αλλάζει χώρο',async()=>{
 await sql('update private.pilot_members set active=false where user_id=$1',[actor]);
 try{await assert.rejects(call(actor,workspace,'read',{table:'demo_patients',filters:[],orders:[],limit:10,offset:0}),/preview_identity_mismatch/)}
 finally{await sql('update private.pilot_members set active=true where user_id=$1',[actor])}
 await assert.rejects(call(actor,otherWorkspace,'read',{table:'demo_patients',filters:[],orders:[],limit:10,offset:0}),/preview_identity_mismatch/);
 assert.equal((await sql('select workspace_id from private.pilot_members where user_id=$1',[actor]))[0].workspace_id,workspace);
});
test('οι πρόσθετες αναγνώσεις σύνοψης κρατούν τον επαληθευμένο χώρο και τον σωστό ασθενή',async()=>{
 const patient=(await call(actor,workspace,'read',{table:'demo_patients',filters:[],orders:[],limit:1,offset:0}))[0];
 assert.equal(await call(actor,workspace,'demo_prior_course_get',{p_patient:patient.id}),null);
 assert.deepEqual(await call(actor,workspace,'demo_intake_list',{p_patient:patient.id}),[]);
 await assert.rejects(call(other,otherWorkspace,'demo_prior_course_get',{p_patient:patient.id}),/patient_not_found/);
 assert.deepEqual(await call(other,otherWorkspace,'demo_intake_list',{p_patient:patient.id}),[]);
});
test('η ενιαία φόρτωση φακέλου διατηρεί ακριβώς τις υπάρχουσες ενότητες και τη σειρά τους',async()=>{
const patient=(await call(actor,workspace,'read',{table:'demo_patients',filters:[],orders:[],limit:5000,offset:0})).find(p=>p.first_name==='Μαρία'),on='2026-12-07';
 const read=(table,orders=[],projection)=>call(actor,workspace,'read',{table,filters:[{column:'patient_id',operator:'eq',value:patient.id}],orders:orders.map(([column,direction])=>({column,direction})),limit:5000,offset:0,...(projection?{projection}:{})});
 const [sessions,sections,risks,history,medications,medicationEvents,medicationSideEffects,proposals,addenda,corrections,appointments,medicationRevisions,assessments,contextRevisions]=[
  await read('demo_sessions',[['started_at','desc']]),await read('demo_session_sections',[['updated_at','desc']]),await read('demo_risk_assessments',[['updated_at','desc']]),await read('demo_patient_history'),
  await call(actor,workspace,'demo_medications_at',{p_patient:patient.id,p_on:on}),await read('demo_medication_events',[['effective_on','desc'],['created_at','desc']]),await read('demo_medication_side_effects',[['noted_on','desc'],['created_at','desc']]),
  await read('demo_clinical_entries',[['created_at','desc']]),await read('demo_session_addenda',[['created_at','asc']]),await read('demo_session_corrections',[['created_at','asc']]),
  await read('demo_calendar_events',[['scheduled_start','asc']],['id','session_id','appointment_type','scheduled_start','scheduled_end','status']),
  await call(actor,workspace,'demo_medication_revisions_for_patient',{p_patient:patient.id}),await call(actor,workspace,'demo_assessment_list',{p_patient:patient.id}),await call(actor,workspace,'demo_context_revisions',{p_patient:patient.id}),
 ];
 const bundle=await call(actor,workspace,'demo_patient_bundle_get',{p_patient:patient.id,p_on:on});
 assert.deepEqual(bundle,{clinical_day:on,patient,sessions,sections,risks,history:history[0]||null,medications,medicationEvents,medicationSideEffects,proposals,addenda,corrections,appointments,medicationRevisions,assessments,contextRevisions});
 assert.ok(bundle.sections.some(s=>s.section_key.startsWith('custom:')&&s.content.includes('Σταθερό ωράριο')));
 assert.ok(bundle.addenda.some(a=>a.actor_id===actor));
});
test('η ενιαία φόρτωση φακέλου απαιτεί πραγματική ταυτότητα και σωστή ιδιοκτησία',async()=>{
 const patient=(await call(actor,workspace,'read',{table:'demo_patients',filters:[],orders:[],limit:1,offset:0}))[0];
 await assert.rejects(call(other,otherWorkspace,'demo_patient_bundle_get',{p_patient:patient.id,p_on:'2026-12-07'}),/patient_not_found/);
 await assert.rejects(call(actor,workspace,'demo_patient_bundle_get',{p_tester:otherWorkspace,p_patient:patient.id,p_on:'2026-12-07'}),/preview_workspace_mismatch/);
 await assert.rejects(call(actor,workspace,'demo_patient_bundle_get',{p_patient:patient.id,p_on:null}),/invalid_clinical_day/);
 await db.exec('begin;set local role anon;');await assert.rejects(sql('select public.demo_patient_bundle_get($1,$2,$3)',[workspace,patient.id,'2026-12-07']),/permission denied/);await db.exec('rollback');
 await db.exec('begin;set local role authenticated;');await assert.rejects(sql('select public.demo_patient_bundle_get($1,$2,$3)',[workspace,patient.id,'2026-12-07']),/pilot_not_authorized/);await db.exec('rollback');
});



test('η επισκόπηση διαβάζει μόνο τον επαληθευμένο χώρο χωρίς μεταβολές',async()=>{
 const count=async()=>(await sql('select (select count(*) from public.demo_patients)::int patients,(select count(*) from public.demo_sessions)::int sessions,(select count(*) from private.pilot_members)::int members'))[0];
 const before=await count();
 const overview=await call(actor,workspace,'demo_overview_state');
 for(const field of ['events','tasks','psychometrics','intakes'])assert.ok(Array.isArray(overview[field]));
 assert.deepEqual(await count(),before);
 await assert.rejects(call(actor,workspace,'demo_overview_state',{p_tester:otherWorkspace}),/preview_workspace_mismatch/);
 await assert.rejects(call(actor,otherWorkspace,'demo_overview_state'),/preview_identity_mismatch/);
});
