// Arrangements of the editor's window: which panels are open, how large they are, the page and the tracks that are shown. A few are
// ready made, and any arrangement can be kept under a name. They are kept with the app, not with a take.
const STORE = 'ed-layouts';
export const LAYOUT_LIMIT = 12;
const NAME_LENGTH = 28;
const PANELS = ['outliner', 'properties', 'timeline'];
const SIZES = { left: [160, 900], right: [200, 900], timeline: [100, 1200] };

const all = { outliner: true, properties: true, timeline: true };
export const READY_LAYOUTS = Object.freeze([
  { name: 'Standard', title: 'Every panel at its own size, every track shown', panels: all, sizes: {}, hidden: [] },
  { name: 'Camera', title: 'A large picture with the camera page and a low timeline', panels: { ...all, outliner: false }, sizes: { timeline: 180 }, page: 'camera' },
  { name: 'Timing', title: 'A tall timeline with the time page', panels: { ...all, outliner: false }, sizes: { timeline: 420 }, page: 'time' },
  { name: 'Look', title: 'The picture and the look page alone', panels: { outliner: false, properties: true, timeline: false }, sizes: {}, page: 'look' },
  { name: 'Picture only', title: 'Every panel closed', panels: { outliner: false, properties: false, timeline: false }, sizes: {} },
].map(Object.freeze));

export const cleanLayoutName = text => typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, NAME_LENGTH) : '';
/** One arrangement as kept: { name, panels, sizes, page, hidden }, or null for junk. */
export function normalizeLayout(row) {
  const name = cleanLayoutName(row?.name);
  if (!name || !row.panels || typeof row.panels !== 'object') return null;
  const sizes = {};
  for (const [panel, [min, max]] of Object.entries(SIZES)) if (Number.isFinite(row.sizes?.[panel])) sizes[panel] = Math.round(Math.min(max, Math.max(min, row.sizes[panel])));
  return { name, panels: Object.fromEntries(PANELS.map(panel => [panel, row.panels[panel] !== false])), sizes,
    ...(typeof row.page === 'string' && /^[a-z]{2,20}$/.test(row.page) && { page: row.page }),
    ...(Array.isArray(row.hidden) && { hidden: row.hidden.filter(id => typeof id === 'string' && id.length <= 40).slice(0, 60) }) };
}
export function normalizeLayouts(stored) {
  const names = new Set();
  return (Array.isArray(stored) ? stored : []).map(normalizeLayout).filter(row => row && !names.has(row.name.toLowerCase()) && names.add(row.name.toLowerCase())).slice(0, LAYOUT_LIMIT);
}
/** `rows` with `row` in it; one of the same name is replaced. Null when there is no room. */
export function keepLayout(rows, row) {
  const at = rows.findIndex(other => other.name.toLowerCase() === row.name.toLowerCase());
  if (at < 0 && rows.length >= LAYOUT_LIMIT) return null;
  return at < 0 ? [...rows, row] : rows.with(at, row);
}

/** `shell.arrangement` is the window as it is, `shell.arrange(row)` changes it. */
export function createWorkspaceLayouts({ editor, shell, store = globalThis.localStorage }) {
  const { registry, notify } = editor;
  let rows = [];
  try { rows = normalizeLayouts(JSON.parse(store.getItem(STORE))); } catch { /* none kept */ }
  const write = next => { rows = next; try { store.setItem(STORE, JSON.stringify(rows)); } catch { /* storage may be unavailable */ } };
  const make = (tag, className, props = {}) => Object.assign(document.createElement(tag), { className, ...props });
  const menu = make('div', 'ed-menu ed-layouts', { id: 'ed-layouts' });
  menu.setAttribute('popover', 'auto');
  menu.setAttribute('role', 'dialog');
  menu.setAttribute('aria-label', 'Layouts');
  document.querySelector('.topbar').append(menu);
  const apply = row => { shell.arrange(row); if (menu.matches(':popover-open')) menu.hidePopover(); };
  function draw() {
    const item = (row, own) => {
      const line = make('div', 'ed-layout-row');
      const show = make('button', 'ed-menu-item', { type: 'button', textContent: row.name, title: row.title ?? '' });
      show.addEventListener('click', event => { event.stopPropagation(); apply(row); });
      line.append(show);
      if (own) {
        const drop = make('button', 'time-marker-drop', { type: 'button', textContent: '×', title: `Remove ${row.name}` });
        drop.setAttribute('aria-label', `Remove ${row.name}`);
        drop.addEventListener('click', event => { event.stopPropagation(); write(rows.filter(other => other !== row)); draw(); });
        line.append(drop);
      }
      return line;
    };
    const form = make('form', 'ed-layout-save');
    const name = make('input', '', { type: 'text', maxLength: NAME_LENGTH, placeholder: 'Name', spellcheck: false });
    name.setAttribute('aria-label', 'Name of this layout');
    name.addEventListener('keydown', event => { if (event.code !== 'Escape') event.stopPropagation(); });
    form.append(name, make('button', '', { type: 'submit', textContent: 'Save layout', title: 'Keeps the panels, their sizes, the page and the tracks as they are now' }));
    form.addEventListener('submit', event => {
      event.preventDefault();
      const row = normalizeLayout({ ...shell.arrangement, name: name.value });
      if (!row) return name.focus();
      const next = keepLayout(rows, row);
      if (!next) return notify('Remove a layout first: there are as many as can be kept.');
      write(next);
      draw();
      notify(`Saved the layout ${row.name}.`);
    });
    menu.replaceChildren(...READY_LAYOUTS.map(row => item(row, false)), make('hr', ''), ...rows.map(row => item(row, true)), form);
  }
  function open() {
    draw();
    const at = document.querySelector('[data-menu="ed-menu-view"]').getBoundingClientRect();
    menu.showPopover();
    menu.style.top = `${Math.round(at.bottom + 3)}px`;
    menu.style.left = `${Math.round(at.left)}px`;
  }
  registry.commands.add({ id: 'layouts', label: 'Layouts…', group: 'View', menu: 'view', section: 'panels', keywords: 'workspace arrange panels save', run: () => menu.matches(':popover-open') ? menu.hidePopover() : open(), when: editor.enabled },
    ...READY_LAYOUTS.map((row, i) => ({ id: `layout-${i + 1}`, label: `Layout: ${row.name}`, group: 'View', keywords: 'workspace arrange panels', run: () => apply(row), when: editor.enabled })));
  return { get rows() { return rows; } };
}
