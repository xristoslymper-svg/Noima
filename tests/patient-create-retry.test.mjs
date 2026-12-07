import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyPatientForm,persistPatientForm,recoverPatientForm,clearPatientForm,isPatientCreationRetry,preparePatientCreationRequest,patientCreationKey} from '../lib/patients/patient-entry.ts';
const storage=()=>{const data=new Map();return {getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}};
const owner='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002';
const first='20000000-0000-4000-8000-000000000001',second='20000000-0000-4000-8000-000000000002';
const form={...emptyPatientForm,firstName:'Μαρία',lastName:'Δείγμα',phone:'6900000001'};
test('creation request is persisted before send and reuses the same key after a lost response and remount',()=>{
 const s=storage();persistPatientForm(s,owner,form);
 assert.equal(isPatientCreationRetry(s,owner,form),false);
 assert.equal(preparePatientCreationRequest(s,owner,form,()=>first),first);
 assert.deepEqual(recoverPatientForm(s,owner),form);
 assert.equal(isPatientCreationRetry(s,owner,form),true);
 assert.equal(preparePatientCreationRequest(s,owner,recoverPatientForm(s,owner),()=>{throw new Error('must not mint a new request')}),first);
});
test('field changes preserve request identity while distinguishing changed payload from identical retries',()=>{
 const s=storage();preparePatientCreationRequest(s,owner,form,()=>first);
 const changed={...form,phone:'6900000002'};
 persistPatientForm(s,owner,changed);
 assert.equal(isPatientCreationRetry(s,owner,changed),false);
 assert.equal(preparePatientCreationRequest(s,owner,changed,()=>second),first);
 assert.equal(isPatientCreationRetry(s,owner,changed),true);
 // Emptying fields is not explicit discard of an uncertain network operation.
 persistPatientForm(s,owner,{...emptyPatientForm});
 assert.equal(preparePatientCreationRequest(s,owner,form,()=>second),first);
});
test('workspace switch cannot reuse the prior workspace request; explicit discard starts a new intent',()=>{
 const s=storage();preparePatientCreationRequest(s,owner,form,()=>first);
 assert.equal(isPatientCreationRetry(s,other,form),false);
 assert.equal(preparePatientCreationRequest(s,other,form,()=>second),second);
 clearPatientForm(s,owner);assert.equal(recoverPatientForm(s,owner),null);
 assert.equal(preparePatientCreationRequest(s,owner,form,()=>second),second);
});
test('η λήξη των κλινικών στοιχείων μετά από 24 ώρες διατηρεί την εκκρεμή ταυτότητα χωρίς παράκαμψη ομώνυμων',()=>{
 const s=storage();persistPatientForm(s,owner,form);
 assert.equal(preparePatientCreationRequest(s,owner,form,()=>first),first);
 s.setItem('noima-new-patient:'+owner+':expires','1');
 assert.equal(recoverPatientForm(s,owner),null);assert.equal(isPatientCreationRetry(s,owner,form),false);
 const pending=JSON.parse(s.getItem(patientCreationKey(owner)));
 assert.deepEqual(pending,{id:first,owner,version:1});
 assert.equal(s.getItem(patientCreationKey(owner)).includes(form.firstName),false);
 assert.equal(s.getItem(patientCreationKey(owner)).includes(form.phone),false);
 assert.equal(preparePatientCreationRequest(s,owner,form,()=>{throw new Error('Δεν επιτρέπεται δεύτερος φάκελος')}),first);
 clearPatientForm(s,owner);assert.equal(s.getItem(patientCreationKey(owner)),null);
 assert.equal(preparePatientCreationRequest(s,owner,form,()=>second),second);
});

test('κατεστραμμένη εκκρεμής ταυτότητα αποτυγχάνει κλειστά χωρίς νέο αίτημα',()=>{
 const s=storage();s.setItem(patientCreationKey(owner),'{invalid');
 assert.throws(()=>preparePatientCreationRequest(s,owner,form,()=>second),/patient_creation_request_unavailable/);
});
test('creation does not proceed when request recovery cannot be persisted',()=>{
 const s=storage();s.setItem=()=>{throw new Error('storage unavailable')};
 assert.throws(()=>preparePatientCreationRequest(s,owner,form,()=>first),/storage unavailable/);
 assert.equal(isPatientCreationRetry(s,owner,form),false);
});

