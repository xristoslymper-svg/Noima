import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import pg from 'pg';

// GitHub PostgreSQL service only. Never accepts a hosted/project database URL.
const target=new URL(process.env.HARDENING_TEST_DATABASE_URL||'');
if(!['127.0.0.1','localhost','[::1]'].includes(target.hostname)||target.pathname!=='/backend_hardening_fixture')throw new Error('isolated_fixture_database_required');
const pool=new pg.Pool({connectionString:target.href,max:24}),admin=await pool.connect();
const token='a'.repeat(64),actor=randomUUID(),workspace=randomUUID();
const selectArgs={table:'demo_patients',filters:[],orders:[],projection:['id','first_name'],limit:5000,offset:0};
const query='select public.preview_clinical_gateway($1,$2,$3,$4,$5::jsonb) result';
async function invokeOn(client,who,space,operation,args={}){
 return (await client.query(query,[token,who,space,operation,JSON.stringify(args)])).rows[0].result;
}
async function call(who,space,operation,args={}){
 const client=await pool.connect();
 try{await client.query('begin');await client.query('set local role anon');await client.query("set local statement_timeout='2s'");const result=await invokeOn(client,who,space,operation,args);await client.query('commit');return result}
 catch(e){await client.query('rollback');throw e}
 finally{client.release()}
}
const results=[];
try{
 // This can follow backend-hardening-concurrency.mjs on the same disposable
 // service, or initialize a fresh service when run by itself.
 if(!(await admin.query("select to_regclass('public.demo_patients') present")).rows[0].present){
  await admin.query("create role anon nologin;create role authenticated nologin;create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth,public to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;");
  for(const name of (await readdir('supabase/migrations')).filter(n=>n.endsWith('.sql')).sort())await admin.query(await readFile('supabase/migrations/'+name,'utf8'));
 }
 await admin.query("alter table auth.users add column if not exists aud text,add column if not exists role text,add column if not exists raw_user_meta_data jsonb,add column if not exists raw_app_meta_data jsonb,add column if not exists created_at timestamptz,add column if not exists updated_at timestamptz");
 await admin.query(await readFile('docs/sql/preview-clinical-gateway.sql','utf8'));
 await admin.query("insert into private.preview_clinical_access(id,project_ref,token_hash,expires_at) values(true,'hphxfviibhvdpkogpebw',encode(sha256(convert_to($1,'UTF8')),'hex'),now()+interval '1 day') on conflict(id) do update set token_hash=excluded.token_hash,expires_at=excluded.expires_at",[token]);

 // Twelve simultaneous first requests still provision one immutable mapping.
 const first=await Promise.all(Array.from({length:12},()=>call(actor,workspace,'read',selectArgs)));
 assert.ok(first.every(row=>Array.isArray(row)&&row.length===0));
 assert.equal((await admin.query('select count(*)::int n from auth.users where id=$1',[actor])).rows[0].n,1);
 assert.equal((await admin.query('select count(*)::int n from private.pilot_members where user_id=$1 and workspace_id=$2',[actor,workspace])).rows[0].n,1);
 results.push({check:'ταυτόχρονη πρώτη πρόσβαση',passed:true,requests:12});

 // An existing doctor's read transaction stays open. Under the old gateway it
 // held the actor advisory lock, so EVERY other read waited until COMMIT. The
 // new reads must all finish while this transaction is STILL OPEN, under a
 // server-side timeout. This proves overlap, not just faster wall-clock luck.
 const blocker=await pool.connect();
 try{
  await blocker.query('begin');await blocker.query('set local role anon');
  await invokeOn(blocker,actor,workspace,'read',selectArgs);
  const started=performance.now();
  const parallel=await Promise.all(Array.from({length:14},()=>call(actor,workspace,'read',selectArgs)));
  assert.ok(parallel.every(row=>Array.isArray(row)));
  results.push({check:'παράλληλες αναγνώσεις χωρίς αναμονή ίδιας ταυτότητας',passed:true,requests:14,elapsedMs:Math.round(performance.now()-started)});
 }finally{await blocker.query('rollback');blocker.release()}

 // Even an unrelated holder of the old provisioning lock cannot delay the
 // already-provisioned read path.
 await admin.query('begin');await admin.query('select pg_advisory_xact_lock(hashtextextended($1,14499))',[actor]);
 try{assert.deepEqual(await call(actor,workspace,'read',selectArgs),[])}
 finally{await admin.query('rollback')}
 results.push({check:'η έτοιμη ταυτότητα δεν ξαναπαίρνει κλείδωμα αρχικοποίησης',passed:true});

 // Concurrent first requests with conflicting workspace IDs can establish one
 // mapping only. The losing workspace never rebinds the actor.
 const contested=randomUUID(),a=randomUUID(),b=randomUUID();
 const race=await Promise.allSettled([call(contested,a,'read',selectArgs),call(contested,b,'read',selectArgs)]);
 assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(race.filter(x=>x.status==='rejected'&&/preview_identity_mismatch/.test(x.reason.message)).length,1);
 const mapping=(await admin.query('select workspace_id from private.pilot_members where user_id=$1',[contested])).rows[0].workspace_id;
 assert.ok([a,b].includes(mapping));
 await assert.rejects(call(contested,mapping===a?b:a,'read',selectArgs),/preview_identity_mismatch/);
 results.push({check:'σύγκρουση πρώτης πρόσβασης διαφορετικών χώρων',passed:true});

 // A batch chart request stays independent of the provisioning lock too.
 const args={p_request:randomUUID(),p_first_name:'Άννα',p_last_name:'Παράδειγμα',p_age:34,p_phone:'',p_landline:'',p_contact_phone:'',p_amka:'',p_address:'',p_email:'',p_complaint:''};
 const patient=await call(actor,workspace,'demo_patient_create_retry',args);
 const visit=await call(actor,workspace,'demo_visit_create',{p_patient:patient.id,p_type:'follow_up',p_request:randomUUID(),p_appointment:null});
 await call(actor,workspace,'demo_visit_custom_save',{p_session:visit.id,p_section:'custom:'+randomUUID(),p_title:'Ύπνος',p_content:'Σταθερός ύπνος.',p_expected_version:null});
 await admin.query('begin');await admin.query('select pg_advisory_xact_lock(hashtextextended($1,14499))',[actor]);
 try{
  const bundle=await call(actor,workspace,'demo_patient_bundle_get',{p_patient:patient.id,p_on:'2026-12-07'});
  assert.equal(bundle.patient.id,patient.id);assert.equal(bundle.sessions[0].id,visit.id);
  assert.ok(bundle.sections.some(s=>s.content==='Ύπνος\n\nΣταθερός ύπνος.'));
 }finally{await admin.query('rollback')}
 results.push({check:'ενιαία φόρτωση της ίδιας επίσκεψης χωρίς κλείδωμα',passed:true});

 // Scale only inside this disposable GitHub service: 500 more visits and
 // short notes for the SAME existing patient, using bound fixture values.
 const beforeScale=await call(actor,workspace,'demo_patient_bundle_get',{p_patient:patient.id,p_on:'2026-12-07'});
 assert.equal(beforeScale.sessions.length,1);
 const visitIds=Array.from({length:500},()=>randomUUID());
 const seeded=await admin.query("insert into public.demo_sessions(id,tester_id,patient_id,session_type,status,started_at) select x.id,$2::uuid,$3::uuid,'follow_up','draft',$4::timestamptz-x.n*interval '1 day' from unnest($1::uuid[]) with ordinality as x(id,n) returning id",[visitIds,workspace,patient.id,'2026-12-07T18:00:00Z']);
 assert.equal(seeded.rowCount,500);
 const note='Παρακολούθηση πορείας. Σταθερή λειτουργικότητα και ύπνος.';
 await admin.query("insert into public.demo_session_sections(tester_id,patient_id,session_id,section_key,content) select $2::uuid,$3::uuid,x.id,'interview',$4::text from unnest($1::uuid[]) as x(id)",[visitIds,workspace,patient.id,note]);
 const scaleStarted=performance.now();
 const scaled=await call(actor,workspace,'demo_patient_bundle_get',{p_patient:patient.id,p_on:'2026-12-07'});
 const scaleElapsedMs=Math.round(performance.now()-scaleStarted);
 assert.equal(scaled.patient.id,patient.id);assert.equal(scaled.sessions.length,501);
 assert.equal(new Set(scaled.sessions.map(s=>s.id)).size,501);
 assert.ok(scaled.sessions.every(s=>s.patient_id===patient.id&&s.tester_id===workspace));
 assert.equal(scaled.sections.length,beforeScale.sections.length+500);
 assert.ok(scaled.sections.every(s=>s.patient_id===patient.id&&s.tester_id===workspace));
 const scaledSections=new Map(scaled.sections.map(s=>[s.session_id,s]));
 assert.ok(visitIds.every(id=>scaledSections.get(id)?.section_key==='interview'&&scaledSections.get(id)?.content===note));
 assert.ok(beforeScale.sections.every(previous=>scaled.sections.some(current=>current.id===previous.id&&current.content===previous.content)));
 assert.ok(scaleElapsedMs<2000,'η ενιαία ανάγνωση των 501 επισκέψεων υπερβαίνει το όριο της απομονωμένης βάσης');
 results.push({check:'ενιαία ανάγνωση 501 επισκέψεων του ίδιου ασθενή',passed:true,visits:scaled.sessions.length,sections:scaled.sections.length,elapsedMs:scaleElapsedMs,payloadBytes:Buffer.byteLength(JSON.stringify(scaled),'utf8')});

 // Seed all three overview datasets in two separate workspaces. These are
 // disposable, bound fixtures; the typed read itself must not mutate any row.
 const overviewOtherActor=randomUUID(),overviewOtherWorkspace=randomUUID();
 await call(overviewOtherActor,overviewOtherWorkspace,'demo_tester_bootstrap');
 const overviewOtherPatient=await call(overviewOtherActor,overviewOtherWorkspace,'demo_patient_create_retry',{...args,p_request:randomUUID(),p_first_name:'Γιάννης'});
 const ownEvent=randomUUID(),foreignEvent=randomUUID(),ownAssessment=randomUUID(),foreignAssessment=randomUUID();
 await admin.query("insert into public.demo_calendar_events(id,tester_id,patient_id,patient_name,scheduled_start,scheduled_end) values($1::uuid,$2::uuid,$3::uuid,$4::text,$5::timestamptz,$6::timestamptz),($7::uuid,$8::uuid,$9::uuid,$10::text,$11::timestamptz,$12::timestamptz)",[ownEvent,workspace,patient.id,'Άννα Παράδειγμα','2026-12-07T17:00:00Z','2026-12-07T17:45:00Z',foreignEvent,overviewOtherWorkspace,overviewOtherPatient.id,'Γιάννης Παράδειγμα','2026-12-07T19:00:00Z','2026-12-07T19:45:00Z']);
 async function seedTask(who,space,pid,title){
  await admin.query('begin');await admin.query('set local role authenticated');await admin.query("select set_config('request.jwt.claim.sub',$1,true)",[who]);
  try{const task=(await admin.query('select to_jsonb(x) task from public.demo_task_create(p_tester=>$1::uuid,p_title=>$2::text,p_patient=>$3::uuid,p_due_at=>$4::timestamptz) x',[space,title,pid,'2026-12-08T10:00:00Z'])).rows[0].task;await admin.query('commit');return task}
  catch(error){await admin.query('rollback');throw error}
 }
 const ownTask=await seedTask(actor,workspace,patient.id,'Έλεγχος δικής μου καταγραφής');
 const foreignTask=await seedTask(overviewOtherActor,overviewOtherWorkspace,overviewOtherPatient.id,'Έλεγχος άλλου χώρου');
 await admin.query("insert into private.demo_assessments(id,tester_id,patient_id,instrument,token_hash,status,expires_at,completed_at,answers,score) values($1::uuid,$2::uuid,$3::uuid,'PHQ-9',encode(sha256(convert_to($4::text,'UTF8')),'hex'),'completed',$5::timestamptz,$6::timestamptz,$7::jsonb,0),($8::uuid,$9::uuid,$10::uuid,'PHQ-9',encode(sha256(convert_to($11::text,'UTF8')),'hex'),'completed',$5::timestamptz,$6::timestamptz,$7::jsonb,0)",[ownAssessment,workspace,patient.id,randomUUID(),'2026-12-20T00:00:00Z','2026-12-07T10:00:00Z',JSON.stringify(Array(9).fill(0)),foreignAssessment,overviewOtherWorkspace,overviewOtherPatient.id,randomUUID()]);
 const fingerprint=async()=>(
  await admin.query("select md5(jsonb_build_object('events',(select jsonb_agg(to_jsonb(x) order by x.id) from public.demo_calendar_events x),'tasks',(select jsonb_agg(to_jsonb(x) order by x.id) from public.demo_tasks x),'assessments',(select jsonb_agg(to_jsonb(x) order by x.id) from private.demo_assessments x),'patients',(select jsonb_agg(to_jsonb(x) order by x.id) from public.demo_patients x),'sections',(select jsonb_agg(to_jsonb(x) order by x.id) from public.demo_session_sections x),'users',(select jsonb_agg(to_jsonb(x) order by x.id) from auth.users x),'members',(select jsonb_agg(to_jsonb(x) order by x.user_id) from private.pilot_members x),'audit',(select jsonb_agg(to_jsonb(x) order by x.id) from public.demo_calendar_audit x))::text) fingerprint")
 ).rows[0].fingerprint;
 const overviewBefore=await fingerprint();
 const [ownOverview,foreignOverview]=await Promise.all([call(actor,workspace,'demo_overview_state'),call(overviewOtherActor,overviewOtherWorkspace,'demo_overview_state')]);
 for(const value of [ownOverview,foreignOverview])for(const field of ['events','tasks','psychometrics'])assert.ok(Array.isArray(value[field]));
 assert.deepEqual(ownOverview.events.map(x=>x.id),[ownEvent]);assert.deepEqual(foreignOverview.events.map(x=>x.id),[foreignEvent]);
 assert.deepEqual(ownOverview.tasks.map(x=>x.id),[ownTask.id]);assert.deepEqual(foreignOverview.tasks.map(x=>x.id),[foreignTask.id]);
 assert.deepEqual(ownOverview.psychometrics.map(x=>x.id),[ownAssessment]);assert.deepEqual(foreignOverview.psychometrics.map(x=>x.id),[foreignAssessment]);
 assert.ok(ownOverview.psychometrics.every(x=>x.patient_id===patient.id&&!Object.hasOwn(x,'token_hash')&&!Object.hasOwn(x,'answers')));
 assert.ok(foreignOverview.psychometrics.every(x=>x.patient_id===overviewOtherPatient.id&&!Object.hasOwn(x,'token_hash')&&!Object.hasOwn(x,'answers')));
 await assert.rejects(call(actor,workspace,'demo_overview_state',{p_tester:overviewOtherWorkspace}),/preview_workspace_mismatch/);
 assert.equal(await fingerprint(),overviewBefore,'η ανάγνωση επισκόπησης δεν πρέπει να αλλάζει δεδομένα ή ταυτότητες');
 results.push({check:'επισκόπηση μόνο του σωστού χώρου χωρίς μεταβολές δεδομένων',passed:true,workspaces:2,datasets:['events','tasks','psychometrics'],rowsUnchanged:true});

 await mkdir('test-results/performance',{recursive:true});await writeFile('test-results/performance/gateway-concurrency.json',JSON.stringify({locale:'el',database:'loopback disposable service',results},null,2));
 console.log(JSON.stringify({locale:'el',results}));
}finally{await admin.query('rollback');admin.release();await pool.end()}


