// Converted and installed CS:GO maps that stay out of the menu: the app has not shown the first ten yet, and on Safehouse
// most CT bots stop below the bomb site. Take a codename out of this list to try (or release) its map.
const heldMaps = new Set(['csgo_de_boyard', 'csgo_de_sugarcane', 'csgo_de_chalice', 'csgo_gd_cbble', 'csgo_cs_agency',
  'csgo_ar_dizzy', 'csgo_ar_lunacy', 'csgo_ar_monastery', 'csgo_ar_shoots', 'csgo_ar_baggage', 'csgo_de_safehouse']);

const standardMaps = [
  { id: 'local-haven', name: 'Haven', code: 'Triad', game: 'valorant', region: 'Thimphu, Bhutan', sites: '3 Sites · A / B / C', accent: '#d8b46c' },
  { id: 'local-bind', name: 'Bind', code: 'Duality', region: 'Rabat, Morocco', sites: '2 Sites · Teleporters', accent: '#e08e52',
    directory: 'packs/bind-20261026/maps/Duality' },
  { id: 'local-corrode', name: 'Corrode', code: 'Rook', region: 'Salt Mines, France', sites: '2 Sites · Multi-Level', accent: '#8ca9c4',
    directory: 'packs/map-rook-pass/packs/maps/Rook' },
  { id: 'local-lotus', name: 'Lotus', code: 'Jam', region: 'Western Ghats, India', sites: '3 Sites · Rotating Doors', accent: '#c97b84',
    directory: '.local/recorded-vfx-local-selection-20261109/candidate-r3/app/packs/maps/Jam', fromCheckout: true },
  // Existing takes recorded Plummet under this ID before its display name was corrected.
  { id: 'local-abyss', name: 'Summit', code: 'Plummet', region: 'Hunan, China', sites: '2 Sites', accent: '#4ecdc4',
    directory: '.local/plummet-environment-complete-20261109/app/packs/maps/Plummet', fromCheckout: true },
  { id: 'local-infinity', name: 'Abyss', code: 'Infinity', game: 'valorant', region: 'Sør-Jan, Norway', sites: '2 Sites · No Boundaries', accent: '#6d8fd8' },
  { id: 'local-ascent', name: 'Ascent', code: 'Ascent', game: 'valorant', region: 'Venice, Italy', sites: '2 Sites · Mechanical Doors', accent: '#d47c5d' },
  { id: 'local-breeze', name: 'Breeze', code: 'Foxtrot', game: 'valorant', region: 'Bermuda Triangle', sites: '2 Sites · Wide Sightlines', accent: '#37b7c4' },
  { id: 'local-fracture', name: 'Fracture', code: 'Canyon', game: 'valorant', region: 'Santa Fe, New Mexico', sites: '2 Sites · Ziplines', accent: '#d99152' },
  { id: 'local-icebox', name: 'Icebox', code: 'Port', game: 'valorant', region: 'Bennett Island, Russia', sites: '2 Sites · Vertical Ziplines', accent: '#78b4db' },
  { id: 'local-pearl', name: 'Pearl', code: 'Pitt', game: 'valorant', region: 'Lisbon, Portugal', sites: '2 Sites · Underwater Dome', accent: '#4a9ec7' },
  { id: 'local-split', name: 'Split', code: 'Bonsai', game: 'valorant', region: 'Tokyo, Japan', sites: '2 Sites · Elevated Ropes', accent: '#59b59d' },
  { id: 'local-sunset', name: 'Sunset', code: 'Juliett', game: 'valorant', region: 'Los Angeles, California', sites: '2 Sites · Mechanical Door', accent: '#e2845b' },
  { id: 'local-mirage', name: 'Mirage', code: 'de_mirage', region: 'Counter-Strike 2', sites: 'A / B · Mid Window', pool: 'comp', tagline: 'Classic window-to-cat hops and palace peeks', accent: '#c28b57', external: true },
  { id: 'local-nuke', name: 'Nuke', code: 'de_nuke', region: 'Counter-Strike 2', sites: 'A / B · Vertical', pool: 'comp', tagline: 'Silo self-boost, mini strafe and heaven drops', accent: '#7fa1b5', external: true },
  { id: 'local-vertigo', name: 'Vertigo', code: 'de_vertigo', region: 'Counter-Strike 2', sites: 'A / B · Ramp', pool: 'comp', tagline: 'High-altitude scaffolds, ladders and fast lanes', accent: '#6f9bd1', external: true },
  { id: 'local-dust2', name: 'Dust II', code: 'de_dust2', region: 'Counter-Strike 2', sites: 'A / B · Long Doors', pool: 'comp', tagline: 'Wide mid lanes and iconic xbox jumps', accent: '#d2a86a', external: true },
  { id: 'local-inferno', name: 'Inferno', code: 'de_inferno', region: 'Counter-Strike 2', sites: 'A / B · Banana', pool: 'comp', tagline: 'Apartments, balcony hops and tight corners', accent: '#c9774f', external: true },
  { id: 'local-ancient', name: 'Ancient', code: 'de_ancient', region: 'Counter-Strike 2', sites: 'A / B · Mid Ruins', pool: 'comp', tagline: 'Temple ledges, cave drops and donut strafes', accent: '#6f9a6a', external: true },
  { id: 'local-anubis', name: 'Anubis', code: 'de_anubis', region: 'Counter-Strike 2', sites: 'A / B · Canal', pool: 'comp', tagline: 'Canal drops, bridge jumps and crisp sightlines', accent: '#d9b35c', external: true },
  { id: 'local-overpass', name: 'Overpass', code: 'de_overpass', region: 'Counter-Strike 2', sites: 'A / B · Fountain', pool: 'comp', tagline: 'Fast downhill bhops through long and connector', accent: '#7f9c8e', external: true },
  { id: 'local-train', name: 'Train', code: 'de_train', region: 'Counter-Strike 2', sites: 'A / B · Rail Yard', pool: 'comp', tagline: 'Roof jumps, ladder hops and tight yard chains', accent: '#8f9aa6', external: true },
  { id: 'local-cache', name: 'Cache', code: 'de_cache', region: 'Counter-Strike 2', sites: 'A / B · Quad and Heaven', pool: 'casual', tagline: 'Vents, highway hops and fast mid fights', accent: '#7d9f8a', external: true },
  { id: 'local-cbble', name: 'Cobblestone', code: 'de_cbble', region: 'Counter-Strike 2', sites: 'A / B · Castle Drop', pool: 'casual', tagline: 'Long castle lanes, wide platforms and drops', accent: '#9aa88a', external: true },
  { id: 'local-office', name: 'Office', code: 'cs_office', region: 'Counter-Strike 2', sites: 'Hostage · Garage and Offices', pool: 'casual', tagline: 'Tight office halls with snow outside', accent: '#8fb0cc', external: true },
  { id: 'local-italy', name: 'Italy', code: 'cs_italy', region: 'Counter-Strike 2', sites: 'Hostage · Market', pool: 'casual', tagline: 'Market streets, wine cellar and narrow alleys', accent: '#d08f5a', external: true },
  { id: 'local-ancient_night', name: 'Ancient Night', code: 'de_ancient_night', region: 'Counter-Strike 2', sites: 'A / B · Mid Ruins', pool: 'casual', tagline: 'The Ancient temples after dark', accent: '#5b7fae', external: true },
  { id: 'local-debris', name: 'Debris', code: 'de_debris', region: 'Counter-Strike 2', sites: 'A Site · Wingman', pool: 'casual', tagline: 'Two against two around an old town square', accent: '#b58a6a', external: true },
  { id: 'local-eldorado', name: 'El Dorado', code: 'de_eldorado', region: 'Counter-Strike 2', sites: 'A Site · Wingman', pool: 'casual', tagline: 'Two against two in overgrown jungle ruins', accent: '#d8b24e', external: true },
  { id: 'local-poseidon', name: 'Poseidon', code: 'de_poseidon', region: 'Counter-Strike 2', sites: 'A Site · Wingman', pool: 'casual', tagline: 'Two against two in a white villa with pools', accent: '#4fa3c4', external: true },
  { id: 'local-shoots', name: 'Shoots', code: 'ar_shoots', region: 'Counter-Strike 2', sites: 'Arms Race · Bamboo Village', pool: 'casual', tagline: 'Small jungle village with quick rooftop hops', accent: '#7fae62', external: true },
  { id: 'local-baggage', name: 'Baggage', code: 'ar_baggage', region: 'Counter-Strike 2', sites: 'Arms Race · Two Floors', pool: 'casual', tagline: 'Airport conveyor belts on two floors', accent: '#a3a9b8', external: true },
  { id: 'local-pool_day', name: 'Pool Day', code: 'ar_pool_day', region: 'Counter-Strike 2', sites: 'Arms Race · Pool Hall', pool: 'casual', tagline: 'Indoor swimming pool with very short fights', accent: '#6cc7d6', external: true },
  { id: 'local-shoots_night', name: 'Shoots Night', code: 'ar_shoots_night', region: 'Counter-Strike 2', sites: 'Arms Race · Bamboo Village', pool: 'casual', tagline: 'The Shoots village after dark', accent: '#5f8f7c', external: true },
  { id: 'local-baxter', name: 'KZ Baxter', code: 'kz_baxter', region: 'CS:GO LJ / KZ', sites: 'LJ Rooms · Blocks · Diag', pool: 'lj', solo: true, tagline: 'Solo LJ rooms, blocks, diagonal jumps and working portals', accent: '#66d9b8', external: true },
  // CS:GO maps from its last release (tools/csgo). Codenames start with csgo_ so they stand beside the CS2 versions.
  { id: 'local-csgo-mirage', name: 'Mirage (CS:GO)', code: 'csgo_de_mirage', region: 'CS:GO', sites: 'A / B · Mid Window', pool: 'casual', tagline: 'Mirage as CS:GO shipped it', accent: '#b98a5c', external: true },
  { id: 'local-csgo-dust2', name: 'Dust II (CS:GO)', code: 'csgo_de_dust2', region: 'CS:GO', sites: 'A / B · Long Doors', pool: 'casual', tagline: 'The CS:GO rebuild of Dust II', accent: '#c9a26a', external: true },
  { id: 'local-csgo-inferno', name: 'Inferno (CS:GO)', code: 'csgo_de_inferno', region: 'CS:GO', sites: 'A / B · Banana', pool: 'casual', tagline: 'The CS:GO rebuild of Inferno', accent: '#bf7550', external: true },
  { id: 'local-csgo-nuke', name: 'Nuke (CS:GO)', code: 'csgo_de_nuke', region: 'CS:GO', sites: 'A / B · Vertical', pool: 'casual', tagline: 'The CS:GO rebuild of Nuke', accent: '#7d9db0', external: true },
  { id: 'local-csgo-train', name: 'Train (CS:GO)', code: 'csgo_de_train', region: 'CS:GO', sites: 'A / B · Rail Yard', pool: 'casual', tagline: 'The CS:GO yard with its overhead walkways and ladders', accent: '#8b949d', external: true },
  { id: 'local-csgo-cache', name: 'Cache (CS:GO)', code: 'csgo_de_cache', region: 'CS:GO', sites: 'A / B · Quad and Heaven', pool: 'casual', tagline: 'The 2019 Cache with its green overgrowth', accent: '#7a9a80', external: true },
  { id: 'local-csgo-overpass', name: 'Overpass (CS:GO)', code: 'csgo_de_overpass', region: 'CS:GO', sites: 'A / B · Fountain', pool: 'casual', tagline: 'Canals, park and connector in the CS:GO light', accent: '#7c988b', external: true },
  { id: 'local-csgo-vertigo', name: 'Vertigo (CS:GO)', code: 'csgo_de_vertigo', region: 'CS:GO', sites: 'A / B · Ramp', pool: 'casual', tagline: 'The CS:GO tower with its scaffold ramp', accent: '#6c95c6', external: true },
  { id: 'local-csgo-ancient', name: 'Ancient (CS:GO)', code: 'csgo_de_ancient', region: 'CS:GO', sites: 'A / B · Mid Ruins', pool: 'casual', tagline: 'Ancient as it came to CS:GO', accent: '#6c9568', external: true },
  { id: 'local-csgo-anubis', name: 'Anubis (CS:GO)', code: 'csgo_de_anubis', region: 'CS:GO', sites: 'A / B · Canal', pool: 'casual', tagline: 'The community version of Anubis', accent: '#d0ab5a', external: true },
  { id: 'local-csgo-cbble', name: 'Cobblestone (CS:GO)', code: 'csgo_de_cbble', region: 'CS:GO', sites: 'A / B · Castle Drop', pool: 'casual', tagline: 'Castle, drop room and long B in CS:GO', accent: '#96a386', external: true },
  { id: 'local-csgo-canals', name: 'Canals', code: 'csgo_de_canals', region: 'CS:GO', sites: 'A / B · Venice', pool: 'casual', tagline: 'Narrow Venetian streets and bridges', accent: '#8fb3bf', external: true },
  { id: 'local-csgo-tuscan', name: 'Tuscan', code: 'csgo_de_tuscan', region: 'CS:GO', sites: 'A / B · Classic Remake', pool: 'casual', tagline: 'The remade 1.6 favourite with its tight mid', accent: '#c79a62', external: true },
  { id: 'local-csgo-shortdust', name: 'Shortdust', code: 'csgo_de_shortdust', region: 'CS:GO', sites: 'A Site · Wingman', pool: 'casual', tagline: 'Dust II short and A site on their own', accent: '#cfa56b', external: true },
  { id: 'local-csgo-shortnuke', name: 'Shortnuke', code: 'csgo_de_shortnuke', region: 'CS:GO', sites: 'A Site · Wingman', pool: 'casual', tagline: 'Nuke ramp, tunnels and lower site for small teams', accent: '#86a5b8', external: true },
  { id: 'local-csgo-gd_cbble', name: 'Cobblestone Guardian', code: 'csgo_gd_cbble', region: 'CS:GO', sites: 'A / B · Guardian', pool: 'casual', tagline: 'Cobblestone as the Guardian missions had it', accent: '#9aa88a', external: true },
  { id: 'local-csgo-chalice', name: 'Chalice', code: 'csgo_de_chalice', region: 'CS:GO', sites: 'A Site · Wingman', pool: 'casual', tagline: 'Courtyards and a main hall around one bomb site', accent: '#c2b280', external: true },
  { id: 'local-csgo-lake', name: 'Lake', code: 'csgo_de_lake', region: 'CS:GO', sites: 'A Site · Demolition', pool: 'casual', tagline: 'A lake house with a deck, garage and basement', accent: '#6fa3a8', external: true },
  { id: 'local-csgo-bank', name: 'Bank', code: 'csgo_de_bank', region: 'CS:GO', sites: 'A Site · Demolition', pool: 'casual', tagline: 'A bank, a body shop and a petrol station', accent: '#b0a27a', external: true },
  { id: 'local-csgo-safehouse', name: 'Safehouse', code: 'csgo_de_safehouse', region: 'CS:GO', sites: 'A Site · Demolition', pool: 'casual', tagline: 'A house with a garage, deck and two yards', accent: '#93a87c', external: true },
  { id: 'local-csgo-stmarc', name: 'St. Marc', code: 'csgo_de_stmarc', region: 'CS:GO', sites: 'A Site · Demolition', pool: 'casual', tagline: 'A small town market and boat bar around one site', accent: '#8a9a6a', external: true },
  { id: 'local-csgo-sugarcane', name: 'Sugarcane', code: 'csgo_de_sugarcane', region: 'CS:GO', sites: 'A Site · Demolition', pool: 'casual', tagline: 'A sugar mill full of catwalks', accent: '#b3a06a', external: true },
  { id: 'local-csgo-boyard', name: 'Boyard', code: 'csgo_de_boyard', region: 'CS:GO', sites: 'A Site · Demolition', pool: 'casual', tagline: 'A round stone sea fort with one bomb site', accent: '#a9bccb', external: true },
  { id: 'local-csgo-assault', name: 'Assault', code: 'csgo_cs_assault', region: 'CS:GO', sites: 'Hostage · Warehouse', pool: 'casual', tagline: 'Warehouse, vents and rooftops', accent: '#9aa0a8', external: true },
  { id: 'local-csgo-militia', name: 'Militia', code: 'csgo_cs_militia', region: 'CS:GO', sites: 'Hostage · Farmhouse', pool: 'casual', tagline: 'A snowed-in farmhouse at nightfall', accent: '#6f7f8f', external: true },
  { id: 'local-csgo-agency', name: 'Agency', code: 'csgo_cs_agency', region: 'CS:GO', sites: 'Hostage · Office Tower', pool: 'casual', tagline: 'A bright agency office with roof access', accent: '#c8d0d8', external: true },
  { id: 'local-csgo-office', name: 'Office (CS:GO)', code: 'csgo_cs_office', region: 'CS:GO', sites: 'Hostage · Garage and Offices', pool: 'casual', tagline: 'The snowed-in office in CS:GO', accent: '#8baac4', external: true },
  { id: 'local-csgo-italy', name: 'Italy (CS:GO)', code: 'csgo_cs_italy', region: 'CS:GO', sites: 'Hostage · Market', pool: 'casual', tagline: 'Market, wine cellar and rooftops in CS:GO', accent: '#c98a58', external: true },
  { id: 'local-csgo-dizzy', name: 'Dizzy', code: 'csgo_ar_dizzy', region: 'CS:GO', sites: 'Arms Race · Skyscraper', pool: 'casual', tagline: 'A half-built tower high over the city', accent: '#79a7d6', external: true },
  { id: 'local-csgo-lunacy', name: 'Lunacy', code: 'csgo_ar_lunacy', region: 'CS:GO', sites: 'Arms Race · Moon Base', pool: 'casual', tagline: 'A base on the moon with ladders and long jumps', accent: '#a6a6c0', external: true },
  { id: 'local-csgo-monastery', name: 'Monastery', code: 'csgo_ar_monastery', region: 'CS:GO', sites: 'Arms Race · Mountain Temple', pool: 'casual', tagline: 'Temple halls and courtyards in the snow', accent: '#b98f6f', external: true },
  { id: 'local-csgo-shoots', name: 'Shoots (CS:GO)', code: 'csgo_ar_shoots', region: 'CS:GO', sites: 'Arms Race · Bamboo Village', pool: 'casual', tagline: 'The jungle village as CS:GO had it', accent: '#7ba560', external: true },
  { id: 'local-csgo-baggage', name: 'Baggage (CS:GO)', code: 'csgo_ar_baggage', region: 'CS:GO', sites: 'Arms Race · Two Floors', pool: 'casual', tagline: 'Airport conveyor belts in CS:GO', accent: '#9ea4b2', external: true },
].filter(map => !heldMaps.has(map.code));
// Counter-Strike 2 maps share the CS movement, armory and collision rules.
const counterStrikeMapIds = Object.freeze(standardMaps.filter(map => map.external).map(map => map.id));

const maps = [
  ...standardMaps,
  { id: 'local-district', name: 'District', code: 'HURM_Alley', game: 'valorant', levelPath: 'HURM/HURM_Alley/HURM_Alley' },
  { id: 'local-kasbah', name: 'Kasbah', code: 'HURM_Bowl', game: 'valorant', levelPath: 'HURM/HURM_Bowl/HURM_Bowl' },
  { id: 'local-drift', name: 'Drift', code: 'HURM_Helix', game: 'valorant', levelPath: 'HURM/HURM_Helix/HURM_Helix' },
  { id: 'local-glitch', name: 'Glitch', code: 'HURM_HighTide', game: 'valorant', levelPath: 'HURM/HURM_HighTide/HURM_HighTide' },
  { id: 'local-piazza', name: 'Piazza', code: 'HURM_Yard', game: 'valorant', levelPath: 'HURM/HURM_Yard/HURM_Yard' },
  { id: 'local-skirmish-a', name: 'Skirmish A', code: 'Skirmish_A', game: 'valorant', levelPath: 'Duel/Duel_1/Skirmish_A' },
  { id: 'local-skirmish-b', name: 'Skirmish B', code: 'Skirmish_B', game: 'valorant', levelPath: 'Duel/Duel_2/Skirmish_B' },
  { id: 'local-skirmish-c', name: 'Skirmish C', code: 'Skirmish_C', game: 'valorant', levelPath: 'Duel/Duel_3/Skirmish_C' },
  { id: 'local-skirmish-d', name: 'Skirmish D', code: 'Skirmish_D', game: 'valorant', levelPath: 'Duel/Duel_Platform/Skirmish_D' },
  { id: 'local-skirmish-e', name: 'Skirmish E', code: 'Skirmish_E', game: 'valorant', levelPath: 'Duel/Duel_Heady/Skirmish_E' },
  { id: 'local-gauntlet', name: 'Gauntlet', code: 'AbilityDraft', game: 'valorant' },
  { id: 'local-basic-training', name: 'Basic Training', code: 'NPEV2', game: 'valorant' },
  { id: 'local-range', name: 'The Range', code: 'RangeV2', game: 'valorant', levelPath: 'PovegliaV2/RangeV2' },
  { id: 'local-range-classic', name: 'The Range (Classic)', manifestName: 'The Range', code: 'Range', game: 'valorant', levelPath: 'Poveglia/Range' },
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
  { slot: 46, name: 'Five-SeveN', magazine: 20, reserve: 100, damage: 32, armorRatio: 1.82, interval: 0.15, reload: 2.2, runSpeed: 240 },
  { slot: 47, name: 'Tec-9', magazine: 18, reserve: 90, damage: 33, armorRatio: 1.81, interval: 0.13, reload: 2.3, runSpeed: 240 },
  { slot: 48, name: 'CZ75-Auto', magazine: 12, reserve: 12, damage: 31, armorRatio: 1.55, interval: 0.1, reload: 2.3, automatic: true, runSpeed: 240 },
  { slot: 49, name: 'P2000', magazine: 13, reserve: 52, damage: 35, armorRatio: 1.01, interval: 0.17, reload: 2.2, runSpeed: 240 },
  { slot: 50, name: 'R8 Revolver', magazine: 8, reserve: 8, damage: 86, armorRatio: 1.864, range: 80, interval: 0.4, reload: 2.3, runSpeed: 220 },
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

// The complete Counter-Strike 2 base armory. Slots 0-50 are fixed by older takes; every new weapon
// appends here in slot order so saved takes and manifest entries stay stable.
const ks = (slot, name, category, stats) => Object.freeze({ slot, name, category, ...stats });
// CS2 ground run speeds in units per second, from the weapon scripts. Melee keeps the knife speed.
const cs2RunSpeed = Object.freeze({
  51: 225, 52: 225, 53: 215, 54: 220, 55: 210, 56: 220,
  57: 230, 58: 215, 59: 215,
  60: 240, 61: 240, 62: 220, 63: 235, 64: 230, 65: 230, 66: 240,
  67: 220, 68: 215, 69: 210, 70: 225,
  71: 240, 72: 195, 73: 150,
});
const meleeRunSpeed = 250;
const cs2Roster = Object.freeze([
  ks(51, 'M4A4', 'Rifle', { magazine: 30, reserve: 90, damage: 33, rate: 11.1, reload: 3.1, ready: 0.8, automatic: true, headDamage: 132, legDamage: 25, armorRatio: 1.4 }),
  ks(52, 'M4A1-S', 'Rifle', { magazine: 20, reserve: 80, damage: 38, rate: 10, reload: 3.1, ready: 0.8, automatic: true, headDamage: 152, legDamage: 28, armorRatio: 1.4, suppressed: true }),
  ks(53, 'Galil AR', 'Rifle', { magazine: 35, reserve: 90, damage: 30, rate: 11.1, reload: 3.0, ready: 0.8, automatic: true, headDamage: 120, legDamage: 23, armorRatio: 1.4 }),
  ks(54, 'FAMAS', 'Rifle', { magazine: 25, reserve: 90, damage: 30, rate: 11.1, reload: 3.3, ready: 0.8, automatic: true, headDamage: 120, legDamage: 23, armorRatio: 1.4 }),
  ks(55, 'SG 553', 'Rifle', { magazine: 30, reserve: 90, damage: 30, rate: 11.1, reload: 2.8, ready: 0.8, automatic: true, headDamage: 120, legDamage: 23, armorRatio: 1.4, zoom: [2] }),
  ks(56, 'AUG', 'Rifle', { magazine: 30, reserve: 90, damage: 28, rate: 11.1, reload: 3.0, ready: 0.8, automatic: true, headDamage: 112, legDamage: 21, armorRatio: 1.4, zoom: [2] }),
  ks(57, 'SSG 08', 'Sniper', { magazine: 10, reserve: 90, damage: 88, rate: 0.8, reload: 3.7, ready: 1.0, automatic: false, headDamage: 352, legDamage: 66, armorRatio: 1.95, zoom: [2.5, 5], unzoomOnShot: true }),
  ks(58, 'G3SG1', 'Sniper', { magazine: 20, reserve: 90, damage: 80, rate: 4, reload: 4.7, ready: 1.0, automatic: false, headDamage: 320, legDamage: 60, armorRatio: 1.95, zoom: [2.5], unzoomOnShot: true }),
  ks(59, 'SCAR-20', 'Sniper', { magazine: 20, reserve: 90, damage: 80, rate: 4, reload: 4.7, ready: 1.0, automatic: false, headDamage: 320, legDamage: 60, armorRatio: 1.95, zoom: [2.5], unzoomOnShot: true }),
  ks(60, 'MP9', 'SMG', { magazine: 30, reserve: 120, damage: 26, rate: 14.3, reload: 2.1, ready: 0.7, automatic: true, headDamage: 104, legDamage: 19, armorRatio: 1.25 }),
  ks(61, 'MAC-10', 'SMG', { magazine: 30, reserve: 100, damage: 29, rate: 13.3, reload: 2.6, ready: 0.7, automatic: true, headDamage: 116, legDamage: 22, armorRatio: 1.25 }),
  ks(62, 'MP7', 'SMG', { magazine: 30, reserve: 120, damage: 29, rate: 12.5, reload: 3.1, ready: 0.7, automatic: true, headDamage: 116, legDamage: 22, armorRatio: 1.25 }),
  ks(63, 'MP5-SD', 'SMG', { magazine: 30, reserve: 120, damage: 27, rate: 12.5, reload: 2.7, ready: 0.7, automatic: true, headDamage: 108, legDamage: 20, armorRatio: 1.25, suppressed: true }),
  ks(64, 'UMP-45', 'SMG', { magazine: 25, reserve: 100, damage: 35, rate: 10, reload: 3.5, ready: 0.7, automatic: true, headDamage: 140, legDamage: 26, armorRatio: 1.25 }),
  ks(65, 'P90', 'SMG', { magazine: 50, reserve: 100, damage: 26, rate: 14.3, reload: 3.4, ready: 0.7, automatic: true, headDamage: 104, legDamage: 19, armorRatio: 1.25 }),
  ks(66, 'PP-Bizon', 'SMG', { magazine: 64, reserve: 120, damage: 27, rate: 12.5, reload: 2.4, ready: 0.7, automatic: true, headDamage: 108, legDamage: 20, armorRatio: 1.25 }),
  ks(67, 'Nova', 'Shotgun', { magazine: 8, reserve: 32, damage: 26, rate: 1.25, reload: 3.8, ready: 0.8, pellets: 9, spread: 0.07, headDamage: 26, legDamage: 19 }),
  ks(68, 'XM1014', 'Shotgun', { magazine: 7, reserve: 32, damage: 20, rate: 3.3, reload: 3.8, ready: 0.8, automatic: true, pellets: 6, spread: 0.07, headDamage: 20, legDamage: 15 }),
  ks(69, 'Sawed-Off', 'Shotgun', { magazine: 7, reserve: 32, damage: 26, rate: 1.4, reload: 3.8, ready: 0.8, pellets: 8, spread: 0.11, headDamage: 26, legDamage: 19 }),
  ks(70, 'MAG-7', 'Shotgun', { magazine: 5, reserve: 32, damage: 30, rate: 1.4, reload: 3.8, ready: 0.8, pellets: 8, spread: 0.08, headDamage: 30, legDamage: 22 }),
  ks(71, 'Dual Berettas', 'Pistol', { magazine: 30, reserve: 120, damage: 38, rate: 6.7, reload: 3.8, ready: 0.8, headDamage: 152, legDamage: 28, armorRatio: 1.4 }),
  ks(72, 'M249', 'Heavy', { magazine: 100, reserve: 200, damage: 32, rate: 12.5, reload: 5.7, ready: 1.0, automatic: true, headDamage: 128, legDamage: 24, armorRatio: 1.4 }),
  ks(73, 'Negev', 'Heavy', { magazine: 150, reserve: 200, damage: 35, rate: 12.5, reload: 5.7, ready: 1.0, automatic: true, headDamage: 140, legDamage: 26, armorRatio: 1.4 }),
  ks(74, 'Bayonet', 'Melee', {}),
  ks(75, 'Flip Knife', 'Melee', {}),
  ks(76, 'Gut Knife', 'Melee', {}),
  ks(77, 'Huntsman Knife', 'Melee', {}),
  ks(78, 'Falchion Knife', 'Melee', {}),
  ks(79, 'Bowie Knife', 'Melee', {}),
  ks(80, 'Shadow Daggers', 'Melee', {}),
  ks(81, 'Ursus Knife', 'Melee', {}),
  ks(82, 'Navaja Knife', 'Melee', {}),
  ks(83, 'Stiletto Knife', 'Melee', {}),
  ks(84, 'Talon Knife', 'Melee', {}),
  ks(85, 'Classic Knife', 'Melee', {}),
  ks(86, 'Paracord Knife', 'Melee', {}),
  ks(87, 'Survival Knife', 'Melee', {}),
  ks(88, 'Nomad Knife', 'Melee', {}),
  ks(89, 'Skeleton Knife', 'Melee', {}),
  ks(90, 'Kukri Knife', 'Melee', {}),
].map(weapon => Object.freeze({ ...weapon, runSpeed: weapon.runSpeed ?? cs2RunSpeed[weapon.slot] ?? meleeRunSpeed })));
module.exports = { maps, heldMaps, standardMaps, counterStrikeMapIds, mapPreparationOrder, addedFirearms, weaponCodeToSlot, agentCatalog, skinDisplayNames, meleeDisplayNames, butterflyCombVariant, p250Slot, awpSlot, deagleSlot, uspSlot, extraPistols, mirageEquipment, cs2Roster };
