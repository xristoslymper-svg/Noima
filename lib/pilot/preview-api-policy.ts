// Edge-compatible, pure policy for the one isolated clinical preview.
// No Auth calls, database clients, Node imports or browser-supplied identity.
type Env=Record<string,string|undefined>;
const branch='codex/clinical-persistence-hardening';
export function previewApiIsolationRequired(env:Env){
 // Production keeps the existing API routing/authorization behavior even if a
 // branch-only flag were accidentally copied into production configuration.
 return env.VERCEL_ENV!=='production'&&(env.VERCEL_GIT_COMMIT_REF===branch||env.NOIMA_ISOLATED_CLINICAL_PREVIEW==='true');
}
export function previewApiAllowed(env:Env,pathname:string,method:string,action?:unknown){
 if(!previewApiIsolationRequired(env))return true;
 const verb=method.toUpperCase();
 if(pathname==='/api/auth/options')return verb==='GET';
 // AccountSessionBoundary needs these read-only Auth/membership checks. They do
 // not provision a user, join/reset a workspace or alter account preferences.
 if(pathname==='/api/pilot'){
  if(verb==='GET')return true;
  return verb==='POST'&&typeof action==='string'&&['google','login','logout'].includes(action);
 }
 if(pathname==='/api/patients/demo/visit'||pathname==='/api/patients/demo/prior-course'||pathname==='/api/overview')return verb==='GET';
 if(pathname==='/api/patients/demo/runtime')return verb==='GET'||verb==='POST';
 if(pathname==='/api/patients/demo/custom-section')return verb==='POST';
 return false;
}

