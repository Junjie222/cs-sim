import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { launchApp } from './app-session.mjs';

// node tools/smoke/benchmark.mjs Mirage practice
const mapName = process.argv[2] ?? 'Mirage';
const mode = process.argv[3] ?? 'practice';
assert.match(mapName, /^[a-zA-Z0-9 -]+$/);
assert.ok(['practice', 'match'].includes(mode));
const outDir = path.resolve('build', 'benchmark-' + mapName.toLowerCase() + '-' + mode);
const app = await launchApp(outDir, { benchmark: true });
const { evaluate, waitFor } = app;
const click = id => evaluate(`document.getElementById(${JSON.stringify(id)}).click(), true`);
const restored = `document.getElementById('${mode}').getAttribute('aria-pressed') === 'true' &&
  !document.getElementById('run-benchmark').disabled && !window.__strafeBenchmark.active()`;
try {
  await app.waitForMenu();
  await app.setValue('render-scale', '1');
  // STRAFE_WORLD_DETAIL=original|medium|high|ultra sets World detail, to compare the renderers of a CS2 map.
  if (process.env.STRAFE_WORLD_DETAIL) await app.setValue('world-detail', process.env.STRAFE_WORLD_DETAIL);
  await click('lobby-game-cs2');
  const tab = `[...document.querySelectorAll('.map-tab')].find(r => r.dataset.mapName === '${mapName}' || r.textContent === '${mapName}')`;
  await waitFor(`Boolean(${tab})`, 60000, 'map tab');
  await evaluate(`${tab}.click(), true`);
  const option = `[...document.querySelectorAll('#map-choice option')].find(o => o.value.includes('${mapName.toLowerCase()}'))`;
  await waitFor(`Boolean(${option})`, 60000, 'map choice');
  await app.setValue('map-choice', await evaluate(`${option}.value`));
  await app.setValue('lobby-mode', mode);
  await app.setValue('lobby-team', 'ct');
  await click('play-haven');
  await waitFor(`document.body.classList.contains('screen-live') && ${restored}`, 180000, 'live');
  if (await evaluate("!document.getElementById('buy').hidden")) await app.tap('Escape');
  const checkpoint = "document.getElementById('checkpoints').value";
  if (mapName === 'Vertigo' && mode === 'practice') {
    const options = await evaluate("[...document.querySelectorAll('#checkpoints option')].map(o => o.textContent)");
    for (const name of ['CT Spawn', 'T Spawn', 'A Site', 'B Site']) {
      assert.equal(options.filter(value => value === name).length, 1, name);
    }
    await app.setValue('checkpoints', 'site-a');
  }
  const originalCheckpoint = await evaluate(checkpoint);
  await click('run-benchmark');
  assert.equal(await evaluate('window.__strafeBenchmark.active()'), true);
  await app.tap('Escape');
  assert.equal(await evaluate(restored), true, 'warmup cancel restores the session');
  assert.equal(await evaluate(checkpoint), originalCheckpoint);
  assert.equal(await evaluate('window.__strafeBenchmark.summary()'), null);
  await click('run-benchmark');
  assert.equal(await evaluate('window.__strafeBenchmark.active()'), true);
  console.log('started', mapName, mode);
  // STRAFE_BENCH_TRACE=1 keeps every frame (frame, render and simulation ms, draws) in trace.json, to tell slow
  // frames that spent their time in JS from those that waited on the GPU or the compositor.
  const tracing = process.env.STRAFE_BENCH_TRACE === '1';
  // Programs that only appear while it runs were compiled in the middle of play: their keys say which.
  const programKeys = "window.__strafePerf().renderer.info.programs.map(row => `${row.name}#${row.id} ${row.cacheKey}`)";
  const loadedPrograms = tracing ? new Set(await evaluate(programKeys)) : null;
  if (tracing) await evaluate('window.__strafeTrace = [], true');
  await waitFor('!window.__strafeBenchmark.active()', 95000, 'benchmark finish');
  const summary = await evaluate('window.__strafeBenchmark.summary()');
  if (tracing) {
    const trace = await evaluate(`(() => { const t = window.__strafeTrace; window.__strafeTrace = null;
      return t.map(r => ({ now: Math.round(r.now), frameMs: +r.frameMs.toFixed(2), renderMs: +r.renderMs.toFixed(2),
        simulationMs: +(r.simulationMs ?? 0).toFixed(2), callbackAge: +(r.callbackAge ?? 0).toFixed(2), queued: r.queued ?? 0, calls: r.calls, programs: r.programs, textures: r.textures })); })()`);
    await fs.writeFile(path.join(outDir, 'trace.json'), JSON.stringify(trace));
    const later = (await evaluate(programKeys)).filter(key => !loadedPrograms.has(key));
    await fs.writeFile(path.join(outDir, 'programs.json'), JSON.stringify({ loaded: [...loadedPrograms], later }, null, 1));
  }
  assert.ok(summary?.samples > 0 && summary.zones.length && summary.avgFps > 0);
  assert.equal(await evaluate(restored), true);
  assert.equal(await evaluate(checkpoint), originalCheckpoint);
  assert.equal(await evaluate("document.getElementById('benchmark-summary').textContent.includes('1% low')"), true);
  const meta = await evaluate(`(() => {
    const { renderer, frameLog, scene } = window.__strafePerf();
    return { frame: frameLog.latest(), visibility: scene?.userData.staticVisibility?.occlusionStats?.(),
      world: globalThis.strafeWorldInfo ?? null, glError: renderer.getContext().getError() };
  })()`);
  console.log(JSON.stringify({ ...summary, ...meta }));
  await fs.writeFile(path.join(outDir, 'result.json'), JSON.stringify({ ...summary, ...meta }, null, 2));
  assert.equal(meta.glError, 0);
  assert.deepEqual(app.consoleErrors, []);
} finally {
  if (app.consoleErrors.length) console.error(app.consoleErrors.slice(0, 3));
  await app.close();
}
