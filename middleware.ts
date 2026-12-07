import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseUrl, supabaseKey } from './lib/pilot/config';
import {resolveLocale, localeCookie} from './i18n/config';
import {recipientLocale} from './i18n/recipient';
import {mobileV2Enabled} from './components/mobile/mobile-v2';
import {previewApiIsolationRequired,previewApiAllowed} from './lib/pilot/preview-api-policy';

export async function middleware(request:NextRequest) {
  // Previously API routes bypassed this middleware. Keep that behavior outside
  // the isolated branch, and deny unsupported preview APIs before ANY handler,
  // Supabase auth refresh, metadata update or primary-database operation.
  const apiPath=request.nextUrl.pathname;
  if(apiPath==='/api'||apiPath.startsWith('/api/')){
    if(!previewApiIsolationRequired(process.env))return NextResponse.next();
    let action:unknown;
    if(apiPath==='/api/pilot'&&request.method==='POST'){
      const body=await request.clone().json().catch(()=>null);
      action=body&&typeof body==='object'&&!Array.isArray(body)?body.action:undefined;
    }
    if(!previewApiAllowed(process.env,apiPath,request.method,action))return NextResponse.json(
      {error:'Η ενέργεια δεν αποθηκεύτηκε. Δοκιμάστε ξανά.',code:'isolated_preview_operation_unavailable'},
      {status:403,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'}},
    );
    return NextResponse.next();
  }
  if(/^\/iatreio\/[a-z0-9][a-z0-9-]{2,59}\/?$/.test(request.nextUrl.pathname)&&(process.env.VERCEL_ENV==='production'||(process.env.VERCEL_ENV==='preview'&&['codex/public-practice','codex/public-booking-calendar'].includes(process.env.VERCEL_GIT_COMMIT_REF||'')))){const publicHeaders=new Headers(request.headers);publicHeaders.delete('x-noima-locale');publicHeaders.set('x-noima-locale',recipientLocale(request.nextUrl.searchParams.get('lang')));const result=NextResponse.next({request:{headers:publicHeaders}});result.headers.set('Cache-Control','no-store');result.headers.set('X-Robots-Tag','noindex, nofollow');result.headers.set('Referrer-Policy','no-referrer');return result;}
  // Public form only: GET never verifies or consumes an email recovery token.
  if(request.nextUrl.pathname==='/reset-password'){
    const recoveryHeaders=new Headers(request.headers);recoveryHeaders.delete('x-noima-locale');recoveryHeaders.set('x-noima-locale',resolveLocale(request.nextUrl.searchParams.get('lang'),request.cookies.get(localeCookie)?.value));
    const recovery=NextResponse.next({request:{headers:recoveryHeaders}});
    recovery.headers.set('Cache-Control','private, no-store');
    recovery.headers.set('Referrer-Policy','no-referrer');
    recovery.headers.set('X-Robots-Tag','noindex, nofollow');
    return recovery;
  }
  if(request.nextUrl.pathname==='/copilot-evaluation.html'&&process.env.VERCEL_ENV==='preview'){
    const report=NextResponse.next();
    report.headers.set('X-Robots-Tag','noindex, nofollow');
    report.headers.set('Cache-Control','no-store');
    report.headers.set('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
    return report;
  }
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete('x-noima-locale');
  let response=NextResponse.next({request: {headers: requestHeaders}});
  const client=createServerClient(supabaseUrl,supabaseKey,{cookies:{
    getAll:()=>request.cookies.getAll(),
    setAll:values=>{values.forEach(({name,value})=>request.cookies.set(name,value));response=NextResponse.next({request: {headers: new Headers([...requestHeaders, ['cookie', request.cookies.toString()]])}});values.forEach(({name,value,options})=>response.cookies.set(name,value,options));},
  }});
  const {data:{user}}=await client.auth.getUser();
  const path=request.nextUrl.pathname;
  const patientPage=['/assessment','/intake','/tablet'].includes(path);
  const locale = patientPage?recipientLocale(request.nextUrl.searchParams.get('lang')):resolveLocale(request.cookies.get(localeCookie)?.value,user?.user_metadata?.noima_locale);
  requestHeaders.set('x-noima-locale', locale);
  requestHeaders.set('cookie', request.cookies.toString());
  const refreshed = NextResponse.next({request: {headers: requestHeaders}});
  response.cookies.getAll().forEach(cookie => refreshed.cookies.set(cookie));
  response = refreshed;
  const publicPath=path==='/login'||path==='/forgot-password'||patientPage;
  let destination:string|null=null;
  if(!user&&!publicPath) destination='/login';
  if(user&&!patientPage){
    const {data:identity}=await client.rpc('pilot_identity');
    if(identity) {
      response.cookies.set('noima-workspace-id',identity.workspace_id,{sameSite:'lax',secure:request.nextUrl.protocol==='https:',path:'/'});
      if(path==='/login'||path==='/pilot'||path==='/forgot-password') destination=mobileV2Enabled?'/calendar':'/';
    } else if(path!=='/pilot'&&path!=='/login'&&path!=='/account'&&path!=='/reset-password') destination='/pilot';
  }
  if(destination){const redirect=NextResponse.redirect(new URL(destination,request.url));response.cookies.getAll().forEach(c=>redirect.cookies.set(c));response=redirect;}
  response.headers.set('Cache-Control','private, no-store');
  return response;
}
export const config={matcher:['/api/:path*','/((?!api|auth/callback|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|wasm|onnx)$).*)']};

