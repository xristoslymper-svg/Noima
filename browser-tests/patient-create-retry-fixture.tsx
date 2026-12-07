import React from 'react';
import {createRoot} from 'react-dom/client';
import LocaleFixture from './LocaleFixture';
import NewPatient from '../app/patients/new/page';
import '../app/globals.css';
import '../app/noima-ui.css';
import '../app/clinical-refinement.css';
import '../app/visit-workspace.css';
import '../app/mobile.css';
createRoot(document.getElementById('root')!).render(<LocaleFixture>{location.pathname==='/patients/new'?<NewPatient/>:<p data-testid="patient-created">{location.pathname.split('/').at(-1)}</p>}</LocaleFixture>);

