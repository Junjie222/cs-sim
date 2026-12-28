// What it takes to make the maps of Counter-Strike 2, as plain data: setup-job.cjs runs the steps, and
// tools/setup/run-steps.mjs does the same from the command line. Every step reads the game and writes to the work folder; only its last
// command puts something into the library. `scripts` is the tools/ folder of the repository, or resources/tools in the packaged app.
// `game` is the installed game or the small folder with the same names that steam-source.cjs makes. The steps cannot tell which.
//
// Weapons, hands, players and sounds are the same on every map. They are made once, into <library>/shared, and each map gets them as hard
// links (tools/cs2/install-cs-map.py --shared). A library whose maps were made without this set-up has no such folder: its de_mirage has
// them, and stays as it is. A weapon that is not among the first ones is a step of its own: it goes into shared/ and into the maps with the mark of
// the set-up (tools/setup/add-weapon.py), and every later map gets it from shared/.
const { existsSync, readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');
const { standardMaps } = require('./prepared-catalog.cjs');
const { weapons: KNOWN } = require('./setup-needs.json');

// The maps of the game that can be made, with what each takes in MB:
//   download, pieces, folder   what Steam sends for it, unpacked, and the small game folder made of that. Measured with build 27459479 of the game.
//   installed                  what it adds to the library: the scene, its light and its sky. Measured on packs these scripts made of the same maps;
//                              an estimate only for the three marked with one, from the map they look like or from their download
// Not here: de_debris, de_eldorado and de_poseidon. The game has their archives, but they name materials and models that no archive of it holds.
const SIZES = {
  de_mirage: [489, 621, 406, 220], de_dust2: [825, 976, 767, 450],
  de_nuke: [688, 842, 790, 370], de_vertigo: [504, 625, 632, 245], de_inferno: [1707, 1940, 1750, 480], de_ancient: [1178, 1304, 1396, 405], de_anubis: [705, 845, 655, 430],
  de_overpass: [1816, 2069, 1785, 500], de_train: [2207, 2468, 2367, 450], de_cache: [2491, 2666, 2647, 435], de_cbble: [2106, 2267, 2223, 300],
  cs_office: [427, 546, 373, 170], cs_italy: [1485, 1718, 1540, 475], de_ancient_night: [1173, 1300, 1392, 405 /* estimate */],
  ar_shoots: [997, 1108, 1175, 400 /* estimate */], ar_baggage: [1128, 1309, 1252, 415], ar_pool_day: [652, 899, 903, 375], ar_shoots_night: [1003, 1115, 1179, 400 /* estimate */],
};
// Mirage and Dust II first, the others in the order of the map list.
const SETUP_MAPS = Object.keys(SIZES).map(code => standardMaps.find(map => map.code === code)).map(({ code, id, name }) => ({ code, id, name }));

// The weapons of tools/cs2/base/slots.json a player starts with, buys first or meets on a bot: AK-47, Glock-18, P250, both knives, the
// grenades, AWP, Desert Eagle and USP-S. The M4s come on top (tools/setup/build-m4.py).
const SLOTS = [0, 1, 32, 34, 35, 37, 38, 39, 40, 41, 43, 44, 45];
// The weapons a player can add one by one, with what each takes in MB: what Steam sends for it beside the files all of them need (measured with build
// 27459479), the same as a small game folder, and what it adds to the library (measured, once for all maps). Slots 76 to 79 and 81 to 89 were measured
// on the same knives made with the older scripts.
const LATER = {
  46: [52, 55, 75], 47: [48, 50, 61], 48: [44, 48, 59], 49: [44, 49, 61], 50: [31, 31, 47], 51: [54, 54, 78], 52: [43, 45, 64], 53: [55, 57, 78], 54: [52, 53, 71], 55: [57, 60, 89],
  56: [53, 54, 77], 57: [50, 54, 76], 58: [49, 53, 73], 59: [46, 52, 72], 60: [47, 50, 66], 61: [45, 47, 63], 62: [49, 51, 69], 63: [48, 50, 67], 64: [51, 53, 68], 65: [54, 57, 79],
  66: [48, 51, 62], 67: [41, 43, 59], 68: [45, 50, 65], 69: [32, 32, 46], 70: [48, 50, 63], 71: [44, 49, 70], 72: [48, 48, 72], 73: [52, 57, 83],
  12: [8, 8, 15], 33: [7, 4, 15], 36: [15, 10, 16], 42: [12, 13, 22], 74: [4, 5, 15], 75: [7, 5, 14], 76: [9, 11, 21], 77: [10, 11, 17], 78: [9, 10, 18], 79: [10, 11, 22], 80: [8, 8, 20], 81: [9, 9, 14],
  82: [10, 12, 22], 83: [11, 12, 22], 84: [12, 11, 19], 85: [6, 6, 15], 86: [15, 14, 28], 87: [11, 9, 15], 88: [13, 12, 23], 89: [9, 9, 18], 90: [9, 10, 22],
};
const LATER_WEAPONS = Object.keys(LATER).map(slot => KNOWN.find(row => row.slot === Number(slot))).map(({ slot, name, kind }) => ({ slot, name, kind, download: LATER[slot][0] * 1024 ** 2, size: LATER[slot][2] * 1024 ** 2 }));
// What all of them need of the game: the tables of the weapons and of their sounds, and the shaders.
const LATER_STEAM = [12, 12];
// How long one takes, and the most its scratch files take. The knives and the grenade are measured, the guns an estimate: the time of the first weapons
// and the largest model as the game's files give it. Reading a gun from the game takes more than 600 MB of memory.
const LATER_SECONDS = { gun: 45, knife: 25, grenade: 25 }, laterWork = kind => (kind === 'gun' ? 350 : 120) * 1024 ** 2;
// What the app offers: only what has been made for real from start to finish and looked at in the game. The tools on the command line make all of them.
// These maps, in this order: the most played ones first. One that does not pass is taken out by deleting its name here.
const OFFERED = `de_mirage de_dust2 de_inferno de_nuke de_ancient de_anubis de_overpass de_train de_vertigo de_cache de_cbble cs_office cs_italy
  de_ancient_night ar_shoots ar_shoots_night ar_baggage ar_pool_day`;
const OFFERED_MAPS = OFFERED.split(/\s+/).filter(Boolean).map(code => SETUP_MAPS.find(map => map.code === code));
// A gun is added here once it has passed.
const OFFERED_WEAPONS = LATER_WEAPONS.filter(row => row.kind !== 'gun');
const GLOVES = 'agents/models/shared/arms/glove_hardknuckle/glove_hardknuckle';
const M4 = { 51: 'M4A4', 52: 'M4A1-S' };

// The Node scripts the steps run, below `scripts`. They import from src/ and node_modules, so the package carries them bundled.
const NODE_SCRIPTS = ['cs2/base/pack-held-models.mjs', 'cs2/write-environment.mjs', 'cs2/derive-ladders.mjs', 'cs2/export-kill-feed-icons.mjs', 'cs2/install-gloves.mjs',
  'cs2/render-weapon-icons.mjs', 'setup/place-files.mjs'];

// Lies in every map the set-up put into the library (tools/setup/work.py).
const MARK = 'made-by-setup.json';

const MB = 1024 ** 2, GB = 1024 ** 3;
// Measured: what the weapons, players and sounds take in the library, and the most their scratch files take while they are made.
const SHARED_BYTES = 0.7 * GB, SHARED_WORK = 1.6 * GB;
// What they add to the download of a map, measured as in SIZES.
const SHARED_STEAM = { download: 853 * MB, pieces: 1050 * MB, folder: 1103 * MB };
// The most the scratch files of a map take while it is made. Measured for these two. For the others an estimate that is rather too high: what Source 2
// Viewer writes out was at most 1.3 times the download on five of them, and the pictures, the light and the new pack lie beside that.
const MEASURED_WORK = { de_mirage: 1.5 * GB, de_dust2: 2.6 * GB };
const mapBytes = code => ({ installed: SIZES[code][3] * MB, work: MEASURED_WORK[code] ?? 1.6 * GB + SIZES[code][0] * 1.6 * MB });

// The seconds each step took on a six-core PC with a solid-state drive. They only divide the progress bar and say about how long it takes.
const SECONDS = {
  check: 8, 'shared-export': 47, 'shared-weapons': 62, 'shared-players': 49, 'shared-sounds': 8, 'shared-install': 6,
  'extras-hud': 40, 'extras-effects': 120, 'extras-sounds': 40,
  de_mirage: { read: 10, world: 23, light: 71, sky: 4, pack: 27, install: 42, pictures: 8 },
  de_dust2: { read: 26, world: 74, light: 72, sky: 4, pack: 191, install: 133, pictures: 4 },
};
/**
 * The steps of the other maps, estimated from these two and from earlier runs of the same scripts. Packing takes much longer as soon as the pictures of
 * a map do not fit into a pack at their full size, because then they are made smaller again and again.
 */
function mapSeconds(code) {
  const [download, , , installed] = SIZES[code], pack = download * (download < 750 ? 0.1 : 0.25);
  return SECONDS[code] ?? Object.fromEntries(Object.entries({ read: 25, world: download * 0.1, light: 72, sky: 5, pack, install: installed * 0.35, pictures: 6 }).map(([part, seconds]) => [part, Math.ceil(seconds)]));
}
// The steps that take more than 600 MB of memory: of the measured ones most takes the world of Dust II, 3 GB. `pack` and `read` of Mirage stay below.
const HEAVY = ['shared-export', 'shared-weapons'], HEAVY_PARTS = ['read', 'world', 'light', 'pack', 'install'];
const isHeavy = (code, part) => HEAVY_PARTS.includes(part) && !(code === 'de_mirage' && ['read', 'pack'].includes(part));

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

/** The slots of the weapons of the set-up that every map with its mark has. One that was put into shared/ and not into all maps is not among them. */
function laterInstalled(library) {
  const slots = file => (readJson(file)?.armory ?? []).map(row => row.slot);
  const marked = names(path.join(library, 'maps')).filter(code => madeBySetup(library, code)).map(code => slots(path.join(library, 'maps', code, 'map-manifest.json')));
  return slots(path.join(library, 'shared', 'shared.json')).filter(slot => marked.every(list => list.includes(slot)));
}
const names = folder => { try { return readdirSync(folder); } catch { return []; } };
/** Whether weapons can be added at all: only where the set-up keeps its own. The maps of an older library stay as they are. */
const takesWeapons = library => existsSync(path.join(library, 'shared', 'shared.json'));

const steamSize = code => { const [download, pieces, folder] = SIZES[code]; return { download: download * MB, pieces: pieces * MB, folder: folder * MB }; };
// The pieces hold more than the wanted files, as with the maps.
const weaponSize = ([download, folder]) => ({ download: download * MB, pieces: download * 1.3 * MB, folder: folder * MB });
/** What Steam sends for these maps and weapons, unpacked and as a small game folder too. `shared`: the weapons, players and sounds have to be made as well. */
const steamBytes = (maps, { shared = true, weapons = [] } = {}) => [...(shared ? [SHARED_STEAM] : []), ...maps.map(steamSize), ...weapons.length ? [LATER_STEAM, ...weapons.map(slot => LATER[slot])].map(weaponSize) : []]
  .reduce((sum, row) => ({ download: sum.download + row.download, pieces: sum.pieces + row.pieces, folder: sum.folder + row.folder }), { download: 0, pieces: 0, folder: 0 });

/** What the maps and weapons take in the library when they are ready. */
const setupKeptBytes = (maps, { shared = true, weapons = [] } = {}) => maps.reduce((sum, code) => sum + mapBytes(code).installed, shared ? SHARED_BYTES : 0) + weapons.reduce((sum, slot) => sum + LATER[slot][2] * MB, 0);

/** What one map takes by itself: { download, size } in bytes and { seconds }, how long it takes to make. For the list a player picks from. */
const mapCosts = code => ({ download: SIZES[code][0] * MB, size: mapBytes(code).installed, seconds: SECONDS.check + Object.values(mapSeconds(code)).reduce((sum, seconds) => sum + seconds, 0) });

/**
 * The most disk space the maps and weapons need while they are made, over what the tools take. One map is made after the other. With `steam` the files of
 * the game are fetched for each and deleted when it is ready, with `kept` those of the first are there already. The weapons come with the last one.
 */
function setupFreeBytes(maps, { shared = true, steam = false, kept = false, weapons = [] } = {}) {
  let there = 0, need = 0;
  const turns = maps.length ? maps.map((code, index) => ({ code, own: shared && !index, slots: index === maps.length - 1 ? weapons : [] })) : [{ own: shared, slots: weapons }];
  for (const [index, { code, own, slots }] of turns.entries()) {
    const before = there;
    let most = own ? there + SHARED_WORK : 0;
    if (own) there += SHARED_BYTES;
    const add = (size, work) => { most = Math.max(most, there + work); there += size; };
    if (code) add(mapBytes(code).installed, mapBytes(code).work);
    for (const slot of slots) add(LATER[slot][2] * MB, LATER[slot][2] * MB + laterWork(LATER_WEAPONS.find(row => row.slot === slot).kind));
    const making = Math.max(most, there) + 500 * MB;
    if (!steam || kept && !index) { need = Math.max(need, making); continue; }
    const { pieces, folder } = steamBytes(code ? [code] : [], { shared: own, weapons: slots });
    need = Math.max(need, before + pieces + folder + 64 * MB, folder + making);
  }
  return need;
}

/**
 * The steps in their order: { id, label, map, once, weight, freeBytes, heavy, commands, outputs, cleanup }. `once` is on those whose files all maps
 * share: a later map does not need them made again. `any` is the map such a step takes the weapons from. Every map has the same ones, so it makes no
 * difference which it is. `weapon` is the slot a step adds: such a step may fail without the others, and it can be stopped at any point and run again.
 */
function setupSteps({ game, library, work, scripts, tools, maps, weapons = [] }) {
  const script = name => path.join(scripts, ...name.split('/'));
  const python = (name, args, more) => ({ program: 'python', args: [script(name), ...args.map(String)], ...more });
  const node = (name, args, more) => ({ program: 'node', args: [script(name), ...args.map(String)], ...more });
  const clear = (...folders) => python('setup/work.py', ['clear', work, ...folders]);
  const csgo = path.join(game, 'game', 'csgo'), pak = path.join(csgo, 'pak01_dir.vpk');
  const s2v = ['--s2v', tools.s2v], cs2 = ['--cs2', game], addon = ['--addon', tools.addon];
  const later = weapons.map(slot => weaponStep(LATER_WEAPONS.find(row => row.slot === slot)));
  if (!maps.length) return later;
  const { files: shared, from } = sharedSteps();
  const steps = [{ id: 'check', label: 'Looking through the game files', map: null, weight: SECONDS.check * maps.length, freeBytes: 0, heavy: false,
    commands: [python('setup/export-map.py', ['check', game, ...maps], { stdout: path.join(work, 'check.txt') })], outputs: [path.join(work, 'check.txt')] }, ...shared];
  maps.forEach((code, index) => {
    steps.push(...mapSteps(SETUP_MAPS.find(map => map.code === code)));
    if (!index && !olderWeapons(library)) steps.push(...extraSteps(code));
  });
  return [...steps, ...later];

  /** One more weapon. The hands come from the first ones in shared/, so those must be there. */
  function weaponStep({ slot, name, kind }) {
    const id = `weapon-${slot}`, base = path.join(work, id), at = part => path.join(base, part), shared = path.join(library, 'shared'), one = ['--slots', slot];
    // Nothing here gains from more threads, and numpy sets aside some 30 MB for each.
    const env = { OPENBLAS_NUM_THREADS: '1' };
    return { id, label: `Making the ${name}`, map: null, weapon: slot, weight: LATER_SECONDS[kind], freeBytes: laterWork(kind), heavy: kind === 'gun', commands: [
      clear(base),
      python('setup/build-weapon.py', [...one, ...cs2, ...s2v, ...addon, '--hands', shared, '--stage', at('stage'), '--work', at('work')], { env }),
      python('cs2/base/build-sounds.py', [...one, ...cs2, ...s2v, '--ffmpeg', tools.ffmpeg, '--out', at('sounds')], { env }),
      python('setup/add-weapon.py', ['--library', library, ...one, '--stage', at('stage'), '--sounds', at('sounds')]),
      // Its picture in the buy menu. Without it the menu shows the name alone.
      node('cs2/render-weapon-icons.mjs', ['--maps-dir', library, '--map', 'shared', '--out', path.join(library, 'game-files/assets/weapon-icons'), ...one], { allowFail: true }),
    ], outputs: ['', '-pov'].map(part => path.join(shared, 'source-armory', `slot-${slot}${part}.glb`)), cleanup: [base] };
  }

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
    const step = (part, label, commands, outputs, more) => ({ id: `${code}-${part}`, label: `${name}: ${label}`, map: code, weight: mapSeconds(code)[part], freeBytes: mapBytes(code).work, heavy: isHeavy(code, part),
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
    return { id, label, map, ...(!map && { once: true }), weight: map ? mapSeconds(map).pictures : SECONDS[id], freeBytes: 400 * MB, heavy: false,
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
      { any: code, ...hudStep('extras-hud', 'Weapon pictures and footsteps', null, base => [
        node('cs2/export-kill-feed-icons.mjs', [...cs2, ...s2v]),
        node('cs2/render-weapon-icons.mjs', ['--maps-dir', path.join(library, 'maps'), '--map', code]),
        python('cs2/export-step-sounds.py', [...cs2, ...s2v, '--work', at(base, 'steps'), '--ffmpeg', tools.ffmpeg]),
      ]) },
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

module.exports = { LATER_WEAPONS, NODE_SCRIPTS, OFFERED_MAPS, OFFERED_WEAPONS, SETUP_MAPS, laterInstalled, madeBySetup, mapCosts, mapInTheWay, mapInstalled, setupFreeBytes, setupKeptBytes, setupSteps, steamBytes, takesWeapons };
