// Draws every effect of the look on a recorded take in an off-screen, unfocusable window (see app-session.mjs) and keeps a picture of each
// to look at. Also checks that the preview, a still and the export's own preview agree, that nothing is left on after undoing, and that
// the graphics card reported nothing.
// usage: node tools/smoke/look-smoke.mjs <take.json> <output dir> [part,part]      parts: styles cast kills focus lights picks lens shader feel moves same pages
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { launchApp, sleep } from './app-session.mjs';
import { differ } from './frame-compare.mjs';
import { openPage } from './open-page.mjs';

const [takePath, outDir, wanted = ''] = process.argv.slice(2);
const app = await launchApp(outDir);
const { evaluate, waitFor, shot, tap, setValue, saveDir, send } = app;
const results = { failed: [], pictures: [] };
const graphics = [];
app.onEvent = (method, params) => { if (method === 'Log.entryAdded' && /webgl|gl_|glsl|shader/i.test(params.entry.text)) graphics.push(params.entry.text.slice(0, 400)); };
await send('Log.enable');

const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click(), true`);
const command = id => evaluate(`(document.querySelector('.ed-menu-item[data-command="${id}"]') ?? document.querySelector('#ed-palette-extra [data-command="${id}"]')).click(), true`);
const go = async seconds => { await setValue('seek', seconds, 'input'); await sleep(350); };
const seekAt = () => evaluate(`Number(document.getElementById('seek').value)`);
const status = () => evaluate(`document.getElementById('status').textContent`);
const button = (panel, text) => evaluate(`(() => { const found = [...document.querySelectorAll('[data-panel="${panel}"] button')].find(node => node.textContent.trim().startsWith(${JSON.stringify(text)})); if (!found) throw new Error('no button ${text}'); found.click(); return true; })()`);
/** Sets controls of the look by name, as a hand on them would. */
const set = async values => {
  await evaluate(`(() => { for (const [name, value] of Object.entries(${JSON.stringify(values)})) { const node = document.getElementById('look-' + name); if (!node) throw new Error('no control for ' + name);
    node.value = value; if (node.value !== String(value) && node.type !== 'range') throw new Error(name + ' does not take ' + value); node.dispatchEvent(new Event(node.tagName === 'SELECT' ? 'change' : 'input')); } return true; })()`);
  await sleep(350);
};
const undoAll = async () => { await evaluate(`(async () => { for (let i = 0; i < 200 && !document.getElementById('ed-undo').disabled; i++) { document.getElementById('ed-undo').click(); await null; } return true; })()`); await sleep(300); };
/** The window with the picture on the stage. (A capture cut to the stage comes back black: it draws the page anew, without the canvas.) */
async function stage(name) {
  results.stage ??= await evaluate(`(() => { const { left, top, width, height } = document.querySelector('#stage canvas').getBoundingClientRect(); return [width, height, left, top].map(Math.round).join(':'); })()`);
  await shot(name);
  results.pictures.push(name);
}
async function check(name, run) {
  if (wanted && !wanted.split(',').includes(name)) return;
  const before = graphics.length;
  try { results[name] = await run() ?? 'ok'; } catch (error) {
    results.failed.push(name);
    results[name] = error.message;
    await shot(`failed-${name}`).catch(() => {});
  }
  if (graphics.length > before) { results.failed.push(`${name}: graphics`); }
  await undoAll().catch(() => {});
}

try {
  await app.waitForMenu();
  await sleep(1000);
  await app.openTake(takePath);
  await sleep(2500);
  await click('.moments-row .moments-go');
  await sleep(400);
  const kill = await seekAt() + 2;
  results.kill = kill;
  const doubled = await evaluate(`(() => { const seen = new Set(), twice = []; for (const node of document.querySelectorAll('[id]')) { if (seen.has(node.id)) twice.push(node.id); seen.add(node.id); } return twice; })()`);
  assert.deepEqual(doubled, []);
  await tap('Digit3');
  await go(kill - 0.4);
  await stage('plain-chase');

  await check('styles', async () => {
    for (const [text, name] of [['Noir', 'noir'], ['Dream', 'dream'], ['VHS', 'vhs'], ['Cel', 'cel'], ['White', 'white-world'], ['Grey', 'grey-world']]) {
      await evaluate(openPage('effects'));
      await button('styles', text);
      await sleep(400);
      await stage(`style-${name}`);
      await undoAll();
    }
    await set({ fade: 0.5, fadeColor: '#3050ff' }); await stage('fade-half'); await undoAll();
    await set({ brightness: 0.4 }); await stage('brightness'); await undoAll();
    await stage('plain-again');
  });
  await check('cast', async () => {
    await evaluate(openPage('effects'));
    await set({ xray: 'tint' }); await stage('xray-tint');
    await set({ xray: 'full', worldGrey: 1 }); await stage('xray-full'); await undoAll();
    await button('cast', 'Green screen'); await sleep(400); await stage('green-screen'); await undoAll();
    const names = await evaluate(`[...document.querySelectorAll('.look-hide label')].map(node => node.textContent.trim())`);
    await evaluate(`document.querySelector('[data-panel="hide"] select').value = 'player', document.querySelector('[data-panel="hide"] select').dispatchEvent(new Event('change')), true`);
    await sleep(400); await stage('solo-player'); await undoAll();
    await tap('Digit1'); await evaluate(`[...document.querySelectorAll('.look-hide label')].find(node => node.textContent.includes('Gun')).querySelector('input').click(), true`);
    await sleep(400); await stage('no-gun'); await undoAll(); await tap('Digit3');
    return names;
  });
  await check('kills', async () => {
    await evaluate(openPage('effects'));
    await tap('Digit1');
    await set({ killFlash: 0.8 });
    for (const [at, name] of [[kill - 0.05, 'before'], [kill + 0.05, 'at'], [kill + 0.25, 'after']]) { await go(at); await stage(`flash-${name}`); }
    await undoAll();
    for (const style of ['colour', 'drain', 'light', 'white']) { await set({ killWave: 1, waveStyle: style }); await go(kill + 0.5); await stage(`wave-${style}`); await undoAll(); }
    await tap('Digit3');
  });
  await check('focus', async () => {
    await go(kill - 0.4);
    await evaluate(openPage('look'));
    await set({ dof: 1, focusOn: 'player', fstop: 1.4 }); await stage('focus-player');
    const bots = await evaluate(`[...document.getElementById('look-focusOn').options].map(option => [option.value, option.textContent])`);
    const bot = bots.find(([value]) => value.startsWith('bot:'))[0];
    await set({ focusOn: bot, bokeh: '6', bokehGlow: 1 }); await stage('focus-bot');
    for (const aid of ['1', '2']) { await evaluate(`(() => { const list = [...document.querySelectorAll('[data-panel="focus"] select')].at(-1); list.value = '${aid}'; list.dispatchEvent(new Event('change')); return true; })()`); await sleep(400); await stage(`focus-aid-${aid}`); }
    await evaluate(`(() => { const list = [...document.querySelectorAll('[data-panel="focus"] select')].at(-1); list.value = '0'; list.dispatchEvent(new Event('change')); return true; })()`);
    await tap('Digit1'); await sleep(400); await stage('focus-bot-pov'); await tap('Digit3');
    await undoAll();
    // A rack: the player now, the bot a second later.
    await set({ dof: 1, focusOn: 'player', fstop: 1.4 }); await command('focusKey'); await go(kill + 0.6); await set({ focusOn: bot });
    await go(kill + 0.1); await stage('focus-rack'); await shot('focus-rack-page');
    return bots;
  });
  await check('lights', async () => {
    await go(kill - 0.4);
    await evaluate(openPage('world'));
    await command('lightCamera'); await sleep(400); await stage('light-camera');
    await set({ light1On: 'player', light1: 2 }); await stage('light-player');
    await set({ lightBeams: 1, light1Cone: 70, light1Yaw: 0, light1Pitch: -50 }); await stage('light-beam'); await shot('lights-page');
    await undoAll();
  });
  await check('picks', async () => {
    // Clicks inside the page only, on the picture: the player in the middle, then a wall; a light put on the floor, dragged, and the drag taken back.
    const press = (x, y) => evaluate(`(() => { const stage = document.getElementById('stage'), box = stage.querySelector('canvas').getBoundingClientRect(); const at = { bubbles: true, cancelable: true, button: 0, buttons: 1, pointerId: 5, clientX: box.left + box.width * ${x}, clientY: box.top + box.height * ${y} };
      for (const type of ['pointermove', 'pointerdown', 'pointerup', 'click']) stage.querySelector('canvas').dispatchEvent(new PointerEvent(type, { ...at, buttons: type === 'pointerdown' ? 1 : 0 })); return true; })()`);
    const undoName = () => evaluate(`document.getElementById('ed-undo').title`);
    const said = {};
    await go(kill - 0.4);
    await command('focusPick'); await sleep(400); await shot('pick-hint'); await press(0.5, 0.46); await sleep(500); said.player = await status(); await stage('pick-player');
    await command('focusPick'); await sleep(300); await press(0.66, 0.4); await sleep(500); said.wall = await status();
    assert.match(said.player, /follows/i); assert.match(said.wall, /m\.$/);
    await undoAll();
    await command('lightAdd'); await sleep(400); await press(0.42, 0.72); await sleep(600); said.light = await status(); await stage('pick-light');
    await command('lookCopy'); await undoAll();
    await evaluate(openPage('effects')); await set({ cel: 1 }); await command('lookCopy'); await undoAll(); await command('lookPaste'); await sleep(300);
    said.pasted = await evaluate(`document.getElementById('look-cel').value`);
    assert.equal(said.pasted, '1');
    said.undo = await undoName();
    // Copied keys: the diamond, then all of them at another moment.
    await undoAll(); await set({ vhs: 0.3 }); await evaluate(`document.getElementById('look-vhs').closest('label').querySelector('button').click(), true`); await go(kill + 1); await command('lookKeyAll'); await sleep(300); said.keyed = await status();
    assert.match(said.keyed, /Keyed 1 setting /);
    return said;
  });
  await check('lens', async () => {
    await evaluate(openPage('effects'));
    await tap('Digit1');
    await set({ lensRain: 1 }); await stage('lens-rain'); await undoAll();
    for (const text of ['Wide flare', 'Film grain', 'Thick dust']) { await button('lensFx', text); await sleep(300); }
    await stage('lens-looks'); await undoAll(); await tap('Digit3');
  });
  await check('shader', async () => {
    await evaluate(openPage('effects'));
    const names = await evaluate(`[...document.querySelectorAll('[data-panel="shader"] select')][0].options.length`);
    for (const id of await evaluate(`[...document.querySelectorAll('[data-panel="shader"] select option')].map(option => option.value).filter(Boolean)`)) {
      await evaluate(`(() => { const list = document.querySelector('[data-panel="shader"] select'); list.value = '${id}'; list.dispatchEvent(new Event('change')); return true; })()`);
      await go(kill + 0.25);
      await stage(`shader-${id}`);
      const errors = await evaluate(`document.querySelector('.look-shader-errors').textContent`);
      assert.equal(errors, '', id);
    }
    const type = code => evaluate(`(() => { const box = document.querySelector('.look-shader-code'); box.dispatchEvent(new Event('focus')); box.value = ${JSON.stringify(code)}; box.dispatchEvent(new Event('input')); return true; })()`);
    await type('vec3 final(vec2 uv) {\n  return scene(uv) * wrong;\n}');
    await sleep(800);
    const text = await evaluate(`document.querySelector('.look-shader-errors').textContent`);
    assert.match(text, /Line 2/);
    await evaluate(`document.querySelector('.look-shader-code').scrollIntoView({ block: 'center' }), true`);
    await sleep(200);
    await shot('shader-page');
    await type('vec3 final(vec2 uv) {\n  return scene(uv).bgr;\n}');
    await sleep(800);
    await stage('shader-typed');
    return { names, text };
  });
  await check('feel', async () => {
    await tap('Digit1'); await go(kill + 0.02);
    await evaluate(openPage('camera'));
    await stage('feel-plain');
    await set({ viewKick: 2 }); await stage('feel-kick'); await undoAll();
    await set({ strafeLean: 1, aimSmooth: 1, povShake: 1 }); await stage('feel-all'); await undoAll();
    await tap('Digit3'); await set({ jolt: 1 }); await stage('feel-jolt'); await undoAll();
  });
  await check('moves', async () => {
    await go(kill - 2); await tap('KeyI'); await go(kill + 2); await tap('KeyO');
    await command('exposureEven');
    await waitFor(`!document.getElementById('play').disabled`, 60_000, 'measuring');
    await sleep(500);
    const even = await status();
    await undoAll();
    await go(kill - 2); await tap('KeyI'); await go(kill + 2); await tap('KeyO');
    await command('sunSweep'); await sleep(400);
    const sweep = await status();
    for (const at of [-2, -1, 1.7]) { await go(kill + at); await stage(`sun-${at + 2}`); }
    await shot('sun-page');
    await undoAll();
    await go(0); await command('fadeIn'); await go(0.4); await stage('fade-in'); await shot('fade-page');
    return { even, sweep };
  });
  await check('same', async () => {
    // Everything at once, reached from before and from behind, as a still and as a rendered frame.
    const saved = async run => { const before = new Set(await fs.readdir(saveDir)); await run(); for (let i = 0; i < 600; i++) { await sleep(200); const name = (await fs.readdir(saveDir)).find(found => !before.has(found)); if (name && await evaluate(`document.getElementById('progress-box').hidden && !document.getElementById('play').disabled`)) return path.join(saveDir, name); } throw new Error('nothing was saved'); };
    const still = async name => { const to = path.join(outDir, `${name}.png`); await fs.rename(await saved(() => tap('KeyG', 0, { shiftKey: true })), to); return to; };
    const row = (label, value) => evaluate(`(() => { const input = [...document.querySelectorAll('#editor-export label')].find(node => node.textContent.trim().startsWith(${JSON.stringify(label)})).querySelector('select, input'); input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('change')); return true; })()`);
    await evaluate(`document.getElementById('video-quick-save').checked || document.getElementById('video-quick-save').click(), true`);
    await evaluate(openPage('export'));
    await setValue('video-resolution', 'custom'); await row('Size', '960x540'); await setValue('video-fps', '60'); await setValue('video-blend', '1'); await row('Save as', 'png');
    const looks = { lit: { dof: 0.7, focusOn: 'player', fstop: 2, bokeh: '6', light1: 2, light1On: 'player', light1Cone: 90, lightBeams: 0.5, ink: 0.8, killWave: 1, killFlash: 0.6, dream: 0.4, vhs: 0.5, lensRain: 0.6, xray: 'tint' },
      feel: { aimSmooth: 0.7, strafeLean: 0.8, povShake: 0.6, viewKick: 0.3, worldGrey: 1, cel: 0.6, fade: 0.2 } };
    const rows = {};
    for (const [name, look] of Object.entries(looks)) {
      await tap(name === 'feel' ? 'Digit1' : 'Digit3');
      await set(look);
      const at = kill + 0.2;
      await go(at - 1); await go(at - 0.2); await go(at);
      const forward = await still(`same-${name}-still`);
      await go(at + 2); await go(at);
      rows[`${name} scrubbed`] = await differ(forward, await still(`same-${name}-back`));
      await stage(`same-${name}-preview`);
      await go(at - 0.05); await tap('KeyI'); await go(at + 0.05); await tap('KeyO');
      const folder = await saved(() => click('#video'));
      const { timing } = JSON.parse(await fs.readFile(path.join(folder, 'timing.json'), 'utf8'));
      const index = Math.round((timing.length - 1) / 2);
      await go(timing[index].film ?? timing[index].seconds);
      rows[`${name} rendered`] = await differ(await still(`same-${name}-middle`), path.join(folder, `frame_${String(index + 1).padStart(6, '0')}.png`));
      await undoAll();
    }
    // A fade shows in the preview of the finished frame.
    await go(2); await command('fadeOut'); await go(2.7); await tap('KeyP');
    await sleep(2500); await shot('preview-fade');
    await evaluate(`document.querySelector('dialog[open]')?.close(), true`);
    await undoAll();
    // Drawn below full resolution and rebuilt, with motion blur as well.
    await setValue('render-scale', '0.67').catch(() => {}); await setValue('upscaler', 'fsr1'); await setValue('review-motion-blur', '0.8', 'input');
    await go(kill + 0.2); await set(looks.lit); await stage('same-upscaled'); await set({ xray: 'full', worldFlat: 0.8, cast: 'bots' }); await stage('same-upscaled-white');
    await setValue('upscaler', 'off'); await setValue('review-motion-blur', '0', 'input');
    results.same = rows;
    for (const [name, { off, mean }] of Object.entries(rows)) assert.ok(off < 0.01 && mean < 1.5, `${name}: ${JSON.stringify(rows)}`);
    return rows;
  });
  await check('pages', async () => {
    const cut = {};
    // Every row shows, also the ones that wait for another setting, so a text that does not fit is found.
    for (const tab of ['look', 'effects', 'world', 'camera']) {
      await evaluate(openPage(tab)); await sleep(300);
      const room = await evaluate(`(() => { const page = document.querySelector('.ed-page:not([hidden])'); let host = page; while (host && host.scrollHeight <= host.clientHeight + 2) host = host.parentElement; window.__scroller = host; return host ? [host.scrollHeight, host.clientHeight] : [0, 0]; })()`);
      for (let index = 0; index * (room[1] - 60) < room[0] && index < 6; index++) { await evaluate(`window.__scroller && (window.__scroller.scrollTop = ${index * (room[1] - 60)}), true`); await sleep(150); await shot(`page-${tab}-${index}`); }
      cut[tab] = await evaluate(`(() => { const page = document.querySelector('.ed-page:not([hidden])'); const away = [...page.querySelectorAll('[hidden]')]; for (const node of away) node.hidden = false;
        const out = [...page.querySelectorAll('.look > span, button')].filter(node => node.offsetWidth && node.scrollWidth > node.clientWidth + 1).map(node => node.textContent.trim()); for (const node of away) node.hidden = true; return out; })()`);
    }
    return cut;
  });
} catch (error) {
  results.error = error.stack;
  await shot('zz-failure').catch(() => {});
} finally {
  results.graphics = [...new Set(graphics)].slice(0, 12);
  results.consoleErrors = app.consoleErrors.slice(0, 20);
  await fs.writeFile(path.join(outDir, 'results.json'), JSON.stringify(results, null, 1));
  console.log(JSON.stringify(results, null, 1));
  await app.close();
  if (results.error || results.failed.length || results.graphics.length || results.consoleErrors.length) process.exitCode = 1;
}
