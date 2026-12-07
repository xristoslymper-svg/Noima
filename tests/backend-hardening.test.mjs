import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {before,after,test} from 'node:test';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';

// Copy this file to tests/. The timestamped hardening SQL must be included in
// supabase/migrations before CI runs. Only isolated, in-memory PostgreSQL data
// is used; auth.uid/JWT context is emulated exactly as the existing DB suite.
const db=new PGlite();
const users=['91000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000002'];
const workspaces=['92000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000002'];
const sql=async(query,args=[])=>{try{return (await db.query(query,args)).rows}catch(error){throw new Error(error.message)}};
async function asUser(user,run){
 await db.exec('begin;set local role authenticated;');
 await sql("select set_config('request.jwt.claim.sub',$1,true)",[user]);
 try{const result=await run();await db.exec('commit');return result}catch(error){await db.exec('rollback');throw error}
}
async function anonymous(run){
 await db.exec('begin;set local role anon;');
 try{const result=await run();await db.exec('commit');return result}catch(error){await db.exec('rollback');throw error}
}
const createQuery='select * from public.demo_patient_create_retry($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)';
function args(workspace,request,changes={}){
 const p={first:'Μαρία',last:'Δείγμα',age:34,phone:'2100000000',landline:'',contact:'',amka:'',address:'',email:'fictional@example.invalid',complaint:'Συνθετικό δεδομένο ελέγχου',...changes};
 return [workspace,request,p.first,p.last,p.age,p.phone,p.landline,p.contact,p.amka,p.address,p.email,p.complaint];
}
const create=(user,workspace,request,changes={})=>asUser(user,()=>sql(createQuery,args(workspace,request,changes)));

before(async()=>{
 await db.exec("create role anon nologin;create role authenticated nologin;create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth,public to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;");
 for(const name of (await readdir('supabase/migrations')).filter(n=>n.endsWith('.sql')).sort()){
  try{await db.exec(await readFile('supabase/migrations/'+name,'utf8'))}catch(error){throw new Error(name+': '+error.message)}
 }
 await sql('insert into auth.users(id) values($1),($2)',users);
 await sql("insert into private.pilot_members(user_id,workspace_id,full_name) values($1,$2,'Γιατρός Α'),($3,$4,'Γιατρός Β')",[users[0],workspaces[0],users[1],workspaces[1]]);
 assert.notEqual(users[0],workspaces[0]);assert.notEqual(users[1],workspaces[1]);
});
after(async()=>{await db.close()});

test('a committed creation with a lost response retries to the same chart without another insert',async()=>{
 const request=randomUUID();
 // First transaction commits, but the client discards its acknowledgement.
 await create(users[0],workspaces[0],request);
 const [receipt]=await sql('select patient_id from private.demo_patient_creation_requests where tester_id=$1 and request_id=$2',[workspaces[0],request]);
 const [retried]=await create(users[0],workspaces[0],request);
 assert.equal(retried.id,receipt.patient_id);
 assert.equal((await sql('select count(*)::int n from private.demo_patient_creation_requests where tester_id=$1 and request_id=$2',[workspaces[0],request]))[0].n,1);
 assert.equal((await sql('select count(*)::int n from demo_patients where id=$1',[retried.id]))[0].n,1);
 const [audit]=await sql('select actor_id,payload_hash from private.demo_patient_creation_requests where tester_id=$1 and request_id=$2',[workspaces[0],request]);
 assert.equal(audit.actor_id,users[0]);assert.match(audit.payload_hash,/^[0-9a-f]{64}$/);
 const columns=(await sql("select column_name from information_schema.columns where table_schema='private' and table_name='demo_patient_creation_requests'")).map(row=>row.column_name);
 assert.equal(columns.includes('payload'),false,'receipt does not duplicate clinical/demographic text');
});

test('same operation normalizes exactly like existing creation and rejects a changed payload atomically',async()=>{
 const request=randomUUID();
 const [patient]=await create(users[0],workspaces[0],request,{first:' Μαρία ',phone:' 2100000000 '});
 const [retry]=await create(users[0],workspaces[0],request,{first:'Μαρία',phone:'2100000000'});
 assert.equal(retry.id,patient.id);
 const before=(await sql('select count(*)::int n from demo_patients where tester_id=$1',[workspaces[0]]))[0].n;
 await assert.rejects(create(users[0],workspaces[0],request,{phone:'2100000099'}),/patient_request_conflict/);
 assert.equal((await sql('select count(*)::int n from demo_patients where tester_id=$1',[workspaces[0]]))[0].n,before);
 assert.equal((await sql('select phone from demo_patients where id=$1',[patient.id]))[0].phone,'2100000000');
});

test('operation IDs are workspace-scoped and different operations never deduplicate genuine homonyms',async()=>{
 const request=randomUUID();
 const [a]=await create(users[0],workspaces[0],request);
 const [b]=await create(users[1],workspaces[1],request);
 const [homonym]=await create(users[0],workspaces[0],randomUUID());
 assert.notEqual(a.id,b.id);assert.notEqual(a.id,homonym.id);
 assert.equal(a.first_name,homonym.first_name);assert.equal(a.last_name,homonym.last_name);
 assert.equal((await sql('select count(*)::int n from private.demo_patient_creation_requests where request_id=$1',[request]))[0].n,2);
});

test('invalid creation rolls back its receipt and later valid retry can use the same operation',async()=>{
 const request=randomUUID();
 await assert.rejects(create(users[0],workspaces[0],request,{first:''}),/first_name_required/);
 assert.equal((await sql('select count(*)::int n from private.demo_patient_creation_requests where tester_id=$1 and request_id=$2',[workspaces[0],request]))[0].n,0);
 const [valid]=await create(users[0],workspaces[0],request);assert.equal(valid.first_name,'Μαρία');
 await assert.rejects(create(users[0],workspaces[0],null),/invalid_patient_request/);
});

test('retry returns the same canonical record after its details change and never resurrects a deleted record',async()=>{
 const request=randomUUID();const [patient]=await create(users[0],workspaces[0],request);
 await sql("update demo_patients set address='Νεότερη τεκμηριωμένη διεύθυνση' where id=$1",[patient.id]);
 const [retry]=await create(users[0],workspaces[0],request);
 assert.equal(retry.id,patient.id);assert.equal(retry.address,'Νεότερη τεκμηριωμένη διεύθυνση');
 await sql('delete from demo_patients where id=$1',[patient.id]);
 await assert.rejects(create(users[0],workspaces[0],request),/patient_creation_unavailable/);
 assert.equal((await sql('select patient_id from private.demo_patient_creation_requests where tester_id=$1 and request_id=$2',[workspaces[0],request]))[0].patient_id,null);
});

test('creation requires an authenticated workspace owner and receipts cannot be read or spoofed directly',async()=>{
 const request=randomUUID();
 await assert.rejects(anonymous(()=>sql(createQuery,args(workspaces[0],request))),/permission denied/);
 await assert.rejects(asUser('',()=>sql(createQuery,args(workspaces[0],request))),/authentication_required/);
 await assert.rejects(create(users[1],workspaces[0],request),/pilot_not_authorized/);
 await assert.rejects(asUser(users[0],()=>sql('select * from private.demo_patient_creation_requests')),/permission denied/);
 await assert.rejects(asUser(users[0],()=>sql('insert into private.demo_patient_creation_requests(tester_id,request_id,payload_hash,actor_id) values($1,$2,$3,$4)',[workspaces[0],request,'a'.repeat(64),users[1]])),/permission denied/);
 assert.equal((await sql('select count(*)::int n from private.demo_patient_creation_requests where request_id=$1',[request]))[0].n,0);
});

test('each clinician is the actor of approvals, addenda and immutable corrections while workspace remains separate',async()=>{
 for(let i=0;i<users.length;i++){
  const user=users[i],workspace=workspaces[i],other=users[1-i];
  const [patient]=await create(user,workspace,randomUUID());
  const [visit]=await asUser(user,()=>sql("select * from demo_visit_create($1,$2,'initial_assessment',$3,null)",[workspace,patient.id,randomUUID()]));
  const [proposal]=await asUser(user,()=>sql("select * from demo_proposal_create($1,$2,'interview','Αρχική υπαγόρευση',$3,'fixture')",[workspace,visit.id,JSON.stringify({clinical_text:'Εγκεκριμένο κείμενο'})]));
  await assert.rejects(asUser(other,()=>sql("select demo_proposal_approve($1,$2,'Εγκεκριμένο κείμενο','replace',null)",[workspace,proposal.id])),/pilot_not_authorized/);
  const [section]=await asUser(user,()=>sql("select * from demo_proposal_approve($1,$2,'Εγκεκριμένο κείμενο','replace',null)",[workspace,proposal.id]));
  const [approved]=await asUser(user,()=>sql('select approved_by,tester_id from demo_clinical_entries where id=$1',[proposal.id]));
  assert.equal(approved.approved_by,user);assert.equal(approved.tester_id,workspace);
  // Idempotent reapproval leaves the original audit actor/content unchanged.
  const [reapproved]=await asUser(user,()=>sql("select * from demo_proposal_approve($1,$2,'Εγκεκριμένο κείμενο','replace',null)",[workspace,proposal.id]));
  assert.equal(reapproved.id,section.id);assert.equal(reapproved.version,section.version);
  await asUser(user,()=>sql('select demo_visit_register($1,$2,(select version from demo_sessions where id=$2),true,null)',[workspace,visit.id]));
  const addendumId=randomUUID();
  const addendumArgs=[workspace,visit.id,addendumId,'addendum','Συμπληρωματική καταγραφή','Νεότερη πληροφορία'];
  await assert.rejects(asUser(other,()=>sql('select demo_addendum_create($1,$2,$3,$4,$5,$6)',addendumArgs)),/pilot_not_authorized/);
  const [addendum]=await asUser(user,()=>sql('select * from demo_addendum_create($1,$2,$3,$4,$5,$6)',addendumArgs));
  assert.equal(addendum.actor_id,user);assert.equal(addendum.tester_id,workspace);
  const [again]=await asUser(user,()=>sql('select * from demo_addendum_create($1,$2,$3,$4,$5,$6)',addendumArgs));assert.deepEqual(again,addendum);
  const correctionId=randomUUID(),patch={interview:{before:'Εγκεκριμένο κείμενο',after:'Διορθωμένο κείμενο'}};
  const correctionArgs=[workspace,visit.id,correctionId,'Τεκμηριωμένη διόρθωση',JSON.stringify(patch),0];
  await assert.rejects(asUser(other,()=>sql('select demo_session_correction_create_v2($1,$2,$3,$4,$5,$6)',correctionArgs)),/pilot_not_authorized/);
  const [correction]=await asUser(user,()=>sql('select * from demo_session_correction_create_v2($1,$2,$3,$4,$5,$6)',correctionArgs));
  assert.equal(correction.actor_id,user);assert.equal(correction.tester_id,workspace);
  const [retried]=await asUser(user,()=>sql('select * from demo_session_correction_create_v2($1,$2,$3,$4,$5,$6)',correctionArgs));assert.deepEqual(retried,correction);
  assert.equal((await asUser(user,()=>sql('select content from demo_session_sections where id=$1',[section.id])))[0].content,'Εγκεκριμένο κείμενο');
  await assert.rejects(sql("update demo_session_corrections set reason='rewrite' where id=$1",[correction.id]),/immutable_record/);
  await assert.rejects(sql("update demo_session_addenda set content='rewrite' where id=$1",[addendum.id]),/immutable_record/);
 }
});

test('ordinary roles cannot call the privileged actor implementations directly',async()=>{
 for(const signature of [
  'private.pilot_impl_demo_proposal_approve(uuid,uuid,text,text,integer)',
  'private.pilot_impl_demo_addendum_create(uuid,uuid,uuid,text,text,text)',
  'private.pilot_impl_demo_session_correction_create(uuid,uuid,uuid,text,jsonb)',
 ])for(const role of ['anon','authenticated']){
  const [row]=await sql('select has_function_privilege($1,$2,\'EXECUTE\') allowed',[role,signature]);assert.equal(row.allowed,false);
 }
});

test('legacy privileged maintenance fixtures preserve existing actor fallback without rewriting historical rows',async()=>{
 const tester=randomUUID();await sql('select demo_tester_bootstrap($1)',[tester]);
 const [patient]=await sql("select * from demo_patient_create_v2($1,'Συνθετική συντήρηση')",[tester]);
 const [visit]=await sql("select * from demo_visit_create($1,$2,'initial_assessment',$3,null)",[tester,patient.id,randomUUID()]);
 const [proposal]=await sql("select * from demo_proposal_create($1,$2,'interview','Αρχικό κείμενο',$3,'fixture')",[tester,visit.id,JSON.stringify({clinical_text:'Συντήρηση'})]);
 await sql("select demo_proposal_approve($1,$2,'Συντήρηση','replace',null)",[tester,proposal.id]);
 assert.equal((await sql('select approved_by from demo_clinical_entries where id=$1',[proposal.id]))[0].approved_by,tester);
});
