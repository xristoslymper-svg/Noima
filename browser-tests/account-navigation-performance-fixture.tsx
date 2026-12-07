import React from 'react';
import {createRoot} from 'react-dom/client';
import LocaleProvider from '../i18n/LocaleProvider';
import messages from '../i18n/messages/el.json';
import AccountSessionBoundary from '../components/AccountSessionBoundary';
function navigate(path:string){history.pushState(null,'',path);window.dispatchEvent(new Event('noima:test:path'))}
createRoot(document.getElementById('root')!).render(<LocaleProvider initialLocale="el" initialMessages={messages}><AccountSessionBoundary><main data-testid="clinical-content"><h1>Φανταστικός φάκελος</h1><button onClick={()=>navigate('/patients')}>Μητρώο</button><button onClick={()=>navigate('/patients/demo/20000000-0000-4000-8000-000000000001')}>Καρτέλα</button><button onClick={()=>navigate('/calendar')}>Ημερολόγιο</button></main></AccountSessionBoundary></LocaleProvider>);
