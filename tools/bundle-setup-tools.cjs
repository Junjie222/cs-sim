// Puts together the scripts the "Set up maps" button runs (src/setup-steps.cjs) in build/setup-tools/tools, which the package carries as
// resources/tools: the Python scripts and their tables as they are, the Node ones with what they import in one file, because a packaged
// app has no node_modules beside them. Every file keeps its place under tools/, so both trees are called in the same way.
const esbuild = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');

const tools = __dirname;
// The last folder keeps its name: some scripts look for the others from two folders above, as tools/cs2/...
const out = path.resolve(tools, '..', 'build', 'setup-tools', 'tools');
const slash = file => file.replaceAll('\\', '/');

// What adds single weapons to a finished library. No step of a map names them.
const WEAPON_SCRIPTS = ['setup/build-weapon.py', 'setup/add-weapon.py', 'cs2/base/build-sounds.py', 'cs2/render-weapon-icons.mjs', 'setup/place-files.mjs'];

/** The scripts the steps name, as paths under tools/. */
function stepScripts(steps) {
  const at = name => path.resolve(tools, '..', 'not-a-folder', name);
  const commands = steps.setupSteps({ game: at('game'), library: at('library'), work: at('work'), scripts: tools, maps: steps.SETUP_MAPS.map(map => map.code),
    tools: { python: at('python.exe'), s2v: at('s2v.exe'), addon: at('addon'), ffmpeg: at('ffmpeg.exe') } }).flatMap(step => step.commands);
  const inside = commands.flatMap(command => command.args).filter(arg => typeof arg === 'string' && path.isAbsolute(arg)).map(arg => path.relative(tools, arg))
    .filter(file => file && !file.startsWith('..') && !path.isAbsolute(file));
  return [...new Set([...inside, ...(steps.NODE_SCRIPTS ?? []), ...WEAPON_SCRIPTS].map(slash))];
}

/**
 * Those scripts and every file of tools/ they name: Python modules by their import, other scripts and tables by their file name. A name is
 * looked for beside the file that uses it first, then in the folders the scripts share.
 */
function closure(entries) {
  const files = new Set();
  const visit = file => {
    if (files.has(file)) return;
    files.add(file);
    const full = path.join(tools, file);
    if (fs.statSync(full).isDirectory()) { files.delete(file); return; }
    if (!file.endsWith('.py')) return;
    const text = fs.readFileSync(full, 'utf8');
    const names = [...text.matchAll(/^\s*(?:from\s+(\w+)\s+import|import\s+([\w ,]+))/gm)].flatMap(([, from, list]) => from ? [from] : list.split(',').map(name => name.trim().split(/\s/)[0]))
      .map(name => `${name}.py`);
    names.push(...[...text.matchAll(/['"]((?:[\w-]+\/)*[\w.-]+\.(?:py|mjs|json))['"]/g)].map(match => match[1]));
    for (const name of names) {
      const found = [path.posix.dirname(file), 'cs2', 'cs2/base', 'csgo', 'setup', '.'].map(folder => path.posix.join(folder, name.replace(/^tools\//, '')))
        .find(candidate => !candidate.startsWith('..') && fs.existsSync(path.join(tools, candidate)));
      if (found) visit(found);
    }
  };
  entries.forEach(visit);
  return [...files].sort();
}

async function bundle(target = out) {
  const steps = require('../src/setup-steps.cjs');
  const files = closure(stepScripts(steps));
  fs.rmSync(target, { recursive: true, force: true });
  for (const file of files) {
    const to = path.join(target, file);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (!file.endsWith('.mjs')) { fs.copyFileSync(path.join(tools, file), to); continue; }
    await esbuild.build({ entryPoints: [path.join(tools, file)], outfile: to, bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'warning',
      // Packages written for require() ask for it by name.
      banner: { js: "import { createRequire as requireFrom } from 'node:module'; const require = requireFrom(import.meta.url);" } });
  }
  return files;
}

module.exports = { bundle, closure, stepScripts };
if (require.main === module) {
  bundle().then(files => console.log(`Set-up scripts: ${files.length} files in ${out}`), error => { console.error(error); process.exitCode = 1; });
}
