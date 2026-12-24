// What it takes to make the first maps from Counter-Strike 2, as plain data: setup-job.cjs runs the steps, and
// tools/setup/run-steps.mjs does the same from the command line. Every step reads the game and writes to the work folder; only its last
// command puts something into the library. `scripts` is the tools/ folder of the repository, or resources/tools in the packaged app.
// `game` is the installed game or the small folder with the same names that steam-source.cjs makes. The steps cannot tell which.
//
// Weapons, hands, players and sounds are the same on every map. They are made once, into <library>/shared, and each map gets them as hard
// links (tools/cs2/install-cs-map.py --shared). A library whose maps were made without this set-up has no such folder: its de_mirage has
// them, and stays as it is.
const { existsSync, readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');

const SETUP_MAPS = [{ code: 'de_mirage', id: 'local-mirage', name: 'Mirage' }, { code: 'de_dust2', id: 'local-dust2', name: 'Dust II' }];

// The weapons of tools/cs2/base/slots.json a player starts with, buys first or meets on a bot: AK-47, Glock-18, P250, both knives, the
// grenades, AWP, Desert Eagle and USP-S. The M4s come on top (tools/setup/build-m4.py).
const SLOTS = [0, 1, 32, 34, 35, 37, 38, 39, 40, 41, 43, 44, 45];
const GLOVES = 'agents/models/shared/arms/glove_hardknuckle/glove_hardknuckle';
const M4 = { 51: 'M4A4', 52: 'M4A1-S' };

// The Node scripts the steps run, below `scripts`. They import from src/ and node_modules, so the package carries them bundled.
const NODE_SCRIPTS = ['cs2/base/pack-held-models.mjs', 'cs2/write-environment.mjs', 'cs2/derive-ladders.mjs', 'cs2/export-kill-feed-icons.mjs', 'cs2/install-gloves.mjs',
  'cs2/render-weapon-icons.mjs', 'setup/place-files.mjs'];

// Lies in every map the set-up put into the library (tools/setup/work.py).
const MARK = 'made-by-setup.json';

const MB = 1024 ** 2, GB = 1024 ** 3;
// Measured: what a map takes in the library, and the most its scratch files take on top while it is made.
const SHARED_BYTES = 0.7 * GB, SHARED_WORK = 1.6 * GB;
const MAP_BYTES = { de_mirage: { installed: 220 * MB, work: 1.5 * GB }, de_dust2: { installed: 450 * MB, work: 2.6 * GB } };
// Measured with build 27459479 of the game: what Steam sends for a map, what those pieces take unpacked, and the small game folder made of them.
// `shared` is what the weapons, players and sounds add to a map.
const STEAM_BYTES = { shared: { download: 853 * MB, pieces: 1050 * MB, folder: 1103 * MB }, de_mirage: { download: 489 * MB, pieces: 621 * MB, folder: 406 * MB },
  de_dust2: { download: 825 * MB, pieces: 976 * MB, folder: 767 * MB } };

// The seconds each step took on a six-core PC with a solid-state drive. They only divide the progress bar.
const SECONDS = {
  check: 15, 'shared-export': 47, 'shared-weapons': 62, 'shared-players': 49, 'shared-sounds': 8, 'shared-install': 6,
  'extras-hud': 40, 'extras-effects': 120, 'extras-sounds': 40,
  de_mirage: { read: 10, world: 23, light: 71, sky: 4, pack: 27, install: 42, pictures: 8 },
  de_dust2: { read: 26, world: 74, light: 72, sky: 4, pack: 191, install: 133, pictures: 4 },
};
// The steps that take more than 600 MB of memory: most takes the world of Dust II, 3 GB.
const HEAVY = ['shared-export', 'shared-weapons', 'de_mirage-world', 'de_mirage-light', 'de_mirage-install',
  'de_dust2-read', 'de_dust2-world', 'de_dust2-light', 'de_dust2-pack', 'de_dust2-install'];

const readJson = file => { try { return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };

function mapInstalled(library, code) {
  const pack = path.join(library, 'maps', code);
  return Boolean(readJson(path.join(pack, 'map-manifest.json'))?.scene?.file) && existsSync(path.join(pack, 'scene.glb'));
}

/** Whether the set-up put this map into the library. The mark comes with the map, so a map without it is the player's own. */
const madeBySetup = (library, code) => existsSync(path.join(library, 'maps', code, MARK));

/** The folder of a map that holds something this set-up did not make and that is no whole map either, or null. */
function mapInTheWay(library, code) {
  const pack = path.join(library, 'maps', code);
  let names;
  try { names = readdirSync(pack); } catch (error) { return error.code === 'ENOENT' ? null : pack; }
  return names.length && !names.includes(MARK) && !mapInstalled(library, code) ? pack : null;
}

/** The de_mirage that gives a library made without the set-up its weapons, or null. */
function olderWeapons(library) {
  const pack = path.join(library, 'maps', 'de_mirage');
  if (existsSync(path.join(library, 'shared', 'shared.json')) || madeBySetup(library, 'de_mirage')) return null;
  const { armory, teamModels } = readJson(path.join(pack, 'map-manifest.json')) ?? {};
  return armory?.length && teamModels ? pack : null;
}

/** What Steam sends for these maps, unpacked and as a small game folder too. `shared`: the weapons, players and sounds have to be made as well. */
const steamBytes = (maps, { shared = true } = {}) => [...(shared ? ['shared'] : []), ...maps].map(name => STEAM_BYTES[name])
  .reduce((sum, row) => ({ download: sum.download + row.download, pieces: sum.pieces + row.pieces, folder: sum.folder + row.folder }), { download: 0, pieces: 0, folder: 0 });

/** What the maps take in the library when they are ready. */
const setupKeptBytes = (maps, { shared = true } = {}) => maps.reduce((sum, code) => sum + MAP_BYTES[code].installed, shared ? SHARED_BYTES : 0);

/**
 * The most disk space the maps need while they are made, over what the tools take. With `steam` the files of the game are fetched first and stay
 * until the end, with `kept` they are there already.
 */
function setupFreeBytes(maps, { shared = true, steam = false, kept = false } = {}) {
  let installed = shared ? SHARED_BYTES : 0, most = shared ? SHARED_WORK : 0;
  for (const code of maps) {
    const { installed: size, work } = MAP_BYTES[code];
    most = Math.max(most, installed + work);
    installed += size;
  }
  const making = Math.max(most, installed) + 500 * MB;
  if (!steam || kept) return making;
  const { pieces, folder } = steamBytes(maps, { shared });
  return Math.max(pieces + folder + 64 * MB, folder + making);
}

/**
 * The steps in their order: { id, label, map, once, weight, freeBytes, heavy, commands, outputs, cleanup }. `once` is on those whose files all maps
 * share: a later map does not need them made again.
 */
function setupSteps({ game, library, work, scripts, tools, maps }) {
  const script = name => path.join(scripts, ...name.split('/'));
  const python = (name, args, more) => ({ program: 'python', args: [script(name), ...args.map(String)], ...more });
  const node = (name, args, more) => ({ program: 'node', args: [script(name), ...args.map(String)], ...more });
  const clear = (...folders) => python('setup/work.py', ['clear', work, ...folders]);
  const csgo = path.join(game, 'game', 'csgo'), pak = path.join(csgo, 'pak01_dir.vpk');
  const s2v = ['--s2v', tools.s2v], cs2 = ['--cs2', game], addon = ['--addon', tools.addon];
  const { files: shared, from } = sharedSteps();
  // The weapon pictures are drawn from a map's weapons. They stay those of the first map, or a later one would have them made again.
  const first = SETUP_MAPS.find(({ code }) => madeBySetup(library, code) && mapInstalled(library, code))?.code;
  const steps = [{ id: 'check', label: 'Looking through the game files', map: null, weight: SECONDS.check, freeBytes: 0, heavy: false,
    commands: [python('setup/export-map.py', ['check', game, ...maps], { stdout: path.join(work, 'check.txt') })], outputs: [path.join(work, 'check.txt')] }, ...shared];
  maps.forEach((code, index) => {
    steps.push(...mapSteps(SETUP_MAPS.find(map => map.code === code)));
    if (!index && !olderWeapons(library)) steps.push(...extraSteps(first ?? code));
  });
  return steps;

  function sharedSteps() {
    const older = olderWeapons(library);
    if (older) return { files: [], from: older };
    const base = path.join(work, 'shared'), at = name => path.join(base, ...name.split('/'));
    const [models, stage, sounds, players] = ['export', 'stage', 'sounds', 'players'].map(at);
    const all = [...SLOTS, ...Object.keys(M4)].join(), target = path.join(library, 'shared');
    const step = (part, label, commands, outputs, more) => ({ id: `shared-${part}`, label, map: null, once: true, weight: SECONDS[`shared-${part}`], freeBytes: SHARED_WORK, heavy: HEAVY.includes(`shared-${part}`), commands, outputs, ...more });
    const armory = SLOTS.map(slot => path.join(stage, 'source-armory', `slot-${slot}.glb`));
    return { from: target, files: [
      step('export', 'Weapons and players: reading them from the game', [
        clear(base),
        python('cs2/base/export-base.py', [...cs2, '--out', models, ...s2v, '--slots', SLOTS.join()]),
        python('cs2/base/export-team-clips.py', [...cs2, '--out', models, ...s2v]),
        // The gloves of the CT player. The bare hands with the fingerless gloves come with the arms.
        { program: 's2v', args: ['-i', pak, '-f', `${GLOVES}.vmdl_c`, '-d', '--gltf_export_format', 'glb', '--gltf_export_materials', '-o', at('gloves')], cwd: at('gloves'), allowFail: true },
      ], [path.join(models, 'players/weapons/models/shared/arms/weapon_arms.glb')]),
      step('weapons', 'Weapons: putting them into the hands', [
        node('cs2/base/pack-held-models.mjs', ['--models', path.join(models, 'weapons'), '--out', stage, '--slots', SLOTS.join()]),
        python('cs2/base/assemble-povs.py', ['--stage', stage, '--arms', path.join(models, 'players/weapons/models/shared/arms/weapon_arms.glb'),
          '--clips', path.join(models, 'viewmodel'), ...addon, '--slots', SLOTS.join()]),
        // A program that was stopped can leave half a file, so what a step takes from its own scratch folder is cleared first, here and below.
        clear(at('m4')),
        python('setup/build-m4.py', [...cs2, ...s2v, ...addon, '--stage', stage, '--clips', path.join(models, 'viewmodel'), '--work', at('m4')], { allowFail: true }),
      ], armory),
      step('players', 'Players: teaching them to move', [
        python('cs2/base/assemble-players.py', ['--stage', stage, '--models', path.join(models, 'players'), '--clips', path.join(models, 'world'), ...addon]),
        python('cs2/build-team-animations.py', ['--source-dir', path.join(stage, 'source-teams'), '--out-dir', players, ...addon,
          ...['dmx', 'idle', 'knife', 'pistol', 'hold', 'draw'].flatMap(name => [`--${name}-root`, path.join(models, { dmx: 'world', idle: 'world' }[name] ?? name)])]),
      ], ['ct', 't'].map(team => path.join(players, `${team}.glb`))),
      step('sounds', 'Weapons: their sounds', [
        python('cs2/base/build-sounds.py', [...cs2, '--out', sounds, ...s2v, '--ffmpeg', tools.ffmpeg, '--slots', all]),
      ], [path.join(sounds, 'armoryAudio.json')]),
      step('install', 'Weapons and players: saving them', [
        python('cs2/base/install-base.py', ['--stage', stage, '--sounds', sounds, '--players', players, '--also', Object.entries(M4).map(row => row.join(':')).join(),
          '--shared', target, '--apply']),
        node('cs2/install-gloves.mjs', [path.join(at('gloves'), `${GLOVES}.glb`), target], { allowFail: true }),
      ], [path.join(target, 'shared.json')], { cleanup: [base] }),
    ] };
  }

  function mapSteps({ code, id, name }) {
    const base = path.join(work, code), at = file => path.join(base, ...file.split('/'));
    const vpk = path.join(csgo, 'maps', `${code}.vpk`), entities = at('entities.vents'), physics = at('physics.txt'), prepared = at('prepared');
    // The map is put together in a library of its own and moved over when it is whole, so a half one is never offered.
    const staged = at('library'), pack = path.join(staged, 'maps', code), inStaged = { CSSIM_LIBRARY: staged };
    const step = (part, label, commands, outputs, more) => ({ id: `${code}-${part}`, label: `${name}: ${label}`, map: code, weight: SECONDS[code][part], freeBytes: MAP_BYTES[code].work, heavy: HEAVY.includes(`${code}-${part}`),
      commands, outputs, ...more });
    const install = python('cs2/install-cs-map.py', [prepared, entities, path.join(staged, 'maps'), code, name, vpk, '--shared', from]);
    return [
      step('read', 'places and walls', [
        clear(base),
        python('setup/export-map.py', ['read', game, code, base, ...s2v]),
        python('cs2/extract-map-zones.py', [vpk, code, entities, path.join(prepared, 'zones.json'), ...s2v], { allowFail: true }),
      ], [entities, physics]),
      step('world', 'buildings and ground', [
        clear(at('export')),
        python('setup/export-map.py', ['world', game, code, at('export'), ...s2v]),
      ], [at(`export/maps/${code}/world.glb`)]),
      step('light', 'sunlight and shadows', [
        clear(at('lightmaps')),
        python('cs2/bake-lightmap.py', [vpk, code, entities, path.join(prepared, 'baked-irradiance.png'), ...s2v, '--work', at('lightmaps'), '--layers', path.join(prepared, 'baked-lighting-layers')]),
      ], [path.join(prepared, 'baked-irradiance.png')], { cleanup: [at('lightmaps')] }),
      step('sky', 'sky and weather', [
        clear(at('sky'), at('post'), at('ambient.json'), path.join(prepared, 'sky-panorama.png')),
        python('cs2/bake-sky.py', [csgo, vpk, entities, path.join(prepared, 'sky-panorama.png'), ...s2v, '--work', at('sky')], { allowFail: true, cwd: base }),
        python('cs2/baked-ambient.py', [path.join(prepared, 'baked-irradiance.png'), at('ambient.json')], { allowFail: true }),
        node('cs2/write-environment.mjs', [entities, code, path.join(prepared, 'environment.json'), ...s2v, '--csgo', csgo, '--work', at('post'), '--baked-ambient', at('ambient.json')]),
      ], [path.join(prepared, 'environment.json')], { cleanup: [at('sky'), at('post')] }),
      step('pack', 'putting it together', [
        // The pictures that are done stay in textures/: a pack that was stopped goes on from there.
        clear(path.join(prepared, 'scene.glb')),
        python('cs2/pack-cs-map.py', [at(`export/maps/${code}/world.glb`), path.join(prepared, 'scene.glb'), '--entities', entities, '--keep-lightmap-uv', '--cache', at('textures')]),
      ], [path.join(prepared, 'scene.glb')], { cleanup: [at('export'), at('textures')] }),
      step('install', 'ladders and the last touches', [
        clear(staged, at('stationary')),
        install,
        python('cs2/extract-physics-ladders.py', [physics], { stdout: path.join(prepared, 'physics-ladders.json'), allowFail: true }),
        node('cs2/derive-ladders.mjs', [code, id, '--physics', path.join(prepared, 'physics-ladders.json'), '--write', path.join(prepared, 'traversal.json')], { env: inStaged, allowFail: true }),
        install,
        python('cs2/extract-player-clips.py', [physics, pack], { allowFail: true }),
        python('cs2/install-stationary-lights.py', [pack, entities, '--vpk', vpk, '--pak', pak, ...s2v, '--work', at('stationary')], { allowFail: true }),
        ...(code === 'de_mirage' ? [python('cs2/base/mirage-vents.py', ['--pack', pack], { allowFail: true })] : []),
        python('setup/work.py', ['place', pack, path.join(library, 'maps')]),
      ], [path.join(library, 'maps', code, 'map-manifest.json'), path.join(library, 'maps', code, 'scene.glb')], { cleanup: [base] }),
      pictureStep(code, name),
    ];
  }

  /** Pictures and sounds for the HUD. The app works without them, so what does not work out is left out. */
  function hudStep(id, label, map, commands, tables = []) {
    const base = path.join(work, id), made = path.join(base, 'library'), receipt = path.join(work, `${id}.txt`);
    const own = { CSSIM_LIBRARY: made };
    return { id, label, map, ...(!map && { once: true }), weight: map ? SECONDS[map].pictures : SECONDS[id], freeBytes: 400 * MB, heavy: false,
      commands: [clear(base), ...commands(base).map(command => ({ ...command, env: { ...command.env, ...own }, cwd: base, allowFail: true })),
        node('setup/place-files.mjs', [path.join(made, 'game-files'), path.join(library, 'game-files'), ...tables.flatMap(name => ['--table', `${name}=${path.join(base, `${name}.mjs`)}`])], { stdout: receipt })],
      outputs: [receipt], cleanup: [base] };
  }

  function pictureStep(code, name) {
    return hudStep(`${code}-pictures`, `${name}: its picture and radar`, code, base => [
      python('cs2/export-hud-pictures.py', [...cs2, ...s2v, '--work', path.join(base, 'work'), code]),
      python('cs2/extract-overviews.py', [csgo, code]),
    ]);
  }

  function extraSteps(code) {
    const at = (base, name) => path.join(base, name);
    return [
      hudStep('extras-hud', 'Weapon pictures and footsteps', null, base => [
        node('cs2/export-kill-feed-icons.mjs', [...cs2, ...s2v]),
        node('cs2/render-weapon-icons.mjs', ['--maps-dir', path.join(library, 'maps'), '--map', code]),
        python('cs2/export-step-sounds.py', [...cs2, ...s2v, '--work', at(base, 'steps'), '--ffmpeg', tools.ffmpeg]),
      ]),
      hudStep('extras-effects', 'Smoke, fire and bullet marks', null, base => [
        python('cs2/export-blood-decals.py', [...cs2, ...s2v, '--work', at(base, 'blood'), '--table', at(base, 'blood-decals.mjs')]),
        python('cs2/export-utility-assets.py', [...cs2, ...s2v, '--work', at(base, 'grenades'), '--table', at(base, 'utility.mjs')]),
        python('cs2/export-impact-fx.py', [...cs2, '--viewer', tools.s2v, '--cache', at(base, 'impacts'), '--table', at(base, 'impact-fx.mjs')]),
      ], ['blood-decals', 'utility', 'impact-fx']),
      hudStep('extras-sounds', 'Shots and grenades from far away', null, base => [
        python('cs2/extract-world-audio.py', [...cs2, '--viewer', tools.s2v, '--cache', at(base, 'world'), '--ffmpeg', tools.ffmpeg]),
      ]),
    ];
  }
}

module.exports = { NODE_SCRIPTS, SETUP_MAPS, madeBySetup, mapInTheWay, mapInstalled, setupFreeBytes, setupKeptBytes, setupSteps, steamBytes };
