// What the director waves had left unproven, on any take with kills, in an off-screen, unfocusable window: a shot that glides in, lightning on
// kills, flashbang, molotov and sound cues, a mute rewind, a light pulled by its handle and let go with Esc, smoke, fog and rain together, a
// look given to the film by a file, and the frames inside an MP4 against stills. Needs a page built for these checks and ffmpeg on the path.
// usage: node tools/smoke/director-left.mjs <take.json> <output dir>
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { differ, openKit, readPng, smallExport } from './film-kit.mjs';
const [takePath, outDir] = process.argv.slice(2);
const kit = await openKit(takePath, outDir);
const { evaluate, check, go, page, row, tap, shot, command, status, sleep, grab } = kit;
const edit = (label, patch) => evaluate(`window.__rv.editor.edit(${JSON.stringify(label)}, ${patch})`);
const look = patch => edit('Look', `{ look: { ...window.__rv.editor.film.look, ...${JSON.stringify(patch)} } }`);
const bright = async file => { const { out, channels, width, height } = await readPng(file); let sum = 0; for (let i = 0; i < width * height; i++) sum += out[i * channels] + out[i * channels + 1] + out[i * channels + 2]; return Math.round(sum / (width * height * 3)); };
try {
  await smallExport(kit);
  const deaths = await evaluate(`window.__rv.replay.takeEvents.rows.filter(row => row.type === 'death' && row.data?.actor !== undefined).map(row => row.tick / window.__rv.replay.tickRate)`);
  const at = deaths[0];
  kit.results.deaths = deaths;
  await check('lightning', async () => {
    await tap('Digit3'); await tap('Digit1');
    await look({ lightning: 1, lightningCue: 'kills' });
    await go(at - 0.2); const before = await bright(await grab('lightning-before')); await go(at + 0.04); const on = await bright(await grab('lightning-on')); await go(at + 2); const after = await bright(await grab('lightning-after'));
    await kit.undoAll();
    assert.ok(on > before + 8 && on > after + 8, `${before} ${on} ${after}`); return [before, on, after];
  });
  await check('flashbang', async () => {
    await go(at); await page('actors');
    await evaluate(`(() => { const rv = window.__rv, p = rv.replay.frames[Math.round(${at} * rv.replay.tickRate)], ahead = far => ({ x: p.x - Math.sin(p.yaw) * far, y: p.y + 1.4, z: p.z - Math.cos(p.yaw) * far });
      rv.editor.edit('Cues', { cues: [{ id: 1, t: ${at + 0.2}, kind: 'flash', ...ahead(3) }, { id: 2, t: ${at + 0.6}, kind: 'molotov', ...ahead(6), y: p.y }, { id: 3, t: ${at + 1}, kind: 'sound', name: 'x', ...ahead(2) }] }); return rv.editor.film.cues.map(cue => cue.kind + (cue.name ?? '')); })()`).then(kinds => { kit.results.cueKinds = kinds; });
    await go(at + 0.1); const before = await bright(await grab('flash-before')); await go(at + 0.3); const on = await bright(await grab('flash-on')); await shot('flash-page'); await go(at + 4.5); const after = await bright(await grab('flash-fire'));
    await kit.undoAll(); return { before, on, after };
  });
  await check('glide', async () => {
    const length = await kit.total(), from = Math.min(at + 1, length - 9);
    await go(from); await command('shot-orbit'); await sleep(500); await command('cutNext'); await sleep(200); await command('shot-push'); await sleep(500);
    const shots = await evaluate(`window.__rv.editor.film.shots`), cut = shots.findIndex((entry, i) => i && typeof entry.camera === 'number' && typeof shots[i - 1].camera === 'number'), t = shots[cut].t;
    const camera = async when => { await go(when); await sleep(150); return evaluate(`(() => { const { position: p } = window.__rv.view.camera; return [p.x, p.y, p.z]; })()`); };
    const far = (a, b) => Math.hypot(...a.map((value, i) => value - b[i]));
    const jump = far(await camera(t - 0.02), await camera(t + 0.02));
    await page('shots'); await go(t + 0.05); await row('Glide in', 1, '.inspector');
    const steps = []; for (let i = 0; i <= 8; i++) steps.push(await camera(t - 0.05 + i * 0.15));
    const most = Math.max(...steps.slice(1).map((step, i) => far(step, steps[i])));
    await go(t + 0.4); await shot('glide-page'); await kit.undoAll();
    assert.ok(jump > 0.5 && most < jump, `${jump} ${most}`); return { jump, most };
  });
  await check('light', async () => {
    await go(at); await tap('Digit2'); await page('look');
    await evaluate(`(() => { const rv = window.__rv, p = rv.replay.frames[Math.round(${at} * rv.replay.tickRate)]; rv.editor.flyFrom({ x: p.x + Math.sin(p.yaw) * 4, y: p.y + 3, z: p.z + Math.cos(p.yaw) * 4, yaw: p.yaw, pitch: -0.4, roll: 0, fov: 80 });
      rv.editor.edit('Light', { look: { ...rv.editor.film.look, light1: 3, light1Color: '#ff5a4a', light1X: p.x, light1Y: p.y + 1, light1Z: p.z } }); return true; })()`);
    const pages = {};
    for (const name of ['world', 'look', 'effects']) { await page(name); await sleep(300); pages[name] = await evaluate(`[...document.querySelectorAll('.ed-gizmo-tag')].map(node => node.textContent)`); if (pages[name].length) break; }
    const x = () => evaluate(`window.__rv.editor.film.look.light1X`), first = await x();
    const spot = await evaluate(`(() => { const tag = document.querySelector('.ed-gizmo-tag'); if (!tag) return null; const [, tx, ty] = tag.style.transform.match(/translate\\(([-\\d.]+)px, ([-\\d.]+)px/); const box = document.getElementById('stage').getBoundingClientRect(); return [box.left + Number(tx), box.top + Number(ty)]; })()`);
    assert.ok(spot, JSON.stringify(pages));
    const press = (px, py, type, buttons) => evaluate(`document.querySelector('#stage canvas').dispatchEvent(new PointerEvent('${type}', { bubbles: true, cancelable: true, button: 0, buttons: ${buttons}, pointerId: 7, clientX: ${px}, clientY: ${py} }))`);
    await press(...spot, 'pointerdown', 1); await press(...spot, 'pointerup', 0); await sleep(300); await shot('light-handles');
    const pull = async end => { await press(...spot, 'pointerdown', 1); for (const step of [15, 40, 80]) await press(spot[0] + step, spot[1] + 5, 'pointermove', 1); await sleep(200); const during = await x(); if (end === 'esc') await tap('Escape'); await press(spot[0] + 90, spot[1] + 5, 'pointermove', 1); await press(spot[0] + 90, spot[1] + 5, 'pointerup', 0); await sleep(200); return [during, await x()]; };
    const [pulled, back] = await pull('esc'), [, kept] = await pull('drop');
    await kit.click('#ed-undo'); const undone = await x(); await kit.undoAll();
    assert.ok(pulled !== first && back === first && kept !== first && undone === first, JSON.stringify([first, pulled, back, kept, undone])); return { pages, first, pulled, kept };
  });
  await check('atmosphere', async () => {
    await tap('Digit3'); await tap('Digit1');
    await evaluate(`(() => { const rv = window.__rv, p = rv.replay.frames[Math.round(${at} * rv.replay.tickRate)]; rv.editor.edit('Smoke', { cues: [{ id: 1, t: ${at}, kind: 'smoke', x: p.x - Math.sin(p.yaw) * 7, y: p.y, z: p.z - Math.cos(p.yaw) * 7 }] }); return true; })()`);
    await go(at + 2.5); const plain = await grab('smoke-plain');
    await look({ fog: 0.4, heightFog: 0.4, shafts: 0.5, rain: 0.7, wetness: 0.6, puddles: 0.5, ao: 0.6 }); await sleep(500);
    const all = await grab('smoke-atmosphere'); await shot('atmosphere'); await kit.undoAll(); return differ(await readPng(plain), await readPng(all));
  });
  await check('mp4Frames', async () => {
    await go(at); await command('timeSlam'); await look({ vignette: 0.3, contrast: 1.1 }); await page('export');
    await row('Save as', 'mp4', '#editor-export'); await kit.setValue('video-fps', '30');
    const from = Math.max(0, at - 0.3), file = await kit.render(from, at + 1.7), rows = [];
    for (const frame of [2, 20, 45]) {
      const image = path.join(outDir, `mp4-${frame}.png`);
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', file, '-vf', `select=eq(n\\,${frame}),scale=in_color_matrix=bt709:in_range=tv`, '-frames:v', '1', '-pix_fmt', 'rgb24', image]);
      const start = await evaluate(`window.__rv.editor.film.range?.in ?? 0`); await go(start + (frame + 0.5) / 30); const middle = differ(await readPng(await grab(`mp4-still-${frame}b`)), await readPng(image));
      await go(start + frame / 30); rows.push([differ(await readPng(await grab(`mp4-still-${frame}`)), await readPng(image)), middle]);
    }
    await kit.undoAll();
    assert.ok(rows.every(both => Math.min(...both.map(({ mean }) => mean)) < 6), JSON.stringify(rows)); return rows;
  });
  await check('muteRewind', async () => { await page('time'); return evaluate(`(() => { const select = [...document.querySelectorAll('.inspector label')].find(node => node.firstElementChild?.textContent === 'Backwards')?.querySelector('select'); if (!select) return 'no control'; const options = [...select.options].map(o => o.textContent); select.value = select.options[select.options.length - 1].value; select.dispatchEvent(new Event('change', { bubbles: true })); return [options, document.getElementById('sound-back').value]; })()`); });
} catch (error) { kit.results.error = error.stack; console.log(error.stack); await shot('zz-failure').catch(() => {}); } finally { await kit.close(); }
