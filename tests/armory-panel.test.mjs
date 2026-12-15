import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createArmoryPanel } from '../src/armory-panel.mjs';

// src/armory-panel.mjs only calls document.createElement, so the test supplies the same
// tiny element surface other renderer tests would need: attributes, classes, append, remove.
function createDocumentStub() {
  return {
    createElement(tagName) {
      const attributes = new Map();
      const element = {
        tagName: String(tagName).toUpperCase(),
        className: '',
        textContent: '',
        children: [],
        parentNode: null,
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
        remove() {
          if (!element.parentNode) return;
          const index = element.parentNode.children.indexOf(element);
          if (index >= 0) element.parentNode.children.splice(index, 1);
          element.parentNode = null;
        },
      };
      element.classList = {
        add(...names) {
          const classes = new Set(element.className.split(/\s+/).filter(Boolean));
          for (const name of names) classes.add(name);
          element.className = [...classes].join(' ');
        },
        contains(name) {
          return element.className.split(/\s+/).filter(Boolean).includes(name);
        },
      };
      return element;
    },
  };
}

const originalDocument = globalThis.document;
globalThis.document = createDocumentStub();
after(() => {
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
});

function descendants(element) {
  const found = [];
  for (const child of element.children) {
    found.push(child, ...descendants(child));
  }
  return found;
}

function byClass(element, className) {
  return descendants(element).filter(node => node.classList.contains(className));
}

test('renders a header for each category', () => {
  const cases = [
    { category: 'Pistols', title: 'Pistols', key: 'Pistols' },
    { category: { id: 'rifles', label: 'Rifles' }, title: 'Rifles', key: 'rifles' },
    { category: undefined, title: 'Weapons', key: null },
  ];
  for (const { category, title, key } of cases) {
    const panel = createArmoryPanel({ category, entries: [{ slot: 1, name: 'Glock-18' }] });
    const headers = byClass(panel, 'armory-panel__header');
    const headings = byClass(panel, 'armory-panel__title');

    assert.equal(headers.length, 1, `${title} header`);
    assert.ok(headers[0].children.includes(headings[0]), 'heading lives in the header');
    assert.equal(headings.length, 1, `${title} title`);
    assert.equal(headings[0].textContent, title);
    assert.equal(panel.getAttribute('aria-label'), `${title} buy menu`);
    assert.equal(panel.getAttribute('data-category'), key);
  }
});

test('renders one silhouette button per usable entry', () => {
  const entries = [
    { slot: 1, name: 'Glock-18', price: 200 },
    { slot: 2, name: 'USP-S', price: 200 },
    { slot: 3, name: 'P250', priceLabel: '$300' },
  ];
  // Null, non-object and array records are not weapons and must not add buttons.
  const panel = createArmoryPanel({ category: 'Pistols', entries: [...entries, null, 'junk', []] });
  const items = byClass(panel, 'armory-panel__item');
  const weapons = byClass(panel, 'armory-panel__weapon');

  assert.equal(items.length, entries.length);
  assert.equal(weapons.length, entries.length);
  assert.ok(items.every(item => item.children.length === 1 && weapons.includes(item.children[0])));
  assert.deepEqual(weapons.map(button => button.getAttribute('data-slot')), ['1', '2', '3']);
  assert.deepEqual(weapons.map(button => button.getAttribute('aria-label')), ['Glock-18', 'USP-S', 'P250']);
  assert.ok(weapons.every(button => button.type === 'button'));
});

test('marks only the selected slot', () => {
  const entries = [
    { slot: 4, name: 'Nova' },
    { slot: '5', name: 'XM1014' },
    { slot: 6, name: 'MAG-7' },
  ];
  const panel = createArmoryPanel({ category: 'Heavy', entries, selectedSlot: 5 });
  const weapons = byClass(panel, 'armory-panel__weapon');
  const rows = byClass(panel, 'armory-panel__row');

  assert.deepEqual(weapons.map(button => button.classList.contains('is-selected')), [false, true, false]);
  assert.deepEqual(weapons.map(button => button.getAttribute('aria-pressed')), ['false', 'true', 'false']);
  // A numeric selectedSlot matches the string slot the same way the live loadout does.
  assert.deepEqual(rows.map(row => row.getAttribute('aria-pressed')), ['false', 'true', 'false']);
  assert.equal(weapons[1].getAttribute('aria-label'), 'XM1014');
});

test('clicking a silhouette or price row reports the slot and entry', () => {
  const entries = [
    { slot: 10, name: 'M4A4', price: 3100 },
    { slot: 11, name: 'AK-47', price: 2700 },
  ];
  const picks = [];
  const panel = createArmoryPanel({
    category: 'Rifles',
    entries,
    onSelect: (slot, entry) => picks.push([slot, entry]),
  });

  byClass(panel, 'armory-panel__weapon')[1].onclick();
  assert.deepEqual(picks, [[11, entries[1]]]);

  byClass(panel, 'armory-panel__row')[0].onclick();
  assert.deepEqual(picks, [[11, entries[1]], [10, entries[0]]]);
});

test('renders the empty state when a category has no entries', () => {
  for (const entries of [[], undefined, 'pistols']) {
    const panel = createArmoryPanel({ category: 'Heavy', entries });
    const empty = byClass(panel, 'armory-panel__empty');

    assert.ok(panel.classList.contains('armory-panel'));
    assert.ok(panel.classList.contains('armory-panel--empty'));
    assert.equal(byClass(panel, 'armory-panel__list').length, 0);
    assert.equal(byClass(panel, 'armory-panel__weapon').length, 0);
    assert.equal(byClass(panel, 'armory-panel__body').length, 0);
    assert.equal(byClass(panel, 'armory-panel__purchases').length, 0);
    assert.equal(empty.length, 1);
    assert.equal(empty[0].textContent, 'No weapons in this category.');
    assert.equal(byClass(panel, 'armory-panel__title')[0].textContent, 'Heavy');
    assert.ok(descendants(panel).some(node => node.hasAttribute('data-armory-panel-style')));
  }
});

function panelCss(panel) {
  const style = descendants(panel).find(node => node.hasAttribute('data-armory-panel-style'));
  assert.ok(style, 'panel carries its scoped style element');
  return style.textContent;
}

function cssRule(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(match, `stylesheet contains ${selector}`);
  return match[1];
}

test('stacks tiles and purchases in one scrollable body below the header', () => {
  const panel = createArmoryPanel({
    category: 'Pistols',
    entries: [{ slot: 1, name: 'Glock-18', price: 200 }],
  });
  const body = byClass(panel, 'armory-panel__body');
  const list = byClass(panel, 'armory-panel__list')[0];
  const purchases = byClass(panel, 'armory-panel__purchases')[0];

  assert.equal(body.length, 1);
  assert.equal(body[0].parentNode, panel);
  assert.deepEqual(body[0].children, [list, purchases]);
  assert.equal(list.parentNode, body[0]);
  assert.equal(purchases.parentNode, body[0]);

  const css = panelCss(panel);
  const bodyRule = cssRule(css, '.armory-panel__body');
  assert.match(bodyRule, /flex:\s*1 1 auto/);
  assert.match(bodyRule, /min-height:\s*0/);
  assert.match(bodyRule, /overflow-y:\s*auto/);

  // Neither pane grows to fill the panel or scrolls inside its own capped pocket.
  const listRule = cssRule(css, '.armory-panel__list');
  assert.match(listRule, /flex:\s*none/);
  assert.match(listRule, /overflow:\s*visible/);
  const purchasesRule = cssRule(css, '.armory-panel__purchases');
  assert.match(purchasesRule, /overflow:\s*visible/);
  assert.doesNotMatch(purchasesRule, /max-height/);
  assert.doesNotMatch(purchasesRule, /min-height/);
  assert.doesNotMatch(css, /max-height:\s*46%/);
  assert.doesNotMatch(css, /min-height:\s*108px/);
});

test('gives silhouette and row icons definite clipped boxes', () => {
  const panel = createArmoryPanel({
    category: 'Grenades',
    entries: [{ slot: 37, name: 'HE Grenade', price: 300, icon: 'data:image/svg+xml,x' }],
  });
  const css = panelCss(panel);

  const tileRule = cssRule(css, '.armory-panel__weapon');
  assert.match(tileRule, /display:\s*flex/);
  assert.match(tileRule, /height:\s*78px/);
  assert.match(tileRule, /overflow:\s*hidden/);

  const boxRule = cssRule(css, '.armory-panel__silhouette');
  assert.match(boxRule, /display:\s*flex/);
  assert.doesNotMatch(boxRule, /display:\s*grid/);
  assert.match(boxRule, /height:\s*54px/);
  assert.match(boxRule, /min-height:\s*0/);
  assert.match(boxRule, /overflow:\s*hidden/);

  const silhouetteImg = cssRule(css, '.armory-panel__silhouette-img');
  assert.match(silhouetteImg, /width:\s*100%/);
  assert.match(silhouetteImg, /height:\s*100%/);
  assert.match(silhouetteImg, /max-width:\s*100%/);
  assert.match(silhouetteImg, /max-height:\s*100%/);
  assert.match(silhouetteImg, /object-fit:\s*contain/);

  const rowIcon = cssRule(css, '.armory-panel__row-icon');
  assert.match(rowIcon, /display:\s*flex/);
  assert.match(rowIcon, /overflow:\s*hidden/);
  const rowIconImg = cssRule(css, '.armory-panel__row-icon-img');
  assert.match(rowIconImg, /width:\s*100%/);
  assert.match(rowIconImg, /height:\s*100%/);
  assert.match(rowIconImg, /object-fit:\s*contain/);
});

test('highlights equipped knives from selectedSlot and entry.equipped', () => {
  const knives = [
    { slot: 12, name: 'Karambit', price: 0, category: 'Melee' },
    { slot: 33, name: 'M9 Bayonet', price: 0, category: 'Melee' },
    { slot: 35, name: 'CT Default Knife', price: 0, category: 'Melee' },
  ];
  const bySlot = createArmoryPanel({ category: 'Knives', entries: knives, selectedSlot: 33 });
  const slotWeapons = byClass(bySlot, 'armory-panel__weapon');
  const slotRows = byClass(bySlot, 'armory-panel__row');
  assert.deepEqual(slotWeapons.map(button => button.getAttribute('aria-pressed')), ['false', 'true', 'false']);
  assert.deepEqual(slotRows.map(row => row.getAttribute('data-equipped')), [null, 'true', null]);
  assert.equal(byClass(bySlot, 'armory-panel__badge').length, 1);

  const flaggedEntries = knives.map(entry => (
    entry.slot === 35 ? { ...entry, equipped: true } : entry
  ));
  const byFlag = createArmoryPanel({ category: 'Knives', entries: flaggedEntries, selectedSlot: 0 });
  const flagWeapons = byClass(byFlag, 'armory-panel__weapon');
  const flagRows = byClass(byFlag, 'armory-panel__row');
  assert.deepEqual(flagWeapons.map(button => button.classList.contains('is-selected')), [false, false, true]);
  assert.deepEqual(flagWeapons.map(button => button.getAttribute('data-equipped')), [null, null, 'true']);
  assert.deepEqual(flagRows.map(row => row.getAttribute('aria-pressed')), ['false', 'false', 'true']);
  const badges = byClass(byFlag, 'armory-panel__badge');
  assert.equal(badges.length, 1);
  assert.equal(badges[0].textContent, 'Equipped');
  const tail = flagRows[2].children.find(child => child.classList.contains('armory-panel__row-tail'));
  assert.ok(tail.children.includes(badges[0]), 'equipped badge sits in the row tail');
});

test('honours the equipped-knife label marker when no slot or flag is supplied', () => {
  const entries = [
    { slot: 33, name: 'M9 Bayonet', price: 0, category: 'Melee' },
    { slot: 34, name: 'T Default Knife · Equipped knife', price: 0, category: 'Melee' },
    { slot: 35, name: 'CT Default Knife', price: 0, category: 'Melee' },
  ];
  const panel = createArmoryPanel({ category: 'Knives', entries, selectedSlot: 0 });
  assert.deepEqual(
    byClass(panel, 'armory-panel__weapon').map(button => button.getAttribute('aria-pressed')),
    ['false', 'true', 'false'],
  );
  assert.deepEqual(
    byClass(panel, 'armory-panel__row').map(row => row.getAttribute('data-equipped')),
    [null, 'true', null],
  );
  assert.equal(byClass(panel, 'armory-panel__badge')[0].textContent, 'Equipped');
});

test('falls back to a shared adopted stylesheet when inline styles are blocked', () => {
  const previousDocument = globalThis.document;
  const previousSheet = globalThis.CSSStyleSheet;
  const metas = [{
    getAttribute(name) {
      if (name === 'http-equiv') return 'Content-Security-Policy';
      if (name === 'content') return "default-src 'self'; style-src 'self'";
      return null;
    },
  }];
  const scope = {
    ...createDocumentStub(),
    adoptedStyleSheets: [],
    querySelectorAll(selector) {
      return selector === 'meta[http-equiv]' ? metas : [];
    },
  };
  class StubSheet {
    replaceSync(text) { this.text = text; }
  }
  globalThis.document = scope;
  globalThis.CSSStyleSheet = StubSheet;
  try {
    const first = createArmoryPanel({
      category: 'Rifles',
      entries: [{ slot: 0, name: 'AK-47', price: 2700 }],
    });
    assert.equal(byClass(first, 'armory-panel__weapon').length, 1);
    assert.equal(
      descendants(first).filter(node => node.hasAttribute('data-armory-panel-style')).length,
      0,
      'no inline style element under the CSP',
    );
    assert.equal(scope.adoptedStyleSheets.length, 1);
    assert.ok(scope.adoptedStyleSheets[0] instanceof StubSheet);
    assert.match(scope.adoptedStyleSheets[0].text, /\.armory-panel__body\s*\{/);
    assert.match(scope.adoptedStyleSheets[0].text, /\.armory-panel__silhouette\s*\{/);

    const second = createArmoryPanel({
      category: 'Pistols',
      entries: [{ slot: 1, name: 'Glock-18', price: 200 }],
    });
    assert.equal(byClass(second, 'armory-panel__weapon').length, 1);
    assert.equal(scope.adoptedStyleSheets.length, 1, 'reuses the adopted sheet');
  } finally {
    globalThis.document = previousDocument;
    if (previousSheet === undefined) delete globalThis.CSSStyleSheet;
    else globalThis.CSSStyleSheet = previousSheet;
  }
});
