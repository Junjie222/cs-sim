// Checks the director's later features the way a person would use them, in an off-screen, unfocusable window (see app-session.mjs): the list
// of moments and the clips made from it, zoom and shake on kills, the camera in the graph, the player's path, the render list and what
// comes with them. Needs a page built for these checks. `parts` picks some of the checks.
// usage: node tools/smoke/director-gaps.mjs <take.json> <output dir> [part,part]
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { differ, openKit, readPng, smallExport } from './film-kit.mjs';

const [takePath, outDir, wanted = ''] = process.argv.slice(2);
const parts = wanted.split(',').filter(Boolean);
const kit = await openKit(takePath, outDir);
const { evaluate, go, page, check, shot, command, status, sleep, total, seekAt, grab, undoAll } = kit;
const film = part => evaluate(`JSON.parse(JSON.stringify(window.__rv.editor.film.${part} ?? null))`);
const steps = () => evaluate(`window.__rv.editor.steps.filter(step => step.done).length`);
const look = patch => evaluate(`window.__rv.editor.updateLook('Look', ${JSON.stringify(patch)})`);
const rows = () => evaluate(`[...document.querySelectorAll('.moments-row')].map(row => row.innerText.replace(/\\s+/g, ' ').trim())`);
const press = (index, name) => evaluate(`(() => { const row = document.querySelectorAll('.moments-row')[${index}]; [...row.querySelectorAll('.moments-do')].find(node => node.textContent === ${JSON.stringify(name)}).click(); return true; })()`);
const menu = () => evaluate(`[...document.querySelectorAll('#ed-context-menu .ed-menu-item')].map(item => item.textContent + (item.disabled ? ' (off)' : ''))`);
const choose = label => evaluate(`(() => { const item = [...document.querySelectorAll('#ed-context-menu .ed-menu-item')].find(item => item.textContent.startsWith(${JSON.stringify(label)})); if (!item) throw new Error('no item'); item.click(); return true; })()`);
const camera = () => evaluate(`(() => { const { position: p, quaternion: q, fov } = window.__rv.view.camera; return { p: p.toArray(), q: q.toArray(), fov }; })()`);
const part = (name, run) => !parts.length || parts.includes(name) ? run() : undefined;
const kills = await evaluate(`(() => { const rv = window.__rv; return [...document.querySelectorAll('.marker.kill')].map(node => parseFloat(node.style.left) / 100 * rv.editor.duration); })()`);
kit.results.kills = kills;

try {
  await smallExport(kit);
  await page('camera');
  await part('moments', async () => {
    await check('moments', async () => {
      await shot('moments-1');
      const listed = await evaluate(`[document.getElementById('ed-highlights').children.length, document.getElementById('ed-highlight-count').textContent, [...document.querySelectorAll('.ed-outliner .ed-ol-title')].map(node => node.textContent)]`);
      const tabs = await evaluate(`[...document.querySelectorAll('.moments-tabs .moments-chip')].map(node => node.textContent)`);
      const found = [await rows()];
      if (tabs.length) { await evaluate(`document.querySelectorAll('.moments-tabs .moments-chip')[1].click(), true`); await sleep(200); found.push(await rows()); await shot('moments-2'); await evaluate(`document.querySelectorAll('.moments-tabs .moments-chip')[0].click(), true`); }
      return { listed, tabs, found };
    });
    await check('mark-key', async () => { await kit.tap('KeyM'); await sleep(200); const said = await status(); await undoAll(); return said; });
    for (const name of ['Clip in first person', 'Clip with frozen orbit', 'Clip with whip', 'Clip following']) await check(name, async () => {
      const all = await rows();
      let index = 0;
      const before = await steps();
      for (; index < all.length; index++) {
        await press(index, '▾');
        if (!(await menu()).some(text => text.startsWith(name))) return 'not offered here';
        if ((await menu()).some(text => text.startsWith(name) && !text.endsWith('(off)'))) break;
      }
      if (index === 0) await shot('moments-menu');
      await choose(name);
      await sleep(900);
      const made = { said: await status(), steps: await steps() - before, shots: await film('shots'), time: await film('time'), length: await total() };
      const shots = made.shots ?? [], own = shots.findIndex(entry => typeof entry.camera === 'number');
      const at = own < 0 ? made.length / 2 : (shots[own].t + (shots[own + 1]?.t ?? made.length)) / 2;
      await go(at);
      await sleep(900);
      await shot(name.replaceAll(' ', '-').toLowerCase());
      assert.equal(made.steps, 1);
      await undoAll();
      assert.equal(await film('shots'), null);
      return made;
    });
  });
  await part('punch', () => check('punch', async () => {
    const at = kills[4];
    await go(at + 0.07);
    const plain = await camera();
    await grab('punch-off');
    await look({ killZoom: 1, killShake: 1 });
    await sleep(500);
    const on = await camera();
    await shot('punch-on');
    const still = await grab('punch-still');
    await page('effects');
    await shot('punch-panel');
    const preview = await camera();
    await go(at + 0.8);
    const after = await camera();
    const pov = [plain.fov, on.fov, preview.fov, after.fov];
    const file = await kit.render(at - 0.2, at + 0.5);
    await undoAll();
    assert.ok(on.fov < plain.fov - 10 && Math.abs(after.fov - plain.fov) < 0.01);
    return { pov, still, file };
  }));
  await part('graph', () => check('graph', async () => {
    await go(11);
    await command('shot-orbit');
    await sleep(900);
    await kit.click('#ed-graph-toggle');
    await evaluate(`document.querySelector('.ge-tabs [data-graph=camera]').click(), true`);
    await sleep(400);
    await go(await seekAt() + 1);
    await shot('graph-all');
    const before = await steps(), keys = await film('camera.keys');
    await evaluate(`[...document.querySelectorAll('#ed-graph-camera .ge-prop')][1].click(), true`);
    await sleep(200);
    // Real pointers are captured by the plot, which draws its squares anew: the synthetic ones go to it as well.
    const pull = (dx, dy) => evaluate(`(async () => { const node = document.querySelectorAll('#ed-graph-camera .ge-key')[2], plot = node.ownerSVGElement, box = node.getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, button: 0, buttons: 1, pointerId: 11, clientX: box.left + 4, clientY: box.top + 4 };
      node.dispatchEvent(new PointerEvent('pointerdown', at));
      for (const part of [0.2, 0.5, 0.8, 1]) { plot.dispatchEvent(new PointerEvent('pointermove', { ...at, clientX: at.clientX + ${dx} * part, clientY: at.clientY + ${dy} * part })); await new Promise(done => setTimeout(done, 60)); }
      plot.dispatchEvent(new PointerEvent('pointerup', { ...at, buttons: 0 })); return true; })()`);
    await pull(0, -40);
    await shot('graph-one');
    const after = await film('camera.keys'), made = await steps() - before;
    await pull(30, 2);
    const moved = await film('camera.keys');
    await kit.click('#ed-graph-toggle');
    await sleep(200);
    const lanes = await evaluate(`[document.getElementById('ed-graph').hidden, document.getElementById('ed-graph-camera').hidden]`);
    await undoAll();
    assert.equal(made, 1);
    assert.ok(after[2].y > keys[2].y + 0.02 && Math.abs(after[2].x - keys[2].x) < 1e-3);
    assert.ok(moved[2].t > keys[2].t);
    return { y: [keys[2].y, after[2].y], t: [keys[2].t, moved[2].t], lanes };
  }));
  await part('path', () => check('path', async () => {
    await go(12);
    await kit.tap('Digit2');
    await evaluate(`(() => { const rv = window.__rv, p = rv.replay.frames[Math.round(12 * rv.replay.tickRate)]; rv.editor.flyFrom({ x: p.x + 5, y: p.y + 9, z: p.z + 9, yaw: 0.5, pitch: -0.7, roll: 0, fov: 90 }); return true; })()`);
    await sleep(600);
    await command('playerPathShown');
    await sleep(700);
    const said = await status();
    await shot('path-on');
    const count = await evaluate(`(() => { let found = null; window.__rv.view.scene?.traverse?.(node => { if (node.name === 'Player Path') found = [node.visible, node.children[0].geometry.instanceCount]; }); return found; })()`);
    const still = await grab('path-still');
    await command('playerPathShown');
    await sleep(300);
    const plain = await grab('path-plain');
    const { off } = differ(await readPng(still), await readPng(plain));
    assert.ok(off < 0.002, `the still has the path: ${off}`);
    return { said, count, off };
  }));
  const list = () => evaluate(`[...document.querySelectorAll('.render-list li')].map(row => row.querySelector('input').value + ' | ' + row.querySelector('small').textContent)`);
  await part('list', () => check('list', async () => {
    await page('export');
    await press(0, '▾');
    await choose('Add clip to render queue');
    await sleep(500);
    await press(1, '▾');
    await choose('Add clip to render queue');
    await sleep(500);
    await evaluate(`document.querySelector('.render-list').scrollIntoView(), true`);
    await shot('list');
    // Chromium writes the page's storage a few seconds later, and closing here ends the process at once.
    await sleep(9000);
    return { rows: await list(), kept: await evaluate(`localStorage.getItem('strafe-render-list').length`), steps: await steps() };
  }));
  await part('list2', () => check('list2', async () => {
    await page('export');
    await sleep(1500);
    const rows = await list();
    await evaluate(`document.querySelector('.render-list').scrollIntoView(), true`);
    await evaluate(`(() => { const row = [...document.querySelectorAll('#editor-export label')].find(label => label.textContent.trim().startsWith('Transition')); const input = row.querySelector('select'); input.value = 'flash'; input.dispatchEvent(new Event('change')); return true; })()`);
    await shot('list-back');
    const before = new Set(await fs.readdir(kit.saveDir));
    await command('renderListOne');
    await sleep(500);
    await kit.idle(240000, 'the render');
    const said = await status();
    await evaluate(`document.querySelector('.render-list-open').click(), true`);
    await kit.waitFor(`document.getElementById('status').textContent.includes('is open')`, 60000, 'the film of the row');
    await shot('list-open');
    return { rows, said, files: (await fs.readdir(kit.saveDir)).filter(name => !before.has(name)), opened: await status(), length: await total(), steps: await evaluate(`window.__rv.editor.steps.map(step => step.label)`) };
  }));
} finally { await kit.close(); }
process.exit(kit.results.failed.length ? 1 : 0);
