import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import {
  createGlovePicker,
  GLOVE_PICKER_FAMILIES,
  GLOVE_PICKER_STYLE_HASH,
} from '../src/glove-picker.mjs';
import { GLOVE_EXPORTED_LAYERS, GLOVE_SKIN_BY_ID, GLOVE_SKINS } from '../src/glove-skins.mjs';

// The picker only calls document.createElement, so the same small element stub
// as tests/armory-panel.test.mjs is enough to inspect the rendered tree.
function createDocumentStub({ csp = null } = {}) {
  const doc = {
    adoptedStyleSheets: [],
    createElement(tagName) {
      const attributes = new Map();
      const element = {
        tagName: String(tagName).toUpperCase(),
        className: '',
        textContent: '',
        children: [],
        parentNode: null,
        ownerDocument: doc,
        style: {},
        tabIndex: 0,
        type: '',
        title: '',
        src: '',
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
          element.focused = true;
        },
      };
      return element;
    },
  };
  if (csp != null) {
    const meta = {
      getAttribute(name) {
        if (name === 'http-equiv') return 'Content-Security-Policy';
        if (name === 'content') return csp;
        return null;
      },
    };
    doc.querySelectorAll = selector => (selector === 'meta[http-equiv]' ? [meta] : []);
  }
  return doc;
}

function withDocument(doc, run) {
  const previous = globalThis.document;
  globalThis.document = doc;
  try {
    run();
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
}

const originalDocument = globalThis.document;
globalThis.document = createDocumentStub();
after(() => {
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
});

// [layer id, tab name, authored family, model, skin count, colour preview count]
const EXPECTED_FAMILIES = [
  ['hardknuckle', 'Hardknuckle', 'Default', 'glove_hardknuckle', 1, 1],
  ['fingerless', 'Fingerless', 'Default', 'glove_fingerless', 1, 1],
  ['sporty', 'Sport', 'Sport Gloves', 'glove_sporty', 19, 19],
  ['slick', 'Driver', 'Driver Gloves', 'glove_slick', 20, 12],
  ['specialist', 'Specialist', 'Specialist Gloves', 'glove_specialist', 19, 18],
  ['handwrap', 'Hand Wraps', 'Hand Wraps', 'glove_handwrap', 12, 10],
  ['motorcycle', 'Moto', 'Moto Gloves', 'glove_motorcycle', 12, 11],
  ['bloodhound', 'Bloodhound', 'Bloodhound Gloves', 'glove_bloodhound', 8, 4],
  ['brokenfang', 'Broken Fang', 'Broken Fang Gloves', 'glove_brokenfang', 4, 3],
];
const familyById = id => GLOVE_PICKER_FAMILIES.find(family => family.id === id);

function descendants(element) {
  const found = [];
  for (const child of element.children) found.push(child, ...descendants(child));
  return found;
}

function byClass(element, className) {
  return descendants(element).filter(node => node.className.split(/\s+/).includes(className));
}

function click(element) {
  element.onclick();
}

function tabNamed(picker, name) {
  return byClass(picker, 'glove-picker-tab').find(tab => tab.children[0].textContent === name);
}

function metaOf(tile) {
  return descendants(tile).find(node => node.className === 'glove-picker-skin-meta').textContent;
}

test('renders the nine exported glove layers with their real skin counts', () => {
  assert.deepEqual(GLOVE_EXPORTED_LAYERS, EXPECTED_FAMILIES.map(([id]) => id));
  assert.deepEqual(
    GLOVE_PICKER_FAMILIES.map(family => [
      family.id, family.name, family.family, family.model, family.skins.length,
      family.skins.filter(skin => skin.previewColorTexture).length,
    ]),
    EXPECTED_FAMILIES,
  );
  for (const family of GLOVE_PICKER_FAMILIES) {
    assert.equal(family.glove, family.id, `${family.id} is grouped by its exported layer`);
    assert.ok(family.hint, `${family.id} carries a tab hint`);
    assert.equal(family.skins.length, family.skins.filter(skin => skin.glove === family.glove).length,
      `${family.id} only holds kits bound to ${family.glove}`);
    for (const skin of family.skins) {
      assert.equal(skin.glove, family.glove, `${skin.id} is listed under its authored layer`);
    }
  }
  const listed = GLOVE_PICKER_FAMILIES.flatMap(family => family.skins.map(skin => skin.id));
  assert.equal(listed.length, GLOVE_SKINS.length, 'every inventory entry appears exactly once');
  assert.deepEqual(new Set(listed), new Set(GLOVE_SKINS.map(skin => skin.id)));
  assert.equal(EXPECTED_FAMILIES.reduce((sum, row) => sum + row[4], 0), 96);
  assert.equal(EXPECTED_FAMILIES.reduce((sum, row) => sum + row[5], 0), 79,
    '79 paint kits have decoded colour previews');

  const picker = createGlovePicker();
  const styles = descendants(picker).filter(node => node.tagName === 'STYLE');
  const tabs = byClass(picker, 'glove-picker-tab');

  assert.equal(picker.className, 'glove-picker');
  assert.equal(picker.getAttribute('aria-label'), 'Glove styles and skins');
  assert.equal(styles.length, 1);
  assert.ok(styles[0].textContent.includes('.glove-picker {'));
  assert.ok(styles[0].hasAttribute('data-glove-picker'));
  assert.deepEqual(tabs.map(tab => tab.children[0].textContent), EXPECTED_FAMILIES.map(row => row[1]));
  assert.deepEqual(tabs.map(tab => tab.children[1].textContent), EXPECTED_FAMILIES.map(row => String(row[4])));
  assert.deepEqual(tabs.map(tab => tab.title), GLOVE_PICKER_FAMILIES.map(family => family.hint));
  assert.deepEqual(tabs.map(tab => tab.getAttribute('aria-label')),
    EXPECTED_FAMILIES.map(row => `${row[1]}, ${row[4]} ${row[4] === 1 ? 'skin' : 'skins'}`));
  assert.deepEqual(tabs.map(tab => tab.getAttribute('aria-selected')),
    EXPECTED_FAMILIES.map((_, index) => String(index === 0)));
  assert.equal(byClass(picker, 'glove-picker-skin').length, 1);
  assert.equal(picker.getAttribute('data-family'), 'hardknuckle');
});

test('switching families renders that layer and leaves the selection alone', () => {
  const picks = [];
  const picker = createGlovePicker({ onSelect: (...args) => picks.push(args) });
  const tabs = byClass(picker, 'glove-picker-tab');

  // Sport holds only its 19 authored Sport Gloves now.
  click(tabNamed(picker, 'Sport'));
  assert.equal(picker.getAttribute('data-family'), 'sporty');
  assert.deepEqual(tabs.map(tab => tab.getAttribute('aria-selected')),
    EXPECTED_FAMILIES.map(row => String(row[0] === 'sporty')));
  assert.equal(byClass(picker, 'glove-picker-skin').length, 19);
  assert.deepEqual(picks, []);

  const sportNames = byClass(picker, 'glove-picker-skin-name').map(node => node.textContent);
  assert.ok(sportNames.includes('Frosty'));
  assert.ok(sportNames.includes('Black Webbing Yellow'));
  const sportTiles = byClass(picker, 'glove-picker-skin');
  assert.equal(sportTiles[0].getAttribute('data-skin'), 'sport-beadwork-diamonds-purple');
  assert.equal(sportTiles.some(tile => tile.getAttribute('data-skin') === 'driver-black'), false,
    'Driver kits are no longer filed under Sport');
  assert.equal(byClass(picker, 'glove-picker-swatch-img').length, 19,
    'one preview image per decoded Sport kit');

  // Driver shows all 20 authored Driver Gloves, including the tint-only Black kit.
  click(tabNamed(picker, 'Driver'));
  assert.equal(picker.getAttribute('data-family'), 'slick');
  assert.equal(byClass(picker, 'glove-picker-skin').length, 20);
  const driverTiles = byClass(picker, 'glove-picker-skin');
  assert.equal(driverTiles[0].getAttribute('data-skin'), 'driver-black');
  assert.ok(byClass(picker, 'glove-picker-skin-name').map(node => node.textContent).includes('Black'));
  const driverTile = driverTiles.find(tile => tile.getAttribute('data-skin') === 'driver-black');
  assert.equal(metaOf(driverTile), 'Paint kit', 'an authored Driver kit needs no cross-family label');
  assert.equal(descendants(driverTile)
    .filter(node => node.className === 'glove-picker-swatch-img').length, 0,
  'a tint-only kit does not request a preview image');
  assert.match(descendants(driverTile)
    .find(node => node.className === 'glove-picker-swatch').style.background,
  /^linear-gradient\(/);
  assert.equal(byClass(picker, 'glove-picker-swatch-img').length, 12,
    '12 Driver kits have decoded colour previews');
  assert.equal(byClass(picker, 'glove-picker-swatch').length, 20);
  assert.deepEqual(picks, []);

  // The bloodhound layer carries both authored families; Hydra tiles say so.
  click(tabNamed(picker, 'Bloodhound'));
  assert.equal(picker.getAttribute('data-family'), 'bloodhound');
  const bloodhoundTiles = byClass(picker, 'glove-picker-skin');
  assert.equal(bloodhoundTiles.length, 8);
  assert.equal(bloodhoundTiles[0].getAttribute('data-skin'), 'bloodhound-black-silver');
  assert.equal(metaOf(bloodhoundTiles.find(tile => tile.getAttribute('data-skin') === 'bloodhound-black-silver')),
    'Paint kit');
  assert.equal(metaOf(bloodhoundTiles.find(tile => tile.getAttribute('data-skin') === 'hydra-black-green')),
    'Hydra');
  assert.equal(byClass(picker, 'glove-picker-swatch-img').length, 4);
  assert.deepEqual(picks, []);
});

test('starts on the family that owns the selected skin and marks only that tile', () => {
  const picker = createGlovePicker({ selected: 'sport-frosty' });
  const tabs = byClass(picker, 'glove-picker-tab');
  const tiles = byClass(picker, 'glove-picker-skin');

  assert.deepEqual(tabs.map(tab => tab.getAttribute('aria-selected')),
    EXPECTED_FAMILIES.map(row => String(row[0] === 'sporty')));
  assert.equal(tiles.length, 19);
  assert.equal(tiles.filter(tile => tile.getAttribute('aria-pressed') === 'true').length, 1);
  assert.equal(tiles.find(tile => tile.getAttribute('aria-pressed') === 'true').getAttribute('data-skin'), 'sport-frosty');
  assert.equal(byClass(picker, 'glove-picker-selected')[0].textContent, 'Sport Gloves | Frosty');
  assert.equal(byClass(picker, 'glove-picker-swatch-img').length, 19);

  const driver = createGlovePicker({ selected: 'driver-black' });
  const driverTabs = byClass(driver, 'glove-picker-tab');
  const driverTiles = byClass(driver, 'glove-picker-skin');
  assert.deepEqual(driverTabs.map(tab => tab.getAttribute('aria-selected')),
    EXPECTED_FAMILIES.map(row => String(row[0] === 'slick')));
  assert.equal(driverTiles.length, 20);
  assert.deepEqual(driverTiles
    .filter(tile => tile.getAttribute('aria-pressed') === 'true')
    .map(tile => tile.getAttribute('data-skin')), ['driver-black']);
  assert.equal(byClass(driver, 'glove-picker-selected')[0].textContent, 'Driver Gloves | Black');

  const hydra = createGlovePicker({ selected: 'hydra-black-green' });
  assert.equal(hydra.getAttribute('data-family'), 'bloodhound');
  assert.equal(byClass(hydra, 'glove-picker-skin').length, 8);
  assert.equal(byClass(hydra, 'glove-picker-selected')[0].textContent,
    GLOVE_SKIN_BY_ID.get('hydra-black-green').name);

  // The family that owns the selected skin wins over a conflicting requested style.
  const mismatched = createGlovePicker({
    selected: { skin: 'hand-wraps-camo-grey', family: 'sporty' },
  });
  assert.equal(mismatched.getAttribute('data-family'), 'handwrap');
  assert.equal(byClass(mismatched, 'glove-picker-selected')[0].textContent, 'Hand Wraps | Camo Grey');

  // With no visible skin, a layer id or authored family name selects the tab.
  const byLayer = createGlovePicker({ selected: { family: 'slick' } });
  assert.equal(byLayer.getAttribute('data-family'), 'slick');
  assert.equal(byClass(byLayer, 'glove-picker-selected')[0].textContent, 'No skin selected');
  const byFamily = createGlovePicker({ selected: { family: 'Driver Gloves' } });
  assert.equal(byFamily.getAttribute('data-family'), 'slick');
  assert.equal(byClass(byFamily, 'glove-picker-skin').length, 20);
});

test('a tile click reports (skinId, skin, family) with the authored layer metadata', () => {
  const picks = [];
  const picker = createGlovePicker({
    styles: [{ id: 'demo', name: 'Demo', skins: ['sport-frosty', 'sport-green'] }],
    onSelect: (...args) => picks.push(args),
  });
  const tiles = byClass(picker, 'glove-picker-skin');

  assert.equal(tiles.length, 2);
  assert.equal(picks.length, 0);
  click(tiles[1]);

  assert.equal(picks.length, 1);
  assert.equal(picks[0][0], 'sport-green');
  assert.equal(picks[0][1].id, 'sport-green');
  assert.equal(picks[0][2].id, 'demo');
  assert.equal(picks[0][2].glove, 'sporty', 'custom families derive layer metadata from their skins');
  assert.equal(picks[0][2].model, 'glove_sporty');
  assert.deepEqual(tiles.map(tile => tile.getAttribute('aria-pressed')), ['false', 'true']);
  assert.equal(byClass(picker, 'glove-picker-selected')[0].textContent, 'Sport Gloves | Green');

  const defaultPicks = [];
  const pickerDefault = createGlovePicker({ selected: 'driver-black', onSelect: (...args) => defaultPicks.push(args) });
  nodePick(pickerDefault, 'driver-black');
  assert.equal(defaultPicks.length, 1);
  assert.equal(defaultPicks[0][0], 'driver-black');
  assert.equal(defaultPicks[0][1].glove, 'slick');
  assert.equal(defaultPicks[0][2].id, 'slick');
  assert.equal(defaultPicks[0][2].glove, 'slick');
  assert.equal(defaultPicks[0][2].model, 'glove_slick');
  assert.equal(defaultPicks[0][2].family, 'Driver Gloves');
});

function nodePick(picker, skinId) {
  const tile = byClass(picker, 'glove-picker-skin').find(node => node.getAttribute('data-skin') === skinId);
  assert.ok(tile, `missing tile ${skinId}`);
  click(tile);
}

test('tab arrow keys move focus and the active panel', () => {
  const picker = createGlovePicker();
  const tabs = byClass(picker, 'glove-picker-tab');
  const selection = id => EXPECTED_FAMILIES.map(row => String(row[0] === id));
  let prevented = 0;
  tabs[0].onkeydown({ key: 'ArrowRight', preventDefault: () => { prevented += 1; } });

  assert.equal(prevented, 1);
  assert.deepEqual(tabs.map(tab => tab.getAttribute('aria-selected')), selection('fingerless'));
  assert.equal(tabs[1].focused, true);
  assert.equal(picker.getAttribute('data-family'), 'fingerless');

  tabs[1].onkeydown({ key: 'End', preventDefault: () => { prevented += 1; } });
  assert.deepEqual(tabs.map(tab => tab.getAttribute('aria-selected')), selection('brokenfang'));
  assert.equal(tabs[8].focused, true);
  assert.equal(picker.getAttribute('data-family'), 'brokenfang');
  assert.equal(byClass(picker, 'glove-picker-skin').length, 4);

  tabs[8].onkeydown({ key: 'ArrowRight', preventDefault: () => { prevented += 1; } });
  assert.deepEqual(tabs.map(tab => tab.getAttribute('aria-selected')), selection('hardknuckle'));
  assert.equal(tabs[0].focused, true);
  assert.equal(picker.getAttribute('data-family'), 'hardknuckle');
});

test('accepts layer ids, authored family names and selection metadata', () => {
  const driver = createGlovePicker({
    styles: ['Driver Gloves'],
    selected: { skin: 'driver-black', family: 'Driver Gloves' },
  });

  assert.equal(byClass(driver, 'glove-picker-tab').length, 1);
  assert.equal(byClass(driver, 'glove-picker-tab')[0].children[0].textContent, 'Driver');
  assert.equal(byClass(driver, 'glove-picker-tab')[0].title, 'Driver Gloves layer');
  assert.equal(byClass(driver, 'glove-picker-skin').length, 20);
  assert.equal(driver.getAttribute('data-family'), 'slick');
  assert.equal(byClass(driver, 'glove-picker-selected')[0].textContent, 'Driver Gloves | Black');
  assert.deepEqual(
    byClass(driver, 'glove-picker-skin')
      .filter(tile => tile.getAttribute('aria-pressed') === 'true')
      .map(tile => tile.getAttribute('data-skin')),
    ['driver-black'],
  );

  // Every layer id/name resolves to its exported family with the same counts.
  for (const [id, name, , , count] of EXPECTED_FAMILIES) {
    for (const token of [id, name]) {
      const picker = createGlovePicker({ styles: [token] });
      assert.equal(picker.getAttribute('data-family'), id, `${token} selects ${id}`);
      assert.equal(byClass(picker, 'glove-picker-skin').length, count, `${token} count`);
    }
  }
  const sportAlias = createGlovePicker({ styles: ['sport'] });
  assert.equal(sportAlias.getAttribute('data-family'), 'sporty');
  assert.equal(byClass(sportAlias, 'glove-picker-skin').length, 19);

  // Hydra Gloves is a real GLOVE_SKINS family on the shared bloodhound layer.
  const hydra = createGlovePicker({
    styles: ['Hydra Gloves'],
    selected: { skin: 'hydra-black-green', family: 'Hydra Gloves' },
  });
  assert.equal(byClass(hydra, 'glove-picker-tab').length, 1);
  assert.equal(byClass(hydra, 'glove-picker-tab')[0].children[0].textContent, 'Hydra Gloves');
  assert.equal(byClass(hydra, 'glove-picker-skin').length, 4);
  assert.equal(hydra.getAttribute('data-family'), 'hydra-gloves');
  assert.equal(byClass(hydra, 'glove-picker-selected')[0].textContent,
    GLOVE_SKIN_BY_ID.get('hydra-black-green').name);
  assert.equal(byClass(hydra, 'glove-picker-skin').every(tile => metaOf(tile) === 'Paint kit'), true);

  // Explicit object styles group by their declared layer and derive metadata.
  const byGlove = createGlovePicker({
    styles: [
      { id: 'blood', name: 'Blood layer', glove: 'bloodhound' },
      { id: 'family', name: 'Driver family', family: 'Driver Gloves' },
    ],
  });
  const objectTabs = byClass(byGlove, 'glove-picker-tab');
  assert.deepEqual(objectTabs.map(tab => tab.children[0].textContent), ['Blood layer', 'Driver family']);
  assert.deepEqual(objectTabs.map(tab => tab.children[1].textContent), ['8', '20']);
  assert.equal(byGlove.getAttribute('data-family'), 'blood');
  click(objectTabs[1]);
  assert.equal(byGlove.getAttribute('data-family'), 'family');
  const familyTile = byClass(byGlove, 'glove-picker-skin').find(tile => tile.getAttribute('data-skin') === 'driver-black');
  assert.equal(familyTile.getAttribute('data-skin'), 'driver-black');
  const picks = [];
  const probe = createGlovePicker({
    styles: [{ id: 'family', name: 'Driver family', family: 'Driver Gloves' }],
    onSelect: (...args) => picks.push(args),
  });
  click(byClass(probe, 'glove-picker-skin').find(tile => tile.getAttribute('data-skin') === 'driver-black'));
  assert.equal(picks[0][2].glove, 'slick', 'family-named styles derive their exported layer');
  assert.equal(picks[0][2].model, 'glove_slick');
  assert.equal(picks[0][2].family, 'Driver Gloves');
});

test('unknown and empty styles render designed empty states', () => {
  const empty = createGlovePicker({ styles: [] });
  assert.equal(byClass(empty, 'glove-picker-tab').length, 0);
  assert.equal(byClass(empty, 'glove-picker-empty')[0].textContent, 'No glove styles available.');
  assert.equal(empty.getAttribute('data-empty'), 'true');

  const noSkins = createGlovePicker({ styles: [{ id: 'missing', name: 'Missing' }] });
  assert.equal(byClass(noSkins, 'glove-picker-tab').length, 1);
  assert.equal(byClass(noSkins, 'glove-picker-empty')[0].textContent, 'No skins in this family.');
});

test('the module imports the inventory and never app.mjs', async () => {
  const source = await readFile(new URL('../src/glove-picker.mjs', import.meta.url), 'utf8');
  assert.match(source, /from '\.\/glove-skins\.mjs'/);
  assert.ok(!source.includes('app.mjs'));
  assert.ok(!/from '\.\/app/.test(source));
});

test('the embedded stylesheet hash matches the module and index.html CSP', async () => {
  const source = await readFile(new URL('../src/glove-picker.mjs', import.meta.url), 'utf8');
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const marker = 'const GLOVE_PICKER_CSS = `';
  const start = source.indexOf(marker);
  assert.ok(start >= 0, 'GLOVE_PICKER_CSS block exists');
  const from = start + marker.length;
  const end = source.indexOf('`;', from);
  assert.ok(end > from, 'GLOVE_PICKER_CSS block terminates');
  const css = source.slice(from, end);
  const hash = `sha256-${createHash('sha256').update(css, 'utf8').digest('base64')}`;

  assert.equal(GLOVE_PICKER_STYLE_HASH, hash, 'exported hash matches the CSS text');
  assert.ok(html.includes(`style-src 'self' '${hash}'`),
    'index.html style-src lists the picker style hash');
  assert.ok(!/style-src[^;]*'unsafe-inline'/.test(html), 'CSP stays free of unsafe-inline');
});

test('keeps the inline style element when the CSP lists its hash', () => {
  const doc = createDocumentStub({
    csp: `default-src 'none'; style-src 'self' '${GLOVE_PICKER_STYLE_HASH}'`,
  });
  withDocument(doc, () => {
    const picker = createGlovePicker();
    const styles = descendants(picker).filter(node => node.tagName === 'STYLE');
    assert.equal(styles.length, 1);
    assert.equal(styles[0].getAttribute('data-glove-picker'), '');
    assert.ok(styles[0].textContent.includes('.glove-picker {'));
    assert.equal(doc.adoptedStyleSheets.length, 0);
  });
});

test('adopts one constructable sheet when a host CSP refuses inline styles', () => {
  const doc = createDocumentStub({ csp: "default-src 'none'; style-src 'self'" });
  const previousSheet = globalThis.CSSStyleSheet;
  globalThis.CSSStyleSheet = class {
    constructor() {
      this.cssText = '';
    }
    replaceSync(value) {
      this.cssText = value;
    }
  };
  try {
    withDocument(doc, () => {
      const first = createGlovePicker();
      const second = createGlovePicker({ selected: 'sport-frosty' });
      assert.equal(descendants(first).filter(node => node.tagName === 'STYLE').length, 0);
      assert.equal(descendants(second).filter(node => node.tagName === 'STYLE').length, 0);
      assert.equal(doc.adoptedStyleSheets.length, 1, 'one sheet reused for later instances');
      assert.ok(doc.adoptedStyleSheets[0].cssText.includes('.glove-picker {'));
      assert.ok(doc.adoptedStyleSheets[0].cssText.includes('glove-picker-skin'));
    });
  } finally {
    if (previousSheet === undefined) delete globalThis.CSSStyleSheet;
    else globalThis.CSSStyleSheet = previousSheet;
  }
});
