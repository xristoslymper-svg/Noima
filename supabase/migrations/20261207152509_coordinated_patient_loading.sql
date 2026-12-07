-- One authenticated, owner-scoped round trip for the existing patient chart.
-- This returns the same clinical data and ordering as patientBundle, not a cache.
create function public.demo_patient_bundle_get(p_tester uuid,p_patient uuid,p_on date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare patient public.demo_patients;
begin
 if auth.uid() is null then raise exception 'pilot_not_authorized' using errcode='42501';end if;
 perform private.pilot_assert_owner(p_tester);
 if p_on is null then raise exception 'invalid_clinical_day';end if;
 select * into patient from public.demo_patients where tester_id=p_tester and id=p_patient;
 if not found then raise exception 'patient_not_found';end if;
 return jsonb_build_object(
  'clinical_day',p_on::text,
  'patient',to_jsonb(patient),
  'sessions',coalesce((select jsonb_agg(to_jsonb(x) order by x.started_at desc) from public.demo_sessions x where x.tester_id=p_tester and x.patient_id=p_patient),'[]'::jsonb),
  'sections',coalesce((select jsonb_agg(to_jsonb(x) order by x.updated_at desc) from public.demo_session_sections x where x.tester_id=p_tester and x.patient_id=p_patient),'[]'::jsonb),
  'risks',coalesce((select jsonb_agg(to_jsonb(x) order by x.updated_at desc) from public.demo_risk_assessments x where x.tester_id=p_tester and x.patient_id=p_patient),'[]'::jsonb),
  'history',(select to_jsonb(x) from public.demo_patient_history x where x.tester_id=p_tester and x.patient_id=p_patient limit 1),
  'medications',public.demo_medications_at(p_tester,p_patient,p_on),
  'medicationEvents',coalesce((select jsonb_agg(to_jsonb(x) order by x.effective_on desc,x.created_at desc) from public.demo_medication_events x where x.tester_id=p_tester and x.patient_id=p_patient),'[]'::jsonb),
  'medicationSideEffects',coalesce((select jsonb_agg(to_jsonb(x) order by x.noted_on desc,x.created_at desc) from public.demo_medication_side_effects x where x.tester_id=p_tester and x.patient_id=p_patient),'[]'::jsonb),
  'proposals',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from public.demo_clinical_entries x where x.tester_id=p_tester and x.patient_id=p_patient),'[]'::jsonb),
  'addenda',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at asc) from public.demo_session_addenda x where x.tester_id=p_tester and x.patient_id=p_patient),'[]'::jsonb),
  'corrections',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at asc) from public.demo_session_corrections x where x.tester_id=p_tester and x.patient_id=p_patient),'[]'::jsonb),
  'appointments',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'session_id',x.session_id,'appointment_type',x.appointment_type,'scheduled_start',x.scheduled_start,'scheduled_end',x.scheduled_end,'status',x.status) order by x.scheduled_start asc) from public.demo_calendar_events x where x.tester_id=p_tester and x.patient_id=p_patient),'[]'::jsonb),
  'medicationRevisions',coalesce((select jsonb_agg(to_jsonb(x)) from public.demo_medication_revisions_for_patient(p_tester,p_patient) x),'[]'::jsonb),
  'assessments',public.demo_assessment_list(p_tester,p_patient),
  'contextRevisions',coalesce((select jsonb_agg(to_jsonb(x)) from public.demo_context_revisions(p_tester,p_patient) x),'[]'::jsonb)
 );
end $$;
revoke all on function public.demo_patient_bundle_get(uuid,uuid,date) from public,anon;
grant execute on function public.demo_patient_bundle_get(uuid,uuid,date) to authenticated;

