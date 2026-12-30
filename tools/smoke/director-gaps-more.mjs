// The second half of director-gaps.mjs: how the camera is held, walks and is aimed, what is written over the video, file names, the line
// of hints and what else the editor says. Off-screen and unfocusable, every input is an event inside the page.
// usage: node tools/smoke/director-gaps-more.mjs <take.json> <output dir> [part,part]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { differ, openKit, readPng, smallExport } from './film-kit.mjs';

const [takePath, outDir, wanted = ''] = process.argv.slice(2);
const parts = wanted.split(',').filter(Boolean);
const kit = await openKit(takePath, outDir);
const { evaluate, go, page, check, shot, command, status, sleep, seekAt, undoAll, row, tap } = kit;
const film = part => evaluate(`JSON.parse(JSON.stringify(window.__rv.editor.film.${part} ?? null))`);
const labels = () => evaluate(`window.__rv.editor.steps.filter(step => step.done).map(step => step.label)`);
const fly = pose => evaluate(`window.__rv.editor.flyFrom(${JSON.stringify(pose)}), true`);
const player = t => evaluate(`(() => { const rv = window.__rv, p = rv.replay.frames[Math.round(${t} * rv.replay.tickRate)]; return { x: p.x, y: p.y, z: p.z, yaw: p.yaw }; })()`);
const free = () => evaluate(`window.__rv.editor.poseNow()`);
const hint = () => evaluate(`(() => { const node = document.getElementById('ed-hint'); return node.hidden ? '(message) ' + document.getElementById('status').textContent : node.textContent; })()`);
/** A short right click on the picture at a share of its size, then the item that starts with `label`. */
const stageMenu = (x, y, label) => evaluate(`(async () => { const stage = document.getElementById('stage'), box = stage.getBoundingClientRect(), at = { bubbles: true, cancelable: true, button: 2, pointerId: 7, clientX: box.left + box.width * ${x}, clientY: box.top + box.height * ${y} };
  stage.dispatchEvent(new PointerEvent('pointerdown', at)); stage.dispatchEvent(new PointerEvent('pointerup', at));
  await new Promise(done => setTimeout(done, 80));
  const items = [...document.querySelectorAll('#ed-context-menu .ed-menu-item')], item = items.find(item => item.textContent.startsWith(${JSON.stringify(label)}));
  const texts = items.map(item => item.textContent); if (!item) throw new Error('no item in ' + texts); item.click(); return texts; })()`);
const part = (name, run) => !parts.length || parts.includes(name) ? check(name, run) : undefined;
const saved = async () => new Set(await fs.readdir(kit.saveDir));

try {
  await smallExport(kit);
  await page('camera');
  await part('hints', async () => {
    const said = {};
    await sleep(4300);
    await evaluate(`document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })), true`);
    await sleep(100);
    said.game = await hint();
    await shot('hint-game');
    await go(12);
    await tap('Digit2');
    await sleep(200);
    said.freeEmpty = await hint();
    await tap('KeyK');
    await sleep(200);
    said.message = await hint();
    await sleep(4300);
    await tap('KeyX');
    await sleep(100);
    said.keyed = await hint();
    await evaluate(`window.__rv.editor.setMode('pov'), true`);
    await sleep(200);
    said.pov = await hint();
    await undoAll();
    return said;
  });
  await part('held', async () => {
    const p = await player(12);
    await go(12);
    await tap('Digit2');
    await fly({ x: p.x + 4, y: p.y + 2.2, z: p.z, yaw: Math.PI / 2, pitch: -0.1, roll: 0, fov: 75 });
    await sleep(400);
    const out = { rows: await evaluate(`[...document.querySelectorAll('.inspector label')].filter(node => node.offsetParent && /^Handheld/.test(node.textContent.trim())).map(node => { const text = node.querySelector('span'); return [text.textContent, text.scrollWidth > text.clientWidth]; })`) };
    for (const style of ['subtle', 'floaty', 'action', 'bodycam', 'off']) {
      await row('Shake preset', style);
      await sleep(150);
      const { handheld, handheldPace } = await film('camera');
      out[style] = [handheld, handheldPace];
    }
    out.steps = await labels();
    await row('Shake preset', 'bodycam');
    await evaluate(`document.getElementById('cam-handheld').scrollIntoView({ block: 'center' }), true`);
    await shot('held');
    await undoAll();
    return out;
  });
  await part('walk', async () => {
    await go(12);
    const p = await player(12);
    const button = type => evaluate(`document.getElementById('stage').dispatchEvent(new PointerEvent('${type}', { button: 2, pointerId: 7, bubbles: true }))`);
    await tap('Digit2');
    await fly({ x: p.x, y: p.y + 6, z: p.z, yaw: 0, pitch: 0, roll: 0, fov: 90 });
    await sleep(300);
    await button('pointerdown');
    await kit.key('KeyW');
    await sleep(1000);
    const flown = await free();
    await kit.key('KeyW', 'keyup');
    await button('pointerup');
    await fly({ x: p.x, y: p.y + 6, z: p.z, yaw: p.yaw, pitch: 0, roll: 0, fov: 90 });
    await command('cameraWalk');
    await sleep(1500);
    const said = await status(), stood = await free();
    await button('pointerdown');
    await kit.key('KeyW');
    const flyHint = await hint();
    const way = [];
    for (let i = 0; i < 8; i++) { await sleep(500); way.push(await free()); }
    await kit.key('KeyW', 'keyup');
    await button('pointerup');
    await sleep(300);
    await shot('walk');
    await command('cameraWalk');
    return { flown: [flown.x, flown.y, flown.z], said, flyHint, feet: p.y, stood: stood.y, way: way.map(pose => [pose.x, pose.y, pose.z].map(value => Number(value.toFixed(2)))) };
  });
  await part('aim', async () => {
    await go(12);
    const p = await player(12);
    await tap('Digit2');
    await fly({ x: p.x + 3, y: p.y + 2.5, z: p.z + 3, yaw: Math.PI / 4, pitch: -0.2, roll: 0, fov: 90 });
    await tap('KeyK');
    await sleep(200);
    const before = await film('camera.keys');
    await evaluate(`window.__rv.editor.setMode('free'), true`);
    await sleep(300);
    await shot('aim-before');
    const menu = await stageMenu(0.25, 0.75, 'Aim');
    await sleep(400);
    const turned = await status();
    await shot('aim-after');
    await evaluate(`(() => { const mark = document.querySelector('#cam-key-markers .cam-key-marker'), box = mark.getBoundingClientRect(); for (const type of ['pointerdown', 'pointerup']) mark.dispatchEvent(new PointerEvent(type, { pointerId: 9, button: 0, bubbles: true, clientX: box.left + 4, clientY: box.top + 4 })); return true; })()`);
    await sleep(200);
    const picked = await hint(), menu2 = await stageMenu(0.6, 0.7, 'Aim');
    await sleep(300);
    const said = [turned, picked, menu2[1], await status()], after = await film('camera.keys');
    await go(14);
    await fly({ x: p.x - 4, y: p.y + 3, z: p.z + 2, yaw: -Math.PI / 4, pitch: -0.3, roll: 0, fov: 90 });
    await tap('KeyK');
    await sleep(200);
    await stageMenu(0.5, 0.7, 'Set as camera target');
    await sleep(400);
    const kept = { said: await status(), camera: await film('camera') };
    await page('camera');
    await go(13);
    await evaluate(`window.__rv.editor.setMode('path'), true`);
    await sleep(600);
    await shot('aim-kept');
    const steps = await labels();
    await undoAll();
    return { menu, said, before: before.map(key => [key.yaw, key.pitch]), after: after.map(key => [key.yaw, key.pitch]), kept: [kept.said, kept.camera.rig, kept.camera.point], steps };
  });
  await part('lane', async () => {
    await go(5);
    await tap('Digit2');
    await sleep(200);
    await evaluate(`(() => { const lane = document.getElementById('cam-key-lane'), box = lane.getBoundingClientRect(); lane.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: box.left + box.width * 0.5, clientY: box.top + box.height / 2 })); return true; })()`);
    await sleep(300);
    const made = { keys: await film('camera.keys'), said: await status(), at: await seekAt(), steps: await labels() };
    await undoAll();
    assert.equal(made.keys.length, 1);
    return made;
  });
  await part('throw', async () => {
    await go(6);
    await tap('Digit2');
    await command('cameraThrow');
    await sleep(900);
    const out = { said: await status(), camera: await film('camera'), steps: await labels(), who: await evaluate(`[...[...document.querySelectorAll('.inspector label')].find(node => node.textContent.trim().startsWith('Target')).querySelector('select').options].map(option => option.textContent)`) };
    await shot('throw-1');
    await go(await seekAt() + 0.6);
    await sleep(500);
    await shot('throw-2');
    await undoAll();
    return out;
  });
  await part('swap', async () => {
    await go(11);
    await command('shot-orbit');
    await sleep(600);
    const first = [await labels(), await status()];
    const other = await evaluate(`[...document.querySelectorAll('[data-command^="shot-"]')].map(node => node.dataset.command)`);
    await command('shot-push');
    await sleep(600);
    const second = [await labels(), await status(), (await film('shots')).length, await film('cameras')];
    await page('shots');
    await command('shot-replay');
    await sleep(700);
    const playing = [await seekAt()];
    await shot('swap');
    await sleep(700);
    playing.push(await seekAt());
    await sleep(5000);
    playing.push(await seekAt());
    await undoAll();
    assert.equal(second[0].length, 1);
    return { first, second, playing, other: other.slice(0, 30) };
  });
  await part('names', async () => {
    await go(1.2);
    const seen = [];
    for (let i = 0; i < 4; i++) {
      seen.push(await evaluate(`[...document.querySelectorAll('.marker-name')].filter(node => getComputedStyle(node).display !== 'none' && node.offsetWidth).map(node => node.textContent)`));
      await shot(`names-${i}`);
      for (let k = 0; k < 3; k++) await kit.click('#ed-zoom-in');
      await sleep(300);
    }
    await kit.click('#ed-zoom-fit');
    return seen;
  });
  await part('dead', async () => {
    const victim = await evaluate(`window.__rv.editor.markers?.() ?? null`).catch(() => null);
    await go(1.3);
    await page('look');
    const people = await evaluate(`(() => { const row = [...document.querySelectorAll('.inspector label')].find(label => label.textContent.trim().startsWith('Focus on') || [...label.querySelectorAll('option')].some(option => option.textContent === 'Distance')); return [...row.querySelectorAll('option')].map(option => [option.value, option.textContent]); })()`);
    const out = { people, said: [] };
    for (const [id] of people.filter(([id]) => /\d/.test(id)).slice(0, 9)) {
      await evaluate(`(() => { const row = [...document.querySelectorAll('.inspector label')].find(label => [...label.querySelectorAll('option')].some(option => option.textContent === 'Distance')), input = row.querySelector('select'); input.value = ${JSON.stringify(id)}; input.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      await sleep(150);
      const chosen = await status();
      await command('focusKey');
      await sleep(150);
      out.said.push([id, chosen, await status()]);
    }
    await undoAll();
    await page('camera');
    out.victim = victim;
    return out;
  });
  await part('overlays', async () => {
    await page('export');
    for (const id of ['video-speedo']) await evaluate(`document.getElementById('${id}').checked || document.getElementById('${id}').click(), true`);
    const at = 3.9, out = {};
    for (const [name, place, size] of [['under', null, null], ['bottom', 'bottom', '1.5'], ['corner', 'corner', '1']]) {
      if (place) { await page('hud'); await row('Jump stats', true, '#editor-hud'); await row('Position', place, '#editor-hud'); await row('Size', size, '#editor-hud'); await page('export'); }
      await go(at);
      await command('framePreview');
      await sleep(1500);
      await shot(`overlay-${name}`);
      await evaluate(`document.querySelector('dialog[open]')?.close(), true`);
      await sleep(300);
    }
    await evaluate(`document.getElementById('video-speedo').closest('label').scrollIntoView(), true`);
    await shot('overlay-page');
    const file = await kit.render(at - 0.5, at + 0.5);
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', '0.5', '-i', file, '-vf', 'scale=in_color_matrix=bt709:in_range=tv', '-frames:v', '1', path.join(outDir, 'overlay-video.png')]);
    out.more = await film('export').catch(() => null);
    out.file = path.basename(file);
    await undoAll();
    return out;
  });
  await part('names-of-files', async () => {
    await page('export');
    const field = () => evaluate(`(() => { const row = [...document.querySelectorAll('#editor-export label')].find(label => label.textContent.trim().startsWith('File name')), input = row.querySelector('input'); return [input.value, input.placeholder]; })()`);
    const empty = await field(), files = [];
    for (const name of ['', 'my: clip?', 'my: clip?']) {
      await row('File name', name, '#editor-export');
      const before = await saved();
      await kit.render(2, 2.3);
      files.push([name, [...await saved()].filter(file => !before.has(file)), await status()]);
    }
    const open = await evaluate(`!document.getElementById('video-open').hidden`);
    await evaluate(`document.getElementById('video-open').scrollIntoView(), true`);
    await shot('file-names');
    await kit.click('#video-open');
    await sleep(500);
    return { empty, files, open, after: await status(), field: await field() };
  });
  await part('warning', async () => {
    await page('export');
    await kit.setValue('video-resolution', '2160').catch(() => {});
    await row('Custom resolution', '7680x4320', '#editor-export').catch(() => {});
    await kit.setValue('video-supersample', '2');
    await sleep(1200);
    const line = () => evaluate(`(() => { const node = document.querySelector('.export-warning'); return [node.hidden, node.innerText]; })()`);
    const seen = [await line()];
    await shot('warning');
    for (let i = 0; i < 4 && !(await line())[0] && await evaluate(`!document.querySelector('.export-warning button').hidden`); i++) { await evaluate(`document.querySelector('.export-warning button').click(), true`); await sleep(500); seen.push(await line()); }
    await smallExport(kit);
    await kit.setValue('video-supersample', '1');
    return seen;
  });
  await part('light', async () => {
    await go(11);
    const p = await player(11);
    await evaluate(`window.__rv.editor.setMode('free'), true`);
    await fly({ x: p.x + 3, y: p.y + 2.4, z: p.z + 3, yaw: Math.PI / 4, pitch: -0.25, roll: 0, fov: 90 });
    await sleep(300);
    const off = await kit.grab('light-off');
    await command('cue-light');
    await sleep(200);
    await evaluate(`(() => { const stage = document.getElementById('stage'), box = stage.getBoundingClientRect(), at = { bubbles: true, cancelable: true, button: 0, pointerId: 7, clientX: box.left + box.width * 0.4, clientY: box.top + box.height * 0.6 };
      for (const type of ['pointermove', 'pointerdown', 'pointerup', 'click']) stage.dispatchEvent(new PointerEvent(type, at)); return true; })()`);
    await sleep(400);
    const cues = await film('cues'), said = await status(), steps = await labels();
    await go(11.03);
    await sleep(500);
    await evaluate(`[...document.querySelectorAll('.inspector section')].find(node => node.dataset.panel === 'cues').scrollIntoView(), true`);
    await shot('light');
    const on = await kit.grab('light-on');
    await go(11.6);
    const gone = await kit.grab('light-gone');
    await undoAll();
    const plain = await kit.grab('light-plain');
    return { cues, said, steps, off: path.basename(off), lit: differ(await readPng(on), await readPng(off)), gone: differ(await readPng(gone), await readPng(plain)) };
  });
  await part('saved-move', async () => {
    const pressed = text => evaluate(`(() => { const button = [...document.querySelectorAll('.inspector button')].find(node => node.offsetParent && node.textContent.trim().startsWith(${JSON.stringify(text)})); if (!button) throw new Error('no button ' + ${JSON.stringify(text)}); button.click(); return true; })()`);
    await page('shots');
    await go(11);
    await command('shot-orbit');
    await sleep(500);
    await pressed('Save camera path');
    await sleep(200);
    const kept = await status();
    await undoAll();
    await go(20);
    await evaluate(`document.querySelector('.cam-moves .cam-move').click(), true`);
    await sleep(700);
    const out = { kept, said: await status(), shots: await film('shots'), steps: await labels() };
    await go(22);
    await shot('saved-move');
    await undoAll();
    await evaluate(`document.querySelector('.cam-moves .time-marker-drop').click(), true`);
    return out;
  });
  await part('movement', async () => {
    const tabs = await evaluate(`[...document.querySelectorAll('.moments-tabs .moments-chip')].map(node => node.textContent)`);
    await evaluate(`document.querySelectorAll('.moments-tabs .moments-chip')[1].click(), true`);
    await sleep(200);
    const made = [];
    for (const name of ['Clip in first person', 'Clip with frozen orbit', 'Clip following']) {
      await evaluate(`[...document.querySelectorAll('.moments-row')[0].querySelectorAll('.moments-do')].find(node => node.textContent === '▾').click(), true`);
      const items = await evaluate(`[...document.querySelectorAll('#ed-context-menu .ed-menu-item')].map(item => item.textContent + (item.disabled ? ' (off)' : ''))`);
      const did = await evaluate(`(() => { const item = [...document.querySelectorAll('#ed-context-menu .ed-menu-item')].find(item => item.textContent.startsWith(${JSON.stringify(name)}) && !item.disabled); if (item) item.click(); else document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); return Boolean(item); })()`);
      if (!did) { made.push([name, items]); continue; }
      await sleep(900);
      made.push([name, await status(), await labels()]);
      await go(await kit.total() * 0.55);
      await sleep(500);
      await shot(`movement-${name.replaceAll(' ', '-').toLowerCase()}`);
      await undoAll();
    }
    return { tabs, made };
  });
  await part('punch-page', async () => {
    await page('effects');
    await evaluate(`[...document.querySelectorAll('.inspector label')].find(node => node.offsetParent && node.textContent.includes('Kill zoom')).scrollIntoView({ block: 'center' }), true`);
    await sleep(200);
    await shot('punch-page');
  });
  await part('places', async () => {
    await page('camera');
    await go(12);
    const p = await player(12);
    await tap('Digit2');
    await fly({ x: p.x + 5, y: p.y + 7, z: p.z + 5, yaw: Math.PI / 4, pitch: -0.7, roll: 0, fov: 80 });
    await sleep(300);
    await command('placeSave');
    await sleep(200);
    const said = await status();
    await evaluate(`[...document.querySelectorAll('.inspector section')].find(node => node.dataset.panel === 'places').scrollIntoView(), true`);
    await shot('places');
    await fly({ x: p.x, y: p.y + 2, z: p.z, yaw: 0, pitch: 0, roll: 0, fov: 90 });
    await command('commandPalette').catch(() => tap('KeyK', 0, { ctrlKey: true }));
    await sleep(300);
    await evaluate(`(() => { const input = [...document.querySelectorAll('input')].find(node => node.offsetParent && node.closest('dialog[open], #ed-palette')); input.value = 'view 1'; input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await sleep(200);
    await shot('places-search');
    await evaluate(`(() => { const input = document.activeElement?.tagName === 'INPUT' ? document.activeElement : [...document.querySelectorAll('input')].find(node => node.offsetParent && node.closest('dialog[open], #ed-palette')); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })); return true; })()`);
    await sleep(500);
    const back = await free();
    assert.ok(Math.abs(back.x - p.x - 5) < 0.01 && Math.abs(back.fov - 80) < 0.01, JSON.stringify(back));
    await evaluate(`document.querySelector('[data-panel=places] .time-marker-drop').click(), true`);
    return { said, now: await status(), left: await evaluate(`localStorage.getItem('strafe-camera-places')`), steps: await labels() };
  });
} finally { await kit.close(); }
process.exit(kit.results.failed.length ? 1 : 0);
