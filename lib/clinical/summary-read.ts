import type {PatientBundle} from '../patients/demo-runtime';
import type {ClinicalCard} from './clinical-card';
import {buildClinicalCard} from './clinical-card.ts';
import {withSummarySources} from './summary-sources.ts';
import {receivedPatientHistories,type ReceivedHistory} from '../intake/patient-report.ts';
import {emptyHistory} from '../intake/history.ts';
import {confirmedPriorCourse,type PriorCourseRecord} from './prior-course-record.ts';
import {buildSummaryContext,summaryContextHash,summaryReadiness,canonicalSummaryFindings,clinicDay,SUMMARY_POLICY_VERSION,type Finding,type Evidence} from './summary-context.ts';

export type ClinicalSummaryRead={card:ClinicalCard;mode:string;context_hash:string;reason?:string|null;findings?:Finding[];sources?:Evidence[];generated_at?:string;as_of?:string};
export type PatientReadPresentation={
 version:1;patient_id:string;workspace_id:string;clinical_day:string;
 summary:{status:'ready';data:ClinicalSummaryRead}|{status:'unavailable'};
 reportedHistories:{status:'ready';records:ReceivedHistory[]}|{status:'unavailable'};
 priorCourse?:{status:'ready';record:PriorCourseRecord|null}|{status:'unavailable'};
};
type Reader=(name:string,args:Record<string,unknown>)=>Promise<unknown>;
type CacheRow={tester_id:string;patient_id:string;context_hash:string;findings:Finding[];sources:Evidence[];generated_at:string;model:string;policy_version:number;updated_at:string};
type Settled={ok:true;value:unknown}|{ok:false;error:unknown};
const settled=(promise:Promise<unknown>):Promise<Settled>=>promise.then(value=>({ok:true,value}),error=>({ok:false,error}));
const unwrap=(result:Settled)=>{if(!result.ok)throw result.error;return result.value};
const historyKeys=Object.keys(emptyHistory);
function historySnapshot(raw:unknown,tester:string,patient:string):ReceivedHistory[]{
 if(!Array.isArray(raw))throw new Error('summary_sources_unavailable');
 const records=raw as (ReceivedHistory&{patient_id?:string;tester_id?:string})[];
 if(records.some(row=>row.patient_id&&row.patient_id!==patient||row.tester_id&&row.tester_id!==tester))throw new Error('summary_source_identity_mismatch');
 // Whitelist the same clinical answers used by synthesis; never send invitation
 // tokens, delivery credentials or unrelated intake columns to a patient page.
 return receivedPatientHistories(records).map(row=>({
  id:row.id,status:row.status,tools:[...row.tools],submitted_at:row.submitted_at,channel:row.channel,
  history_answers:row.history_answers?Object.fromEntries(historyKeys.filter(key=>Object.hasOwn(row.history_answers!,key)).map(key=>[key,(row.history_answers as Record<string,unknown>)[key]])):null,
 }));
}
/** The identical read-only response previously computed by GET view=brief. */
export async function summaryReadResult(bundle:PatientBundle,cached:CacheRow|null):Promise<ClinicalSummaryRead>{
 const context=buildSummaryContext(bundle),hash=await summaryContextHash(bundle,context.day);
 if(cached&&cached.context_hash===hash&&cached.policy_version===SUMMARY_POLICY_VERSION)return {...cached,card:buildClinicalCard(bundle,context,cached.findings,true),mode:'synthesis',reason:null};
 return {card:buildClinicalCard(bundle,context),findings:canonicalSummaryFindings(context),sources:context.sources,context_hash:hash,mode:'canonical',reason:summaryReadiness(bundle,context)||'summary_pending',as_of:context.day};
}
/**
 * One verified workspace read supplies the chart and its read-only presentation.
 * All reads start together, remain request-local, and use the existing owner-
 * checked RPCs. No browser-provided chart/hash is trusted as canonical evidence.
 */
export async function patientReadBundle(tester:string,patient:string,reads:{bundle:(tester:string,patient:string)=>Promise<PatientBundle>;rpc:Reader;request:(path:string)=>Promise<unknown>}):Promise<PatientBundle>{
 const args={p_tester:tester,p_patient:patient};
 const prior=settled(reads.rpc('demo_prior_course_get',args));
 const intake=settled(reads.rpc('demo_intake_list',args));
 const cached=settled(reads.request('demo_clinical_summary_cache?select=*&tester_id=eq.'+encodeURIComponent(tester)+'&patient_id=eq.'+encodeURIComponent(patient)+'&limit=1'));
 const [base,priorResult,intakeResult,cacheResult]=await Promise.all([reads.bundle(tester,patient),prior,intake,cached]);
 if(base.patient.id!==patient||base.patient.tester_id!==tester)throw new Error('patient_read_identity_mismatch');
 let bundle=base;
 let priorCourse:NonNullable<PatientReadPresentation['priorCourse']>={status:'unavailable'};
 try{const raw=unwrap(priorResult),row=Array.isArray(raw)?raw[0]:raw;priorCourse={status:'ready',record:row?confirmedPriorCourse(row,patient,tester):null}}catch{/* This source has independent availability from synthesis/cache. */}
 let history:PatientReadPresentation['reportedHistories']={status:'unavailable'};
 try{history={status:'ready',records:historySnapshot(unwrap(intakeResult),tester,patient)}}catch{/* Fail this optional source closed; retain the independently verified chart. */}
 let summary:PatientReadPresentation['summary']={status:'unavailable'};
 try{
  bundle=await withSummarySources(base,tester,async name=>{
   if(name==='demo_prior_course_get')return unwrap(priorResult);
   if(name==='demo_intake_list')return unwrap(intakeResult);
   throw new Error('unexpected_summary_source');
  });
  const raw=unwrap(cacheResult);
  if(!Array.isArray(raw))throw new Error('summary_cache_unavailable');
  const row=raw[0] as CacheRow|undefined;
  if(row&&(row.tester_id!==tester||row.patient_id!==patient))throw new Error('summary_cache_identity_mismatch');
  summary={status:'ready',data:await summaryReadResult(bundle,row||null)};
 }catch{/* No stale/foreign synthesis replaces the current chart on source failure. */}
 const clinical_day=clinicDay();
 return {...bundle,readPresentation:{version:1,patient_id:patient,workspace_id:tester,clinical_day,summary,reportedHistories:history,priorCourse}};
}



