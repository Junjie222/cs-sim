// Drives the replay editor in an off-screen, unfocusable Electron window (see app-session.mjs).
// usage: node tools/smoke/editor-smoke.mjs <take.json> <output dir> [--render]
import fs from 'node:fs/promises';
import path from 'node:path';
import { launchApp, sleep } from './app-session.mjs';

const [takePath, outDir] = process.argv.slice(2);
const render = process.argv.includes('--render');
const app = await launchApp(outDir);
const { evaluate, waitFor, shot, tap, setValue, drag, saveDir } = app;
const results = {};

try {
  results.bootMs = await app.waitForMenu();
  await sleep(1500);
  await shot('01-menu');

  const openStarted = Date.now();
  results.openTakeMs = await app.openTake(takePath);
  await sleep(2500);
  results.editorOpenMs = Date.now() - openStarted;
  await shot('02-editor-pov');

  // Free cam: switch with the hotkey, fly back and up, then look around with a right-drag.
  await tap('Digit2');
  await sleep(400);
  results.freeMode = await evaluate(`document.getElementById('camera').value`);
  results.freeFovBefore = await evaluate(`document.getElementById('cam-fov').value`);
  await tap('KeyS', 600);
  await tap('KeyE', 300);
  await drag(-12, 3);
  await sleep(500);
  await shot('03-free-cam');

  // Two camera keys a second apart, then preview the path.
  await tap('KeyK');
  await setValue('seek', 1.5, 'input');
  await tap('KeyD', 700);
  await tap('KeyK');
  results.cameraKeys = await evaluate(`document.getElementById('cam-key-count').textContent`);
  // Drag the second key's timeline marker from 1.5 s to 1.25 s.
  results.draggedKey = await evaluate(`(() => {
    const host = document.getElementById('cam-key-markers');
    const mark = host.children[1];
    const rect = host.getBoundingClientRect();
    const x = rect.left + rect.width * 1.25 / Number(document.getElementById('seek').max);
    const options = { pointerId: 9, button: 0, bubbles: true, clientY: rect.top + 4 };
    mark.dispatchEvent(new PointerEvent('pointerdown', { ...options, clientX: mark.getBoundingClientRect().left + 4 }));
    mark.dispatchEvent(new PointerEvent('pointermove', { ...options, clientX: x }));
    mark.dispatchEvent(new PointerEvent('pointerup', { ...options, clientX: x }));
    return [...document.querySelectorAll('#cam-key-list li button:first-child')].map(button => button.textContent);
  })()`);
  // Back off so the path preview (curve, key dots and aim strokes) is in view.
  await tap('KeyS', 900);
  await tap('KeyE', 400);
  await sleep(500);
  await shot('03b-path-preview');
  await tap('Digit5');
  await setValue('seek', 0.75, 'input');
  await sleep(600);
  results.pathMode = await evaluate(`document.getElementById('camera').value`);
  await shot('04-camera-path');

  // Clear the path, then undo and redo it.
  const keyCount = () => evaluate(`document.getElementById('cam-key-count').textContent`);
  await evaluate(`document.getElementById('cam-key-clear').click(), true`);
  results.afterClear = await keyCount();
  await tap('KeyZ', 0, { ctrlKey: true });
  results.afterUndo = await keyCount();
  await tap('KeyZ', 0, { ctrlKey: true, shiftKey: true });
  results.afterRedo = await keyCount();
  await tap('KeyZ', 0, { ctrlKey: true });

  // A speed ramp: 0.25x from 0.5 s, easing back to 1x at 1.5 s (the second key added with Shift+K).
  await setValue('seek', 0.5, 'input');
  await setValue('speed-key-value', '0.25');
  await evaluate(`document.getElementById('speed-key-add').click(), true`);
  await setValue('seek', 1.5, 'input');
  await setValue('speed-key-value', '1');
  await tap('KeyK', 0, { shiftKey: true });
  results.speedKeys = await evaluate(`document.getElementById('speed-key-count').textContent`);
  results.speedMarkers = await evaluate(`document.querySelectorAll('.speed-key-marker').length`);
  // A ready-made velocity ramp around 2.5 s joins the manual one (six keys from 1.7 s), then undo removes it.
  await setValue('seek', 2.5, 'input');
  await setValue('speed-ramp-shot', 'velocity');
  await evaluate(`document.getElementById('speed-ramp-add').click(), true`);
  results.velocityKeys = await evaluate(`document.getElementById('speed-key-count').textContent`);
  await tap('KeyZ', 0, { ctrlKey: true });
  results.afterVelocityUndo = await evaluate(`document.getElementById('speed-key-count').textContent`);

  // A ready-made orbit from the playhead, with the speed counter and key overlay over the view.
  await setValue('seek', 0.5, 'input');
  await setValue('cam-shot', 'orbit');
  await evaluate(`document.getElementById('cam-shot-add').click(), true`);
  results.orbitKeys = await keyCount();
  await evaluate(`(() => { for (const id of ['video-speedo', 'video-keys']) { const box = document.getElementById(id); box.checked = true; box.dispatchEvent(new Event('change')); } return true; })()`);
  await setValue('seek', 1.5, 'input');
  await sleep(800);
  results.hudVisible = await evaluate(`!document.getElementById('review-hud').hidden`);
  await shot('04b-orbit-hud');
  await tap('KeyZ', 0, { ctrlKey: true });

  // Night look with the aim-at-player control, then fog and the cinematic grade.
  await setValue('look-preset', 'night');
  await evaluate(`(() => { const c = document.getElementById('cam-track'); c.checked = true; c.dispatchEvent(new Event('change')); return true; })()`);
  await sleep(800);
  await shot('05-night-path');
  await setValue('look-preset', 'fog');
  await sleep(800);
  await shot('06-fog');
  await setValue('look-preset', 'cinematic');
  await sleep(800);
  await shot('07-cinematic');
  results.lookLabel = await evaluate(`document.getElementById('look-preset-label').textContent`);

  // Transport shortcuts.
  await tap('Home');
  const home = await evaluate(`Number(document.getElementById('seek').value)`);
  await tap('ArrowRight');
  results.tickStep = await evaluate(`Number(document.getElementById('seek').value)`) - home;
  // N plays and pauses like Space.
  const playLabel = `document.getElementById('play').getAttribute('aria-pressed') ?? document.getElementById('play').textContent`;
  const idle = await evaluate(playLabel);
  await tap('KeyN');
  await sleep(300);
  results.nPlays = (await evaluate(playLabel)) !== idle;
  await tap('KeyN');
  await sleep(300);
  results.nPauses = (await evaluate(playLabel)) === idle;
  results.tabs = await evaluate(`[...document.querySelectorAll('.ed-tabs [role=tab]')].map(tab => tab.textContent.trim())`);
  results.topButtons = await evaluate(`['play-cine', 'cam-toggle'].map(id => { const b = document.getElementById(id); return b && !b.disabled; })`);
  // A middle click keys the camera at the playhead and hands over to the free cam.
  const keysBefore = await evaluate(`document.getElementById('cam-key-count').textContent`);
  await evaluate(`(() => {
    const stage = document.getElementById('stage');
    stage.dispatchEvent(new PointerEvent('pointerdown', { button: 1, bubbles: true, cancelable: true }));
    return true;
  })()`);
  await sleep(300);
  results.middleClick = [keysBefore, await evaluate(`document.getElementById('cam-key-count').textContent`)];

  // Save the take with its edit.
  await evaluate(`document.getElementById('review-save').click(), true`);
  await waitFor(`/Saved/.test(document.getElementById('status').textContent)`, 20_000, 'take save');
  const saved = (await fs.readdir(saveDir)).filter(name => name.endsWith('.json'));
  const take = JSON.parse(await fs.readFile(path.join(saveDir, saved.at(-1)), 'utf8'));
  results.savedEdit = { keys: take.edit?.cameraKeys?.length, speedKeys: take.edit?.speedKeys, look: take.edit?.look?.preset,
    track: take.edit?.track };

  // Export presets fill the render controls; editing one turns the preset back to Custom.
  await setValue('video-preset', 'shorts');
  results.presetShorts = await evaluate(`[document.getElementById('video-aspect').value, document.getElementById('video-fps').value].join(' ')`);
  await setValue('video-fps', '30');
  results.presetAfterEdit = await evaluate(`document.getElementById('video-preset').value`);
  await setValue('video-preset', 'youtube');

  await evaluate(`document.getElementById('video-still').click(), true`);
  await waitFor(`/Saved .*\\.png/.test(document.getElementById('status').textContent)`, 20_000, 'frame save');
  results.still = (await fs.readdir(saveDir)).filter(name => name.endsWith('.png'));

  if (render) {
    // A short vertical clip with the speed counter, streamed to disk.
    await setValue('video-aspect', '9:16');
    await setValue('video-resolution', '720');
    await setValue('video-fps', '30');
    await setValue('video-speed', '0.5');
    await evaluate(`(() => {
      const speedo = document.getElementById('video-speedo'); speedo.checked = true; speedo.dispatchEvent(new Event('change'));
      const seek = document.getElementById('seek'); seek.value = '2.5'; seek.dispatchEvent(new Event('input'));
      document.getElementById('mark-out').click();
      seek.value = '0.5'; seek.dispatchEvent(new Event('input'));
      document.getElementById('mark-in').click();
      return true;
    })()`);
    await shot('08-vertical-guide');
    // 2 s of take at 0.5x is 4 s; the 0.25x stretch at the start makes it longer.
    results.rampSummary = await evaluate(`document.getElementById('video-summary').textContent`);
    const renderStarted = Date.now();
    await evaluate(`document.getElementById('video').click(), true`);
    await waitFor(`/Saved|canceled|Error|failed|exceeds|No video/i.test(document.getElementById('status').textContent) && document.getElementById('progress-box').hidden`, 600_000, 'render');
    results.renderMs = Date.now() - renderStarted;
    results.renderStatus = await evaluate(`document.getElementById('status').textContent`);
    // One second around the take's first shot, so the render carries game sound.
    const recorded = JSON.parse(await fs.readFile(takePath, 'utf8'));
    const shotTick = recorded.frames.findIndex(frame => frame.shot);
    if (shotTick > 0) {
      const at = shotTick / recorded.tickRate;
      await setValue('video-aspect', '16:9');
      await setValue('video-speed', '1');
      // Frame blending and fades on this one.
      await setValue('video-blend', '8');
      await setValue('video-fade-in', '0.25');
      await setValue('video-fade-out', '0.25');
      await evaluate(`(() => {
        const seek = document.getElementById('seek');
        seek.value = '${at + 0.6}'; seek.dispatchEvent(new Event('input')); document.getElementById('mark-out').click();
        seek.value = '${Math.max(0, at - 0.4)}'; seek.dispatchEvent(new Event('input')); document.getElementById('mark-in').click();
        return true;
      })()`);
      await evaluate(`document.getElementById('video').click(), true`);
      await waitFor(`/Saved|canceled|Error|failed|exceeds|No video/i.test(document.getElementById('status').textContent) && document.getElementById('progress-box').hidden`, 600_000, 'sound render');
      results.soundRenderStatus = await evaluate(`document.getElementById('status').textContent`);
      results.blendSummary = await evaluate(`document.getElementById('video-summary').textContent`);
    }
    // The burned-in overlays across the take's first kill: caption, crosshair and kill feed in first person.
    const take = JSON.parse(await fs.readFile(takePath, 'utf8'));
    const killTick = take.frames.findIndex((frame, index) => index > 0 &&
      frame.bots?.some((bot, b) => bot[5] === 0 && take.frames[index - 1].bots?.[b]?.[5] > 0));
    if (killTick > 0) {
      const at = killTick / take.tickRate;
      await setValue('camera', 'pov');
      await setValue('video-resolution', '720');
      await setValue('video-blend', '1');
      await setValue('video-fade-in', '0');
      await setValue('video-fade-out', '0');
      await evaluate(`(() => {
        const caption = document.getElementById('video-caption');
        caption.value = 'smoke caption'; caption.dispatchEvent(new Event('input')); caption.dispatchEvent(new Event('change'));
        for (const id of ['video-crosshair', 'video-killfeed']) { const box = document.getElementById(id); box.checked = true; box.dispatchEvent(new Event('change')); }
        const seek = document.getElementById('seek');
        seek.value = '${at + 1}'; seek.dispatchEvent(new Event('input')); document.getElementById('mark-out').click();
        seek.value = '${Math.max(0, at - 0.25)}'; seek.dispatchEvent(new Event('input')); document.getElementById('mark-in').click();
        return true;
      })()`);
      results.overlaySummary = await evaluate(`document.getElementById('video-summary').textContent`);
      await evaluate(`document.getElementById('video').click(), true`);
      await waitFor(`/Saved|canceled|Error|failed|exceeds|No video/i.test(document.getElementById('status').textContent) && document.getElementById('progress-box').hidden`, 600_000, 'overlay render');
      results.overlayRenderStatus = await evaluate(`document.getElementById('status').textContent`);
    }
    const videos = (await fs.readdir(saveDir)).filter(name => /\.(mp4|webm)$/.test(name));
    results.videos = await Promise.all(videos.map(async name => ({ name, bytes: (await fs.stat(path.join(saveDir, name))).size })));
  }
  results.status = await evaluate(`document.getElementById('status').textContent`);
} catch (error) {
  results.error = error.message;
  results.statuses = await app.statuses();
  await shot('zz-failure').catch(() => {});
} finally {
  results.consoleErrors = app.consoleErrors.slice(0, 20);
  await fs.writeFile(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  await app.close();
}
