import {fakeGoogleFolderProof} from './helpers/fake-google-folder-proof.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {DashboardSyntheticStorage} from '../js/dashboard-synthetic-storage.mjs';
import {CanonicalWorkspaceSession} from '../js/canonical-workspace-session.mjs';
import {ScenarioFullSnapshotDrive} from './helpers/scenario-full-snapshot-drive.mjs';
import {pageController} from './helpers/page-controller.mjs';
import {LEAN_LEDGER_MANIFEST_NAME} from '../js/full-snapshot-storage.mjs';

// Run the shipped controller, workspace session, picker/storage bridge and
// protocol against invented HTTP responses. Only Google UI/config are replaced.
async function setup({oauthFailure=null,pickerAction=null,shared=false}={}){
 const http=new ScenarioFullSnapshotDrive();let storage,session,cancel=false,tokenRequests=0,revoked=false;
 const previous={window:globalThis.window,fetch:globalThis.fetch};
 class View{setIncludeFolders(){return this;}setSelectFolderEnabled(){return this;}setMimeTypes(){return this;}}
 class Picker{addView(){return this;}setOAuthToken(){return this;}setDeveloperKey(){return this;}setAppId(){return this;}setOrigin(){return this;}setTitle(){return this;}dispose(){Picker.disposed++;}setCallback(cb){this.cb=cb;return this;}build(){return this;}setVisible(){Picker.shown++;queueMicrotask(()=>this.cb(pickerAction?{action:pickerAction}:cancel?{action:'cancel'}:{action:'picked',docs:[{id:http.folderId}]}));}}
 Picker.shown=0;Picker.disposed=0;const accountPins=new Map();
 globalThis.window={localStorage:{getItem:key=>accountPins.get(key)??null,setItem:(key,value)=>accountPins.set(key,value)},location:{origin:'https://example.invalid'},confirm:()=>true,google:{accounts:{oauth2:{initTokenClient:({callback,error_callback})=>({requestAccessToken:()=>{tokenRequests++;revoked=false;if(oauthFailure==='throw')throw new Error('invented-private-provider-secret');else if(oauthFailure==='missing_token')callback({});else if(oauthFailure==='callback_unknown')callback({error:'invented-private-provider-secret'});else if(oauthFailure==='access_denied')callback({error:oauthFailure});else if(oauthFailure)error_callback({type:oauthFailure});else callback({access_token:'invented-test-token',expires_in:3600});}})}},picker:{DocsView:View,ViewId:{FOLDERS:'folders'},PickerBuilder:Picker,Action:{PICKED:'picked',CANCEL:'cancel',ERROR:'error',LOADED:'loaded'}}}};
 globalThis.fetch=(url,options)=>revoked&&String(url).startsWith('https://www.googleapis.com/')?Promise.resolve(new Response('{"error":{"code":401}}',{status:401})):String(url).includes('/about?')?Promise.resolve(new Response(JSON.stringify({user:{permissionId:'invented-owner',emailAddress:'invented@example.invalid',me:true}}))):String(url).endsWith('?fields=id,name,mimeType,trashed')?Promise.resolve(new Response(JSON.stringify({id:http.folderId,name:'invented synthetic',mimeType:'application/vnd.google-apps.folder',trashed:false}))):(fakeGoogleFolderProof(url, options,{folderId:http.folderId,token:'invented-test-token',shared}) ?? http.fetch(url,options));
 const imports={};const source=await readFile(new URL('../js/canonical-workspace.mjs',import.meta.url),'utf8');
 for(const match of source.matchAll(/^import \{([^}]+)\} from '([^']+)';$/gm)){const module=await import(new URL('../js/'+match[2],import.meta.url));for(const name of match[1].split(',').map(x=>x.trim()))imports[name]=module[name];}
 imports.DashboardSyntheticStorage=class extends DashboardSyntheticStorage{constructor(options){super(options);storage=this;}async prepare(){this.config={clientId:'invented',apiKey:'invented',projectNumber:'1'};return this.config;}};
 imports.CanonicalWorkspaceSession=class extends CanonicalWorkspaceSession{constructor(options){super(options);session=this;}};
 const createController=imports.createWorkspacePersistenceController;
 imports.createWorkspacePersistenceController=options=>createController({...options,
  createStorage:storageOptions=>new imports.DashboardSyntheticStorage(storageOptions),
  createSession:sessionOptions=>new imports.CanonicalWorkspaceSession(sessionOptions)
 });
 const page=await pageController('canonical-workspace',imports,{htmlPath:'index.html',scriptPath:'js/canonical-workspace.mjs'});
 return {page,http,Picker,revoke(){revoked=true;},get tokenRequests(){return tokenRequests;},get storage(){return storage;},get session(){return session;},cancel(value){cancel=value;},setShared(value){shared=value;},failOAuth(value){oauthFailure=value;},async close(){http.beforeResponse=null;http.reboot();await storage.lifecycle?.release().catch(()=>{});storage.lifecycle?.coordinator.heartbeatStop?.();globalThis.window=previous.window;globalThis.fetch=previous.fetch;}};
}

for (const oauthFailure of ['access_denied','popup_failed_to_open','popup_closed']) test('create handles OAuth '+oauthFailure+' without writes or stuck busy state', async()=>{
 const h=await setup({oauthFailure});try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);await h.page.click('create-ledger');
  assert.equal(h.http.mutations,0);assert.equal(h.storage.lifecycle,null);assert.equal(h.session.busy,false);
  assert.equal(h.session.mode,'empty');assert.equal(h.session.ledger,null);assert.equal(h.page.get('create-ledger').disabled,false);
 }finally{await h.close();}
});
for (const pickerAction of ['cancel','error']) test('create handles Picker '+pickerAction+' without writes or stuck busy state', async()=>{
 const h=await setup({pickerAction});try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);
  let timer;try{await Promise.race([h.page.click('create-ledger'),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Picker terminal event left create pending')),200);})]);}finally{clearTimeout(timer);}
  assert.equal(h.http.mutations,0);assert.equal(h.storage.lifecycle,null);assert.equal(h.session.busy,false);
  assert.equal(h.session.mode,'empty');assert.equal(h.session.ledger,null);assert.equal(h.page.get('create-ledger').disabled,false);
 }finally{await h.close();}
});

test('expired token blocks saved-copy writes without silently reauthorizing or losing draft',async()=>{
 const h=await setup();try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);await h.page.click('create-ledger');
  h.session.correct({activityId:h.session.ledger.activities[0].activityId,type:'category-correction',categoryId:'invented',rationale:'Invented'});
  const draft=structuredClone(h.session.ledger),mutations=h.http.mutations,requests=h.tokenRequests;
  h.storage.tokenExpiresAt=1;
  await assert.rejects(h.session.save(),error=>{assert.equal(error.code,'ownership-lost');assert.equal(error.cause?.code,'authorization-required');return true;});
  assert.equal(h.http.mutations,mutations);assert.equal(h.tokenRequests,requests);
  assert.deepEqual(h.session.ledger,draft);assert.equal(h.session.busy,false);assert.equal(h.session.dirty,true);
  assert.equal(h.storage.accessToken,'');
 }finally{await h.close();}
});

test('token expiry during a suspension-shaped read delay fails closed before publication',async()=>{
 const h=await setup();try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);await h.page.click('create-ledger');
  h.session.correct({activityId:h.session.ledger.activities[0].activityId,type:'category-correction',categoryId:'invented',rationale:'Invented'});
  const draft=structuredClone(h.session.ledger),mutations=h.http.mutations;let fired=false;
  h.http.beforeResponse=async({category})=>{if(!fired&&category==='list'){fired=true;await new Promise(resolve=>setTimeout(resolve,1));h.storage.tokenExpiresAt=1;}};
  await assert.rejects(h.session.save(),{code:'authorization-required'});
  assert.equal(fired,true);assert.equal(h.http.mutations,mutations);assert.deepEqual(h.session.ledger,draft);
  assert.equal(h.session.busy,false);assert.equal(h.storage.lifecycle.acceptingWrites,false);
 }finally{await h.close();}
});

test('backup restore uses shipped Google Picker bridge and independent fresh lifecycle',async()=>{
 const {encodeFullSnapshotBackup}=await import('../js/full-snapshot-backup.mjs');const {replayFixture}=await import('./helpers/ledger-replay-fixtures.mjs');
 const h=await setup();try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);const source=replayFixture(2).ledger;
  await h.session.importBackup(await encodeFullSnapshotBackup(source));
  let old;const reopen=h.storage.reopenIndependent.bind(h.storage);h.storage.reopenIndependent=async()=>{old=h.storage.lifecycle;return reopen();};
  await h.session.restoreBackupToNewCopy();assert.notEqual(h.storage.lifecycle,old);assert.equal(old.state,'released');assert.deepEqual(h.session.ledger,source);assert.equal(h.session.unverified,false);assert.equal(h.session.backupPreview,false);
 }finally{await h.close();}
});
for(const pickerAction of ['cancel','error'])test('restore Picker '+pickerAction+' preserves validated source without mutations',async()=>{
 const {encodeFullSnapshotBackup}=await import('../js/full-snapshot-backup.mjs');const {replayFixture}=await import('./helpers/ledger-replay-fixtures.mjs');
 const h=await setup({pickerAction});try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);const source=replayFixture(1).ledger;await h.session.importBackup(await encodeFullSnapshotBackup(source));
  await assert.rejects(h.session.restoreBackupToNewCopy());assert.equal(h.http.mutations,0);assert.equal(h.session.backupPreview,true);assert.deepEqual(h.session.backupSource,source);assert.equal(h.session.busy,false);
 }finally{await h.close();}
});

test('explicit outcome recheck refreshes expired authorization without changing folder or retrying save',async()=>{
 const h=await setup();try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);await h.page.click('create-ledger');
  h.session.correct({activityId:h.session.ledger.activities[0].activityId,type:'category-correction',categoryId:'invented',rationale:'Invented'});const expected=structuredClone(h.session.ledger),lifecycle=h.storage.lifecycle,requests=h.tokenRequests;
  h.http.fault({category:'update',kind:'finance-tracker-lean-ledger-manifest',after:true,effect:'lost-response'});
  const original=h.http.applyRules.bind(h.http);h.http.applyRules=async(...args)=>{try{return await original(...args);}catch(error){h.storage.tokenExpiresAt=1;throw error;}};
  await assert.rejects(h.session.save());assert.equal(h.session.recoveryOutcome,'unverifiable');assert.equal(h.tokenRequests,requests);
  h.http.applyRules=original;const result=await h.session.resolveUncertainSave();assert.equal(result.outcome,'saved');assert.equal(h.tokenRequests,requests+1);assert.equal(h.storage.lifecycle,lifecycle);assert.deepEqual(h.session.ledger,expected);assert.equal(h.session.dirty,false);
 }finally{await h.close();}
});


for (const [failure,code,message] of [
 ['popup_closed','authorization-cancelled',/cancelled/],
 ['access_denied','authorization-cancelled',/cancelled/],
 ['popup_failed_to_open','authorization-popup-blocked',/popup.*open/i],
 ['invented-private-provider-secret','authorization-failed',/could not complete/i],
 ['callback_unknown','authorization-failed',/could not complete/i],
 ['missing_token','authorization-failed',/could not complete/i],
 ['throw','authorization-failed',/could not complete/i]
]) test(`OAuth ${failure} is a safe typed state and preserves an existing writable draft`,async()=>{
 const h=await setup();try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);await h.page.click('create-ledger');
  h.session.correct({activityId:h.session.ledger.activities[0].activityId,type:'category-correction',categoryId:'invented',rationale:'Invented retained edit'});
  const draft=h.session.ledger,lifecycle=h.storage.lifecycle,folder=h.storage.folderId,token=h.storage.accessToken,expires=h.storage.tokenExpiresAt,mutations=h.http.mutations;
  h.failOAuth(failure);
  await assert.rejects(h.session.open(),error=>error.name==='AppError'&&error.code===code);
  await h.page.click('open-ledger');
  assert.match(h.page.get('action-status').textContent,message);
  assert.doesNotMatch(h.page.get('action-status').textContent,/invented-private-provider-secret|unexpected/i);
  assert.equal(h.session.ledger,draft);assert.equal(h.storage.lifecycle,lifecycle);assert.equal(h.storage.folderId,folder);
  assert.equal(h.storage.accessToken,token);assert.equal(h.storage.tokenExpiresAt,expires);
  assert.equal(h.http.mutations,mutations);assert.equal(h.session.canSave(),true);assert.equal(h.session.busy,false);assert.equal(h.storage.busy,false);
 }finally{await h.close();}
});

test('restore refuses a shared destination before initialization and preserves verified preview',async()=>{
 const {encodeFullSnapshotBackup}=await import('../js/full-snapshot-backup.mjs');const {replayFixture}=await import('./helpers/ledger-replay-fixtures.mjs');
 const h=await setup({shared:true});try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);
  const source=replayFixture(1).ledger;
  await h.session.importBackup(await encodeFullSnapshotBackup(source));
  await assert.rejects(h.session.restoreBackupToNewCopy(),{code:'private-folder-proof-failed'});
  assert.equal(h.storage.lifecycle,null);assert.equal(h.http.mutations,0);
  assert.equal(h.session.backupPreview,true);assert.deepEqual(h.session.backupSource,source);
  assert.equal(h.session.busy,false);
 }finally{await h.close();}
});

test('reauthorization refuses a newly shared folder and keeps staged changes',async()=>{
 const h=await setup();try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);await h.page.click('create-ledger');
  h.session.correct({activityId:h.session.ledger.activities[0].activityId,type:'category-correction',categoryId:'invented',rationale:'Invented'});
  const draft=structuredClone(h.session.ledger),lifecycle=h.storage.lifecycle,mutations=h.http.mutations;
  h.storage.tokenExpiresAt=1;h.setShared(true);
  await assert.rejects(h.storage.refreshRecoveryAuthorization(),{code:'private-folder-proof-failed'});
  assert.equal(h.storage.lifecycle,lifecycle);assert.equal(h.storage.accessToken,'');
  assert.equal(h.http.mutations,mutations);assert.deepEqual(h.session.ledger,draft);assert.equal(h.session.dirty,true);
 }finally{await h.close();}
});

test('explicit Open takes over another live session without modifying saved data, and the first page can no longer save',async()=>{
 const h=await setup();let other;try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);await h.page.click('create-ledger');
  const saved=structuredClone(h.session.ledger);
  const manifest=()=>[...h.http.files.values()].find(f=>f.metadata.name===LEAN_LEDGER_MANIFEST_NAME).bytes.slice();
  const before=manifest();
  other=new DashboardSyntheticStorage();other.config=h.storage.config;
  await other.connect({requireExisting:true});
  assert.equal(other.lifecycle.acceptingWrites,true,'no release was needed');
  assert.deepEqual(manifest(),before,'only the session marker changed');
  assert.deepEqual(await other.createLedgerStore().load(),saved);
  h.session.correct({activityId:h.session.ledger.activities[0].activityId,type:'category-correction',categoryId:'invented',rationale:'Invented'});
  await assert.rejects(h.session.save());
  assert.deepEqual(manifest(),before,'the displaced page wrote nothing');
  // The displaced page takes the folder back with Open; the other page loses it in turn.
  await h.storage.connect({requireExisting:true});
  assert.equal(h.storage.lifecycle.acceptingWrites,true);
  await assert.rejects(other.lifecycle.coordinator.assertCanWrite({online:true}));
 }finally{try{if(other?.lifecycle?.coordinator.canWrite)await other.release();}finally{other?.lifecycle?.coordinator.heartbeatStop?.();await h.close();}}
});

test('explicit Open reclaims a conclusively stale session and verifies its published save',async()=>{
 const realNow=Date.now;let now=realNow();
 const h=await setup();let other;
 try{
  Date.now=()=>now;
  await h.page.until(()=>!h.page.get('create-ledger').disabled);await h.page.click('create-ledger');
  h.session.correct({activityId:h.session.ledger.activities[0].activityId,type:'category-correction',categoryId:'invented',rationale:'Invented'});
  const pending=structuredClone(h.session.ledger),original=h.http.applyRules.bind(h.http);
  h.http.fault({category:'update',kind:'finance-tracker-lean-ledger-manifest',after:true,effect:'lost-response'});
  // Stop the old session after a save reached durable publication.
  h.http.applyRules=async(...args)=>{try{return await original(...args);}catch(error){h.storage.tokenExpiresAt=1;throw error;}};
  await assert.rejects(h.session.save());
  const manifest=()=>JSON.parse(new TextDecoder().decode([...h.http.files.values()].find(f=>f.metadata.name===LEAN_LEDGER_MANIFEST_NAME).bytes));
  assert.equal(manifest().pending.state,'published');
  const revision=manifest().revision;
  h.http.applyRules=original;h.storage.lifecycle.coordinator.heartbeatStop?.();now+=120001;
  other=new DashboardSyntheticStorage();other.config=h.storage.config;
  await other.connect({requireExisting:true});
  assert.equal(other.lifecycle.acceptingWrites,true);
  assert.deepEqual(await other.createLedgerStore().load(),pending);
  assert.equal(manifest().pending,null);assert.equal(manifest().revision,revision);
 }finally{
  try { if(other?.lifecycle)await other.release(); } finally { other?.lifecycle?.coordinator.heartbeatStop?.();await h.close();Date.now=realNow; }
 }
});

test('reclaim opens the saved ledger without publishing an abandoned unsaved draft',async()=>{
 const realNow=Date.now;let now=realNow();
 const h=await setup();let other;
 try{
  Date.now=()=>now;
  await h.page.until(()=>!h.page.get('create-ledger').disabled);await h.page.click('create-ledger');
  const saved=structuredClone(h.session.ledger);
  h.session.correct({activityId:h.session.ledger.activities[0].activityId,type:'category-correction',categoryId:'invented',rationale:'Not saved'});
  assert.notDeepEqual(h.session.ledger,saved);
  h.storage.lifecycle.coordinator.heartbeatStop?.();now+=120001;
  const requestStart=h.http.requests.length;
  other=new DashboardSyntheticStorage();other.config=h.storage.config;
  await other.connect({requireExisting:true});
  assert.deepEqual(await other.createLedgerStore().load(),saved);
  assert.equal(h.http.requests.slice(requestStart).some(row=>row.category==='update'&&row.kind==='finance-tracker-full-snapshot-manifest'),false);
 }finally{
  try { if(other?.lifecycle)await other.release(); } finally { other?.lifecycle?.coordinator.heartbeatStop?.();await h.close();Date.now=realNow; }
 }
});

test('reconnect rejects an unadmitted manifest before touching Drive or replacing its staged draft',async()=>{
 const h=await setup();try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);await h.page.click('create-ledger');
  h.session.correct({activityId:h.session.ledger.activities[0].activityId,type:'category-correction',categoryId:'invented',rationale:'Keep this draft'});
  const draft=structuredClone(h.session.ledger),old=h.storage.lifecycle,requests=h.http.requests.length;
  const file=[...h.http.files.values()].find(f=>f.metadata.name===LEAN_LEDGER_MANIFEST_NAME);
  const {syntheticOnly,...header}=JSON.parse(new TextDecoder().decode(file.bytes));
  file.bytes=new TextEncoder().encode(JSON.stringify({...header,dataClass:'production'}));
  file.metadata.size=String(file.bytes.length);
  file.metadata.version=String(BigInt(file.metadata.version)+1n);
  await assert.rejects(h.session.open(),{code:'data-class-mismatch'});
  assert.equal(h.storage.lifecycle,old);
  assert.deepEqual(h.session.ledger,draft);
  assert.equal(h.session.dirty,true);
  assert.equal(h.http.requests.slice(requests).some(row=>row.method!=='GET'),false);
 }finally{await h.close();}
});

test('independent restore refuses newly shared destination before release or new claim, keeping backup preview',async()=>{
 const {encodeFullSnapshotBackup}=await import('../js/full-snapshot-backup.mjs');const {replayFixture}=await import('./helpers/ledger-replay-fixtures.mjs');
 const h=await setup();try{
  const source=replayFixture(1).ledger;
  await h.session.importBackup(await encodeFullSnapshotBackup(source));
  let admitted,before;
  const reopen=h.storage.reopenIndependent.bind(h.storage);
  h.storage.reopenIndependent=()=>{admitted=h.storage.lifecycle;before=h.http.mutations;h.setShared(true);return reopen();};
  await assert.rejects(h.session.restoreBackupToNewCopy(),{code:'private-folder-proof-failed'});
  assert.equal(h.storage.lifecycle,admitted);assert.equal(h.http.mutations,before);
  assert.deepEqual(h.session.backupSource,source);
  assert.equal(h.session.backupPreview,true);
  assert.equal(h.session.unverified,true);
  assert.equal(h.storage.busy,false);
 }finally{h.setShared(false);await h.close();}
});

test('revoked access forgets the token so explicit Verify re-prompts sign-in, proves not saved, then retries once',async()=>{
 const h=await setup();try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);await h.page.click('create-ledger');
  h.session.correct({activityId:h.session.ledger.activities[0].activityId,type:'category-correction',categoryId:'invented-revoked',rationale:'Invented'});
  const draft=structuredClone(h.session.ledger),lifecycle=h.storage.lifecycle,mutations=h.http.mutations,requests=h.tokenRequests;
  h.revoke();
  await assert.rejects(h.session.save());
  // Fail-closed: nothing written, draft kept, the dead token forgotten, no silent sign-in.
  assert.equal(h.http.mutations,mutations);assert.deepEqual(h.session.ledger,draft);assert.equal(h.session.dirty,true);
  assert.equal(h.storage.accessToken,'');assert.equal(h.tokenRequests,requests);
  // Explicit recheck asks Google again (same account), then reads what is on Drive.
  const result=await h.session.resolveUncertainSave();
  assert.equal(h.tokenRequests,requests+1);assert.equal(result.outcome,'not-saved');
  assert.equal(h.storage.lifecycle,lifecycle);assert.equal(h.http.mutations,mutations);assert.deepEqual(h.session.ledger,draft);
  await h.session.retryUncertainSave({confirm:true});
  assert.equal(h.session.recoveryOutcome,'saved');assert.equal(h.session.dirty,false);assert.deepEqual(h.session.ledger,draft);
  assert.deepEqual(await h.storage.createLedgerStore().load({cold:true}),draft);
 }finally{await h.close();}
});

test('a late 401 for an older token never clears a newer token',async()=>{
 const storage=new DashboardSyntheticStorage(),previous=globalThis.fetch;
 try{
  globalThis.fetch=async()=>new Response('{}',{status:401});
  storage.accessToken='invented-new-token';storage.tokenExpiresAt=Date.now()+3600000;
  await storage.driveFetch('https://www.googleapis.com/drive/v3/files',{headers:{Authorization:'Bearer invented-old-token'}});
  assert.equal(storage.accessToken,'invented-new-token');
  globalThis.fetch=async()=>new Response('{}',{status:403});
  await storage.driveFetch('https://www.googleapis.com/drive/v3/files',{headers:{Authorization:'Bearer invented-new-token'}});
  assert.equal(storage.accessToken,'invented-new-token');
  globalThis.fetch=async()=>new Response('{}',{status:401});
  await storage.driveFetch('https://www.googleapis.com/drive/v3/files',{headers:new Headers({Authorization:'Bearer invented-new-token'})});
  assert.equal(storage.accessToken,'');assert.equal(storage.tokenExpiresAt,0);
 }finally{globalThis.fetch=previous;}
});

test('access revoked mid-save before any write is proven not saved after explicit re-sign-in',async()=>{
 const h=await setup();try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);await h.page.click('create-ledger');
  h.session.correct({activityId:h.session.ledger.activities[0].activityId,type:'category-correction',categoryId:'invented-mid-save',rationale:'Invented'});
  const draft=structuredClone(h.session.ledger),mutations=h.http.mutations,requests=h.tokenRequests,prior=h.storage.lifecycle.engine.saveAttempt?.sequence;
  // Revoke after the save has read its base (an attempt is recorded) but before it writes.
  let media=0;h.http.beforeResponse=async({category})=>{if(category==='media'&&++media===2)h.revoke();};
  await assert.rejects(h.session.save(),{code:'authorization-required'});h.http.beforeResponse=null;
  const attempt=h.storage.lifecycle.engine.saveAttempt;
  assert.notEqual(attempt.sequence,prior);assert.equal(attempt.authorityDispatched,false);
  assert.equal(h.http.mutations,mutations);assert.equal(h.storage.accessToken,'');assert.deepEqual(h.session.ledger,draft);
  const result=await h.session.resolveUncertainSave();
  assert.equal(h.tokenRequests,requests+1);assert.equal(result.outcome,'not-saved');assert.equal(h.http.mutations,mutations);
  await h.session.retryUncertainSave({confirm:true});
  assert.equal(h.session.recoveryOutcome,'saved');assert.deepEqual(await h.storage.createLedgerStore().load({cold:true}),draft);
 }finally{await h.close();}
});

test('revoked access with an expired lease: Verify re-signs in, reclaims its own session, proves not saved',async()=>{
 const realNow=Date.now;let now=realNow();Date.now=()=>now;const h=await setup();try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);await h.page.click('create-ledger');
  h.session.correct({activityId:h.session.ledger.activities[0].activityId,type:'category-correction',categoryId:'invented-expired-lease',rationale:'Invented'});
  const draft=structuredClone(h.session.ledger),mutations=h.http.mutations,requests=h.tokenRequests;
  h.revoke();await assert.rejects(h.session.save());
  // The heartbeat cannot renew while access is revoked; the owner returns after the lease.
  h.storage.lifecycle.coordinator.heartbeatStop?.();now+=150000;
  const manifestWrites=()=>h.http.requests.filter(row=>row.method!=='GET'&&row.kind==='finance-tracker-full-snapshot-manifest').length,before=manifestWrites();
  await h.page.get('backup-file').emit('change');assert.equal(h.page.get('verify-save-outcome').disabled,false);await h.page.click('verify-save-outcome');
  assert.equal(h.tokenRequests,requests+1);assert.equal(h.session.recoveryOutcome,'not-saved',h.page.get('action-status').textContent);
  assert.equal(manifestWrites(),before);assert.deepEqual(h.session.ledger,draft);assert.equal(h.http.mutations>mutations,true);
  await h.session.retryUncertainSave({confirm:true});
  assert.equal(h.session.recoveryOutcome,'saved');assert.deepEqual(await h.storage.createLedgerStore().load({cold:true}),draft);
 }finally{await h.close();Date.now=realNow;}
});

test('Verify never reclaims another device session and reports why it could not verify',async()=>{
 const h=await setup();let other;try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);await h.page.click('create-ledger');
  h.session.correct({activityId:h.session.ledger.activities[0].activityId,type:'category-correction',categoryId:'invented-other-device',rationale:'Invented'});
  const draft=structuredClone(h.session.ledger);
  h.revoke();await assert.rejects(h.session.save());
  // Another device takes over after the old lease expires; its marker is live.
  const realNow=Date.now;let now=realNow();Date.now=()=>now;
  try{
   h.storage.lifecycle.coordinator.heartbeatStop?.();now+=150000;
   other=new DashboardSyntheticStorage();other.config=h.storage.config;await other.connect({requireExisting:true});
   const manifest=[...h.http.files.values()].find(f=>f.metadata.name===LEAN_LEDGER_MANIFEST_NAME).bytes.slice();
   await h.page.get('backup-file').emit('change');assert.equal(h.page.get('verify-save-outcome').disabled,false);await h.page.click('verify-save-outcome');
   assert.equal(h.session.recoveryOutcome,'unverifiable');assert.equal(h.session.recoveryCause,'ownership-lost');
   assert.match(h.page.get('action-status').textContent,/could not be verified/);
   const {recentReports}=await import('../js/error-reporting.mjs');
   assert.equal(recentReports().at(-1).code,'ownership-lost');
   assert.deepEqual([...h.http.files.values()].find(f=>f.metadata.name===LEAN_LEDGER_MANIFEST_NAME).bytes,manifest);
   assert.equal(other.lifecycle.acceptingWrites,true);assert.deepEqual(h.session.ledger,draft);
  }finally{Date.now=realNow;}
 }finally{try{if(other?.lifecycle)await other.release();}finally{other?.lifecycle?.coordinator.heartbeatStop?.();await h.close();}}
});

test('Verify refuses a stale marker that another device swapped in after resume, without takeover',async()=>{
 const realNow=Date.now;let now=realNow();Date.now=()=>now;const h=await setup();try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);await h.page.click('create-ledger');
  h.session.correct({activityId:h.session.ledger.activities[0].activityId,type:'category-correction',categoryId:'invented-swapped',rationale:'Invented'});
  h.revoke();await assert.rejects(h.session.save());
  const coordinator=h.storage.lifecycle.coordinator;coordinator.heartbeatStop?.();now+=150000;
  const marker=()=>[...h.http.files.values()].find(f=>f.metadata.appProperties?.financeTrackerSession);
  const resume=coordinator.resume.bind(coordinator);
  coordinator.resume=async()=>{try{return await resume();}catch(error){
   // Race window: another device's marker, also already stale, replaces ours.
   const file=marker(),record=JSON.parse(new TextDecoder().decode(file.bytes));
   file.bytes=new TextEncoder().encode(JSON.stringify({...record,sessionId:'invented-other-device'}));
   file.metadata.size=String(file.bytes.length);file.metadata.version=String(BigInt(file.metadata.version)+1n);throw error;}};
  await h.page.get('backup-file').emit('change');await h.page.click('verify-save-outcome');
  assert.equal(h.session.recoveryOutcome,'unverifiable');assert.equal(h.session.recoveryCause,'ownership-lost');
  assert.equal(JSON.parse(new TextDecoder().decode(marker().bytes)).sessionId,'invented-other-device');
  assert.equal(coordinator.canWrite,false);
 }finally{await h.close();Date.now=realNow;}
});

test('a connection that fails after claiming a session keeps it for recovery and leaves Open available',async()=>{
 const h=await setup();try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);
  h.http.fault({category:'create',effect:'status',status:400});
  await h.page.click('create-ledger');
  // The marker may exist in Drive, so the session identity is kept, never silently dropped.
  assert.ok(h.storage.lifecycle?.coordinator?.session);assert.equal(h.storage.lifecycle.started,false);
  assert.equal(h.session.ledger,null);assert.equal(h.session.busy,false);assert.equal(h.storage.busy,false);
  assert.equal(h.page.get('create-ledger').disabled,true);assert.equal(h.page.get('open-ledger').disabled,false);
 }finally{await h.close();}
});

for(const pickerAction of ['picked','cancel','error'])test('the Picker is disposed after '+pickerAction,async()=>{
 const h=await setup({pickerAction:pickerAction==='picked'?null:pickerAction});try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);
  await h.page.click('create-ledger');
  assert.equal(h.Picker.shown,1);assert.equal(h.Picker.disposed,1);
 }finally{await h.close();}
});

test('a token that expires while the Picker is open fails closed and changes nothing',async()=>{
 const h=await setup();const now=Date.now;try{
  await h.page.until(()=>!h.page.get('create-ledger').disabled);
  const show=h.Picker.prototype.setVisible;h.Picker.prototype.setVisible=function(...args){Date.now=()=>now()+2*3600*1000;return show.apply(this,args);};
  await h.page.click('create-ledger');Date.now=now;
  assert.match(h.page.get('action-status').textContent,/authorization|reconnect|expired/i);
  assert.equal(h.http.mutations,0);assert.equal(h.storage.lifecycle,null);assert.equal(h.storage.accessToken,'');
  assert.equal(h.session.ledger,null);assert.equal(h.session.busy,false);assert.equal(h.storage.busy,false);
 }finally{Date.now=now;await h.close();}
});
