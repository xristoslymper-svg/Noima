// Server-only adapter for one isolated, fictional preview. Never imported by client components.
export const PREVIEW_BRANCH='codex/clinical-persistence-hardening';
export const PREVIEW_PROJECT='hphxfviibhvdpkogpebw';
type Env=Record<string,string|undefined>;
export type VerifiedPreviewScope={actorId:string;workspace:string};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isolatedPreviewRequired(env:Env){return env.VERCEL_GIT_COMMIT_REF===PREVIEW_BRANCH||env.NOIMA_ISOLATED_CLINICAL_PREVIEW==='true'}
function configuration(env:Env,scope:VerifiedPreviewScope|undefined){
 if(env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!==PREVIEW_BRANCH||env.NOIMA_ISOLATED_CLINICAL_PREVIEW!=='true')throw new Error('isolated_preview_disabled');
 if(env.NOIMA_PREVIEW_SUPABASE_URL!==`https://${PREVIEW_PROJECT}.supabase.co`||!env.NOIMA_PREVIEW_SUPABASE_PUBLISHABLE_KEY||!/^[a-f0-9]{64}$/.test(env.NOIMA_PREVIEW_CLINICAL_ACCESS_TOKEN||''))throw new Error('isolated_preview_unconfigured');
 if(!scope||!uuid.test(scope.actorId)||!uuid.test(scope.workspace))throw new Error('isolated_preview_identity_required');
 return {url:env.NOIMA_PREVIEW_SUPABASE_URL,key:env.NOIMA_PREVIEW_SUPABASE_PUBLISHABLE_KEY,token:env.NOIMA_PREVIEW_CLINICAL_ACCESS_TOKEN,scope};
}
const tables=new Set(['demo_patients','demo_sessions','demo_session_sections','demo_risk_assessments','demo_patient_history','demo_medications','demo_medication_events','demo_medication_side_effects','demo_clinical_entries','demo_session_addenda','demo_session_corrections','demo_calendar_events','demo_clinical_summary_cache']);
const columns=new Set(['tester_id','patient_id','id','session_id','section_key','status','session_type','appointment_type','created_at','updated_at','started_at','scheduled_start','scheduled_end','effective_on','noted_on']);
const operations=new Set(['demo_tester_bootstrap','demo_patient_create_retry','demo_patient_update_v2','demo_visit_create','demo_session_start','demo_visit_register','demo_visit_custom_save','demo_session_save_document','demo_session_save_section','demo_session_save_risk_tree','demo_history_save','demo_closure_save','demo_proposal_create','demo_proposal_approve','demo_addendum_create','demo_session_correction_create_v2','demo_medications_at','demo_medication_revisions_for_patient','demo_assessment_list','demo_context_revisions','demo_prior_course_get','demo_intake_list','demo_patient_bundle_get','demo_overview_state']);
export function previewOperation(path:string,init:RequestInit,workspace:string){
 if(path.startsWith('/')||path.includes('#')||path.length>8000)throw new Error('preview_operation_unavailable');
 const method=(init.method||'GET').toUpperCase();
 if(path.startsWith('rpc/')){
  const operation=path.slice(4);if(method!=='POST'||!operations.has(operation)||typeof init.body!=='string')throw new Error('preview_operation_unavailable');
  const args=JSON.parse(init.body);if(!args||typeof args!=='object'||Array.isArray(args)||JSON.stringify(args).length>120000)throw new Error('invalid_preview_arguments');
  if(args.p_tester!==undefined&&args.p_tester!==workspace)throw new Error('preview_workspace_mismatch');
  if('p_actor'in args||'p_access_token'in args||'p_workspace'in args)throw new Error('invalid_preview_arguments');
  return {operation,args:{...args,p_tester:workspace}};
 }
 const url=new URL(path,'https://preview.invalid/');const table=url.pathname.slice(1);
 if(method!=='GET'||!tables.has(table)||url.origin!=='https://preview.invalid')throw new Error('preview_operation_unavailable');
 const filters:{column:string;operator:string;value:string}[]=[],orders:{column:string;direction:string}[]=[];
 let limit=5000,offset=0,projection:string[]|null=null;
 for(const [column,value]of url.searchParams){
  if(column==='select'){if(value==='*'){projection=null;continue}const names=value.split(',');if(value.length>1000||names.length>60||names.some(name=>!(/^[a-z_]+$/).test(name)))throw new Error('invalid_preview_projection');projection=[...new Set(names)];continue}
  if(column==='limit'||column==='offset'){if(!/^\d{1,5}$/.test(value))throw new Error('invalid_preview_page');if(column==='limit')limit=Number(value);else offset=Number(value);continue}
  if(column==='order'){
   for(const part of value.split(',')){const [name,direction='asc',extra]=part.split('.');if(extra||!columns.has(name)||!['asc','desc'].includes(direction))throw new Error('invalid_preview_order');orders.push({column:name,direction})}continue;
  }
  if(!columns.has(column))throw new Error('invalid_preview_filter');const split=value.indexOf('.'),operator=value.slice(0,split),operand=value.slice(split+1);
  if(split<1||!['eq','lt','gte'].includes(operator)||!operand||operand.length>200)throw new Error('invalid_preview_filter');
  if(column==='tester_id'){if(operator!=='eq'||operand!==workspace)throw new Error('preview_workspace_mismatch');continue}
  filters.push({column,operator,value:operand});
 }
 if(limit<1||limit>5000||offset>50000||filters.length>10||orders.length>3)throw new Error('invalid_preview_page');
 return {operation:'read',args:{table,filters,orders,limit,offset,...(projection?{projection}:{})}};
}
export async function isolatedClinicalRequest(path:string,init:RequestInit={},scope:VerifiedPreviewScope|undefined,env:Env=process.env,fetcher:typeof fetch=fetch){
 const config=configuration(env,scope),{operation,args}=previewOperation(path,init,config.scope.workspace);
 const response=await fetcher(config.url+'/rest/v1/rpc/preview_clinical_gateway',{
  method:'POST',headers:{apikey:config.key,'Content-Type':'application/json'},cache:'no-store',
  signal:AbortSignal.any([AbortSignal.timeout(20000),...(init.signal?[init.signal]:[])]),
  body:JSON.stringify({p_access_token:config.token,p_actor:config.scope.actorId,p_workspace:config.scope.workspace,p_operation:operation,p_args:args}),
 });
 const data=await response.json().catch(()=>null);
 if(!response.ok){const message=typeof data?.message==='string'&&/^[a-z0-9_]+(?::[a-z0-9_]+)?$/.test(data.message)?data.message:'preview_backend_unavailable';throw new Error(message)}
 return data;
}

