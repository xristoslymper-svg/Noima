import test from 'node:test';
import assert from 'node:assert/strict';
import {patientReadBundle,summaryReadResult} from '../lib/clinical/summary-read.ts';
import {withSummarySources} from '../lib/clinical/summary-sources.ts';
import {summaryContextHash,summaryContextKey,SUMMARY_POLICY_VERSION} from '../lib/clinical/summary-context.ts';
import {buildClinicalCard} from '../lib/clinical/clinical-card.ts';
const workspace='10000000-0000-4000-8000-000000000001',patient='20000000-0000-4000-8000-000000000001';
const fixture=(extra={})=>({patient:{id:patient,tester_id:workspace,first_name:'Μαρία',last_name:'Δείγμα',chief_complaint:'',updated_at:'2026-10-01'},sessions:[{id:'30000000-0000-4000-8000-000000000001',patient_id:patient,status:'completed',session_type:'follow_up',started_at:'2026-10-01T10:00:00Z',completed_at:'2026-10-01T11:00:00Z',version:1}],sections:[{id:'n',patient_id:patient,session_id:'30000000-0000-4000-8000-000000000001',section_key:'interview',content:'Η ασθενής αναφέρει βελτίωση ύπνου και λειτουργικότητας.',version:1,updated_at:'2026-10-01'}],risks:[],history:null,medications:[],medicationEvents:[],medicationSideEffects:[],medicationRevisions:[],proposals:[],addenda:[],corrections:[],assessments:[],appointments:[],...extra});
const reports=[{id:'intake',patient_id:patient,tester_id:workspace,status:'submitted',tools:['history'],history_answers:{reasons:['Άγχος'],other_note:'Εργάζεται ως εκπαιδευτικός.',secret:'not-a-clinical-field'},submitted_at:'2026-10-01T09:00:00Z',channel:'email',token:'invitation-must-not-leak',delivery_secret:'must-not-leak'}];
const sources=(raw=reports)=>async name=>name==='demo_prior_course_get'?[]:raw;
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}};
async function cacheFor(bundle,raw=reports){
 const enriched=await withSummarySources(bundle,workspace,sources(raw));return {tester_id:workspace,patient_id:patient,context_hash:await summaryContextHash(enriched),policy_version:SUMMARY_POLICY_VERSION,findings:[],sources:[],generated_at:'2026-12-07T10:00:00Z',updated_at:'2026-12-07T10:00:00Z',model:'fixture-only'};
}
test('η σύνοψη και το ιστορικό διαβάζονται μία φορά παράλληλα με τον φάκελο',async()=>{
 const gate=deferred(),calls=[],base=fixture();const cached=await cacheFor(base);
 const pending=patientReadBundle(workspace,patient,{
  bundle:async(t,p)=>{calls.push('bundle');assert.equal(t,workspace);assert.equal(p,patient);return gate.promise},
  rpc:async(name,args)=>{calls.push(name);assert.deepEqual(args,{p_tester:workspace,p_patient:patient});return sources()(name)},
  request:async path=>{calls.push('cache');assert.match(path,/tester_id=eq.10000000/);assert.match(path,/patient_id=eq.20000000/);return [cached]},
 });
 assert.deepEqual(new Set(calls),new Set(['bundle','demo_prior_course_get','demo_intake_list','cache']));
 assert.equal(calls.length,4);gate.resolve(base);const result=await pending;
 assert.equal(result.readPresentation.summary.status,'ready');assert.equal(result.readPresentation.summary.data.mode,'synthesis');
 assert.equal(result.readPresentation.summary.data.context_hash,cached.context_hash);
 assert.equal(calls.length,4,'δεν ξαναδιαβάζονται οι ίδιες πηγές για τη σύνοψη');
 assert.equal(result.readPresentation.reportedHistories.records[0].history_answers.other_note,'Εργάζεται ως εκπαιδευτικός.');
 assert.doesNotMatch(JSON.stringify(result),/invitation-must-not-leak|delivery_secret|not-a-clinical-field|must-not-leak/);
});
test('η νέα προβολή διατηρεί ακριβώς τον έλεγχο φρεσκάδας και το κλινικό περιεχόμενο',async()=>{
 const base=fixture(),cache=await cacheFor(base);const enriched=await withSummarySources(base,workspace,sources());
 const result=await summaryReadResult(enriched,cache);
 assert.deepEqual(result.card,buildClinicalCard(enriched,(await import('../lib/clinical/summary-context.ts')).buildSummaryContext(enriched),cache.findings,true));
 for(const changed of [
  {...enriched,sections:enriched.sections.map(s=>({...s,content:'Νεότερη καταγραφή με σημαντική αλλαγή συμπτωμάτων.'}))},
  {...enriched,history:{patient_id:patient,allergies:'Νέα καταγεγραμμένη αλλεργία',version:2}},
  {...enriched,medications:[{id:'m',medication_name:'Φάρμακο',dose:25,unit:'mg',frequency:'once_daily',status:'active'}]},
  {...enriched,summarySupplement:{...enriched.summarySupplement,reports:[]}},
 ]){
  const fresh=await summaryReadResult(changed,cache);assert.equal(fresh.mode,'canonical');assert.notEqual(fresh.context_hash,cache.context_hash);assert.equal(fresh.card.synthesized,false);
 }
});
test('τα παράγωγα δεδομένα προβολής δεν μολύνουν το αποτύπωμα κλινικών πηγών',async()=>{
 const base=fixture(),before=summaryContextKey(base);
 assert.equal(summaryContextKey({...base,readPresentation:{version:1,summary:{status:'unavailable'}}}),before);
 assert.notEqual(summaryContextKey({...base,sections:[...base.sections,{id:'custom',session_id:base.sessions[0].id,section_key:'custom:40000000-0000-4000-8000-000000000001',content:'Ύπνος\n\nΝεότερη πληροφορία λειτουργικότητας.'}]}),before);
});
test('αποτυχία προαιρετικής σύνοψης δεν κρύβει τον φάκελο ούτε εμφανίζει παλαιό κείμενο',async()=>{
 const base=fixture();
 const unavailable=await patientReadBundle(workspace,patient,{bundle:async()=>base,rpc:sources(),request:async()=>{throw Error('cache offline')}});
 assert.equal(unavailable.patient.id,patient);assert.equal(unavailable.sections[0].content,base.sections[0].content);
 assert.equal(unavailable.readPresentation.summary.status,'unavailable');assert.equal(unavailable.readPresentation.reportedHistories.status,'ready');
 const failedIntake=await patientReadBundle(workspace,patient,{bundle:async()=>base,rpc:async()=>{throw Error('source offline')},request:async()=>[]});
 assert.equal(failedIntake.patient.id,patient);assert.equal(failedIntake.readPresentation.summary.status,'unavailable');assert.equal(failedIntake.readPresentation.reportedHistories.status,'unavailable');
});
test('ξένη πηγή ή ξένη σύνοψη απορρίπτεται και δεν περνά στην προβολή',async()=>{
 const base=fixture(),cache=await cacheFor(base);
 const foreignSource=await patientReadBundle(workspace,patient,{bundle:async()=>base,rpc:sources([{...reports[0],patient_id:'foreign'}]),request:async()=>[cache]});
 assert.equal(foreignSource.readPresentation.summary.status,'unavailable');assert.equal(foreignSource.readPresentation.reportedHistories.status,'unavailable');
 const foreignCache=await patientReadBundle(workspace,patient,{bundle:async()=>base,rpc:sources(),request:async()=>[{...cache,tester_id:'foreign',findings:[{text:'MUST_NOT_LEAK'}]}]});
 assert.equal(foreignCache.readPresentation.summary.status,'unavailable');assert.doesNotMatch(JSON.stringify(foreignCache),/MUST_NOT_LEAK/);
 await assert.rejects(patientReadBundle(workspace,patient,{bundle:async()=>fixture({patient:{...base.patient,tester_id:'foreign'}}),rpc:sources(),request:async()=>[]}),/patient_read_identity_mismatch/);
});
test('με 500 επισκέψεις ο αριθμός επαναλαμβανόμενων αιτημάτων παραμένει σταθερός',async()=>{
 const base=fixture(),large=fixture({sessions:Array.from({length:500},(_,i)=>({...base.sessions[0],id:'visit-'+i,started_at:new Date(Date.UTC(2025,0,1+i)).toISOString()})),sections:Array.from({length:500},(_,i)=>({...base.sections[0],id:'note-'+i,session_id:'visit-'+i}))});
 let calls=0;const result=await patientReadBundle(workspace,patient,{bundle:async()=>{calls++;return large},rpc:async name=>{calls++;return sources([])(name)},request:async()=>{calls++;return []}});
 assert.equal(calls,4);assert.equal(result.sessions.length,500);assert.equal(result.readPresentation.summary.status,'ready');
});


test('η προηγούμενη πορεία είναι διαθέσιμη ανεξάρτητα από σύνοψη, cache και έντυπα',async()=>{
 const base=fixture(),prior={id:'60000000-0000-4000-8000-000000000001',tester_id:workspace,patient_id:patient,version:2,period_label:'2024–2025',content:'Προηγούμενη κλινική πορεία με σταθερή παρακολούθηση.',created_at:'2026-10-01T10:00:00Z'};
 const result=await patientReadBundle(workspace,patient,{bundle:async()=>base,rpc:async name=>{if(name==='demo_prior_course_get')return prior;throw Error('intake unavailable')},request:async()=>{throw Error('cache unavailable')}});
 assert.deepEqual(result.readPresentation.priorCourse,{status:'ready',record:prior});
 assert.equal(result.readPresentation.summary.status,'unavailable');assert.equal(result.readPresentation.reportedHistories.status,'unavailable');
 const empty=await patientReadBundle(workspace,patient,{bundle:async()=>base,rpc:async name=>name==='demo_prior_course_get'?[]:[],request:async()=>[]});
 assert.deepEqual(empty.readPresentation.priorCourse,{status:'ready',record:null});
 const foreign=await patientReadBundle(workspace,patient,{bundle:async()=>base,rpc:async name=>name==='demo_prior_course_get'?{...prior,tester_id:'foreign'}:[],request:async()=>[]});
 assert.equal(foreign.readPresentation.priorCourse.status,'unavailable');
 assert.doesNotMatch(JSON.stringify(foreign.readPresentation.priorCourse),/σταθερή παρακολούθηση/);
});


