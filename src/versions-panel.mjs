// The versions of a film (film-versions.mjs): a list on the Time page to switch between, name and remove them, and the commands.
import { buttons, note } from './editor-ui.mjs';
import { addVersion, dropVersion, renameVersion, switchVersion, versionIndex, versionsOf, VERSION_NAME_LENGTH } from './film-versions.mjs';

const el = (tag, className, props = {}) => Object.assign(document.createElement(tag), className ? { className } : {}, props);

export function createVersionsPanel({ editor }) {
  const { registry, notify } = editor;
  const film = () => editor.film;
  function add() {
    const change = addVersion(film());
    if (!change) return notify('This take has as many versions as it can hold.');
    editor.edit('New version', change);
    notify(`${change.versions.at(-1).name} is a copy of the film as it was. The one before stays as it is.`);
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
    if (editor.edit(`Remove ${name}`, dropVersion(film(), index))) notify(`Removed ${name}. Ctrl+Z brings it back.`);
  }
  const step = way => { const rows = versionsOf(film()); if (rows.length < 2) return notify('This film has one version. New version makes another.'); go((versionIndex(film()) + way + rows.length) % rows.length); };
  let list, hint;
  registry.panels.add({ id: 'versions', page: 'time', title: 'Versions of this film', order: 70,
    build(host) {
      list = el('ol', 'time-markers film-versions');
      hint = note('Try another cut, camera or look without losing this one. Versions are saved with the take.');
      host.append(list, buttons([{ text: 'New version', command: 'versionNew', title: 'Keeps the film as it is and goes on with a copy' }]), hint);
    },
    refresh() {
      const rows = versionsOf(film()), on = editor.enabled();
      list.hidden = rows.length < 2;
      hint.hidden = rows.length > 1;
      list.replaceChildren(...rows.length < 2 ? [] : rows.map((row, index) => {
        const item = el('li', row.edit ? '' : 'is-on');
        const show = el('button', '', { type: 'button', textContent: row.edit ? 'Show' : 'On', disabled: !on, title: row.edit ? 'Work on this version' : 'This is the version on screen' });
        show.setAttribute('aria-pressed', String(!row.edit));
        show.addEventListener('click', () => go(index));
        const name = el('input', '', { type: 'text', value: row.name, maxLength: VERSION_NAME_LENGTH, spellcheck: false, disabled: !on });
        name.setAttribute('aria-label', 'Version name');
        name.addEventListener('change', () => { if (!editor.edit('Rename version', renameVersion(film(), index, name.value) ?? {})) name.value = row.name; });
        name.addEventListener('keydown', event => { event.stopPropagation(); if (event.code === 'Enter' || event.code === 'Escape') name.blur(); });
        const drop = el('button', 'time-marker-drop', { type: 'button', textContent: '×', title: 'Remove this version', disabled: !on });
        drop.setAttribute('aria-label', `Remove ${row.name}`);
        drop.addEventListener('click', () => remove(index));
        item.append(show, name, drop);
        return item;
      }));
    } });
  registry.commands.add(
    { id: 'versionNew', label: 'New version of this film', group: 'Film', menu: 'edit', section: 'versions', keywords: 'copy duplicate variant alternative cut', run: add },
    { id: 'versionNext', label: 'Next version', group: 'Film', menu: 'edit', section: 'versions', keywords: 'switch compare variant', when: () => Boolean(film().versions), run: () => step(1) },
  );
}
