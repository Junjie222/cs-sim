// The undo history as a list: every edit by its name, the newest first, with a click to go back to any of them. What was undone stays
// in it, dimmed, until the next edit takes its place.

/** The rows from the newest to the start: { label, count, state: 'now' | 'done' | 'undone' }. `count` is how many steps are done there. */
export function historyRows(steps) {
  const done = steps.filter(step => step.done).length;
  const rows = steps.map(({ label }, index) => ({ label, count: index + 1, state: index + 1 === done ? 'now' : index < done ? 'done' : 'undone' }));
  return [...rows.reverse(), { label: 'As it was opened', count: 0, state: done === 0 ? 'now' : 'done' }];
}

export function createHistoryList({ $, editor }) {
  const menu = Object.assign(document.createElement('div'), { id: 'ed-history', className: 'ed-menu ed-history' });
  menu.setAttribute('popover', 'auto');
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'History');
  document.querySelector('.topbar').append(menu);
  const isOpen = () => menu.matches(':popover-open');
  function draw() {
    menu.replaceChildren(...historyRows(editor.steps).map(({ label, count, state }) => {
      const row = Object.assign(document.createElement('button'), { type: 'button', className: `ed-menu-item is-${state}`, textContent: label });
      row.setAttribute('role', 'menuitemradio');
      row.setAttribute('aria-checked', String(state === 'now'));
      // It stays open, so steps can be compared by clicking through them.
      row.addEventListener('click', event => { event.stopPropagation(); editor.goToStep(count); });
      return row;
    }));
  }
  function open() {
    draw();
    if (!isOpen()) menu.showPopover();
    const at = $('ed-undo').getBoundingClientRect();
    menu.style.top = `${Math.round(at.bottom + 6)}px`;
    menu.style.left = `${Math.round(Math.max(4, Math.min(at.left, window.innerWidth - menu.offsetWidth - 6)))}px`;
    menu.querySelector('[aria-checked=true]')?.scrollIntoView({ block: 'nearest' });
  }
  editor.registry.commands.add({ id: 'historyList', label: 'History…', group: 'Edit', keys: ['Backslash'], menu: 'edit', section: 'history', keywords: 'undo list steps',
    run: () => isOpen() ? menu.hidePopover() : open(), when: editor.enabled });
  // The buttons themselves are dimmed at either end of the history, and a disabled button hears nothing: its group does.
  $('ed-undo').parentElement.addEventListener('contextmenu', event => { event.preventDefault(); if (editor.enabled()) open(); });
  editor.onFilm(() => { if (isOpen()) draw(); });
}
