// Tries to break the director's later features (director-gaps.mjs) the way an impatient person would: swaps, undo in the middle, keys that sit
// on top of each other, a list with a take that is gone, every state of the line of hints. Off-screen and unfocusable.
// Needs a page with window.__rv, like director-gaps.mjs. usage: node tools/smoke/director-gaps-break.mjs <take.json> <output dir> [part,part]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { openKit, smallExport } from './film-kit.mjs';

const [takePath, outDir, wanted = ''] = process.argv.slice(2);
const parts = wanted.split(',').filter(Boolean);
const kit = await openKit(takePath, outDir);
const { evaluate, go, page, check, shot, command, status, sleep, seekAt, undoAll, row, tap } = kit;
const film = part => evaluate(`JSON.parse(JSON.stringify(window.__rv.editor.film.${part} ?? null))`);
const labels = () => evaluate(`window.__rv.editor.steps.filter(step => step.done).map(step => step.label)`);
const mode = to => evaluate(to ? `window.__rv.editor.setMode('${to}'), true` : `window.__rv.editor.mode`);
const views = async () => (await film('shots'))?.map(entry => entry.camera);
const hint = () => evaluate(`(() => { const node = document.getElementById('ed-hint'); return node.hidden ? '(message) ' + document.getElementById('status').textContent : node.textContent; })()`);
const fly = pose => evaluate(`window.__rv.editor.flyFrom(${JSON.stringify(pose)}), true`);
const player = t => evaluate(`(() => { const rv = window.__rv, p = rv.replay.frames[Math.round(${t} * rv.replay.tickRate)]; return { x: p.x, y: p.y, z: p.z, yaw: p.yaw }; })()`);
const part = (name, run) => !parts.length || parts.includes(name) ? check(name, run) : undefined;
const moment = (index, name) => evaluate(`(() => { const row = document.querySelectorAll('.moments-row')[${index}]; [...row.querySelectorAll('.moments-do')].find(node => node.textContent === ${JSON.stringify(name)}).click(); return true; })()`);
const items = () => evaluate(`[...document.querySelectorAll('#ed-context-menu .ed-menu-item')].map(item => [item.textContent, item.disabled])`);
const choose = label => evaluate(`(() => { const item = [...document.querySelectorAll('#ed-context-menu .ed-menu-item')].find(item => item.textContent.startsWith(${JSON.stringify(label)})); if (!item) throw new Error('no item'); item.click(); return true; })()`);
const pointer = (target, type, more = {}) => evaluate(`(${target}).dispatchEvent(new PointerEvent('${type}', { bubbles: true, cancelable: true, pointerId: 7, ...${JSON.stringify(more)} })), true`);

try {
  await smallExport(kit);
  await page('camera');
  await part('swap', async () => {
    const out = {};
    await go(12);
    await tap('Digit2');
    await tap('KeyK');
    await mode('pov');
    await go(15);
    await command('shot-orbit');
    await sleep(500);
    out.first = await views();
    for (const id of ['push', 'frozen', 'dolly', 'frozen']) { await command(`shot-${id}`); await sleep(500); out[id] = [await views(), await labels(), await film('time?.holds')]; }
    assert.deepEqual([out.push[0][0], out.push[0].at(-1), out.dolly[0][0], out.dolly[0].at(-1)], ['pov', 'pov', 'pov', 'pov']);
    assert.ok([out.push, out.frozen, out.dolly].every(entry => entry[1].length === 2));
    assert.equal(out.dolly[2], null);
    await shot('swap-frozen');
    // Taken back, there is nothing to swap; done again, there is.
    await tap('KeyZ', 0, { ctrlKey: true });
    out.undone = [await labels(), await views() ?? null];
    await tap('KeyY', 0, { ctrlKey: true });
    await command('shot-pull');
    await sleep(400);
    out.redone = await labels();
    // Changed since: the next one is one more.
    await mode('path');
    await page('camera');
    await row('Shake preset', 'action');
    await command('shot-push');
    await sleep(400);
    out.changed = await labels();
    await undoAll();
    // One that finds no room leaves the one before as it was, and the playhead where it was.
    await go(await kit.total() - 1);
    await command('shot-orbit');
    await sleep(400);
    await go(await kit.total() - 0.05);
    const at = await seekAt();
    await command('shot-reveal');
    await sleep(400);
    out.noRoom = [await status(), await labels(), at, await seekAt()];
    await undoAll();
    return out;
  });
  await part('close-keys', async () => {
    await go(12);
    await tap('Digit2');
    const p = await player(12);
    for (const [i, t] of [12, 12.047, 12.094, 14].entries()) { await go(t); await fly({ x: p.x + 3 + i, y: p.y + 2, z: p.z + 3, yaw: 0.8, pitch: -0.2, roll: 0, fov: 90 }); await tap('KeyK'); await sleep(80); }
    const before = (await film('camera.keys')).map(key => key.t);
    await kit.click('#ed-graph-toggle');
    await evaluate(`document.querySelector('.ge-tabs [data-graph=camera]').click(), true`);
    await sleep(300);
    await evaluate(`[...document.querySelectorAll('#ed-graph-camera .ge-prop')][0].click(), true`);
    await sleep(200);
    const pull = (index, dx, end = 'pointerup') => evaluate(`(async () => { const node = document.querySelectorAll('#ed-graph-camera .ge-key')[${index}], plot = node.ownerSVGElement, box = node.getBoundingClientRect(), at = { bubbles: true, cancelable: true, button: 0, buttons: 1, pointerId: 11, clientX: box.left + 4, clientY: box.top + 4 };
      node.dispatchEvent(new PointerEvent('pointerdown', at)); for (const part of [0.3, 1]) { plot.dispatchEvent(new PointerEvent('pointermove', { ...at, clientX: at.clientX + ${dx} * part })); await new Promise(done => setTimeout(done, 50)); }
      if (${JSON.stringify(end)} === 'esc') document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true, cancelable: true }));
      plot.dispatchEvent(new PointerEvent('pointermove', { ...at, clientX: at.clientX + ${dx} * 1.1 })); plot.dispatchEvent(new PointerEvent('pointerup', { ...at, buttons: 0 })); return true; })()`);
    for (const dx of [-200, 200]) await pull(1, dx);
    const after = (await film('camera.keys')).map(key => key.t);
    await shot('close-keys');
    await pull(3, -60, 'esc');
    await sleep(150);
    const escaped = (await film('camera.keys')).map(key => key.t), open = await evaluate(`!document.getElementById('ed-graph-camera').hidden`);
    await kit.click('#ed-graph-toggle');
    await undoAll();
    assert.equal(after.length, 4);
    assert.deepEqual(escaped, after);
    return { before, after, escaped, open };
  });
  await part('hints', async () => {
    const said = {}, quiet = async () => { await sleep(4300); await evaluate(`document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })), document.body.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })), true`); await sleep(120); };
    const stage = `document.getElementById('stage')`;
    await go(12);
    await tap('Digit2');
    await quiet();
    await pointer(stage, 'pointerdown', { button: 2, buttons: 2 });
    await sleep(120);
    said.looking = await hint();
    await shot('hint-looking');
    await pointer(stage, 'pointerup', { button: 2 });
    await sleep(120);
    await tap('KeyK');
    await go(14);
    await tap('KeyK');
    await quiet();
    said.free = await hint();
    const key = `document.querySelector('#cam-key-markers').children[0]`;
    await pointer(key, 'pointerdown', { button: 0, buttons: 1, clientX: 300, clientY: 700 });
    await pointer(`document.querySelector('#cam-key-markers').children[0]`, 'pointermove', { buttons: 1, clientX: 340, clientY: 700 });
    await sleep(150);
    said.dragging = await hint();
    await shot('hint-dragging');
    await pointer(`document.querySelector('#cam-key-markers').children[0]`, 'pointerup', { button: 0, clientX: 340, clientY: 700 });
    await sleep(100);
    await quiet();
    said.picked = await hint();
    await evaluate(`window.__rv.editor.setSelection({}), true`);
    await mode('path');
    await quiet();
    said.path = await hint();
    await page('shots');
    await quiet();
    said.shots = await hint();
    await go(10);
    await tap('KeyU');
    await sleep(4600);
    await quiet();
    said.recording = await hint();
    await shot('hint-recording');
    await tap('KeyU');
    await sleep(300);
    said.recorded = await status();
    await command('cue-smoke');
    await quiet();
    said.picking = await hint();
    await shot('hint-picking');
    await tap('Escape');
    await go(2); await tap('KeyI'); await go(6); await tap('KeyO');
    await kit.click('#video');
    await sleep(1500);
    said.rendering = [await hint(), await evaluate(`document.querySelectorAll('.ed-gizmo-tag').length`), await evaluate(`document.getElementById('progress-box').innerText`)];
    await shot('hint-rendering');
    assert.equal(said.rendering[1], 0, 'no names over the picture while it renders');
    await kit.idle(240000, 'the render');
    said.done = await hint();
    await undoAll();
    return said;
  });
  await part('handheld', async () => {
    const p = await player(12), out = {};
    await go(12);
    await tap('Digit2');
    await fly({ x: p.x + 4, y: p.y + 2.2, z: p.z, yaw: Math.PI / 2, pitch: -0.1, roll: 0, fov: 75 });
    await tap('KeyK');
    await mode('path');
    await page('camera');
    for (const style of ['subtle', 'floaty', 'action', 'bodycam']) {
      await row('Shake preset', style);
      const seen = [];
      for (let t = 11; t < 13; t += 1 / 16) { await kit.setValue('seek', t, 'input'); await sleep(45); seen.push(await evaluate(`(() => { const { position: p, rotation: r } = window.__rv.view.camera; return [p.x, p.y, p.z, r.x, r.y, r.z]; })()`)); }
      const reach = axis => { const list = seen.map(entry => entry[axis]); return Math.max(...list) - Math.min(...list); };
      const jump = Math.max(...seen.slice(1).map((entry, i) => Math.abs(entry[4] - seen[i][4])));
      out[style] = { metres: [0, 1, 2].map(axis => Number(reach(axis).toFixed(3))), degrees: [3, 4, 5].map(axis => Number((reach(axis) * 57.3).toFixed(2))), jump: Number((jump * 57.3).toFixed(2)) };
    }
    const file = await kit.render(11, 13);
    for (const [i, at] of [0.2, 0.6, 1, 1.4].entries()) execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', path.join(outDir, `held-${i}.png`)]);
    await undoAll();
    return out;
  });
  await part('clips', async () => {
    const out = [];
    for (const name of ['Clip in first person', 'Clip with frozen orbit', 'Clip following']) {
      await page('camera');
      await moment(0, '▾');
      await choose(name);
      await sleep(600);
      // One on top of the other, then half way back.
      await moment(1, '▾').catch(() => {});
      const offered = await items();
      if (offered.some(([text, off]) => text.startsWith(name) && !off)) { await choose(name); await sleep(600); }
      const twice = [await labels(), await kit.total()];
      await tap('KeyZ', 0, { ctrlKey: true });
      await sleep(200);
      const once = [await labels(), await kit.total(), await views()];
      await evaluate(`document.getElementById('play').click(), true`);
      await sleep(1200);
      const at = await seekAt();
      await evaluate(`document.getElementById('play').click(), true`);
      await tap('KeyZ', 0, { ctrlKey: true });
      await sleep(200);
      out.push({ name, twice, once, at, back: [await labels(), await kit.total(), await seekAt()] });
      assert.ok(at > 0.5, `it plays: ${at}`);
    }
    return out;
  });
  await part('lights', async () => {
    await go(11);
    await page('actors');
    for (let i = 0; i < 6; i++) { await command('cue-light'); await sleep(120); await evaluate(`(() => { const stage = document.getElementById('stage'), box = stage.getBoundingClientRect(), at = { bubbles: true, cancelable: true, button: 0, pointerId: 7, clientX: box.left + box.width * ${0.3 + i * 0.07}, clientY: box.top + box.height * 0.6 }; for (const type of ['pointermove', 'pointerdown', 'pointerup', 'click']) stage.dispatchEvent(new PointerEvent(type, at)); return true; })()`); await sleep(120); }
    await go(11.04);
    await sleep(400);
    await shot('six-lights');
    const cues = (await film('cues')).map(cue => cue.t), said = () => evaluate(`[...document.querySelectorAll('[data-panel=cues] .fine-print')].filter(node => node.offsetParent && node.textContent.startsWith('All 4')).length`);
    const free = await said();
    await evaluate(`window.__rv.editor.updateLook('Look', { light1: 1, light2: 1, light3: 1, light4: 1 }), true`);
    await sleep(300);
    const full = await said();
    await evaluate(`document.querySelector('[data-panel=cues]').scrollIntoView(), true`);
    await shot('no-light-left');
    await undoAll();
    assert.deepEqual([free, full], [0, 1]);
    return cues;
  });
  await part('list', async () => {
    await page('export');
    for (const index of [0, 1]) { await moment(index, '▾'); await choose('Add clip to render queue'); await sleep(400); }
    const rows = () => evaluate(`[...document.querySelectorAll('.render-list li')].map(row => row.querySelector('input').value + ' | ' + row.querySelector('small').textContent)`);
    const out = { rows: await rows(), between: await evaluate(`[...[...document.querySelectorAll('#editor-export label')].find(label => label.textContent.trim().startsWith('Transition')).querySelectorAll('option')].map(option => option.textContent)`) };
    await row('Transition', 'flash', '#editor-export');
    await evaluate(`document.querySelector('.render-list').scrollIntoView(), true`);
    await shot('list');
    let before = new Set(await fs.readdir(kit.saveDir));
    await command('renderListOne');
    await sleep(500);
    await kit.idle(240000, 'the render');
    const made = async () => (await fs.readdir(kit.saveDir)).filter(name => !before.has(name) && /mp4$/.test(name));
    out.one = [await status(), await made()];
    const file = path.join(kit.saveDir, out.one[1][0]);
    out.seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]));
    out.bright = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-', '-f', 'null', '-']).toString().match(/YAVG=[\d.]+/g).map(text => Math.round(text.slice(5))).slice(145, 175);
    before = new Set(await fs.readdir(kit.saveDir));
    await command('renderListEach');
    await sleep(500);
    await kit.idle(240000, 'the renders');
    out.each = [await status(), await made(), await rows()];
    return out;
  });
  await part('places', async () => {
    const out = [], p = await player(12);
    await page('camera');
    await tap('Digit2');
    const save = async () => { await evaluate(`(() => { const row = [...document.querySelectorAll('[data-panel=places] label')][0].querySelector('input'); row.value = 'Ramp'; [...document.querySelectorAll('[data-panel=places] button')].find(node => node.textContent.startsWith('Save')).click(); return true; })()`); await sleep(150); };
    for (const x of [3, 6]) { await fly({ x: p.x + x, y: p.y + 2, z: p.z, yaw: 1.5, pitch: 0, roll: 0, fov: 80 }); await sleep(100); await save(); }
    await fly({ x: 0, y: 5, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 80 });
    await evaluate(`document.querySelector('[data-panel=places] .cam-move').click(), true`);
    await sleep(200);
    out.push((await evaluate(`window.__rv.editor.poseNow().x`)) - p.x, await evaluate(`document.querySelectorAll('[data-panel=places] li').length`));
    await evaluate(`document.querySelector('[data-panel=places] .time-marker-drop').click(), true`);
    out.push(await evaluate(`document.querySelectorAll('[data-panel=places] li').length`));
    assert.deepEqual([Math.round(out[0]), out[1], out[2]], [6, 1, 0]);
    return out;
  });
} finally { await kit.close(); }
process.exit(kit.results.failed.length ? 1 : 0);
