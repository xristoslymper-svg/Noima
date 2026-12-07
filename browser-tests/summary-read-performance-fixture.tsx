import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import LocaleProvider from '../i18n/LocaleProvider';
import el from '../i18n/messages/el.json';
import ClinicalSummary from '../components/patients/ClinicalSummary';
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
 (window as unknown as {__summaryPerformanceResult:unknown}).__summaryPerformanceResult=bundle.readPresentation.summary.status==='ready'?bundle.readPresentation.summary.data:null;
 return bundle;
}
const initial=await prepared();
function App(){
 const [bundle,setBundle]=useState(initial);
 const refresh=async()=>{const next=await prepared('Μαρία','Νεότερη πληροφορία από τον φάκελο.');setBundle(next);return next};
 return <LocaleProvider initialLocale="el" initialMessages={el}><main style={{maxWidth:1000,margin:'auto',padding:20}}>
  <p>Συνθετική δοκιμή απόδοσης · χωρίς σύνδεση στη βάση</p>
  <h1 data-testid="patient-name">{bundle.patient.first_name} {bundle.patient.last_name}</h1>
  <button onClick={()=>void refresh()}>Ενημέρωση φακέλου</button>
  <button onClick={()=>void prepared('Νίκος','Εργάζεται ως μηχανικός.').then(setBundle)}>Άλλος ασθενής</button>
  <PatientReportedHistory patientId={bundle.patient.id} snapshot={bundle.readPresentation} reload={refresh} compact/>
  <ClinicalSummary bundle={bundle} brief readOnly onSessions={()=>{}} onPsychometrics={()=>{}} onMedications={()=>{}} onHistory={()=>{}}/>
 </main></LocaleProvider>;
}
createRoot(document.getElementById('root')!).render(<App/>);

