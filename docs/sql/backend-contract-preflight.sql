-- Read-only catalog preflight. Returns no patient rows or secrets.
-- Release/preflight automation must fail unless every required row has ready=true.
-- Check definitions/capabilities, not migration timestamps: hosted historical
-- version labels can differ while the actual required contract is absent.
with expected(name,signature) as (values
 ('custom_section_save','public.demo_visit_custom_save(uuid,uuid,text,text,text,integer)'),
 ('patient_creation_retry','public.demo_patient_create_retry(uuid,uuid,text,text,integer,text,text,text,text,text,text,text)'),
 ('visit_creation','public.demo_visit_create(uuid,uuid,text,uuid,uuid)'),
 ('visit_registration','public.demo_visit_register(uuid,uuid,integer,boolean,integer)')
), routines as (
 select e.name,p.oid,p.prosecdef,p.proconfig from expected e
 left join pg_proc p on p.oid=to_regprocedure(e.signature)
), actor_functions(name,signature) as (values
 ('proposal_actor','private.pilot_impl_demo_proposal_approve(uuid,uuid,text,text,integer)'),
 ('addendum_actor','private.pilot_impl_demo_addendum_create(uuid,uuid,uuid,text,text,text)'),
 ('correction_actor','private.pilot_impl_demo_session_correction_create(uuid,uuid,uuid,text,jsonb)')
)
select name,(oid is not null and prosecdef and exists(
 select 1 from unnest(proconfig) config where regexp_replace(config,'[[:space:]"]','','g')='search_path='
 )
 and has_function_privilege('authenticated',oid,'EXECUTE')
 and not has_function_privilege('anon',oid,'EXECUTE')) as ready
from routines
union all
select 'custom_section_constraint',exists(
 select 1 from pg_constraint where conrelid=to_regclass('public.demo_session_sections')
 and conname='demo_session_sections_section_key_check'
 and pg_get_constraintdef(oid) like '%custom:%'
)
union all
select 'patient_creation_receipt_protected',coalesce((
 select c.relrowsecurity and not has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE')
 and not has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE')
 from pg_class c where c.oid=to_regclass('private.demo_patient_creation_requests')
),false)
union all
select name,case when to_regprocedure(signature) is null then false else
 position('coalesce(auth.uid(),p_tester)' in regexp_replace(pg_get_functiondef(to_regprocedure(signature)),'[[:space:]]','','g'))>0
 and not has_function_privilege('authenticated',to_regprocedure(signature),'EXECUTE')
 and not has_function_privilege('anon',to_regprocedure(signature),'EXECUTE') end
from actor_functions
order by name;
