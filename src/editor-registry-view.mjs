// Builds what features registered (editor-registry.mjs) into the editor's frame: menu items for commands, panel sections in the rooms
// (editor-rooms-view.mjs), and lanes with a header, a background row and a host to draw in. editor-shell.mjs owns the frame and calls this.

const el = (tag, className, props = {}) => Object.assign(document.createElement(tag), className ? { className } : {}, props);
const EYE = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>';

/** `lanesChanged()` runs when a lane came or went. `rooms` is where sections go. */
export function createRegistryView({ $, editor, rooms, lanesChanged, trackHidden }) {
  const { registry } = editor;
  const lanes = new Map();
  const sections = new Map();

  function addCommand(command) {
    const item = el('button', 'ed-menu-item', { type: 'button' });
    item.append(command.label, el('kbd'));
    item.dataset.command = command.id;
    item.setAttribute('role', command.checked ? 'menuitemcheckbox' : 'menuitem');
    if (command.keywords) item.dataset.words = command.keywords;
    // Without a menu it is still found by the action search, under its group.
    const menu = $(command.menu ? `ed-menu-${command.menu}` : 'ed-palette-extra');
    if (command.menu && command.section && menu.dataset.section !== command.section && menu.children.length) menu.append(el('hr'));
    else if (command.menu && !menu.dataset.section && menu.children.length) menu.append(el('hr'));
    menu.dataset.section = command.section ?? 'more';
    if (!command.menu) item.dataset.group = command.group ?? 'Timeline';
    menu.append(item);
  }

  function addPanel(panel) {
    const section = el('section', 'ed-sec');
    section.dataset.panel = panel.id;
    const head = el('div', 'ed-sec-head');
    head.append(el('span', '', { textContent: panel.title ?? '' }));
    const body = el('div', 'ed-panel-body');
    section.append(head, body);
    rooms.put(section, panel.page);
    panel.build(body, editor);
    sections.set(panel, section);
    refreshPanel(panel);
  }
  /** Buttons in panels that run a command are dimmed while it cannot run. */
  function syncButtons(disabled) {
    const page = document.querySelector('.ed-page:not([hidden])');
    for (const button of page?.querySelectorAll('button[data-command]') ?? []) {
      const command = registry.commands.get(button.dataset.command);
      const off = disabled || command?.when?.() === false;
      if (button.disabled !== off) button.disabled = off;
      if (command?.checked) button.setAttribute('aria-pressed', String(Boolean(command.checked())));
    }
  }
  /** The playhead moved: only a panel you can see, and only one that shows something about the moment. */
  function tick(time) {
    for (const [panel, section] of sections) if (panel.tick && !section.hidden && rooms.showing(panel.id)) panel.tick(time);
  }
  function refreshPanel(panel, quiet = false) {
    const section = sections.get(panel);
    if (section) section.hidden = panel.shown ? !panel.shown(editor.film) : false;
    panel.refresh?.();
    if (section && !quiet) rooms.tidy();
  }

  function addLane(lane) {
    const head = el('div', 'ed-lane-head');
    head.dataset.lane = lane.id;
    const tape = el('i', 'ed-tape');
    tape.style.setProperty('--tape', lane.tape ?? 'var(--ed-text-faint)');
    const count = el('output', 'ed-lane-count');
    const eye = el('button', 'ed-lane-eye', { type: 'button', title: 'Hide this track', innerHTML: EYE });
    eye.dataset.track = lane.id;
    eye.setAttribute('aria-label', `Hide the ${lane.label} track`);
    head.append(tape, el('span', '', { textContent: lane.label }), count, eye);
    document.querySelector('.ed-lane-heads').append(head);
    const row = el('i');
    row.dataset.lane = lane.id;
    document.querySelector('.ed-lane-bg').append(row);
    const host = el('div', 'ed-lane-host');
    host.dataset.lane = lane.id;
    $('timeline').insertBefore(host, $('ed-playhead'));
    for (const [menu, text] of [['ed-menu-view', `${lane.label} track`], ['ed-menu-tracks', lane.label]]) {
      const item = el('button', 'ed-menu-item', { type: 'button', textContent: text });
      item.dataset.track = lane.id;
      item.setAttribute('role', 'menuitemcheckbox');
      const last = [...$(menu).querySelectorAll('[data-track]')].at(-1);
      if (last) last.after(item); else $(menu).append(item);
    }
    // Away until something is on it (refresh() below says when).
    head.hidden = row.hidden = host.hidden = true;
    lanes.set(lane.id, { lane, head, row, host, count, used: false });
    lane.build(host, editor);
  }

  /** Lanes that have something on them now, in order: these get a row unless they are hidden. */
  const usedLanes = () => registry.lanes.all.filter(lane => lanes.get(lane.id)?.used).map(lane => lane.id);
  function placeLanes(index) {
    // The headers and backgrounds stack in the page's order.
    for (const id of usedLanes()) {
      const { head, row } = lanes.get(id);
      head.parentElement.append(head);
      row.parentElement.append(row);
    }
    for (const [id, { head, row, host, used }] of lanes) {
      const shown = used && !trackHidden(id);
      head.hidden = row.hidden = host.hidden = !shown;
      host.style.setProperty('--ed-i', String(index[id] ?? 0));
    }
  }
  function refresh() {
    let changed = false;
    for (const entry of lanes.values()) {
      const used = entry.lane.shown ? Boolean(entry.lane.shown(editor.film)) : true;
      if (used !== entry.used) { entry.used = used; changed = true; }
    }
    if (changed) lanesChanged();
    for (const { lane, count, used } of lanes.values()) if (used) { lane.refresh?.(); count.textContent = lane.count?.() ?? ''; }
    for (const panel of sections.keys()) refreshPanel(panel, true);
    rooms.tidy();
  }

  const add = { command: addCommand, panel: addPanel, lane: addLane };
  for (const [kind, rows] of [['command', registry.commands.all], ['panel', registry.panels.all], ['lane', registry.lanes.all]]) for (const row of rows) add[kind](row);
  registry.onAdd((kind, rows) => { for (const row of rows) add[kind](row); if (kind === 'lane') refresh(); });
  editor.onFilm(refresh);
  return { refresh, tick, syncButtons, placeLanes, usedLanes, get laneIds() { return [...lanes.keys()]; }, command: id => registry.commands.get(id) };
}
