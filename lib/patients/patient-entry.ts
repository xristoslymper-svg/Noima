import {readRecovery,writeRecovery} from '../clinical/browser-recovery.ts';
import {isClinicalId} from '../clinical/identity.ts';
export const emptyPatientForm={firstName:'',lastName:'',age:'',phone:'',landline:'',contactPhone:'',amka:'',address:'',email:'',complaint:''};
export type PatientForm=typeof emptyPatientForm;
export type PatientIdentity={id:string;first_name:string;last_name:string;reported_age?:number|null;phone?:string;landline?:string;contact_phone?:string;email?:string;registry_number?:number};
export const normalizePatientText=(value:string)=>value.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLocaleLowerCase('el').replace(/\s+/g,' ').trim();
export function patientMatches(patient:PatientIdentity,query:string){
 const text=normalizePatientText(query);if(!text)return true;
 const fields=[patient.first_name,patient.last_name,patient.email||'',String(patient.registry_number||'')];
 const words=text.split(' ');
 if(words.every(word=>normalizePatientText(fields.join(' ')).includes(word)))return true;
 const digits=query.replace(/\D/g,'');
 return digits.length>=2&&/^[-+()\d\s.]+$/.test(query)&&[patient.phone,patient.landline,patient.contact_phone].some(value=>(value||'').replace(/\D/g,'').includes(digits));
}
export function patientIdentityHint(patient:PatientIdentity){
 return [patient.reported_age!=null?patient.reported_age+' ετών':'',patient.phone||patient.landline||patient.contact_phone||'',patient.email||''].filter(Boolean).join(' · ')||'Χωρίς στοιχεία επικοινωνίας';
}
export function possiblePatientMatches(patients:PatientIdentity[],form:PatientForm){
 const first=normalizePatientText(form.firstName),last=normalizePatientText(form.lastName),phone=form.phone.replace(/\D/g,''),email=normalizePatientText(form.email);
 return patients.filter(p=>(first.length>=2&&normalizePatientText(p.first_name)===first&&(!last||normalizePatientText(p.last_name)===last))||(phone.length>=7&&[p.phone,p.landline,p.contact_phone].some(v=>(v||'').replace(/\D/g,'')===phone))||(email.length>3&&normalizePatientText(p.email||'')===email));
}
export const patientFormKey=(owner:string)=>owner?'noima-new-patient:'+owner:null;
export const patientCreationKey=(owner:string)=>owner?'noima-new-patient-request:'+owner:null;
type RecoveryStorage=Pick<Storage,'getItem'|'setItem'|'removeItem'>;
type PatientCreationRequest={id:string;owner:string;payload:string};
const creationField='__creation_request';
function recoveryValue(storage:RecoveryStorage,owner:string):Record<string,unknown>|null{
 const key=patientFormKey(owner);if(!key)return null;
 const raw=readRecovery(storage,key);if(!raw)return null;
 try{const value=JSON.parse(raw);return value&&typeof value==='object'&&!Array.isArray(value)?value:null}catch{return null}
}
function creationRequest(value:Record<string,unknown>|null,owner:string):PatientCreationRequest|null{
 const request=value?.[creationField];
 if(!request||typeof request!=='object'||Array.isArray(request))return null;
 const candidate=request as PatientCreationRequest;
 return candidate.owner===owner&&isClinicalId(candidate.id)&&typeof candidate.payload==='string'?candidate:null;
}
// Operation identity contains no demographics or clinical text. Its lifetime
// follows the unresolved operation, not the 24-hour clinical recovery expiry.
function pendingCreation(storage:RecoveryStorage,owner:string):{id:string;owner:string;version:1}|null{
 const key=patientCreationKey(owner);if(!key)return null;
 const raw=storage.getItem(key);if(!raw)return null;
 try{
  const value=JSON.parse(raw);
  if(value&&typeof value==='object'&&!Array.isArray(value)&&value.version===1&&value.owner===owner&&isClinicalId(value.id))return {id:value.id,owner,version:1};
 }catch{}
 throw new Error('patient_creation_request_unavailable');
}
// This signature is for recovery/advisory behavior only. The database binds the
// request key to the canonical payload and verified workspace independently.
function creationPayload(value:PatientForm){
 return JSON.stringify(Object.fromEntries(Object.keys(emptyPatientForm).map(key=>[key,value[key as keyof PatientForm].trim()])));
}
export function isPatientCreationRetry(storage:RecoveryStorage,owner:string,value:PatientForm){
 const request=creationRequest(recoveryValue(storage,owner),owner);
 const pending=pendingCreation(storage,owner);
 // After PHI recovery expires there is no trustworthy advisory payload. Keep
 // ordinary namesake review; the server checks the old UUID against its receipt.
 return !!request&&(!pending||pending.id===request.id)&&request.payload===creationPayload(value);
}
export function preparePatientCreationRequest(storage:RecoveryStorage,owner:string,value:PatientForm,newId:()=>string=()=>crypto.randomUUID()){
 const key=patientFormKey(owner);if(!key)throw new Error('patient_creation_owner_required');
 const prior=creationRequest(recoveryValue(storage,owner),owner);
 const pending=pendingCreation(storage,owner);
 if(pending&&prior&&pending.id!==prior.id)throw new Error('patient_creation_request_unavailable');
 const request={id:pending?.id||prior?.id||newId(),owner,payload:creationPayload(value)};
 if(!isClinicalId(request.id))throw new Error('invalid_patient_creation_request');
 // Persist before the network call. A lost response or page refresh must reuse
 // this key even after PHI expiry; editing fields does not start a new intent.
 // Explicit discard or an acknowledged success clears both storage entries.
 storage.setItem(patientCreationKey(owner)!,JSON.stringify({id:request.id,owner,version:1}));
 writeRecovery(storage,key,JSON.stringify({...value,[creationField]:request}));
 return request.id;
}
export function recoverPatientForm(storage:RecoveryStorage,owner:string):PatientForm|null{
 const value=recoveryValue(storage,owner);
 if(!value||Object.keys(emptyPatientForm).some(k=>typeof value[k]!=='string'))return null;
 return Object.fromEntries(Object.keys(emptyPatientForm).map(k=>[k,value[k]])) as PatientForm;
}
export function persistPatientForm(storage:RecoveryStorage,owner:string,value:PatientForm){
 const key=patientFormKey(owner);if(!key)return;
 const request=creationRequest(recoveryValue(storage,owner),owner);
 const pending=pendingCreation(storage,owner);
 if(!Object.values(value).some(Boolean)&&!request&&!pending){clearPatientForm(storage,owner);return}
 writeRecovery(storage,key,JSON.stringify({...value,...(request?{[creationField]:request}:{})}));
}
export function clearPatientForm(storage:Pick<Storage,'removeItem'>,owner:string){
 const key=patientFormKey(owner);if(key){storage.removeItem(key);storage.removeItem(key+':expires');storage.removeItem(patientCreationKey(owner)!)}
}
export const clinicDay=(value:string)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
export function hasOlderDraft(drafts:{started_at:string}[],now=new Date().toISOString()){return drafts.some(d=>clinicDay(d.started_at)<clinicDay(now))}

