import {patientReadBundle} from '@/lib/clinical/summary-read';
import {isolatedPreviewRequired} from '@/lib/pilot/isolated-clinical-preview';
import {errorJson} from '@/i18n/errors';
import {confirmedCompletion} from '@/lib/clinical/finalization';
import { after } from 'next/server';
import { withPilot } from '@/lib/pilot/route';
import { createPatient, listPatientRows, patientBundle, rpc, request as clinicalRequest } from '@/lib/patients/demo-runtime';
import {isClinicalId} from '@/lib/clinical/identity';
export const dynamic='force-dynamic';
export const preferredRegion='fra1';
const testerOf=(value:unknown)=>isClinicalId(value)?value:'';
const first=<T,>(value:unknown):T=>Array.isArray(value)?value[0] as T:value as T;
function failure(error:unknown){
 const message=error instanceof Error?error.message:'';
 if(message.includes('Could not find the function public.demo_visit_'))return Response.json({error:'Η νέα ροή χρειάζεται ενεργοποίηση στην απομονωμένη βάση preview. Η παλιά καταγραφή δεν άλλαξε.',code:'visit_policy_unavailable'},{status:503});
 if(message.includes('patient_request_conflict'))return errorJson({error:'Η ενέργεια δεν αποθηκεύτηκε. Δοκιμάστε ξανά.',code:'request_conflict'},{status:409});
 if(message.includes('patient_creation_unavailable'))return errorJson({error:'Η ενέργεια δεν αποθηκεύτηκε. Δοκιμάστε ξανά.',code:'patient_creation_unavailable'},{status:409});
 if(message.includes('request_conflict'))return Response.json({error:'Η συγκεκριμένη ενέργεια αντιστοιχεί σε άλλη επίσκεψη. Ανανεώστε τον φάκελο πριν συνεχίσετε.',code:'request_conflict'},{status:409});
 if(message.includes('event_date_conflict')||message.includes('event_after_stop_or_before_start')||message.includes('conflicting_start'))return errorJson({error:'Η αλλαγή συγκρούεται με το υπάρχον χρονολόγιο. Διορθώστε ή ακυρώστε πρώτα το σχετικό συμβάν.'},{status:409});
 if(message.includes('stale_'))return errorJson({error:'Η καταχώρηση άλλαξε σε άλλη καρτέλα. Επαναφορτώστε τα δεδομένα πριν συνεχίσετε.',code:'stale'},{status:409});
 if(message.includes('missing_sections'))return errorJson({error:'Συμπληρώστε Ψυχιατρική συνέντευξη, MSE, Κλινική εκτίμηση, Πλάνο και Επανεκτίμηση πριν την ολοκλήρωση.',code:'missing_sections'},{status:422});
 if(message.includes('risk_followup_required'))return errorJson({error:'Με θετικό αυτοκτονικό ιδεασμό χρειάζεται να αξιολογηθούν Πρόθεση, Σχέδιο, Αυτοτραυματισμός και Ιστορικό απόπειρας πριν την ολοκλήρωση.',code:'risk_followup_required'},{status:422});
 if(message.includes('risk_required'))return errorJson({error:'Χρειάζεται εκτίμηση αυτοκτονικού ιδεασμού πριν την ολοκλήρωση.',code:'risk_required'},{status:422});
 if(message.includes('invalid_medication_history'))return errorJson({error:'Ελέγξτε τις ημερομηνίες έναρξης και διακοπής της προηγούμενης αγωγής.'},{status:422});
 if(message.includes('invalid_document')||message.includes('invalid_correction_patch'))return errorJson({error:'Η δομή της καταγραφής δεν είναι έγκυρη.'},{status:422});
 if(message.includes('correction_reason_required'))return errorJson({error:'Χρειάζεται σύντομη αιτία για τη διόρθωση.'},{status:422});
 if(message.includes('stale_correction'))return errorJson({error:'Η καταγραφή διορθώθηκε σε άλλη καρτέλα. Επαναφορτώστε πριν αποθηκεύσετε τη δική σας διόρθωση.',code:'stale_correction'},{status:409});
 if(message.includes('confirmed_context_required')||message.includes('context_resolved')||message.includes('invalid_context'))return errorJson({error:'Το context δεν είναι διαθέσιμο για αυτή την αλλαγή. Ανανεώστε τον φάκελο.'},{status:422});
 if(message.includes('invalid_patient'))return errorJson({error:'Συμπληρώστε έγκυρα στοιχεία ασθενή.'},{status:400});
 if(message.includes('patient_not_found'))return errorJson({error:'Ο δοκιμαστικός ασθενής δεν βρέθηκε.',code:'not_found'},{status:404});
 if(message.includes('draft_linked_elsewhere'))return errorJson({error:'Υπάρχει ήδη άλλη ανοιχτή μη ολοκληρωμένη καταγραφή για αυτόν τον ασθενή. Συνεχίστε ή ολοκληρώστε πρώτα εκείνη.',code:'draft_linked_elsewhere'},{status:409});
 if(message.includes('open_draft_conflict'))return errorJson({error:'Υπάρχει ήδη ανοιχτή μη ολοκληρωμένη καταγραφή διαφορετικού τύπου για αυτόν τον ασθενή. Συνεχίστε ή ολοκληρώστε πρώτα εκείνη.',code:'open_draft_conflict'},{status:409});
 if(message.includes('appointment_unavailable'))return errorJson({error:'Το ραντεβού δεν είναι πλέον διαθέσιμο για έναρξη.',code:'appointment_unavailable'},{status:409});
 if(message.includes('mse_review_required'))return errorJson({error:'Ελέγξτε τις προηγούμενες ενότητες MSE: διατήρηση, αλλαγή ή μη αξιολόγηση σήμερα.'},{status:422});
 if(message.includes('closure_confirmation_required'))return errorJson({error:'Συμπληρώστε και επιβεβαιώστε την κλινική μνήμη, τη θεραπευτική απόφαση, τη λήψη αγωγής και τον επόμενο έλεγχο.'},{status:422});
 if(message.includes('session_unavailable'))return errorJson({error:'Η συγκεκριμένη καταγραφή δεν είναι πλέον διαθέσιμη.',code:'session_unavailable'},{status:409});
 return errorJson({error:'Η ενέργεια δεν αποθηκεύτηκε. Δοκιμάστε ξανά.'},{status:502});
}

function queueSummary(request:Request,patientId:string){
 if(isolatedPreviewRequired(process.env))return;
 if(!isClinicalId(patientId))return;
 const cookie=request.headers.get('cookie')||'';const origin=new URL(request.url).origin;
 after(async()=>{try{const response=await fetch(origin+'/api/clinical/summary',{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify({patient_id:patientId})});if(!response.ok)console.error('clinical_summary_background_failed',{status:response.status})}catch{console.error('clinical_summary_background_failed',{code:'background_request_failed'})}});
}
async function handleGET(request:Request){
 if(process.env.CLINICAL_DATA_MODE==='real')return errorJson({error:'Αυτός ο χώρος δέχεται μόνο φανταστικά δεδομένα. Η πραγματική κλινική πρόσβαση δεν έχει ενεργοποιηθεί.'},{status:403});
 const url=new URL(request.url); const tester=testerOf(url.searchParams.get('tester')); if(!tester)return errorJson({error:'Λείπει η δοκιμαστική ταυτότητα.'},{status:400});
 try{const patient=url.searchParams.get('patient');return Response.json(patient?{bundle:await patientReadBundle(tester,patient,{bundle:patientBundle,rpc,request:clinicalRequest})}:{patients:await listPatientRows(tester)})}catch(error){return failure(error)}
}
async function handlePOST(request:Request){
 if(process.env.CLINICAL_DATA_MODE==='real')return errorJson({error:'Η πραγματική κλινική πρόσβαση δεν έχει ενεργοποιηθεί.'},{status:403});
 const body=await request.json().catch(()=>({})); const tester=testerOf(body.tester); if(!tester)return errorJson({error:'Λείπει η δοκιμαστική ταυτότητα.'},{status:400});
 try{

  switch(body.action){
   case 'save_document': return Response.json({section:first(await rpc('demo_session_save_document',{p_tester:tester,p_session:body.session_id,p_section:body.section_key,p_document:body.document,p_expected_version:body.expected_version??null}))});
   case 'approve_proposal': {const section=first<{patient_id:string}>(await rpc('demo_proposal_approve',{p_tester:tester,p_id:body.proposal_id,p_text:String(body.text||''),p_mode:body.mode,p_expected_version:body.expected_version??null}));queueSummary(request,section.patient_id);return Response.json({section})}
   case 'addendum': {const addendum=first<{patient_id:string}>(await rpc('demo_addendum_create',{p_tester:tester,p_session:body.session_id,p_request:body.request_id,p_kind:body.kind,p_reason:String(body.reason||''),p_content:String(body.content||'')}));queueSummary(request,addendum.patient_id);return Response.json({addendum})}
   case 'correct_session': {const expectedCount=Number(body.expected_count);if(!Number.isInteger(expectedCount)||expectedCount<0)return errorJson({error:'Η έκδοση της καταγραφής δεν είναι έγκυρη.'},{status:400});const correction=first<{patient_id:string}>(await rpc('demo_session_correction_create_v2',{p_tester:tester,p_session:body.session_id,p_request:body.request_id,p_reason:String(body.reason||''),p_patch:body.patch||{},p_expected_count:expectedCount}));queueSummary(request,correction.patient_id);return Response.json({correction})}
   case 'create_patient':{
    if(!isClinicalId(body.request_id))return errorJson({error:'Η ενέργεια δεν αποθηκεύτηκε. Δοκιμάστε ξανά.',code:'request_id_required'},{status:400});
    const firstName=String(body.first_name||'').trim(); const age=body.age===''||body.age==null?null:Number(body.age);
    if(!firstName||(age!==null&&(!Number.isInteger(age)||age<0||age>120)))return errorJson({error:'Συμπληρώστε έγκυρα βασικά στοιχεία.'},{status:400});
    return Response.json({patient:await createPatient(tester,{first_name:firstName,last_name:String(body.last_name||'').trim(),age,phone:String(body.phone||'').trim(),landline:String(body.landline||'').trim(),contact_phone:String(body.contact_phone||'').trim(),amka:String(body.amka||'').trim(),address:String(body.address||'').trim(),email:String(body.email||'').trim(),chief_complaint:String(body.chief_complaint||'').trim()},body.request_id)});
   }
   case 'update_patient':{
    const firstName=String(body.first_name||'').trim(); const age=body.age===''||body.age==null?null:Number(body.age);
    if(!firstName||(age!==null&&(!Number.isInteger(age)||age<0||age>120)))return errorJson({error:'Συμπληρώστε έγκυρα στοιχεία ασθενή.'},{status:400});
    {const patient=first<{patient_id?:string}>(await rpc('demo_patient_update_v2',{p_tester:tester,p_patient:body.patient_id,p_first_name:firstName,p_last_name:String(body.last_name||'').trim(),p_age:age,p_phone:String(body.phone||'').trim(),p_landline:String(body.landline||'').trim(),p_contact_phone:String(body.contact_phone||'').trim(),p_amka:String(body.amka||'').trim(),p_address:String(body.address||'').trim(),p_email:String(body.email||'').trim(),p_complaint:String(body.chief_complaint||'').trim(),p_expected_updated_at:body.expected_updated_at||null}));queueSummary(request,String(patient.patient_id||body.patient_id));return Response.json({patient})}
   }
   case 'start_session': {
    if(body.request_id){if(!isClinicalId(body.request_id)||!isClinicalId(body.patient_id))return Response.json({error:'Η ταυτότητα της νέας επίσκεψης δεν είναι έγκυρη.'},{status:400});return Response.json({session:first(await rpc('demo_visit_create',{p_tester:tester,p_patient:body.patient_id,p_type:body.session_type,p_request:body.request_id,p_appointment:body.appointment_id||null}))})}
    return Response.json({session:first(await rpc(body.appointment_id?'demo_calendar_start_session':'demo_session_start',body.appointment_id?{p_tester:tester,p_event:body.appointment_id}:{p_tester:tester,p_patient:body.patient_id,p_type:body.session_type}))});
   }
   case 'save_section': return Response.json({section:first(await rpc('demo_session_save_section',{p_tester:tester,p_session:body.session_id,p_section:body.section_key,p_content:String(body.content||''),p_source:body.source||'manual',p_expected_version:body.expected_version??null}))});
   case 'save_risk': return Response.json({risk:first(await rpc('demo_session_save_risk_tree',{p_tester:tester,p_session:body.session_id,p_risk:body.risk||{},p_expected_version:body.expected_version??null}))});
   case 'save_history': {const history=first(await rpc('demo_history_save',{p_tester:tester,p_patient:body.patient_id,p_history:body.history||{},p_expected_version:body.expected_version??null}));queueSummary(request,body.patient_id);return Response.json({history})}
   case 'medication_history': {const medication=first(await rpc('demo_medication_record_history',{p_tester:tester,p_patient:body.patient_id,p_session:body.session_id||null,p_name:String(body.name||'').trim(),p_dose:Number(body.dose),p_unit:String(body.unit||'mg'),p_frequency:String(body.frequency||''),p_started:body.started_on,p_stopped:body.stopped_on,p_reason:String(body.reason||'')}));queueSummary(request,body.patient_id);return Response.json({medication})}
   case 'medication_start': {const medication=first(await rpc('demo_medication_start',{p_tester:tester,p_patient:body.patient_id,p_session:body.session_id||null,p_name:String(body.name||'').trim(),p_dose:Number(body.dose),p_unit:String(body.unit||'mg').trim(),p_frequency:String(body.frequency||'').trim(),p_effective:body.effective_on,p_reason:String(body.reason||'').trim()}));queueSummary(request,body.patient_id);return Response.json({medication})}
   case 'medication_event': {const medication=first<{patient_id:string}>(await rpc('demo_medication_event_write',{p_tester:tester,p_medication:body.medication_id,p_session:body.session_id||null,p_type:body.event_type,p_dose:body.dose??null,p_unit:body.unit??null,p_frequency:body.frequency??null,p_effective:body.effective_on,p_reason:String(body.reason||''),p_expected_version:body.expected_version,p_replace:body.replace_id||null,p_cancel:body.cancel===true}));queueSummary(request,medication.patient_id);return Response.json({medication})}
   case 'medication_change': {const medication=first<{patient_id:string}>(await rpc('demo_medication_change',{p_tester:tester,p_medication:body.medication_id,p_session:body.session_id||null,p_dose:Number(body.dose),p_unit:String(body.unit||'mg').trim(),p_frequency:String(body.frequency||'').trim(),p_effective:body.effective_on,p_reason:String(body.reason||'').trim()}));queueSummary(request,medication.patient_id);return Response.json({medication})}
   case 'medication_stop': {const medication=first<{patient_id:string}>(await rpc('demo_medication_stop',{p_tester:tester,p_medication:body.medication_id,p_session:body.session_id||null,p_effective:body.effective_on,p_reason:String(body.reason||'').trim()}));queueSummary(request,medication.patient_id);return Response.json({medication})}
   case 'initial_side_effect_edit': return Response.json({side_effect:first(await rpc('demo_initial_side_effect_edit',{p_tester:tester,p_session:body.session_id,p_id:body.side_effect_id,p_effect:String(body.effect||'').trim(),p_expected_updated_at:body.expected_updated_at}))});
   case 'medication_side_effect_resolve': {const side_effect=first<{patient_id:string}>(await rpc('demo_medication_side_effect_resolve',{p_tester:tester,p_id:body.side_effect_id,p_resolved_on:body.resolved_on}));queueSummary(request,side_effect.patient_id);return Response.json({side_effect})}
   case 'medication_side_effect': {const side_effect=first<{patient_id:string}>(await rpc('demo_medication_side_effect_add',{p_tester:tester,p_medication:body.medication_id,p_session:body.session_id||null,p_effect:String(body.effect||'').trim(),p_severity:body.severity||'moderate',p_impact:String(body.impact||'').trim(),p_noted_on:body.noted_on,p_note:String(body.note||'').trim()}));queueSummary(request,side_effect.patient_id);return Response.json({side_effect})}
   case 'finish_session_later': {
    const task=first(await rpc('demo_task_for_session',{p_tester:tester,p_session:body.session_id}));
    return Response.json({ok:true,task});
   }
   case 'revise_context': return Response.json({revision:first(await rpc('demo_context_revise',{p_tester:tester,p_session:body.source_session_id,p_request:body.request_id,p_action:body.context_action,p_content:body.content||'',p_expected_revision:body.expected_revision}))});
   case 'save_closure': {const session=first(await rpc('demo_closure_save',{p_tester:tester,p_session:body.session_id,p_value:body.value,p_expected_version:body.expected_version}));return Response.json({session})}
   case 'finalize_closure': {const session=first<{patient_id:string}>(await rpc('demo_visit_register',{p_tester:tester,p_session:body.session_id,p_expected_version:body.expected_version,p_confirmed:body.confirmed,p_expected_closure_version:body.expected_closure_version??null}));confirmedCompletion(session,body.session_id);queueSummary(request,session.patient_id);return Response.json({session})}
   case 'finalize_session': {const session=first<{patient_id:string}>(await rpc('demo_visit_register',{p_tester:tester,p_session:body.session_id,p_expected_version:Number(body.expected_version),p_confirmed:true,p_expected_closure_version:null}));confirmedCompletion(session,body.session_id);queueSummary(request,session.patient_id);return Response.json({session})}
   default:return errorJson({error:'Άγνωστη ενέργεια.'},{status:400});
  }
 }catch(error){return failure(error)}
}

export const GET = withPilot(handleGET);
export const POST = withPilot(handlePOST);


