import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

/** Commas inside brackets belong to the selector or the value. */
function pieces(text, separator) {
  const out = [];
  let depth = 0, from = 0;
  for (let i = 0; i < text.length; i++) {
    if ('([{'.includes(text[i])) depth++;
    else if (')]}'.includes(text[i])) depth--;
    else if (text[i] === separator && !depth) { out.push(text.slice(from, i)); from = i + 1; }
  }
  return [...out, text.slice(from)].map(part => part.trim()).filter(Boolean);
}

/** Every selector with what it paints, in the order of the stylesheet. */
function rules(css) {
  const list = [];
  for (const [, selectors, body] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const paints = pieces(body, ';').map(line => line.split(':')[0].trim())
      .map(name => name.startsWith('background') ? 'background' : name).filter(name => ['background', 'color', 'box-shadow', 'border-color'].includes(name));
    for (const selector of pieces(selectors, ',')) list.push({ selector, paints, at: list.length });
  }
  return list;
}

const ON = /:checked|\.is-(?:animated|keyed)|\[aria-(?:checked|pressed|selected)=true\]/g;
const weight = selector => {
  const plain = selector.replace(/:where\([^()]*(?:\([^()]*\)[^()]*)*\)/g, '').replace(/:not\(([^()]*)\)/g, (_, inner) => ` ${pieces(inner, ',')[0]}`);
  const ids = plain.match(/#[\w-]+/g)?.length ?? 0;
  const classes = plain.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g)?.length ?? 0;
  const names = plain.replace(/\[[^\]]+\]/g, '').match(/(?:^|[\s>+~])[a-z][\w-]*/g)?.length ?? 0;
  return ids * 10_000 + classes * 100 + names;
};
const bare = selector => selector.replace(/:not\([^()]*\)/g, '').replace(/:hover/g, '').replace(ON, '').replace(/\s+/g, ' ').trim();

/** Rules for the mouse that paint over the look of something that is on. */
function hidden(css) {
  const all = rules(css), found = [];
  for (const on of all.filter(rule => rule.selector.match(ON) && !rule.selector.includes(':hover'))) {
    for (const hover of all.filter(rule => rule.selector.includes(':hover') && bare(rule.selector) === bare(on.selector))) {
      if (hover.selector.replace(/:not\([^()]*\)/g, '').match(ON)) continue;
      const states = on.selector.match(ON);
      if ([...hover.selector.matchAll(/:not\(([^()]*)\)/g)].some(([, inner]) => states.some(state => inner.includes(state)))) continue;
      const wins = weight(hover.selector) - weight(on.selector) || hover.at - on.at;
      const lost = on.paints.filter(name => hover.paints.includes(name)).filter(name => !all.some(rule => rule.paints.includes(name)
        && rule.selector.includes(':hover') && rule.selector.replace(/:not\([^()]*\)/g, '').match(ON) && bare(rule.selector) === bare(on.selector)));
      if (wins > 0 && lost.length) found.push(`${hover.selector} hides ${lost.join(', ')} of ${on.selector}`);
    }
  }
  return found;
}

test('the check itself sees a switch that looks off under the mouse', () => {
  const on = 'input:checked { background: red; }';
  assert.equal(hidden(`input:hover:not(:disabled) { background: grey; } ${on}`).length, 1);
  assert.equal(hidden(`input:hover:not(:disabled, :checked) { background: grey; } ${on}`).length, 0);
  assert.equal(hidden(`input:hover:not(:disabled) { background: grey; } ${on} input:checked:hover:not(:disabled) { background: pink; }`).length, 0);
  assert.equal(hidden(`button:hover { color: grey; } button[aria-pressed=true] { color: red; }`).length, 0);
});

test('what is on still looks on while the mouse is on it, in the editor and the take list', async () => {
  const css = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.deepEqual(hidden(css).filter(line => /screen-review|take-manager/.test(line)), []);
});
