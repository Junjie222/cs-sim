import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { launchApp, sleep } from './app-session.mjs';

// RAM of every app process (main, GPU, renderer, utilities) on the menu and on each map, in the hidden benchmark
// window. Windows only: reads the process tree under the app's main process.
// usage: node tools/smoke/memory.mjs <output dir> [Map ...]   (default: Mirage Train Nuke)
const [outRoot = 'build/memory', ...requested] = process.argv.slice(2);
const maps = requested.length ? requested : ['Mirage', 'Train', 'Nuke'];
const outDir = path.resolve(outRoot);
const run = promisify(execFile);

async function processMemory(rootPid) {
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-Command',
    "$ram = @{}; Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Filter \"Name LIKE 'electron%'\" | ForEach-Object { $ram[$_.IDProcess] = $_.WorkingSetPrivate }; " +
    "Get-CimInstance Win32_Process -Filter \"Name = 'electron.exe'\" | Select-Object ProcessId,ParentProcessId,PrivatePageCount,WorkingSetSize,CommandLine,@{Name='PrivateRam';Expression={$ram[$_.ProcessId]}} | ConvertTo-Json -Compress"],
  { maxBuffer: 64 * 1024 * 1024 });
  // Only the app's own executable: a parent id can be reused by an unrelated process that outlived its parent.
  const all = [JSON.parse(stdout)].flat();
  const byParent = new Map();
  for (const p of all) byParent.set(p.ParentProcessId, [...(byParent.get(p.ParentProcessId) ?? []), p]);
  const tree = [];
  const walk = pid => { for (const child of byParent.get(pid) ?? []) { tree.push(child); walk(child.ProcessId); } };
  const root = all.find(p => p.ProcessId === rootPid);
  if (root) tree.push(root);
  walk(rootPid);
  const kinds = {};
  for (const p of tree) {
    const kind = /--type=([\w-]+)/.exec(p.CommandLine ?? '')?.[1] ?? 'main';
    const utility = kind === 'utility' ? /--utility-sub-type=([\w.]+)/.exec(p.CommandLine ?? '')?.[1]?.split('.').at(-1) : null;
    const key = utility ? `utility:${utility}` : kind;
    kinds[key] ??= { privateMb: 0, workingMb: 0, residentMb: 0 };
    kinds[key].privateMb += Number(p.PrivatePageCount) / 1048576;
    kinds[key].residentMb += Number(p.PrivateRam ?? NaN) / 1048576;
    kinds[key].workingMb += Number(p.WorkingSetSize) / 1048576;
  }
  for (const value of Object.values(kinds)) {
    value.residentMb = Math.round(value.residentMb);
    value.privateMb = Math.round(value.privateMb);
    value.workingMb = Math.round(value.workingMb);
  }
  const total = Object.values(kinds).reduce((sum, v) => sum + v.privateMb, 0);
  // Private bytes include paged-out allocations. The private working set
  // measures resident RAM without counting shared libraries once per process.
  const resident = Object.values(kinds).reduce((sum, v) => sum + v.residentMb, 0);
  return { totalPrivateMb: total, totalResidentMb: Number.isFinite(resident) && tree.length ? resident : null, ...kinds };
}

// Use the normal compositor. Electron offscreen capture allocates extra readback surfaces.
const app = await launchApp(outDir, { benchmark: true });
const { evaluate, waitFor } = app;
const click = id => evaluate(`document.getElementById(${JSON.stringify(id)}).click(), true`);
// performance.memory is bucketed and refreshed only now and then, so the heap comes from the debugger instead.
const heap = async () => {
  const { usedSize } = await app.send('Runtime.getHeapUsage');
  const counts = await evaluate(`(() => { const info = window.__strafePerf?.().renderer.info;
    return { textures: info?.memory.textures, geometries: info?.memory.geometries }; })()`);
  return { heapMb: Math.round(usedSize / 1048576), ...counts };
};
const rows = [];
const sample = async step => {
  if (process.env.STRAFE_MEMORY_GC === '1') await app.send('HeapProfiler.collectGarbage');
  const census = process.env.STRAFE_MEMORY_CENSUS === '1' && await evaluate('window.__strafePerf?.().memoryCensus()');
  const row = { step, ...await heap(), ...await processMemory(app.pid), ...(census ? { census } : {}) };
  rows.push(row);
  console.log(JSON.stringify(row));
};
try {
  await app.waitForMenu();
  await sleep(3000);
  // UNCOMPRESSED=1 loads maps without block compressed colour textures, for an A/B on the same build.
  if (process.env.UNCOMPRESSED === '1') await evaluate('window.__strafeUncompressedMaps = true');
  await sample('menu');
  await app.setValue('render-scale', '1');
  await click('lobby-game-cs2');
  for (const name of maps) {
    const id = 'local-' + name.toLowerCase().replace(/^local-/, '');
    const option = JSON.stringify(id);
    await waitFor(`[...document.querySelectorAll('#map-choice option')].some(o => o.value === ${option})`, 60000, 'map choice');
    await app.setValue('map-choice', id);
    await app.setValue('lobby-mode', process.env.STRAFE_MEMORY_MODE || 'practice');
    // STRAFE_MEMORY_SAMPLE=1 samples the allocations of the load that are still live on the map, by allocating code.
    const sampling = process.env.STRAFE_MEMORY_SAMPLE === '1';
    if (sampling) await app.send('HeapProfiler.startSampling', { samplingInterval: 32768 });
    await click('play-haven');
    await waitFor(`document.body.classList.contains('screen-live') && !document.getElementById('run-benchmark').disabled`, 240000, `${name} live`);
    if (await evaluate("!document.getElementById('buy').hidden")) await app.tap('Escape');
    await sleep(20000);
    await sample(name);
    if (sampling) {
      const { profile } = await app.send('HeapProfiler.stopSampling');
      await fs.writeFile(path.join(outDir, `${name.toLowerCase()}.heapprofile`), JSON.stringify(profile));
      const bySite = new Map();
      const visit = (node, stack) => {
        const frame = node.callFrame;
        const here = frame.functionName || '(anonymous)';
        const site = `${here} ${frame.url.split('/').pop()}:${frame.lineNumber + 1}`;
        const own = node.selfSize;
        if (own) {
          // Attribute to the innermost app frame, so allocations inside three.js or builtins name the caller.
          const app = [...stack, site].reverse().find(entry => / renderer\.js:/.test(entry) && !/three/.test(entry)) ?? site;
          bySite.set(app, (bySite.get(app) ?? 0) + own);
        }
        for (const child of node.children) visit(child, [...stack, site]);
      };
      visit(profile.head, []);
      const top = [...bySite].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([site, bytes]) => `${Math.round(bytes / 1048576)} MB ${site}`);
      console.log(`live allocations on ${name}:\n  ${top.join('\n  ')}`);
    }
    await click('return-menu');
    await waitFor(`document.body.classList.contains('screen-menu')`, 60000, 'menu');
    await sleep(4000);
    await sample(`menu after ${name}`);
  }
} catch (error) {
  rows.push({ error: error.message, statuses: await app.statuses() });
  console.error(error.message);
} finally {
  rows.push({ consoleErrors: app.consoleErrors.slice(0, 10) });
  await fs.writeFile(path.join(outDir, 'memory.json'), JSON.stringify(rows, null, 2));
  await app.close();
}
