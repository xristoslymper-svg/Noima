-- Proposal source: create the timestamped migration with the Supabase CLI in CI.
-- Preview database only. Do not apply to the production/shared primary database.
-- No historical audit rows are rewritten or backfilled.

-- These three implementations predate authenticated workspace isolation. Normal
-- doctor calls now record the authenticated user, not the workspace UUID. The
-- existing privileged maintenance/test callers with no JWT retain their legacy
-- fallback; authenticated callers still pass the checked public owner wrappers.
create or replace function private.pilot_impl_demo_proposal_approve(
 p_tester uuid,p_id uuid,p_text text,p_mode text,p_expected_version integer
) returns public.demo_session_sections
language plpgsql security definer set search_path='' as $$
declare p public.demo_clinical_entries; s public.demo_sessions; r public.demo_session_sections; content text;
begin
 select * into p from public.demo_clinical_entries where id=p_id and tester_id=p_tester;
 if p.id is null then raise exception 'proposal_not_found'; end if;
 select * into s from public.demo_sessions where id=p.session_id and tester_id=p_tester for update;
 select * into p from public.demo_clinical_entries where id=p_id for update;
 select * into r from public.demo_session_sections where session_id=s.id and section_key=p.section_key;
 if p.status='approved' then
  if p.approved_text is distinct from trim(p_text) or p.insertion_mode is distinct from p_mode then raise exception 'already_approved'; end if;
  return r;
 end if;
 if s.status<>'draft' then raise exception 'session_unavailable'; end if;
 if p_mode is null or p_mode not in ('append','replace') or length(trim(coalesce(p_text,'')))=0 then raise exception 'invalid_approval'; end if;
 if coalesce(r.version,0)<>coalesce(p_expected_version,0) then raise exception 'stale_section'; end if;
 content:=case when p_mode='append' and length(trim(coalesce(r.content,'')))>0 then r.content||E'\n\n'||trim(p_text) else trim(p_text) end;
 r:=public.demo_session_save_section(p_tester,s.id,p.section_key,content,'ai_proposal',p_expected_version);
 update public.demo_clinical_entries set status='approved',approved_text=trim(p_text),approved_at=now(),
  approved_by=coalesce(auth.uid(),p_tester),insertion_mode=p_mode,section_version=r.version where id=p.id;
 return r;
end $$;

create or replace function private.pilot_impl_demo_addendum_create(
 p_tester uuid,p_session uuid,p_request uuid,p_kind text,p_reason text,p_content text
) returns public.demo_session_addenda
language plpgsql security definer set search_path='' as $$
declare s public.demo_sessions; r public.demo_session_addenda;
begin
 select * into s from public.demo_sessions where id=p_session and tester_id=p_tester for update;
 if s.id is null or s.status<>'completed' then raise exception 'completed_session_required'; end if;
 select * into r from public.demo_session_addenda where request_id=p_request;
 if found then
  if r.tester_id<>p_tester or r.session_id<>p_session or r.content<>trim(p_content) or r.reason<>trim(p_reason) or r.kind<>p_kind then raise exception 'request_conflict'; end if;
  return r;
 end if;
 if length(trim(coalesce(p_reason,'')))=0 or length(trim(coalesce(p_content,'')))=0 then raise exception 'reason_and_content_required'; end if;
 insert into public.demo_session_addenda(request_id,tester_id,actor_id,patient_id,session_id,kind,reason,content)
 values(p_request,p_tester,coalesce(auth.uid(),p_tester),s.patient_id,s.id,p_kind,trim(p_reason),trim(p_content)) returning * into r;
 return r;
end $$;

create or replace function private.pilot_impl_demo_session_correction_create(
 p_tester uuid,p_session uuid,p_request uuid,p_reason text,p_patch jsonb
) returns public.demo_session_corrections
language plpgsql security definer set search_path='' as $$
declare s public.demo_sessions; r public.demo_session_corrections; k text;
begin
 select * into s from public.demo_sessions where id=p_session and tester_id=p_tester for update;
 if not found or s.status<>'completed' then raise exception 'completed_session_required'; end if;
 select * into r from public.demo_session_corrections where request_id=p_request;
 if found then
  if r.tester_id<>p_tester or r.session_id<>p_session or r.reason<>trim(p_reason) or r.patch<>p_patch then raise exception 'request_conflict'; end if;
  return r;
 end if;
 if length(trim(coalesce(p_reason,'')))=0 or length(trim(p_reason))>500 then raise exception 'correction_reason_required'; end if;
 if p_patch is null or jsonb_typeof(p_patch)<>'object' or p_patch='{}'::jsonb or pg_column_size(p_patch)>200000 then raise exception 'invalid_correction_patch'; end if;
 for k in select jsonb_object_keys(p_patch) loop
  if k not in ('interview','functioning','adherence','effects','mse','assessment','plan','review','risk') then raise exception 'invalid_correction_patch'; end if;
  if jsonb_typeof(p_patch->k)<>'object' or not (p_patch->k ? 'before') or not (p_patch->k ? 'after') then raise exception 'invalid_correction_patch'; end if;
 end loop;
 insert into public.demo_session_corrections(request_id,tester_id,actor_id,patient_id,session_id,reason,patch)
 values(p_request,p_tester,coalesce(auth.uid(),p_tester),s.patient_id,s.id,trim(p_reason),p_patch) returning * into r;
 return r;
end $$;

revoke all on function private.pilot_impl_demo_proposal_approve(uuid,uuid,text,text,integer),
 private.pilot_impl_demo_addendum_create(uuid,uuid,uuid,text,text,text),
 private.pilot_impl_demo_session_correction_create(uuid,uuid,uuid,text,jsonb)
 from public,anon,authenticated;

-- A receipt identifies one deliberate creation operation, not a person. Only a
-- canonical payload digest is retained; no additional copy of patient text or
-- contact details is stored. Different operation IDs may create true homonyms.
-- A deleted record leaves a receipt with NULL patient_id and is never recreated
-- by a retry. The later retention process must handle receipts explicitly.
create table private.demo_patient_creation_requests(
 tester_id uuid not null,
 request_id uuid not null,
 payload_hash text not null check(payload_hash ~ '^[0-9a-f]{64}$'),
 patient_id uuid references public.demo_patients(id) on delete set null,
 actor_id uuid not null,
 created_at timestamptz not null default now(),
 primary key(tester_id,request_id)
);
create index demo_patient_creation_requests_patient_idx on private.demo_patient_creation_requests(patient_id);
alter table private.demo_patient_creation_requests enable row level security;
revoke all on private.demo_patient_creation_requests from public,anon,authenticated;

create function public.demo_patient_create_retry(
 p_tester uuid,p_request uuid,p_first_name text,p_last_name text default '',p_age integer default null,
 p_phone text default '',p_landline text default '',p_contact_phone text default '',p_amka text default '',
 p_address text default '',p_email text default '',p_complaint text default ''
) returns public.demo_patients
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); payload jsonb; digest text;
 receipt private.demo_patient_creation_requests; result public.demo_patients;
begin
 -- This new user-facing entry point has no privileged maintenance fallback.
 if actor is null then raise exception 'authentication_required' using errcode='42501'; end if;
 perform private.pilot_assert_owner(p_tester);
 if p_request is null then raise exception 'invalid_patient_request'; end if;
 -- Match existing create_v3 normalization exactly. This is operation equality,
 -- not demographic matching or a uniqueness rule for names, phone or email.
 payload:=jsonb_build_object('version',1,'first_name',trim(coalesce(p_first_name,'')),
  'last_name',trim(coalesce(p_last_name,'')),'age',p_age,'phone',trim(coalesce(p_phone,'')),
  'landline',trim(coalesce(p_landline,'')),'contact_phone',trim(coalesce(p_contact_phone,'')),
  'amka',regexp_replace(coalesce(p_amka,''),'[^0-9]','','g'),'address',trim(coalesce(p_address,'')),
  'email',trim(coalesce(p_email,'')),'complaint',trim(coalesce(p_complaint,'')));
 if pg_column_size(payload)>200000 then raise exception 'invalid_patient'; end if;
 digest:=encode(sha256(convert_to(payload::text,'UTF8')),'hex');
 -- Serialize only identical workspace/operation pairs. Lock and receipt+patient
 -- writes are transaction-scoped, so a failed insert creates no orphan receipt.
 perform pg_advisory_xact_lock(hashtextextended(p_tester::text||':'||p_request::text,7701));
 select * into receipt from private.demo_patient_creation_requests
 where tester_id=p_tester and request_id=p_request for update;
 if found then
  if receipt.payload_hash is distinct from digest then raise exception 'patient_request_conflict'; end if;
  select * into result from public.demo_patients where id=receipt.patient_id and tester_id=p_tester;
  if not found then raise exception 'patient_creation_unavailable'; end if;
  return result;
 end if;
 result:=public.demo_patient_create_v3(p_tester,payload->>'first_name',payload->>'last_name',p_age,
  payload->>'phone',payload->>'landline',payload->>'contact_phone',payload->>'amka',
  payload->>'address',payload->>'email',payload->>'complaint');
 insert into private.demo_patient_creation_requests(tester_id,request_id,payload_hash,patient_id,actor_id)
 values(p_tester,p_request,digest,result.id,actor);
 return result;
end $$;
revoke all on function public.demo_patient_create_retry(uuid,uuid,text,text,integer,text,text,text,text,text,text,text) from public,anon;
grant execute on function public.demo_patient_create_retry(uuid,uuid,text,text,integer,text,text,text,text,text,text,text) to authenticated;
