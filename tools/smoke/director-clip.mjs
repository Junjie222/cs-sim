// Makes one clip the way a person would, in an off-screen, unfocusable window (see app-session.mjs): finds a kill, cuts a clip of it, ramps
// it, adds an orbit and a cut, racks the focus, plays along as another actor, saves, opens the saved file again and renders it as MP4
// and as frames, which are compared with stills of the same moments. Needs a page built for these checks.
// usage: node tools/smoke/director-clip.mjs <take.json> <output dir>
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { differ, openKit, readPng, smallExport } from './film-kit.mjs';

const [takePath, outDir] = process.argv.slice(2);
const kit = await openKit(takePath, outDir);
const { evaluate, click, go, page, row, tap, key, check, shot, command, status, sleep, saveDir, total, seekAt, waitFor, grab } = kit;
const film = part => evaluate(`JSON.parse(JSON.stringify(window.__rv.editor.film.${part} ?? null))`);
/** What the film is, without what it was made on. */
const whole = () => evaluate(`(() => { const { version, ...film } = window.__rv.editor.film; return JSON.stringify(film, (name, value) => name === 'packed' ? [value.count, value.data.length] : value); })()`);
const pointer = (type, x, y, more = {}) => evaluate(`(() => { const stage = document.getElementById('stage'), box = stage.getBoundingClientRect();
  (document.elementFromPoint(box.left + ${x} * box.width, box.top + ${y} * box.height) ?? stage).dispatchEvent(new PointerEvent(${JSON.stringify(type)}, { clientX: box.left + ${x} * box.width, clientY: box.top + ${y} * box.height, pointerId: 5, button: 0, buttons: 1, bubbles: true, cancelable: true, ...${JSON.stringify(more)} })); return true; })()`);
const clickAt = async (x, y) => { await pointer('pointermove', x, y, { buttons: 0 }); await pointer('pointerdown', x, y); await pointer('pointerup', x, y); await sleep(250); };
/** Where in the picture somebody's chest is now: [x, y] from 0 to 1, or null when he is not in it. */
const onScreen = who => evaluate(`(() => { const rv = window.__rv, cam = rv.view.camera, at = ${who === 'player' ? 'rv.replay.frames[Math.round(rv.editor.clock.takeAt(rv.time) * rv.replay.tickRate)]' : `(row => row && { x: row[0], y: row[1], z: row[2] })(rv.replay.frames[Math.round(rv.editor.clock.takeAt(rv.time) * rv.replay.tickRate)].bots?.[${who}])`};
  if (!at) return null; const p = cam.position.clone().set(at.x, at.y + 1.2, at.z).project(cam); return p.z < 1 && Math.abs(p.x) < 0.95 && Math.abs(p.y) < 0.95 ? [(p.x + 1) / 2, (1 - p.y) / 2] : null; })()`);

try {
  await smallExport(kit);
  await page('camera');
  await shot('01-open');
  await check('clip', async () => {
    const rows = await evaluate(`[...document.querySelectorAll('.moments-row')].map(row => row.innerText.replace(/\\s+/g, ' ').trim())`);
    const before = await total();
    await evaluate(`[...document.querySelectorAll('.moments-row')].find(row => /^\\d/.test(row.innerText) || true).querySelectorAll('button')[2]?.click(), true`);
    await sleep(700);
    await shot('02-clip');
    return { rows: rows.slice(0, 6), before, after: await total(), status: await status(), buttons: await evaluate(`[...document.querySelector('.moments-row').querySelectorAll('button')].map(b => b.textContent)`) };
  });
  const kills = await evaluate(`(() => { const rv = window.__rv; const rows = rv.replay.takeEvents.rows.filter(row => row.type === 'death' && row.data?.actor !== undefined); return rows.map(row => [rv.editor.clock.filmAt(row.tick / rv.replay.tickRate), row.data.actor]).filter(([f]) => f !== null); })()`);
  kit.results.kills = kills;
  const [at, bot] = kills[0] ?? [await total() / 2, 0];
  await check('ramp', async () => {
    await go(at);
    await page('time');
    await command('timeSlam');
    await sleep(500);
    await shot('03-ramp');
    return [await status(), await total()];
  });
  await check('orbit', async () => {
    const now = await evaluate(`window.__rv.editor.clock.filmAt(window.__rv.editor.clock.takeAt(${at}))`);
    await go(Math.max(0, now - 0.4));
    await command('shot-orbit');
    await sleep(900);
    const said = await status();
    await go(await seekAt() + 0.8);
    await sleep(600);
    await shot('04-orbit');
    return [said, await film('shots')];
  });
  await check('cut', async () => {
    await go(await seekAt() + 0.6);
    await command('shot-push');
    await sleep(600);
    await shot('05-second-shot');
    return [await status(), await film('shots')];
  }).catch(() => {});
  await check('rack', async () => {
    const shots = await film('shots'), first = shots.find(row => typeof row.camera === 'number');
    await go(first.t + 0.2);
    await sleep(500);
    await page('look');
    const player = await onScreen('player');
    assert.ok(player, 'the player is in the orbit');
    await tap('KeyF', 0, { shiftKey: true });
    await shot('06-focus-hint');
    await clickAt(...player);
    const one = await status();
    await command('focusKey');
    await go(first.t + 1.4);
    await sleep(400);
    const target = await onScreen(bot);
    await row('Focus on', `bot:${bot}`, 'section[data-panel=focus]', 'change');
    await command('focusKey');
    await go(first.t + 0.8);
    await sleep(500);
    await shot('07-rack-middle');
    await go(first.t + 1.4);
    await sleep(500);
    await shot('07-rack-end');
    return { player, one, target, tracks: await film('lookTracks'), dof: await evaluate(`[window.__rv.editor.film.look.dof, window.__rv.editor.film.look.fstop]`) };
  });
  await check('layer', async () => {
    await go(Math.max(0, at - 1));
    await evaluate(`window.__strafePerf().playWithoutLock(true)`);
    await tap('KeyL', 0, { shiftKey: true });
    await sleep(1500);
    await shot('08-count-in');
    await sleep(2300);
    await key('KeyW'); await sleep(500); await key('KeyD'); await sleep(700); await tap('Space', 60); await sleep(600);
    await shot('09-playing-along');
    await key('KeyD', 'keyup'); await key('KeyW', 'keyup');
    await sleep(300);
    await tap('F9');
    await sleep(1500);
    await page('actors');
    await go(at);
    await sleep(900);
    await shot('10-layer');
    const actors = await film('actors');
    assert.equal(actors?.length, 1);
    return [await status(), actors];
  });
  const picks = await evaluate(`(() => { const c = window.__rv.editor; return c.duration; })()`);
  const stills = {}, moments = [0.15, 0.4, 0.62, 0.85].map(share => share * picks);
  await check('stills', async () => { for (const [i, t] of moments.entries()) { await go(t); stills[i] = await grab(`still-${i}`); } return moments; });
  const saved = await whole();
  await check('save', async () => {
    await go(moments[1]);
    await sleep(300);
    await tap('KeyS', 0, { ctrlKey: true });
    await sleep(2500);
    const files = (await fs.readdir(saveDir)).filter(name => /\.json$/.test(name) && !/look/.test(name));
    assert.ok(files.length, `nothing saved: ${await status()}`);
    kit.results.savedFile = files.at(-1);
    await shot('11-saved');
    const file = path.join(saveDir, files.at(-1));
    return [await status(), (await fs.stat(file)).size];
  });
  await check('reopen', async () => {
    await evaluate(`document.getElementById('review-menu').click(), true`);
    await sleep(1500);
    await kit.waitForMenu();
    await kit.openTake(path.join(saveDir, kit.results.savedFile));
    await sleep(2500);
    await go(moments[1]);
    await shot('12-reopened');
    const now = await whole();
    const a = JSON.parse(saved), b = JSON.parse(now), changed = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(name => JSON.stringify(a[name]) !== JSON.stringify(b[name]));
    kit.results.reopenChanged = changed.map(name => [name, JSON.stringify(a[name])?.slice(0, 700), JSON.stringify(b[name])?.slice(0, 700)]);
    const rows = [];
    for (const [i, t] of moments.entries()) { await go(t); rows.push(differ(await readPng(stills[i]), await readPng(await grab(`again-${i}`)))); }
    assert.ok(rows.every(({ off }) => off < 0.01), JSON.stringify(rows));
    return { changed, rows };
  });
  await check('frames', async () => {
    await page('export');
    await row('Save as', 'png', '#editor-export');
    const folder = await kit.render(moments[1] - 0.15, moments[1] + 0.15);
    const timing = JSON.parse(await fs.readFile(path.join(folder, 'timing.json'), 'utf8')), rows = [];
    for (const index of [0, 3, timing.timing.length - 1]) { await go(timing.timing[index].film); rows.push(differ(await readPng(await grab(`frame-still-${index}`)), await readPng(path.join(folder, `frame_${String(index + 1).padStart(6, '0')}.png`)))); }
    assert.ok(rows.every(({ off, mean }) => off < 0.01 && mean < 1.5), JSON.stringify(rows));
    return rows;
  });
  await check('mp4', async () => {
    await row('Save as', 'mp4', '#editor-export');
    await setValueAll();
    const file = await kit.render(0, await total());
    await shot('13-export-page');
    return [file, (await fs.stat(file)).size, await status()];
  });
} catch (error) { kit.results.error = error.stack; console.log(error.stack); await shot('zz-failure').catch(() => {}); } finally { await kit.close(); }
async function setValueAll() { await kit.setValue('video-resolution', '720'); await kit.setValue('video-fps', '60'); }
