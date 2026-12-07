-- ISOLATED PROJECT ONLY: hphxfviibhvdpkogpebw.
-- Run as ONE MCP execute_sql query against that explicitly selected project.
-- No real credentials: a known fixture capability replaces the config only
-- inside this transaction. ROLLBACK restores its previous value without reading
-- the active capability/hash. All fixture users, receipts and notes roll back.
-- If the tool stops on an assertion error, issue ROLLBACK on that connection.
begin;
set local statement_timeout='25s';

do $setup$
declare actor uuid:='81100777-0000-4000-8000-000000000001';
 workspace uuid:='82200777-0000-4000-8000-000000000001';
begin
 if to_regprocedure('public.preview_clinical_gateway(text,uuid,uuid,text,jsonb)') is null
 or to_regprocedure('public.demo_patient_create_retry(uuid,uuid,text,text,integer,text,text,text,text,text,text,text)') is null
 or to_regprocedure('public.demo_visit_custom_save(uuid,uuid,text,text,text,integer)') is null
 or not exists(select 1 from pg_constraint where conrelid=to_regclass('private.preview_clinical_access')
  and pg_get_constraintdef(oid) like '%hphxfviibhvdpkogpebw%') then
  raise exception 'isolated_preview_contract_required';
 end if;
 if exists(select 1 from auth.users where id=actor)
 or exists(select 1 from private.pilot_members where user_id=actor or workspace_id=workspace)
 or exists(select 1 from public.demo_patients where tester_id=workspace)
 or exists(select 1 from public.demo_sessions where id='84400777-0000-4000-8000-000000000001'::uuid) then
  raise exception 'fixture_identity_collision';
 end if;
 insert into private.preview_clinical_access(id,project_ref,token_hash,expires_at)
 values(true,'hphxfviibhvdpkogpebw',encode(sha256(convert_to(repeat('a1',32),'UTF8')),'hex'),now()+interval '5 minutes')
 on conflict(id) do update set project_ref=excluded.project_ref,token_hash=excluded.token_hash,expires_at=excluded.expires_at;
end $setup$;

-- Exercise the externally granted gateway role, not a bypassing postgres call.
set local role anon;
do $smoke$
declare cap text:=repeat('a1',32);
 actor uuid:='81100777-0000-4000-8000-000000000001';
 workspace uuid:='82200777-0000-4000-8000-000000000001';
 request_id uuid:='83300777-0000-4000-8000-000000000001';
 session_id uuid:='84400777-0000-4000-8000-000000000001';
 custom_key text:='custom:85500777-0000-4000-8000-000000000001';
 create_args jsonb; patient jsonb; retry jsonb; visit jsonb; saved jsonb; rows jsonb;
 proposal jsonb; approved jsonb; done jsonb; addendum jsonb; correction jsonb;
 pid uuid; version integer; chart jsonb; overview jsonb;
begin
 create_args:=jsonb_build_object('p_request',request_id,'p_first_name','Δοκιμή','p_last_name','Hosted Smoke',
  'p_age',34,'p_phone','','p_landline','','p_contact_phone','','p_amka','','p_address','',
  'p_email','','p_complaint','Αποκλειστικά φανταστικό δεδομένο τεχνικής δοκιμής');
 patient:=public.preview_clinical_gateway(cap,actor,workspace,'demo_patient_create_retry',create_args);
 retry:=public.preview_clinical_gateway(cap,actor,workspace,'demo_patient_create_retry',create_args);
 pid:=(patient->>'id')::uuid;
 if pid is null or retry->>'id' is distinct from patient->>'id'
 or patient->>'tester_id' is distinct from workspace::text then raise exception 'patient_retry_identity_failed';end if;
 rows:=public.preview_clinical_gateway(cap,actor,workspace,'read',jsonb_build_object(
  'table','demo_patients','filters','[]'::jsonb,'orders','[]'::jsonb,'limit',10,'offset',0));
 if jsonb_array_length(rows)<>1 or rows->0->>'id' is distinct from pid::text then raise exception 'duplicate_patient_created';end if;
 begin
  perform public.preview_clinical_gateway(cap,actor,workspace,'demo_patient_create_retry',create_args||jsonb_build_object('p_phone','2100000099'));
  raise exception 'changed_payload_was_accepted';
 exception when raise_exception then
  if sqlerrm<>'patient_request_conflict' then raise;end if;
 end;

 visit:=public.preview_clinical_gateway(cap,actor,workspace,'demo_visit_create',jsonb_build_object(
  'p_patient',pid,'p_type','initial_assessment','p_request',session_id,'p_appointment',null));
 if visit->>'id' is distinct from session_id::text or visit->>'patient_id' is distinct from pid::text then raise exception 'visit_identity_failed';end if;
 saved:=public.preview_clinical_gateway(cap,actor,workspace,'demo_visit_custom_save',jsonb_build_object(
  'p_session',session_id,'p_section',custom_key,'p_title','Ύπνος','p_content','Φανταστική σημείωση διατηρείται στην ίδια επίσκεψη.','p_expected_version',null));
 if saved->>'session_id' is distinct from session_id::text or saved->>'patient_id' is distinct from pid::text then raise exception 'custom_section_lineage_failed';end if;
 rows:=public.preview_clinical_gateway(cap,actor,workspace,'read',jsonb_build_object('table','demo_session_sections',
  'filters',jsonb_build_array(jsonb_build_object('column','session_id','operator','eq','value',session_id::text),
   jsonb_build_object('column','section_key','operator','eq','value',custom_key)),
  'orders','[]'::jsonb,'limit',10,'offset',0));
 if jsonb_array_length(rows)<>1 or rows->0->>'id' is distinct from saved->>'id'
 or rows->0->>'content' is distinct from E'Ύπνος\n\nΦανταστική σημείωση διατηρείται στην ίδια επίσκεψη.' then raise exception 'custom_section_reload_failed';end if;

 -- Manual fixture proposal only: no LLM, email, calendar or external provider.
 proposal:=public.preview_clinical_gateway(cap,actor,workspace,'demo_proposal_create',jsonb_build_object(
  'p_session',session_id,'p_section','interview','p_transcript','Αρχική φανταστική υπαγόρευση',
  'p_proposal',jsonb_build_object('clinical_text','Εγκεκριμένο φανταστικό κείμενο'),'p_model','fixture-only'));
 approved:=public.preview_clinical_gateway(cap,actor,workspace,'demo_proposal_approve',jsonb_build_object(
  'p_id',proposal->>'id','p_text','Εγκεκριμένο φανταστικό κείμενο','p_mode','replace','p_expected_version',null));
 rows:=public.preview_clinical_gateway(cap,actor,workspace,'read',jsonb_build_object('table','demo_clinical_entries',
  'filters',jsonb_build_array(jsonb_build_object('column','id','operator','eq','value',proposal->>'id')),
  'orders','[]'::jsonb,'limit',10,'offset',0));
 if rows->0->>'approved_by' is distinct from actor::text or rows->0->>'tester_id' is distinct from workspace::text then raise exception 'proposal_actor_failed';end if;

 rows:=public.preview_clinical_gateway(cap,actor,workspace,'read',jsonb_build_object('table','demo_sessions',
  'filters',jsonb_build_array(jsonb_build_object('column','id','operator','eq','value',session_id::text)),
  'orders','[]'::jsonb,'limit',10,'offset',0));
 version:=(rows->0->>'version')::integer;
 done:=public.preview_clinical_gateway(cap,actor,workspace,'demo_visit_register',jsonb_build_object(
  'p_session',session_id,'p_expected_version',version,'p_confirmed',true,'p_expected_closure_version',null));
 if done->>'status' is distinct from 'completed' or done->>'id' is distinct from session_id::text
 or done->>'patient_id' is distinct from pid::text then raise exception 'same_visit_registration_failed';end if;
 rows:=public.preview_clinical_gateway(cap,actor,workspace,'read',jsonb_build_object('table','demo_session_sections',
  'filters',jsonb_build_array(jsonb_build_object('column','id','operator','eq','value',saved->>'id')),
  'orders','[]'::jsonb,'limit',10,'offset',0));
 if rows->0->>'session_id' is distinct from session_id::text or rows->0->>'content' is distinct from saved->>'content' then raise exception 'registered_custom_content_changed';end if;
 chart:=public.preview_clinical_gateway(cap,actor,workspace,'demo_patient_bundle_get',jsonb_build_object('p_patient',pid,'p_on','2026-12-07'));
 if chart->'patient'->>'id' is distinct from pid::text or chart->'sessions'->0->>'id' is distinct from session_id::text or not exists(select 1 from jsonb_array_elements(chart->'sections') s where s->>'id'=saved->>'id' and s->>'content'=saved->>'content') then raise exception 'batched_chart_identity_failed';end if;

 overview:=public.preview_clinical_gateway(cap,actor,workspace,'demo_overview_state','{}'::jsonb);
 if jsonb_typeof(overview->'events') is distinct from 'array' or jsonb_typeof(overview->'tasks') is distinct from 'array' or jsonb_typeof(overview->'psychometrics') is distinct from 'array' or jsonb_typeof(overview->'intakes') is distinct from 'array' then raise exception 'isolated_overview_read_failed';end if;

 addendum:=public.preview_clinical_gateway(cap,actor,workspace,'demo_addendum_create',jsonb_build_object(
  'p_session',session_id,'p_request','86600777-0000-4000-8000-000000000001',
  'p_kind','addendum','p_reason','Φανταστική προσθήκη','p_content','Έλεγχος ταυτότητας συντάκτη.'));
 correction:=public.preview_clinical_gateway(cap,actor,workspace,'demo_session_correction_create_v2',jsonb_build_object(
  'p_session',session_id,'p_request','87700777-0000-4000-8000-000000000001','p_reason','Φανταστική διόρθωση','p_expected_count',0,
  'p_patch',jsonb_build_object('interview',jsonb_build_object('before','Εγκεκριμένο φανταστικό κείμενο','after','Διορθωμένο φανταστικό κείμενο'))));
 if addendum->>'actor_id' is distinct from actor::text or correction->>'actor_id' is distinct from actor::text
 or addendum->>'tester_id' is distinct from workspace::text or correction->>'tester_id' is distinct from workspace::text then raise exception 'immutable_entry_actor_failed';end if;
end $smoke$;
reset role;
rollback;

-- Observable result AFTER rollback: fixed fictional IDs only, no patient data.
select jsonb_build_object('project','hphxfviibhvdpkogpebw','result',case when
 not exists(select 1 from auth.users where id='81100777-0000-4000-8000-000000000001'::uuid)
 and not exists(select 1 from private.pilot_members where workspace_id='82200777-0000-4000-8000-000000000001'::uuid)
 and not exists(select 1 from public.demo_patients where tester_id='82200777-0000-4000-8000-000000000001'::uuid)
 and not exists(select 1 from private.demo_patient_creation_requests where tester_id='82200777-0000-4000-8000-000000000001'::uuid)
 then 'PASS_ROLLED_BACK' else 'FAIL_FIXTURE_RESIDUE' end,
 'checks',jsonb_build_array('same-operation retry','changed payload conflict','custom save/reload',
  'same visit registration','batched chart read','isolated dashboard read','proposal/addendum/correction actor identity')) hosted_smoke;

