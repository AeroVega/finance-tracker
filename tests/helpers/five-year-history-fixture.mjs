// A realistic multi-year invented ledger for the five-year storage test.
// Every record goes through the app's own APIs: provider CSV parsing, canonical
// import, review decisions, financial events, rules, categories, planning,
// position events and workbook history. All names, numbers and accounts are
// invented. See docs/FIVE_YEAR_STORAGE_TEST.md.
import {parseProviderCsv} from '../../js/provider-csv.mjs';
import {createLedger, registerAccount, prepareCanonicalImport, applyFinancialEvents, applyReviewDecision,
  getEffectiveActivities, validateLedger} from '../../js/canonical-import.mjs';
import {applyCategoryEvents} from '../../js/category-records.mjs';
import {categoryCatalog} from '../../js/category-catalog.mjs';
import {applyRuleEvents, ruleTargets, filingCommands} from '../../js/rule-records.mjs';
import {ruleCatalog} from '../../js/rule-catalog.mjs';
import {applyPlanningEvents} from '../../js/planning.mjs';
import {applyPositionEvent} from '../../js/financial-position.mjs';
import {prepareHistoricalSummaries} from '../../js/historical-monthly-summary.mjs';

export const FIVE_YEAR_FIXTURE_DEFAULTS = Object.freeze({years: 5, transactionsPerYear: 725, seed: 1, startYear: 2022});

// Parts of the owner's history that have no public API and are left out.
export const FIVE_YEAR_FIXTURE_OMISSIONS = Object.freeze([
  'Insights dismissals: their fingerprints come from computed findings, not from an input the fixture controls.',
  'Historical reconciliations: they need the workbook month to fall inside reviewed import coverage, and workbook history here predates the ledger.',
  'Quiet periods, account closures and statement reconciliations: the invented accounts stay open and active.',
]);

// mulberry32: a small seeded generator, so a seed always builds the same ledger.
function generator(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  const pick = list => list[Math.floor(next() * list.length)];
  const hex = n => Array.from({length: n}, () => Math.floor(next() * 16).toString(16)).join('');
  const digits = n => Array.from({length: n}, () => Math.floor(next() * 10)).join('');
  const uuid = () => `${hex(8)}-${hex(4)}-4${hex(3)}-${'89ab'[Math.floor(next() * 4)]}${hex(3)}-${hex(12)}`;
  // Log-normal around a typical amount, in cents.
  const amount = (typical, spread = 0.45) => {
    const u = Math.max(next(), 1e-9), v = next();
    const normal = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    return Math.max(100, Math.round(typical * Math.exp(spread * normal)));
  };
  return {next, int, pick, hex, digits, uuid, amount};
}

const pad = n => String(n).padStart(2, '0');
const money = cents => `${cents < 0 ? '-' : ''}${Math.floor(Math.abs(cents) / 100)}.${pad(Math.abs(cents) % 100)}`;
const cell = value => {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
const csvBytes = rows => new TextEncoder().encode(rows.map(row => row.map(cell).join(',')).join('\n') + '\n');
const daysIn = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const iso = (year, month, day) => `${year}-${pad(month)}-${pad(day)}`;
const us = date => `${date.slice(5, 7)}/${date.slice(8)}/${date.slice(0, 4)}`;
const shiftDays = (date, days) => {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

const SYLLABLES = ['ka', 'lo', 'ven', 'dra', 'mi', 'sol', 'tor', 'ba', 'qui', 'ren', 'zel', 'mar', 'po', 'lin', 'fa', 'gro', 'ess', 'tal', 'vi', 'nor', 'bel', 'cas', 'dun', 'har', 'jo', 'kes', 'lum', 'oro', 'pel', 'sev'];
const KINDS = [
  ['MARKET', 'groceries', 6500, 9], ['FOODS', 'groceries', 4800, 6], ['CAFE', 'dining', 1400, 8], ['GRILL', 'dining', 3800, 5],
  ['KITCHEN', 'dining', 2900, 5], ['FUEL', 'transport', 4200, 6], ['TRANSIT', 'transport', 600, 3], ['PHARMACY', 'health', 2400, 3],
  ['CLINIC', 'health', 9000, 1], ['HARDWARE', 'household', 3600, 3], ['HOME GOODS', 'household', 5200, 2], ['OUTFITTERS', 'shopping', 6800, 3],
  ['BOOKS', 'education', 2600, 1], ['CINEMA', 'entertainment', 2800, 2], ['GAMES', 'entertainment', 3500, 1], ['SALON', 'personal-care', 4500, 1],
  ['PET SUPPLY', 'pet-care', 4100, 2], ['GARDEN', 'garden', 3300, 1], ['STREAMING', 'subscriptions', 1599, 1], ['AIRWAYS', 'travel', 32000, 0.3],
  ['LODGE', 'travel', 21000, 0.3], ['GIFTS', 'gifts-and-donations', 4000, 1], ['AUTO CARE', 'car-maintenance', 12000, 0.5], ['FITNESS', 'fitness', 4900, 0.5],
];
const CITIES = ['NORTHBRIDGE CO', 'ELMSTEAD CO', 'KESTRAL CO', 'MILLBANK CO', 'ORVALE CO', 'PINECREST CO', 'REDFORD CO', 'SALTMERE CO',
  'TAMSWORTH CO', 'WILLOWAY CO', 'ASHGROVE CO', 'BRIARTON CO', 'COLDWATER CO', 'DUNMORE CO', 'FALLOWAY UT', 'GLENHAVEN NM'];
const NEW_CATEGORIES = [
  ['pet-care', 'Pet care', 'spending', null], ['garden', 'Garden', 'spending', null], ['car-maintenance', 'Car maintenance', 'spending', 'transport'],
  ['fitness', 'Fitness', 'spending', 'health'], ['coffee', 'Coffee', 'spending', 'dining'], ['restaurants', 'Restaurants', 'spending', 'dining'],
  ['takeout', 'Takeout', 'spending', 'dining'], ['fuel', 'Fuel', 'spending', 'transport'], ['parking', 'Parking', 'spending', 'transport'],
  ['electric', 'Electric', 'spending', 'utilities'], ['water', 'Water', 'spending', 'utilities'], ['internet', 'Internet', 'spending', 'utilities'],
  ['phone', 'Phone', 'spending', 'utilities'], ['rent', 'Rent', 'spending', 'housing'], ['renters-insurance', 'Renters insurance', 'spending', 'insurance'],
  ['clothing', 'Clothing', 'spending', 'shopping'], ['electronics', 'Electronics', 'spending', 'shopping'], ['books', 'Books', 'spending', 'education'],
  ['bonus', 'Bonus', 'income', null], ['dividends', 'Dividends', 'income', null],
];
const COLORS = ['blue', 'cyan', 'teal', 'green', 'gold', 'orange', 'brown', 'red', 'pink', 'magenta', 'violet', 'slate'];
const BUDGET_CATEGORIES = ['groceries', 'dining', 'transport', 'health', 'household', 'shopping', 'entertainment', 'travel', 'subscriptions',
  'personal-care', 'pet-care', 'garden', 'gifts-and-donations', 'utilities', 'education'];
const HOLDINGS = [['VNTRX', 'mutual-fund', 9100], ['QZBLX', 'mutual-fund', 4800], ['ORLDX', 'etf', 21000], ['KSTPX', 'etf', 7600],
  ['FRWBD', 'bond', 10200], ['MLNQS', 'stock', 15400], ['TPRVK', 'stock', 6300]];

function inventMerchants(random, count) {
  const names = new Set(), merchants = [];
  while (merchants.length < count) {
    const word = Array.from({length: random.int(2, 3)}, () => random.pick(SYLLABLES)).join('').toUpperCase();
    const [kind, categoryId, typical, weight] = random.pick(KINDS);
    const name = `${word} ${kind}`;
    if (names.has(name)) continue;
    names.add(name);
    // Zipf-like weight: a few merchants carry most purchases.
    merchants.push({name, categoryId, typical: random.amount(typical, 0.25), city: random.pick(CITIES),
      store: random.next() < 0.4 ? `#${random.digits(4)}` : '', weight: weight / (1 + merchants.length / 12)});
  }
  return merchants;
}

/**
 * Builds an invented multi-year ledger one month at a time.
 * `onMonthEnd(ledger, {year, month, index})` runs after each month's imports,
 * filing and records, which is where the owner would save. It may be async.
 */
export async function fiveYearHistoryFixture({years = 5, transactionsPerYear = 725, seed = 1, startYear = 2022, onMonthEnd = null} = {}) {
  if (!Number.isInteger(years) || years < 1 || years > 60 || !Number.isInteger(transactionsPerYear) || transactionsPerYear < 300 ||
    !Number.isInteger(seed)) throw new TypeError('invalid-five-year-fixture-options');
  const random = generator(seed);
  let clock = `${startYear}-01-01T09:00:00.000Z`;
  const options = {now: () => clock, idFactory: random.uuid};
  const merchants = inventMerchants(random, 300);
  const totalWeight = merchants.reduce((sum, m) => sum + m.weight, 0);
  const merchant = () => {
    let roll = random.next() * totalWeight;
    for (const m of merchants) if ((roll -= m.weight) <= 0) return m;
    return merchants.at(-1);
  };
  const employer = `${random.pick(SYLLABLES)}${random.pick(SYLLABLES)}${random.pick(SYLLABLES)} SYSTEMS INC`.toUpperCase();
  const counts = {imports: 0, reviewDecisions: 0, ruleFiled: 0, manualClassifications: 0, categoryCorrections: 0, bankCorrections: 0,
    refundLinks: 0, transferLinks: 0, unclassifiedLeft: 0};

  let ledger = createLedger(options);
  const definitions = [
    ['sofiChecking', 'sofi', 'checking', 'sofi-csv-v1', 'Invented SoFi checking'],
    ['sofiSavings', 'sofi', 'savings', 'sofi-csv-v1', 'Invented SoFi savings'],
    ['wfChecking', 'wells-fargo', 'checking', 'wells-fargo-csv-v1', 'Invented Wells Fargo checking'],
    ['wfCard', 'wells-fargo', 'credit-card', 'wells-fargo-csv-v1', 'Invented Wells Fargo card'],
    ['brokerage', 'fidelity', 'brokerage', 'fidelity-accounts-history-csv-v1', 'Invented Fidelity brokerage'],
  ];
  const accounts = {};
  for (const [key, institutionId, accountType, , displayName] of definitions) {
    ledger = registerAccount(ledger, {institutionId, accountType, displayName, currency: 'USD'}, options);
    accounts[key] = ledger.accounts.at(-1).accountId;
  }
  const brokerageKey = `X${random.digits(8)}`;

  // Workbook history for the five years before the ledger starts, as one reviewed batch.
  const historyStart = startYear - 5, records = [];
  for (let year = historyStart; year < startYear; year++) for (let month = 1; month <= 12; month++) {
    const income = random.amount(820000, 0.08), items = BUDGET_CATEGORIES.slice(0, 12).map(id => [id, random.amount(30000, 0.6)]);
    const expense = items.reduce((sum, [, cents]) => sum + cents, 0);
    const usd = cents => ({amount: money(cents), currency: 'USD'});
    records.push({month: `${year}-${pad(month)}`,
      summary: {incomeTotal: usd(income), expenseTotal: usd(expense), netCashFlow: usd(income - expense), netWorthSnapshot: usd(4000000 + (year - historyStart) * 1500000 + month * 90000)},
      breakdowns: {incomeSources: {complete: true, items: [{label: 'Invented wages', amount: usd(income - 4000)}, {label: 'Invented interest', amount: usd(4000)}]},
        expenseCategories: {complete: true, items: items.map(([label, cents]) => ({label: `Invented ${label}`, amount: usd(cents)}))}},
      provenance: {workbook: 'invented-household-workbook.xlsx', worksheet: `Invented ${year}`, mapping: 'invented mapping v1', cell: `B${month + 3}`}});
  }
  ledger = prepareHistoricalSummaries(ledger, {
    input: {format: 'finance-tracker-historical-monthly-summaries', version: 1, expectedMonthRange: {start: `${historyStart}-01`, end: `${startYear - 1}-12`}, records},
    decisions: records.map((_, recordIndex) => ({recordIndex, action: 'accept', reason: 'Checked against the invented workbook'}))}, {now: clock, id: random.uuid()});
  validateLedger(ledger);

  // Categories: twenty more than the built-in list, some as subcategories.
  ledger = applyCategoryEvents(ledger, NEW_CATEGORIES.map(([id, label, direction, parentId], i) =>
    ({type: 'define', commandId: `fixture:category:${id}`, label, direction, parentId, color: i % 3 === 0 ? COLORS[i % COLORS.length] : null})), options);
  const createdCategories = categoryCatalog(ledger).categories.filter(c => !c.builtIn).map(c => c.id);

  // Rules: sixty, one per busy merchant, then a run order.
  const ruleMerchants = [...merchants].sort((a, b) => b.weight - a.weight).slice(0, 56);
  const ruleCommandList = ruleMerchants.map((m, i) => ({type: 'define', commandId: `fixture:rule:${i}`, descriptionContains: m.name,
    activityKind: 'spending', categoryId: m.categoryId}));
  ruleCommandList.push({type: 'define', commandId: 'fixture:rule:payroll', descriptionContains: `${employer} PAYROLL`, activityKind: 'income', categoryId: 'paycheck', accountIds: [accounts.wfChecking]});
  ruleCommandList.push({type: 'define', commandId: 'fixture:rule:interest', descriptionContains: 'Interest Earned', activityKind: 'income', categoryId: 'interest-earned'});
  ruleCommandList.push({type: 'define', commandId: 'fixture:rule:rent', descriptionContains: 'ORVALE PROPERTY MGMT', activityKind: 'spending', categoryId: 'rent'});
  ruleCommandList.push({type: 'define', commandId: 'fixture:rule:utility', descriptionContains: 'BILL PAY', activityKind: 'spending', categoryId: 'utilities',
    amountCondition: {comparison: 'less-than', currency: 'USD', amount: '400.00'}});
  ledger = applyRuleEvents(ledger, ruleCommandList, options);
  let ruleSequence = ruleCommandList.length;

  const balances = {sofiChecking: 250000, sofiSavings: 1200000, wfChecking: 480000, wfCard: 0};
  const holdings = new Map(HOLDINGS.map(([symbol, assetType, price]) => [symbol, {assetType, price, quantity: 40 + random.int(0, 60)}]));
  holdings.set('SPAXX', {assetType: 'cash', price: 100, quantity: 1500});
  const pendingRows = []; // SoFi rows exported as Pending, posted in the next export
  const allRows = Object.fromEntries(Object.keys(accounts).map(key => [key, []]));
  const recurring = 26 + 12 + 36 + 12 + 12 + 12 + 12 + 12 + 12 + 12 + 12 + 28;
  const randomPerYear = Math.max(0, transactionsPerYear - recurring);
  let commandSequence = 0;
  const commandId = label => `fixture:${label}:${++commandSequence}`;

  for (let index = 0; index < years * 12; index++) {
    const year = startYear + Math.floor(index / 12), month = index % 12 + 1, last = daysIn(year, month);
    clock = `${iso(year, month, last)}T20:00:00.000Z`;
    const rows = Object.fromEntries(Object.keys(accounts).map(key => [key, []]));
    const add = (key, day, description, cents, extra = {}) => rows[key].push({date: iso(year, month, Math.min(day, last)), description, cents, ...extra});

    // Recurring income, bills and transfers.
    for (const day of [1, 15]) add('wfChecking', day, `${employer} PAYROLL PPD ID: ${random.digits(10)}`, random.amount(305000, 0.02), {kind: 'income'});
    if (month % 6 === 0) add('wfChecking', 22, `${employer} PAYROLL PPD ID: ${random.digits(10)}`, random.amount(305000, 0.02), {kind: 'income'});
    add('wfChecking', 2, `ORVALE PROPERTY MGMT RENT ${random.digits(6)}`, -(185000 + (year - startYear) * 6000), {kind: 'spending'});
    add('wfChecking', 6, `BILL PAY NORTHBRIDGE ELECTRIC ON-LINE ${random.digits(8)}`, -random.amount(month <= 2 || month >= 11 ? 14000 : 9000, 0.2), {kind: 'spending'});
    add('wfChecking', 9, `BILL PAY KESTRAL WATER DIST ON-LINE ${random.digits(8)}`, -random.amount(5200, 0.15), {kind: 'spending'});
    add('wfChecking', 12, `BILL PAY LUMEN FIBER NET ON-LINE ${random.digits(8)}`, -6999, {kind: 'spending'});
    const transferToSofi = random.int(8, 14) * 10000;
    add('wfChecking', 16, `ONLINE TRANSFER REF #IB${random.hex(8).toUpperCase()} TO SOFI CHECKING`, -transferToSofi, {pair: 'wf-sofi'});
    add('sofiChecking', 16, 'Transfer from Wells Fargo checking', transferToSofi, {pair: 'wf-sofi', type: 'Deposit'});
    const toSavings = random.int(3, 8) * 10000;
    add('sofiChecking', 18, 'Transfer to Savings', -toSavings, {pair: 'sofi-savings', type: 'Transfer'});
    add('sofiSavings', 18, 'Transfer from Checking', toSavings, {pair: 'sofi-savings', type: 'Transfer'});
    add('sofiSavings', last, 'Interest Earned', Math.round(balances.sofiSavings * 0.035 / 12), {kind: 'income', type: 'Interest'});
    const contribution = 50000;
    add('sofiChecking', 20, `FIDELITY INVESTMENTS MONEYLINE ${random.digits(9)}`, -contribution, {kind: 'transfer', type: 'Withdrawal'});

    // Purchases, mostly on the card, with some refunds.
    const purchaseCount = Math.round(randomPerYear / 12 + (random.next() - 0.5) * 6);
    for (let i = 0; i < purchaseCount; i++) {
      const m = merchant(), cents = random.amount(m.typical, 0.35), day = random.int(1, last), roll = random.next();
      if (roll < 0.8) add('wfCard', day, `${m.name}${m.store ? ' ' + m.store : ''} ${m.city}`, -cents, {merchant: m});
      else if (roll < 0.9) add('wfChecking', day, `PURCHASE AUTHORIZED ON ${pad(month)}/${pad(Math.min(day, last))} ${m.name} ${m.city} S${random.digits(15)} CARD 4417`, -cents, {merchant: m});
      else add('sofiChecking', day, `${m.name} ${m.city}`, -cents, {merchant: m, type: 'Debit Card'});
    }
    // Now and then the same purchase twice on one day, which the next overlapping export sends to review.
    if (random.next() < 0.25) {
      const twin = rows.wfCard.filter(row => row.merchant).at(-1);
      if (twin) rows.wfCard.push({...twin});
    }
    if (random.next() < 0.35) {
      const purchases = allRows.wfCard.slice(-120).filter(row => row.merchant && row.activityId);
      const original = purchases.length ? random.pick(purchases) : null;
      if (original) add('wfCard', random.int(1, last), `${original.merchant.name} RETURN ${original.merchant.city}`, Math.min(-original.cents, random.amount(-original.cents * 0.6, 0.2)), {refundOf: original});
    }
    const cardTotal = rows.wfCard.reduce((sum, row) => sum + row.cents, 0);
    const payment = Math.max(0, -cardTotal);
    if (payment) {
      add('wfChecking', 25, `WELLS FARGO CARD AUTO PAY ${random.digits(10)}`, -payment, {pair: 'card-payment'});
      add('wfCard', 25, 'AUTOMATIC PAYMENT - THANK YOU', payment, {pair: 'card-payment'});
    }

    // Fidelity: contribution, a purchase, dividends and reinvestment.
    const fidelityRows = rows.brokerage;
    const fRow = (day, action, symbol, description, type, quantity, price, cents) => fidelityRows.push({date: iso(year, month, Math.min(day, last)), action, symbol, description, type, quantity, price, cents});
    fRow(22, 'Electronic Funds Transfer Received (Cash)', '', 'No Description', 'Cash', '', '', contribution);
    const buySymbol = HOLDINGS[index % HOLDINGS.length][0], held = holdings.get(buySymbol);
    held.price = Math.round(held.price * (1 + (random.next() - 0.45) * 0.06));
    const shares = Math.max(1, Math.floor(contribution / held.price));
    fRow(23, `YOU BOUGHT ${buySymbol} (Cash)`, buySymbol, `INVENTED ${buySymbol} FUND`, 'Cash', String(shares), money(held.price), -shares * held.price);
    held.quantity += shares;
    if (month % 3 === 0) for (const [symbol] of HOLDINGS.slice(0, 4)) {
      const dividend = random.amount(holdings.get(symbol).quantity * 35, 0.2);
      fRow(27, `DIVIDEND RECEIVED ${symbol} (Cash)`, symbol, `INVENTED ${symbol} FUND`, 'Cash', '', '', dividend);
      fRow(28, `REINVESTMENT ${symbol} (Cash)`, symbol, `INVENTED ${symbol} FUND`, 'Cash', '0.' + random.digits(3), money(holdings.get(symbol).price), -dividend);
    }

    // SoFi rows in the last two days are still pending in this month's export.
    for (const [key, list] of Object.entries(rows)) list.sort((a, b) => a.date.localeCompare(b.date));
    for (const row of rows.sofiChecking) if (row.date >= iso(year, month, last - 1) && !row.pair) row.pendingNow = true;

    // Monthly exports cover from the 20th of the previous month, so each file overlaps the last.
    const exportStart = index === 0 ? iso(year, month, 1) : shiftDays(iso(year, month, 1), -12);
    const exportEnd = iso(year, month, last);
    for (const [key, , , sourceFormat] of definitions) {
      allRows[key].push(...rows[key]);
      const window = allRows[key].filter(row => row.date >= exportStart && row.date <= exportEnd);
      let running = balances[key] ?? 0;
      const lines = window.map(row => {
        if (key === 'brokerage') return [us(row.date), 'Invented brokerage', brokerageKey, row.action, row.symbol, row.description, row.type, '', '', 'USD', row.price, row.quantity, '', '', '', '', money(row.cents), us(row.date)];
        const status = row.pendingNow && rows[key].includes(row) ? 'Pending' : 'Posted';
        if (key.startsWith('sofi')) { running += row.cents; return [row.date, row.description, row.type ?? 'Debit Card', money(row.cents), money(running), status]; }
        return [us(row.date), row.description, money(row.cents), '', status];
      });
      for (const row of window) delete row.pendingNow;
      const headers = key === 'brokerage'
        ? ['Run Date', 'Account', 'Account Number', 'Action', 'Symbol', 'Description', 'Type', 'Exchange Quantity', 'Exchange Currency', 'Currency', 'Price', 'Quantity', 'Exchange Rate', 'Commission', 'Fees', 'Accrued Interest', 'Amount', 'Settlement Date']
        : key.startsWith('sofi') ? ['Date', 'Description', 'Type', 'Amount', 'Current balance', 'Status'] : ['DATE', 'DESCRIPTION', 'AMOUNT', 'CHECK #', 'STATUS'];
      const parsed = await parseProviderCsv({bytes: csvBytes([headers, ...lines]), sourceFormat});
      const sourceKey = key === 'brokerage' ? brokerageKey : 'default';
      const before = ledger.observations.length;
      ledger = prepareCanonicalImport(ledger, {parsed, syntheticOnly: true, accountMappings: {[sourceKey]: accounts[key]},
        coverageByAccount: {[accounts[key]]: {start: exportStart, end: exportEnd, provenance: 'source-confirmed'}}}, options).ledger;
      counts.imports++;
      // Resolve review: match a repeated row to the activity it repeats, otherwise keep it.
      for (const observation of ledger.observations.slice(before).filter(o => o.disposition === 'review' && !o.resolved)) {
        const candidate = observation.candidate;
        const effective = getEffectiveActivities(ledger).filter(a => a.active !== false && a.accountId === observation.accountId &&
          a.effectiveDate === candidate.effectiveDate && a.amountDecimal === candidate.amountDecimal && a.sourceDescription === candidate.sourceDescription);
        const taken = new Set(ledger.observations.filter(o => o.disposition === 'matched' && o.importRunId === observation.importRunId).map(o => o.activityId));
        const target = effective.find(a => !taken.has(a.activityId));
        ledger = applyReviewDecision(ledger, target
          ? {observationId: observation.observationId, action: 'match', activityId: target.activityId, rationale: 'Same invented row in an overlapping export'}
          : {observationId: observation.observationId, action: 'keep-separate', rationale: 'Separate invented purchase'}, options);
        counts.reviewDecisions++;
      }
      // Link each source row to its activity, for the classification below.
      const created = new Map(ledger.observations.slice(before).filter(o => ['created', 'matched'].includes(o.disposition)).map(o => [o.rowOrdinal, o.activityId]));
      window.forEach((row, i) => { row.activityId ??= created.get(i + 2); });
    }

    // Rules file what they match; the owner files most of the rest by hand.
    // One proposal per month: rule filing, hand filing, then links and corrections.
    // A proposal replays each event before the next, so later events see earlier ones.
    const effective = new Map(getEffectiveActivities(ledger).map(a => [a.activityId, a]));
    const commands = filingCommands(ledger, ruleTargets(ledger)).map(command => ({...command, commandId: commandId('rule-filing')}));
    const filed = new Set(commands.map(command => command.activityId));
    counts.ruleFiled += commands.length;
    // Fidelity rows keep the unknown lifecycle the app gives them, so they stay unclassified, as in the app.
    const fresh = Object.entries(rows).filter(([key]) => key !== 'brokerage').flatMap(([, list]) => list)
      .filter(row => row.activityId && !filed.has(row.activityId) && effective.get(row.activityId)?.activityKind === 'unclassified');
    for (const row of fresh) {
      if (row.pair || row.kind === 'transfer') commands.push({type: 'classification', activityId: row.activityId, activityKind: 'transfer', categoryId: null, commandId: commandId('classify')});
      else if (row.refundOf) commands.push({type: 'classification', activityId: row.activityId, activityKind: 'refund', categoryId: row.refundOf.merchant.categoryId, commandId: commandId('classify')});
      else if (row.kind === 'income' || (row.cents > 0 && !row.merchant)) commands.push({type: 'classification', activityId: row.activityId, activityKind: 'income', categoryId: 'other-income', commandId: commandId('classify')});
      else if (row.merchant && random.next() < 0.93) commands.push({type: 'classification', activityId: row.activityId, activityKind: 'spending', categoryId: row.merchant.categoryId, commandId: commandId('classify')});
      else if (!row.merchant) commands.push({type: 'classification', activityId: row.activityId, activityKind: 'spending', categoryId: 'other', commandId: commandId('classify')});
      else { counts.unclassifiedLeft++; continue; }
      counts.manualClassifications++;
    }

    // Links, corrections and recategorizations, as the owner reviews the month.
    const followUps = commands;
    for (const pairName of ['wf-sofi', 'sofi-savings', 'card-payment']) {
      const out = Object.values(rows).flat().find(row => row.pair === pairName && row.cents < 0 && row.activityId);
      const into = Object.values(rows).flat().find(row => row.pair === pairName && row.cents > 0 && row.activityId);
      if (out && into && random.next() < 0.85) {
        followUps.push({type: 'transfer-link', activityId: out.activityId, counterpartyActivityId: into.activityId,
          evidence: {rationale: 'Invented transfer between the owner\'s accounts'}, commandId: commandId('transfer')});
        counts.transferLinks++;
      }
    }
    for (const row of rows.wfCard.filter(r => r.refundOf && r.activityId)) {
      if (effective.get(row.refundOf.activityId)?.activityKind === 'spending') {
        followUps.push({type: 'refund-link', activityId: row.activityId, originalActivityId: row.refundOf.activityId, evidence: {reason: 'Invented store return'}, commandId: commandId('refund')});
        counts.refundLinks++;
      }
    }
    const spending = Object.values(rows).flat().filter(row => row.merchant && row.activityId && effective.get(row.activityId));
    for (let i = 0; i < 3 && spending.length; i++) {
      const row = random.pick(spending), choices = ['coffee', 'restaurants', 'takeout', 'clothing', 'electronics', 'books', 'household', 'shopping'];
      followUps.push({type: 'category-correction', activityId: row.activityId, categoryId: random.pick(choices), evidence: {reason: 'Invented recategorization'}, commandId: commandId('recategorize')});
      counts.categoryCorrections++;
    }
    if (random.next() < 0.15 && spending.length) {
      const row = random.pick(spending);
      followUps.push({type: 'bank-correction', activityId: row.activityId, amountText: money(row.cents + 100), evidence: {reason: 'Invented merchant adjusted the charge'}, commandId: commandId('correct')});
      counts.bankCorrections++;
    }
    if (followUps.length) ledger = applyFinancialEvents(ledger, followUps, options);

    // Month-end balances and holdings from the invented statements.
    for (const key of ['sofiChecking', 'sofiSavings', 'wfChecking', 'wfCard']) balances[key] += rows[key].reduce((sum, row) => sum + row.cents, 0);
    for (const key of ['sofiChecking', 'sofiSavings', 'wfChecking', 'wfCard']) {
      ledger = applyPositionEvent(ledger, {type: 'balance-snapshot', accountId: accounts[key], commandId: commandId('balance'), effectiveDate: exportEnd,
        amountText: money(key === 'wfCard' ? Math.abs(balances[key]) : balances[key]), basis: 'statement', source: {kind: 'statement', reference: `Invented ${key} statement ${year}-${pad(month)}`}}, options);
    }
    let brokerageTotal = 0;
    const holdingList = [...holdings].map(([symbol, h]) => {
      const valueCents = h.assetType === 'cash' ? h.quantity * 100 : h.quantity * h.price;
      brokerageTotal += valueCents;
      return {symbol, assetType: h.assetType, quantity: String(h.quantity), valueText: money(valueCents)};
    });
    ledger = applyPositionEvent(ledger, {type: 'balance-snapshot', accountId: accounts.brokerage, commandId: commandId('balance'), effectiveDate: exportEnd,
      amountText: money(brokerageTotal), basis: 'statement', source: {kind: 'statement', reference: `Invented brokerage statement ${year}-${pad(month)}`}}, options);
    ledger = applyPositionEvent(ledger, {type: 'holdings-snapshot', accountId: accounts.brokerage, commandId: commandId('holdings'), effectiveDate: exportEnd,
      scope: 'complete', holdings: holdingList, source: {kind: 'statement', reference: `Invented brokerage holdings ${year}-${pad(month)}`}}, options);

    // Budgets: fifteen targets, revised in January and July.
    const planning = [];
    if (month === 1 || month === 7) for (const categoryId of BUDGET_CATEGORIES) {
      planning.push({type: 'budget-target', commandId: commandId('budget'), categoryId, currency: 'USD', effectiveMonth: `${year}-${pad(month)}`, amountText: money(random.int(4, 60) * 1000)});
    }
    const large = spending.filter(row => -row.cents > 25000);
    if (large.length && random.next() < 0.3) planning.push({type: 'projection-exclusion', commandId: commandId('exclude'), activityId: random.pick(large).activityId, excluded: true, reason: 'Invented one-off purchase'});
    if (planning.length) ledger = applyPlanningEvents(ledger, planning, options);

    // A few category and rule edits each year.
    if (month % 4 === 2) {
      const id = random.pick(createdCategories), current = categoryCatalog(ledger).get(id);
      ledger = applyCategoryEvents(ledger, [{type: 'define', commandId: commandId('category-edit'), categoryId: id, label: `${current.label.replace(/ \d+$/, '')} ${year}`,
        direction: current.direction, parentId: current.parentId, color: random.pick(COLORS)}], options);
    }
    if (month % 3 === 1 && index > 0) {
      const rules = ruleCatalog(ledger).rules, rule = random.pick(rules);
      const edits = [{type: 'define', commandId: commandId('rule-edit'), ruleId: rule.ruleId, descriptionContains: rule.descriptionContains,
        accountIds: rule.accountIds, activityKind: rule.activityKind, categoryId: rule.categoryId, enabled: !rule.enabled || random.next() < 0.8,
        ...(rule.amountCondition ? {amountCondition: rule.amountCondition} : {})}];
      if (month === 4) edits.push({type: 'define', commandId: `fixture:rule:${ruleSequence++}`, descriptionContains: random.pick(merchants).name, activityKind: 'spending', categoryId: random.pick(BUDGET_CATEGORIES)});
      ledger = applyRuleEvents(ledger, edits, options);
      const order = ruleCatalog(ledger).order();
      order.push(order.shift());
      ledger = applyRuleEvents(ledger, [{type: 'order', commandId: commandId('rule-order'), ruleIds: order}], options);
    }
    if (onMonthEnd) await onMonthEnd(ledger, {year, month, index});
  }
  validateLedger(ledger);
  const activities = getEffectiveActivities(ledger).filter(a => a.active !== false);
  return {ledger, syntheticOnly: true, accounts, counts, omitted: FIVE_YEAR_FIXTURE_OMISSIONS,
    transactions: activities.length, range: {start: `${startYear}-01-01`, end: `${startYear + years - 1}-12-31`, currency: 'USD'}};
}
