import test from 'node:test';
import assert from 'node:assert/strict';
import {mountPlanning} from '../js/planning-page.mjs';
import {createWorkspaceViewReader} from '../js/canonical-workspace-model.mjs';
import {planningLedger} from './helpers/planning-fixture.mjs';

class Element {
  constructor(tagName) { this.tagName = tagName.toUpperCase(); this.children = []; this.dataset = {}; this.style = {}; this.attributes = {}; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  addEventListener() {}
  focus() {}
  get textContent() { return this._text ?? this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this._text = String(value); this.children = []; }
}

const find = (root, predicate) => {
  if (predicate(root)) return root;
  for (const child of root.children) {
    const result = find(child, predicate);
    if (result) return result;
  }
  return undefined;
};

test('cash projection explains the flat average and seasonal bills', () => {
  const months = ['2026-08', '2026-09', '2026-10'];
  const coverage = Object.fromEntries(months.map(month => [month, `${month}-${month === '2026-09' ? '30' : '31'}`]));
  const rows = months.map(month => ({account:'checking', date:`${month}-15`, amount:'3000.00', kind:'income', category:'paycheck'}));
  const {ledger} = planningLedger({accounts:[{key:'checking', type:'checking'}], coverage:{checking:coverage}, rows, reconcile:{checking:months}});
  const reader = createWorkspaceViewReader(ledger);
  const root = new Element('main');
  const document = {createElement:tag => new Element(tag), getElementById:() => null};
  const page = mountPlanning({document, root, stage() {}, money:value => `$${value}`, monthLabel:month => month, today:() => '2026-11-20'});

  page.refresh(ledger, reader, reader.view({accountId:'', month:'2026-11'}));

  const intro = find(root, element => element.className === 'projection-intro');
  assert.match(intro.textContent, /flat three-month average/);
  assert.match(intro.textContent, /does not account for annual or seasonal bills/);
});

test('Planning shows the shared month, and a year period keeps its month', () => {
  const months = ['2026-08', '2026-09', '2026-10'];
  const coverage = Object.fromEntries(months.map(month => [month, `${month}-${month === '2026-09' ? '30' : '31'}`]));
  const {ledger} = planningLedger({accounts:[{key:'checking', type:'checking'}], coverage:{checking:coverage}, rows:[]});
  const reader = createWorkspaceViewReader(ledger);
  const root = new Element('main');
  const document = {createElement:tag => new Element(tag), getElementById:() => null};
  const page = mountPlanning({document, root, stage() {}, money:value => `$${value}`, monthLabel:month => month, today:() => '2026-11-20'});
  const title = () => find(root, element => element.className === 'planning-month').textContent;
  page.refresh(ledger, reader, reader.view({accountId:'', month:'2026-09'}));
  assert.equal(title(), '2026-09');
  page.refresh(ledger, reader, reader.view({accountId:'', month:'2026'}));
  assert.equal(title(), '2026-09');
  page.refresh(ledger, reader, reader.view({accountId:'', month:'2026-10'}));
  assert.equal(title(), '2026-10');
});
