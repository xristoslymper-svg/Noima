'use client';
import {languageNames} from '@/i18n/config';
import {useLocale,useTranslations} from 'next-intl';

import {useSyntheticChart} from './SyntheticChartContext';
import Link from 'next/link';
import {useEffect,useMemo,useRef,useState} from 'react';
import type {PatientBundle} from '@/lib/patients/demo-runtime';
import {getDemoTesterId} from '@/lib/demo-tester';
import {requestClinicalSummary,clinicalSummaryRetryDelayMs,CLINICAL_SUMMARY_RETRY_DELAY_MS} from '@/lib/clinical/summary-request';
import {buildClinicalCard,type ClinicalCard} from '@/lib/clinical/clinical-card';
import {buildSummaryContext,summaryContextKey,clinicDay} from '@/lib/clinical/summary-context';
import BriefClinicalSummary from './BriefClinicalSummary';
import type {Finding} from '@/lib/clinical/summary-context';
import ClinicalCardView from './ClinicalCardView';
type Props={bundle:PatientBundle;compact?:boolean;overview?:boolean;brief?:boolean;readOnly?:boolean;onSessions:(id?:string)=>void;onPsychometrics:()=>void;onMedications:()=>void;onHistory:()=>void};
type Result={card:ClinicalCard;mode:string;context_hash:string;reason?:string|null;findings?:Finding[];generated_at?:string};
export default function ClinicalSummary({bundle,compact=false,overview=false,brief=false,readOnly=false}:Props){
 const t=useTranslations();
 const locale=useLocale();

 const synthetic=useSyntheticChart();
 const day=clinicDay();
 const snapshot=bundle.readPresentation?.version===1&&bundle.readPresentation.patient_id===bundle.patient.id&&bundle.readPresentation.workspace_id===bundle.patient.tester_id&&bundle.readPresentation.workspace_id===getDemoTesterId()&&bundle.readPresentation.clinical_day===day?bundle.readPresentation:null;
 const managed=Boolean(snapshot);
 const key=useMemo(()=>snapshot?.summary.status==='ready'?snapshot.summary.data.context_hash:summaryContextKey(bundle,day),[bundle,day,snapshot]);
 const latest=useRef({key,snapshot});latest.current={key,snapshot};
 // A managed chart refresh must not cancel/restart an explicit model request.
 // Its request identity follows patient/workspace, not a recreated snapshot.
 const networkKey=managed?snapshot!.workspace_id+':'+bundle.patient.id:key;
 const [retry,setRetry]=useState(0),[refresh,setRefresh]=useState(0);
 const handledRefresh=useRef(0);
 const inFlight=useRef(false);
 const [generating,setGenerating]=useState(false);
 const retryAfter=useRef<{key:string;at:number}|null>(null);
 const [result,setResult]=useState<{key:string;data:Result}|null>(()=>snapshot?.summary.status==='ready'?{key,data:snapshot.summary.data}:null);
 const [state,setState]=useState<'loading'|'ready'|'unavailable'>(()=>snapshot?snapshot.summary.status==='ready'?'ready':'unavailable':'loading');
 useEffect(()=>{if(managed)return;const focus=()=>{if(!inFlight.current)setRetry(n=>n+1)};window.addEventListener('focus',focus);const timer=setInterval(focus,60000);return()=>{window.removeEventListener('focus',focus);clearInterval(timer)}},[managed]);
 useEffect(()=>{
  if(!snapshot||synthetic||inFlight.current||refresh>handledRefresh.current)return;
  retryAfter.current=null;
  if(snapshot.summary.status==='ready'){setResult({key,data:snapshot.summary.data});setState('ready')}
  else{setResult(null);setState('unavailable')}
 },[snapshot,key,synthetic,refresh]);
 useEffect(()=>{
  if(synthetic){setState('ready');return;}
  const force=refresh>handledRefresh.current;
  const requestKey=latest.current.key,managedRequest=Boolean(latest.current.snapshot);
  // Passive reads belong to the owning workspace. No second chart/context API.
  if(managedRequest&&!force)return;
  if(!force&&retryAfter.current?.key===requestKey&&Date.now()<retryAfter.current.at)return;
  const controller=new AbortController();let active=true;inFlight.current=true;setGenerating(force);setState('loading');
  // Count an explicit intent once, even if a patient switch/unmount aborts it.
  if(managedRequest&&force)handledRefresh.current=refresh;
  void requestClinicalSummary<Result>({patientId:bundle.patient.id,tester:getDemoTesterId(),hash:'',force,readOnly:readOnly&&!force,signal:controller.signal}).then(data=>{
   if(!active)return;
   handledRefresh.current=refresh;
   const resultKey=managedRequest&&data.context_hash===latest.current.key?latest.current.key:requestKey;
   const delay=readOnly?0:clinicalSummaryRetryDelayMs(data.mode);
   retryAfter.current=delay?{key:resultKey,at:Date.now()+delay}:null;
   setResult({key:resultKey,data});setState('ready');
  }).catch(()=>{
   if(!active)return;
   handledRefresh.current=refresh;
   retryAfter.current={key:requestKey,at:Date.now()+(readOnly?60000:CLINICAL_SUMMARY_RETRY_DELAY_MS)};
   setState('unavailable');
  }).finally(()=>{if(active){inFlight.current=false;setGenerating(false)}});
  return()=>{active=false;inFlight.current=false;controller.abort()};
 },[networkKey,retry,refresh,bundle.patient.id,synthetic,readOnly]);
 const card=useMemo(()=>state==='ready'&&result?.key===key?result.data.card:buildClinicalCard(bundle,buildSummaryContext(bundle)),[state,result,key,bundle]);
 const reason=result?.key===key?result.data.reason:null;
 const readinessText=reason==='no_completed_visit'?t('clinical.summaryAfterFirstVisit'):reason==='insufficient_notes'?t('clinical.briefNotesSummaryHelp'):reason?t('clinical.summaryUnavailableFallback'):null;
 const hasDraft=bundle.sessions.some(s=>s.status==='draft');
 if(brief)return <BriefClinicalSummary generating={generating} generatedAt={result?.key===key?result.data.generated_at:undefined} unavailable={state==='unavailable'||Boolean(reason&&reason!=='summary_pending')}  card={card} patientId={bundle.patient.id} findings={state!=='unavailable'&&result?.key===key?result.data.findings:undefined} loading={state==='loading'} statusText={state==='unavailable'?t('clinical.summaryRefreshUnconfirmed'):result?.key===key&&result.data.reason==='summary_pending'?t('clinical.summaryPendingExcerpts'):undefined} onRefresh={()=>setRefresh(n=>n+1)}/>;
 return <section className="clinical-summary">
  <header className="clinical-summary-head"><div><span className="summary-editorial-kicker">{compact?t('clinical.beforeVisitKicker'):t('clinical.atAGlanceKicker')}</span><h2>{compact?t('clinical.briefOverview'):t('clinical.currentState')}</h2></div></header>
  {readinessText&&<p className="clinical-summary-notice" role="status">{readinessText}</p>}
  <ClinicalCardView card={card} patientId={bundle.patient.id} compact={compact} overview={overview}/>
  {hasDraft&&<p className="clinical-summary-notice">{t('current.m019')}</p>}
  <footer className="clinical-card-footer"><span role="status">{state==='loading'?t('common.updating'):state==='unavailable'?t('errors.summaryRefresh'):card.synthesized?t('clinical.sourcedSynthesis'):t('clinical.recordEntries')}</span><button title={t('clinical.newAiLanguage',{language:languageNames[locale]})} disabled={state==='loading'} onClick={()=>setRefresh(n=>n+1)}>{t('common.refresh')}</button>{compact&&<Link href={'/patients/demo/'+bundle.patient.id+'?tab=summary'}>{t('clinical.openOverviewLink')}</Link>}</footer>
  <style jsx>{`.clinical-summary-notice{font-size:12px;line-height:1.5;color:#728278;margin:0 0 12px}.clinical-summary-head h2{margin:4px 0 15px;font-size:25px;letter-spacing:-.025em;color:#293e35}.summary-editorial-kicker{font-size:10px;color:#79887e;letter-spacing:.12em}.clinical-card-footer{display:flex;align-items:center;gap:14px;margin-top:12px;font-size:11px;color:#7c897f}.clinical-card-footer span{margin-right:auto}.clinical-card-footer button{border:0;background:none;color:#50745e;cursor:pointer}.clinical-card-footer a{color:#50745e;text-decoration:none}`}</style>
 </section>;
}

