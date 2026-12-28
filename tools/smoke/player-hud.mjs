// Records a short fight in an off-screen, unfocusable window (app-session.mjs), opens it in the editor and saves finished frames with the
// player's HUD and the hold buttons in every style and shape, then a short film as MP4 and as frames. Run after npm run build.
// usage: node tools/smoke/player-hud.mjs <output folder> [map code]
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { launchApp, sleep } from './app-session.mjs';
import { openPage } from './open-page.mjs';

const require = createRequire(import.meta.url);
const { standardMaps } = require('../../src/prepared-catalog.cjs');
const [outDir = 'build/player-hud', code = 'de_mirage'] = process.argv.slice(2);
const row = standardMaps.find(map => map.code === code);
if (!row) throw new Error(`Unknown map ${code}`);
const takePath = path.join(outDir, 'fight.take.json'), report = { failed: [] };
await fs.mkdir(outDir, { recursive: true });
const app = await launchApp(outDir, { size: '1600x900' });
const { evaluate, waitFor, tap, key, setValue, saveDir, shot } = app;
const status = () => evaluate(`document.getElementById('status').textContent`);
const mouse = (type, button) => evaluate(`document.dispatchEvent(new MouseEvent('${type}', { button: ${button}, bubbles: true, cancelable: true })), true`);
const saved = async (before, test) => (await fs.readdir(saveDir)).find(name => !before.has(name) && test(name));
const tick = (id, on) => evaluate(`(() => { const box = document.getElementById('${id}'); if (box.checked !== ${on}) box.click(); return box.checked; })()`);
const go = async seconds => { await setValue('seek', seconds, 'input'); await sleep(400); };
const step = async (name, run) => {
  try { report[name] = await run() ?? 'ok'; } catch (error) { report.failed.push(name); report[name] = error.message.slice(0, 600); await shot(`failed-${name}`).catch(() => {}); }
  console.log(name, JSON.stringify(report[name])?.slice(0, 500));
};
/** The finished frame at the playhead, as the preview shows and saves it. */
async function frame(name) {
  const before = new Set(await fs.readdir(saveDir));
  await evaluate(`document.querySelector('[data-command="framePreview"]').click(), true`);
  await waitFor(`/×|No picture/.test(document.querySelector('.export-preview-title').textContent)`, 60_000, 'the finished frame');
  const title = await evaluate(`document.querySelector('.export-preview-title').textContent`);
  if (title === 'No picture') throw new Error(await evaluate(`document.querySelector('.export-preview p').textContent`));
  await evaluate(`[...document.querySelectorAll('.export-preview-head button')].find(node => node.textContent === 'Save frame').click(), true`);
  let file;
  for (let i = 0; i < 80 && !file; i++) { await sleep(150); file = await saved(before, name => name.endsWith('.png')); }
  if (!file) throw new Error(`No frame was saved: ${await status()}`);
  await sleep(200);
  await fs.rename(path.join(saveDir, file), path.join(outDir, `${name}.png`));
  await evaluate(`document.querySelector('.export-preview').close(), true`);
  return title;
}
async function saveTake() {
  const before = new Set(await fs.readdir(saveDir));
  await tap('KeyS', 0, { ctrlKey: true });
  let file;
  for (let i = 0; i < 100 && !file; i++) { await sleep(200); file = await saved(before, name => name.endsWith('.json') && !name.includes('look')); }
  if (!file) throw new Error(`No take was saved: ${await status()}`);
  await sleep(500);
  await fs.copyFile(path.join(saveDir, file), takePath);
}

try {
  await app.waitForMenu();
  await setValue('map-choice', row.id);
  await setValue('lobby-mode', 'match');
  await setValue('lobby-hud-style', 'csgo');
  await evaluate(`document.getElementById('play-haven').click(), true`);
  await waitFor(`document.body.classList.contains('screen-live') || !document.getElementById('lobby-problem').hidden`, 300_000, 'the map');
  await sleep(3000);
  await evaluate(`window.__strafePerf().playWithoutLock(true)`);
  await sleep(500);
  await tap('F9');
  await sleep(400);
  await key('KeyW');
  await sleep(700);
  // A jump with the jumpbug button down before the landing.
  await tap('Space', 60);
  await sleep(250);
  await mouse('mousedown', 1);
  await sleep(120);
  await shot('live-hold');
  await sleep(400);
  await mouse('mouseup', 1);
  await key('KeyW', 'keyup');
  await mouse('mousedown', 4);
  await sleep(500);
  await mouse('mouseup', 4);
  await sleep(300);
  // Towards the longest open line, with an enemy in it.
  report.line = await evaluate(`(() => { const perf = window.__strafePerf(), { course } = perf.mapSweep(), eye = perf.camera.position, at = { x: eye.x, y: eye.y - 1.6, z: eye.z };
    const clear = yaw => { for (let d = 0.5; d < 30; d += 0.5) { const x = at.x - Math.sin(yaw) * d, z = at.z - Math.cos(yaw) * d;
      if (course.nearbySolids(x, z, 0.1, at.y + 0.6, at.y + 1.7).some(s => Math.abs(x - s.x) < s.w / 2 && Math.abs(z - s.z) < s.d / 2 && Math.abs(at.y + 1.2 - s.y) < s.h / 2 + 0.4)) return d; } return 30; };
    const best = Array.from({ length: 48 }, (_, i) => i * Math.PI / 24).map(yaw => [clear(yaw), yaw]).sort((a, b) => b[0] - a[0])[0];
    perf.setPlayerLook(best[1], 0); perf.placeBot(0, Math.min(9, best[0] - 1)); return best; })()`);
  await mouse('mousedown', 0);
  await sleep(700);
  await shot('live-fight');
  await sleep(500);
  await mouse('mouseup', 0);
  await sleep(500);
  await tap('KeyR');
  await sleep(900);
  await tap('Digit2');
  await sleep(900);
  await shot('live-pistol');
  await tap('F9');
  await waitFor(`document.body.classList.contains('screen-live') && !document.getElementById('take-popup').hidden && document.getElementById('rec-live').hidden`, 5000, 'recording ended in game');
  await waitFor(`document.getElementById('take-popup-title').textContent === 'Recording saved'`, 15000, 'saved take');
  await tap('Tab');
  await waitFor(`document.body.classList.contains('screen-review') && !document.getElementById('play').disabled`, 60_000, 'the editor');
  await sleep(2500);
  await step('take', async () => {
    await saveTake();
    const take = JSON.parse(await fs.readFile(takePath, 'utf8'));
    return { frames: take.frames.length, hud: take.hud?.rows.length, hudBytes: JSON.stringify(take.hud ?? null).length, allBytes: JSON.stringify(take).length, first: take.hud?.rows[0] };
  });
  const rows = JSON.parse(await fs.readFile(takePath, 'utf8')).hud?.rows ?? [], rate = 128;
  const first = bit => rows.find(([, change]) => (change.holds ?? 0) & bit)?.[0] / rate;
  const fired = JSON.parse(await fs.readFile(takePath, 'utf8')).frames.flatMap((frame, tick) => frame.tracer ? [tick] : [])[6] / rate;
  const moments = { jumpbug: first(2) + 0.12, edgebug: first(1) + 0.2, fight: fired };
  report.moments = moments;
  await evaluate(openPage('export'));
  await evaluate(`document.getElementById('video-quick-save').checked || document.getElementById('video-quick-save').click(), true`);
  await setValue('video-resolution', '1080');
  await shot('page');
  await step('notes', () => evaluate(`[...document.querySelectorAll('#video-player-hud, #video-holds')].map(box => [box.id, box.checked, box.disabled, box.closest('label').textContent.trim(), box.closest('label').nextElementSibling?.textContent?.slice(0, 200)])`));
  await tick('video-player-hud', true);
  await tick('video-holds', true);
  for (const style of ['csgo', 'indicators', 'clean']) {
    await setValue('hud-style', style);
    for (const [shape, moment] of [['16:9', 'jumpbug'], ['16:9', 'fight'], ['9:16', 'jumpbug'], ...style === 'csgo' ? [['16:9', 'edgebug'], ['1:1', 'fight']] : []]) {
      await step(`${style}-${shape.replace(':', 'x')}-${moment}`, async () => {
        await setValue('video-aspect', shape);
        await go(moments[moment]);
        return frame(`${style}-${shape.replace(':', 'x')}-${moment}`);
      });
    }
  }
  await setValue('hud-style', 'csgo');
  await setValue('video-aspect', '16:9');
  await step('review', async () => { await go(moments.fight); await shot('review-fight'); await go(moments.jumpbug); await shot('review-jumpbug'); });
  await step('free-camera', async () => {
    await setValue('camera', 'free');
    await go(moments.jumpbug);
    const title = await frame('free-camera');
    await setValue('camera', 'pov');
    return title;
  });
  await step('summary', () => evaluate(`document.querySelector('.inspector.is-export')?.innerText.split('\\n').filter(line => /HUD|hold|Hold/.test(line))`));
  for (const format of ['video', 'png']) {
    await step(`film-${format}`, async () => {
      await evaluate(`(() => { const row = [...document.querySelectorAll('#editor-export label')].find(label => label.textContent.trim().startsWith('Format') && label.offsetParent), select = row.querySelector('select');
        select.value = ${format === 'png' ? `'png'` : `[...select.options][0].value`}; select.dispatchEvent(new Event('change', { bubbles: true })); return select.value; })()`);
      await setValue('video-resolution', '720');
      await setValue('video-fps', '30');
      await go(moments.jumpbug - 0.3); await tap('KeyI'); await go(moments.jumpbug + 0.7); await tap('KeyO');
      const before = new Set(await fs.readdir(saveDir));
      await evaluate(`document.getElementById('video').click(), true`);
      await sleep(800);
      await waitFor(`document.getElementById('progress-box').hidden && !document.getElementById('play').disabled`, 240_000, 'the film');
      return [(await fs.readdir(saveDir)).filter(name => !before.has(name)), await status()];
    });
  }
  // A film that waits on the render list keeps the HUD it was added with.
  await step('queued', async () => {
    const press = text => evaluate(`(() => { const node = [...document.querySelectorAll('button')].find(node => node.textContent.trim() === '${text}'); if (!node) throw new Error('no button ${text}'); node.click(); return true; })()`);
    await press('Add this video');
    await sleep(500);
    await setValue('hud-style', 'indicators');
    const before = new Set(await fs.readdir(saveDir));
    await press('Render all');
    await sleep(1500);
    await waitFor(`document.getElementById('progress-box').hidden && !document.getElementById('play').disabled`, 240_000, 'the list');
    await setValue('hud-style', 'csgo');
    const made = await saved(before, () => true), [first] = (await fs.readdir(path.join(saveDir, made))).filter(name => name.endsWith('.png'));
    await fs.copyFile(path.join(saveDir, made, first), path.join(outDir, 'queued.png'));
    return made;
  });
  await step('large', async () => { await setValue('video-resolution', '2160'); await go(moments.fight); const title = await frame('large'); await setValue('video-resolution', '720'); return title; });
  // The same take as it was saved before takes kept these numbers.
  await step('older', async () => {
    const { hud, ...older } = JSON.parse(await fs.readFile(takePath, 'utf8')), olderTake = path.join(outDir, 'older.take.json');
    await fs.writeFile(olderTake, JSON.stringify(older));
    await evaluate(`document.getElementById('review-menu').click(), true`);
    await sleep(1500);
    await app.waitForMenu();
    await app.openTake(olderTake);
    await sleep(2500);
    await evaluate(openPage('export'));
    await go(await evaluate(`Number(document.getElementById('seek').max) * 0.5`));
    await shot('older-page');
    const notes = await evaluate(`[...document.querySelectorAll('#video-player-hud, #video-holds')].map(box => box.closest('label').nextElementSibling?.textContent?.slice(0, 300))`);
    return [notes, await frame('older')];
  });
} catch (error) {
  report.error = error.stack;
  await shot('failed').catch(() => {});
  process.exitCode = 1;
}
report.pageErrors = app.consoleErrors.slice(0, 8);
await app.close();
await fs.writeFile(path.join(outDir, 'report.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify(report, null, 1).slice(0, 4000));
