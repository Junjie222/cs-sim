// Writes a CS2 map's environment layer (source-environment/environment.json): the light_environment, env_sky, fog,
// post_processing_volume, env_tonemap_controller and light-probe entities of default_ents.vents, plus the tone curve and
// colour-correction LUT of the master post_processing_volume's .vpost when it was decoded (Source2Viewer-CLI -d writes
// <name>.vpost and the LUT as <name>.raw beside it), and the bake's shaded-texel mean from baked-ambient.py.
// usage: node tools/cs2/write-environment.mjs <default_ents.vents> <codename> <output json> [--vpost <decoded .vpost>]
//   [--baked-ambient <json>] [--no-overwrite]
//   With --s2v <Source2Viewer-CLI.exe> --csgo <game/csgo> --work <folder> instead of --vpost it decodes the .vpost itself.
//        node tools/cs2/write-environment.mjs --print-master-vpost <default_ents.vents>
//   prints the master post_processing_volume's .vpost path (empty when there is none), which build-cs-maps.sh decodes.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { buildEnvironment, parseVentsEntities, parseVpostTonemap } from '../../src/cs-environment.mjs';

const args = process.argv.slice(2);
if (args[0] === '--print-master-vpost') {
  const volumes = parseVentsEntities(fs.readFileSync(args[1], 'utf8')).filter(row => row.classname === 'post_processing_volume');
  const master = volumes.find(row => row.master === true) ?? volumes[0];
  process.stdout.write(typeof master?.postprocessing === 'string' ? master.postprocessing : '');
  process.exit(0);
}
const flag = name => {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const [, value] = args.splice(index, 2);
  return value;
};
let vpost = flag('--vpost');
const [s2v, csgo, work] = [flag('--s2v'), flag('--csgo'), flag('--work')];
const ambientPath = flag('--baked-ambient');
const keep = args.includes('--no-overwrite');
const [ventsPath, codename, output] = args.filter(arg => arg !== '--no-overwrite');
if (!ventsPath || !codename || !output) {
  console.error('usage: node tools/cs2/write-environment.mjs <default_ents.vents> <codename> <output json> [--vpost <file>] [--baked-ambient <json>] [--no-overwrite]');
  process.exit(2);
}
if (keep && fs.existsSync(output)) {
  console.error(`${output} exists; left as it is`);
  process.exit(0);
}

const entities = parseVentsEntities(fs.readFileSync(ventsPath, 'utf8'));
const volumes = entities.filter(row => row.classname === 'post_processing_volume');
const master = volumes.find(row => row.master === true) ?? volumes[0];
let tonemap;
let lut;
if (!vpost && s2v && typeof master?.postprocessing === 'string') {
  // The map's own archive first, then the game's.
  for (const archive of [`maps/${codename}.vpk`, 'pak01_dir.vpk']) {
    fs.mkdirSync(work, { recursive: true });
    spawnSync(s2v, ['-i', path.join(csgo, archive), '-f', `${master.postprocessing}_c`, '-d', '-o', work], { cwd: work, stdio: 'ignore', windowsHide: true });
    const decoded = path.join(work, master.postprocessing);
    if (fs.existsSync(decoded)) { vpost = decoded; break; }
  }
  if (!vpost) console.error(`${codename}: no ${master.postprocessing}, so the environment has no tone curve and no LUT`);
}
if (vpost) {
  const text = fs.readFileSync(vpost, 'utf8');
  tonemap = parseVpostTonemap(text);
  const size = Number((/m_nDim\s*=\s*(\d+)/.exec(text) ?? [])[1]);
  const raw = path.join(path.dirname(vpost), `${path.basename(vpost, '.vpost')}.raw`);
  if (Number.isInteger(size) && fs.existsSync(raw)) {
    const bytes = fs.readFileSync(raw);
    if (bytes.length === size ** 3 * 3) lut = { size, base64: bytes.toString('base64') };
    else console.error(`${raw}: ${bytes.length} bytes does not match a ${size}³ RGB LUT`);
  }
}
const bakedAmbient = ambientPath && fs.existsSync(ambientPath) ? JSON.parse(fs.readFileSync(ambientPath, 'utf8')) : undefined;
const environment = buildEnvironment(entities, { codename, tonemap, lut, postprocessing: master?.postprocessing, bakedAmbient });
if (!environment.lightEnvironment) console.error(`${codename}: no light_environment`);
fs.mkdirSync(path.dirname(output), { recursive: true });
const staging = `${output}.staging`;
fs.writeFileSync(staging, JSON.stringify(environment));
fs.renameSync(staging, output);
console.log(JSON.stringify({
  output, bytes: fs.statSync(output).size, light: Boolean(environment.lightEnvironment),
  tonemap: Boolean(environment.postProcessing?.tonemap), lut: environment.postProcessing?.lut?.size ?? 0,
  probes: environment.lightProbeVolumes?.length ?? 0, bakedAmbient: environment.bakedAmbient?.shade ?? null,
}));
