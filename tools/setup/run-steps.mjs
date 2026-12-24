// Runs the steps of src/setup-steps.cjs from the command line, the way the app's own set-up does (src/setup-job.cjs).
//
//   node tools/setup/run-steps.mjs (--cs2 <Counter-Strike 2> | --steam <folder>) --library <folder> --tools <folder> [--maps de_mirage,de_dust2] [--weapons 53,80]
//                                  [--from <step>] [--only <step>[,<step>]] [--scripts <folder>] [--pieces <folder>] [--dry-run] [--keep]
//
// --cs2      the folder that holds game/csgo. It is only read.
// --steam    without an installed game: fetches the files these steps read from Steam into this folder (src/steam-source.cjs) and uses them.
//            They stay there. A stopped fetch goes on where it was. --pieces keeps what was downloaded in another folder, for the next time.
// --maps     any of the maps in src/setup-steps.cjs; without it these two, or none with --weapons
// --weapons  the slots of weapons to add to a library that has a map of the set-up (src/setup-steps.cjs lists them)
// --library  where the maps go, for example Documents/cs-sim. Scratch files go to its setup/work.
// --tools    where the free tools are, or are downloaded to (src/setup-tools.cjs)
// --from     starts at this step; --only runs just these. The files of the steps before must still be there.
// --scripts  other scripts than this tools/ folder: build/setup-tools holds the ones the package carries
// --keep     leaves the scratch files a step says can go
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const require = createRequire(import.meta.url);
const { LATER_WEAPONS, SETUP_MAPS, laterInstalled, mapInstalled, setupFreeBytes, setupSteps, takesWeapons } = require('../../src/setup-steps.cjs');
const { prepareTools, toolEnvironment } = require('../../src/setup-tools.cjs');
const { setupNeeds } = require('../../src/setup-needs.cjs');
const { createSteamSource } = require('../../src/steam-source.cjs');
const { values } = parseArgs({ options: { cs2: { type: 'string' }, steam: { type: 'string' }, pieces: { type: 'string' }, library: { type: 'string' }, tools: { type: 'string' }, maps: { type: 'string' }, weapons: { type: 'string' }, from: { type: 'string' },
  only: { type: 'string' }, scripts: { type: 'string' }, 'dry-run': { type: 'boolean' }, keep: { type: 'boolean' } } });
const stop = text => { console.error(text); process.exit(1); };
if (!values.cs2 === !values.steam || !values.library || !values.tools) stop('usage: node tools/setup/run-steps.mjs (--cs2 <Counter-Strike 2> | --steam <folder>) --library <folder> --tools <folder> [--maps de_mirage,de_dust2] [--weapons 53,80] [--from <step>] [--only <step>] [--dry-run]');

const [game, library, toolsFolder] = [values.cs2 ?? values.steam, values.library, values.tools].map(folder => path.resolve(folder));
const scripts = path.resolve(values.scripts ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const maps = (values.maps ?? (values.weapons ? '' : 'de_mirage,de_dust2')).split(',').filter(Boolean), weapons = (values.weapons ?? '').split(',').filter(Boolean).map(Number);
if (maps.some(code => !SETUP_MAPS.some(map => map.code === code))) stop(`These maps can be made: ${SETUP_MAPS.map(map => map.code).join(', ')}.`);
if (weapons.some(slot => !LATER_WEAPONS.some(row => row.slot === slot))) stop(`These weapons can be added: ${LATER_WEAPONS.map(row => `${row.slot} ${row.name}`).join(', ')}.`);
if (weapons.length && !maps.length && !takesWeapons(library)) stop('Weapons can be added to a library in which the set-up has made a map.');
if (values.cs2 && !existsSync(path.join(game, 'game/csgo/pak01_dir.vpk'))) stop(`${game} holds no game/csgo/pak01_dir.vpk`);
const work = path.join(library, 'setup', 'work');
const inside = (folder, file) => { const way = path.relative(folder, file); return way !== '' && !way.startsWith('..') && !path.isAbsolute(way); };
if (inside(game, work)) stop('The library must not be inside the game.');

const wanted = values.from || values.only ? maps : maps.filter(code => !mapInstalled(library, code) || console.log(`${code} is installed already`));
const there = values.from || values.only ? [] : laterInstalled(library), guns = weapons.filter(slot => !there.includes(slot) || console.log(`Weapon ${slot} is installed already`));
const tools = values['dry-run'] ? { python: 'python', s2v: 's2v', addon: 'addon', ffmpeg: 'ffmpeg' } : await prepareTools({ folder: toolsFolder });
const all = wanted.length || guns.length ? setupSteps({ game, library, work, scripts, tools, maps: wanted, weapons: guns }) : [];
const only = values.only?.split(',');
for (const id of [values.from, ...(only ?? [])]) if (id && !all.some(step => step.id === id)) stop(`There is no step ${id}. The steps are: ${all.map(step => step.id).join(', ')}`);
const steps = only ? all.filter(step => only.includes(step.id)) : all.slice(values.from ? all.findIndex(step => step.id === values.from) : 0);

const quoted = arg => /[\s"]/.test(arg) ? JSON.stringify(arg) : arg;
if (values['dry-run']) {
  for (const step of steps) {
    console.log(`\n${step.id}  "${step.label}"  ${step.weight} s${step.heavy ? ', heavy' : ''}`);
    for (const { program, args, stdout, allowFail } of step.commands) console.log(`  ${program} ${args.map(quoted).join(' ')}${stdout ? ` > ${quoted(stdout)}` : ''}${allowFail ? '  (may fail)' : ''}`);
  }
  console.log(`\n${steps.length} steps, ${steps.reduce((sum, step) => sum + step.weight, 0)} s, ${(setupFreeBytes(wanted, { shared: wanted.length > 0, weapons: guns }) / 1024 ** 3).toFixed(1)} GB of free space`);
  process.exit(0);
}

if (values.steam && steps.length) {
  let said = 0;
  const { files, bytes, buildId } = await createSteamSource({ pieces: values.pieces ? path.resolve(values.pieces) : null }).fetch({ folder: game, groups: setupNeeds({ maps: wanted, weapons: guns, library, steps: steps.map(step => step.id) }),
    onPlan: plan => console.log(`From Steam: ${plan.files} files, ${Math.round(plan.downloadBytes / 2 ** 20)} MB, ${Math.round(plan.haveBytes / 2 ** 20)} MB of them are here already`),
    onProgress({ phase, done, total }) { if (Date.now() - said > 5000) { said = Date.now(); console.log(`${phase} ${Math.round(done / 2 ** 20)} of ${Math.round(total / 2 ** 20)} MB`); } } }).catch(error => stop(error.message));
  console.log(`${files} files of game build ${buildId}, ${Math.round(bytes / 2 ** 20)} MB, in ${game}`);
}

const temp = path.join(work, 'temp');
const run = ({ program, args, cwd, env, stdout }) => new Promise((resolve, reject) => {
  mkdirSync(cwd ?? work, { recursive: true });
  if (stdout) mkdirSync(path.dirname(stdout), { recursive: true });
  const file = stdout ? openSync(stdout, 'w') : 'inherit';
  const child = spawn(program === 'node' ? process.execPath : tools[program], args, { cwd: cwd ?? work, windowsHide: true, stdio: ['ignore', file, 'inherit'],
    env: { ...toolEnvironment(), TEMP: temp, TMP: temp, PYTHONPYCACHEPREFIX: path.join(library, 'setup', 'pycache'), ...env } });
  child.on('error', reject);
  child.on('close', code => { if (stdout) closeSync(file); resolve(code); });
});
for (const step of steps) {
  const began = Date.now();
  console.log(`\n== ${step.id}: ${step.label}`);
  rmSync(temp, { recursive: true, force: true });
  mkdirSync(temp, { recursive: true });
  for (const file of step.outputs) if (inside(work, file)) rmSync(file, { force: true });
  for (const command of step.commands) {
    const code = await run(command);
    if (code && !command.allowFail) stop(`${step.id} stopped with code ${code}: ${command.program} ${command.args.map(quoted).join(' ')}`);
    if (code) console.log(`(left out, code ${code}: ${path.basename(command.args[0])})`);
  }
  const lost = step.outputs.filter(file => !(statSync(file, { throwIfNoEntry: false })?.size > 0));
  if (lost.length) stop(`${step.id} did not write ${lost.join(', ')}`);
  if (!values.keep) for (const folder of step.cleanup ?? []) if (inside(work, folder)) rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  console.log(`== ${step.id}: ${((Date.now() - began) / 1000).toFixed(1)} s`);
}
rmSync(temp, { recursive: true, force: true });
console.log(steps.length ? '\nDone.' : 'Nothing to do.');
