// The versions of a film (film-versions.mjs): a list on the Time page to switch between, name and remove them, and the commands.
import { buttons, note } from './editor-ui.mjs';
import { addVersion, dropVersion, renameVersion, switchVersion, versionIndex, versionsOf, VERSION_LIMIT, VERSION_NAME_LENGTH } from './film-versions.mjs';

const el = (tag, className, props = {}) => Object.assign(document.createElement(tag), className ? { className } : {}, props);

export function createVersionsPanel({ editor }) {
  const { registry, notify } = editor;
  const film = () => editor.film;
  function add() {
    const change = addVersion(film());
    if (!change) return notify(`Version limit reached (${VERSION_LIMIT}).`);
    editor.edit('New version', change);
    notify(`${change.versions.at(-1).name} added.`);
  }
  function go(index) {
    const change = switchVersion(film(), index);
    if (!change) return;
    const { name } = versionsOf(film())[index];
    editor.edit(`Switch to ${name}`, change);
    // A version without a path has nothing to show through the film's camera.
    if (editor.mode === 'path' && !editor.cineReady) editor.setMode('pov');
    notify(`${name}.`);
  }
  function remove(index) {
    const { name } = versionsOf(film())[index];
    if (editor.edit(`Remove ${name}`, dropVersion(film(), index))) notify(`Removed ${name}.`);
  }
  const step = way => { const rows = versionsOf(film()); if (rows.length < 2) return notify('There is only one version.'); go((versionIndex(film()) + way + rows.length) % rows.length); };
  let list, hint;
  registry.panels.add({ id: 'versions', page: 'time', title: 'Versions', order: 70,
    build(host) {
      list = el('ol', 'time-markers film-versions');
      hint = note('');
      host.append(list, buttons([{ text: 'New version', command: 'versionNew', title: 'Continue with a copy; the current version is kept' }]), hint);
    },
    refresh() {
      const rows = versionsOf(film()), on = editor.enabled();
      list.hidden = rows.length < 2;
      hint.hidden = rows.length > 1;
      list.replaceChildren(...rows.length < 2 ? [] : rows.map((row, index) => {
        const item = el('li', row.edit ? '' : 'is-on');
        const show = el('button', '', { type: 'button', textContent: row.edit ? 'Open' : 'Current', disabled: !on, title: row.edit ? 'Open this version' : 'Current version' });
        show.setAttribute('aria-pressed', String(!row.edit));
        show.addEventListener('click', () => go(index));
        const name = el('input', '', { type: 'text', value: row.name, maxLength: VERSION_NAME_LENGTH, spellcheck: false, disabled: !on });
        name.setAttribute('aria-label', 'Version name');
        name.addEventListener('change', () => { if (!editor.edit('Rename version', renameVersion(film(), index, name.value) ?? {})) name.value = row.name; });
        name.addEventListener('keydown', event => { event.stopPropagation(); if (event.code === 'Enter' || event.code === 'Escape') name.blur(); });
        const drop = el('button', 'time-marker-drop', { type: 'button', textContent: '×', title: 'Remove version', disabled: !on });
        drop.setAttribute('aria-label', `Remove ${row.name}`);
        drop.addEventListener('click', () => remove(index));
        item.append(show, name, drop);
        return item;
      }));
    } });
  registry.commands.add(
    { id: 'versionNew', label: 'New version', group: 'Versions', menu: 'edit', section: 'versions', keywords: 'copy duplicate variant alternative cut', run: add },
    { id: 'versionNext', label: 'Next version', group: 'Versions', menu: 'edit', section: 'versions', keywords: 'switch compare variant', when: () => Boolean(film().versions), run: () => step(1) },
  );
}
