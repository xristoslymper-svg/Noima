import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import LocaleProvider from '../i18n/LocaleProvider';
import el from '../i18n/messages/el.json';
import ClinicalSummary from '../components/patients/ClinicalSummary';
import PriorCourseSection from '../components/patients/PriorCourseSection';
import PatientReportedHistory from '../components/patients/PatientReportedHistory';
import {summaryReadResult} from '../lib/clinical/summary-read';
import {clinicDay} from '../lib/clinical/summary-context';
import type {PatientBundle} from '../lib/patients/demo-runtime';
import seed from './fixtures/warm-patient.json';
import '../app/globals.css';
import '../app/noima-ui.css';
const workspace='10000000-0000-4000-8000-000000000001';
async function prepared(name='Μαρία',note='Εργάζεται ως εκπαιδευτικός.'){
 const bundle=structuredClone(seed) as unknown as PatientBundle;
 bundle.patient={...bundle.patient,id:name==='Μαρία'?'20000000-0000-4000-8000-000000000001':'20000000-0000-4000-8000-000000000002',tester_id:workspace,first_name:name,last_name:'Δείγμα'};
 bundle.sections[0]={...bundle.sections[0],content:bundle.sections[0].content+' '+note};
 bundle.readPresentation={version:1,patient_id:bundle.patient.id,workspace_id:workspace,clinical_day:clinicDay(),summary:{status:'ready',data:await summaryReadResult(bundle,null)},reportedHistories:{status:'ready',records:[{id:'reported-'+name,status:'submitted',tools:['history'],channel:'email',submitted_at:'2026-10-01T10:00:00Z',history_answers:{reasons:[note]}}]}};
 bundle.readPresentation.priorCourse={status:'ready',record:{id:name==='Μαρία'?'60000000-0000-4000-8000-000000000001':'60000000-0000-4000-8000-000000000002',tester_id:workspace,patient_id:bundle.patient.id,version:name==='Μαρία'&&note==='Νεότερη πληροφορία από τον φάκελο.'?2:1,period_label:'2024–2025',content:'Προηγούμενη πορεία για '+name+': σταθερή παρακολούθηση.',created_at:'2026-10-01T10:00:00Z'}};
 (window as unknown as {__summaryPerformanceResult:unknown}).__summaryPerformanceResult=bundle.readPresentation.summary.status==='ready'?bundle.readPresentation.summary.data:null;
 return bundle;
}
const initial=await prepared();
function App(){
 const [bundle,setBundle]=useState(initial),[priorSettled,setPriorSettled]=useState(0);
 const refresh=async()=>{const next=await prepared('Μαρία','Νεότερη πληροφορία από τον φάκελο.');setBundle(next);return next};
 return <LocaleProvider initialLocale="el" initialMessages={el}><main data-prior-settled={priorSettled} style={{maxWidth:1000,margin:'auto',padding:20}}>
  <p>Συνθετική δοκιμή απόδοσης · χωρίς σύνδεση στη βάση</p>
  <h1 data-testid="patient-name">{bundle.patient.first_name} {bundle.patient.last_name}</h1>
  <button onClick={()=>void refresh()}>Ενημέρωση φακέλου</button>
  <button onClick={()=>void prepared('Νίκος','Εργάζεται ως μηχανικός.').then(setBundle)}>Άλλος ασθενής</button>
  <button onClick={()=>void prepared('Μαρία','Νεότερη πληροφορία από τον φάκελο.').then(setBundle)}>Επιστροφή στον ασθενή</button>
  <PatientReportedHistory patientId={bundle.patient.id} snapshot={bundle.readPresentation} reload={refresh} compact/>
  <PriorCourseSection patientId={bundle.patient.id} snapshot={bundle.readPresentation} onSettled={(_,refresh)=>{if(refresh)setPriorSettled(value=>value+1)}}/>
  <ClinicalSummary bundle={bundle} brief readOnly onSessions={()=>{}} onPsychometrics={()=>{}} onMedications={()=>{}} onHistory={()=>{}}/>
 </main></LocaleProvider>;
}
createRoot(document.getElementById('root')!).render(<App/>);



