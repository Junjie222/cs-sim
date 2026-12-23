// Tries to break a finished film, in an off-screen, unfocusable window: everything at once at a ramp, a freeze and a rewind (preview, still
// and rendered frame are compared), a mask and a cutout with actors, Esc in the drags of actors, routes, lights, cues, clips, lens and roll keys, taking away what other things name, undoing all of it, other maps, and what is held afterwards.
// Needs a page built for these checks. usage: node tools/smoke/director-break.mjs <take.json> <output dir> [another take] [only,these]
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { differ, openKit, readPng, smallExport } from './film-kit.mjs';

const [takePath, outDir, otherTake, wanted] = process.argv.slice(2);
const kit = await openKit(takePath, outDir), only = wanted?.split(',');
const { evaluate, click, go, page, row, tap, shot, command, status, sleep, total, grab } = kit;
const check = (name, run) => !only || only.includes(name) ? kit.check(name, run) : null;
const film = part => evaluate(`JSON.parse(JSON.stringify(window.__rv.editor.film.${part} ?? null))`);
const snapshot = () => evaluate(`JSON.stringify(window.__rv.editor.film, (name, value) => name === 'packed' ? value.count : name === 'version' ? undefined : value)`);
const edit = (label, patch) => evaluate(`window.__rv.editor.edit(${JSON.stringify(label)}, ${patch})`);
const look = patch => edit('Look', `{ look: { ...window.__rv.editor.film.look, ...${JSON.stringify(patch)} } }`);
/** A press at `find` (an element), moves and Esc, then the pointer moves on and goes up. What the film is before, during and after. */
const escDrag = (find, dx, dy, target = 'document.querySelector("#stage canvas")', { edge = 0.5, alt = false } = {}) => evaluate(`(async () => {
  const node = ${find}; if (!node) throw new Error('nothing to drag'); const box = node.getBoundingClientRect(), into = () => ${target === 'self' ? 'node' : target} ?? document.body, wait = () => new Promise(done => setTimeout(done, 150));
  const read = () => JSON.stringify(window.__rv.editor.film, (name, value) => name === 'packed' ? value.count : value), html = () => (node.isConnected ? node : null)?.getAttribute('style');
  const at = { bubbles: true, cancelable: true, button: 0, buttons: 1, pointerId: 11, altKey: ${alt}, clientX: box.left + box.width * ${edge}, clientY: box.top + box.height / 2 };
  const before = read(), style = html(); ${target === 'self' ? 'node' : `(${JSON.stringify(target)}.includes('canvas') ? into() : node)`}.dispatchEvent(new PointerEvent('pointerdown', at));
  for (const part of [0.3, 0.7, 1]) into().dispatchEvent(new PointerEvent('pointermove', { ...at, clientX: at.clientX + ${dx} * part, clientY: at.clientY + ${dy} * part }));
  await wait(); const during = read(), shown = html();
  document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true, cancelable: true })); await wait();
  into().dispatchEvent(new PointerEvent('pointermove', { ...at, clientX: at.clientX + ${dx} * 1.4, clientY: at.clientY + ${dy} * 1.4 })); into().dispatchEvent(new PointerEvent('pointerup', { ...at, buttons: 0 })); await wait();
  return { changed: during !== before || shown !== style, back: read() === before, says: document.getElementById('status').textContent }; })()`);
const held = result => ({ ...result, ok: result.changed && result.back });
/** The picture on the stage at the size of a still, as the still's pixels would be. */
const readStage = (width, height) => evaluate(`new Promise(done => { const source = document.querySelector('#stage canvas'), to = Object.assign(document.createElement('canvas'), { width: ${width}, height: ${height} }), pen = to.getContext('2d', { willReadFrequently: true }); pen.imageSmoothingQuality = 'high';
  window.__rv.draw(); requestAnimationFrame(() => { pen.drawImage(source, 0, 0, ${width}, ${height}); const data = pen.getImageData(0, 0, ${width}, ${height}).data; let text = ''; for (let i = 0; i < data.length; i += 8192) text += String.fromCharCode(...data.subarray(i, i + 8192)); done(btoa(text)); }); })`);
/** A frame the app did not draw in reads as blank: then it is read again. */
const stagePixels = async (width, height) => { let pixels; for (let n = 0; n < 8 && (!pixels || pixels.every((value, i) => value === pixels[i % 4])); n++) pixels = Buffer.from(await readStage(width, height), 'base64'); return pixels; };
const people = () => evaluate(`[...document.querySelectorAll('#editor-actors .actor-name, .actor-list .actor-name')].map(node => node.textContent)`);

try {
  await smallExport(kit);
  // The presses are made up, and a made-up pointer cannot be captured.
  await evaluate(`(() => { const real = Element.prototype.setPointerCapture; Element.prototype.setPointerCapture = function (id) { try { real.call(this, id); } catch {} }; return true; })()`);
  const untouched = await snapshot();
  const kills = await evaluate(`window.__rv.replay.takeEvents.rows.filter(row => row.type === 'death' && row.data?.actor !== undefined).map(row => [row.tick / window.__rv.replay.tickRate, row.data.actor])`);
  const [at, bot] = kills[0];
  // Two actors: one stands, one goes along a route, and what goes off beside them; the camera of the film follows the second.
  await go(at + 0.5);
  await evaluate(`(() => { const rv = window.__rv, p = rv.replay.frames[Math.round(${at + 0.5} * rv.replay.tickRate)], fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw), at = (f, s) => ({ x: p.x + fx * f - fz * s, y: p.y, z: p.z + fz * f + fx * s });
    rv.editor.edit('Cast', { actors: [{ id: 1, name: 'Still one', team: 'ct', weapon: 0, spot: { ...at(3, 1), yaw: p.yaw }, aim: { who: 18 } }, { id: 2, name: 'Route one', team: 't', weapon: 0, blocks: [{ t: ${at}, in: 0, len: 2, route: { points: [at(4, -1.5), at(6, -1.5), at(6, 1)] } }] }],
      cues: [{ id: 1, t: ${at + 0.3}, kind: 'shot', ...at(3, 1), yaw: 0, pitch: 0, weapon: 0, count: 4, who: 18 }, { id: 2, t: ${at + 0.6}, kind: 'he', ...at(7, 0) }, { id: 3, t: ${at + 0.2}, kind: 'smoke', ...at(9, 2) }] }); return true; })()`);
  await sleep(1800);

  const everything = { dof: 0.6, focusOn: 'player', fstop: 2, bokeh: '6', bokehGlow: 0.5, light1: 2, light1On: 'player', light1Cone: 90, lightBeams: 0.5, ink: 0.8, inkSize: 1.5, killWave: 1, killFlash: 0.6, waveStyle: 'light', dream: 0.4, vhs: 0.4, lensRain: 0.5, xray: 'tint', cast: 'bots', cel: 0.3, keepColor: 0.3,
    worldGrey: 0.4, bloom: 0.4, vignette: 0.4, halation: 0.4, streak: 0.4, chromatic: 0.3, aimSmooth: 0.5, strafeLean: 0.5, povShake: 0.4, jolt: 0.5 };
  for (const [name, eyes] of [['camera', false], ['firstPerson', true]]) await check(`${name}Time`, async () => {
    const from = await snapshot();
    await evaluate(`Boolean(window.__rv.editor.editTime('Slow motion', { speed: [{ t: ${at - 0.3}, v: 1, ease: 'smooth' }, { t: ${at}, v: 0.2, ease: 'smooth' }, { t: ${at + 0.6}, v: 1 }] }))`);
    await go(at + 0.2); await page('time');
    await command('timeFreeze'); await sleep(300);
    const freeze = await film('time');
    await go(await evaluate(`window.__rv.editor.clock.filmAt(${at + 0.7})`)); await command('timeRewind'); await sleep(300);
    await look(everything);
    if (!eyes) { await go(at); await command('shot-orbit'); await sleep(500); await tap('Digit3'); } else { await evaluate(`document.getElementById('cam-key-clear').click(), true`); await edit('No shots', '{ shots: undefined }'); await tap('Digit1'); }
    const end = await evaluate(`window.__rv.editor.clock.filmAt(${at + 0.6}, { last: true })`);
    await page('export'); await row('Save as', 'png', '#editor-export');
    const folder = await kit.render(Math.max(0, at - 0.3), Math.min(await total(), (end ?? at) + 2.6));
    const { timing } = JSON.parse(await fs.readFile(path.join(folder, 'timing.json'), 'utf8')), rows = [];
    // Where the film runs, crawls, stands and goes back, by how the take second goes on between two frames.
    const pace = timing.map((entry, i) => i ? (entry.take ?? entry.source ?? 0) - (timing[i - 1].take ?? timing[i - 1].source ?? 0) : 1 / 30), picks = {};
    for (const [index, step] of pace.entries()) { const kind = step < -1e-4 ? 'back' : Math.abs(step) < 1e-5 ? 'frozen' : step < 1 / 45 ? 'slow' : 'normal'; (picks[kind] ??= []).push(index); }
    for (const [kind, all] of Object.entries(picks)) for (const index of new Set([all[Math.floor(all.length / 3)], all[Math.floor(all.length * 0.8)]])) {
      const file = path.join(folder, `frame_${String(index + 1).padStart(6, '0')}.png`), rendered = await readPng(file);
      await go(timing[index].film);
      const still = await readPng(await grab(`${name}-${kind}-${index}`));
      const pixels = await stagePixels(still.width, still.height);
      rows.push({ kind, index, film: timing[index].film, export: differ(still, rendered), preview: differ(still, { width: still.width, height: still.height, channels: 4, out: pixels }) });
    }
    await shot(`${name}-everything`);
    kit.results[`${name}Rows`] = rows;
    kit.results.timing = timing.slice(0, 2);
    assert.ok(rows.every(({ export: { off, mean }, preview }) => off < 0.01 && mean < 1.5 && preview.mean < 5), JSON.stringify(rows));
    await kit.undoAll();
    assert.equal(await snapshot(), untouched, 'undone to the start');
    for (let i = 0; i < 200 && !(await evaluate(`document.getElementById('ed-redo').disabled`)); i++) await click('#ed-redo');
    // Only the cast again.
    await kit.undoAll(); await click('#ed-redo'); await sleep(200);
    assert.equal(await snapshot(), from);
    return { kinds: Object.fromEntries(Object.entries(picks).map(([kind, all]) => [kind, all.length])), rows, freeze };
  });

  await check('cutout', async () => {
    await go(at + 0.7); await look({ focusOn: 'bot:18', dof: 0.6, hide: `bot:${bot},bot:17` }); await sleep(600);
    await page('actors'); await shot('hidden-actor');
    const seen = await grab('hide-focus');
    await page('export'); await command('frameLayers');
    await sleep(3500);
    const folder = (await fs.readdir(kit.saveDir, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => path.join(kit.saveDir, entry.name));
    const files = {}; for (const dir of folder) for (const name of await fs.readdir(dir)) if (/players|matte|plate|map/.test(name)) { files[name] = dir; await fs.copyFile(path.join(dir, name), path.join(outDir, `layers-${name}`)); }
    assert.ok(files['players.png'], 'the players are cut out');
    await click('#ed-undo');
    return [seen, Object.keys(files)];
  });

  await check('esc', async () => {
    const rows = {};
    await page('actors'); await go(at + 0.5); await tap('Digit2'); await sleep(200);
    // From behind and above, so everything is in the picture.
    await evaluate(`(() => { const rv = window.__rv, p = rv.replay.frames[Math.round(${at + 0.5} * rv.replay.tickRate)]; rv.editor.flyFrom({ x: p.x + Math.sin(p.yaw) * 4, y: p.y + 4, z: p.z + Math.cos(p.yaw) * 4, yaw: p.yaw, pitch: -0.45, roll: 0, fov: 80 }); return true; })()`);
    await sleep(500);
    const pickRow = name => evaluate(`[...document.querySelectorAll('.actor-name')].find(node => node.textContent.includes(${JSON.stringify(name)})).click(), true`);
    await pickRow('Still one'); await sleep(400); await shot('gizmo');
    rows.move = held(await escDrag(`document.querySelector('.gizmo-slide')`, 60, 10));
    rows.axis = held(await escDrag(`document.querySelector('.gizmo-head')`, 50, -50));
    await pickRow('Route one'); await sleep(400);
    rows.route = held(await escDrag(`document.querySelector('.gizmo-slide')`, 40, 10));
    const clip = `document.querySelector('.actor-block')`, lane = `document.querySelector('.actor-blocks')`;
    rows.clip = held(await escDrag(clip, 60, 0, lane)); rows.trim = held(await escDrag(clip, -5, 0, lane, { edge: 0.98 })); rows.stretch = held(await escDrag(clip, 30, 0, lane, { edge: 0.98, alt: true }));
    rows.cue = held(await escDrag(`document.querySelector('.cue-key')`, 60, 0, 'self'));
    await page('world'); await look({ light1: 1.5 }); await evaluate(`(() => { const p = window.__rv.replay.frames[Math.round(${at + 0.5} * window.__rv.replay.tickRate)]; window.__rv.editor.edit('Light', { look: { ...window.__rv.editor.film.look, light1X: p.x, light1Y: p.y + 1, light1Z: p.z } }); return true; })()`); await sleep(500);
    await evaluate(`[...document.querySelectorAll('.ed-gizmo-tag')].map(node => node.textContent)`).then(tags => { rows.tags = tags; });
    await evaluate(`[...document.querySelectorAll('.look-lights button')].map(node => node.textContent)`).then(names => { rows.lights = names; });
    await shot('light-tags');
    kit.results.escRows = rows;
    const bad = Object.entries(rows).filter(([, row]) => row.ok === false).map(([name, row]) => `${name}: ${JSON.stringify(row)}`);
    assert.ok(!bad.length, bad.join(' '));
    return rows;
  });

  await check('remove', async () => {
    await kit.undoAll(); await click('#ed-redo'); await sleep(300);
    await edit('All on the second', `{ camera: { ...window.__rv.editor.film.camera, subject: 18, rig: 'orbit' }, look: { ...window.__rv.editor.film.look, focusOn: 'bot:18', dof: 0.5, hide: 'bot:18' } }`);
    await page('actors'); for (const name of ['Still one', 'Route one']) await evaluate(`[...document.querySelectorAll('.actor-name')].find(node => node.textContent.includes('${name}')).click(), true`); await sleep(200);
    const before = await snapshot();
    await command('actorRemove'); await sleep(400);
    const now = await snapshot(), said = await status();
    assert.ok(!/bot:18|"who":18|"subject":18/.test(now), `${said} ${now.length}`);
    await page('look'); await shot('actor-removed');
    await click('#ed-undo'); assert.equal(await snapshot(), before);
    return said;
  });

  await check('views', async () => { await kit.undoAll(); assert.equal(await snapshot(), untouched); return people(); });

  if (otherTake) await check('manyTakes', async () => {
    const rows = [];
    const census = async () => { await kit.send('HeapProfiler.collectGarbage'); return evaluate(`JSON.stringify([Math.round(performance.memory.usedJSHeapSize / 1048576), window.__rv.renderer.info.memory.geometries, window.__rv.renderer.info.memory.textures, window.__rv.renderer.info.programs.length])`); };
    for (const take of [otherTake, takePath, otherTake, takePath, takePath]) {
      await evaluate(`document.getElementById('review-menu').click(), true`); await sleep(1200);
      await evaluate(`document.querySelector('dialog[open] .danger, dialog[open] button[value=discard]')?.click(), true`); await kit.waitForMenu(); await kit.openTake(take); await sleep(1500);
      await go(at + 0.5); await look(everything); await go(at + 0.6); await sleep(500);
      rows.push(await census()); await kit.undoAll();
    }
    return rows;
  });
} catch (error) { kit.results.error = error.stack; console.log(error.stack); await shot('zz-failure').catch(() => {}); } finally { await kit.close(); }
