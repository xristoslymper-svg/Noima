import React,{useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import LocaleFixture from './LocaleFixture';
import PatientWorkspace from '../components/patients/PatientWorkspace';
import '../app/globals.css';
import '../app/clinical-refinement.css';
import '../app/visit-workspace.css';
import '../app/mobile.css';
import '../app/initial-assessment.css';
import '../app/clinical-editor.css';
import '../app/noima-ui.css';

// Only the GitHub fixture changes props. The application component and its DOM
// remain the production workspace; no real service or patient is reachable.
function Fixture(){
 const [patient,setPatient]=useState('10000000-0000-4000-8000-000000000006');
 useEffect(()=>{
  const change=(event:Event)=>{
   const next=(event as CustomEvent<string>).detail;
   history.replaceState({},'', '/patients/demo/'+next+location.search);
   setPatient(next);
  };
  window.addEventListener('qa-patient-change',change);
  return()=>window.removeEventListener('qa-patient-change',change);
 },[]);
 return <LocaleFixture><PatientWorkspace patientRef={patient}/></LocaleFixture>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);

