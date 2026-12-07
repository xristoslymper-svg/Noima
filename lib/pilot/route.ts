import {isolatedPreviewRequired} from './isolated-clinical-preview';
import {errorJson} from '@/i18n/errors';
import { pilotClient } from './server';
import { pilotScope } from './request-scope';

// Verify the cookie with Auth; never authorize from a supplied tester ID.
export function withPilot(handler:(request:Request)=>Promise<Response>, publicAssessment=false) {
  const protectedHandler=async (request:Request):Promise<Response> => {
    const mode=process.env.CLINICAL_DATA_MODE?.trim().toLowerCase();
    if(mode&&!['demo','synthetic'].includes(mode))
      return errorJson({error:'Η πραγματική κλινική πρόσβαση δεν έχει ενεργοποιηθεί.',code:'clinical_data_disabled'},{status:403});
    const path=new URL(request.url).pathname;
    if(isolatedPreviewRequired(process.env)&&(!['/api/patients/demo/runtime','/api/patients/demo/custom-section','/api/patients/demo/visit','/api/patients/demo/prior-course','/api/overview'].includes(path)||(['/api/patients/demo/visit','/api/patients/demo/prior-course','/api/overview'].includes(path)&&request.method!=='GET')))return errorJson({error:'Η ενέργεια δεν αποθηκεύτηκε. Δοκιμάστε ξανά.'},{status:503});
    if(process.env.EXTERNAL_AI_ENABLED==='false' && (path==='/api/transcribe'||path==='/api/intake/scan'||path==='/api/calendar/command/parse'||(/^\/api\/clinical\/(extract|polish|closure|summary)(\/|$)/.test(path)&&request.method!=='GET')))
      return errorJson({error:'Η εξωτερική υπηρεσία AI είναι απενεργοποιημένη.',code:'external_ai_disabled'},{status:503});
    return authenticatedHandler(request);
  };
  const authenticatedHandler=async (request:Request):Promise<Response> => {
    if(request.method!=='GET') {
      const origin=request.headers.get('origin');
      const fetchSite=request.headers.get('sec-fetch-site');
      if((origin&&origin!==new URL(request.url).origin)||fetchSite==='cross-site')
        return errorJson({error:'Μη έγκυρη προέλευση.'},{status:403});
    }
    let body:Record<string,unknown>|null=null;
    if (request.headers.get('content-type')?.includes('application/json')) {
      const parsed=await request.clone().json().catch(()=>null);
      if(parsed && typeof parsed==='object' && !Array.isArray(parsed)) body=parsed;
    }
    if(publicAssessment && (body?.action==='open'||body?.action==='submit')) return handler(request);
    const client=await pilotClient();
    const authStarted=Date.now();
    const {data:{user},error}=await client.auth.getUser();
    const authMs=Date.now()-authStarted;
    if(error||!user) return errorJson({error:'Συνδεθείτε για να συνεχίσετε.',code:'unauthenticated'},{status:401});
    const membershipStarted=Date.now();
    const {data:identity,error:membershipError}=await client.rpc('pilot_identity');
    const membershipMs=Date.now()-membershipStarted;
    if(membershipError||!identity) return errorJson({error:'Ολοκληρώστε τη δημιουργία του προσωπικού σας χώρου.',code:'workspace_required'},{status:403});
    const {data:{session}}=await client.auth.getSession();
    if(!session) return errorJson({error:'Η σύνδεση έληξε.'},{status:401});
    const url=new URL(request.url);url.searchParams.set('tester',identity.workspace_id);
    const scoped=new Request(url, {
      method:request.method,headers:request.headers,
      ...(request.method==='GET'||request.method==='HEAD'?{}:{body:body?JSON.stringify({...body,tester:identity.workspace_id}):await request.arrayBuffer()}),
    });
    const readStats={calls:0,elapsedMs:0},handlerStarted=Date.now();
    const response=await pilotScope.run({token:session.access_token,workspace:identity.workspace_id,actorId:user.id,readStats,outputLocale:request.headers.get('x-noima-output-locale')==='en'?'en':'el'},()=>handler(scoped));
    // Numeric, request-local diagnostics only: never emit identities, tokens or clinical text.
    response.headers.append('Server-Timing',`auth;dur=${authMs}, membership;dur=${membershipMs}, handler;dur=${Date.now()-handlerStarted}, db_total;dur=${readStats.elapsedMs}, db_calls;desc="${readStats.calls}"`);
    response.headers.set('Cache-Control','private, no-store');
    return response;
  };
  return async(request:Request):Promise<Response>=>{
    const response=await protectedHandler(request);
    response.headers.set('Cache-Control','private, no-store');
    response.headers.set('Referrer-Policy','no-referrer');
    return response;
  };
}
