import test from 'node:test';
import assert from 'node:assert/strict';
import {previewApiIsolationRequired,previewApiAllowed} from '../lib/pilot/preview-api-policy.ts';
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'codex/clinical-persistence-hardening',NOIMA_ISOLATED_CLINICAL_PREVIEW:'true'};
test('οι ήδη υπάρχουσες production API διαδρομές παραμένουν ανεπηρέαστες',()=>{
 for(const method of ['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'])
 for(const path of ['/api/pilot','/api/locale','/api/auth/password','/api/presence/public','/api/clinical/summary','/api/mailbox/send'])
 assert.equal(previewApiAllowed({...env,VERCEL_ENV:'production'},path,method,'reset'),true);
 assert.equal(previewApiIsolationRequired({...env,VERCEL_ENV:'production'}),false);
 assert.equal(previewApiIsolationRequired({VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'codex/unrelated'}),false);
});
test('η συγκεκριμένη δοκιμαστική έκδοση απαιτεί απομόνωση ακόμη και χωρίς τη σημαία',()=>{
 assert.equal(previewApiIsolationRequired({...env,NOIMA_ISOLATED_CLINICAL_PREVIEW:undefined}),true);
 assert.equal(previewApiIsolationRequired({...env,VERCEL_GIT_COMMIT_REF:'codex/other'}),true);
 assert.equal(previewApiAllowed({...env,NOIMA_ISOLATED_CLINICAL_PREVIEW:undefined},'/api/locale','POST'),false);
});
test('επιτρέπονται μόνο οι έλεγχοι ταυτότητας και οι περιορισμένες κλινικές διαδρομές',()=>{
 for(const [path,method] of [['/api/auth/options','GET'],['/api/pilot','GET'],['/api/patients/demo/runtime','GET'],['/api/patients/demo/runtime','POST'],['/api/patients/demo/custom-section','POST']])assert.equal(previewApiAllowed(env,path,method),true);
 for(const [path,method] of [['/api/auth/options','POST'],['/api/patients/demo/custom-section','GET'],['/api/patients/demo/runtime','DELETE'],['/api/pilot','PUT'],['/api/pilot/','POST'],['/api','GET']])assert.equal(previewApiAllowed(env,path,method),false);
});
test('η σύνδεση και αποσύνδεση δεν επιτρέπουν δημιουργία, επαναφορά ή αλλαγή λογαριασμού',()=>{
 for(const action of ['google','login','logout'])assert.equal(previewApiAllowed(env,'/api/pilot','POST',action),true);
 for(const action of [undefined,null,[],{},'signup','join','redeem','reset','restore','invite_create','invite_list','invite_revoke','feedback','login '])assert.equal(previewApiAllowed(env,'/api/pilot','POST',action),false);
});
test('οι διαδρομές που παρακάμπτουν το withPilot μπλοκάρονται επίσης',()=>{
 for(const path of ['/api/locale','/api/auth/password','/api/presence/public','/api/presence/google/callback','/api/mailbox/callback','/api/mailbox/send','/api/clinical/summary/backfill','/api/transcribe','/api/intake/public'])
 for(const method of ['GET','POST'])assert.equal(previewApiAllowed(env,path,method),false);
});


test('ο προέλεγχος επίσκεψης επιτρέπει μόνο ανάγνωση στην απομονωμένη βάση',()=>{
 assert.equal(previewApiAllowed(env,'/api/patients/demo/visit','GET'),true);
 for(const method of ['POST','PUT','PATCH','DELETE'])assert.equal(previewApiAllowed(env,'/api/patients/demo/visit',method),false);
});

test('η επισκόπηση διαβάζει μόνο από την απομονωμένη βάση και δεν επιτρέπει μεταβολές',()=>{
 assert.equal(previewApiAllowed(env,'/api/overview','GET'),true);
 for(const method of ['POST','PUT','PATCH','DELETE'])assert.equal(previewApiAllowed(env,'/api/overview',method),false);
});

test('η ρητή επανάληψη προηγούμενης πορείας επιτρέπει μόνο απομονωμένη ανάγνωση',()=>{
 assert.equal(previewApiAllowed(env,'/api/patients/demo/prior-course','GET'),true);
 for(const method of ['POST','PUT','PATCH','DELETE'])assert.equal(previewApiAllowed(env,'/api/patients/demo/prior-course',method),false);
});
