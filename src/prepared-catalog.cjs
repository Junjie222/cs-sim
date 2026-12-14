const standardMaps = [
  { id: 'local-haven', name: 'Haven', code: 'Triad', region: 'Thimphu, Bhutan', sites: '3 Sites · A / B / C', accent: '#d8b46c' },
  { id: 'local-bind', name: 'Bind', code: 'Duality', region: 'Rabat, Morocco', sites: '2 Sites · Teleporters', accent: '#e08e52',
    directory: 'packs/bind-20261026/maps/Duality' },
  { id: 'local-corrode', name: 'Corrode', code: 'Rook', region: 'Salt Mines, France', sites: '2 Sites · Multi-Level', accent: '#8ca9c4',
    directory: 'packs/map-rook-pass/packs/maps/Rook' },
  { id: 'local-lotus', name: 'Lotus', code: 'Jam', region: 'Western Ghats, India', sites: '3 Sites · Rotating Doors', accent: '#c97b84',
    directory: '.local/recorded-vfx-local-selection-20261109/candidate-r3/app/packs/maps/Jam', fromCheckout: true },
  // Existing takes recorded Plummet under this ID before its display name was corrected.
  { id: 'local-abyss', name: 'Summit', code: 'Plummet', region: 'Hunan, China', sites: '2 Sites', accent: '#4ecdc4',
    directory: '.local/plummet-environment-complete-20261109/app/packs/maps/Plummet', fromCheckout: true },
  { id: 'local-infinity', name: 'Abyss', code: 'Infinity', region: 'Sør-Jan, Norway', sites: '2 Sites · No Boundaries', accent: '#6d8fd8' },
  { id: 'local-ascent', name: 'Ascent', code: 'Ascent', region: 'Venice, Italy', sites: '2 Sites · Mechanical Doors', accent: '#d47c5d' },
  { id: 'local-breeze', name: 'Breeze', code: 'Foxtrot', region: 'Bermuda Triangle', sites: '2 Sites · Wide Sightlines', accent: '#37b7c4' },
  { id: 'local-fracture', name: 'Fracture', code: 'Canyon', region: 'Santa Fe, New Mexico', sites: '2 Sites · Ziplines', accent: '#d99152' },
  { id: 'local-icebox', name: 'Icebox', code: 'Port', region: 'Bennett Island, Russia', sites: '2 Sites · Vertical Ziplines', accent: '#78b4db' },
  { id: 'local-pearl', name: 'Pearl', code: 'Pitt', region: 'Lisbon, Portugal', sites: '2 Sites · Underwater Dome', accent: '#4a9ec7' },
  { id: 'local-split', name: 'Split', code: 'Bonsai', region: 'Tokyo, Japan', sites: '2 Sites · Elevated Ropes', accent: '#59b59d' },
  { id: 'local-sunset', name: 'Sunset', code: 'Juliett', region: 'Los Angeles, California', sites: '2 Sites · Mechanical Door', accent: '#e2845b' },
  { id: 'local-mirage', name: 'Mirage', code: 'de_mirage', region: 'Counter-Strike 2', sites: 'Movement practice', accent: '#c28b57', external: true },
  { id: 'local-nuke', name: 'Nuke', code: 'de_nuke', region: 'Counter-Strike 2', sites: 'Movement practice', accent: '#7fa1b5', external: true },
  { id: 'local-vertigo', name: 'Vertigo', code: 'de_vertigo', region: 'Counter-Strike 2', sites: 'Movement practice', accent: '#6f9bd1', external: true },
  { id: 'local-dust2', name: 'Dust II', code: 'de_dust2', region: 'Counter-Strike 2', sites: 'Movement practice', accent: '#d2a86a', external: true },
  { id: 'local-inferno', name: 'Inferno', code: 'de_inferno', region: 'Counter-Strike 2', sites: 'Movement practice', accent: '#c9774f', external: true },
  { id: 'local-ancient', name: 'Ancient', code: 'de_ancient', region: 'Counter-Strike 2', sites: 'Movement practice', accent: '#6f9a6a', external: true },
  { id: 'local-anubis', name: 'Anubis', code: 'de_anubis', region: 'Counter-Strike 2', sites: 'Movement practice', accent: '#d9b35c', external: true },
  { id: 'local-overpass', name: 'Overpass', code: 'de_overpass', region: 'Counter-Strike 2', sites: 'Movement practice', accent: '#7f9c8e', external: true },
  { id: 'local-train', name: 'Train', code: 'de_train', region: 'Counter-Strike 2', sites: 'Movement practice', accent: '#8f9aa6', external: true },
];
// Counter-Strike 2 maps share the CS movement, armory and collision rules.
const counterStrikeMapIds = Object.freeze(standardMaps.filter(map => map.external).map(map => map.id));

const maps = [
  ...standardMaps,
  { id: 'local-district', name: 'District', code: 'HURM_Alley', levelPath: 'HURM/HURM_Alley/HURM_Alley' },
  { id: 'local-kasbah', name: 'Kasbah', code: 'HURM_Bowl', levelPath: 'HURM/HURM_Bowl/HURM_Bowl' },
  { id: 'local-drift', name: 'Drift', code: 'HURM_Helix', levelPath: 'HURM/HURM_Helix/HURM_Helix' },
  { id: 'local-glitch', name: 'Glitch', code: 'HURM_HighTide', levelPath: 'HURM/HURM_HighTide/HURM_HighTide' },
  { id: 'local-piazza', name: 'Piazza', code: 'HURM_Yard', levelPath: 'HURM/HURM_Yard/HURM_Yard' },
  { id: 'local-skirmish-a', name: 'Skirmish A', code: 'Skirmish_A', levelPath: 'Duel/Duel_1/Skirmish_A' },
  { id: 'local-skirmish-b', name: 'Skirmish B', code: 'Skirmish_B', levelPath: 'Duel/Duel_2/Skirmish_B' },
  { id: 'local-skirmish-c', name: 'Skirmish C', code: 'Skirmish_C', levelPath: 'Duel/Duel_3/Skirmish_C' },
  { id: 'local-skirmish-d', name: 'Skirmish D', code: 'Skirmish_D', levelPath: 'Duel/Duel_Platform/Skirmish_D' },
  { id: 'local-skirmish-e', name: 'Skirmish E', code: 'Skirmish_E', levelPath: 'Duel/Duel_Heady/Skirmish_E' },
  { id: 'local-gauntlet', name: 'Gauntlet', code: 'AbilityDraft' },
  { id: 'local-basic-training', name: 'Basic Training', code: 'NPEV2' },
  { id: 'local-range', name: 'The Range', code: 'RangeV2', levelPath: 'PovegliaV2/RangeV2' },
  { id: 'local-range-classic', name: 'The Range (Classic)', manifestName: 'The Range', code: 'Range', levelPath: 'Poveglia/Range' },
];

// Keep the menu's upcoming list in the same order as the default preparation queue.
const mapPreparationOrder = Object.freeze([...new Set([
  'Ascent', 'Bonsai', 'Port', 'Infinity', 'Juliett', 'Canyon', 'Foxtrot',
  ...standardMaps.filter(map => !map.external).map(map => map.code),
])]);

// Slots 0–17 are also used by older takes. Keep those IDs stable.
const addedFirearms = [
  { code: 'Compact', name: 'Frenzy', category: 'Pistol', magazine: 13, reserve: 39, damage: 26, rate: 10, reload: 1.5, ready: 0.75, automatic: true },
  { code: 'Luger', name: 'Ghost', category: 'Pistol', magazine: 15, reserve: 45, damage: 30, rate: 6.75, reload: 1.5, ready: 0.75, suppressed: true },
  { code: 'Slim', name: 'Shorty', category: 'Pistol', magazine: 2, reserve: 6, damage: 11, rate: 3.33, reload: 1.75, ready: 0.75, pellets: 15, spread: 0.09 },
  { code: 'Burst', name: 'Bulldog', category: 'Rifle', magazine: 24, reserve: 72, damage: 35, rate: 10, reload: 2.5, automatic: true },
  { code: 'DMR', name: 'Guardian', category: 'Rifle', magazine: 12, reserve: 36, damage: 65, rate: 5.25, reload: 2.5 },
  { code: 'Leversniper', name: 'Marshal', category: 'Sniper', magazine: 5, reserve: 15, damage: 101, rate: 1.5, reload: 2.5,
    optics: ['Leversniper_S0_Scope_MI', 'Boltsniper_S0_Glass_MI'], zoom: [3.5], unzoomOnShot: true },
  { code: 'LMG', name: 'Ares', category: 'Heavy', magazine: 50, reserve: 100, damage: 30, rate: 13, reload: 3.25, automatic: true },
  { code: 'BattleRifle', name: 'Warden', category: 'Rifle', magazine: 18, reserve: 36, damage: 50, rate: 6.5, reload: 2.5, automatic: true,
    optics: ['BattleRifle_Scope_S0_MI', 'BattleRifle_S0_Glass_MI'], zoom: [2] },
  { code: 'AutoPistol', name: 'Bandit', category: 'Pistol', magazine: 8, reserve: 24, damage: 38, rate: 5.1, reload: 1.5, ready: 0.75, supplemental: true },
  { code: 'Vector', name: 'Stinger', category: 'SMG', magazine: 20, reserve: 60, damage: 27, rate: 16, reload: 2.25, automatic: true, supplemental: true },
  { code: 'PumpShotgun', name: 'Bucky', category: 'Shotgun', magazine: 5, reserve: 10, damage: 20, rate: 1.1, reload: 2.5, pellets: 15, spread: 0.076, supplemental: true },
  { code: 'AutoShotgun', name: 'Judge', category: 'Shotgun', magazine: 5, reserve: 15, damage: 17, rate: 3.5, reload: 2.2, automatic: true, pellets: 12, spread: 0.098, supplemental: true },
  { code: 'DoubleSniper', name: 'Outlaw', category: 'Sniper', magazine: 2, reserve: 10, damage: 140, rate: 3.33, reload: 3.8, supplemental: true,
    optics: ['DoubleSniper_Scope_MI1', 'Leversniper_S0_Glass_MI'], zoom: [3.5] },
  { code: 'HMG', name: 'Odin', category: 'Heavy', magazine: 100, reserve: 200, damage: 38, rate: 12, reload: 5, automatic: true, supplemental: true },
].map((weapon, index) => ({ ...weapon, slot: 18 + index, material: `${weapon.code}_S0_MI` }));

const weaponCodeToSlot = Object.freeze({
  AK: 0, Revolver: 1, Melee: 12, Carbine: 13, BasePistol: 14, MP5: 15, Boltsniper: 16,
  ...Object.fromEntries(addedFirearms.map(weapon => [weapon.code, weapon.slot])),
});

const agentCatalog = Object.freeze([
  { code: 'AggroBot', name: 'KAY/O', role: 'Initiator' },
  { code: 'Wushu', name: 'Jett', role: 'Duelist' },
  { code: 'Vampire', name: 'Reyna', role: 'Duelist' },
  { code: 'Hunter', name: 'Sova', role: 'Initiator' },
  { code: 'Thorne', name: 'Sage', role: 'Sentinel' },
  { code: 'Smonk', name: 'Clove', role: 'Controller' },
  { code: 'Sequoia', name: 'Iso', role: 'Duelist' },
  { code: 'Iris', name: 'Vyse', role: 'Sentinel' },
]);

const skinDisplayNames = Object.freeze({
  Anime2: "Yoru's Stylish Butterfly Comb",
  Oni2: 'Onimaru Kunitsuna (Oni 2.0)',
  Champions2026: 'Champions 2026',
  VCT26Season: 'VCT 26 Season',
  VCTCaps26_EDG: 'VCT EDG',
  VCTCaps26_BBL: 'VCT BBL',
  Galaxis: 'Kuronami / Galaxis',
  Dynasty: 'Imperium / Dynasty',
  AirSquad: 'Aemondir / Air Squad',
  Coven: 'Nocturnum / Coven',
  HypeBeast: 'Glitchpop',
  HypeBeast2: 'Glitchpop 2.0',
  CozyCafe: 'Cozy Cafe',
  Circle: 'Araxys / Circle',
  Nouveau: 'Prelude / Nouveau',
  StarPower: 'Evori Dreamwings',
  Edge2: 'EX.O / Edge 2.0',
  Gunslinger2: 'Neo Frontier 2.0',
  Anomaly: 'Singularity / Anomaly',
  Hellfire: 'Reaver / Hellfire',
  Ninja: 'Kuronami',
  Demonstone2: 'Primordium / Demonstone',
  Hazard: 'Radiant Crisis / Hazard',
  Soulstealer2: 'Reaver 2.0',
  Soulstealer3: 'Reaver 3.0',
  ScorchTheSky: 'Kuronami / Scorch',
  VoidBorn: 'ChronoVoid',
  Spirit: 'Mystbloom / Spirit',
  Protocol: 'Protocol 781-A',
  Blackletter: 'Valiant / Blackletter',
  Fusionwave: 'Spectrum / Fusionwave',
  Commando: 'Recon',
  King: 'Sovereign',
  Hypedragon: 'Elderflame / Dragon',
  Rogue: 'Ion / Rogue',
  CrashOut: 'Overdrive',
  Gastropub: 'Gastropub',
  Pandemic: 'Viper / Pandemic',
  Ashen: 'Forsaken / Ashen',
  AlienSky: 'Sentinels of Light',
  TactiJrpg: 'Radiant Entertainment',
  Fallen: 'Ruination / Fallen',
  Atlas: 'Atlas',
  Cyberpunk2: 'RGX / Cyberpunk 2.0',
});

// Melee themes can have a different storefront name from the guns in the same collection.
const meleeDisplayNames = Object.freeze({
  S0: 'Tactical Knife', Afterglow2: 'RGX 11z Pro Firefly', SpecOps: 'Recon Balisong',
  Soulstealer2: 'Reaver Karambit', Champions2: 'Champions 2022 Butterfly Knife', Infantry2: 'Black.Market Butterfly Knife',
  Anime2: "Yoru's Stylish Butterfly Comb", HypeBeast2: 'Prime//2.0 Karambit', CozyCafe: "Verdant Cafe Chef's Knife",
  Galaxis: 'Interhelm Sword', Dynasty: 'Blades of Imperium', AirSquad: 'Sky Reaper Sword',
  VCT26Season: 'VCT 2026 Sigil', Champions2026: 'Champions 2026 Fan', Oni2: 'Onimaru Kunitsuna', Coven: 'Nocturnum Scythe',
});

const butterflyCombVariant = '3b8e5479cb7c8814bb69';
const p250Slot = 32;
const awpSlot = 43;
const deagleSlot = 44;
const uspSlot = 45;
// Append only. Saved takes refer to these slots directly.
const extraPistols = Object.freeze([
  { slot: 46, name: 'Five-SeveN', rig: p250Slot, magazine: 20, reserve: 100, damage: 32, armorRatio: 1.82, interval: 0.15, reload: 2.2, runSpeed: 240 },
  { slot: 47, name: 'Tec-9', rig: 1, magazine: 18, reserve: 90, damage: 33, armorRatio: 1.81, interval: 0.13, reload: 2.3, runSpeed: 240 },
  { slot: 48, name: 'CZ75-Auto', rig: 1, magazine: 12, reserve: 12, damage: 31, armorRatio: 1.55, interval: 0.1, reload: 2.3, automatic: true, runSpeed: 240 },
  { slot: 49, name: 'P2000', rig: p250Slot, magazine: 13, reserve: 52, damage: 35, armorRatio: 1.01, interval: 0.17, reload: 2.2, runSpeed: 240 },
  { slot: 50, name: 'R8 Revolver', rig: deagleSlot, magazine: 8, reserve: 8, damage: 86, armorRatio: 1.864, range: 80, interval: 0.4, reload: 2.3, runSpeed: 220 },
].map(Object.freeze));
const mirageEquipment = Object.freeze([
  { slot: 33, name: 'M9 Bayonet', category: 'Melee' },
  { slot: 34, name: 'T Default Knife', category: 'Melee' },
  { slot: 35, name: 'CT Default Knife', category: 'Melee' },
  { slot: 36, name: 'Butterfly Knife', category: 'Melee' },
  { slot: 37, name: 'HE Grenade', category: 'Grenade' },
  { slot: 38, name: 'Flashbang', category: 'Grenade' },
  { slot: 39, name: 'Smoke Grenade', category: 'Grenade' },
  { slot: 40, name: 'Molotov', category: 'Grenade' },
  { slot: 41, name: 'Incendiary Grenade', category: 'Grenade' },
  { slot: 42, name: 'Decoy Grenade', category: 'Grenade' },
]);
module.exports = { maps, standardMaps, counterStrikeMapIds, mapPreparationOrder, addedFirearms, weaponCodeToSlot, agentCatalog, skinDisplayNames, meleeDisplayNames, butterflyCombVariant, p250Slot, awpSlot, deagleSlot, uspSlot, extraPistols, mirageEquipment };
