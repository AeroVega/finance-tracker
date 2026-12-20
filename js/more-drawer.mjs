// @ts-check
/* The More drawer. The More tab opens a side drawer that grows out of the tab
   itself. It lists only what More covers, never a page the bottom bar already
   has. Rows are ordinary same-document links that workspace-pages.mjs routes.
   Presentation only: it copies two status lines and reads no records or storage.
   Without this file the More tab still opens the More page. */
const doc = document;
const $ = id => doc.getElementById(id);
const more = $('nav-storage');
const drawer = /** @type {HTMLDialogElement | null} */ ($('more-drawer'));
const scrim = $('more-scrim');
const main = $('main-content');
const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? {matches: false};
const phone = window.matchMedia?.('(max-width: 760px)') ?? {matches: true};
const style = () => getComputedStyle(doc.body);
const token = name => parseFloat(style().getPropertyValue(name)) || 0;
let motion = null;

if (more && drawer && scrim && main && typeof drawer.show === 'function') {
  /** @returns {HTMLElement[]} */
  const rows = () => /** @type {HTMLElement[]} */ ([...drawer.querySelectorAll('.drawer-row')])
    .filter(row => !row.hidden && (doc.body.dataset.start !== 'true' || row.id === 'drawer-recovery') && getComputedStyle(row).display !== 'none');
  // Copy the session and mode lines the controller already shows, so the drawer
  // says where you are without a second source of truth.
  const sync = () => {
    const session = $('drawer-session'), mode = $('drawer-mode'), state = $('save-state'), pill = $('data-mode');
    if (session) { session.textContent = state?.textContent ?? ''; session.dataset.state = state?.dataset.state ?? ''; }
    if (mode) { mode.textContent = pill?.textContent ?? ''; mode.dataset.mode = pill?.dataset.mode ?? ''; mode.dataset.dataClass = pill?.dataset.dataClass ?? ''; }
    const page = location.hash.slice(1) || 'overview';
    for (const row of rows()) {
      const current = row.getAttribute('href') === '#' + page && !row.dataset.open;
      if (current) row.setAttribute('aria-current', 'page'); else row.removeAttribute('aria-current');
    }
  };
  // The drawer sits beside the navigation: right of the sidebar or rail, or above the phone tab bar.
  const place = () => {
    const nav = doc.querySelector('.sidebar')?.getBoundingClientRect();
    drawer.dataset.side = phone.matches ? 'end' : 'start';
    doc.documentElement.style.setProperty('--sidebar-edge', `${Math.round(phone.matches ? 0 : nav?.right ?? 0)}px`);
  };
  // The reveal is a circle centred on the More tab, so the drawer visibly comes out of it.
  /** @param {boolean} opening @param {(() => void)} [done] */
  const reveal = (opening, done) => {
    motion?.cancel();
    for (const animation of scrim.getAnimations?.() ?? []) animation.cancel();
    if (typeof drawer.animate !== 'function') { done?.(); return; }
    const box = drawer.getBoundingClientRect(), tab = more.getBoundingClientRect();
    const x = tab.left + tab.width / 2 - box.left, y = tab.top + tab.height / 2 - box.top;
    const nearest = Math.hypot(Math.max(0, -x, x - box.width), Math.max(0, -y, y - box.height));
    const farthest = Math.hypot(Math.max(Math.abs(x), Math.abs(box.width - x)), Math.max(Math.abs(y), Math.abs(box.height - y)));
    const duration = reduce.matches ? token('--dur-quick') : (opening ? token('--dur-reveal') : token('--dur-state') * 0.9);
    // Closing accelerates gently so the drawer visibly starts to leave at once instead of stalling.
    const easing = (opening ? style().getPropertyValue('--ease-out').trim() : 'cubic-bezier(.3, 0, .8, .15)') || 'ease-out';
    const shift = phone.matches ? 'translate(10px, 14px)' : 'translate(-14px, 0)';
    const closed = reduce.matches ? {opacity: 0} : {clipPath: `circle(${nearest + 8}px at ${x}px ${y}px)`, transform: shift};
    const open = reduce.matches ? {opacity: 1} : {clipPath: `circle(${farthest}px at ${x}px ${y}px)`, transform: 'none'};
    try {
      motion = drawer.animate(opening ? [closed, open] : [open, closed], {duration, easing, fill: opening ? 'none' : 'forwards'});
      scrim.animate?.(opening ? [{opacity: 0}, {opacity: 1}] : [{opacity: 1}, {opacity: 0}], {duration, easing, fill: opening ? 'none' : 'forwards'});
      motion.onfinish = () => { motion = null; done?.(); };
    } catch {
      motion = null;
      done?.();
    }
  };
  const open = () => {
    sync(); place();
    if (!drawer.open) drawer.show();
    delete drawer.dataset.motion;
    doc.body.dataset.drawer = 'open';
    scrim.hidden = false; main.inert = true;
    more.setAttribute('aria-expanded', 'true');
    reveal(true);
    rows()[0]?.focus({preventScroll: true});
  };
  const close = ({returnFocus = true} = {}) => {
    if (!drawer.open || drawer.dataset.motion === 'closing') return;
    drawer.dataset.motion = 'closing';
    delete doc.body.dataset.drawer;
    main.inert = false;
    more.setAttribute('aria-expanded', 'false');
    if (returnFocus) more.focus({preventScroll: true});
    reveal(false, () => {
      if (drawer.dataset.motion !== 'closing') return;
      delete drawer.dataset.motion;
      drawer.close(); scrim.hidden = true;
      for (const animation of [...drawer.getAnimations?.() ?? [], ...scrim.getAnimations?.() ?? []]) animation.cancel();
    });
  };
  const isOpen = () => drawer.open && drawer.dataset.motion !== 'closing';

  // After a row navigates, open its section of the More page and bring it into view.
  const arrive = row => {
    const target = $(row.dataset.open || row.dataset.target || '');
    if (!target) return;
    requestAnimationFrame(() => {
      const summary = target.tagName === 'DETAILS' ? /** @type {HTMLElement | null} */ (target.querySelector(':scope > summary')) : null;
      if (summary && !(/** @type {HTMLDetailsElement} */ (target)).open) summary.click();
      target.scrollIntoView({block: 'start'});
      summary?.focus({preventScroll: true});
    });
  };

  more.setAttribute('aria-haspopup', 'dialog');
  more.setAttribute('aria-controls', 'more-drawer');
  more.setAttribute('aria-expanded', 'false');
  more.addEventListener('click', event => {
    if (event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (isOpen()) close(); else open();
  });
  // Another tab navigates in the same tap and closes the drawer on the way.
  doc.querySelector('.sidebar')?.addEventListener('click', event => {
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    if (link && link !== more && isOpen()) close({returnFocus: false});
  });
  drawer.addEventListener('click', event => {
    const row = event.target instanceof Element ? /** @type {HTMLElement | null} */ (event.target.closest('.drawer-row')) : null;
    if (!row) return;
    close({returnFocus: false});
    arrive(row);
  });
  scrim.addEventListener('click', () => close());
  doc.addEventListener('keydown', event => {
    if (!isOpen()) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    // Focus cycles between the More tab and the rows while the page behind is inert.
    if (event.key !== 'Tab') return;
    const order = [more, ...rows()];
    const active = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
    const index = active ? order.indexOf(active) : -1;
    if (index === -1) return;
    event.preventDefault();
    order[(index + (event.shiftKey ? -1 : 1) + order.length) % order.length].focus();
  });
  window.addEventListener('popstate', () => close({returnFocus: false}));
  window.addEventListener('resize', () => { if (isOpen()) place(); });
}
