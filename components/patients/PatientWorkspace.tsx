'use client';
import {useUiText} from '@/i18n/use-ui-text';
import {useTranslations} from 'next-intl';
import {useLocale} from 'next-intl';
import {useSystemMessage} from '@/i18n/system-message';
import {isLocale,languageNames,locales,type Locale} from '@/i18n/config';
import visual from './PatientVisual.module.css';
import IntakeLauncher from '@/components/intake/IntakeLauncher';
import TeleconsultationsLink from '@/components/teleconsultations/TeleconsultationsLink';
import {useMobileNavigation} from '@/components/useMobileNavigation';
import MobileClinicalNav from '@/components/mobile/MobileClinicalNav';
import {mobileV2Enabled} from '@/components/mobile/mobile-v2';
import mobileStyles from '@/components/mobile/MobileClinical.module.css';
import PilotProfile from '@/components/PilotProfile';
import AppointmentStartConfirmation from '@/components/calendar/AppointmentStartConfirmation';
import PatientRecordSummary from './PatientRecordSummary';
import {JourneyEntry,JourneyCompletion} from './PatientJourney';
import journeyStyles from './PatientJourney.module.css';
import PatientTimeline from './PatientTimeline';
import PatientTreatment from './PatientTreatment';
import styles from './PatientRecord.module.css';
import {patientRecord} from '@/lib/clinical/patient-record';
import VisitDialog from './VisitDialog';
import PatientAppointmentDialog from './PatientAppointmentDialog';
import {visitStartKey,visitStartRequest} from '@/lib/clinical/visit-start';
import VisitWorkspace from './VisitWorkspace';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import {hasCompletedClinicalHistory,workspaceMeasurementSearch,workspaceSelectedAssessment,workspaceMeasurementsRequested,workspaceLocation,workspaceTransitionSearch,type WorkspaceTab} from '@/lib/clinical/visit-workspace-state';
import { BookOpen, CalendarDays, FileText, History as HistoryIcon, Home, Menu, Pill, Printer, Users, X } from 'lucide-react';
import { getDemoTesterId } from '@/lib/demo-tester';
import type { PatientBundle } from '@/lib/patients/demo-runtime';
import { demoPost } from '@/lib/patients/demo-client';
import {assertRecordIdentity,reconcileRecord} from '@/lib/clinical/record-reconciliation';
import {confirmedCompletion} from '@/lib/clinical/finalization';
import { HistoryPanel } from '@/components/patients/PatientPanels';
import { formatClinicAppointment } from '@/lib/clinic-time';

type Tab=WorkspaceTab;
export default function PatientWorkspace({patientRef,previewBundle}:{patientRef:string;previewBundle?:PatientBundle}){
 const ui=useUiText();

 const locale=useLocale();
 const t=useTranslations();
 const systemMessage=useSystemMessage();
 const [documentLocale,setDocumentLocale]=useState<Locale>('el');

 const [timelineRevision,setTimelineRevision]=useState(0);
 const [appointmentChoiceTele,setAppointmentChoiceTele]=useState(false);
 const [questionnaireOpen,setQuestionnaireOpen]=useState(false);
 const [appointmentOpen,setAppointmentOpen]=useState(false);
 const [pendingStart,setPendingStart]=useState<{appointment:PatientBundle['appointments'][number];type:'initial_assessment'|'follow_up';teleconsultation?:boolean}|null>(null);
 const [completedJourney,setCompletedJourney]=useState<string|null>(null);
 const [backgroundTab,setBackgroundTab]=useState<Exclude<Tab,'record'>>('summary');
 const backgroundTabRef=useRef<Exclude<Tab,'record'>>('summary');
 function rememberBackground(next:Tab){const selected=next==='record'?'timeline':next;backgroundTabRef.current=selected;setBackgroundTab(selected)}
 const visitBeforeNavigate=useRef<(()=>Promise<void>)|null>(null);
 const sectionBeforeNavigate=useRef<(()=>Promise<void>)|null>(null);
 const beforeNavigate=useRef<(()=>Promise<void>)|null>(null);
 beforeNavigate.current=async()=>{await visitBeforeNavigate.current?.();await sectionBeforeNavigate.current?.()};
 const currentUrl=useRef('');
 const historyIndex=useRef(0);const restoringHistory=useRef(false);
 const historyRead=useRef<()=>Promise<void>>(async()=>{});
 const navigationSequence=useRef(0);
 const startingRef=useRef(false);
 const shellLoadSequence=useRef(0);const fullLoadSequence=useRef(0);
 const lastFullReadAt=useRef(0);
 const shellFlight=useRef<{patient:string;owner:string;controller:AbortController;promise:Promise<PatientBundle|null>}|null>(null);
 const fullFlight=useRef<{patient:string;owner:string;controller:AbortController;promise:Promise<PatientBundle|null>}|null>(null);
 const activePatientRef=useRef(patientRef);activePatientRef.current=patientRef;
 const [contextReady,setContextReady]=useState(false); const [visitId,setVisitId]=useState<string|null>(null); const [visitType,setVisitType]=useState<'initial_assessment'|'follow_up'>('initial_assessment'); const [bundle,setBundleState]=useState<PatientBundle|null>(null); const [loading,setLoading]=useState(true); const [error,setError]=useState(''); const [tab,setTabState]=useState<Tab>('summary'); const [mobileNav,setMobileNav]=useMobileNavigation(); const [starting,setStarting]=useState(false);
 const bundleRef=useRef<PatientBundle|null>(null);
 function setBundle(value:PatientBundle|null|((current:PatientBundle|null)=>PatientBundle|null)){const next=typeof value==='function'?value(bundleRef.current):value;bundleRef.current=next;setBundleState(next)}
 const [measurementsOpen,setMeasurementsOpen]=useState(false);
 const [selectedAssessmentId,setSelectedAssessmentId]=useState<string|null>(null);
 const [recordNotice,setRecordNotice]=useState(''); const [appointmentChoices,setAppointmentChoices]=useState<PatientBundle['appointments']>([]);
 // Shell reads are reserved for explicit visit-start preflight. The ordinary
 // workspace open needs a single complete read, not two overlapping snapshots.
 function loadShell():Promise<PatientBundle|null>{
  if(previewBundle){setBundle(previewBundle);setLoading(false);return Promise.resolve(previewBundle)}
  shellFlight.current?.controller.abort();
  const requestedPatient=patientRef,owner=getDemoTesterId(),sequence=++shellLoadSequence.current,controller=new AbortController();
  const flight={patient:requestedPatient,owner,controller,promise:Promise.resolve(null as PatientBundle|null)};shellFlight.current=flight;
  const current=()=>!controller.signal.aborted&&activePatientRef.current===requestedPatient&&getDemoTesterId()===owner&&sequence===shellLoadSequence.current;
  flight.promise=(async()=>{
   try{
    const response=await fetch('/api/patients/demo/visit?tester='+owner+'&patient='+encodeURIComponent(requestedPatient),{cache:'no-store',signal:controller.signal});
    const data=await response.json();if(!current())return null;
    if(!response.ok)throw new Error(data.error||t('errors.recordLoad'));
    assertRecordIdentity(data.bundle,requestedPatient);const fresh=reconcileRecord(bundleRef.current,data.bundle,'shell');setBundle(fresh);setLoading(false);return fresh;
   }catch(cause){if(current())setError(cause instanceof Error?cause.message:t('errors.recordLoad'));return null}
   finally{if(shellFlight.current===flight)shellFlight.current=null}
  })();return flight.promise;
 }
 // Explicit reload callbacks follow writes, so they replace an older read.
 // Passive refreshes instead share the request already in flight.
 function load(replace=true):Promise<PatientBundle|null>{
  if(previewBundle){setBundle(previewBundle);lastFullReadAt.current=Date.now();setContextReady(true);setLoading(false);setError('');return Promise.resolve(previewBundle)}
  const requestedPatient=patientRef,owner=getDemoTesterId(),pending=fullFlight.current;
  if(!replace&&pending&&pending.patient===requestedPatient&&pending.owner===owner&&!pending.controller.signal.aborted)return pending.promise;
  pending?.controller.abort();
  const sequence=++fullLoadSequence.current,controller=new AbortController();
  const flight={patient:requestedPatient,owner,controller,promise:Promise.resolve(null as PatientBundle|null)};fullFlight.current=flight;
  const current=()=>!controller.signal.aborted&&activePatientRef.current===requestedPatient&&getDemoTesterId()===owner&&sequence===fullLoadSequence.current;
  flight.promise=(async()=>{
   try{
    const response=await fetch('/api/patients/demo/runtime?tester='+owner+'&patient='+encodeURIComponent(requestedPatient),{cache:'no-store',signal:controller.signal});
    const data=await response.json();if(!current())return null;
    if(!response.ok)throw new Error(data.error||t('errors.recordLoad'));
    assertRecordIdentity(data.bundle,requestedPatient);const fresh=reconcileRecord(bundleRef.current,data.bundle);setBundle(fresh);lastFullReadAt.current=Date.now();setContextReady(true);setError('');return fresh;
   }catch(cause){if(current())setError(cause instanceof Error?cause.message:t('errors.patientTabLoad'));return null}
   finally{if(current())setLoading(false);if(fullFlight.current===flight)fullFlight.current=null}
  })();return flight.promise;
 }
 function refreshIfStale(next:Tab){if(next!=='record'&&(!contextReady||error||Date.now()-lastFullReadAt.current>=30000))void load(false)}
 function applyLocation(search:string){const location=workspaceLocation(search);if(previewBundle&&location.tab==='record'){setTabState('summary');rememberBackground('summary');setVisitId(null);return;}setMeasurementsOpen(workspaceMeasurementsRequested(search));setSelectedAssessmentId(workspaceSelectedAssessment(search));setPendingStart(null);setAppointmentChoices([]);setCompletedJourney(null);rememberBackground(location.tab);setTabState(location.tab);setVisitId(location.sessionId)}
 function applyTab(next:Tab,sessionId?:string|null,options:{clearAppointment?:boolean}={}){if(next==='record')setRecordNotice('');setMeasurementsOpen(false);setSelectedAssessmentId(null);setError('');setPendingStart(null);setAppointmentChoices([]);setCompletedJourney(null);const selected=sessionId===undefined?visitId:sessionId;setVisitId(selected||null);rememberBackground(next);setTabState(next);const search=workspaceTransitionSearch(window.location.search,next,selected,options);const target=window.location.pathname+search+window.location.hash;const current=window.location.pathname+window.location.search+window.location.hash;if(target!==current){historyIndex.current++;window.history.pushState({...window.history.state,noimaPatientIndex:historyIndex.current},'',target)}currentUrl.current=window.location.href}
 historyRead.current=async()=>{if(restoringHistory.current){restoringHistory.current=false;return}const targetIndex=window.history.state?.noimaPatientIndex;const sequence=++navigationSequence.current;const target=window.location.href;try{await beforeNavigate.current?.();if(sequence!==navigationSequence.current)return;const targetSearch=new URL(target).search;if(sequence!==navigationSequence.current)return;applyLocation(targetSearch);refreshIfStale(workspaceLocation(targetSearch).tab);if(typeof targetIndex==='number')historyIndex.current=targetIndex;currentUrl.current=target}catch(cause){if(sequence!==navigationSequence.current)return;setError(cause instanceof Error?cause.message:'Δεν αποθηκεύτηκε η μη ολοκληρωμένη καταγραφή.');if(typeof targetIndex==='number'&&targetIndex!==historyIndex.current){restoringHistory.current=true;window.history.go(historyIndex.current-targetIndex)}else window.history.replaceState({...window.history.state,noimaPatientIndex:historyIndex.current},'',currentUrl.current)}};
 useEffect(()=>{navigationSequence.current++;shellLoadSequence.current++;fullLoadSequence.current++;visitBeforeNavigate.current=null;sectionBeforeNavigate.current=null;lastFullReadAt.current=0;setBundle(null);setContextReady(false);setVisitId(null);setTabState('summary');rememberBackground('summary');setError('');setRecordNotice('');setLoading(true);currentUrl.current=window.location.href;historyIndex.current=window.history.state?.noimaPatientIndex??0;window.history.replaceState({...window.history.state,noimaPatientIndex:historyIndex.current},'',currentUrl.current);applyLocation(window.location.search);void load(false);const read=()=>{void historyRead.current()};window.addEventListener('popstate',read);return()=>{window.removeEventListener('popstate',read);shellFlight.current?.controller.abort();fullFlight.current?.controller.abort();shellFlight.current=null;fullFlight.current=null;}},[patientRef]);
 useEffect(()=>{const refresh=()=>{if(document.visibilityState==='visible'&&['summary','history'].includes(tab))void load(false)};const timer=setInterval(refresh,30000);window.addEventListener('focus',refresh);return()=>{clearInterval(timer);window.removeEventListener('focus',refresh)}},[patientRef,tab]);
 async function setTab(next:Tab,sessionId?:string|null){if(previewBundle&&next==='record'){setError(t('patients.syntheticReadOnlyVisit'));return false;}if(next==='record'&&sessionId===undefined&&!visitId){const open=bundle?.sessions.filter(s=>s.status==='draft')||[];sessionId=open.length===1?open[0].id:null}const sequence=++navigationSequence.current;try{await beforeNavigate.current?.()}catch(cause){if(sequence===navigationSequence.current)setError(cause instanceof Error?cause.message:t('errors.changesSave'));return false}if(sequence!==navigationSequence.current)return false;applyTab(next,sessionId);refreshIfStale(next);if(!sessionId)window.scrollTo({top:0});return true}

 async function closeRecord(){await setTab(backgroundTabRef.current)}
 async function showMeasurements(assessmentId?:string){if(!await setTab('treatment'))return;const search=workspaceMeasurementSearch(window.location.search,assessmentId);window.history.replaceState({...window.history.state},'',window.location.pathname+search+window.location.hash);currentUrl.current=window.location.href;setSelectedAssessmentId(assessmentId||null);setMeasurementsOpen(true)}
 async function startSession(appointmentId?:string,type=visitType,confirmed=false,teleconsultation=false){
  if(previewBundle||!bundle||startingRef.current)return;
  startingRef.current=true;setStarting(true);setVisitType(type);
  try{
   await beforeNavigate.current?.();
   const activeBundle=await loadShell();
   if(!activeBundle)throw new Error(t('errors.recordRefreshBeforeCreate'));
   const requestedId=appointmentId||new URLSearchParams(window.location.search).get('appointment');
   const requested=requestedId?activeBundle.appointments.find(a=>a.id===requestedId):undefined;
   if(requestedId&&!requested){const clean=workspaceTransitionSearch(window.location.search,tab,visitId,{clearAppointment:true});window.history.replaceState({...window.history.state},'',window.location.pathname+clean+window.location.hash);throw new Error(t('errors.appointmentPatientMismatch'));}
   if(requested&&requested.status!=='scheduled'&&!requested.session_id){const clean=workspaceTransitionSearch(window.location.search,tab,visitId,{clearAppointment:true});window.history.replaceState({...window.history.state},'',window.location.pathname+clean+window.location.hash);throw new Error(t('errors.appointmentInactive'));}
   if(requested?.session_id){if(teleconsultation){window.location.assign('/teleconsultations?patient='+encodeURIComponent(activeBundle.patient.id)+'&session='+encodeURIComponent(requested.session_id));return}navigationSequence.current++;applyTab('record',requested.session_id,{clearAppointment:true});return}
   const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
   const sameDay=activeBundle.appointments.filter(a=>a.status==='scheduled'&&!a.session_id&&new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(a.scheduled_start))===today);
   if(!requestedId&&sameDay.length>1){setAppointmentChoiceTele(teleconsultation);setAppointmentChoices(sameDay);return}
   const appointment=requested||(sameDay.length===1?sameDay[0]:undefined);
   if(appointment&&!appointment.session_id&&new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(appointment.scheduled_start))!==today&&!confirmed){setPendingStart({appointment,type,teleconsultation});return}
   setError('');
   const sessionType=appointment?(appointment.appointment_type==='initial_assessment'?'initial_assessment':'follow_up'):type;
   const operationKey=visitStartKey(getDemoTesterId(),activeBundle.patient.id,sessionType,appointment?.id);
   const requestId=visitStartRequest(sessionStorage,operationKey,()=>crypto.randomUUID());
   const result=await demoPost({action:'start_session',patient_id:activeBundle.patient.id,session_type:sessionType,appointment_id:appointment?.id||null,request_id:requestId}) as {session?:{id?:string}};
   fullLoadSequence.current++;fullFlight.current?.controller.abort();
   setAppointmentChoices([]);const id=result.session?.id;if(!id)throw new Error(t('errors.visitMissingResponse'));
   if(teleconsultation){sessionStorage.removeItem(operationKey);window.location.assign('/teleconsultations?patient='+encodeURIComponent(activeBundle.patient.id)+'&session='+encodeURIComponent(id));return}
   const shell=await loadShell();if(!shell)throw new Error(t('visits.createdRefreshFailed'));sessionStorage.removeItem(operationKey);navigationSequence.current++;applyTab('record',id,{clearAppointment:true});void load();
  }catch(cause){setError(cause instanceof Error?cause.message:t('errors.recordCreate'))}
  finally{startingRef.current=false;setStarting(false)}
 }
 async function handleFinalized(session:PatientBundle['sessions'][number]){
  const current=bundleRef.current;
  if(!current||current.patient.id!==activePatientRef.current)throw new Error(t('errors.recordChangedFinalizing'));
  confirmedCompletion(session,session.id,current.patient.id);
  shellLoadSequence.current++;fullLoadSequence.current++;shellFlight.current?.controller.abort();fullFlight.current?.controller.abort();navigationSequence.current++;setRecordNotice('');
  setBundle(reconcileRecord(current,{...current,sessions:current.sessions.map(row=>row.id===session.id?session:row)}));
  const fresh=await load();if(!fresh)throw new Error(t('visits.finalizedRefreshFailed'));
  confirmedCompletion(fresh.sessions.find(row=>row.id===session.id),session.id,current.patient.id);
  setTimelineRevision(value=>value+1);applyTab('timeline',null,{clearAppointment:true});setCompletedJourney(null);setRecordNotice('Η επίσκεψη καταχωρίστηκε και εμφανίζεται στις Επισκέψεις.');
 }
 if(loading)return <main className="clinical-page"><div className="record-state">{t('patients.loadingClinicalRecord')}</div></main>; if(error&&!bundle)return <main className="clinical-page"><Link href="/patients" className="back">{t('navigation.backToPatients')}</Link><div className="record-state error" role="alert">{systemMessage(error)}</div></main>; if(!bundle)return null;
 async function exportTechnicalRecord(){if(previewBundle)return;try{const r=await fetch('/api/patients/demo/export?tester='+getDemoTesterId()+'&patient='+bundle!.patient.id);if(!r.ok)throw new Error(t('errors.exportFailed'));const url=URL.createObjectURL(await r.blob());const link=document.createElement('a');link.href=url;link.download='noima-patient-'+bundle!.patient.id+'.txt';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}catch(cause){setError(cause instanceof Error?cause.message:t('errors.exportFailed'))}}
 const appointmentRef=typeof window!=='undefined'?new URLSearchParams(window.location.search).get('appointment'):null;
 const intended=bundle.appointments.find(a=>a.id===appointmentRef&&(a.status==='scheduled'||Boolean(a.session_id)));
 const record=patientRecord(bundle); const p=bundle.patient; const drafts=bundle.sessions.filter(s=>s.status==='draft'); const isEstablished=hasCompletedClinicalHistory(bundle);
 return <main className={`app-shell secondary-shell ${styles.patientShell} ${visual.scope}${mobileV2Enabled?` ${mobileStyles.scope}`:``}`} onClickCapture={e=>{const link=(e.target as HTMLElement).closest('a');if(previewBundle&&link?.closest('.patient-workspace-content')){e.preventDefault();e.stopPropagation();setError(t('patients.syntheticReadOnlyExport'));return;}if(!link||e.defaultPrevented||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||link.target==='_blank'||link.hasAttribute('download'))return;const url=new URL(link.href);if(url.origin!==window.location.origin||!beforeNavigate.current)return;e.preventDefault();e.stopPropagation();const sequence=++navigationSequence.current;void beforeNavigate.current!().then(()=>{if(sequence===navigationSequence.current)window.location.assign(url.href)}).catch(cause=>{if(sequence===navigationSequence.current)setError(cause instanceof Error?cause.message:t('errors.changesSave'))})}}><MobileClinicalNav active="patients"/><aside id="app-navigation" role={mobileNav?"dialog":undefined} aria-modal={mobileNav||undefined} aria-label={t('accessibility.mainNavigation')} className={mobileNav?'sidebar mobile-open':'sidebar'}><button className="mobile-nav-close" onClick={()=>setMobileNav(false)} aria-label={t('accessibility.closeMenu')}><X size={20}/></button><div className="brand"><Link href="/" className="brand-mark" aria-label={t('accessibility.goToOverview')} title={t('navigation.overview')}>Ψ</Link><div className="brand-copy"><div className="brand-sub">{t('navigation.tagline')}</div></div></div><nav className="nav"><Link href="/" className="nav-item"><Home size={19}/><span>{t('navigation.overview')}</span></Link><Link href="/calendar" className="nav-item"><CalendarDays size={19}/><span>{t('navigation.calendar')}</span></Link><Link href="/patients" className="nav-item active"><Users size={19}/><span>{t('navigation.patients')}</span></Link><Link href="/psychometrics" className="nav-item"><BookOpen size={19}/><span>{t('navigation.library')}</span></Link><TeleconsultationsLink/></nav></aside>{mobileNav&&<button className="mobile-nav-backdrop" tabIndex={-1} aria-label={t('accessibility.closeMenu')} onClick={()=>setMobileNav(false)}/>}<section className={`workspace ${styles.workspace} ${journeyStyles.workspace}`}><header className="topbar"><button className="mobile-menu-button" aria-expanded={mobileNav} aria-controls="app-navigation" onClick={()=>setMobileNav(true)} aria-label={t('accessibility.openMenu')}><Menu size={21}/></button><PilotProfile/></header><div className="generic-patient-page">
  {previewBundle&&<p className="record-state" role="status">{t('current.m052')}</p>}
  <div className={`patient-hero compact ${styles.identity} ${styles.hero} ${tab==='record'?journeyStyles.focusedHero:''}`}><div><span className="kicker">{t('common.fictionalData')}</span><h1>{p.first_name} {p.last_name}</h1><p className="patient-record-context">{t('polish.m053')}{p.reported_age!==null?` · ${p.reported_age}${t('polish.m054')}`:``}{!isEstablished?t('polish.m055'):``}{p.amka?`${t('polish.m056')}${p.amka.slice(-4)}`:``}</p>{record.latestVisit&&<p className={styles.headerNote}>{t('patients.lastVisitPrefix')} {formatClinicAppointment(record.latestVisit.started_at,locale)}</p>}{record.nextAppointment&&<p className={styles.headerNote}>{t('calendar.nextAppointmentPrefix')} {formatClinicAppointment(record.nextAppointment.scheduled_start,locale)}</p>}</div>{tab!=='record'&&<JourneyEntry bundle={bundle} intended={intended} disabled={starting||Boolean(previewBundle)} onResume={id=>void setTab('record',id)} onStart={id=>void startSession(id,isEstablished?'follow_up':'initial_assessment')} onAppointment={()=>setAppointmentOpen(true)} onQuestionnaire={()=>setQuestionnaireOpen(true)} onTeleconsultation={()=>void startSession(intended?.id,isEstablished?'follow_up':'initial_assessment',false,true)}/>}</div>{error&&<div className="record-state error" role="alert">{systemMessage(error)}</div>}
  {recordNotice&&tab!=='record'&&<div className="record-state saved-draft" role="status">{systemMessage(recordNotice)}</div>}<div className={`patient-workspace-shell ${styles.shell}`}><nav className={styles.tabs+' '+journeyStyles.tabs} aria-label={t('accessibility.recordTabs')}><Nav active={backgroundTab==='summary'} onClick={()=>void setTab('summary')} icon={<FileText size={16}/>} label={t('clinical.summary')}/><Nav active={backgroundTab==='timeline'} onClick={()=>void setTab('timeline')} icon={<HistoryIcon size={16}/>} label={t('visits.title')}/><Nav active={backgroundTab==='treatment'} onClick={()=>void setTab('treatment')} icon={<Pill size={16}/>} label={t('clinical.treatmentPlan')}/><Nav active={backgroundTab==='history'} onClick={()=>void setTab('history')} icon={<BookOpen size={16}/>} label={t('patients.detailsHistory')}/>{!previewBundle&&<details className={styles.more}><summary aria-label={t('documents.moreExportOptions')} title={t('common.more')}>⋯</summary><div className={styles.exportMenu}><a className={styles.menuItem} href={'/api/patients/demo/export?tester='+encodeURIComponent(getDemoTesterId())+'&patient='+encodeURIComponent(bundle.patient.id)+'&format=print&lang='+documentLocale} target="_blank" rel="noopener noreferrer" aria-label={t('documents.printRecordHelp')}><Printer size={16}/><span>{t('documents.printPdf')}</span></a><button type="button" onClick={()=>void exportTechnicalRecord()} aria-label={t('documents.technicalCopyHelp')}><FileText size={16}/><span>{t('documents.dataCopyTxt')}</span></button></div></details>}</nav>
   <div className={`patient-workspace-content ${styles.contentSurface} ${journeyStyles.folderSurface}`}><fieldset disabled={Boolean(previewBundle)&&backgroundTab!=='timeline'} style={{border:0,padding:0,margin:0,minWidth:0}}>{!contextReady&&<p role="status">{t('patients.loadingLongitudinalRecord')}</p>}{contextReady&&<>
    {backgroundTab==='summary'&&<PatientRecordSummary bundle={bundle} reload={load} onTimeline={()=>void setTab('timeline')} onVisit={(id)=>void setTab('record',id)} onMeasurements={(id)=>void showMeasurements(id)} onTreatment={()=>void setTab('treatment')} onHistory={()=>void setTab('history')}/>}
    {backgroundTab==='timeline'&&<PatientTimeline key={timelineRevision} readOnly={Boolean(previewBundle)} bundle={bundle} selectedSessionId={null} onVisit={(id)=>void setTab('record',id)} onMeasurements={(id)=>void showMeasurements(id)} onTreatment={()=>void setTab('treatment')} viewer={null} beforeNavigate={sectionBeforeNavigate} priorCourseEnabled={!previewBundle} onPriorCourseSettled={(warning,saved)=>{setError(current=>current===warning?'':current);if(saved)void load()}}/>}
    {backgroundTab==='treatment'&&<PatientTreatment bundle={bundle} reload={load} beforeNavigate={sectionBeforeNavigate} measurementsOpen={measurementsOpen} selectedAssessmentId={selectedAssessmentId} onVisit={id=>void setTab('record',id)}/>}
    {backgroundTab==='history'&&<HistoryPanel bundle={bundle} reload={load} beforeNavigate={sectionBeforeNavigate}/>}

   </>}</fieldset></div><VisitDialog open={tab==='record'} onClose={closeRecord}><section hidden={tab!=='record'} className={journeyStyles.visitSurface+' patient-visit-surface'} aria-labelledby="record-dialog-title"><header className={styles.recordDialogHeader} data-record-header><div><h2 id="record-dialog-title">{t('visits.visitRecord')}</h2><p>{p.first_name} {p.last_name}{visitId&&bundle.sessions.find(s=>s.id===visitId)&&<span> · {bundle.sessions.find(s=>s.id===visitId)!.session_type==='initial_assessment'?t('visits.initialAssessment'):t('visits.followup')}</span>}{visitId&&bundle.sessions.find(s=>s.id===visitId)?' · '+formatClinicAppointment(bundle.sessions.find(s=>s.id===visitId)!.started_at,locale):''}</p></div><div className={styles.recordDialogControls} data-record-controls><PilotProfile compact/><button type="button" onClick={()=>void closeRecord()} aria-label={t('accessibility.closeVisitToRecord')}><span>{t('current.m053')}</span></button></div></header>{error&&<div className="record-state error" role="alert">{ui(error)}</div>}    {tab==='record'&&!visitId&&<section className="record-entry"><h2>{t('visits.record')}</h2>{intended?.session_id?<button onClick={()=>void setTab('record',intended.session_id)}>{t('visits.openRecordPrefix')} {formatClinicAppointment(intended.scheduled_start,locale)}</button>:drafts.length>0?<><p>{t('current.m054')}</p>{drafts.map(s=><button key={s.id} onClick={()=>void setTab('record',s.id)}>{s.session_type==='initial_assessment'?t('visits.initialAssessment'):t('visits.followup')} · {formatClinicAppointment(s.started_at,locale)}</button>)}</>:<button disabled={starting} onClick={()=>void startSession(intended?.id,isEstablished?'follow_up':'initial_assessment')}>{isEstablished?t('visits.newFollowup'):t('visits.newInitialAssessment')}</button>}</section>}<div> {tab==='record'&&completedJourney&&bundle.sessions.find(s=>s.id===completedJourney)?.status==='completed'&&<JourneyCompletion session={bundle.sessions.find(s=>s.id===completedJourney)!} onSummary={()=>void setTab('summary')} onRead={()=>setCompletedJourney(null)}/>}
 {visitId&&<div className={journeyStyles.editorLayout}><div hidden={Boolean(completedJourney)}><VisitWorkspace embedded beforeNavigate={visitBeforeNavigate} key={visitId} sessionId={visitId} patientId={p.id} context={contextReady?bundle:null} reloadContext={load} onDeferred={async(_,reason)=>{navigationSequence.current++;setRecordNotice('Η καταγραφή αποθηκεύτηκε ως μη ολοκληρωμένη καταγραφή και προστέθηκε στις εκκρεμότητές σας.'+(reason?' '+reason:''));applyTab('summary',visitId,{clearAppointment:true})}} onFinalized={handleFinalized} onSelect={(id)=>void setTab('record',id)}/></div></div>}
</div></section></VisitDialog></div>
 </div></section>
 {appointmentOpen&&<PatientAppointmentDialog key={p.id} bundle={bundle} reload={load} onClose={()=>setAppointmentOpen(false)} onSaved={()=>{setAppointmentOpen(false);setRecordNotice('Το ραντεβού αποθηκεύτηκε στο ημερολόγιο για αυτόν τον ασθενή.')}}/>}
 {questionnaireOpen&&<IntakeLauncher patientId={p.id} patientEmail={p.email} subjectLabel={[p.first_name,p.last_name].filter(Boolean).join(' ')} onClose={()=>setQuestionnaireOpen(false)} onDone={()=>{setQuestionnaireOpen(false);void load()}}/>}
 {pendingStart&&<AppointmentStartConfirmation scheduledStart={pendingStart.appointment.scheduled_start} onCancel={()=>setPendingStart(null)} onConfirm={()=>{const pending=pendingStart;setPendingStart(null);void startSession(pending.appointment.id,pending.type,true,pending.teleconsultation)}}/>}
 {appointmentChoices.length>1&&<div className="entry-modal-backdrop" onClick={()=>setAppointmentChoices([])}><section className="entry-modal appointment-choice-modal" onClick={e=>e.stopPropagation()}><button className="entry-close" onClick={()=>setAppointmentChoices([])} aria-label={t('common.close')}><X size={19}/></button><span className="kicker">{t('visits.newRecordKicker')}</span><h2>{t('visits.chooseAppointmentTitle')}</h2><p>{t('visits.chooseAppointmentHelp')}</p><div className="appointment-choice-list">{appointmentChoices.map(a=><button key={a.id} disabled={starting} onClick={()=>void startSession(a.id,visitType,false,appointmentChoiceTele)}><strong>{formatClinicAppointment(a.scheduled_start,locale)}</strong><span>{a.appointment_type==='initial_assessment'?t('visits.initialAssessment'):a.appointment_type==='other'?t('common.other'):t('visits.followup')}</span></button>)}</div><button disabled={starting} onClick={()=>setAppointmentChoices([])}>{t('common.cancel')}</button></section></div>}

 </main>
}
function Nav({active,onClick,icon,label,badge}:{active:boolean;onClick:()=>void;icon:React.ReactNode;label:string;badge?:string}){
 const ui=useUiText();

 const [documentLocale,setDocumentLocale]=useState<Locale>('el');
return <button aria-current={active?'page':undefined} onClick={onClick}><span className={journeyStyles.tabIcon} aria-hidden="true">{icon}</span><span className={journeyStyles.tabLabel}>{ui(label)}</span>{badge&&<i>{badge}</i>}</button>}


