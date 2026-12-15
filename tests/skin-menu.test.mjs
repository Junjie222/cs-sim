import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createSkinMenu } from '../src/skin-menu.mjs';

// The menu only calls document.createElement and guarded listeners, so the same small
// element stub as tests/glove-picker.test.mjs can inspect the whole tree.
function createDocumentStub({ csp = '' } = {}) {
  const listeners = new Map();
  const doc = {
    activeElement: null,
    body: null,
    adoptedStyleSheets: [],
    querySelectorAll(selector) {
      if (!csp || selector !== 'meta[http-equiv]') return [];
      return [{
        getAttribute(name) {
          if (name === 'http-equiv') return 'Content-Security-Policy';
          if (name === 'content') return csp;
          return null;
        },
      }];
    },
    createElement(tagName) {
      const attributes = new Map();
      const element = {
        tagName: String(tagName).toUpperCase(),
        className: '',
        textContent: '',
        children: [],
        parentNode: null,
        style: {},
        tabIndex: 0,
        type: '',
        title: '',
        src: '',
        hidden: false,
        focused: false,
        setAttribute(name, value) {
          attributes.set(name, String(value));
        },
        getAttribute(name) {
          return attributes.has(name) ? attributes.get(name) : null;
        },
        hasAttribute(name) {
          return attributes.has(name);
        },
        append(...nodes) {
          for (const node of nodes) {
            if (node.parentNode) {
              const siblings = node.parentNode.children;
              const index = siblings.indexOf(node);
              if (index >= 0) siblings.splice(index, 1);
            }
            node.parentNode = element;
            element.children.push(node);
          }
        },
        replaceChildren(...nodes) {
          for (const child of [...element.children]) child.parentNode = null;
          element.children = [];
          element.append(...nodes);
        },
        remove() {
          if (!element.parentNode) return;
          const index = element.parentNode.children.indexOf(element);
          if (index >= 0) element.parentNode.children.splice(index, 1);
          element.parentNode = null;
        },
        focus() {
          if (doc.activeElement && doc.activeElement !== element) doc.activeElement.focused = false;
          doc.activeElement = element;
          element.focused = true;
        },
        blur() {
          if (doc.activeElement === element) doc.activeElement = null;
          element.focused = false;
        },
      };
      return element;
    },
    addEventListener(type, handler, capture) {
      const key = `${type}:${capture}`;
      if (!listeners.has(key)) listeners.set(key, []);
      listeners.get(key).push(handler);
    },
    removeEventListener(type, handler, capture) {
      const list = listeners.get(`${type}:${capture}`) ?? [];
      const index = list.indexOf(handler);
      if (index >= 0) list.splice(index, 1);
    },
    dispatch(type, event) {
      for (const handler of listeners.get(`${type}:true`) ?? []) handler(event);
    },
  };
  doc.body = doc.createElement('body');
  return { doc, listeners };
}

const originalDocument = globalThis.document;
const { doc, listeners } = createDocumentStub();
globalThis.document = doc;
after(() => {
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
});

function descendants(element) {
  const found = [];
  for (const child of element.children) found.push(child, ...descendants(child));
  return found;
}

function byClass(element, className) {
  return descendants(element).filter(node => node.className.split(/\s+/).includes(className));
}

function keyEvent(key, extra = {}) {
  return {
    key,
    preventDefaultCount: 0,
    stopPropagationCount: 0,
    preventDefault() { this.preventDefaultCount += 1; },
    stopPropagation() { this.stopPropagationCount += 1; },
    ...extra,
  };
}

function focusedElement() {
  return doc.activeElement;
}

const finishes = [
  {
    id: '836',
    name: 'Aztec',
    swatchUrl: 'assets/finishes/836/swatch.png',
  },
  {
    id: 959,
    name: 'Anubis',
    swatchUrl: 'assets/finishes/959/swatch.png',
  },
  {
    id: '524',
    name: 'Supercharged',
    color: '#d4a24a',
  },
];

test('adopts a constructable sheet when CSP refuses inline style elements', () => {
  const previousDocument = globalThis.document;
  const previousStylesheet = globalThis.CSSStyleSheet;
  let sheet = null;
  class Sheet {
    replaceSync(text) {
      this.cssText = text;
    }
  }
  const { doc: cspDocument } = createDocumentStub({
    csp: "default-src 'none'; script-src 'self'; style-src 'self'",
  });
  globalThis.document = cspDocument;
  globalThis.CSSStyleSheet = Sheet;
  try {
    const menu = createSkinMenu();
    const styles = descendants(menu.element).filter(node => node.tagName === 'STYLE');
    sheet = cspDocument.adoptedStyleSheets[0];

    assert.equal(styles.length, 0);
    assert.equal(cspDocument.adoptedStyleSheets.length, 1);
    assert.ok(sheet instanceof Sheet);
    assert.ok(sheet.cssText.includes('.skin-menu {'));
    assert.ok(sheet.cssText.includes('.skin-menu-swatch[aria-selected="true"]'));
    assert.ok(sheet.cssText.includes('.skin-menu:focus'));
    assert.ok(sheet.cssText.includes('.skin-menu-default-card'));
    assert.ok(sheet.cssText.includes('.skin-menu-default-word'));
    assert.ok(sheet.cssText.includes('text-transform: uppercase'));
  } finally {
    globalThis.document = previousDocument;
    if (previousStylesheet === undefined) delete globalThis.CSSStyleSheet;
    else globalThis.CSSStyleSheet = previousStylesheet;
  }
});

test('builds a hidden full-screen dialog with its own scoped style sheet', () => {
  const menu = createSkinMenu();
  const other = createSkinMenu();
  const root = menu.element;
  const styles = descendants(root).filter(node => node.tagName === 'STYLE');
  const title = byClass(root, 'skin-menu-title')[0];
  const grid = byClass(root, 'skin-menu-grid')[0];

  assert.equal(root.className, 'skin-menu');
  assert.equal(root.hidden, true);
  assert.equal(root.getAttribute('role'), 'dialog');
  assert.equal(root.getAttribute('aria-modal'), 'true');
  assert.equal(root.getAttribute('aria-labelledby'), title.id);
  assert.equal(root.getAttribute('aria-label'), null, 'the dialog is named only by aria-labelledby');
  assert.equal(root.tabIndex, -1, 'the dialog container can take focus as a trap fallback');
  assert.notEqual(root.getAttribute('aria-labelledby'), other.element.getAttribute('aria-labelledby'));
  assert.equal(grid.getAttribute('role'), 'listbox');
  assert.equal(grid.getAttribute('aria-label'), 'Weapon finishes');
  assert.equal(styles.length, 1);
  assert.equal(styles[0].getAttribute('data-skin-menu'), '');
  assert.ok(styles[0].textContent.includes('.skin-menu {'));
  assert.ok(styles[0].textContent.includes('.skin-menu-grid {'));
  assert.ok(styles[0].textContent.includes('.skin-menu .skin-menu-swatch[aria-selected="true"]'));
  assert.ok(!/(^|\n)\s*(?:body|html|:root)\s*\{/m.test(styles[0].textContent));
});

test('open renders the weapon header and a selected finish grid', t => {
  const menu = createSkinMenu();
  t.after(() => menu.close());
  menu.open({ weaponName: 'AK-47', finishes, selectedId: 836 });

  const root = menu.element;
  const buttons = byClass(root, 'skin-menu-swatch');
  const images = byClass(root, 'skin-menu-swatch-image');
  const fallbacks = byClass(root, 'skin-menu-swatch-fallback');
  const title = byClass(root, 'skin-menu-title')[0];
  const grid = byClass(root, 'skin-menu-grid')[0];

  assert.equal(root.hidden, false);
  assert.equal(root.getAttribute('data-empty'), 'false');
  assert.equal(root.getAttribute('data-weapon'), 'AK-47');
  assert.equal(root.getAttribute('aria-label'), null);
  assert.equal(root.getAttribute('aria-labelledby'), title.id);
  assert.equal(title.textContent, 'AK-47');
  assert.equal(grid.getAttribute('role'), 'listbox');
  assert.equal(grid.getAttribute('aria-label'), 'AK-47 finishes');
  assert.equal(byClass(root, 'skin-menu-count')[0].textContent, '3 finishes');
  assert.equal(grid.hidden, false);
  assert.equal(byClass(root, 'skin-menu-empty')[0].hidden, true);
  assert.deepEqual(buttons.map(button => button.getAttribute('role')), ['option', 'option', 'option']);
  assert.deepEqual(buttons.map(button => button.getAttribute('aria-selected')), ['true', 'false', 'false']);
  assert.deepEqual(buttons.map(button => button.tabIndex), [0, -1, -1], 'only the selected swatch is a tab stop');
  assert.deepEqual(buttons.map(button => button.getAttribute('data-finish-id')), ['836', '959', '524']);
  assert.equal(buttons[0].className, 'skin-menu-swatch is-selected');
  assert.equal(images.length, 2);
  assert.equal(images[0].src, 'assets/finishes/836/swatch.png');
  assert.equal(images[0].getAttribute('src'), 'assets/finishes/836/swatch.png');
  assert.equal(fallbacks[2].textContent, 'No preview');
  assert.equal(byClass(root, 'skin-menu-swatch-frame')[2].style['--skin-menu-swatch-color'], '#d4a24a');
});

test('clicking a swatch reports the finish, its id and index and moves the ring', t => {
  const picks = [];
  const menu = createSkinMenu({ onPick: (...args) => picks.push(args) });
  t.after(() => menu.close());
  menu.open({ weaponName: 'AK-47', finishes, selectedId: '836' });

  const buttons = byClass(menu.element, 'skin-menu-swatch');
  buttons[2].onclick();

  assert.equal(picks.length, 1);
  assert.equal(picks[0][0], finishes[2]);
  assert.equal(picks[0][1], '524');
  assert.equal(picks[0][2], 2);
  assert.deepEqual(buttons.map(button => button.getAttribute('aria-selected')), ['false', 'false', 'true']);
  assert.deepEqual(buttons.map(button => button.tabIndex), [-1, -1, 0], 'the picked swatch takes the roving stop');
  assert.equal(buttons[2].className, 'skin-menu-swatch is-selected');
});

test('a stock-only slot shows the CS2 empty state instead of a lone placeholder tile', t => {
  const menu = createSkinMenu();
  t.after(() => menu.close());
  menu.open({
    weaponName: 'Knives',
    finishes: [{ id: 'stock', name: 'Karambit', kind: 'stock' }],
    selectedId: 'stock',
  });

  const root = menu.element;
  assert.equal(root.getAttribute('data-empty'), 'true');
  assert.equal(byClass(root, 'skin-menu-swatch').length, 0);
  assert.equal(byClass(root, 'skin-menu-grid')[0].hidden, true);
  assert.equal(byClass(root, 'skin-menu-empty')[0].hidden, false);
  assert.equal(byClass(root, 'skin-menu-count')[0].hidden, true);
  assert.equal(
    byClass(root, 'skin-menu-empty-title')[0].textContent,
    'No CS2 finishes extracted for this weapon yet.',
  );
  assert.match(byClass(root, 'skin-menu-empty-note')[0].textContent, /once they are decoded/);

  // The same rule applies to a bare `id: 'stock'` record from a permissive caller.
  menu.open({ weaponName: 'Knives', finishes: [{ id: 'stock', name: 'Karambit' }], selectedId: 'stock' });
  assert.equal(byClass(root, 'skin-menu-swatch').length, 0);
  assert.equal(byClass(root, 'skin-menu-grid')[0].hidden, true);
  assert.equal(
    byClass(root, 'skin-menu-empty-title')[0].textContent,
    'No CS2 finishes extracted for this weapon yet.',
  );

  // An icon only decorates the Default tile; a stock-only slot still shows the empty state.
  menu.open({
    weaponName: 'Knives',
    finishes: [{ id: 'stock', name: 'Karambit', kind: 'stock', iconUrl: 'assets/weapon-icons/33.svg' }],
    selectedId: 'stock',
  });
  assert.equal(root.getAttribute('data-empty'), 'true');
  assert.equal(byClass(root, 'skin-menu-swatch').length, 0);
  assert.equal(byClass(root, 'skin-menu-grid')[0].hidden, true);
  assert.equal(byClass(root, 'skin-menu-empty')[0].hidden, false);
  assert.equal(byClass(root, 'skin-menu-count')[0].hidden, true);
  assert.equal(byClass(root, 'skin-menu-count')[0].textContent, '');
});

test('grid images prefer the 256px previewUrl and fall back to swatchUrl then colorUrl', t => {
  const menu = createSkinMenu();
  t.after(() => menu.close());
  menu.open({
    weaponName: 'AK-47',
    finishes: [
      {
        id: '1',
        name: 'Preview wins',
        previewUrl: 'assets/finishes/1/preview.png',
        swatchUrl: 'assets/finishes/1/swatch.png',
        colorUrl: 'assets/finishes/1/color.png',
      },
      {
        id: '2',
        name: 'Preview beats image alias',
        image: 'assets/finishes/2/swatch.png',
        previewUrl: 'assets/finishes/2/preview.png',
      },
      {
        id: '3',
        name: 'Blank preview falls back to swatch',
        previewUrl: '   ',
        swatchUrl: 'assets/finishes/3/swatch.png',
        colorUrl: 'assets/finishes/3/color.png',
      },
      {
        id: '4',
        name: 'Color fallback',
        colorUrl: 'assets/finishes/4/color.png',
      },
    ],
    selectedId: '1',
  });

  const root = menu.element;
  const images = byClass(root, 'skin-menu-swatch-image');
  assert.deepEqual(images.map(image => image.src), [
    'assets/finishes/1/preview.png',
    'assets/finishes/2/preview.png',
    'assets/finishes/3/swatch.png',
    'assets/finishes/4/color.png',
  ]);
  assert.deepEqual(images.map(image => image.getAttribute('src')), [
    'assets/finishes/1/preview.png',
    'assets/finishes/2/preview.png',
    'assets/finishes/3/swatch.png',
    'assets/finishes/4/color.png',
  ]);
  assert.equal(byClass(root, 'skin-menu-count')[0].textContent, '4 finishes');

  // A broken preview still restores the No preview label.
  images[0].onerror();
  assert.equal(byClass(root, 'skin-menu-swatch-fallback')[0].textContent, 'No preview');
});

test('mixed stock and finish lists render the stock entry as a designed Default tile', t => {
  const picks = [];
  const menu = createSkinMenu({ onPick: (...args) => picks.push(args) });
  t.after(() => menu.close());
  const entries = [
    { id: 'stock', name: 'Vandal', kind: 'stock' },
    { id: 'prime', name: 'Prime Vandal', swatchUrl: 'assets/skins/prime.png', kind: 'prepared' },
    { id: '836', name: 'Aztec', swatchUrl: 'assets/finishes/836/swatch.png', kind: 'finish' },
  ];
  menu.open({ weaponName: 'Vandal', finishes: entries, selectedId: 'stock' });

  const root = menu.element;
  const buttons = byClass(root, 'skin-menu-swatch');
  const frames = byClass(root, 'skin-menu-swatch-frame');
  const labels = byClass(root, 'skin-menu-swatch-name');
  const cards = byClass(root, 'skin-menu-default-card');
  assert.equal(root.getAttribute('data-empty'), 'false');
  assert.equal(byClass(root, 'skin-menu-empty')[0].hidden, true);
  assert.equal(byClass(root, 'skin-menu-count')[0].hidden, false);
  assert.equal(byClass(root, 'skin-menu-count')[0].textContent, '2 finishes · Default');
  assert.deepEqual(
    buttons.map(button => button.getAttribute('data-finish-id')),
    ['stock', 'prime', '836'],
  );
  assert.deepEqual(
    buttons.map(button => button.getAttribute('aria-selected')),
    ['true', 'false', 'false'],
  );
  assert.deepEqual(buttons.map(button => button.tabIndex), [0, -1, -1]);
  assert.equal(buttons[0].getAttribute('data-default'), 'true');
  assert.equal(buttons[0].title, 'Default');
  assert.equal(buttons[0].className, 'skin-menu-swatch is-default is-selected');
  assert.deepEqual(labels.map(label => label.textContent), ['Default', 'Prime Vandal', 'Aztec']);
  assert.equal(cards.length, 1);
  assert.equal(byClass(cards[0], 'skin-menu-default-word')[0].textContent, 'Default');
  assert.equal(byClass(frames[0], 'skin-menu-swatch-fallback').length, 0);
  assert.equal(byClass(frames[0], 'skin-menu-swatch-image').length, 0);
  assert.equal(
    byClass(root, 'skin-menu-swatch-fallback').filter(node => node.textContent === 'No preview').length,
    0,
    'the Default tile never renders as a blank No preview box',
  );
  assert.equal(focusedElement(), buttons[0], 'the selected Default tile takes open focus');

  // Clicking Default still reports the stock entry, its id and its list index.
  buttons[0].onclick();
  assert.equal(picks.length, 1);
  assert.equal(picks[0][0], entries[0]);
  assert.equal(picks[0][1], 'stock');
  assert.equal(picks[0][2], 0);

  // Roving arrow navigation treats the Default tile as a normal stop without picking.
  buttons[0].onkeydown(keyEvent('ArrowRight'));
  assert.equal(focusedElement(), buttons[1]);
  assert.deepEqual(buttons.map(button => button.tabIndex), [-1, 0, -1]);
  assert.equal(picks.length, 1);

  // One finish beside Default uses the singular header label.
  menu.open({
    weaponName: 'Vandal',
    finishes: [
      { id: 'stock', name: 'Vandal', kind: 'stock' },
      { id: '836', name: 'Aztec', swatchUrl: 'assets/finishes/836/swatch.png', kind: 'finish' },
    ],
    selectedId: '836',
  });
  assert.equal(byClass(root, 'skin-menu-count')[0].textContent, '1 finish · Default');
  assert.equal(byClass(root, 'skin-menu-swatch')[0].getAttribute('data-default'), 'true');
  assert.deepEqual(
    byClass(root, 'skin-menu-swatch')[0].className.split(/\s+/),
    ['skin-menu-swatch', 'is-default'],
  );
});

test('a stock entry with iconUrl shows the silhouette inside the designed Default tile', t => {
  const menu = createSkinMenu();
  t.after(() => menu.close());
  const entries = [
    { id: 'stock', name: 'AK-47', kind: 'stock', iconUrl: 'assets/weapon-icons/0.svg' },
    {
      id: '836',
      name: 'Aztec',
      previewUrl: 'assets/finishes/836/preview.png',
      swatchUrl: 'assets/finishes/836/swatch.png',
    },
  ];
  menu.open({ weaponName: 'AK-47', finishes: entries, selectedId: '836' });

  const root = menu.element;
  const buttons = byClass(root, 'skin-menu-swatch');
  const cards = byClass(root, 'skin-menu-default-card');
  const icons = byClass(root, 'skin-menu-default-icon');
  assert.equal(byClass(root, 'skin-menu-count')[0].textContent, '1 finish · Default');
  assert.equal(cards.length, 1);
  assert.equal(icons.length, 1);
  assert.equal(icons[0].src, 'assets/weapon-icons/0.svg');
  assert.equal(icons[0].getAttribute('src'), 'assets/weapon-icons/0.svg');
  assert.equal(byClass(cards[0], 'skin-menu-default-word')[0].textContent, 'Default');
  assert.equal(byClass(root, 'skin-menu-swatch-image').length, 1, 'only the real finish has a grid thumbnail');
  assert.equal(byClass(root, 'skin-menu-swatch-image')[0].src, 'assets/finishes/836/preview.png');
  assert.equal(
    byClass(root, 'skin-menu-swatch-fallback').filter(node => node.textContent === 'No preview').length,
    0,
  );

  // A missing silhouette falls back to the DEFAULT wordmark card without breaking the tile.
  icons[0].onerror();
  assert.equal(byClass(cards[0], 'skin-menu-default-icon').length, 0);
  assert.equal(byClass(cards[0], 'skin-menu-default-word')[0].textContent, 'Default');
  assert.equal(buttons.length, 2);
  assert.equal(byClass(root, 'skin-menu-swatch-name')[0].textContent, 'Default');
});

test('Escape and the close button close once and leave an empty state', () => {
  let closes = 0;
  const menu = createSkinMenu({ onClose: () => { closes += 1; } });
  menu.open({ weaponName: 'AK-47', finishes, selectedId: '836' });
  menu.open({ weaponName: 'AK-47', finishes, selectedId: '836' });
  assert.equal((listeners.get('keydown:true') ?? []).length, 1, 'a refresh does not stack key handlers');
  assert.equal((listeners.get('focusin:true') ?? []).length, 1, 'a refresh does not stack focus handlers');

  let prevented = 0;
  let stopped = 0;
  doc.dispatch('keydown', {
    key: 'Escape',
    preventDefault() { prevented += 1; },
    stopPropagation() { stopped += 1; },
  });
  assert.equal(prevented, 1);
  assert.equal(stopped, 1);
  assert.equal(closes, 1);
  assert.equal(menu.element.hidden, true);
  assert.equal((listeners.get('keydown:true') ?? []).length, 0);
  assert.equal((listeners.get('focusin:true') ?? []).length, 0);

  doc.dispatch('keydown', { key: 'Escape' });
  assert.equal(closes, 1, 'a hidden menu has no Escape handler');

  menu.open({ weaponName: 'M4A4', finishes: [], selectedId: null });
  const root = menu.element;
  assert.equal(root.hidden, false);
  assert.equal(root.getAttribute('data-empty'), 'true');
  assert.equal(byClass(root, 'skin-menu-count')[0].hidden, true);
  assert.equal(byClass(root, 'skin-menu-grid')[0].hidden, true);
  assert.equal(byClass(root, 'skin-menu-empty')[0].hidden, false);
  assert.equal(byClass(root, 'skin-menu-empty-title')[0].textContent, 'No finishes available.');
  assert.equal((listeners.get('keydown:true') ?? []).length, 1);
  assert.equal((listeners.get('focusin:true') ?? []).length, 1);

  byClass(root, 'skin-menu-close')[0].onclick();
  assert.equal(closes, 2);
  assert.equal(root.hidden, true);
  assert.equal((listeners.get('keydown:true') ?? []).length, 0);
  assert.equal((listeners.get('focusin:true') ?? []).length, 0);
});

test('open focuses the selected finish and close returns focus to the invoker', t => {
  const invoker = doc.createElement('button');
  doc.body.append(invoker);
  const menu = createSkinMenu();
  t.after(() => {
    menu.close();
    invoker.remove();
  });
  invoker.focus();
  menu.open({ weaponName: 'AK-47', finishes, selectedId: 959 });

  const buttons = byClass(menu.element, 'skin-menu-swatch');
  assert.equal(focusedElement(), buttons[1]);
  assert.equal(buttons[1].focused, true);
  assert.deepEqual(buttons.map(button => button.tabIndex), [-1, 0, -1]);

  menu.close();
  assert.equal(menu.element.hidden, true);
  assert.equal(focusedElement(), invoker);
  assert.equal(invoker.focused, true);
});

test('open without a selected match focuses the close button and keeps one swatch tab stop', t => {
  const invoker = doc.createElement('button');
  doc.body.append(invoker);
  const menu = createSkinMenu();
  t.after(() => {
    menu.close();
    invoker.remove();
  });
  invoker.focus();
  menu.open({ weaponName: 'AK-47', finishes, selectedId: 'not-installed' });

  const root = menu.element;
  const close = byClass(root, 'skin-menu-close')[0];
  const buttons = byClass(root, 'skin-menu-swatch');
  assert.equal(focusedElement(), close);
  assert.deepEqual(buttons.map(button => button.getAttribute('aria-selected')), ['false', 'false', 'false']);
  assert.deepEqual(buttons.map(button => button.tabIndex), [0, -1, -1], 'the first tile is the sole roving stop');

  menu.close();
  assert.equal(focusedElement(), invoker);

  invoker.focus();
  menu.open({ weaponName: 'M4A4', finishes: [], selectedId: null });
  assert.equal(focusedElement(), close, 'the empty state focuses the close button');
  menu.close();
  assert.equal(focusedElement(), invoker, 'the empty state still returns focus to the invoker');
});

test('arrow keys move roving focus across swatches without picking or changing selection', t => {
  const picks = [];
  const menu = createSkinMenu({ onPick: (...args) => picks.push(args) });
  t.after(() => menu.close());
  menu.open({ weaponName: 'AK-47', finishes, selectedId: '836' });

  const buttons = byClass(menu.element, 'skin-menu-swatch');
  const press = (index, key) => {
    const event = keyEvent(key);
    buttons[index].onkeydown(event);
    return event;
  };

  let event = press(0, 'ArrowRight');
  assert.equal(event.preventDefaultCount, 1);
  assert.equal(event.stopPropagationCount, 1);
  assert.equal(focusedElement(), buttons[1]);
  assert.deepEqual(buttons.map(button => button.tabIndex), [-1, 0, -1]);
  assert.deepEqual(
    buttons.map(button => button.getAttribute('aria-selected')),
    ['true', 'false', 'false'],
    'browsing does not pick a finish',
  );

  press(1, 'ArrowDown');
  assert.equal(focusedElement(), buttons[2]);
  assert.deepEqual(buttons.map(button => button.tabIndex), [-1, -1, 0]);

  press(2, 'ArrowRight');
  assert.equal(focusedElement(), buttons[0], 'ArrowRight wraps to the first tile');

  press(0, 'End');
  assert.equal(focusedElement(), buttons[2]);
  press(2, 'Home');
  assert.equal(focusedElement(), buttons[0]);
  press(0, 'ArrowLeft');
  assert.equal(focusedElement(), buttons[2], 'ArrowLeft wraps to the last tile');
  press(2, 'ArrowUp');
  assert.equal(focusedElement(), buttons[1]);

  const untouched = keyEvent('a');
  buttons[1].onkeydown(untouched);
  assert.equal(untouched.preventDefaultCount, 0);
  assert.equal(focusedElement(), buttons[1]);
  assert.equal(picks.length, 0);
});

test('Tab and Shift+Tab stay trapped inside the open picker', t => {
  const invoker = doc.createElement('button');
  const outside = doc.createElement('button');
  doc.body.append(invoker, outside);
  const menu = createSkinMenu();
  t.after(() => {
    menu.close();
    invoker.remove();
    outside.remove();
  });
  invoker.focus();
  menu.open({ weaponName: 'AK-47', finishes, selectedId: 836 });

  const root = menu.element;
  const close = byClass(root, 'skin-menu-close')[0];
  const buttons = byClass(root, 'skin-menu-swatch');
  const tab = shiftKey => keyEvent('Tab', { shiftKey });

  assert.equal(focusedElement(), buttons[0]);
  let event = tab(false);
  doc.dispatch('keydown', event);
  assert.equal(event.preventDefaultCount, 1);
  assert.equal(focusedElement(), close, 'Tab from the only swatch wraps to the close button');

  event = tab(false);
  doc.dispatch('keydown', event);
  assert.equal(focusedElement(), buttons[0], 'Tab from the close button returns to the roving swatch');

  event = tab(true);
  doc.dispatch('keydown', event);
  assert.equal(focusedElement(), close, 'Shift+Tab from the swatch wraps to the close button');

  event = tab(true);
  doc.dispatch('keydown', event);
  assert.equal(focusedElement(), buttons[0]);

  outside.focus();
  event = tab(false);
  doc.dispatch('keydown', event);
  assert.equal(focusedElement(), close, 'Tab from outside enters at the first target');

  outside.focus();
  event = tab(true);
  doc.dispatch('keydown', event);
  assert.equal(focusedElement(), buttons[0], 'Shift+Tab from outside enters at the last target');

  // Roving navigation changes which swatch is the single in-dialog tab stop.
  buttons[0].onkeydown(keyEvent('ArrowRight'));
  assert.equal(focusedElement(), buttons[1]);
  doc.dispatch('keydown', tab(false));
  assert.equal(focusedElement(), close);
  doc.dispatch('keydown', tab(true));
  assert.equal(focusedElement(), buttons[1], 'the roving stop follows arrow-key focus');
});

test('focusin redirects focus that leaves the open picker and stops after close', t => {
  const invoker = doc.createElement('button');
  const outside = doc.createElement('button');
  doc.body.append(invoker, outside);
  const menu = createSkinMenu();
  t.after(() => {
    menu.close();
    invoker.remove();
    outside.remove();
  });
  invoker.focus();
  menu.open({ weaponName: 'AK-47', finishes, selectedId: '836' });

  const close = byClass(menu.element, 'skin-menu-close')[0];
  const buttons = byClass(menu.element, 'skin-menu-swatch');

  buttons[0].onkeydown(keyEvent('ArrowRight'));
  assert.equal(focusedElement(), buttons[1]);
  outside.focus();
  doc.dispatch('focusin', { target: outside });
  assert.equal(focusedElement(), buttons[1], 'focus outside is pulled back to the roving swatch');

  close.focus();
  doc.dispatch('focusin', { target: close });
  assert.equal(focusedElement(), close, 'focus already inside is left alone');

  menu.close();
  assert.equal(focusedElement(), invoker);
  outside.focus();
  doc.dispatch('focusin', { target: outside });
  assert.equal(focusedElement(), outside, 'closing releases the focus containment listener');
});
