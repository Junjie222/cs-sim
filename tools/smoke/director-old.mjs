// Opens a take saved with an edit by an older build, as it is, and keeps stills through its film and in first person. Run once with each
// source (DW2_ROOT) and give the first run's folder to the second to compare. Needs a page built for these checks.
// usage: node tools/smoke/director-old.mjs <take.json> <output dir> [folder to compare with]
import fs from 'node:fs/promises';
import path from 'node:path';
import { differ, openKit } from './film-kit.mjs';
const [takePath, outDir, before] = process.argv.slice(2);
const kit = await openKit(takePath, outDir);
const picture = out => ({ width: 640, height: 360, channels: 4, out });
/** The picture on the stage, 640 by 360: every build has one, saved stills differ in how they are asked for. */
const stage = () => kit.evaluate(`new Promise(done => { const to = Object.assign(document.createElement('canvas'), { width: 640, height: 360 }), pen = to.getContext('2d', { willReadFrequently: true }); window.__rv.draw();
  requestAnimationFrame(() => { pen.drawImage(document.querySelector('#stage canvas, canvas'), 0, 0, 640, 360); const data = pen.getImageData(0, 0, 640, 360).data; let text = ''; for (let i = 0; i < data.length; i += 8192) text += String.fromCharCode(...data.subarray(i, i + 8192)); done(btoa(text)); }); })`);
try {
  await kit.undoAll();   // openKit clears the marks and the path
  kit.results.film = await kit.evaluate(`JSON.stringify([window.__rv.editor.film?.camera, window.__rv.editor.film?.look, window.__rv.editor.film?.lookTracks]).slice(0, 4000)`).catch(() => null);
  const length = await kit.total(), rows = {};
  for (const mode of ['Digit3', 'Digit1']) {
    await kit.tap(mode); await kit.sleep(300);
    for (const share of [0.05, 0.3, 0.55, 0.8]) { await kit.go(length * share); await kit.sleep(500); const name = `${mode}-${share}`, file = path.join(outDir, `${name}.rgba`); let pixels; /* a frame the app did not draw in reads as blank */ for (let n = 0; n < 6 && (!pixels || pixels.every(value => value === pixels[0])); n++) pixels = Buffer.from(await stage(), 'base64'); await fs.writeFile(file, pixels); if (before) rows[name] = differ(picture(await fs.readFile(path.join(before, `${name}.rgba`))), picture(await fs.readFile(file))); }
  }
  await kit.shot('page');
  kit.results.rows = rows; console.log(length, JSON.stringify(rows));
} finally { await kit.close(); }
