const maps = [
  { id: 'local-haven', name: 'Haven', code: 'Triad' },
  { id: 'local-bind', name: 'Bind', code: 'Duality', directory: 'packs/bind-20261026/maps/Duality' },
  { id: 'local-corrode', name: 'Corrode', code: 'Rook', directory: 'packs/map-rook-pass/packs/maps/Rook' },
  { id: 'local-lotus', name: 'Lotus', code: 'Jam',
    directory: '.local/recorded-vfx-local-selection-20261109/candidate-r3/app/packs/maps/Jam', fromCheckout: true },
  { id: 'local-abyss', name: 'Abyss', manifestName: 'Plummet', code: 'Plummet',
    directory: '.local/plummet-environment-complete-20261109/app/packs/maps/Plummet', fromCheckout: true },
];

// Slots 0–17 are also used by older takes. Keep those IDs stable.
const addedFirearms = [
  { code: 'Compact', name: 'Frenzy', category: 'Pistol', magazine: 13, reserve: 39, damage: 26, rate: 10, reload: 1.5, automatic: true },
  { code: 'Luger', name: 'Ghost', category: 'Pistol', magazine: 15, reserve: 45, damage: 30, rate: 6.75, reload: 1.5, suppressed: true },
  { code: 'Slim', name: 'Shorty', category: 'Pistol', magazine: 2, reserve: 6, damage: 11, rate: 3.33, reload: 1.75, pellets: 15, spread: 0.09 },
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

module.exports = { maps, addedFirearms };
