import {validateKnownLedger as validateLedger,getEffectiveActivities,reportingDate,reportActivityContribution} from './canonical-import.mjs';
import {isCalendarDate,exactSignedDecimal} from './import-reconciliation.mjs';
import {canonicalizeJcs} from './transaction-protocol.mjs';
import {LIABILITY_TYPES,INVESTMENT_TYPES,SUPPORTED_HOLDINGS,exactAmount,addExact,negateExact,equalExact,negativeExact,monthBounds,selectBalance,supportsBalanceAnchor} from './financial-position-contract.mjs';
import {CASH_CHECK_TYPES,movementDate,coverageIntervals,uncoveredRanges,buildBalanceChecks,checkedThrough,contradictedQuietPeriods} from './balance-check.mjs';

const fail=message=>{throw new TypeError(message);};
const eventsFor=ledger=>ledger.positionEvents??[];
function selectedAccounts(ledger,accountIds) {
  if(accountIds===undefined)return ledger.accounts;
  if(!Array.isArray(accountIds)||new Set(accountIds).size!==accountIds.length)fail('invalid-position-account-scope');
  return accountIds.map(id=>ledger.accounts.find(a=>a.accountId===id)??fail('unknown-position-account'));
}
function commandPayload(command,account) {
  const {type,commandId,accountId,...data}=structuredClone(command);delete data.eventId;
  if(type==='balance-snapshot') {data.currency=account.currency;data.amountText=exactAmount(data.amountText,account.currency);}
  if(type==='holdings-snapshot') {if(!Array.isArray(data.holdings))fail('invalid-position-command');data.currency=account.currency;data.scope??='partial';data.holdings=data.holdings.map(h=>({...h,valueText:exactAmount(h.valueText,account.currency)}));}
  if(type==='reconciliation') {if(data.components!==undefined&&!Array.isArray(data.components))fail('invalid-position-command');data.method??='cash-rollforward';data.scope??='account-total';data.components=(data.components??[]).map(c=>({...c,amountText:exactAmount(c.amountText,account.currency)}));}
  return {eventType:type,commandId,accountId,...data};
}
export function applyPositionEvent(ledger,command,options={}) {
  validateLedger(ledger);
  if(!command||typeof command!=='object')fail('invalid-position-command');
  const account=ledger.accounts.find(a=>a.accountId===command.accountId)??fail('unknown-position-account');
  const payload=commandPayload(command,account);
  const prior=eventsFor(ledger).find(e=>e.commandId===command.commandId);
  if(prior) {
    const {eventId,recordedAt,appendOnly,...oldPayload}=prior;
    if(canonicalizeJcs(payload)!==canonicalizeJcs(oldPayload))fail('position-command-conflict');
    return structuredClone(ledger);
  }
  const next=structuredClone(ledger);
  const event={...payload,eventId:command.eventId??(options.idFactory??(()=>globalThis.crypto.randomUUID()))(),recordedAt:typeof options.now==='function'?options.now():options.now??new Date().toISOString(),appendOnly:true};
  (next.positionEvents??=[]).push(event);
  validateLedger(next);
  return next;
}

const nextDate=date=>{const value=new Date(date+'T00:00:00.000Z');value.setUTCDate(value.getUTCDate()+1);return value.toISOString().slice(0,10);};
// Declared coverage comes from import runs and quiet periods; see balance-check.mjs.
const covered=(intervals,start,end)=>uncoveredRanges(intervals,start,end).length===0;
const overlaps=(ranges,start,end)=>ranges.some(range=>range.start<=end&&range.end>=start);
// Backfill derives provisional month ends on both sides of one independent balance.
// It refuses gaps and unresolved activity, and never creates reconciliation events.
export function planCashBalanceBackfill(ledger,{accountId,anchorEventId,idFactory=()=>globalThis.crypto.randomUUID()}={}) {
  validateLedger(ledger);
  const account=ledger.accounts.find(value=>value.accountId===accountId);
  if(!account)fail('unknown-position-account');
  if(!['checking','savings','credit-card'].includes(account.accountType))return {commands:[],snapshots:[],reason:'unsupported-backfill-account'};
  const events=eventsFor(ledger),anchor=events.find(event=>event.eventId===anchorEventId&&event.eventType==='balance-snapshot'&&event.accountId===accountId);
  if(!anchor||anchor.basis==='derived')return {commands:[],snapshots:[],reason:'backfill-anchor-required'};
  const selected=selectBalance(events,accountId,anchor.effectiveDate);
  if(selected.conflict||!supportsBalanceAnchor(selected,anchor.eventId))return {commands:[],snapshots:[],reason:'backfill-anchor-conflict'};
  const merged=coverageIntervals(ledger,accountId);
  if(!covered(merged,anchor.effectiveDate,anchor.effectiveDate))return {commands:[],snapshots:[],reason:'backfill-coverage-does-not-reach-anchor'};
  const connectedWindow=merged.find(interval=>interval.start<=anchor.effectiveDate&&interval.end>=anchor.effectiveDate);
  const connectedStart=connectedWindow?.start??null,connectedEnd=connectedWindow?.end??null;
  if(!connectedStart||connectedEnd<anchor.effectiveDate)return {commands:[],snapshots:[],reason:'backfill-coverage-does-not-reach-anchor'};
  const activities=getEffectiveActivities(ledger).filter(activity=>activity.accountId===accountId&&activity.active);
  if(overlaps(contradictedQuietPeriods(ledger,accountId,activities),connectedStart,connectedEnd))
    return {commands:[],snapshots:[],reason:'backfill-quiet-period-contradicted'};
  const observations=ledger.observations.filter(observation=>observation.accountId===accountId);
  if(observations.some(observation=>!isCalendarDate(observation.candidate.effectiveDate)||(observation.candidate.postedDate!==null&&!isCalendarDate(observation.candidate.postedDate))))return {commands:[],snapshots:[],reason:'backfill-unknown-source-date'};
  const earliestDate=connectedStart;
  if(observations.some(observation=>!observation.resolved&&['review','rejected'].includes(observation.disposition)&&[observation.candidate.effectiveDate,observation.candidate.postedDate].some(date=>date&&date>=earliestDate&&date<=connectedEnd)))return {commands:[],snapshots:[],reason:'backfill-unresolved-source'};
  for(const activity of activities) {
    const date=movementDate(activity);
    if(date===null) return {commands:[],snapshots:[],reason:'backfill-unknown-source-date'};
    if(date<earliestDate||date>connectedEnd)continue;
    if(!['posted','corrected'].includes(activity.lifecycleStatus))return {commands:[],snapshots:[],reason:activity.lifecycleStatus==='pending'?'backfill-pending-activity':'backfill-unresolved-activity'};
    if(activity.activityKind==='refund'&&activity.postedDate===null)return {commands:[],snapshots:[],reason:'backfill-refund-posting-date-required'};
    if(exactSignedDecimal(activity)===null||activity.currency!==account.currency)return {commands:[],snapshots:[],reason:'backfill-unknown-activity-amount'};
  }
  const commands=[],snapshots=[];let working=ledger,coveredMonths=0;
  const months=[];let month=connectedStart.slice(0,7);
  for(let count=0;count<2400;count++) {
    const bounds=monthBounds(month);
    if(bounds.start>connectedEnd)break;
    if(bounds.end>=connectedStart&&bounds.end<=connectedEnd&&bounds.end!==anchor.effectiveDate&&covered(merged,bounds.start,bounds.end))months.push(bounds);
    const next=new Date(month+'-01T00:00:00.000Z');next.setUTCMonth(next.getUTCMonth()+1);month=next.toISOString().slice(0,7);
  }
  months.sort((a,b)=>a.end.localeCompare(b.end));
  for(const bounds of months) {
    coveredMonths++;
    const beforeAnchor=bounds.end<anchor.effectiveDate;
    const movementStart=beforeAnchor?nextDate(bounds.end):nextDate(anchor.effectiveDate);
    const movementEnd=beforeAnchor?anchor.effectiveDate:bounds.end;
    const movementActivities=activities.filter(activity=>movementDate(activity)>=movementStart&&movementDate(activity)<=movementEnd);
    let movement='0';for(const activity of movementActivities)movement=addExact(movement,account.accountType==='credit-card'?negateExact(exactSignedDecimal(activity)):exactSignedDecimal(activity));
    const amountText=exactAmount(addExact(anchor.amountText,beforeAnchor?negateExact(movement):movement),account.currency);
    if(account.accountType==='credit-card'&&negativeExact(amountText))return {commands,snapshots,reason:'backfill-negative-liability'};
    const exactDateEvents=eventsFor(working).filter(event=>event.accountId===accountId&&['balance-snapshot','balance-resolution'].includes(event.eventType)&&event.effectiveDate===bounds.end);
    const atDate=selectBalance(exactDateEvents,accountId,bounds.end);
    if(atDate.conflict)return {commands,snapshots,reason:'backfill-existing-balance-conflict'};
    let refreshExisting=false;
    if(atDate.selected) {
      const stale=atDate.selected.basis==='derived'&&!derivedBalanceFresh(working,atDate.selected,activities);
      if(stale) {
        if(atDate.candidates.some(event=>event.basis!=='derived'))return {commands,snapshots,reason:'backfill-stale-existing-estimate'};
        refreshExisting=true;
      } else {
        if(!equalExact(atDate.selected.amountText,amountText))return {commands,snapshots,reason:'backfill-existing-balance-differs'};
        continue;
      }
    }
    const eventId=idFactory(),command={type:'balance-snapshot',commandId:idFactory(),eventId,accountId,effectiveDate:bounds.end,amountText,basis:'derived',source:{kind:'manual',reference:`Calculated from balance on ${anchor.effectiveDate}`},derivation:{anchorEventId:anchor.eventId,movementStart,movementEnd,movementAmountText:exactAmount(movement,account.currency),activityIds:movementActivities.map(activity=>activity.activityId)}};
    working=applyPositionEvent(working,command);
    commands.push(command);snapshots.push({effectiveDate:bounds.end,amountText,currency:account.currency,movementStart,movementEnd,activityCount:movementActivities.length,refreshed:refreshExisting});
    if(refreshExisting) {
      const candidateEventIds=eventsFor(working).filter(event=>event.eventType==='balance-snapshot'&&event.accountId===accountId&&event.effectiveDate===bounds.end).map(event=>event.eventId);
      const resolution={type:'balance-resolution',commandId:idFactory(),eventId:idFactory(),accountId,effectiveDate:bounds.end,selectedEventId:eventId,candidateEventIds,reason:`Refreshed by backfill from the selected balance on ${anchor.effectiveDate} using current posted activity.`};
      working=applyPositionEvent(working,resolution);commands.push(resolution);
    }
  }
  return {commands,snapshots,reason:commands.length?'backfill-ready':coveredMonths?'backfill-no-new-estimates':'backfill-no-covered-months'};
}
function sameHoldings(left,right) {
  if(left.scope!==right.scope||left.holdings.length!==right.holdings.length)return false;
  const bySymbol=new Map(right.holdings.map(h=>[h.symbol,h]));
  return left.holdings.every(h=>{
    const other=bySymbol.get(h.symbol);
    return other&&h.assetType===other.assetType&&equalExact(h.quantity,other.quantity)&&equalExact(h.valueText,other.valueText);
  });
}
function holdingsAt(events,account,asOf,balance) {
  if(!INVESTMENT_TYPES.includes(account.accountType))return null;
  const all=events.filter(e=>e.eventType==='holdings-snapshot'&&e.accountId===account.accountId&&e.effectiveDate<=asOf);
  const latest=all.map(e=>e.effectiveDate).sort().at(-1);
  const candidates=all.filter(e=>e.effectiveDate===latest);
  const resolution=events.filter(e=>e.eventType==='holdings-resolution'&&e.accountId===account.accountId&&e.effectiveDate===latest).at(-1);
  const resolved=resolution&&candidates.length===resolution.candidateEventIds.length&&candidates.every(e=>resolution.candidateEventIds.includes(e.eventId));
  const selected=resolved?candidates.find(e=>e.eventId===resolution.selectedEventId):candidates.at(-1);
  if(!selected)return null;
  const reasons=[];
  if(!resolved&&candidates.some(e=>!sameHoldings(e,selected)))reasons.push('conflicting-holdings');
  if(selected.scope!=='complete')reasons.push('partial-holdings');
  if(selected.holdings.some(h=>!SUPPORTED_HOLDINGS.includes(h.assetType)))reasons.push('unsupported-holding-type');
  const total=selected.holdings.reduce((sum,h)=>addExact(sum,h.valueText),'0');
  if(balance&&selected.scope==='complete'&&selected.effectiveDate===balance.effectiveDate&&!equalExact(total,balance.amountText))reasons.push('holdings-balance-discrepancy');
  const ageDays=(Date.parse(asOf)-Date.parse(selected.effectiveDate))/86400000;
  return {eventId:selected.eventId,selectedEventId:reasons.includes('conflicting-holdings')?null:selected.eventId,status:reasons.includes('conflicting-holdings')?'conflict':'known',candidateEventIds:candidates.map(e=>e.eventId),effectiveDate:selected.effectiveDate,scope:selected.scope,source:structuredClone(selected.source),holdings:structuredClone(selected.holdings),total,ageDays,stale:ageDays>35,reasons};
}
export function buildFinancialPosition(ledger,{asOf,accountIds}={}) {
  validateLedger(ledger);if(!isCalendarDate(asOf))fail('invalid-position-as-of');
  const selected=selectedAccounts(ledger,accountIds), events=eventsFor(ledger), activities=getEffectiveActivities(ledger);
  const accounts=selected.map(account=>{
    const selection=selectBalance(events,account.accountId,asOf), balance=selection.selected;
    const role=LIABILITY_TYPES.includes(account.accountType)?'liability':['checking','savings',...INVESTMENT_TYPES].includes(account.accountType)?'asset':'unknown';
    const reasons=[];
    if(!balance)reasons.push(selection.conflict?'conflicting-balances':'missing-balance');
    if(balance?.basis==='derived')reasons.push(derivedBalanceFresh(ledger,balance,activities)?'provisional-balance':'stale-derived-balance');
    if(role==='unknown')reasons.push('unknown-account-scope');
    const ageDays=balance?(Date.parse(asOf)-Date.parse(balance.effectiveDate))/86400000:null;
    const stale=ageDays!==null&&ageDays>35;if(stale)reasons.push('stale-balance');
    let status=selection.conflict?'conflict':balance?'known':'missing';
    const closure=events.filter(e=>e.eventType==='account-closure'&&e.accountId===account.accountId&&e.effectiveDate<=asOf).sort((a,b)=>a.effectiveDate.localeCompare(b.effectiveDate)).at(-1);
    if(closure) {
      const closureSelection=selectBalance(events,account.accountId,closure.effectiveDate);
      const laterActivity=activities.some(a=>a.accountId===account.accountId&&a.active&&(movementDate(a)===null||(movementDate(a)>closure.effectiveDate&&movementDate(a)<=asOf)));
      // Rejected or ambiguous imports may have no canonical activity yet. They
      // still contradict closure when they could describe later movement.
      const unresolvedLaterSource=ledger.observations.some(o=>o.accountId===account.accountId&&!o.resolved&&['review','rejected'].includes(o.disposition)&&(
        !isCalendarDate(o.candidate.effectiveDate)||(o.candidate.postedDate!=null&&!isCalendarDate(o.candidate.postedDate))||
        [o.candidate.effectiveDate,o.candidate.postedDate].some(date=>isCalendarDate(date)&&date>closure.effectiveDate&&date<=asOf)));
      const closingHoldings=holdingsAt(events,account,closure.effectiveDate,closureSelection.selected);
      const contradictoryHoldings=(closingHoldings?.effectiveDate===closure.effectiveDate&&(
        closingHoldings.status==='conflict'||!equalExact(closingHoldings.total,'0')))||events.some(e=>
        e.eventType==='holdings-snapshot'&&e.accountId===account.accountId&&e.effectiveDate>closure.effectiveDate&&e.effectiveDate<=asOf&&e.holdings.some(h=>!equalExact(h.valueText,'0')));
      const laterNonzero=events.some(e=>e.eventType==='balance-snapshot'&&e.accountId===account.accountId&&e.effectiveDate>closure.effectiveDate&&e.effectiveDate<=asOf&&!equalExact(e.amountText,'0'));
      if(balance&&equalExact(balance.amountText,'0')&&supportsBalanceAnchor(closureSelection,closure.balanceEventId)&&!laterActivity&&!unresolvedLaterSource&&!contradictoryHoldings&&!laterNonzero) {status='closed';reasons.splice(0,reasons.length);}
      else reasons.push('closure-contradicted');
    }
    const holdings=holdingsAt(events,account,asOf,balance);
    if(status!=='closed'&&holdings)reasons.push(...holdings.reasons.filter(r=>r!=='partial-holdings'));
    return {accountId:account.accountId,displayName:account.displayName,accountType:account.accountType,currency:account.currency,role,status,balance:balance?.amountText??null,balanceDate:balance?.effectiveDate??selection.candidates[0]?.effectiveDate??null,basis:balance?.basis??null,source:balance?structuredClone(balance.source):null,selectedEventId:balance?.eventId??null,candidateEventIds:selection.candidates.map(e=>e.eventId),ageDays,stale,reasons,holdings};
  });
  const currencies=[...new Set(accounts.map(a=>a.currency))].sort().map(currency=>{
    const subset=accounts.filter(a=>a.currency===currency&&a.status!=='closed');
    const reasons=[...new Set(subset.flatMap(a=>a.reasons))];
    const knownAssets=subset.filter(a=>a.role==='asset'&&a.balance!==null).reduce((sum,a)=>addExact(sum,a.balance),'0');
    const knownLiabilities=subset.filter(a=>a.role==='liability'&&a.balance!==null).reduce((sum,a)=>addExact(sum,a.balance),'0');
    const knownNetWorth=addExact(knownAssets,negateExact(knownLiabilities)),complete=reasons.length===0;
    return {currency,knownAssets,knownLiabilities,knownNetWorth,netWorth:complete?knownNetWorth:null,complete,reasons};
  });
  const reasons=[...new Set(accounts.flatMap(a=>a.reasons))];if(!accounts.length)reasons.push('empty-account-scope');
  return {asOf,accounts,currencies,complete:reasons.length===0,reasons};
}
function derivedBalanceFresh(ledger,event,activities,seen=new Set()) {
  if(event.basis!=='derived')return true;
  if(seen.has(event.eventId))return false;
  seen.add(event.eventId);
  const d=event.derivation,anchor=eventsFor(ledger).find(value=>value.eventId===d?.anchorEventId&&value.eventType==='balance-snapshot');
  if(!anchor||!derivedBalanceFresh(ledger,anchor,activities,seen))return false;
  const anchorSelection=selectBalance(eventsFor(ledger),event.accountId,anchor.effectiveDate);
  if(!supportsBalanceAnchor(anchorSelection,anchor.eventId))return false;
  const bounds=monthBounds(event.effectiveDate.slice(0,7));
  const start=bounds.start<anchor.effectiveDate?bounds.start:anchor.effectiveDate;
  const end=event.effectiveDate>anchor.effectiveDate?event.effectiveDate:anchor.effectiveDate;
  if(!covered(coverageIntervals(ledger,event.accountId),start,end))return false;
  const active=activities.filter(activity=>activity.accountId===event.accountId&&activity.active);
  if(overlaps(contradictedQuietPeriods(ledger,event.accountId,active),start,end))return false;
  if(ledger.observations.some(observation=>observation.accountId===event.accountId&&(!isCalendarDate(observation.candidate.effectiveDate)||(observation.candidate.postedDate!==null&&!isCalendarDate(observation.candidate.postedDate))||(!observation.resolved&&['review','rejected'].includes(observation.disposition)&&[observation.candidate.effectiveDate,observation.candidate.postedDate].some(date=>date&&date>=d.movementStart&&date<=d.movementEnd)))))return false;
  if(active.some(activity=>movementDate(activity)===null))return false;
  const movement=active.filter(activity=>movementDate(activity)>=d.movementStart&&movementDate(activity)<=d.movementEnd);
  if(movement.some(activity=>!['posted','corrected'].includes(activity.lifecycleStatus)||exactSignedDecimal(activity)===null||activity.currency!==event.currency||(activity.activityKind==='refund'&&activity.postedDate===null)))return false;
  const account=ledger.accounts.find(value=>value.accountId===event.accountId),beforeAnchor=event.effectiveDate<anchor.effectiveDate;
  const movementAmount=movement.reduce((sum,activity)=>addExact(sum,account.accountType==='credit-card'?negateExact(exactSignedDecimal(activity)):exactSignedDecimal(activity)),'0');
  const ids=movement.map(activity=>activity.activityId).sort(),recorded=[...d.activityIds].sort();
  return canonicalizeJcs(ids)===canonicalizeJcs(recorded)&&equalExact(movementAmount,d.movementAmountText)&&equalExact(event.amountText,addExact(anchor.amountText,beforeAnchor?negateExact(movementAmount):movementAmount));
}
export function buildAccountMonthCoverage(ledger,{month,accountIds}={}) {
  validateLedger(ledger);const {start,end,opening}=monthBounds(month),selected=selectedAccounts(ledger,accountIds),events=eventsFor(ledger),activities=getEffectiveActivities(ledger);
  const balancesById=new Map(events.filter(e=>e.eventType==='balance-snapshot').map(e=>[e.eventId,e]));
  const accounts=selected.map(account=>{
    const recorded=events.filter(e=>e.eventType==='reconciliation'&&e.accountId===account.accountId&&e.month===month).at(-1);
    const estimateBased=recorded?.method==='cash-rollforward'&&[recorded.openingBalanceEventId,recorded.closingBalanceEventId]
      .some(id=>balancesById.get(id)?.basis==='derived');
    // An estimate-based record is audit evidence, not a veto on a later independent check.
    const balanceChecked=(!recorded||estimateBased)&&CASH_CHECK_TYPES.includes(account.accountType)
      &&checkedThrough(buildBalanceChecks(ledger,account.accountId).checks,start,end);
    const request=balanceChecked?null:recorded;
    const declared=covered(coverageIntervals(ledger,account.accountId),start,end)||request?.statementCoverage!==undefined;
    const unknownSourceDate=o=>!isCalendarDate(o.candidate.effectiveDate)||(o.candidate.postedDate!=null&&!isCalendarDate(o.candidate.postedDate));
    const sourceDatesInMonth=o=>[o.candidate.effectiveDate,o.candidate.postedDate].some(date=>isCalendarDate(date)&&date>=start&&date<=end);
    const observations=ledger.observations.filter(o=>o.accountId===account.accountId&&(unknownSourceDate(o)||sourceDatesInMonth(o)));
    const accountActivities=activities.filter(a=>a.accountId===account.accountId&&a.active);
    const inMonth=accountActivities.filter(a=>movementDate(a)!==null&&movementDate(a)>=start&&movementDate(a)<=end);
    const observed=observations.some(sourceDatesInMonth);
    const reasons=[];
    if(!declared)reasons.push('missing-declared-coverage');
    if(overlaps(contradictedQuietPeriods(ledger,account.accountId,accountActivities),start,end))reasons.push('quiet-period-contradicted');
    if(accountActivities.some(a=>a.activityKind==='refund'&&a.postedDate===null))reasons.push('missing-refund-posted-date');
    if(observations.some(unknownSourceDate))reasons.push('unknown-source-date');
    if(observations.some(o=>!o.resolved&&['review','rejected'].includes(o.disposition)))reasons.push('unresolved-source-observation');
    if(inMonth.some(a=>['unknown','reversed'].includes(a.lifecycleStatus)))reasons.push('unresolved-activity-lifecycle');
    if(inMonth.some(a=>a.lifecycleStatus==='pending'))reasons.push('pending-activity');
    if(inMonth.some(a=>['posted','corrected'].includes(a.lifecycleStatus)&&(exactSignedDecimal(a)===null||a.currency!==account.currency)))reasons.push('unknown-activity-amount');
    let discrepancy=null;
    if(!request&&!balanceChecked) {
      reasons.push('reconciliation-required');
      const openingSelection=selectBalance(events,account.accountId,opening),closingSelection=selectBalance(events,account.accountId,end);
      const derived=[openingSelection.selected,closingSelection.selected].filter(event=>event?.basis==='derived');
      if(derived.length)reasons.push(derived.some(event=>!derivedBalanceFresh(ledger,event,activities))?'stale-derived-balance':'derived-balance-anchor');
    }
    else if(request) {
      const open=selectBalance(events,account.accountId,opening),close=selectBalance(events,account.accountId,end);
      if(open.conflict||close.conflict)reasons.push('conflicting-balance-anchors');
      if(!supportsBalanceAnchor(open,request.openingBalanceEventId)||!supportsBalanceAnchor(close,request.closingBalanceEventId))reasons.push('superseded-balance-anchors');
      const first=balancesById.get(request.openingBalanceEventId),last=balancesById.get(request.closingBalanceEventId);
      const derivedAnchors=[first,last].filter(event=>event?.basis==='derived');
      if(derivedAnchors.length)reasons.push(derivedAnchors.some(event=>!derivedBalanceFresh(ledger,event,activities))?'stale-derived-balance':'derived-balance-anchor');
      let movement='0';
      if(request.method==='cash-rollforward') {
        if(!['checking','savings','credit-card'].includes(account.accountType))reasons.push('unsupported-reconciliation-method');
        for(const a of inMonth) {
          if(!['posted','corrected'].includes(a.lifecycleStatus))continue;
          const value=exactSignedDecimal(a);
          if(value===null||a.currency!==account.currency) {reasons.push('unknown-activity-amount');continue;}
          movement=addExact(movement,account.accountType==='credit-card'?negateExact(value):value);
        }
      } else {
        if(![...INVESTMENT_TYPES,'mortgage','auto-loan'].includes(account.accountType))reasons.push('unsupported-reconciliation-method');
        movement=request.components.reduce((sum,c)=>addExact(sum,c.amountText),'0');
      }
      discrepancy=addExact(addExact(first.amountText,movement),negateExact(last.amountText));
      if(!equalExact(discrepancy,'0'))reasons.push('balance-discrepancy');
      const holdings=holdingsAt(events,account,end,last);
      if(holdings)reasons.push(...holdings.reasons.filter(r=>r!=='partial-holdings'));
    }
    const unique=[...new Set(reasons)],complete=unique.length===0;
    const provisional=unique.includes('derived-balance-anchor')&&unique.every(r=>['reconciliation-required','missing-declared-coverage','derived-balance-anchor'].includes(r));
    const blocking=unique.some(r=>!['reconciliation-required','missing-declared-coverage'].includes(r));
    return {accountId:account.accountId,state:complete?'reconciled-complete':provisional?'provisional':blocking||request?'incomplete':observed?'observed':declared?'declared':'incomplete',declared,observed,complete,reasons:unique,openingBalanceEventId:request?.openingBalanceEventId??null,closingBalanceEventId:request?.closingBalanceEventId??null,discrepancy,checkedBy:complete?(request?'reconciliation':'balance-check'):null};
  });
  const reasons=[...new Set(accounts.flatMap(a=>a.reasons))];if(!accounts.length)reasons.push('empty-account-scope');
  return {month,accounts,complete:reasons.length===0,reasons};
}

/**
 * Home's question for one month: is every transaction that feeds money in and
 * out confirmed complete? It holds when every checking, savings and credit card
 * account tracked for the report currency is complete for that month. Every
 * account whose income, spending or refunds enter the report must be complete too. A month no
 * tracked account reaches is never checked. Memoized for one ledger.
 */
export function monthCheckReader(ledger) {
  const memo=new Map(),envelopes=new Map();
  const envelope=accountId=>{
    if(!envelopes.has(accountId)) {const intervals=coverageIntervals(ledger,accountId);envelopes.set(accountId,intervals.length?{start:intervals[0].start,end:intervals.at(-1).end}:null);}
    return envelopes.get(accountId);
  };
  let flows;
  const flowAccounts=(month,currency)=>{
    if(!flows) {
      flows=new Map();
      const accounts=new Map(ledger.accounts.map(account=>[account.accountId,account]));
      for(const activity of getEffectiveActivities(ledger)) {
        if(!activity.active||!['income','spending','refund'].includes(activity.activityKind))continue;
        const date=reportingDate(activity);
        if(!isCalendarDate(date)||reportActivityContribution(activity,accounts.get(activity.accountId),activity.currency).reason)continue;
        const key=date.slice(0,7)+'|'+activity.currency;
        if(!flows.has(key))flows.set(key,new Set());
        flows.get(key).add(activity.accountId);
      }
    }
    return flows.get(month+'|'+currency);
  };
  return (month,accountId,currency)=>{
    const key=month+'|'+accountId+'|'+currency;
    if(!memo.has(key)) {
      const {start,end}=monthBounds(month),withFlows=flowAccounts(month,currency);
      const relevant=ledger.accounts.filter(account=>{
        if(accountId&&account.accountId!==accountId)return false;
        if(withFlows?.has(account.accountId))return true;
        if(account.currency!==currency||!CASH_CHECK_TYPES.includes(account.accountType))return false;
        const range=envelope(account.accountId);
        return Boolean(range&&range.start<=end&&range.end>=start);
      });
      memo.set(key,relevant.length>0&&buildAccountMonthCoverage(ledger,{month,accountIds:relevant.map(a=>a.accountId)}).accounts.every(item=>item.complete));
    }
    return memo.get(key);
  };
}
