/* Page navigation keeps the ledger and every editor mounted. It never reads or
   writes financial storage. Hashes contain page names only, never record IDs. */
const pages = {
  overview: {title:'Home', description:'Money in and out, and what needs your attention.', group:'overview', period:true},
  insights: {title:'Insights', description:'What stands out in the last full month, and whether cash may run short.', group:'overview'},
  quality: {title:'Data quality', description:'Stale balances, stale imports, coverage gaps and months that need a fix.', group:'overview'},
  import: {title:'Import', description:'Add a Wells Fargo, SoFi or Fidelity CSV. The file is read on this device.', group:'overview'},
  transactions: {title:'Activity', description:'Find, filter and inspect transactions.', group:'transactions', period:true},
  // Investment and loan statements; checking, savings and cards use the balance check in Accounts.
  reconciliation: {title:'Statement check', description:'Check an investment or loan month against its statement.', group:'position', period:true},
  categories: {title:'Categories', description:'Add, rename, nest and delete the categories you file transactions under.', group:'transactions'},
  rules: {title:'Rules', description:'File transactions that need review by their description, first rule first.', group:'transactions'},
  history: {title:'Workbook history', description:'Monthly totals from the old workbook, kept apart from imported transactions.', group:'transactions'},
  transfers: {title:'Match transfers', description:'Link both sides of transfers between your accounts.', group:'transactions'},
  'activity-detail': {title:'Transaction', description:'Inspect the evidence before making a change.', group:'transactions'},
  position: {title:'Accounts', description:'Is every account current? Dated balances and 12 months of coverage.', group:'position', date:true},
  // On phones one account's detail replaces the list. Wider screens show both in
  // the same section, so this route only changes which column is visible.
  account: {title:'Accounts', description:'One account: dated balances, coverage and evidence.', group:'position', date:true, section:'position'},
  planning: {title:'Planning', description:'Monthly budgets and a three-month cash projection.', group:'planning'},
  storage: {title:'This workspace', description:'Save, undo, reopen or close the open folder.', group:'storage'},
  backup: {title:'Backup', description:'Download a verified local backup of the last saved copy.', group:'storage'},
  workbook: {title:'Workbook history', description:'Import or review monthly summaries from the old workbook.', group:'storage'},
  recovery: {title:'Recovery and diagnostics', description:'Recover interrupted saves and inspect local problem reports.', group:'storage'},
  migration: {title:'History migration', description:'Move the old workbook’s monthly history in, one year at a time.', group:'storage'}
};
const primary = ['overview', 'transactions', 'position', 'planning', 'storage'];
const secondary = {transactions:['transactions', 'categories', 'rules', 'history']};
// Retired page names that still resolve, so saved links and history keep working.
// #review opens Activity with the Needs review filter on; #holdings opens an
// investment account's detail, where holdings now live; #add-account opens
// Accounts with the Add an account form.
const aliases = {review:'transactions', holdings:'account', 'add-account':'position'};
const sectionOf = page => pages[page].section || page;
export function createWorkspacePages({document, window, onNavigate = () => {}, onAlias = () => {}}) {
  const $ = id => document.getElementById(id);
  const scrollPositions = new Map();
  let current = null, revision = 0, loaded = false, detailAvailable = false, detailReturn = 'transactions', accountAvailable = false;
  if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
  function syncScope() {
    const info = pages[current];
    $('workspace-scope').hidden = !loaded || (!info.period && !info.date);
    $('month-scope').hidden = !loaded || !info.period;
    $('no-ledger-notice').hidden = loaded || current === 'overview' || current === 'storage' || current === 'recovery';
  }
  function apply(requested, {focus = true} = {}) {
    if (requested === 'main-content') { $('main-content').focus(); return; }
    if (Object.hasOwn(aliases, requested)) {
      try { onAlias(requested); } catch { /* The alias still navigates. */ }
      requested = aliases[requested];
    }
    const next = Object.hasOwn(pages, requested) ? requested : 'overview';
    const target = next === 'activity-detail' && !detailAvailable ? 'transactions' : next === 'account' && !accountAvailable ? 'position' : next;
    if (window.location.hash !== '#' + target) { try { window.history.replaceState(null, '', '#' + target); } catch { /* History API may be restricted; still switch views. */ } }
    if (current === target) return;
    if (current) scrollPositions.set(current, window.scrollY || 0);
    current = target; revision++;
    try { onNavigate(target); } catch { /* Observational only; navigation must not depend on diagnostics. */ }
    const info = pages[target];
    for (const key of new Set(Object.keys(pages).map(sectionOf))) $(key).hidden = key !== sectionOf(target);
    $('position').setAttribute('data-view', target === 'account' ? 'detail' : 'list');
    for (const key of primary) {
      const link = $('nav-' + key);
      if (info.group === key) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    for (const key of secondary.transactions) {
      const link = $('sub-' + key);
      if (target === key) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    $('page-title').textContent = info.title;
    $('page-description').textContent = info.description;
    document.title = info.title + ' · Finance Tracker';
    $('activity-navigation').hidden = !secondary.transactions.includes(target);
    syncScope();
    $('position-date-scope').hidden = !info.date;
    $('scope-period-title').hidden = Boolean(info.date);
    $('scope-position-title').hidden = !info.date;
    $('scope-help').textContent = info.date
      ? 'Account and date apply to balances and holdings. The activity period is separate.'
      : 'Account and period apply to Home and Activity. Search and filters change rows only.';
    if (focus) $(target === 'account' ? 'account-title' : 'page-title').focus({preventScroll:true});
    window.scrollTo?.({top:scrollPositions.get(target) || 0, behavior:'instant'});
  }
  function go(page, {replace = false, focus = true} = {}) {
    if (Object.hasOwn(aliases, page)) { try { onAlias(page); } catch { /* still navigates */ } page = aliases[page]; }
    if (page === 'account' && !accountAvailable) page = 'position';
    if (!Object.hasOwn(pages, page)) page = 'overview';
    if (current !== page) { try { window.history[replace ? 'replaceState' : 'pushState'](null, '', '#' + page); } catch { /* History API may be restricted; still switch views. */ } }
    apply(page, {focus});
  }
  // Route links before the browser performs an anchor jump. Otherwise it can
  // overwrite the previous page's scroll position or skip the filter header.
  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target?.closest?.('a[href^="#"]');
    if (!link || link.getAttribute('download') !== null) return;
    const target = link.getAttribute('target');
    if (target && target !== '_self') return;
    const page = link.getAttribute('href').slice(1);
    if (!Object.hasOwn(pages, page) && !Object.hasOwn(aliases, page)) return;
    event.preventDefault();
    if (current === page) {
      window.scrollTo?.({top:0, behavior:'instant'});
      $('page-title').focus({preventScroll:true});
    } else if (Object.hasOwn(aliases, page) && aliases[page] === current) {
      try { onAlias(page); } catch { /* still scrolls */ }
      window.scrollTo?.({top:0, behavior:'instant'});
    } else go(page);
  });
  window.addEventListener('hashchange', () => apply(window.location.hash.slice(1)));
  // pushState routes also participate in browser Back/Forward.
  window.addEventListener('popstate', () => apply(window.location.hash.slice(1)));
  apply(window.location.hash.slice(1), {focus:false});
  return {
    go,
    setLoaded(value) { loaded = Boolean(value); syncScope(); },
    get current() { return current; },
    get revision() { return revision; },
    openDetail({navigate = true} = {}) {
      detailAvailable = true; $('resume-detail').hidden = false;
      if (navigate) { if (current !== 'activity-detail') detailReturn = current === 'overview' ? current : 'transactions'; go('activity-detail'); }
    },
    closeDetail() { detailAvailable = false; $('resume-detail').hidden = true; go(detailReturn, {replace:true}); },
    // An account detail exists only while the controller has an account selected.
    setAccountAvailable(value) {
      accountAvailable = Boolean(value);
      if (!accountAvailable && current === 'account') go('position', {replace:true});
    },
    openAccount() { if (accountAvailable && current !== 'account') go('account'); },
    clearDetail() {
      detailAvailable = false; $('resume-detail').hidden = true;
      if (current === 'activity-detail') go('transactions', {replace:true});
    }
  };
}
