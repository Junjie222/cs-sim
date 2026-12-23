// The right-click menu, in the look of the editor's own menus. One at a time; a click elsewhere, Esc or a choice closes it.

let menu = null;
const button = item => {
  const el = Object.assign(document.createElement('button'), { type: 'button', className: 'ed-menu-item', textContent: item.label, disabled: Boolean(item.disabled) });
  el.setAttribute('role', item.checked === undefined ? 'menuitem' : 'menuitemcheckbox');
  if (item.checked !== undefined) el.setAttribute('aria-checked', String(Boolean(item.checked)));
  if (item.key) el.append(Object.assign(document.createElement('kbd'), { textContent: item.key }));
  el.addEventListener('click', event => {
    event.stopPropagation();
    menu.hidePopover();
    item.run();
  });
  return el;
};

/**
 * Opens a menu at a point of the window. `items`: { label, run, key, disabled, checked }, or null for a line between groups; groups that
 * turn out empty leave no line behind.
 */
export function openContextMenu(x, y, items) {
  if (!menu) {
    menu = Object.assign(document.createElement('div'), { id: 'ed-context-menu', className: 'ed-menu ed-context' });
    menu.setAttribute('popover', 'auto');
    menu.setAttribute('role', 'menu');
    menu.addEventListener('contextmenu', event => event.preventDefault());
    menu.addEventListener('keydown', event => {
      const step = event.code === 'ArrowDown' ? 1 : event.code === 'ArrowUp' ? -1 : 0;
      if (!step) return;
      event.preventDefault();
      event.stopPropagation();
      const rows = [...menu.querySelectorAll('.ed-menu-item:not(:disabled)')];
      rows[(rows.indexOf(document.activeElement) + step + rows.length) % rows.length]?.focus();
    });
    document.querySelector('.topbar').append(menu);
  }
  if (menu.matches(':popover-open')) menu.hidePopover();
  const rows = [];
  for (const item of items) {
    if (item) rows.push(button(item));
    else if (rows.length && rows.at(-1).tagName !== 'HR') rows.push(document.createElement('hr'));
  }
  while (rows.at(-1)?.tagName === 'HR') rows.pop();
  if (!rows.length) return;
  menu.replaceChildren(...rows);
  menu.style.left = menu.style.top = '0px';
  menu.showPopover();
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${Math.round(Math.max(4, Math.min(x, window.innerWidth - width - 4)))}px`;
  menu.style.top = `${Math.round(y + height + 4 > window.innerHeight ? Math.max(4, y - height) : y)}px`;
}
