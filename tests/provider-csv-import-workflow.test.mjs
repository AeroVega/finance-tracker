import test from 'node:test';
import assert from 'node:assert/strict';
import {mountProviderImportWorkflow} from '../js/provider-csv-import-workflow.mjs';
import {evaluateImportCoverage, createImportCoverageModel} from '../components/import-coverage-selector.mjs';
import {createSyntheticFinancialYear} from '../js/synthetic-financial-year.mjs';

// Real importer and selector with a minimal DOM event seam. This validates
// rendered content and lifecycle, not browser layout or native date widgets.
function setup(initial) {
  const doc={createElement:tag=>new Element(tag)};
  class Element {
    constructor(tag){this.tag=tag;this.children=[];this.ownerDocument=doc;this.events={};this.value='';this.checked=false;this.disabled=false;this.innerHTML='';this.dataset={};}
    setAttribute(k,v){this[k]=k==='disabled'?true:v;}
    append(...children){this.children.push(...children);}
    replaceChildren(...children){this.children=children;this.innerHTML='';}
    removeChild(child){this.children=this.children.filter(x=>x!==child);}
    contains(){return true;}
    querySelector(){return {focus(){}};}
    addEventListener(t,f){(this.events[t]??=[]).push(f);}
    removeEventListener(t,f){this.events[t]=(this.events[t]??[]).filter(x=>x!==f);}
    async emit(t,e={}){for(const f of this.events[t]??[])await f(e);}
  }
  const root=new Element('div');let ledger=initial,staged=null;
  const api=mountProviderImportWorkflow({root,getLedger:()=>ledger,stageImport:proposal=>{staged=proposal;ledger=proposal;}});
  const all=()=>{const list=[];function walk(n){list.push(n);n.children.forEach(walk);}walk(root);return list;};
  const one=predicate=>all().find(predicate);
  const file=one(n=>n.type==='file');
  return {root,api,all,one,file,setLedger:value=>{ledger=value;},staged:()=>staged,
    async load(csv){file.files=[{arrayBuffer:async()=>new TextEncoder().encode(csv).buffer}];await file.emit('change');},
    async map(accountId){const select=one(n=>n.tag==='select');select.value=accountId;await select.emit('change');},
    async coverage(start='2026-01-01',end='2026-01-31'){
      const container=one(n=>n.className==='provider-import-coverage');
      for(const [field,value] of [['start',start],['end',end]])await container.emit('change',{target:{dataset:{field},value}});
      await container.emit('click',{target:{dataset:{action:'confirm'},closest(){return this;}}});return container;
    },
    stage:()=>one(n=>n.textContent==='Import transactions'),
    status:()=>one(n=>n.className==='status-message').textContent
  };
}
const header='DATE,DESCRIPTION,AMOUNT,CHECK #,STATUS\n';
const valid=header+'01/15/2026,INVENTED WORKFLOW,7.50,,Posted\n';
const recipe=await createSyntheticFinancialYear();

test('real two-calendar selector stages provenance, then clearing after release removes transient data',async()=>{
  const h=setup(recipe.ledger);await h.load(valid);await h.map(recipe.accounts.checking);
  const calendar=await h.coverage();assert.match(calendar.innerHTML,/start date calendar/);assert.match(calendar.innerHTML,/end date calendar/);
  assert.equal(h.stage().disabled,false);await h.stage().emit('click');assert.ok(h.staged());
  const coverage=h.staged().imports.at(-1).declaredCoverage;
  assert.equal(coverage.provenance,'user-confirmed');assert.equal(coverage.confirmationEvidence.confirmationMethod,'explicit-component-confirmation');
  assert.equal(coverage.confirmationEvidence.reviewedEmptyExport,false);
  h.setLedger(null);h.api.refresh();assert.equal(h.all().filter(n=>n.tag==='select').length,0);assert.equal(calendar.innerHTML,'');assert.equal(h.stage().disabled,true);assert.equal(h.file.value,'');
});
test('header-only export needs explicit empty confirmation and fresh coverage confirmation',async()=>{
  const h=setup(recipe.ledger);await h.load(header);await h.map(recipe.accounts.checking);await h.coverage();assert.equal(h.stage().disabled,true);
  const empty=h.one(n=>n.type==='checkbox');empty.checked=true;await empty.emit('change');await h.coverage();assert.equal(h.stage().disabled,false);
  await h.stage().emit('click');assert.equal(h.staged().imports.at(-1).counts.rowsRecognized,0);assert.equal(h.staged().imports.at(-1).declaredCoverage.confirmationEvidence.reviewedEmptyExport,true);
});
test('nonempty files with unusable dates cannot masquerade as confirmed empty exports',async()=>{
  const h=setup(recipe.ledger);await h.load(header+'invalid,INVENTED,3.00,,Posted\n');await h.map(recipe.accounts.checking);const c=await h.coverage();
  assert.match(c.innerHTML,/No usable transaction dates/);assert.equal(h.stage().disabled,true);await h.stage().emit('click');assert.equal(h.staged(),null);
});
test('malformed rows with usable outlying dates remain visible and block coverage confirmation',async()=>{
  const h=setup(recipe.ledger);await h.load(valid+'03/02/2026,INVENTED BAD AMOUNT,bad,,Posted\n');await h.map(recipe.accounts.checking);const c=await h.coverage();
  assert.match(c.innerHTML,/2026-03-02 \(row 3\)/);assert.equal(h.stage().disabled,true);
});
test('Import uses exactly the dates shown, and dates that exclude a transaction disable it',async()=>{
  const h=setup(recipe.ledger);await h.load(valid);await h.map(recipe.accounts.checking);let c=await h.coverage();assert.equal(h.stage().disabled,false);
  await c.emit('change',{target:{dataset:{field:'end'},value:'2026-01-10'}});assert.equal(h.stage().disabled,true,'the January 15 row falls outside');
  await c.emit('change',{target:{dataset:{field:'end'},value:'2026-01-30'}});assert.equal(h.stage().disabled,false);
  await h.stage().emit('click');
  const coverage=h.staged().imports.at(-1).declaredCoverage;
  assert.deepEqual([coverage.start,coverage.end],['2026-01-01','2026-01-30']);
});
test('the file dates are suggested, and the day after the last import is one tap away',async()=>{
  const h=setup(recipe.ledger);await h.load(valid);await h.map(recipe.accounts.checking);
  const c=h.one(n=>n.className==='provider-import-coverage');
  assert.match(c.innerHTML,/data-field='start' value='2026-01-15'/);assert.match(c.innerHTML,/data-field='end' value='2026-01-15'/);
  assert.match(c.innerHTML,/Days inside it with no transactions count as covered/);
  const after=/Start on (\d{4}-\d{2}-\d{2}), the day after your last import/.exec(c.innerHTML);
  assert.ok(after,'the synthetic year ends before January 15, so the earlier start is offered');
  await c.emit('click',{target:{dataset:{action:'after-prior'},closest(){return this;}}});
  assert.match(c.innerHTML,new RegExp("data-field='start' value='"+after[1]+"'"));
  assert.equal(h.stage().disabled,false);
});
test('late failure from replaced file cannot invalidate the current file',async()=>{
  const h=setup(recipe.ledger);let reject;
  h.file.files=[{arrayBuffer:()=>new Promise((_,no)=>{reject=no;})}];const old=h.file.emit('change');
  await h.load(valid);await h.map(recipe.accounts.checking);await h.coverage();assert.equal(h.stage().disabled,false);
  reject(new Error('synthetic old read failure'));await old;assert.equal(h.stage().disabled,false);assert.doesNotMatch(h.status(),/not accepted/);
});
test('destroy prevents asynchronous file completion from reviving disposed content',async()=>{
  const h=setup(recipe.ledger);let resolve;
  h.file.files=[{arrayBuffer:()=>new Promise(yes=>{resolve=yes;})}];const old=h.file.emit('change');h.api.destroy();
  resolve(new TextEncoder().encode(valid).buffer);await old;assert.equal(h.root.children.length,0);assert.equal(h.staged(),null);
});

test('reviewed empty extension never suppresses invalid observed dates or invents an observed range',()=>{
  assert.equal(evaluateImportCoverage({start:'2026-01-01',end:'2026-01-31',observedDates:['bad'],reviewedEmptyExport:true}).valid,false);
  const model=createImportCoverageModel({observedDates:[],reviewedEmptyExport:true});
  model.setDates({start:'2026-01-01',end:'2026-01-31'});
  const result=model.confirm();assert.equal(result.status,'confirmed');assert.deepEqual(result.observedDateRange,{start:null,end:null});
  model.updateContext({observedDates:['bad'],reviewedEmptyExport:true});model.setDates({start:'2026-01-01',end:'2026-01-31'});assert.equal(model.confirm().status,'review-required');
});

test('SoFi and multi-account Fidelity use explicit account-scoped coverage and immutable source keys',async()=>{
  const {readFile}=await import('node:fs/promises');
  const {registerAccount}=await import('../js/canonical-import.mjs');
  const sofi=setup(recipe.ledger);await sofi.load(await readFile(new URL('../fixtures/sofi.csv',import.meta.url),'utf8'));
  await sofi.map(recipe.accounts.savings);await sofi.coverage('2026-02-01','2026-02-28');assert.equal(sofi.stage().disabled,false);
  await sofi.stage().emit('click');assert.equal(sofi.staged().imports.at(-1).accountId,recipe.accounts.savings);
  const ledger=registerAccount(recipe.ledger,{institutionId:'fidelity',accountType:'retirement',currency:'USD',displayName:'Invented second investment'});
  const fidelity=setup(ledger);await fidelity.load((await readFile(new URL('../fixtures/fidelity.csv',import.meta.url),'utf8')).replaceAll('000000000','INVENTED-SENSITIVE-A').replaceAll('000000001','INVENTED-SENSITIVE-B'));
  const selects=fidelity.all().filter(n=>n.tag==='select');assert.equal(selects.length,2);
  const containers=fidelity.all().filter(n=>n.className==='provider-import-coverage');
  for(let i=0;i<2;i++){
    selects[i].value=[recipe.accounts.investment,ledger.accounts.at(-1).accountId][i];await selects[i].emit('change');
    for(const [field,value] of [['start','2026-03-01'],['end','2026-03-31']])await containers[i].emit('change',{target:{dataset:{field},value}});
    await containers[i].emit('click',{target:{dataset:{action:'confirm'},closest(){return this;}}});
  }
  assert.equal(fidelity.stage().disabled,false);await fidelity.stage().emit('click');
  assert.equal(fidelity.staged().imports.length,ledger.imports.length+2);
  assert.equal(JSON.stringify(fidelity.staged()).includes('INVENTED-SENSITIVE-A'),false);
  assert.equal(JSON.stringify(fidelity.staged()).includes('INVENTED-SENSITIVE-B'),false);
});

test('verified CSV save, cold reopen, backup and restore retain provenance without retaining original bytes',async()=>{
  const {webcrypto,createHash}=await import('node:crypto');
  const {FullSnapshotApplication}=await import('../js/full-snapshot-application.mjs');
  const {HttpFullSnapshotDrive}=await import('./helpers/http-full-snapshot-drive.mjs');
  const {CanonicalWorkspaceSession}=await import('../js/canonical-workspace-session.mjs');
  const csv=header+'01/15/2026,"INVENTED WORKFLOW",7.50,,Posted\r\n';
  const fingerprint=createHash('sha256').update(csv).digest('hex');
  const assertNoOriginal=value=>{
    const body=Buffer.from(value);
    assert.equal(body.includes(csv),false,'no original CSV bytes');
    assert.equal(body.includes(Buffer.from(csv).toString('base64')),false,'no base64 CSV payload');
    assert.equal(body.includes(JSON.stringify(csv).slice(1,-1)),false,'no JSON-encoded original');
  };
  function drive(){
    const http=new HttpFullSnapshotDrive(),uploads=[];
    const fetchImpl=async (url,options)=>{
      if (['POST','PATCH'].includes(options?.method)) uploads.push(await new Response(options.body).text());
      return http.fetch(url,options);
    };
    const make=()=>new FullSnapshotApplication({folderId:http.folderId,accessToken:()=> 'invented-test-token',fetchImpl,cryptoImpl:webcrypto,lifecycleTarget:null,isOnline:()=>true,setIntervalImpl:()=>1,clearIntervalImpl:()=>{},visibilityDelayMs:0});
    const storage={lifecycle:null,
      async connect(){this.lifecycle=make();await this.lifecycle.start({initialize:true});},
      createLedgerStore(){return this.lifecycle.createLedgerStore();},
      async reopenIndependent(){await this.lifecycle.release();this.lifecycle=make();await this.lifecycle.start();return this.lifecycle;}
    };
    return {http,uploads,storage};
  }
  function checkDrive({http,uploads}){
    for (const payload of uploads) assertNoOriginal(payload);
    const kinds=new Set();
    for (const {metadata,bytes} of http.files.values()) {
      if (!bytes) continue;
      kinds.add(metadata.appProperties?.financeTrackerKind ?? metadata.name);
      assertNoOriginal(bytes);
    }
    assert.ok(kinds.has('snapshot-object'),'the simulator persisted canonical snapshot bytes');
    assert.deepEqual([...kinds].sort(),['commit-record','finance-tracker-active-session.json','finance-tracker-full-snapshot-manifest','snapshot-object']);
  }
  const source=drive(), {storage}=source;
  await storage.connect();const store=storage.createLedgerStore();await store.load();await store.save(recipe.ledger);
  const session=new CanonicalWorkspaceSession({storage,online:()=>true});await session.loadVerified();
  const h=setup(session.ledger),before=structuredClone(await store.load());
  await h.load(csv);await h.map(recipe.accounts.checking);await h.coverage();await h.stage().emit('click');
  session.stageCanonicalImport(h.staged());assert.deepEqual(await store.load(),before);
  const expected=structuredClone(session.ledger);await session.save();
  await storage.reopenIndependent();const reopened=new CanonicalWorkspaceSession({storage,online:()=>true});await reopened.loadVerified();
  assert.deepEqual(reopened.ledger,expected);
  const run=reopened.ledger.imports.at(-1);
  assert.equal(run.fileFingerprint,fingerprint);
  assert.equal(run.declaredCoverage.confirmationEvidence.kind,'user-confirmed');
  assert.ok(reopened.ledger.activities.some(activity=>activity.sourceDescription==='INVENTED WORKFLOW'));
  checkDrive(source);
  for(const password of [undefined,'invented passphrase']){
    const raw=await reopened.exportBackup({password});
    assertNoOriginal(raw);
    const target=drive(), restored=new CanonicalWorkspaceSession({storage:target.storage});
    await restored.importBackup(raw,{password});
    assert.equal(target.uploads.length,0,'archive preview is local');
    assertNoOriginal(JSON.stringify(restored.ledger));
    assert.deepEqual(restored.ledger,expected);
    await restored.restoreBackupToNewCopy();
    assert.deepEqual(restored.ledger,expected);
    checkDrive(target);
    await target.storage.lifecycle.release();
  }
  await storage.lifecycle.release();
});
test('a file for an institution with exactly one account shows that account already chosen',async()=>{
  const {readFile}=await import('node:fs/promises');
  // The invented year has one SoFi account and two Wells Fargo accounts.
  const sofi=setup(recipe.ledger);await sofi.load(await readFile(new URL('../fixtures/sofi.csv',import.meta.url),'utf8'));
  assert.equal(sofi.one(n=>n.tag==='select').value,recipe.accounts.savings);
  assert.equal(sofi.stage().disabled,false,'the file dates and the only account are enough to import');
  const wells=setup(recipe.ledger);await wells.load(valid);
  assert.equal(wells.one(n=>n.tag==='select').value,'');
  assert.equal(wells.stage().disabled,true);
});
