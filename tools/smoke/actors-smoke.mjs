// Drives the Actors page in an off-screen, unfocusable window (see app-session.mjs): adding, moving, dressing and copying people, routes,
// clips, cues and playing along, with undo, and with --render a short MP4.
// usage: node tools/smoke/actors-smoke.mjs <take.json> <output dir> [--render] [--at seconds]
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { launchApp, sleep } from './app-session.mjs';
import { openPage } from './open-page.mjs';

const [takePath, outDir] = process.argv.slice(2);
const render = process.argv.includes('--render');
const start = Number(process.argv[process.argv.indexOf('--at') + 1]) || 4;
// A second take in the library of this run's own profile, to import.
const recent = path.join(outDir, 'profile', 'Recent takes'), take = JSON.parse(await fs.readFile(takePath, 'utf8'));
await fs.mkdir(recent, { recursive: true });
await fs.copyFile(takePath, path.join(recent, `${take.mapId}-51s-0badcafe.take.json`));
const there = take.frames[Math.round((start + 1.5) * take.tickRate)];
const app = await launchApp(outDir);
const { evaluate, waitFor, shot, tap, key, setValue } = app;
const results = {};
const status = () => evaluate(`document.getElementById('status').textContent`);
const go = seconds => setValue('seek', seconds, 'input');
const at = () => evaluate(`Number(document.getElementById('seek').value)`);
const run = command => evaluate(`document.querySelector('.ed-menu-item[data-command="${command}"]').click(), true`);
const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click(), true`);
const people = () => evaluate(`[...document.querySelectorAll('section[data-panel=actor-people] .actor-row')].map(row => row.innerText.replace(/\\s+/g, ' ').trim())`);
const lanes = () => evaluate(`[...document.querySelectorAll('.actor-block')].map(row => row.textContent + ' @' + row.style.left)`);
const undoName = () => evaluate(`document.getElementById('ed-undo').title`);
const person = name => evaluate(`[...document.querySelectorAll('section[data-panel=actor-people] .actor-row')].find(row => row.innerText.includes(${JSON.stringify(name)})).querySelector('.actor-name').click(), true`);
const pick = (panel, name, value) => evaluate(`(() => { const row = [...document.querySelectorAll('section[data-panel=${panel}] label')].find(entry => entry.firstElementChild?.textContent === ${JSON.stringify(name)});
  const control = row.querySelector('select, input'); control.value = ${JSON.stringify(value)}; control.dispatchEvent(new Event(control.tagName === 'SELECT' || control.type === 'text' ? 'change' : 'input', { bubbles: true })); return control.value; })()`);
const pointer = (type, x, y, more = {}) => evaluate(`(() => { const stage = document.getElementById('stage'), box = stage.getBoundingClientRect();
  (document.elementFromPoint(box.left + ${x} * box.width, box.top + ${y} * box.height) ?? stage).dispatchEvent(new PointerEvent(${JSON.stringify(type)}, { clientX: box.left + ${x} * box.width, clientY: box.top + ${y} * box.height, pointerId: 5, button: 0, buttons: 1, bubbles: true, cancelable: true, ...${JSON.stringify(more)} })); return true; })()`);
const clickAt = async (x, y) => { await pointer('pointermove', x, y, { buttons: 0 }); await pointer('pointerdown', x, y); await pointer('pointerup', x, y); await sleep(250); };
const handle = selector => evaluate(`(() => { const box = document.getElementById('stage').getBoundingClientRect(), node = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return node && [(node.left + node.width / 2 - box.left) / box.width, (node.top + node.height / 2 - box.top) / box.height]; })()`);
const undoAll = async () => { for (let i = 0; i < 80 && !(await evaluate(`document.getElementById('ed-undo').disabled`)); i++) await click('#ed-undo'); };

try {
  await app.waitForMenu();
  await sleep(1000);
  await app.openTake(takePath);
  await sleep(2500);
  await evaluate(`document.getElementById('trim-reset').click(), document.getElementById('cam-key-clear').click(), true`);
  results.menu = await evaluate(`[...document.querySelectorAll('#ed-menu-scene .ed-menu-item')].map(item => item.textContent)`);
  await go(start);
  await tap('Digit2');
  await tap('KeyH', 0, { shiftKey: true });
  await sleep(700);
  await evaluate(openPage('actors'));
  await sleep(500);
  results.people = await people();
  await shot('01-page');

  await run('actorAdd');
  await sleep(200);
  results.hint = await evaluate(`document.querySelector('.ed-gizmo-hint').textContent`);
  await clickAt(0.36, 0.72);
  await sleep(1200);
  results.added = [await status(), await people(), await undoName()];
  assert.match(results.added[0], /is in the scene/);
  await shot('02-added');
  // Pulled along by the red arrow, and taken back with Esc.
  const head = await handle('.gizmo-head.is-x') ?? await handle('.gizmo-head.is-z');
  results.head = head;
  if (head) {
    await pointer('pointermove', ...head, { buttons: 0 });
    await pointer('pointerdown', ...head);
    for (let i = 1; i <= 6; i++) await pointer('pointermove', head[0] + i * 0.012, head[1]);
    await pointer('pointerup', head[0] + 0.072, head[1]);
    await sleep(400);
    results.moved = await undoName();
    await shot('03-moved');
  }
  results.weapons = await evaluate(`[...document.querySelectorAll('section[data-panel=actor-person] select')].map(list => list.options.length + ' ' + (list.selectedOptions[0]?.textContent ?? ''))`);
  const awp = await evaluate(`[...document.querySelectorAll('section[data-panel=actor-person] option')].find(option => option.textContent === 'AWP')?.value ?? null`);
  if (awp) await pick('actor-person', 'Weapon', awp);
  await pick('actor-person', 'Look at', 'player');
  await sleep(2500);
  results.finishes = await evaluate(`(() => { const list = [...document.querySelectorAll('section[data-panel=actor-person] label')].find(row => row.firstElementChild?.textContent === 'Skin'); return list && !list.hidden ? [...list.querySelectorAll('option')].slice(0, 5).map(option => [option.value, option.textContent]) : null; })()`);
  if (results.finishes?.[4]) { await pick('actor-person', 'Skin', results.finishes[4][0]); await sleep(3500); }
  await shot('04-dressed');

  // A route of three points, and he runs it.
  await run('actorRoute');
  await clickAt(0.52, 0.66);
  await clickAt(0.66, 0.74);
  await tap('Escape');
  await sleep(400);
  results.route = [await status(), await lanes()];
  await shot('05-route');
  await go(start + 0.9);
  await sleep(700);
  await shot('06-route-running');
  await go(start + 0.4);
  await run('actorSplit');
  results.split = await lanes();
  await run('actorReverse');
  await go(start + 0.6);
  await run('actorFreeze');
  results.clips = await lanes();
  await sleep(300);
  await shot('07-clips');

  // The recorded player and a bot: copied, turned round, hidden.
  await go(start);
  await person('The player');
  await run('actorDuplicate');
  await sleep(800);
  results.copy = [await status(), await people()];
  const bot = (await evaluate(`[...document.querySelectorAll('section[data-panel=actor-people] .actor-row')].map(row => row.querySelector('.actor-name > span').textContent)`))[1];
  await person(bot);
  await run('actorHide');
  results.hidden = await people();
  await sleep(500);
  await shot('08-copy');

  // Cues.
  for (const [i, kind] of ['he', 'smoke', 'fire', 'shot'].entries()) {
    await go(start + 0.2 + i * 0.1);
    await run(`cue-${kind}`);
    await clickAt([0.2, 0.3, 0.8, 0.62][i], 0.6);
    assert.match(await status(), / at /);
  }
  for (const [name, seconds] of [['he', 0.32], ['shots', 0.53], ['smoke', 1.6]]) { await go(start + seconds); await sleep(900); await shot(`09-cues-${name}`); }
  results.cues = await evaluate(`[...document.querySelectorAll('.cue-key')].map(mark => mark.title)`);
  await evaluate(`document.querySelector('section[data-panel=cues]').scrollIntoView(), true`);
  await sleep(200);
  await shot('10-cue-panel');
  results.playFrom = await at();
  await click('#play');
  await sleep(2500);
  await click('#play');
  results.playedTo = await at();

  // Playing along.
  await go(start);
  await evaluate(`window.__strafePerf().playWithoutLock(true)`);
  await run('actorLayer');
  await sleep(1500);
  results.layerStart = await evaluate(`document.body.className`);
  await shot('11-count-in');
  await sleep(2200);
  await key('KeyW');
  await sleep(1500);
  await shot('12-playing-along');
  // The others are pictures of the recording around him.
  await evaluate(`window.__strafePerf().face(${there.x}, ${there.z}), true`);
  await sleep(300);
  await shot('12-the-others');
  await key('KeyW', 'keyup');
  // Enter begins again from the count-in, and F9 keeps what came after it.
  await tap('Enter');
  await sleep(4700);
  await tap('F9');
  await sleep(1500);
  results.layer = [await evaluate(`document.body.className`), await status(), await people(), await lanes(), await at(), await undoName()];
  assert.match(results.layer[0], /screen-review/);
  results.layerLasts = await evaluate(`[...document.querySelectorAll('section[data-panel=actor-clips] label')].find(row => row.firstElementChild?.textContent === 'Duration').querySelector('input').value`);
  assert.ok(Number.parseFloat(results.layerLasts) < 3, 'only the second go is kept');
  await go(start + 1);
  await sleep(1200);
  await shot('13-layer-added');

  // Somebody out of another take, from the playhead on.
  await go(start);
  await run('actorImport');
  await waitFor(`document.querySelectorAll('section[data-panel=actor-imports] .actor-row').length > 0`, 20_000, 'saved takes');
  await evaluate(`[...document.querySelectorAll('section[data-panel=actor-imports] .actor-row')].find(row => row.innerText.includes('Recent take')).querySelector('.actor-act').click(), true`);
  await waitFor(`document.querySelectorAll('section[data-panel=actor-people] .actor-row').length > ${results.layer[2].length}`, 60_000, 'import');
  results.imported = [await status(), await people()];
  await sleep(500);
  await shot('14-imported');
  // A camera that goes round an actor and one out of his eyes.
  await evaluate(openPage('camera'));
  await run('cameraNew');
  await evaluate(`(() => { const rig = document.getElementById('cam-rig'); rig.value = 'eyes'; rig.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  results.subjects = await evaluate(`[...document.querySelectorAll('section[data-panel=follow] select')].map(list => [...list.options].map(option => [option.value, option.textContent]))`);
  const copy = results.subjects.flat().find(([, name]) => name === 'Player copy');
  if (copy) { await pick('follow', 'Target', copy[0]); await go(start + 0.5); await sleep(1200); await shot('14-actor-eyes'); }
  await tap('Digit2');

  if (render) {
    await go(start + 0.2);
    await tap('KeyI');
    await go(start + 0.8);
    await tap('KeyO');
    await setValue('video-resolution', '720');
    await setValue('video-fps', '60');
    await go(start + 0.5);
    await sleep(900);
    await shot('16-preview');
    await evaluate(`document.getElementById('video').click(), true`);
    await sleep(500);
    await waitFor(`/Saved .*mp4|canceled|Error|failed|exceeds|No video/i.test(document.getElementById('status').textContent) && document.getElementById('progress-box').hidden`, 300_000, 'render');
    results.render = await status();
    assert.match(results.render, /Saved/);
  }
  await undoAll();
  results.afterUndo = [await people(), await lanes(), await evaluate(`document.querySelectorAll('.cue-key').length`)];
  await sleep(700);
  await shot('15-undone');
} catch (error) {
  results.error = error.stack;
  results.statuses = await app.statuses?.();
  await shot('zz-failure').catch(() => {});
} finally {
  results.consoleErrors = app.consoleErrors.slice(0, 20);
  await fs.writeFile(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  await app.close();
  if (results.error || results.consoleErrors.length) process.exitCode = 1;
}
