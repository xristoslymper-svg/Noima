-- ISOLATED PREVIEW ONLY: hphxfviibhvdpkogpebw. Never apply to either existing project.
-- Apply AFTER the canonical migrations and clinical backend hardening migration.
-- The capability is kept only in the preview branch's server environment; store
-- its SHA-256 digest and an explicit short expiry here, never the clear token.
create table private.preview_clinical_access(
 id boolean primary key default true check(id),
 project_ref text not null check(project_ref='hphxfviibhvdpkogpebw'),
 token_hash text not null check(token_hash ~ '^[0-9a-f]{64}$'),
 expires_at timestamptz not null
);
alter table private.preview_clinical_access enable row level security;
revoke all on private.preview_clinical_access from public,anon,authenticated;

create function private.preview_row_matches(p_row jsonb,p_filters jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare f jsonb; k text; op text; v text;
begin
 if jsonb_typeof(p_filters)<>'array' or jsonb_array_length(p_filters)>10 then raise exception 'invalid_preview_filter'; end if;
 for f in select value from jsonb_array_elements(p_filters) loop
  k:=f->>'column';op:=f->>'operator';v:=f->>'value';
  if k is null or k not in ('patient_id','id','session_id','section_key','status','session_type','appointment_type','created_at','updated_at','started_at','scheduled_start','scheduled_end','effective_on','noted_on') or op is null or op not in ('eq','lt','gte') or v is null or length(v)>200 then raise exception 'invalid_preview_filter';end if;
  if op='eq' then if (p_row->>k) is distinct from v then return false;end if;
  elsif k in ('created_at','updated_at','started_at','scheduled_start','scheduled_end','effective_on','noted_on') then
   if p_row->>k is null then return false;end if;
   if op='lt' and not ((p_row->>k)::timestamptz<v::timestamptz) then return false;end if;
   if op='gte' and not ((p_row->>k)::timestamptz>=v::timestamptz) then return false;end if;
  else raise exception 'invalid_preview_filter';end if;
 end loop;
 return true;
end $$;
revoke all on function private.preview_row_matches(jsonb,jsonb) from public,anon,authenticated;

create function public.preview_clinical_gateway(p_access_token text,p_actor uuid,p_workspace uuid,p_operation text,p_args jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' set statement_timeout='15s' as $$
declare m private.pilot_members; answer jsonb; target text; ordering text:=''; item jsonb; col text; direction text; page_limit integer; page_offset integer;
begin
 if p_access_token is null or p_access_token !~ '^[a-f0-9]{64}$' or not exists(
  select 1 from private.preview_clinical_access where id and project_ref='hphxfviibhvdpkogpebw' and expires_at>now()
   and token_hash=encode(sha256(convert_to(p_access_token,'UTF8')),'hex')
 ) then raise exception 'preview_access_denied' using errcode='42501';end if;
 if p_actor is null or p_workspace is null or p_actor='00000000-0000-0000-0000-000000000000'::uuid or p_workspace='00000000-0000-0000-0000-000000000000'::uuid then raise exception 'preview_identity_required' using errcode='42501';end if;
 if p_args is null or jsonb_typeof(p_args)<>'object' or octet_length(p_args::text)>120000 or p_args ?| array['p_actor','p_access_token','p_workspace'] then raise exception 'invalid_preview_arguments';end if;
 if p_args ? 'p_tester' and p_args->>'p_tester' is distinct from p_workspace::text then raise exception 'preview_workspace_mismatch' using errcode='42501';end if;
 -- Reject an unsupported capability before even provisioning isolated identities.
 if p_operation is null or p_operation not in ('read','demo_tester_bootstrap','demo_patient_create_retry','demo_patient_update_v2','demo_visit_create','demo_session_start','demo_visit_register','demo_visit_custom_save','demo_session_save_document','demo_session_save_section','demo_session_save_risk_tree','demo_history_save','demo_closure_save','demo_proposal_create','demo_proposal_approve','demo_addendum_create','demo_session_correction_create_v2','demo_medications_at','demo_medication_revisions_for_patient','demo_assessment_list','demo_context_revisions') then raise exception 'preview_operation_unavailable';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_actor::text,14499));
 -- These users cannot sign in: no email, password, provider identity or token is
 -- copied. The verified primary ID supplies foreign-key/audit identity only.
 insert into auth.users(id,aud,role,raw_user_meta_data,raw_app_meta_data,created_at,updated_at)
 values(p_actor,'authenticated','authenticated','{}','{}',now(),now()) on conflict(id) do nothing;
 insert into private.pilot_members(user_id,workspace_id,full_name)
 values(p_actor,p_workspace,'Δοκιμή απομονωμένου preview') on conflict(user_id) do nothing;
 select * into m from private.pilot_members where user_id=p_actor;
 if not found or not m.active or m.workspace_id<>p_workspace then raise exception 'preview_identity_mismatch' using errcode='42501';end if;
 perform set_config('request.jwt.claim.sub',p_actor::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'role','authenticated')::text,true);
 if not private.pilot_owns(p_workspace) then raise exception 'preview_identity_mismatch' using errcode='42501';end if;

 case p_operation
 when 'read' then
  target:=p_args->>'table';
  if target is null or target not in ('demo_patients','demo_sessions','demo_session_sections','demo_risk_assessments','demo_patient_history','demo_medications','demo_medication_events','demo_medication_side_effects','demo_clinical_entries','demo_session_addenda','demo_session_corrections','demo_calendar_events','demo_clinical_summary_cache') then raise exception 'preview_operation_unavailable';end if;
  if jsonb_typeof(p_args->'orders') is distinct from 'array' or jsonb_array_length(p_args->'orders')>3 then raise exception 'invalid_preview_order';end if;
  for item in select value from jsonb_array_elements(p_args->'orders') loop
   col:=item->>'column';direction:=item->>'direction';
   if col is null or col not in ('tester_id','patient_id','id','session_id','section_key','status','session_type','appointment_type','created_at','updated_at','started_at','scheduled_start','scheduled_end','effective_on','noted_on') or direction is null or direction not in ('asc','desc') then raise exception 'invalid_preview_order';end if;
   ordering:=ordering||case when ordering='' then '' else ',' end||format('item->>%L %s nulls last',col,direction);
  end loop;
  page_limit:=(p_args->>'limit')::integer;page_offset:=(p_args->>'offset')::integer;
  if page_limit is null or page_limit not between 1 and 5000 or page_offset is null or page_offset not between 0 and 50000 then raise exception 'invalid_preview_page';end if;
  -- Only whitelisted identifiers/literal order keys enter this SELECT. Every row
  -- is independently constrained to the verified workspace before filtering.
  execute format('select coalesce(jsonb_agg(item),''[]''::jsonb) from (select item from (select to_jsonb(t) item from public.%I t where tester_id=$1) scoped where private.preview_row_matches(item,$2) %s limit $3 offset $4) page',target,case when ordering='' then '' else 'order by '||ordering end)
   into answer using p_workspace,coalesce(p_args->'filters','[]'::jsonb),page_limit,page_offset;
 when 'demo_tester_bootstrap' then answer:='null'::jsonb;
 when 'demo_patient_create_retry' then answer:=to_jsonb(public.demo_patient_create_retry(p_workspace,(p_args->>'p_request')::uuid,p_args->>'p_first_name',p_args->>'p_last_name',(p_args->>'p_age')::integer,p_args->>'p_phone',p_args->>'p_landline',p_args->>'p_contact_phone',p_args->>'p_amka',p_args->>'p_address',p_args->>'p_email',p_args->>'p_complaint'));
 when 'demo_patient_update_v2' then answer:=to_jsonb(public.demo_patient_update_v2(p_workspace,(p_args->>'p_patient')::uuid,p_args->>'p_first_name',p_args->>'p_last_name',(p_args->>'p_age')::integer,p_args->>'p_phone',p_args->>'p_landline',p_args->>'p_contact_phone',p_args->>'p_amka',p_args->>'p_address',p_args->>'p_email',p_args->>'p_complaint',(p_args->>'p_expected_updated_at')::timestamptz));
 when 'demo_visit_create' then answer:=to_jsonb(public.demo_visit_create(p_workspace,(p_args->>'p_patient')::uuid,p_args->>'p_type',(p_args->>'p_request')::uuid,(p_args->>'p_appointment')::uuid));
 when 'demo_session_start' then answer:=to_jsonb(public.demo_session_start(p_workspace,(p_args->>'p_patient')::uuid,p_args->>'p_type'));
 when 'demo_visit_register' then answer:=to_jsonb(public.demo_visit_register(p_workspace,(p_args->>'p_session')::uuid,(p_args->>'p_expected_version')::integer,(p_args->>'p_confirmed')::boolean,(p_args->>'p_expected_closure_version')::integer));
 when 'demo_visit_custom_save' then answer:=to_jsonb(public.demo_visit_custom_save(p_workspace,(p_args->>'p_session')::uuid,p_args->>'p_section',p_args->>'p_title',p_args->>'p_content',(p_args->>'p_expected_version')::integer));
 when 'demo_session_save_document' then answer:=to_jsonb(public.demo_session_save_document(p_workspace,(p_args->>'p_session')::uuid,p_args->>'p_section',p_args->'p_document',(p_args->>'p_expected_version')::integer));
 when 'demo_session_save_section' then answer:=to_jsonb(public.demo_session_save_section(p_workspace,(p_args->>'p_session')::uuid,p_args->>'p_section',p_args->>'p_content',p_args->>'p_source',(p_args->>'p_expected_version')::integer));
 when 'demo_session_save_risk_tree' then answer:=to_jsonb(public.demo_session_save_risk_tree(p_workspace,(p_args->>'p_session')::uuid,p_args->'p_risk',(p_args->>'p_expected_version')::integer));
 when 'demo_history_save' then answer:=to_jsonb(public.demo_history_save(p_workspace,(p_args->>'p_patient')::uuid,p_args->'p_history',(p_args->>'p_expected_version')::integer));
 when 'demo_closure_save' then answer:=to_jsonb(public.demo_closure_save(p_workspace,(p_args->>'p_session')::uuid,p_args->'p_value',(p_args->>'p_expected_version')::integer));
 when 'demo_proposal_create' then answer:=to_jsonb(public.demo_proposal_create(p_workspace,(p_args->>'p_session')::uuid,p_args->>'p_section',p_args->>'p_transcript',p_args->'p_proposal',p_args->>'p_model'));
 when 'demo_proposal_approve' then answer:=to_jsonb(public.demo_proposal_approve(p_workspace,(p_args->>'p_id')::uuid,p_args->>'p_text',p_args->>'p_mode',(p_args->>'p_expected_version')::integer));
 when 'demo_addendum_create' then answer:=to_jsonb(public.demo_addendum_create(p_workspace,(p_args->>'p_session')::uuid,(p_args->>'p_request')::uuid,p_args->>'p_kind',p_args->>'p_reason',p_args->>'p_content'));
 when 'demo_session_correction_create_v2' then answer:=to_jsonb(public.demo_session_correction_create_v2(p_workspace,(p_args->>'p_session')::uuid,(p_args->>'p_request')::uuid,p_args->>'p_reason',p_args->'p_patch',(p_args->>'p_expected_count')::integer));
 when 'demo_medications_at' then answer:=public.demo_medications_at(p_workspace,(p_args->>'p_patient')::uuid,(p_args->>'p_on')::date);
 when 'demo_medication_revisions_for_patient' then select coalesce(jsonb_agg(to_jsonb(x)),'[]') into answer from public.demo_medication_revisions_for_patient(p_workspace,(p_args->>'p_patient')::uuid) x;
 when 'demo_assessment_list' then answer:=public.demo_assessment_list(p_workspace,(p_args->>'p_patient')::uuid);
 when 'demo_context_revisions' then select coalesce(jsonb_agg(to_jsonb(x)),'[]') into answer from public.demo_context_revisions(p_workspace,(p_args->>'p_patient')::uuid) x;
 else raise exception 'preview_operation_unavailable';
 end case;
 return answer;
end $$;
revoke all on function public.preview_clinical_gateway(text,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.preview_clinical_gateway(text,uuid,uuid,text,jsonb) to anon;
