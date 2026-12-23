// The render list: films waiting to be rendered, each as it was when it was added, with its own part and settings. They are rendered
// one after the other as files of their own, or as one video. A film belongs to a take, and several takes can be on the list: rendering
// one puts it on, and the film that was open comes back afterwards with its history (app.mjs showFilm). The list is kept for the next start
// of the app (render-rows.mjs); a row then finds its take again when it is needed.
import { buttons, note, select } from './editor-ui.mjs';
import { EXPORT_FORMATS, frameCount } from './export-spec.mjs';
import { JOINT_ORDER, JOINTS, jointOf, packRows, readRows, RENDER_LIST_LIMIT } from './render-rows.mjs';

const STORE = 'strafe-render-list';
const el = (tag, className, props = {}) => Object.assign(document.createElement(tag), className ? { className } : {}, props);
export const moveRow = (rows, index, by) => {
  const to = index + by;
  if (to < 0 || to >= rows.length) return rows;
  const next = rows.slice();
  next.splice(to, 0, ...next.splice(index, 1));
  return next;
};
/** Film seconds a row covers as seconds of video. */
export const rowSeconds = ({ span, settings }) => (span.end - span.start) / settings.speed;
export const rowText = (row, clock) => `${clock(rowSeconds(row))} · ${row.settings.width}×${row.settings.height} · ${row.settings.fps} fps · ${EXPORT_FORMATS[row.settings.format]}`;

/**
 * Renders `rows` as files of their own. `render(row, options)` renders one and answers its { saved }; one that fails is left out and the
 * others go on. Answers { saved: [names], failed: [{ row, error }] }; a cancel ends it there and `canceled` is true.
 */
export async function renderEach(rows, { render, signal, progress = () => {} }) {
  const saved = [], failed = [], done = [];
  for (const [index, row] of rows.entries()) {
    try {
      saved.push((await render(row, { progress: state => progress({ ...state, clip: index + 1, clips: rows.length }) })).saved);
      done.push(row);
    } catch (error) {
      if (signal.aborted) return { saved, failed, done, canceled: true };
      failed.push({ row, error });
    }
  }
  return { saved, failed, done, canceled: false };
}

/**
 * `host`: capture(clip) answers the film on screen, or the `clip` of it ({ name, time }), as a row ({ name, take, ref, edit, span, settings,
 * camera }) or a reason it cannot be rendered as text, keep(row) sees to it that its take is on disk, settings() the page's, clock,
 * blocked(row) why a row cannot run or null, find(refs) which of the takes are still there ([true]), renderEach(rows) and
 * renderOne(rows, joint), open(row) puts its film on to work on.
 */
export function createRenderList({ $, editor, host, store = globalThis.localStorage }) {
  const { registry, notify } = editor;
  let rows = [], joint = '0';
  let list, hint, actions, between, total;
  let nextId = 1;
  // Rows whose take was looked for and is not there; looked for once the list is first seen, and again when something is done with it.
  let gone = new Set(), looked = false;
  try {
    const kept = readRows(store?.getItem(STORE));
    joint = kept.joint;
    rows = kept.rows.map(row => ({ ...row, id: nextId++ }));
  } catch { /* storage is off */ }
  let told = false;
  function keep() {
    try { if (rows.length) store?.setItem(STORE, packRows(rows, joint)); else store?.removeItem(STORE); told = false; } catch {
      if (!told) notify('The render list is too large to keep for the next start. It works until you close the app.');
      told = true;
    }
  }
  const change = next => { rows = next; keep(); refresh(); };
  async function look() {
    looked = true;
    const away = rows.filter(row => !row.take);
    const there = away.length ? await host.find(away.map(row => row.ref)).catch(() => away.map(() => true)) : [];
    gone = new Set(away.filter((_, i) => !there[i]).map(row => row.id));
    refresh();
  }
  /** Puts the film, or a `clip` of it ({ name, time }), on the list. */
  function add(clip) {
    if (!editor.enabled()) return;
    if (rows.length >= RENDER_LIST_LIMIT) return notify('The render list is full.');
    const row = host.capture(clip);
    if (typeof row === 'string') return notify(row);
    change([...rows, { ...row, id: nextId++ }]);
    void host.keep(row);
    notify(clip ? `${row.name} is on the render list. Render it from Export, More.` : `${row.name} is on the render list as it is now. Later changes to the film do not reach it.`);
  }
  const busy = () => !editor.enabled();
  async function each() {
    if (!rows.length || busy()) return;
    await look();
    const done = await host.renderEach(rows);
    // What was saved is off the list, so a second press goes on with the rest.
    if (done) change(rows.filter(row => !done.includes(row)));
  }
  async function one() {
    if (!rows.length || busy()) return;
    await look();
    const missing = rows.find(row => gone.has(row.id));
    if (missing) return notify(`The take of ${missing.name} is gone. Take it off the list first.`);
    void host.renderOne(rows, jointOf(joint));
  }
  async function open(row) {
    if (busy()) return;
    await look();
    if (gone.has(row.id)) return notify(`The take of ${row.name} is gone.`);
    await host.open(row);
  }
  function refresh() {
    if (!list) return;
    if (!looked && rows.length) void look();
    const on = editor.enabled();
    list.hidden = actions.hidden = !rows.length;
    between.el.hidden = total.hidden = rows.length < 2;
    hint.hidden = rows.length > 0;
    actions.children[1].hidden = rows.length < 2;
    for (const button of actions.children) button.disabled = !on;
    const { fps, width, height, format } = host.settings();
    const seconds = rows.reduce((sum, row) => sum + frameCount((row.span.end - row.span.start) / host.settings().speed, fps) / fps, 0);
    total.textContent = `As one video: ${host.clock(seconds)} at ${width}×${height}, ${fps} fps, ${EXPORT_FORMATS[format]}, as the page is set now.`;
    between.set(joint);
    list.replaceChildren(...rows.map((row, index) => {
      const item = el('li');
      const name = el('input', '', { type: 'text', value: row.name, maxLength: 40, spellcheck: false, disabled: !on });
      name.setAttribute('aria-label', 'Name');
      name.addEventListener('change', () => { const text = name.value.trim(); if (text) change(rows.map(other => other.id === row.id ? { ...other, name: text } : other)); else name.value = row.name; });
      name.addEventListener('keydown', event => { event.stopPropagation(); if (event.code === 'Enter' || event.code === 'Escape') name.blur(); });
      const button = (text, title, run, off = false) => {
        const node = el('button', 'time-marker-drop', { type: 'button', textContent: text, title, disabled: !on || off });
        node.setAttribute('aria-label', `${title}: ${row.name}`);
        node.addEventListener('click', run);
        return node;
      };
      const lost = gone.has(row.id), reason = lost ? 'Its take is gone' : host.blocked(row);
      const back = button('Open', 'Put this film on to go on with it', () => void open(row), lost);
      back.className = 'render-list-open';
      item.append(name, el('small', reason ? 'export-blocked' : '', { textContent: reason ?? rowText(row, host.clock) }), back, button('↑', 'Earlier', () => change(moveRow(rows, index, -1)), !index), button('↓', 'Later', () => change(moveRow(rows, index, 1)), index === rows.length - 1),
        button('×', 'Take off the list', () => change(rows.filter(other => other.id !== row.id))));
      return item;
    }));
  }
  registry.panels.add({ id: 'renderList', page: 'export', title: 'Render list', order: 80,
    build(host) {
      list = el('ol', 'time-markers render-list');
      hint = note('Collect films, also of other takes, and render them in one go or as one video. The list is still here the next time you start.');
      actions = buttons([{ text: 'Render each', title: 'Every film on the list becomes a file of its own, with the settings it was added with', run: () => void each() },
        { text: 'Render as one', title: 'The films play one after the other in one video, with the settings on this page', run: () => void one() }]);
      between = select({ label: 'Between films', options: JOINT_ORDER.map(id => [id, JOINTS[id].name]), change: value => { joint = value; keep(); } });
      total = note('');
      host.append(list, buttons([{ text: 'Add this film', command: 'renderListAdd', title: 'Puts the film on the list as it is now, with the range and settings of this page' }]), between.el, total, actions, hint);
    }, refresh });
  registry.commands.add(
    { id: 'renderListAdd', label: 'Add to the render list', group: 'Export', menu: 'file', section: 'export', keywords: 'queue batch sequence montage several takes', run: () => add(), when: editor.enabled },
    { id: 'renderListEach', label: 'Render the list', group: 'Export', menu: 'file', section: 'export', keywords: 'queue batch all', run: () => void each(), when: () => rows.length > 0 && editor.enabled() },
    { id: 'renderListOne', label: 'Render the list as one video', group: 'Export', menu: 'file', section: 'export', keywords: 'sequence montage combine join takes', run: () => void one(), when: () => rows.length > 1 && editor.enabled() },
  );
  return { refresh, add, get rows() { return rows; } };
}
