// What the steps of setup-steps.cjs read of Counter-Strike 2, so that a player without the game need not fetch more than that. setupNeeds() names
// it in groups, needsReader() finds what those files name in turn: a model its materials, a material its textures, a clip its sounds.
// tools/setup/small-game.mjs makes a game folder of only these files from an installed game, to check the list against the steps.
//
// The names come from the steps' own scripts, by way of setup-needs.json (tools/setup/needs-tables.py), and from the commands of setup-steps.cjs.
const path = require('node:path');
const { eachText, readKv3, resourceBlocks } = require('./kv3.cjs');
const { SETUP_MAPS, setupSteps } = require('./setup-steps.cjs');
const TABLES = require('./setup-needs.json');

const VIEWMODEL = 'animation/anims/viewmodel/', SOUND_TABLE = 'soundevents/game_sounds_weapons.vsndevts_c', WEAPON_TABLE = 'scripts/weapons.vdata_c';
// Kinds a model or a material names, but no step opens because of that. What is wanted of them is asked for by name.
const SKIP = ['vsnd_c', 'vsndevts_c', 'vpcf_c', 'vanim_c', 'vagrp_c', 'vseq_c', 'vphys_c', 'vnmclip_c', 'vnmgraph_c', 'vnmskel_c', 'vgcxdata_c'];
// Kinds that name nothing further, so they need not be read.
const LEAVES = ['vtex_c', 'vsnd_c', 'vsvg_c', 'vsurf_c', 'txt'];
// The files of a map that name others.
const MAP_ROOTS = ['vwnod_c', 'vwrld_c', 'vmdl_c', 'vmesh_c', 'vmat_c', 'vpost_c', 'vents_c'];
// One gun for each kind of shell export-impact-fx.py draws. It looks for the shells in the models of the guns, and the pictures are left out of the
// library when one kind is missing (tools/setup/place-files.mjs).
const SHELL_GUNS = ['AK-47', 'Glock-18', 'AWP', 'Desert Eagle', 'Five-SeveN', 'UMP-45', 'Sawed-Off', 'MAG-7'];
// The textures of a material the steps do without, by their names in the shader. In a model Source 2 Viewer writes out only the first layer, and none
// of the masks, details and stickers. The bullet marks and the blood are drawn from their colour, cover and shade.
const UNSEEN = {
  model: /^g_t(\w+[2-9]|layer[2-9]\w*|mask\d?|detail\w*|layer\ddetail|tintmask|transmissivecolor|noisemap|blendmodulation|decal|\w*sticker\w*)$/,
  decal: /^g_t(normal|height)\w*$/,
};

const kind = name => name.slice(name.lastIndexOf('.') + 1);
const lower = name => name.replaceAll('\\', '/').toLowerCase();
const further = name => !LEAVES.includes(kind(name));

/** One weapon by its slot: the model with its pictures, the clips of the hands, and its sounds. `steps` are those that read it. */
function weaponNeeds(slot, steps = ['shared-export', 'shared-weapons', 'shared-sounds']) {
  const weapon = TABLES.weapons.find(row => row.slot === slot);
  if (!weapon) throw new Error(`There is no weapon in slot ${slot}.`);
  const { name, model, sounds, events, clips, folders, table, olderBody } = weapon;
  return { id: `weapon-${slot}`, label: name, steps, files: [`${model}.vmdl_c`, SOUND_TABLE, WEAPON_TABLE, ...sounds.map(sound => `sounds/${sound}.vsnd_c`)], prefixes: folders.map(folder => `${VIEWMODEL}${folder}/`),
    maps: [], follow: true, textures: 'model',
    // A gun has a second body, the one of the older game. Only the USP-S is shown with its pictures; of the others the steps keep the bare material.
    bare: weapon.kind === 'gun' && !olderBody ? ['materials/models/weapons/v_models/'] : [],
    sounds: { events, clips: clips.map(clip => `${VIEWMODEL}${clip}.vnmclip_c`), weapon: table } };
}

/** One map: its archive, all it is built of, and its radar and picture. */
function mapNeeds(code, name = SETUP_MAPS.find(map => map.code === code)?.name ?? code) {
  return [
    { id: code, label: name, steps: ['check', ...['read', 'world', 'light', 'sky', 'pack', 'install', 'pictures'].map(part => `${code}-${part}`)], files: [], prefixes: [], maps: [code], follow: true, textures: 'model' },
    { id: `${code}-pictures`, label: `${name}: its picture and radar`, steps: [`${code}-pictures`], files: [`resource/overviews/${code}.txt`, `panorama/images/map_icons/screenshots/720p/${code}_png.vtex_c`],
      prefixes: [`panorama/images/overheadmaps/${code}_`], maps: [], follow: false },
  ];
}

/** What the commands of the steps say: the slots of the weapons and the model of the gloves. */
function asked(list) {
  const commands = list.flatMap(step => step.commands), after = (args, flag) => args[args.indexOf(flag) + 1];
  const sounds = commands.find(({ args }) => args[0].endsWith('build-sounds.py')), gloves = commands.find(({ program }) => program === 's2v');
  return { slots: sounds ? after(sounds.args, '--slots').split(',').map(Number) : [], gloves: gloves ? [after(gloves.args, '-f')] : [] };
}

/**
 * The files the steps for these maps and for the weapons that are added one by one read, as groups { id, label, steps, files, prefixes, maps, follow, ... }:
 *   files     names in the game's archives (pak01 of csgo or core, or the shaders)
 *   prefixes  beginnings of names; a * stands for the name of one folder
 *   maps      maps/<code>.vpk, wanted whole
 *   follow    what the files name is wanted too. needsReader() does that, by these and the other fields of a group:
 *             textures (which of a material's textures are left out, see UNSEEN), bare (materials without any), kinds, sounds, decals
 * `steps` leaves out what only other steps read, for example when the shared weapons are made already. Without it all of them count.
 */
function setupNeeds({ maps, weapons = [], library, steps }) {
  const at = name => path.join(library, 'setup', name);
  const list = setupSteps({ game: at('game'), library, work: at('work'), scripts: at('scripts'), maps, weapons, tools: { python: 'python', s2v: 's2v', addon: 'addon', ffmpeg: 'ffmpeg' } })
    .filter(step => !steps || steps.includes(step.id));
  const ids = new Set(list.map(step => step.id)), { slots, gloves } = asked(list.filter(step => !step.weapon));
  const all = { textures: 'model', prefixes: [], maps: [], follow: true };
  const plain = { files: [], prefixes: [], maps: [], follow: false };
  const models = SHELL_GUNS.map(name => TABLES.weapons.find(weapon => weapon.name === name).model);
  const effects = 'particles/weapons/cs_weapon_fx/weapon_';
  const groups = [
    // Source 2 Viewer looks up what a model is made of here.
    { ...plain, id: 'game', label: 'The game itself', steps: null, files: ['surfaceproperties/surfaceproperties.vsurf_c'] },
    ...slots.map(slot => weaponNeeds(slot)),
    ...weapons.map(slot => weaponNeeds(slot, [`weapon-${slot}`])),
    { ...all, id: 'hands', label: 'Hands and gloves', steps: ['shared-export'], files: [`${TABLES.arms}.vmdl_c`, ...gloves] },
    { ...all, id: 'players', label: 'Players', steps: ['shared-export'], files: TABLES.players.map(model => `${model}.vmdl_c`) },
    { ...plain, id: 'moves', label: 'How players move', steps: ['shared-export'], prefixes: [...TABLES.stances, ...TABLES.holds] },
    ...maps.flatMap(code => mapNeeds(code)),
    { ...plain, id: 'hud', label: 'Weapon icons and the scope', steps: ['extras-hud', ...maps.map(code => `${code}-pictures`)], prefixes: ['panorama/images/icons/equipment/'],
      files: [...TABLES.hudPictures.map(name => `${name}.v${name.includes('/kill_pip_') ? 'svg' : 'tex'}_c`), ...TABLES.notices.map(name => `panorama/images/hud/deathnotice/${name}.vsvg_c`)] },
    { ...plain, id: 'steps', label: 'Footsteps', steps: ['extras-hud'], files: TABLES.steps.map(name => `${name}.vsnd_c`) },
    { ...all, textures: 'decal', id: 'blood', label: 'Blood', steps: ['extras-effects'], files: TABLES.blood.map(name => `materials/decals/blood/${name}.vmat_c`) },
    { ...plain, id: 'grenades', label: 'Smoke and fire', steps: ['extras-effects'], files: TABLES.flipbooks.map(name => `${name}.vtex_c`), prefixes: [TABLES.noise] },
    { ...all, textures: 'decal', id: 'impacts', label: 'Bullet marks and shells', steps: ['extras-effects'], files: ['scripts/decalgroups.vdata_c', ...TABLES.impactPictures.map(name => `${name}.vtex_c`)],
      prefixes: [`${effects}shell_casing_`], decals: TABLES.decalGroups, kinds: ['vpcf_c', 'vmdl_c', 'vmat_c', 'vtex_c'] },
    { ...plain, id: 'shots', label: 'Tracers', steps: ['extras-effects'], files: [WEAPON_TABLE, ...models.map(model => `${model}.vmdl_c`)], prefixes: [`${effects}tracers_`] },
    { ...plain, id: 'world-sounds', label: 'Shots and grenades from far away', steps: ['extras-sounds'], files: TABLES.worldSounds.tables.map(name => `soundevents/game_sounds_${name}.vsndevts_c`),
      sounds: { events: TABLES.worldSounds.events, patterns: TABLES.worldSounds.eventPatterns, clips: [], inherited: true } },
  ];
  return groups.filter(group => !group.steps || group.steps.some(id => ids.has(id)));
}

const text = value => Array.isArray(value) ? value : value ? [value] : [];
/** Every name of a sound file in a value. */
function soundFiles(value) {
  const found = [];
  eachText(value, name => { if (/^sounds\/.+\.vsnd$/.test(name)) found.push(name); });
  return found;
}

/** The names in the RERL block: what a compiled resource refers to. */
function references(block) {
  const names = [];
  if (!block || block.length < 8) return names;
  const first = block.readUInt32LE(0), count = block.readUInt32LE(4);
  for (let row = first; row < first + count * 16 && row + 16 <= block.length; row += 16) {
    const from = row + 8 + block.readUInt32LE(row + 8), to = block.indexOf(0, from);
    if (from < block.length && to > from) names.push(block.toString('utf8', from, to));
  }
  return names;
}

/**
 * Finds out which files the groups need, round by round. `names` is every name in the game's archives, in lower-case letters. Nothing is read
 * here: the caller fetches what first(), take() and takeMap() answer (each name comes once), and hands the contents back.
 *   first()                          the names to begin with
 *   take(name, data)                 what this file names. Only needed when further(name) says so
 *   takeMap(code, names, read)       what a map names: the names in its own archive and a function that reads one of them
 *   parted()                         when nothing new comes any more: names of large shaders that are wanted in part only, and not answered above
 *   parts(name, start, size, id)     which part of one, by its first bytes: { head } asks again with that many bytes, { ranges: [[from, to], ...] }
 *                                    says what must be there. The rest of the file may be zeros, but it must be as long. With an id only for that group
 *   of(id)                           all names a group needs so far
 *   missing()                        names a group asks for that the game does not have
 *
 * The shaders: Source 2 Viewer finds out there which channel of a picture is what, without a word when it cannot, and the pictures come out wrong.
 * It looks for the shaders of Vulkan with the highest number. A pixel shader holds one program for every combination of switches, up to 300 MB of
 * them, and only those of the materials at hand are opened.
 */
function needsReader(groups, names) {
  const index = new Set(names), asked = new Set(), missing = new Set();
  const state = new Map(groups.map(group => [group, { names: new Set(), own: new Set(), pixels: new Map(), events: new Set(), patterns: (group.sounds?.patterns ?? []).map(pattern => new RegExp(`^(?:${pattern})`)) }]));
  const contents = new Map(), events = new Map();
  let fresh = [];

  const find = name => { const wanted = lower(name); return [wanted, `${wanted}_c`].find(written => index.has(written)); };
  function want(group, name) {
    const real = find(name), { names: mine } = state.get(group);
    if (!real) { missing.add(lower(name)); return; }
    if (mine.has(real)) return;
    mine.add(real);
    if (!asked.has(real)) { asked.add(real); fresh.push(real); }
    const content = contents.get(real);
    if (content) spread(group, real, content);
  }
  /** What a file names, for one group. */
  function follow(group, name) {
    const written = lower(name).replace(/(?<!_c)$/, '_c'), type = kind(written);
    if (group.kinds ? !group.kinds.includes(type) : SKIP.includes(type)) return;
    if (state.get(group).own.has(written)) return;
    want(group, name);
  }
  function spread(group, name, { links = [], textures, shader, switches, fired, bones, decals, shots }) {
    const { sounds } = group;
    if (fired && sounds?.clips.includes(name)) for (const event of fired) hear(group, event);
    if (shots && sounds?.weapon) for (const event of shots[sounds.weapon] ?? []) hear(group, event);
    // Without its skeleton no movement is written out, so that one always comes along.
    for (const skeleton of bones ?? []) want(group, skeleton);
    if (!group.follow) return;
    if (decals && group.decals) for (const surface of group.decals) for (const material of decals[surface] ?? []) follow(group, material);
    for (const link of links) follow(group, link);
    if (!group.bare?.some(part => name.startsWith(part))) for (const [parameter, texture] of textures ?? []) if (!UNSEEN[group.textures]?.test(parameter)) follow(group, texture);
    if (shader) draw(group, shaders.get(shader.replace(/\.vfx$/, '')), switches);
  }
  const shaders = new Map(), featuresOf = new Map();
  for (const name of index) {
    const [, shader, number, part] = /^shaders\/vfx\/(.+)_vulkan_(\d+)_(features|ps)\.vcs$/.exec(name) ?? [];
    if (!shader || shaders.get(shader)?.number > Number(number)) continue;
    if (shaders.get(shader)?.number !== Number(number)) shaders.set(shader, { number: Number(number) });
    shaders.get(shader)[part] = name;
  }
  function draw(group, { features, ps } = {}, switches) {
    if (!features) return;
    want(group, features);
    if (!ps) return;
    const { names: mine, pixels } = state.get(group);
    mine.add(ps);
    featuresOf.set(ps, features);
    pixels.set(ps, (pixels.get(ps) ?? new Map()).set(JSON.stringify(switches), switches));
  }
  function parts(name, start, size, id) {
    const head = start.length < 4 ? 4 : start.readUInt32LE(0);
    if (start.length < head && head <= size) return { head };
    try {
      const { m_staticComboArray: combos, m_staticComboIDs: ids, m_staticComboData: rows, m_byteCodeData: programs } = readKv3(resourceBlocks(start).DATA);
      const { features } = contents.get(featuresOf.get(name)), byId = new Map(ids.map((one, row) => [Number(one), row])), ranges = new Map();
      for (const group of groups) for (const switches of (id === undefined || id === group.id) && state.get(group).pixels.get(name)?.values() || []) {
        // The number of a program is the sum of its switches. One with more positions than the program knows of may stand anywhere.
        let sums = [[]];
        for (const { m_iFeatureIndex: feature, m_nMin: least, m_nMax: most, m_nComboIndexValue: worth } of combos) {
          const set = switches[features[feature]] ?? 0;
          if (feature < 0 || !set) continue;
          const values = set >= least && set <= most ? [set] : Array.from({ length: most - least + 1 }, (_, step) => least + step);
          sums = sums.flatMap(sum => values.map(value => [...sum, value * worth]));
        }
        // Some switches rule each other out. Then there is no such program, and Source 2 Viewer turns one of them off: any may be the one.
        const number = sum => sum.reduce((total, value) => total + value, 0);
        while (sums.length && !sums.some(sum => byId.has(number(sum)))) sums = sums.flatMap(sum => sum.map((_, left) => sum.toSpliced(left, 1)));
        for (const sum of sums) if (byId.has(number(sum))) {
          const { m_nOffs: from, m_nSize: length } = programs[rows[byId.get(number(sum))].m_nByteCodeDataIdx];
          ranges.set(from, [head + from, head + from + length]);
        }
      }
      const found = [[0, head], ...[...ranges.values()].sort((a, b) => a[0] - b[0])];
      if (found.some(([from, to]) => !(from >= 0 && to > from && to <= size))) throw new Error('Not as expected.');
      return { ranges: found };
    } catch { return { ranges: [[0, size]] }; } // A game that writes its shaders in another way: then all of it.
  }

  /** A sound event: its files are wanted as soon as the table that has it is there. */
  function hear(group, event) {
    const { events: heard } = state.get(group), key = event.toLowerCase();
    if (heard.has(key)) return;
    heard.add(key);
    if (events.has(key)) play(group, key);
  }
  const whole = (key, seen = []) => {
    const { base, ...own } = events.get(key) ?? {}, below = typeof base === 'string' ? base.toLowerCase() : '';
    return events.has(below) && !seen.includes(below) ? { ...whole(below, [...seen, key]), ...own } : own;
  };
  function play(group, key) {
    const inherited = group.sounds.inherited, event = inherited ? whole(key) : events.get(key);
    const files = inherited ? soundFiles([...text(event.vsnd_files_track_01), ...text(event.vsnd_files)]) : soundFiles(event);
    for (const file of files) if (!file.endsWith('/null.vsnd')) want(group, file);
    if (inherited && event.enable_child_events) for (const [name, child] of Object.entries(event)) if (name.startsWith('soundevent_')) for (const one of text(child)) if (typeof one === 'string') hear(group, one);
  }
  function learn(table) {
    for (const [name, event] of Object.entries(table)) if (event && typeof event === 'object' && !Array.isArray(event)) events.set(name.toLowerCase(), event);
    // An event may inherit from another table, so all that were heard of are looked at again.
    for (const [group, { events: heard, patterns }] of state) {
      for (const name of Object.keys(table)) if (patterns.some(pattern => pattern.test(name))) hear(group, name);
      for (const key of heard) if (events.has(key)) play(group, key);
    }
  }

  /** What is in a file, whichever group asks. */
  function parse(name, data) {
    const blocks = resourceBlocks(data), type = kind(name);
    const value = () => readKv3(blocks.DATA);
    if (type === 'vmat_c') {
      const { m_shaderName: shader, m_textureParams: textures = [], m_intParams: numbers = [] } = value();
      const switches = numbers.filter(row => row.m_name.startsWith('F_') && row.m_nValue).map(row => [row.m_name, Number(row.m_nValue)]).sort(([a], [b]) => a < b ? -1 : 1);
      return { shader, switches: Object.fromEntries(switches), textures: textures.map(row => [row.m_name.toLowerCase(), row.m_pValue]) };
    }
    if (type === 'vcs') return { features: value().m_programData.m_staticComboArray.map(row => row.m_szName) };
    if (type === 'vsndevts_c') { learn(value()); return {}; }
    if (type === 'vnmclip_c') {
      const clip = value(), bones = new Set();
      eachText(clip, named => { if (named.endsWith('.vnmskel')) bones.add(named); });
      return { bones, fired: (clip.m_events ?? []).filter(event => event._class === 'CNmSoundEvent' && event.m_name).map(event => event.m_name) };
    }
    if (name === WEAPON_TABLE) return { shots: Object.fromEntries(Object.entries(value()).map(([weapon, row]) => [weapon, Object.values(row?.m_aShootSounds ?? {}).filter(event => typeof event === 'string')])) };
    if (name === 'scripts/decalgroups.vdata_c') return { decals: Object.fromEntries(Object.entries(value()).map(([group, row]) => [group.replace(/^Impact\./, ''), (row?.m_vecOptions ?? []).map(option => option.m_hMaterial)])) };
    if (type === 'vents_c') {
      // Doors, lamps and other things in a map, its sky, its colours and the pictures in front of its lamps.
      const links = new Set();
      eachText(value(), named => { if (/^[^\0]+\.(vmdl|vmat|vpost|vtex)$/i.test(named)) links.add(named); });
      return { links: [...links] };
    }
    return { links: references(blocks.RERL) };
  }

  const answer = () => { const found = fresh; fresh = []; return found; };
  return {
    first() {
      for (const group of groups) {
        for (const name of group.files) want(group, name);
        for (const prefix of group.prefixes) {
          const pattern = prefix.includes('*') && new RegExp(`^${lower(prefix).split('*').map(part => part.replace(/[^\w/]/g, '\\$&')).join('[^/]+')}`);
          let some = false;
          for (const name of index) if (pattern ? pattern.test(name) : name.startsWith(lower(prefix))) { want(group, name); some = true; }
          if (!some) missing.add(lower(prefix));
        }
        for (const event of group.sounds?.events ?? []) hear(group, event);
      }
      return answer();
    },
    take(name, data) {
      if (contents.has(name) || !further(name)) return [];
      const content = parse(name, data);
      contents.set(name, content);
      for (const [group, { names: mine }] of state) if (mine.has(name)) spread(group, name, content);
      return answer();
    },
    takeMap(code, inside, read) {
      const all = [...inside].map(lower);
      for (const group of groups) if (group.maps.includes(code)) for (const name of all) state.get(group).own.add(name);
      for (const name of all) if (MAP_ROOTS.includes(kind(name))) {
        const content = parse(name, read(name));
        for (const group of groups) if (group.maps.includes(code)) spread(group, name, content);
      }
      return answer();
    },
    parted: () => [...featuresOf.keys()],
    parts,
    of: id => new Set(groups.filter(group => group.id === id).flatMap(group => [...state.get(group).names])),
    missing: () => [...missing].sort(),
  };
}
module.exports = { further, mapNeeds, needsReader, setupNeeds, weaponNeeds };
