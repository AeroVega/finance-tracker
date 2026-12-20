/* Categories page: one list each for spending and income, parents first with
   their subcategories under them. A parent's subcategories can be hidden, and
   search narrows the lists. Every change goes into the unsaved draft. The
   workspace controller owns the session, rendering and actions; this module
   owns the open inline editor, the hidden parents, and the per-ledger use counts.

   Search matches a category's name, its parent's name, its list (Spending or
   Income), its color name, and the description text of every rule that files
   into it. See docs/CATEGORIES.md. */
import { CATEGORY_COLORS, automaticCategoryColor as automaticColor } from './category-catalog.mjs';
import { ruleCatalog } from './rule-catalog.mjs';

const COLOR_NAMES = Object.fromEntries(CATEGORY_COLORS.map(color => [color, color[0].toUpperCase() + color.slice(1)]));
const LIST_NAMES = {spending:'Spending', income:'Income'};

export function mountCategoriesPage({$, node, document, session, run, action, render, refresh, announce, addOptions, catalog, plural,
  fillParentSelect, undoOrSave, currentMonth, getEffectiveActivities}) {
  let editing = null, editDraft = null, counts = {ledger:null, counts:new Map()}, ruleTexts = {ledger:null, texts:new Map()}, focusToggle = null;
  // Parents whose subcategories are hidden. Viewer state only: never saved, cleared when the ledger closes.
  const collapsed = new Set();
  const controls = [];

  const button = (text, accessibleName, className = 'text-button') => {
    const element = node('button', text, className); element.type = 'button'; element.setAttribute('aria-label', accessibleName);
    return element;
  };
  function useCounts() {
    if (counts.ledger !== session.ledger) {
      const next = new Map();
      for (const activity of getEffectiveActivities(session.ledger)) {
        if (activity.active && activity.categoryId) next.set(activity.categoryId, (next.get(activity.categoryId) ?? 0) + 1);
      }
      counts = {ledger:session.ledger, counts:next};
    }
    return counts.counts;
  }
  // The description text of every rule that files into each category.
  function rulesByCategory() {
    if (ruleTexts.ledger !== session.ledger) {
      const texts = new Map(), add = (id, text) => { if (id) texts.set(id, [...(texts.get(id) ?? []), text]); };
      for (const rule of ruleCatalog(session.ledger).rules) add(rule.categoryId, rule.descriptionContains);
      ruleTexts = {ledger:session.ledger, texts};
    }
    return ruleTexts.texts;
  }
  /** Why a category matches the search: null when it does not, '' for its own name, list or color, or the rule text that matched. */
  function searchMatch(item, terms) {
    if (!terms.length) return '';
    const own = [item.label, item.parentId ? catalog().label(item.parentId) : '', LIST_NAMES[item.direction], COLOR_NAMES[catalog().colorOf(item.id)]].join(' ').toLocaleLowerCase('en');
    const rules = rulesByCategory().get(item.id) ?? [];
    if (terms.every(term => own.includes(term))) return '';
    const rule = rules.find(text => terms.every(term => (own + ' ' + text.toLocaleLowerCase('en')).includes(term)));
    return rule === undefined ? null : rule;
  }
  const swatch = item => {
    const mark = node('span', undefined, 'category-swatch'); mark.dataset.color = catalog().colorOf(item.id); mark.setAttribute('aria-hidden', 'true');
    return mark;
  };
  function categoryItem(item, {match = '', searching = false} = {}) {
    const li = node('li', undefined, item.parentId ? 'category-item subcategory' : 'category-item');
    if (editing === item.id) return categoryEditor(li, item);
    const used = useCounts().get(item.id) ?? 0, children = catalog().childrenOf(item.id).length;
    const text = node('div', undefined, 'category-text');
    const name = node('span', undefined, 'category-title'); name.append(swatch(item), node('span', item.label, 'category-name'));
    text.append(name,
      node('small', [plural(used, 'transaction'), children ? plural(children, 'subcategory', 'subcategories') : '', `${COLOR_NAMES[catalog().colorOf(item.id)]}${item.color ? '' : ' (automatic)'}`].filter(Boolean).join(' · ')));
    if (match) text.append(node('small', `Rule text: "${match}"`, 'category-match'));
    if (children && !searching) text.append(node('small', 'Delete its subcategories first.', 'field-help'));
    const edit = button('Edit', `Edit ${item.path}`), remove = button('Delete', `Delete ${item.path}`, 'text-button danger-text');
    edit.addEventListener('click', () => { if (edit.disabled) return; editing = item.id; editDraft = null; render(); document.getElementById('category-edit-name')?.focus(); });
    // Deleting is undoable, so it asks nothing; Undo in the save bar reverses it.
    remove.addEventListener('click', () => {
      if (remove.disabled) return;
      return run('Deleting the category.', () => {
        const budgets = session.ledger.planningEvents?.length ?? 0;
        session.manageCategories({type:'delete', categoryId:item.id}, currentMonth());
        const budgetEnded = (session.ledger.planningEvents?.length ?? 0) > budgets;
        render();
        announce(`${item.path} deleted.` + (used ? ` ${plural(used, 'transaction')} moved to Needs review.` : '') +
          (budgetEnded ? ' Its budget ends from this month. Earlier months keep theirs.' : '') + undoOrSave, 'success');
      }, 'category-form-status', 'category-delete');
    });
    controls.push(editable => { edit.disabled = !editable; remove.disabled = !editable || children > 0; });
    const actions = node('div', undefined, 'category-actions'); actions.append(edit, remove);
    // A parent shows or hides its subcategories. Search shows every match, so it hides the toggle.
    if (children && !searching) {
      const open = !collapsed.has(item.id);
      const toggle = button(open ? 'Hide' : 'Show', `${open ? 'Hide' : 'Show'} the ${plural(children, 'subcategory', 'subcategories')} of ${item.label}`, 'text-button category-toggle');
      toggle.setAttribute('aria-expanded', String(open));
      toggle.addEventListener('click', () => {
        if (open) collapsed.add(item.id); else collapsed.delete(item.id);
        focusToggle = item.id; render();
      });
      toggle.dataset.categoryId = item.id;
      li.append(toggle);
    }
    li.append(text, actions);
    return li;
  }
  function categoryEditor(li, item) {
    li.className += ' editing';
    const hasChildren = catalog().childrenOf(item.id).length > 0;
    const field = (text, control) => { const wrap = node('label', text); wrap.append(control); return wrap; };
    const draft = editDraft?.id === item.id ? editDraft : (editDraft = {id:item.id, name:item.label, direction:item.direction, color:item.color ?? '', parent:item.parentId ?? ''});
    const name = node('input'); name.id = 'category-edit-name'; name.type = 'text'; name.maxLength = 60; name.value = draft.name; name.setAttribute('autocomplete', 'off');
    const direction = node('select');
    for (const [value, text] of [['spending', 'Spending'], ['income', 'Income']]) { const option = node('option', text); option.value = value; direction.append(option); }
    direction.value = draft.direction;
    const color = node('select');
    for (const [value, text] of [['', `Automatic (${COLOR_NAMES[item.parentId ? catalog().colorOf(item.parentId) : automaticColor(item.id)]})`], ...CATEGORY_COLORS.map(name => [name, COLOR_NAMES[name]])]) {
      const option = node('option', text); option.value = value; color.append(option);
    }
    color.value = draft.color;
    const parent = node('select');
    // A category with subcategories stays a top-level category in its list.
    const fillParents = () => addOptions(parent, hasChildren ? [] : catalog().choices(direction.value).filter(other => !other.parentId && other.id !== item.id).map(other => [other.id, other.label]),
      draft.parent, 'Top level');
    fillParents();
    direction.disabled = hasChildren;
    const save = button('Save', `Save ${item.label}`, 'primary-button'), cancel = button('Cancel', 'Cancel editing');
    const changed = () => name.value.trim() && (name.value.trim() !== item.label || direction.value !== item.direction || (parent.value || null) !== item.parentId ||
      (color.value || null) !== item.color);
    const update = editable => { save.disabled = !editable || !changed(); for (const control of [name, direction, parent, color, cancel]) control.disabled = !editable; };
    controls.push(update);
    const syncDraft = () => { draft.name = name.value; draft.direction = direction.value; draft.parent = parent.value; draft.color = color.value; refresh(); };
    name.addEventListener('input', syncDraft); parent.addEventListener('change', syncDraft); color.addEventListener('change', syncDraft);
    direction.addEventListener('change', () => { draft.direction = direction.value; draft.parent = ''; fillParents(); draft.parent = parent.value; refresh(); });
    cancel.addEventListener('click', () => { editing = null; editDraft = null; render(); });
    save.addEventListener('click', () => {
      if (save.disabled) return;
      return run('Changing the category.', () => {
        session.manageCategories({type:'define', categoryId:item.id, label:name.value, direction:direction.value, parentId:parent.value || null, color:color.value || null}, currentMonth());
        editing = null; editDraft = null; render();
        announce(`${catalog().path(item.id)} updated. Save changes to keep it.`, 'success');
      }, 'category-form-status', 'category-edit');
    });
    const actions = node('div', undefined, 'category-actions'); actions.append(save, cancel);
    const fields = node('div', undefined, 'category-editor');
    fields.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); cancel.click(); }
      else if (event.key === 'Enter' && event.target?.tagName === 'INPUT') { event.preventDefault(); save.click(); }
    });
    fields.append(field('Name', name), field('List', direction), field('Inside', parent), field('Color', color), actions);
    li.append(fields);
    return li;
  }

  $('category-add-form').addEventListener('submit', event => event.preventDefault());
  action('category-add', 'Adding the category.', async () => {
    session.manageCategories({type:'define', label:$('category-add-name').value, direction:$('category-add-direction').value, parentId:$('category-add-parent').value || null}, currentMonth());
    const created = catalog().get(session.ledger.categoryEvents.at(-1).categoryId);
    $('category-add-name').value = '';
    render();
    announce(`${created.path} added. Save changes to keep it.`, 'success');
  });
  $('category-add-name').addEventListener('input', refresh);
  $('category-search').addEventListener('input', () => render());
  $('category-add-direction').addEventListener('change', () => { fillParentSelect($('category-add-parent'), $('category-add-direction').value); refresh(); });

  return {
    render() {
      if (!session.ledger) return;
      controls.length = 0;
      fillParentSelect($('category-add-parent'), $('category-add-direction').value, $('category-add-parent').value);
      const terms = $('category-search').value.trim().toLocaleLowerCase('en').split(/\s+/).filter(Boolean), searching = terms.length > 0;
      let shown = 0;
      for (const direction of ['spending', 'income']) {
        const list = $(`category-list-${direction}`); list.replaceChildren();
        const items = catalog().choices(direction), matches = new Map();
        for (const item of items) { const match = searchMatch(item, terms); if (match !== null) matches.set(item.id, match); }
        for (const item of items) {
          // While searching, a matching subcategory brings its parent along so it reads in place.
          const visible = !searching ? !item.parentId || !collapsed.has(item.parentId)
            : matches.has(item.id) || items.some(child => child.parentId === item.id && matches.has(child.id));
          if (!visible) continue;
          list.append(categoryItem(item, {match:matches.get(item.id) ?? '', searching}));
          if (matches.has(item.id)) shown++;
        }
        $(`category-section-${direction}`).hidden = searching && !list.children.length;
      }
      $('category-search-empty').hidden = !searching || shown > 0;
      $('category-search-count').textContent = searching ? `${plural(shown, 'category', 'categories')} match.` : '';
      if (focusToggle) {
        const target = [...$('category-list-spending').children, ...$('category-list-income').children]
          .map(item => item.children[0]).find(child => child?.dataset?.categoryId === focusToggle);
        focusToggle = null; target?.focus?.();
      }
    },
    refresh(editable) {
      for (const id of ['category-add-name', 'category-add-direction', 'category-add-parent']) $(id).disabled = !editable;
      $('category-add').disabled = !editable || !$('category-add-name').value.trim();
      for (const update of controls) update(editable);
    },
    clear() {
      editing = null; editDraft = null; controls.length = 0; counts = {ledger:null, counts:new Map()}; ruleTexts = {ledger:null, texts:new Map()};
      collapsed.clear(); focusToggle = null; $('category-search').value = ''; $('category-search-count').textContent = '';
      for (const id of ['category-list-spending', 'category-list-income', 'category-add-parent']) $(id).replaceChildren();
      $('category-add-name').value = ''; $('category-form-status').textContent = '';
    }
  };
}
