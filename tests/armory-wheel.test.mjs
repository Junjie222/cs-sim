import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createArmoryWheel } from '../src/armory-wheel.mjs';

// The wheel only needs a small DOM surface: createElement/createElementNS, attributes,
// children, focus, and a document-level keydown listener. This stub models bubbling
// keydown/focusin just closely enough to exercise the real event handlers.
function hasClass(element, name) {
  const value = typeof element.getAttribute === 'function' ? element.getAttribute('class') : '';
  return String(value ?? '').split(/\s+/).includes(name);
}

function createElement(doc, tagName, namespaceURI = null) {
  const attributes = new Map();
  const element = {
    ownerDocument: doc,
    namespaceURI,
    tagName: String(tagName).toUpperCase(),
    children: [],
    parentNode: null,
    textContent: '',
    hidden: false,
    onclick: null,
    onpointerenter: null,
    onpointerleave: null,
    onkeydown: null,
    onfocusin: null,
    get isConnected() {
      let node = element;
      while (node) {
        if (node === doc) return true;
        node = node.parentNode;
      }
      return false;
    },
    setAttribute(name, value) {
      attributes.set(String(name), String(value));
    },
    getAttribute(name) {
      return attributes.has(String(name)) ? attributes.get(String(name)) : null;
    },
    hasAttribute(name) {
      return attributes.has(String(name));
    },
    removeAttribute(name) {
      attributes.delete(String(name));
    },
    append(...nodes) {
      for (const node of nodes) element.appendChild(node);
    },
    appendChild(node) {
      if (node.parentNode) {
        const siblings = node.parentNode.children;
        const index = siblings.indexOf(node);
        if (index >= 0) siblings.splice(index, 1);
      }
      node.parentNode = element;
      element.children.push(node);
      return node;
    },
    contains(node) {
      let current = node;
      while (current) {
        if (current === element) return true;
        current = current.parentNode;
      }
      return false;
    },
    closest(selector) {
      let current = element;
      while (current) {
        if (selector === '.armory-wheel-sector' && hasClass(current, 'armory-wheel-sector')) return current;
        if (
          selector === '[hidden]'
          && (current.hidden === true
            || (typeof current.hasAttribute === 'function' && current.hasAttribute('hidden')))
        ) return current;
        current = current.parentNode;
      }
      return null;
    },
    focus() {
      doc.activeElement = element;
      doc.focusHistory.push(element);
      let current = element;
      while (current && current !== doc) {
        if (typeof current.onfocusin === 'function') current.onfocusin({ target: element });
        current = current.parentNode;
      }
    },
  };
  return element;
}

function createDocumentStub({ csp = '', adoptedStyleSheets = null } = {}) {
  const listeners = new Map();
  const metas = [];
  const doc = {
    listeners,
    activeElement: null,
    focusHistory: [],
    createElement(tagName) {
      return createElement(doc, tagName);
    },
    createElementNS(namespaceURI, tagName) {
      return createElement(doc, tagName, namespaceURI);
    },
    querySelectorAll(selector) {
      if (selector === 'meta[http-equiv]') return metas;
      return [];
    },
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(handler);
    },
    removeEventListener(type, handler) {
      listeners.get(type)?.delete(handler);
    },
  };
  if (adoptedStyleSheets) doc.adoptedStyleSheets = adoptedStyleSheets;
  doc.documentElement = createElement(doc, 'html');
  doc.documentElement.parentNode = doc;
  doc.body = createElement(doc, 'body');
  doc.documentElement.appendChild(doc.body);
  if (csp) {
    const meta = createElement(doc, 'meta');
    meta.setAttribute('http-equiv', 'Content-Security-Policy');
    meta.setAttribute('content', csp);
    metas.push(meta);
    doc.body.appendChild(meta);
  }
  return doc;
}

function withDocument(doc, callback) {
  const previous = globalThis.document;
  globalThis.document = doc;
  try {
    return callback();
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
}

function createTestWheel(doc, options) {
  const wheel = createArmoryWheel(options);
  doc.body.appendChild(wheel);
  return wheel;
}

function descendants(element) {
  const found = [];
  for (const child of element.children ?? []) {
    found.push(child, ...descendants(child));
  }
  return found;
}

function byClass(element, className) {
  return descendants(element).filter(node => hasClass(node, className));
}

function sectorsOf(wheel) {
  return byClass(wheel, 'armory-wheel-sector');
}

function partFor(sector, className) {
  return sector.parentNode.children.find(child => hasClass(child, className));
}

function dispatchKey(doc, target, init = {}) {
  const event = {
    key: init.key,
    code: init.code,
    target,
    altKey: init.altKey === true,
    ctrlKey: init.ctrlKey === true,
    metaKey: init.metaKey === true,
    shiftKey: init.shiftKey === true,
    defaultPrevented: init.defaultPrevented === true,
    preventDefault() {
      event.defaultPrevented = true;
    },
  };
  let node = target;
  while (node && node !== doc) {
    if (typeof node.onkeydown === 'function') node.onkeydown(event);
    node = node.parentNode;
  }
  const handlers = doc.listeners.get('keydown');
  if (handlers) {
    for (const handler of [...handlers]) handler(event);
  }
  return event;
}

test('renders six sector buttons and puts the roving tab stop on the selected category', () => {
  const doc = createDocumentStub();
  withDocument(doc, () => {
    const wheel = createTestWheel(doc, { selected: 'rifle' });
    const sectors = sectorsOf(wheel);

    assert.equal(sectors.length, 6);
    assert.deepEqual(
      sectors.map(sector => sector.getAttribute('data-category')),
      ['pistol', 'heavy', 'smg', 'rifle', 'equipment', 'grenade'],
    );
    assert.deepEqual(sectors.map(sector => sector.getAttribute('role')), Array(6).fill('button'));
    assert.deepEqual(
      sectors.map(sector => sector.getAttribute('aria-keyshortcuts')),
      ['1', '2', '3', '4', '5', '6'],
    );
    assert.deepEqual(sectors.map(sector => sector.getAttribute('aria-label')), [
      'PISTOL, key 1',
      'HEAVY, key 2',
      'SMG, key 3',
      'RIFLE, key 4',
      'EQUIPMENT, key 5',
      'GRENADE, key 6',
    ]);
    assert.deepEqual(
      sectors.map(sector => hasClass(sector, 'is-selected')),
      [false, false, false, true, false, false],
    );
    assert.deepEqual(
      sectors.map(sector => sector.getAttribute('aria-pressed')),
      ['false', 'false', 'false', 'true', 'false', 'false'],
    );
    assert.deepEqual(
      sectors.map(sector => sector.getAttribute('tabindex')),
      ['-1', '-1', '-1', '0', '-1', '-1'],
    );

    assert.equal(wheel.getAttribute('role'), 'group');
    assert.equal(wheel.getAttribute('aria-label'), 'Armory categories');
    assert.equal(wheel.getAttribute('data-selected'), 'rifle');
    const instructions = descendants(wheel)
      .find(node => node.getAttribute('id') === wheel.getAttribute('aria-describedby'));
    assert.ok(instructions, 'instructions are linked through aria-describedby');
    assert.match(instructions.textContent, /arrow keys/i);
    assert.match(instructions.textContent, /Home/);
    assert.match(instructions.textContent, /End/);

    const emblemLabel = byClass(wheel, 'armory-wheel-emblem-label')[0];
    assert.equal(emblemLabel.textContent, 'RIFLE');
    const styles = descendants(wheel).filter(node => node.tagName === 'STYLE');
    assert.equal(styles.length, 1);
    assert.ok(styles[0].hasAttribute('data-armory-wheel-style'));
  });
});

test('keeps the first sector as the only tab stop when nothing is selected', () => {
  const doc = createDocumentStub();
  withDocument(doc, () => {
    const wheel = createTestWheel(doc, {});
    const sectors = sectorsOf(wheel);

    assert.deepEqual(
      sectors.map(sector => sector.getAttribute('tabindex')),
      ['0', '-1', '-1', '-1', '-1', '-1'],
    );
    assert.equal(wheel.getAttribute('data-selected'), null);
    assert.ok(sectors.every(sector => sector.getAttribute('aria-pressed') === 'false'));
    assert.ok(sectors.every(sector => !hasClass(sector, 'is-selected')));
  });
});

test('arrow keys move focus and the roving tab stop clockwise and counter-clockwise with wrapping', () => {
  const doc = createDocumentStub();
  withDocument(doc, () => {
    const picks = [];
    const wheel = createTestWheel(doc, {
      selected: 'rifle',
      onSelect: id => picks.push(id),
    });
    const sectors = sectorsOf(wheel);
    sectors[3].focus();

    const step = key => {
      const event = dispatchKey(doc, doc.activeElement, { key });
      assert.equal(event.defaultPrevented, true, `${key} is handled`);
      const stops = sectors.filter(sector => sector.getAttribute('tabindex') === '0');
      assert.equal(stops.length, 1, 'exactly one roving tab stop');
      assert.equal(stops[0], doc.activeElement, 'tab stop follows focus');
      return doc.activeElement.getAttribute('data-category');
    };

    assert.equal(step('ArrowRight'), 'equipment');
    assert.equal(step('ArrowDown'), 'grenade');
    assert.equal(step('ArrowRight'), 'pistol');
    assert.equal(step('ArrowLeft'), 'grenade');
    assert.equal(step('ArrowUp'), 'equipment');
    assert.equal(step('ArrowLeft'), 'rifle');
    assert.equal(step('Right'), 'equipment');
    assert.equal(step('Up'), 'rifle');
    assert.equal(step('Left'), 'smg');
    assert.equal(step('Down'), 'rifle');

    // Moving focus never commits a category; selection stays on the original wedge.
    assert.deepEqual(picks, []);
    assert.deepEqual(
      sectors.map(sector => hasClass(sector, 'is-selected')),
      [false, false, false, true, false, false],
    );
    assert.deepEqual(
      sectors.map(sector => sector.getAttribute('aria-pressed')),
      ['false', 'false', 'false', 'true', 'false', 'false'],
    );

    // Unrelated keys are left for the rest of the UI.
    const other = dispatchKey(doc, doc.activeElement, { key: 'a', code: 'KeyA' });
    assert.equal(other.defaultPrevented, false);

    // Focusing a wedge directly (mouse or script) also moves the roving tab stop.
    sectors[1].focus();
    assert.equal(sectors[1].getAttribute('tabindex'), '0');
    assert.equal(sectors.filter(sector => sector.getAttribute('tabindex') === '0').length, 1);
    assert.equal(doc.activeElement, sectors[1]);
  });
});

test('Home and End jump focus to the first and last category', () => {
  const doc = createDocumentStub();
  withDocument(doc, () => {
    const picks = [];
    const wheel = createTestWheel(doc, {
      selected: 'smg',
      onSelect: id => picks.push(id),
    });
    const sectors = sectorsOf(wheel);
    sectors[2].focus();

    const press = key => {
      const event = dispatchKey(doc, doc.activeElement, { key });
      assert.equal(event.defaultPrevented, true, `${key} is handled`);
      return doc.activeElement.getAttribute('data-category');
    };

    assert.equal(press('Home'), 'pistol');
    assert.equal(sectors[0].getAttribute('tabindex'), '0');
    assert.equal(press('End'), 'grenade');
    assert.equal(sectors[5].getAttribute('tabindex'), '0');
    assert.equal(press('Home'), 'pistol');
    assert.equal(press('End'), 'grenade');
    assert.ok(sectors.slice(0, 5).every(sector => sector.getAttribute('tabindex') === '-1'));
    assert.deepEqual(picks, []);
    assert.ok(hasClass(sectors[2], 'is-selected'));
  });
});

test('Enter, Space and 1-6 select categories while keeping focus and the roving tab stop aligned', () => {
  const doc = createDocumentStub();
  withDocument(doc, () => {
    const picks = [];
    const wheel = createTestWheel(doc, {
      selected: 'pistol',
      onSelect: id => picks.push(id),
    });
    const sectors = sectorsOf(wheel);
    const emblemLabel = byClass(wheel, 'armory-wheel-emblem-label')[0];
    const activeId = () => doc.activeElement.getAttribute('data-category');
    const selectedIds = () => sectors
      .filter(sector => hasClass(sector, 'is-selected'))
      .map(sector => sector.getAttribute('data-category'));

    sectors[0].focus();
    assert.equal(dispatchKey(doc, doc.activeElement, { key: 'ArrowRight' }).defaultPrevented, true);
    assert.equal(dispatchKey(doc, doc.activeElement, { key: 'ArrowRight' }).defaultPrevented, true);
    assert.equal(activeId(), 'smg');

    const enter = dispatchKey(doc, doc.activeElement, { key: 'Enter', code: 'Enter' });
    assert.equal(enter.defaultPrevented, true);
    assert.deepEqual(picks, ['smg']);
    assert.deepEqual(selectedIds(), ['smg']);
    assert.equal(emblemLabel.textContent, 'SMG');
    assert.equal(wheel.getAttribute('data-selected'), 'smg');
    assert.equal(activeId(), 'smg');
    assert.equal(sectors[2].getAttribute('aria-pressed'), 'true');
    assert.equal(sectors[0].getAttribute('aria-pressed'), 'false');

    dispatchKey(doc, doc.activeElement, { key: 'ArrowRight' });
    assert.equal(activeId(), 'rifle');
    const space = dispatchKey(doc, doc.activeElement, { key: ' ', code: 'Space' });
    assert.equal(space.defaultPrevented, true);
    assert.deepEqual(picks, ['smg', 'rifle']);
    assert.deepEqual(selectedIds(), ['rifle']);
    assert.equal(emblemLabel.textContent, 'RIFLE');
    assert.equal(activeId(), 'rifle');

    const digit = dispatchKey(doc, doc.activeElement, { key: '5', code: 'Digit5' });
    assert.equal(digit.defaultPrevented, true);
    assert.deepEqual(picks, ['smg', 'rifle', 'equipment']);
    assert.deepEqual(selectedIds(), ['equipment']);
    assert.equal(emblemLabel.textContent, 'EQUIPMENT');
    assert.equal(activeId(), 'equipment');
    assert.equal(sectors[4].getAttribute('tabindex'), '0');
    assert.equal(sectors.filter(sector => sector.getAttribute('tabindex') === '0').length, 1);

    // The document-level 1-6 shortcut still works when focus is outside the wheel.
    const outside = doc.createElement('button');
    doc.body.appendChild(outside);
    outside.focus();
    const outsideDigit = dispatchKey(doc, outside, { key: '2', code: 'Digit2' });
    assert.equal(outsideDigit.defaultPrevented, true);
    assert.deepEqual(picks, ['smg', 'rifle', 'equipment', 'heavy']);
    assert.deepEqual(selectedIds(), ['heavy']);
    assert.equal(emblemLabel.textContent, 'HEAVY');
    assert.equal(sectors[1].getAttribute('tabindex'), '0');
    // Selection from outside must not steal focus.
    assert.equal(doc.activeElement, outside);

    const numpad = dispatchKey(doc, outside, { key: 'Unidentified', code: 'Numpad6' });
    assert.equal(numpad.defaultPrevented, true);
    assert.deepEqual(selectedIds(), ['grenade']);
    assert.equal(picks.at(-1), 'grenade');
  });
});

test('ignores 1-6 in typing targets and with modifiers, and keeps only the newest document listener', () => {
  const doc = createDocumentStub();
  withDocument(doc, () => {
    const firstPicks = [];
    const secondPicks = [];
    const first = createTestWheel(doc, {
      selected: 'pistol',
      onSelect: id => firstPicks.push(id),
    });
    const second = createTestWheel(doc, {
      selected: 'pistol',
      onSelect: id => secondPicks.push(id),
    });
    assert.equal(doc.listeners.get('keydown').size, 1);

    const outside = doc.createElement('button');
    doc.body.appendChild(outside);
    dispatchKey(doc, outside, { key: '3', code: 'Digit3' });
    assert.deepEqual(secondPicks, ['smg']);
    assert.deepEqual(firstPicks, []);

    // The older wheel still handles digits while focus is inside it.
    const firstSectors = sectorsOf(first);
    firstSectors[5].focus();
    dispatchKey(doc, doc.activeElement, { key: '6', code: 'Digit6' });
    assert.deepEqual(firstPicks, ['grenade']);
    assert.deepEqual(secondPicks, ['smg']);

    const before = secondPicks.length;
    const input = doc.createElement('input');
    doc.body.appendChild(input);
    input.focus();
    const typed = dispatchKey(doc, input, { key: '4', code: 'Digit4' });
    assert.equal(typed.defaultPrevented, false);
    const modified = dispatchKey(doc, outside, { key: '5', code: 'Digit5', ctrlKey: true });
    assert.equal(modified.defaultPrevented, false);
    assert.equal(secondPicks.length, before);
  });
});

test('preserves click, keycap click, pointerenter and pointerleave behavior', () => {
  const doc = createDocumentStub();
  withDocument(doc, () => {
    const picks = [];
    const wheel = createTestWheel(doc, {
      selected: 'pistol',
      onSelect: id => picks.push(id),
    });
    const sectors = sectorsOf(wheel);
    const rifle = sectors[3];
    const grenade = sectors[5];

    rifle.onclick();
    assert.deepEqual(picks, ['rifle']);
    assert.ok(hasClass(rifle, 'is-selected'));
    assert.equal(rifle.getAttribute('aria-pressed'), 'true');
    assert.equal(rifle.getAttribute('tabindex'), '0');
    assert.equal(sectors[0].getAttribute('aria-pressed'), 'false');

    // Clicking the numbered keycap selects through the join group too, and focus that
    // was already inside the wheel follows the selection.
    const join = partFor(grenade, 'armory-wheel-sector-join');
    sectors[0].focus();
    join.onclick();
    assert.deepEqual(picks, ['rifle', 'grenade']);
    assert.ok(hasClass(grenade, 'is-selected'));
    assert.equal(grenade.getAttribute('tabindex'), '0');
    assert.equal(doc.activeElement, grenade);

    // pointerenter highlights and reports the hovered category; leaving clears hover.
    const heavy = sectors[1];
    const smg = sectors[2];
    heavy.onpointerenter({ target: heavy });
    assert.ok(hasClass(heavy, 'is-hover'));
    assert.deepEqual(picks, ['rifle', 'grenade', 'heavy']);
    heavy.onpointerenter({ target: heavy });
    assert.deepEqual(picks, ['rifle', 'grenade', 'heavy']);
    smg.onpointerenter({ target: smg });
    assert.ok(!hasClass(heavy, 'is-hover'));
    assert.ok(hasClass(smg, 'is-hover'));
    assert.deepEqual(picks, ['rifle', 'grenade', 'heavy', 'smg']);

    // Leaving into a child of the same unit keeps hover; leaving outside clears it.
    const smgLabel = partFor(smg, 'armory-wheel-sector-label');
    smg.onpointerleave({ relatedTarget: smgLabel });
    assert.ok(hasClass(smg, 'is-hover'));
    smg.onpointerleave({ relatedTarget: null });
    assert.ok(!hasClass(smg, 'is-hover'));
    assert.equal(picks.length, 4);
    assert.ok(hasClass(grenade, 'is-selected'));
  });
});

test('uses an inline style when CSP allows it', () => {
  const doc = createDocumentStub({
    csp: "default-src 'self'; style-src 'self' 'unsafe-inline'",
  });
  withDocument(doc, () => {
    const wheel = createTestWheel(doc, { selected: 'pistol' });
    const styles = descendants(wheel).filter(node => node.tagName === 'STYLE');
    assert.equal(styles.length, 1);
    assert.match(styles[0].textContent, /\.armory-wheel-sector:focus-visible/);
  });
});

test('falls back to one adopted stylesheet per document when CSP blocks inline styles', () => {
  const doc = createDocumentStub({
    csp: "default-src 'self'; style-src 'self'",
    adoptedStyleSheets: [{ existing: true }],
  });
  const previousStyleSheet = globalThis.CSSStyleSheet;
  const created = [];
  class FakeStyleSheet {
    constructor() {
      this.text = '';
      this.replaceSyncCount = 0;
      created.push(this);
    }

    replaceSync(text) {
      this.text = text;
      this.replaceSyncCount += 1;
    }
  }
  globalThis.CSSStyleSheet = FakeStyleSheet;
  try {
    withDocument(doc, () => {
      const first = createTestWheel(doc, { selected: 'pistol' });
      const second = createTestWheel(doc, { selected: 'smg' });
      for (const wheel of [first, second]) {
        assert.equal(descendants(wheel).filter(node => node.tagName === 'STYLE').length, 0);
      }
      assert.equal(created.length, 1);
      assert.equal(created[0].replaceSyncCount, 1);
      assert.equal(doc.adoptedStyleSheets.length, 2);
      assert.deepEqual(doc.adoptedStyleSheets[0], { existing: true });
      assert.equal(doc.adoptedStyleSheets[1], created[0]);
      assert.match(created[0].text, /\.armory-wheel-sector\.is-selected:focus-visible/);
    });
  } finally {
    if (previousStyleSheet === undefined) delete globalThis.CSSStyleSheet;
    else globalThis.CSSStyleSheet = previousStyleSheet;
  }
});

test('places each 1-6 keycap on its sector centreline with its label, not the join', () => {
  const doc = createDocumentStub();
  withDocument(doc, () => {
    const wheel = createTestWheel(doc, { selected: 'pistol' });
    const sectors = sectorsOf(wheel);
    const rim = byClass(wheel, 'armory-wheel-rim')[0];
    const rimRadius = Number(rim.getAttribute('r'));
    const center = 360; // viewBox is 0 0 720 720

    const unit = (x, y) => {
      const dx = x - center;
      const dy = y - center;
      return {
        radius: Math.hypot(dx, dy),
        // 0 degrees is 12 o'clock, clockwise positive, matching pointAt().
        angle: (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360,
      };
    };

    assert.equal(sectors.length, 6);
    for (let index = 0; index < sectors.length; index += 1) {
      const sector = sectors[index];
      const expectedAngle = index * 60 + 30;
      const joinAngle = index * 60;
      const label = partFor(sector, 'armory-wheel-sector-label');
      const keyGroup = partFor(sector, 'armory-wheel-sector-join');
      const keycap = keyGroup.children.find(child => hasClass(child, 'armory-wheel-sector-keycap'));

      assert.ok(label, `sector ${index} has a label`);
      assert.ok(keyGroup, `sector ${index} has a keycap group`);
      assert.ok(keycap, `sector ${index} has a keycap`);

      const labelPos = unit(Number(label.getAttribute('x')), Number(label.getAttribute('y')));
      const translate = /^translate\((-?[\d.]+)\s+(-?[\d.]+)\)$/.exec(keyGroup.getAttribute('transform'));
      assert.ok(translate, `sector ${index} keycap group is translated`);
      const keyPos = unit(Number(translate[1]), Number(translate[2]));

      assert.ok(Math.abs(labelPos.angle - expectedAngle) < 0.05, `label ${index} sits at the sector centre`);
      assert.ok(Math.abs(keyPos.angle - expectedAngle) < 0.05, `keycap ${index} sits at the sector centre`);
      assert.ok(Math.abs(labelPos.angle - keyPos.angle) < 0.05, `keycap ${index} shares the label's radial line`);
      assert.ok(Math.abs(keyPos.angle - joinAngle) > 20, `keycap ${index} is no longer on the sector join`);
      assert.ok(Math.abs(labelPos.radius - 240) < 0.05);
      assert.ok(Math.abs(keyPos.radius - 324) < 0.05);

      // The square cap turns with its radial so its corners stay in the band between the
      // sector outer edge (306) and the rim, with clearance for the focus stroke.
      assert.equal(keycap.getAttribute('transform'), `rotate(${expectedAngle})`);
      const width = Number(keycap.getAttribute('width'));
      const height = Number(keycap.getAttribute('height'));
      assert.equal(width, height);
      const half = width / 2;
      const angle = expectedAngle * Math.PI / 180;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const keyX = Number(translate[1]);
      const keyY = Number(translate[2]);
      const cornerRadii = [[-half, -half], [half, -half], [half, half], [-half, half]]
        .map(([lx, ly]) => unit(keyX + lx * cos - ly * sin, keyY + lx * sin + ly * cos).radius);
      const minRadius = Math.min(...cornerRadii);
      const maxRadius = Math.max(...cornerRadii);
      assert.ok(minRadius - 1.1 > 306 + 2.1, `keycap ${index} clears the selected-focus sector stroke`);
      assert.ok(maxRadius + 1.1 < rimRadius - 1.1, `keycap ${index} stays inside the rim`);
      const keyText = keyGroup.children.find(child => hasClass(child, 'armory-wheel-sector-key'));
      assert.equal(keyText.textContent, String(index + 1));
      // The group transform is a translation only, so the digit stays upright.
      assert.match(keyGroup.getAttribute('transform'), /^translate\(/);
    }
  });
});

test('derives selected, hover and focus colours from --armory-wheel-accent with blue fallbacks', () => {
  const doc = createDocumentStub();
  withDocument(doc, () => {
    const wheel = createTestWheel(doc, { selected: 'rifle' });
    const css = descendants(wheel).find(node => node.tagName === 'STYLE').textContent;

    const rootBlock = /(?:^|\n)\.armory-wheel-root\s*\{([^}]+)\}/.exec(css);
    assert.ok(rootBlock, 'root token block exists');
    const supportsBlock = /@supports\s*\(color:\s*color-mix\(in srgb, red 50%, transparent\)\)\s*\{\s*\.armory-wheel-root\s*\{([^}]+)\}\s*\}/.exec(css);
    assert.ok(supportsBlock, 'color-mix @supports override exists');

    const declarations = block => new Map(
      block
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split(';')
        .map(part => part.trim())
        .filter(Boolean)
        .map(part => {
          const index = part.indexOf(':');
          return [part.slice(0, index).trim(), part.slice(index + 1).replace(/\s+/g, ' ').trim()];
        }),
    );
    const rootTokens = declarations(rootBlock[1]);
    const derivedTokens = declarations(supportsBlock[1]);

    // CT blue stays the default and T amber still flows in through --armory-accent.
    assert.equal(rootTokens.get('--armory-wheel-accent'), 'var(--armory-accent, #93c4ff)');
    assert.equal((css.match(/--armory-wheel-accent\s*:/g) ?? []).length, 1, 'accent is never pinned to a fixed colour');

    const derivedNames = [
      '--armory-wheel-accent-fill',
      '--armory-wheel-accent-hover-fill',
      '--armory-wheel-accent-hover-stroke',
      '--armory-wheel-accent-focus-fill',
      '--armory-wheel-accent-glow',
      '--armory-wheel-accent-glow-strong',
      '--armory-wheel-keycap-selected-fill',
      '--armory-wheel-emblem-fill',
    ];
    for (const name of derivedNames) {
      assert.ok(rootTokens.has(name), `${name} keeps a safe fallback`);
      assert.match(rootTokens.get(name), /^rgba\(/, `${name} fallback is a concrete colour`);
      assert.match(
        derivedTokens.get(name) ?? '',
        /^color-mix\(in srgb, var\(--armory-wheel-accent\) \d+%, (?:transparent|#[0-9a-f]{6})\)$/,
        `${name} is derived from --armory-wheel-accent`,
      );
    }

    const rule = selectorPattern => {
      const match = selectorPattern.exec(css);
      assert.ok(match, `rule ${selectorPattern} exists`);
      return declarations(match[1]);
    };

    const selected = rule(/\.armory-wheel-unit \.armory-wheel-sector\.is-selected\s*\{([^}]+)\}/);
    assert.equal(selected.get('fill'), 'var(--armory-wheel-accent-fill)');
    assert.equal(selected.get('stroke'), 'var(--armory-wheel-accent)');

    const selectedHover = rule(/\.armory-wheel-unit \.armory-wheel-sector\.is-selected\.is-hover\s*\{([^}]+)\}/);
    assert.equal(selectedHover.get('fill'), 'var(--armory-wheel-accent-hover-fill)');
    assert.equal(selectedHover.get('stroke'), 'var(--armory-wheel-accent-hover-stroke)');

    const baseFocus = rule(/\.armory-wheel-unit \.armory-wheel-sector:focus-visible,\s*\.armory-wheel-unit \.armory-wheel-sector\.is-selected\.is-hover:focus-visible\s*\{([^}]+)\}/);
    assert.equal(baseFocus.get('filter'), 'drop-shadow(0 0 4px var(--armory-wheel-accent-glow))');

    const selectedFocus = rule(/\.armory-wheel-unit \.armory-wheel-sector\.is-selected:focus-visible,\s*\.armory-wheel-unit \.armory-wheel-sector\.is-selected\.is-hover:focus-visible\s*\{([^}]+)\}/);
    assert.equal(selectedFocus.get('fill'), 'var(--armory-wheel-accent-focus-fill)');
    assert.match(selectedFocus.get('filter') ?? '', /var\(--armory-wheel-accent-glow-strong\)/);

    const selectedKeycap = rule(/\.armory-wheel-unit \.armory-wheel-sector\.is-selected ~ \.armory-wheel-sector-join \.armory-wheel-sector-keycap\s*\{([^}]+)\}/);
    assert.equal(selectedKeycap.get('fill'), 'var(--armory-wheel-keycap-selected-fill)');
    assert.equal(selectedKeycap.get('stroke'), 'var(--armory-wheel-accent)');

    const emblemMark = rule(/\.armory-wheel-emblem-mark\s*\{([^}]+)\}/);
    assert.equal(emblemMark.get('fill'), 'var(--armory-wheel-emblem-fill)');

    // Once the fallback token blocks are removed, no state rule may hard-code the old blue.
    const rulesOnly = css.replace(rootBlock[0], '').replace(supportsBlock[0], '');
    assert.doesNotMatch(rulesOnly, /147,\s*196,\s*255|196,\s*224,\s*255|18,\s*33,\s*49/);
  });
});

test('selected focus differs from unselected focus by ring pattern, fill, label and keycap', () => {
  const doc = createDocumentStub();
  withDocument(doc, () => {
    const wheel = createTestWheel(doc, { selected: 'pistol' });
    const css = descendants(wheel).find(node => node.tagName === 'STYLE').textContent;

    const baseFocus = /\.armory-wheel-unit \.armory-wheel-sector:focus-visible,\s*\.armory-wheel-unit \.armory-wheel-sector\.is-selected\.is-hover:focus-visible\s*\{([^}]+)\}/.exec(css);
    const selectedFocus = /\.armory-wheel-unit \.armory-wheel-sector\.is-selected:focus-visible,\s*\.armory-wheel-unit \.armory-wheel-sector\.is-selected\.is-hover:focus-visible\s*\{([^}]+)\}/.exec(css);
    assert.ok(baseFocus, 'unselected focus rule exists');
    assert.ok(selectedFocus, 'selected focus rule exists');

    const declarations = block => new Map(
      block
        .split(';')
        .map(part => part.trim())
        .filter(Boolean)
        .map(part => {
          const index = part.indexOf(':');
          return [part.slice(0, index).trim(), part.slice(index + 1).replace(/\s+/g, ' ').trim()];
        }),
    );
    const base = declarations(baseFocus[1]);
    const selected = declarations(selectedFocus[1]);

    assert.equal(base.get('stroke-dasharray'), '12 7', 'unselected focus draws a dashed ring');
    assert.equal(selected.get('stroke-dasharray'), 'none', 'selected focus draws a solid ring');
    assert.ok(selected.has('fill'), 'selected focus adds its own wedge fill');
    assert.notEqual(selected.get('fill'), base.get('fill'));
    assert.ok(selected.has('filter'), 'selected focus adds its own halo');
    assert.notEqual(selected.get('filter'), base.get('filter'));
    // Guard against regressing to "same ring, slightly thicker stroke".
    const shapeAndColourChanges = ['stroke-dasharray', 'fill', 'filter']
      .filter(name => base.get(name) !== selected.get(name));
    assert.ok(shapeAndColourChanges.length >= 2);

    assert.match(
      css,
      /\.armory-wheel-sector\.is-selected:focus-visible ~ \.armory-wheel-sector-label[^{]*\{[^}]*text-decoration-style:\s*double/,
    );
    assert.match(
      css,
      /\.armory-wheel-sector\.is-selected:focus-visible ~ \.armory-wheel-sector-join \.armory-wheel-sector-keycap[^{]*\{[^}]*fill:\s*var\(--armory-wheel-accent\)/,
    );
  });
});
