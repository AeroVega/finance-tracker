/* Match transfers: both sides of every suggested transfer pair, across all
   accounts and dates. Link links one pair; Link all previews every pair with
   exactly one match and links them only after you confirm. Rows that could
   pair more than one way wait under Choose a match for a person to pick. Each
   action stages ordinary classification and transfer-link events as one
   undoable step; saving stays separate. The pairing rules live in
   transferMatches (js/canonical-workspace-model.mjs). See docs/DESIGN.md#activity. */
import { transferMatches } from './canonical-workspace-model.mjs';

export function mountTransferMatchPage({$, node, session, run, render, announce, plural, money, undoOrSave}) {
  let cache = {ledger:null, matches:{pairs:[], choices:[]}}, previewing = false;
  const chosen = new Map(), controls = [];

  const matches = () => {
    if (cache.ledger !== session.ledger) cache = {ledger:session.ledger, matches:session.ledger ? transferMatches(session.ledger) : {pairs:[], choices:[]}};
    return cache.matches;
  };
  const button = (text, accessibleName, className = 'secondary-button') => {
    const element = node('button', text, className); element.type = 'button'; element.setAttribute('aria-label', accessibleName);
    return element;
  };
  const apart = days => days === 0 ? 'same day' : `${plural(days, 'day')} apart`;
  const sideLine = (side, direction) => {
    const line = node('p', undefined, 'transfer-side'); line.dataset.direction = direction;
    const copy = node('span', undefined, 'transfer-copy');
    copy.append(node('strong', side.sourceDescription), node('small', `${direction === 'out' ? 'Out of' : 'Into'} ${side.accountName} · ${side.effectiveDate}`));
    line.append(copy, node('span', money(side.amountText, side.currency), 'transfer-amount'));
    return line;
  };
  const named = pair => `${pair.outgoing.sourceDescription} out of ${pair.outgoing.accountName} on ${pair.outgoing.effectiveDate} with ${pair.incoming.sourceDescription} into ${pair.incoming.accountName} on ${pair.incoming.effectiveDate}`;

  function link(pairs, message) {
    return run('Linking transfers.', () => {
      session.linkTransfers(pairs.map(pair => ({outgoingActivityId:pair.outgoing.activityId, incomingActivityId:pair.incoming.activityId})));
      previewing = false;
      for (const pair of pairs) chosen.delete(pair.outgoing.activityId);
      render();
      announce(message + undoOrSave, 'success');
    }, 'transfer-form-status', 'link-transfer');
  }
  function pairItem(pair) {
    const li = node('li', undefined, 'transfer-pair');
    const sides = node('div', undefined, 'transfer-sides'); sides.append(sideLine(pair.outgoing, 'out'), sideLine(pair.incoming, 'in'));
    const action = button('Link', `Link ${named(pair)}`);
    action.addEventListener('click', () => action.disabled ? null : link([pair], `Linked ${pair.outgoing.accountName} to ${pair.incoming.accountName}.`));
    controls.push(editable => { action.disabled = !editable; });
    const foot = node('div', undefined, 'transfer-foot'); foot.append(node('small', apart(pair.days)), action);
    li.append(sides, foot);
    return li;
  }
  function choiceItem(choice) {
    const li = node('li', undefined, 'transfer-pair transfer-choice');
    const options = node('fieldset', undefined, 'transfer-options');
    options.append(node('legend', `Which row is the other side of ${choice.outgoing.sourceDescription}?`));
    const action = button('Link', `Link ${choice.outgoing.sourceDescription} on ${choice.outgoing.effectiveDate} with the chosen row`);
    for (const candidate of choice.candidates) {
      const field = node('label', undefined, 'transfer-option'), input = node('input');
      input.type = 'radio'; input.name = `transfer-choice-${choice.outgoing.activityId}`; input.value = candidate.activityId;
      input.checked = chosen.get(choice.outgoing.activityId) === candidate.activityId;
      input.addEventListener('change', () => { if (input.checked) chosen.set(choice.outgoing.activityId, candidate.activityId); action.disabled = !session.canEdit(); });
      const copy = node('span', undefined, 'transfer-copy');
      copy.append(node('strong', candidate.sourceDescription), node('small', `Into ${candidate.accountName} · ${candidate.effectiveDate} · ${apart(candidate.days)}`));
      field.append(input, copy, node('span', money(candidate.amountText, candidate.currency), 'transfer-amount'));
      options.append(field);
      controls.push(editable => { input.disabled = !editable; });
    }
    action.addEventListener('click', () => {
      if (action.disabled) return;
      const incoming = choice.candidates.find(candidate => candidate.activityId === chosen.get(choice.outgoing.activityId));
      if (incoming) return link([{outgoing:choice.outgoing, incoming}], `Linked ${choice.outgoing.accountName} to ${incoming.accountName}.`);
    });
    controls.push(editable => { action.disabled = !editable || !choice.candidates.some(candidate => candidate.activityId === chosen.get(choice.outgoing.activityId)); });
    li.append(sideLine(choice.outgoing, 'out'), options, action);
    return li;
  }

  $('transfer-link-all').addEventListener('click', () => {
    if ($('transfer-link-all').disabled) return;
    previewing = true; render(); $('transfer-preview-title').focus();
  });
  $('transfer-link-cancel').addEventListener('click', () => { previewing = false; render(); $('transfer-link-all').focus(); });
  $('transfer-link-confirm').addEventListener('click', () => {
    if ($('transfer-link-confirm').disabled) return;
    const {pairs} = matches();
    return link(pairs, `${plural(pairs.length, 'transfer pair')} linked.`);
  });

  return {
    /** Suggested pairs and rows to choose, for the Needs review button. */
    counts() { const {pairs, choices} = matches(); return {pairs:pairs.length, choices:choices.length}; },
    render() {
      if (!session.ledger) return;
      controls.length = 0;
      const {pairs, choices} = matches();
      for (const id of [...chosen.keys()]) if (!choices.some(choice => choice.outgoing.activityId === id)) chosen.delete(id);
      $('transfer-pairs').replaceChildren(...pairs.map(pairItem));
      $('transfer-pairs-empty').hidden = pairs.length > 0;
      $('transfer-choices').replaceChildren(...choices.map(choiceItem));
      $('transfer-choices-section').hidden = !choices.length;
      $('transfer-link-all').textContent = pairs.length ? `Link all (${pairs.length})` : 'Link all';
      if (!pairs.length) previewing = false;
      $('transfer-link-preview').hidden = !previewing;
      if (previewing) {
        $('transfer-preview-title').textContent = `Link ${plural(pairs.length, 'transfer pair')}?`;
        $('transfer-preview-list').replaceChildren(...pairs.map(pair => node('li',
          `${pair.outgoing.effectiveDate} · ${pair.outgoing.accountName} → ${pair.incoming.accountName} · ${money(pair.incoming.amountText, pair.incoming.currency)} · ${pair.outgoing.sourceDescription}`)));
        $('transfer-preview-skipped').textContent = choices.length ? `${plural(choices.length, 'row')} under Choose a match ${choices.length === 1 ? 'is' : 'are'} left out.` : '';
        $('transfer-link-confirm').textContent = `Link ${plural(pairs.length, 'pair')}`;
      }
      $('transfer-empty').hidden = pairs.length > 0 || choices.length > 0;
    },
    refresh(editable) {
      const {pairs} = matches();
      $('transfer-link-all').disabled = !editable || !pairs.length || previewing;
      $('transfer-link-confirm').disabled = !editable || !pairs.length;
      $('transfer-link-cancel').disabled = !editable;
      for (const update of controls) update(editable);
    },
    clear() {
      cache = {ledger:null, matches:{pairs:[], choices:[]}}; previewing = false; chosen.clear(); controls.length = 0;
      for (const id of ['transfer-pairs', 'transfer-choices', 'transfer-preview-list']) $(id).replaceChildren();
      for (const id of ['transfer-preview-title', 'transfer-preview-skipped', 'transfer-form-status']) $(id).textContent = '';
      $('transfer-link-preview').hidden = true; $('transfer-choices-section').hidden = true;
    }
  };
}
