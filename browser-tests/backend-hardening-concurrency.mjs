import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import pg from 'pg';

// Copy to browser-tests/. Run only in a fresh GitHub PostgreSQL service, never
// against Supabase. Two independent database connections prove row-count and
// operation-key behavior under real overlapping transactions (PGlite is serial).
const target=new URL(process.env.HARDENING_TEST_DATABASE_URL||'');
if(!['127.0.0.1','localhost','[::1]'].includes(target.hostname)||target.pathname!=='/backend_hardening_fixture')throw new Error('isolated_fixture_database_required');
const pool=new pg.Pool({connectionString:target.href,max:26});
const admin=await pool.connect();
const user=randomUUID(),other=randomUUID(),workspace=randomUUID(),otherWorkspace=randomUUID();
const statement='select * from public.demo_patient_create_retry($1,$2,$3,$4,null,$5,\'\',\'\',\'\',\'\',$6,\'\')';
const args=(request,phone='2100000000',wid=workspace)=>[wid,request,'Μαρία','Δείγμα',phone,'fixture@example.invalid'];
async function begin(client,actor){await client.query('begin');await client.query('set local role authenticated');await client.query("select set_config('request.jwt.claim.sub',$1,true)",[actor]);}
async function attempt(actor,values){const client=await pool.connect();try{await begin(client,actor);const result=await client.query(statement,values);await client.query('commit');return result.rows[0]}catch(error){await client.query('rollback');throw error}finally{client.release()}}
async function waitForAdvisoryLock(pid){
 const deadline=Date.now()+5000;
 while(Date.now()<deadline){
  const {rows}=await admin.query("select 1 from pg_stat_activity where pid=$1 and wait_event_type='Lock' and wait_event='advisory'",[pid]);
  if(rows.length)return;
  await new Promise(resolve=>setTimeout(resolve,25));
 }
 throw new Error('concurrent_retry_did_not_wait_for_creation_lock');
}
try{
 await admin.query("create role anon nologin;create role authenticated nologin;create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth,public to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;");
 for(const name of (await readdir('supabase/migrations')).filter(n=>n.endsWith('.sql')).sort())await admin.query(await readFile('supabase/migrations/'+name,'utf8'));
 await admin.query('insert into auth.users(id) values($1),($2)',[user,other]);
 await admin.query("insert into private.pilot_members(user_id,workspace_id,full_name) values($1,$2,'Α'),($3,$4,'Β')",[user,workspace,other,otherWorkspace]);
 const first=await pool.connect(),second=await pool.connect();
 try{
  const request=randomUUID();await begin(first,user);await begin(second,user);
  const secondPid=(await second.query('select pg_backend_pid() pid')).rows[0].pid;
  const created=(await first.query(statement,args(request))).rows[0];
  let retrySettled=false;
  const retry=second.query(statement,args(request)).finally(()=>{retrySettled=true});
  await waitForAdvisoryLock(secondPid);
  assert.equal(retrySettled,false,'second operation waits for the uncommitted matching creation');
  await first.query('commit');
  const retried=(await retry).rows[0];await second.query('commit');assert.equal(retried.id,created.id);
  assert.equal((await admin.query('select count(*)::int n from private.demo_patient_creation_requests where tester_id=$1 and request_id=$2',[workspace,request])).rows[0].n,1);
  assert.equal((await admin.query('select count(*)::int n from demo_patients where tester_id=$1',[workspace])).rows[0].n,1);
  // Two overlapping requests reuse one UUID with different payloads. The loser
  // receives a conflict after the winner commits; it cannot create a second row.
  const conflicting=randomUUID();await begin(first,user);await begin(second,user);
  const winner=(await first.query(statement,args(conflicting))).rows[0];
  const losing=second.query(statement,args(conflicting,'2100000099')).then(()=>({ok:true}),error=>({ok:false,message:error.message}));
  await waitForAdvisoryLock(secondPid);
  await first.query('commit');const outcome=await losing;await second.query('rollback');
  assert.equal(outcome.ok,false);assert.match(outcome.message,/patient_request_conflict/);
  assert.equal((await admin.query('select count(*)::int n from demo_patients where tester_id=$1',[workspace])).rows[0].n,2);
  assert.equal((await admin.query('select phone from demo_patients where id=$1',[winner.id])).rows[0].phone,'2100000000');
 }finally{await first.query('rollback');await second.query('rollback');first.release();second.release()}
 const burst=randomUUID();const burstResults=await Promise.all(Array.from({length:20},()=>attempt(user,args(burst))));
 assert.equal(new Set(burstResults.map(row=>row.id)).size,1,'20 concurrent retries create one canonical chart');
 assert.equal((await admin.query('select count(*)::int n from private.demo_patient_creation_requests where tester_id=$1 and request_id=$2',[workspace,burst])).rows[0].n,1);
 // This UUID is deliberately reused by a different workspace. Owner isolation
 // permits an independent operation; it never exposes another workspace's row.
 const request=randomUUID();const [a,b]=await Promise.all([attempt(user,args(request)),attempt(other,args(request,'2100000000',otherWorkspace))]);assert.notEqual(a.id,b.id);
 await assert.rejects(attempt(other,args(randomUUID())),/pilot_not_authorized/);
 console.log('Concurrent patient creation: one canonical row, conflicting-payload rollback and workspace isolation passed.');
}finally{admin.release();await pool.end()}
