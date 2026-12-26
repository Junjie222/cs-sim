// Where a feature of the replay editor puts itself: commands (keys, menus and the action search), lanes on the timeline and sections
// of the properties panel. A feature registers what it has and the editor's frame (editor-shell.mjs) builds and refreshes it,
// so a new feature needs no line in the shell, the page or the keymap.
//
//   const { registry } = editor;                       // the replay editor's
//   registry.commands.add({ id: 'timeFreeze', label: 'Freeze here', group: 'Time', keys: ['KeyF'], menu: 'time', keywords: 'pause hold',
//     run: ({ shift, repeat }) => {}, when: () => true, checked: () => false, repeat: false });
//   registry.lanes.add({ id: 'time', label: 'Speed', tape: '#e0a83c', shown: film => Boolean(film.time), build(host, editor) {}, refresh() {}, count: () => '',
//     keys });                                         // keys: the lane's part in the selection (film-selection.mjs)
//                                                    // menu(t) => [{ label, run }]: more for the right-click menu of a key
//   registry.panels.add({ id: 'speed', page: 'time', title: 'Speed here', build(host, editor) {}, refresh() {} });
//                                                    // editor-rooms.mjs says in which fold of which tab a section goes; `page` is
//                                                    // only for one that is not in its table
//
// Ids are used once; adding one twice throws. `refresh` runs after an edit, an undo or another take, never per frame.

function createList(kind, changed, check = () => {}) {
  const rows = [];
  return {
    add(...added) {
      for (const row of added) {
        if (!row?.id || !/^[a-z][\w-]*$/i.test(row.id)) throw new Error(`A ${kind} needs an id.`);
        if (rows.some(other => other.id === row.id)) throw new Error(`The ${kind} "${row.id}" is already registered.`);
        check(row);
        rows.push(row);
      }
      changed(kind, added);
    },
    get: id => rows.find(row => row.id === id),
    /** In `order` (100 when a row does not say), then as they were added. */
    get all() { return rows.map((row, index) => ({ row, index })).sort((a, b) => (a.row.order ?? 100) - (b.row.order ?? 100) || a.index - b.index).map(entry => entry.row); },
  };
}

export function createEditorRegistry({ keyboard, keymap }) {
  const listeners = new Set();
  const changed = (kind, rows) => { for (const listener of listeners) listener(kind, rows); };
  const commands = createList('command', (kind, rows) => {
    for (const command of rows) {
      // A command that cannot run now does nothing from its key either; its menu item is dimmed.
      const run = held => { if (command.when?.() !== false) command.run(held); };
      keyboard.handle({ [command.id]: run }, { repeat: Boolean(command.repeat) });
    }
    // Every command shows in Settings > Keys, so one without a key can be given one.
    keymap.extend(rows.map(({ id, label, group = 'Playback', keys = [] }) => ({ id, label, group, keys })));
    changed(kind, rows);
  }, command => { if (typeof command.run !== 'function' || !command.label) throw new Error(`The command "${command.id}" needs a label and run().`); });
  return {
    commands,
    lanes: createList('lane', changed),
    panels: createList('panel', changed, panel => { if (!panel.page) throw new Error(`The panel "${panel.id}" needs a page.`); }),
    /** Calls `listener(kind, rows)` for everything added from now on. */
    onAdd(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}
