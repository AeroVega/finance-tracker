/* Categories page: one list each for spending and income, parents first with
   their subcategories under them. Every change goes into the unsaved draft.
   The workspace controller owns the session, rendering and actions; this module
   owns the open inline editor and the per-ledger use counts. */
export function mountCategoriesPage({$, node, document, session, run, action, render, refresh, announce, addOptions, catalog, plural,
  fillParentSelect, undoOrSave, currentMonth, getEffectiveActivities}) {
  let editing = null, counts = {ledger:null, counts:new Map()};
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
  function categoryItem(item) {
    const li = node('li', undefined, item.parentId ? 'category-item subcategory' : 'category-item');
    if (editing === item.id) return categoryEditor(li, item);
    const used = useCounts().get(item.id) ?? 0, children = catalog().childrenOf(item.id).length;
    const text = node('div', undefined, 'category-text');
    text.append(node('span', item.label, 'category-name'),
      node('small', [plural(used, 'transaction'), children ? plural(children, 'subcategory', 'subcategories') : ''].filter(Boolean).join(' · ')));
    if (children) text.append(node('small', 'Delete its subcategories first.', 'field-help'));
    const edit = button('Edit', `Edit ${item.path}`), remove = button('Delete', `Delete ${item.path}`, 'text-button danger-text');
    edit.addEventListener('click', () => { if (edit.disabled) return; editing = item.id; render(); document.getElementById('category-edit-name')?.focus(); });
    // Deleting is undoable, so it asks nothing; Undo in the save bar reverses it.
    remove.addEventListener('click', () => {
      if (remove.disabled) return;
      return run('Staging the deletion locally.', () => {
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
    li.append(text, actions);
    return li;
  }
  function categoryEditor(li, item) {
    li.className += ' editing';
    const hasChildren = catalog().childrenOf(item.id).length > 0;
    const field = (text, control) => { const wrap = node('label', text); wrap.append(control); return wrap; };
    const name = node('input'); name.id = 'category-edit-name'; name.type = 'text'; name.maxLength = 60; name.value = item.label; name.setAttribute('autocomplete', 'off');
    const direction = node('select');
    for (const [value, text] of [['spending', 'Spending'], ['income', 'Income']]) { const option = node('option', text); option.value = value; direction.append(option); }
    direction.value = item.direction;
    const parent = node('select');
    // A category with subcategories stays a top-level category in its list.
    const fillParents = () => addOptions(parent, hasChildren ? [] : catalog().choices(direction.value).filter(other => !other.parentId && other.id !== item.id).map(other => [other.id, other.label]),
      direction.value === item.direction ? item.parentId ?? '' : '', 'Top level');
    fillParents();
    direction.disabled = hasChildren;
    const save = button('Save', `Save ${item.label}`, 'primary-button'), cancel = button('Cancel', 'Cancel editing');
    const changed = () => name.value.trim() && (name.value.trim() !== item.label || direction.value !== item.direction || (parent.value || null) !== item.parentId);
    const update = editable => { save.disabled = !editable || !changed(); for (const control of [name, direction, parent, cancel]) control.disabled = !editable; };
    controls.push(update);
    name.addEventListener('input', refresh); parent.addEventListener('change', refresh);
    direction.addEventListener('change', () => { fillParents(); refresh(); });
    cancel.addEventListener('click', () => { editing = null; render(); });
    save.addEventListener('click', () => {
      if (save.disabled) return;
      return run('Staging the category change locally.', () => {
        session.manageCategories({type:'define', categoryId:item.id, label:name.value, direction:direction.value, parentId:parent.value || null}, currentMonth());
        editing = null; render();
        announce(`${catalog().path(item.id)} updated. Save changes to keep it.`, 'success');
      }, 'category-form-status', 'category-edit');
    });
    const actions = node('div', undefined, 'category-actions'); actions.append(save, cancel);
    const fields = node('div', undefined, 'category-editor');
    fields.append(field('Name', name), field('List', direction), field('Inside', parent), actions);
    li.append(fields);
    return li;
  }

  $('category-add-form').addEventListener('submit', event => event.preventDefault());
  action('category-add', 'Staging the new category locally.', async () => {
    session.manageCategories({type:'define', label:$('category-add-name').value, direction:$('category-add-direction').value, parentId:$('category-add-parent').value || null}, currentMonth());
    const created = catalog().get(session.ledger.categoryEvents.at(-1).categoryId);
    $('category-add-name').value = '';
    render();
    announce(`${created.path} added. Save changes to keep it.`, 'success');
  });
  $('category-add-name').addEventListener('input', refresh);
  $('category-add-direction').addEventListener('change', () => { fillParentSelect($('category-add-parent'), $('category-add-direction').value); refresh(); });

  return {
    render() {
      controls.length = 0;
      fillParentSelect($('category-add-parent'), $('category-add-direction').value, $('category-add-parent').value);
      for (const direction of ['spending', 'income']) {
        const list = $(`category-list-${direction}`); list.replaceChildren();
        for (const item of catalog().choices(direction)) list.append(categoryItem(item));
      }
    },
    refresh(editable) {
      for (const id of ['category-add-name', 'category-add-direction', 'category-add-parent']) $(id).disabled = !editable;
      $('category-add').disabled = !editable || !$('category-add-name').value.trim();
      for (const update of controls) update(editable);
    },
    clear() {
      editing = null; controls.length = 0; counts = {ledger:null, counts:new Map()};
      for (const id of ['category-list-spending', 'category-list-income', 'category-add-parent']) $(id).replaceChildren();
      $('category-add-name').value = ''; $('category-form-status').textContent = '';
    }
  };
}
