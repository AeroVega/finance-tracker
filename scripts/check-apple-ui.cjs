// Optional browser acceptance check. Requires a local server and Playwright.
// External HTTPS requests are blocked; all financial records are invented.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const base = process.env.FINANCE_UI_URL || 'http://127.0.0.1:4173/finance-tracker/';
// The More tab opens the More drawer; its This workspace row opens the More page.
// The drawer locks page scroll until it has closed, so wait for that before scrolling More.
const openMore = async page => { await page.click('#nav-storage'); await page.click('#drawer-workspace'); await page.waitForFunction(() => !document.getElementById('more-drawer').open && !document.documentElement.classList.contains('drawer-open')); await page.waitForTimeout(300); };
// Google is blocked here, so open invented records the one way that needs no Drive:
// a local synthetic backup checked and opened as a preview from the start screen.
const openInventedBackup = async (page, kind) => {
 const bytes = await page.evaluate(async kind => {
  const {encodeFullSnapshotBackup} = await import('./js/full-snapshot-backup.mjs');
  const recipe = kind === 'position'
   ? await (await import('./js/synthetic-financial-position.mjs')).createSyntheticFinancialPosition()
   : await (await import('./js/synthetic-financial-year.mjs')).createSyntheticFinancialYear();
  return Array.from(await encodeFullSnapshotBackup(recipe.ledger));
 }, kind);
 if (!await page.locator('#restore-tools').evaluate(el => el.open)) await page.click('#restore-tools > summary');
 await page.setInputFiles('#backup-file', {name:'invented-backup.json', mimeType:'application/json', buffer:Buffer.from(bytes)});
 await page.click('#stage-backup');
 await page.waitForFunction(() => document.querySelector('#data-mode').dataset.mode === 'preview');
 // A ledger opens on the current month; show the invented month that has records, as the period bar would.
 await page.evaluate(() => { const select = document.getElementById('month-filter'); if (![...select.options].some(option => option.value === '2025-01')) select.add(new Option('January 2025', '2025-01')); select.value = '2025-01'; select.dispatchEvent(new Event('change')); });
};
(async () => {
 const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',args:['--no-sandbox']});
 for (const [width,height,large,safe] of [[320,568,false,false],[390,844,false,true],[740,390,false,true],[844,390,false,true],[820,1180,false,false],[1024,768,false,false],[1440,900,false,false],[320,700,true,false],[568,320,true,true]]) {
  const page = await browser.newPage({viewport:{width,height},hasTouch:width<1000});
  const errors=[]; page.on('pageerror', e=>errors.push(e.message));
  await page.route('https://**/*',r=>r.abort());
  await page.goto(base);
  if (large) await page.addStyleTag({content:'html {font-size:200%}'});
  if (safe) await page.addStyleTag({content:':root {--safe-top:24px;--safe-right:24px;--safe-bottom:34px;--safe-left:24px}'});
  await openInventedBackup(page, 'position');
  assert.equal(await page.evaluate(()=>location.hash), '#overview');
  if (width === 390) {
   await page.locator('#recent-activities button').first().click();
   const title = await page.locator('#detail-title').innerText();
   await page.fill('#correction-rationale', 'INVENTED preserve this unfinished edit');
   await page.click('#nav-overview'); await page.locator('#recent-activities button').first().click();
   assert.equal(await page.inputValue('#correction-rationale'), 'INVENTED preserve this unfinished edit');
   await page.click('#nav-overview');
   page.once('dialog', dialog=>dialog.dismiss());
   await page.locator('#recent-activities button').nth(1).click();
   assert.equal(await page.locator('#detail-title').textContent(), title);
   await page.locator('#recent-activities button').first().click();
   await page.fill('#correction-rationale', ''); await page.click('#close-detail');
   const homeScroll = await page.evaluate(()=>{scrollTo(0,400);return scrollY});
   await page.click('#nav-transactions');
   const activityScroll = await page.evaluate(()=>{scrollTo(0,300);return scrollY});
   await page.click('#nav-overview'); assert.equal(await page.evaluate(()=>scrollY), homeScroll);
   await page.click('#nav-overview'); assert.equal(await page.evaluate(()=>scrollY), 0);
   await page.goBack(); assert.equal(await page.evaluate(()=>scrollY), activityScroll);
   await page.goForward(); assert.equal(await page.evaluate(()=>scrollY), 0);
  }
  await page.locator('#recent-activities button').first().click();
  await page.click('#close-detail');
  assert.equal(await page.evaluate(()=>location.hash), '#overview');
  await page.locator('#workspace-scope > summary').press('Enter');
  assert.equal(await page.locator('#account-filter').isVisible(), true);
  await page.selectOption('#account-filter', {label:'Invented checking'});
  assert((await page.locator('#scope-period-title').innerText()).includes('Invented checking'));
  await page.locator('#workspace-scope > summary').press('Enter');
  await page.click('#nav-position');
  await page.locator('#position-accounts button', {hasText:'Invented checking'}).click();
  if (!await page.evaluate(() => document.getElementById('balance-editor').open)) await page.getByText('Add a balance from your bank', {exact:true}).click();
  await page.fill('#balance-source', 'Invented unfinished balance evidence');
  await page.click('#nav-overview'); await page.click('#nav-position');
  assert.equal(await page.inputValue('#balance-source'), 'Invented unfinished balance evidence');
  for (const name of ['overview','transactions','position','storage']) {
   if (name === 'storage') await openMore(page); else await page.click('#nav-'+name);
   await page.waitForFunction(n=>!document.getElementById(n).hidden,name);
   await page.waitForTimeout(80);
   assert.equal(await page.locator('.workspace-page:visible').count(),1);
   // On overflow, name the widest elements so the failure says what to fix.
   const dims=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,wide:[...document.querySelectorAll('body *')].filter(e=>e.getClientRects().length&&e.getBoundingClientRect().right>innerWidth+1).slice(0,5).map(e=>e.tagName+'#'+e.id+'.'+e.className)}));
   assert(dims.scroll<=dims.width+1,`overflow ${width}/${large} ${name}: ${JSON.stringify(dims)}`);
   if (width<=760) {
    for (const link of await page.locator('.primary-nav a').all()) {
     const box=await link.boundingBox(); assert(box.height>=44&&box.width>=44,'touch target');
    }
   }
  }
  await page.click('#nav-transactions');
  await page.locator('#transaction-rows td:nth-child(2)').first().click();
  await page.fill('#correction-rationale','Invented browser check, unfinished draft');
  await page.click('#nav-position'); await page.click('#nav-transactions'); await page.click('#resume-detail');
  assert.equal(await page.inputValue('#correction-rationale'),'Invented browser check, unfinished draft');
  // Apply needs a real change: classify the row as spending or income, whichever its sign allows.
  const out = (await page.locator('#detail-amount').innerText()).trim().startsWith('-');
  await page.selectOption('#classification', out ? 'spending' : 'income');
  await page.fill('#correction-rationale','Invented browser check, unfinished draft');
  await page.click('#stage-correction');
  await page.waitForSelector('#draft-bar:not([hidden])');
  await page.fill('#correction-rationale', 'Invented second unfinished correction');
  await page.waitForTimeout(100);
  if (width<=760) {
   const inFlow = await page.locator('#draft-bar').evaluate(el=>getComputedStyle(el).position!=='sticky');
   if (inFlow) await page.locator('#draft-bar').scrollIntoViewIfNeeded();
   const nav=await page.locator('.primary-nav').boundingBox(),draft=await page.locator('#draft-bar').boundingBox();
   assert(draft.y+draft.height<=nav.y-6,`draft overlaps navigation ${width}/${large}`);
   if (height<=450) {
    assert.equal(inFlow, true, 'short windows need a scrolling draft bar');
    await page.locator('#correction-rationale').scrollIntoViewIfNeeded();
    const box=await page.locator('#correction-rationale').boundingBox();
    const hit=await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.id,{x:box.x+box.width/2,y:box.y+box.height/2});
    assert.equal(hit,'correction-rationale','fixed chrome blocks editing');
   }
  }
  await openMore(page);
  await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
  await page.waitForTimeout(100);
  const last=await page.locator('.more-footer p').last().boundingBox();
  const draft=await page.locator('#draft-bar').boundingBox();
  assert(last.y+last.height<draft.y,`footer hidden ${width}/${large}: ${JSON.stringify({last,draft})}`);
  if (process.env.FINANCE_UI_SCREENSHOTS) await page.screenshot({path:`${process.env.FINANCE_UI_SCREENSHOTS}/finance-${width}${large?'-large':''}.png`});
  if (width === 820) {
   await page.setViewportSize({width:390,height:844});
   await page.waitForTimeout(100);
   assert.equal(await page.inputValue('#balance-source'), 'Invented unfinished balance evidence');
   assert.equal(await page.inputValue('#correction-rationale'), 'Invented second unfinished correction');
   const nav=await page.locator('.primary-nav').boundingBox(), bar=await page.locator('#draft-bar').boundingBox();
   assert(bar.y+bar.height<=nav.y-6, 'resized draft overlaps phone navigation');
   await page.setViewportSize({width,height});
   await page.waitForTimeout(100);
   assert.equal(await page.inputValue('#balance-source'), 'Invented unfinished balance evidence');
  }
  assert.deepEqual(errors,[]);
  console.log(`PASS ${width}x${height}, large text=${large}, injected insets=${safe}: routes, overflow, targets, draft continuity and clearance`);
  await page.close();
 }
 const p=await browser.newPage();
 await p.route('https://**/*',r=>r.abort());
 await p.goto(base); await openInventedBackup(p, 'year');
 await p.locator('#workspace-scope > summary').click();
 await p.selectOption('#account-filter', {label:'Invented investment'});
 // The period bar drives the hidden #month-filter; set it the way the period bar does.
 await p.evaluate(() => { const select = document.getElementById('month-filter'); if (![...select.options].some(option => option.value === '2025-01')) select.add(new Option('January 2025', '2025-01')); select.value = '2025-01'; select.dispatchEvent(new Event('change')); });
 assert((await p.locator('#recent-activities').innerText()).includes('Unknown status · excluded'));
 await p.getByRole('button',{name:/Inspect INVENTED BROKERAGE FEE/}).click();
 await p.selectOption('#posting-status','pending');
 await p.fill('#correction-rationale','INVENTED pending evidence'); await p.click('#stage-correction');
 await p.selectOption('#correction-type','classification'); await p.selectOption('#classification','spending');
 await p.fill('#correction-rationale','INVENTED fee classification'); await p.click('#stage-correction');
 await p.click('#nav-overview');
 assert((await p.locator('#recent-activities').innerText()).includes('Pending · excluded'));
 // Home says an empty month is missing data, never $0.
 assert((await p.locator('#summary-empty').innerText()).includes('missing data, not $0'));
 await p.click('#nav-transactions');
 assert((await p.locator('#transaction-rows').innerText()).includes('Pending · excluded'));
 console.log('PASS pending/unknown labels and excluded-value qualifications through the synthetic editor');
 const manifest=await (await p.request.get(new URL('manifest.webmanifest',base).href)).json();
 assert.equal(manifest.scope,'./'); assert.equal(manifest.start_url,'./');
 for(const icon of [...manifest.icons,{src:'assets/icons/apple-touch-icon.png'}]) {
  const response=await p.request.get(new URL(icon.src,base).href);
  assert.equal(response.status(),200);assert(response.headers()['content-type'].includes('image/png'));
 }
 console.log('PASS anonymous subpath manifest and icon delivery');
 for (const width of [375,768]) {
  const diagnostics=await browser.newPage({viewport:{width,height:900}});
  await diagnostics.route('https://**/*',r=>r.abort());
  await diagnostics.goto(base); await diagnostics.click('#nav-storage'); await diagnostics.click('#drawer-recovery');
  await diagnostics.click('#diagnostic-self-test');
  const report=diagnostics.locator('#diagnostic-test-status + .app-diagnostics');
  await report.waitFor({state:'visible'});
  assert((await report.locator('textarea').inputValue()).includes('diagnostic-self-test'));
  assert(await report.locator('textarea').evaluate(el=>parseFloat(getComputedStyle(el).fontSize)>=16));
  for(const control of await report.locator('button').all()) {
   const box=await control.boundingBox();assert(box.height>=44&&box.width>=44,'diagnostic touch target');
  }
  assert(await diagnostics.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'diagnostic horizontal overflow');
  await diagnostics.evaluate(async()=>{
   const {showDiagnostic}=await import('./js/app-diagnostics.mjs');
   const target=document.getElementById('diagnostic-test-status');
   showDiagnostic({code:'category-required'},{surface:'workspace',target});
  });
  assert.equal(await report.count(),0,'input validation must not display diagnostic panel');
  await diagnostics.close();
 }
 console.log('PASS diagnostics self-test, input tier, 375/768px overflow and touch controls');
 await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
