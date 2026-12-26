// Drives the replay editor's cameras and shots in an off-screen, unfocusable window (see app-session.mjs): recipes, cuts and glides, rigs on
// a body, numbers and curves of a key, a recorded flight, a frozen orbit, camera files, undo, and with --render a short MP4 with cuts.
// usage: node tools/smoke/camera-smoke.mjs <take.json> <output dir> [--render]
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { launchApp, sleep } from './app-session.mjs';
import { openPage } from './open-page.mjs';

const [takePath, outDir] = process.argv.slice(2);
const render = process.argv.includes('--render');
const app = await launchApp(outDir);
const { evaluate, waitFor, shot, tap, key, setValue, saveDir } = app;
const results = {};
const status = () => evaluate(`document.getElementById('status').textContent`);
const seekAt = () => evaluate(`Number(document.getElementById('seek').value)`);
const total = () => evaluate(`Number(document.getElementById('seek').max)`);
const go = seconds => setValue('seek', seconds, 'input');
const run = command => evaluate(`document.querySelector('.ed-menu-item[data-command="${command}"]').click(), true`);
const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click(), true`);
const cameras = () => evaluate(`[...document.querySelectorAll('#editor-camera .cam-row')].map(row => row.innerText.replace(/\\s+/g, ' ').trim() + (row.getAttribute('aria-pressed') === 'true' ? ' *' : ''))`);
const shots = () => evaluate(`[...document.querySelectorAll('.shot-block')].map(block => block.textContent)`);
const label = () => evaluate(`document.querySelector('.ed-cam-label-name').textContent`);
const pick = (panel, name, value) => evaluate(`(() => { const row = [...document.querySelectorAll('section[data-panel=${panel}] label')].find(entry => entry.firstElementChild?.textContent === ${JSON.stringify(name)});
  const control = row.querySelector('select, input'); control.value = ${JSON.stringify(value)}; control.dispatchEvent(new Event(control.tagName === 'SELECT' || control.type === 'text' ? 'change' : 'input', { bubbles: true })); return control.value; })()`);
const undoAll = async () => { for (let i = 0; i < 80 && !(await evaluate(`document.getElementById('ed-undo').disabled`)); i++) await click('#ed-undo'); };

try {
  await app.waitForMenu();
  await sleep(1000);
  await app.openTake(takePath);
  await sleep(2500);
  await evaluate(`document.getElementById('trim-reset').click(), document.getElementById('cam-key-clear').click(), true`);
  const length = await total();
  await click('.moments-row .moments-go');
  const kill = await seekAt() + 2;
  results.kill = kill;
  results.tabs = await evaluate(`[...document.querySelectorAll('.ed-tabs [role=tab]')].map(tab => [tab.textContent, tab.offsetLeft, tab.offsetWidth, tab.scrollWidth])`);
  results.menu = await evaluate(`[...document.querySelectorAll('#ed-menu-camera .ed-menu-item')].map(item => item.textContent)`);
  assert.equal(await evaluate(`document.querySelector('.ed-lane-head[data-lane=shots]').hidden`), true, 'no Shots track before there are shots');

  await evaluate(openPage('shots'));
  await sleep(500);
  await shot('01-shots-page');
  // Every ready-made move, from the player's own take.
  results.recipes = {};
  for (const id of ['orbit', 'push', 'pull', 'craneUp', 'craneDown', 'track', 'dolly', 'rise', 'reveal', 'whip', 'eyesOut', 'eyesIn']) {
    await go(kill - 1);
    const started = Date.now();
    await run(`shot-${id}`);
    results.recipes[id] = [await status(), Date.now() - started];
    const at = await seekAt();
    await go(at + (id === 'whip' ? 1.2 : 0.75));
    await sleep(700);
    await shot(`recipe-${id}`);
    assert.match(results.recipes[id][0], /from/);
    await undoAll();
  }

  await click('#cam-key-clear');
  await tap('Digit1');
  // An orbit with cuts, then a second camera and a glide.
  await go(kill - 2);
  await run('shot-orbit');
  await go(kill - 1);
  results.afterOrbit = { cameras: await cameras(), shots: await shots(), label: await label() };
  assert.deepEqual(results.afterOrbit.shots, ['First person', 'Orbit', 'First person']);
  await go(kill + 3.4);
  await run('shot-push');
  await pick('cuts', 'Blend', 0.8);
  await go(kill + 3.7);
  await sleep(600);
  await shot('02-glide');
  results.twoCameras = { cameras: await cameras(), shots: await shots() };
  await evaluate(openPage('camera'));
  await sleep(500);
  await shot('03-camera-page');
  await click('#editor-camera .cam-row:last-of-type');
  await sleep(300);
  results.solo = [await label(), await cameras()];
  await tap('Digit5');
  await sleep(200);
  results.film = await label();
  assert.equal(results.film, 'Film with shots');

  // The numbers, the timing curve and the length of the path.
  await click('#editor-camera .cam-row:nth-of-type(2)');
  await go(kill - 2);
  await sleep(400);
  await evaluate(`document.querySelector('section[data-panel=keyNumbers]').scrollIntoView(), true`);
  await sleep(200);
  results.numbers = await evaluate(`[...document.querySelectorAll('.cam-nums input')].map(input => input.value)`);
  await pick('keyNumbers', 'Height', '+0.5');
  results.numbersAfter = await evaluate(`[...document.querySelectorAll('.cam-nums input')].map(input => input.value)`);
  assert.ok(Math.abs(Number(results.numbersAfter[1]) - Number(results.numbers[1]) - 0.5) < 0.011);
  await shot('04-key-numbers');
  await run('pathEven');
  results.even = await status();
  await evaluate(`[...document.querySelectorAll('section[data-panel=timing] button')].find(button => button.textContent === 'Ease in and out').click(), true`);
  await go(kill - 1.7);
  await sleep(400);
  await shot('04-path-curve');

  // Out of the eyes of a bot and fixed to its hand.
  await run('cameraNew');
  await evaluate(`(() => { const rig = document.getElementById('cam-rig'); rig.value = 'mount'; rig.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  results.who = await evaluate(`[...document.querySelectorAll('section[data-panel=follow] select')].map(list => [...list.options].map(option => option.textContent))`);
  await pick('follow', 'Body part', 'handR');
  await go(kill - 3);
  await sleep(2500);
  await shot('05-mount-hand');
  results.mount = [await status(), await cameras()];
  await evaluate(`(() => { const rig = document.getElementById('cam-rig'); rig.value = 'eyes'; rig.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await pick('follow', 'Who', '0');
  await sleep(1200);
  await shot('06-bot-eyes');

  // Fly, look at him, record a flight.
  await tap('Digit2');
  await tap('KeyH', 0, { shiftKey: true });
  await sleep(700);
  await shot('07-framed');
  await go(kill - 3);
  await tap('KeyU');
  await key('KeyW'); await sleep(900); await key('KeyW', 'keyup');
  await key('KeyD'); await sleep(900);
  await shot('08-recording');
  await key('KeyD', 'keyup');
  await tap('KeyU');
  results.flight = [await status(), await cameras()];
  assert.match(results.flight[0], /Recorded/);

  // The camera for other programs, and back.
  await evaluate(openPage('shots'));
  for (const format of ['py', 'jsx', 'csv', 'json']) {
    await pick('motion', 'For', format);
    await run('cameraExport');
    await waitFor(`/Saved .*\\.${format}/.test(document.getElementById('status').textContent)`, 20_000, `${format} export`);
  }
  results.motionFiles = await Promise.all((await fs.readdir(saveDir)).map(async name => [name, (await fs.stat(path.join(saveDir, name))).size]));
  await evaluate(`document.querySelector('section[data-panel=motion]').scrollIntoView(), true`);
  await sleep(400);
  await shot('09-shots-page-end');
  await tap('Digit5');

  // The film stands still while the camera goes round.
  await go(kill - 5);
  await run('shot-frozen');
  results.frozen = [await total(), await status()];
  assert.ok(Math.abs(results.frozen[0] - length - 2.5) < 0.02);
  await go(kill - 5 + 1.2);
  await sleep(900);
  await shot('10-frozen-orbit');

  if (render) {
    // Half a second around the cut into the orbit, blended frames and all.
    const cut = kill - 2 + 2.5;
    await go(cut - 0.25);
    await tap('KeyI');
    await go(cut + 0.25);
    await tap('KeyO');
    await setValue('video-resolution', '720');
    await setValue('video-fps', '60');
    await go(cut + 0.1);
    await sleep(800);
    await shot('11-preview-before-render');
    await evaluate(`document.getElementById('video').click(), true`);
    await sleep(500);
    await waitFor(`/Saved .*mp4|canceled|Error|failed|exceeds|No video/i.test(document.getElementById('status').textContent) && document.getElementById('progress-box').hidden`, 300_000, 'render');
    results.renderStatus = await status();
    assert.match(results.renderStatus, /Saved/);
  }
  await undoAll();
  results.afterUndo = { total: await total(), cameras: await cameras(), lane: await evaluate(`document.querySelector('.ed-lane-head[data-lane=shots]').hidden`) };
  assert.ok(Math.abs(results.afterUndo.total - length) < 1e-6);
  assert.equal(results.afterUndo.lane, true);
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
