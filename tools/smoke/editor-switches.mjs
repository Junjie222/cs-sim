// Clicks every switch and every button that stays pressed in the editor's panel, with a pointer that stays where it is, and compares what
// is painted with what is set. Then it looks up settings in the panel's search field.
//   node tools/smoke/editor-switches.mjs <take.json> <output folder>
import { openKit } from './film-kit.mjs';
import { ROOMS } from '../../src/editor-rooms.mjs';

/** The checks alone, for a run that has the editor open already. */
export async function checkSwitches({ evaluate, send, page, check, sleep }) {
  const mouse = (type, x, y, more = {}) => send('Input.dispatchMouseEvent', { type, x, y, ...more });
  // What a switch looks like: the knob's side, or the paint of a button.
  const look = id => evaluate(`(() => { const node = document.querySelector('[data-smoke="${id}"]'); if (!node) return null; const style = getComputedStyle(node);
    return { on: node.matches('input') ? node.checked : ['aria-pressed', 'aria-checked', 'aria-selected'].some(name => node.getAttribute(name) === 'true'), hover: node.matches(':hover') || Boolean(node.closest('label')?.matches(':hover')),
      right: /at (calc\\(100% - 9px\\)|calc\\(-9px \\+ 100%\\))/.test(style.backgroundImage), paint: [style.backgroundImage, style.backgroundColor, style.color, style.boxShadow].join(' ') }; })()`);
  const find = (selector, room) => evaluate(`[...document.querySelectorAll('.ed-page[data-page="${room}"] ${selector}')].filter(node => node.offsetParent && !node.disabled).map((node, i) => { node.dataset.smoke = '${room}-' + i;
    return [node.dataset.smoke, (node.closest('label') ?? node).textContent.trim().slice(0, 40) || node.title]; })`);
  const click = async id => {
    const at = await evaluate(`(() => { const node = document.querySelector('[data-smoke="${id}"]'); if (!node?.offsetParent) return null; node.scrollIntoView({ block: 'center' }); const box = node.getBoundingClientRect(); return [box.left + box.width / 2, box.top + box.height / 2]; })()`);
    if (!at) return null;
    await mouse('mouseMoved', ...at);
    await mouse('mousePressed', ...at, { button: 'left', clickCount: 1 });
    await mouse('mouseReleased', ...at, { button: 'left', clickCount: 1 });
    await sleep(230);
    await evaluate(`document.querySelector('dialog[open]')?.close(), true`);
    return look(id);
  };
  for (const { id: room } of ROOMS) {
    await check(`switches-${room}`, async () => {
      await page(room);
      const boxes = await find('input[type=checkbox]', room), wrong = [], seen = [];
      for (const [id, name] of boxes) {
        for (let turn = 0; turn < 2; turn++) {
          const now = await click(id);
          if (!now) { seen.push(`${name}: gone`); break; }
          if (now.right !== now.on || !now.hover) wrong.push(`${name}: ${JSON.stringify(now)}`);
        }
        seen.push(name);
      }
      if (wrong.length) throw new Error(wrong.join('\n'));
      return seen;
    });
    await check(`pressed-${room}`, async () => {
      await page(room);
      const buttons = await find('button[aria-pressed]', room), wrong = [], seen = [];
      for (const [id, name] of buttons) {
        const before = await look(id), after = await click(id);
        // One of a group stays on when it is clicked again; only a change has to be seen.
        if (before && after && before.on !== after.on) { seen.push(name); if (before.paint === after.paint) wrong.push(name); await click(id); }
      }
      if (wrong.length) throw new Error(wrong.join('\n'));
      return seen;
    });
  }
  const type = text => evaluate(`(() => { const field = document.getElementById('ed-find'); field.focus(); field.value = ${JSON.stringify(text)}; field.dispatchEvent(new Event('input', { bubbles: true }));
    return [...document.querySelectorAll('#ed-find-list .ed-palette-row')].slice(0, 3).map(row => row.children[0].textContent + ' (' + row.children[1].textContent + ')'); })()`);
  const enter = code => evaluate(`document.getElementById('ed-find').dispatchEvent(new KeyboardEvent('keydown', { code: '${code}', key: '${code}', bubbles: true, cancelable: true })), true`);
  await check('search', async () => {
    await page('camera');
    const found = {};
    for (const [text, part] of [['kill feed', 'Kill feed'], ['killfeed', 'Kill feed'], ['hud', 'HUD'], ['crosshair', 'Crosshair'], ['viewmodel', 'Viewmodel'], ['ragdoll', 'Ragdolls'], ['dof', 'Depth of field'], ['x-ray', 'X-ray'], ['slow motion', 'Speed'], ['how bodies fall', 'Ragdolls'], ['things that go off', 'Effects']]) {
      found[text] = await type(text);
      if (!found[text].some(row => row.startsWith(part))) throw new Error(`${text}: ${found[text].join(', ')}`);
    }
    await type('killfeed');
    await enter('Enter');
    await sleep(300);
    const shown = await evaluate(`({ hud: !document.getElementById('editor-hud').hidden, focus: document.activeElement.id, list: document.getElementById('ed-find-list').hidden, field: document.getElementById('ed-find').value })`);
    if (!shown.hud || shown.focus !== 'video-killfeed' || !shown.list || shown.field) throw new Error(JSON.stringify(shown));
    return found;
  });
}

if (process.argv[1]?.endsWith('editor-switches.mjs')) {
  const [take, out] = process.argv.slice(2);
  const kit = await openKit(take, out, { size: '1600x900' });
  try { await checkSwitches(kit); } finally { await kit.close(); }
  process.exit(kit.results.failed.length ? 1 : 0);
}
