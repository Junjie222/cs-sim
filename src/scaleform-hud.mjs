// CS:GO (2016-2018) Scaleform HUD helpers: Valve PlaceName zone callouts, kill/round economy, and equipment SVG mapping.

const METERS_TO_SOURCE_UNITS = 1 / 0.0254;

const CALLOUT_OVERRIDES = Object.freeze({
  BombsiteA: 'Bombsite A',
  BombsiteB: 'Bombsite B',
  CTSpawn: 'CT Spawn',
  TSpawn: 'T Spawn',
  SnipersNest: "Sniper's Nest",
  TopofMid: 'Top of Mid',
  TopOfMid: 'Top of Mid',
  TRamp: 'T Ramp',
  ARamp: 'A Ramp',
  BShort: 'B Short',
  BDoors: 'B Doors',
  LongDoors: 'Long Doors',
  LongA: 'Long A',
  ShortA: 'Short A',
  UpperTunnel: 'Upper Tunnel',
  LowerTunnel: 'Lower Tunnel',
  AShort: 'A Short',
  ALong: 'A Long',
  Hole: 'Window',
});

/** Convert a Source 2 PlaceName identifier (e.g. `TopofMid`, `BombsiteA`) into a readable CS:GO HUD callout. */
export function formatCalloutName(raw) {
  const key = String(raw ?? '').trim();
  if (!key) return '';
  if (CALLOUT_OVERRIDES[key]) return CALLOUT_OVERRIDES[key];
  return key
    .replace(/^CT(?=[A-Z0-9])/, 'CT ')
    .replace(/^T(?=[A-Z0-9])/, 'T ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Look up the active CS:GO map zone callout from `callouts.json` convex hulls in glTF world meters. */
export function lookupCallout(calloutsByMap, mapCode, pose, fallbackName = '') {
  const hulls = calloutsByMap?.[mapCode];
  if (!Array.isArray(hulls) || !pose) return String(fallbackName ?? '');
  const sx = (pose.z ?? 0) * METERS_TO_SOURCE_UNITS;
  const sy = (pose.x ?? 0) * METERS_TO_SOURCE_UNITS;
  const sz = (pose.y ?? 0) * METERS_TO_SOURCE_UNITS;
  for (let i = 0; i < hulls.length; i += 1) {
    const hull = hulls[i];
    const planes = hull?.planes;
    if (!planes?.length) continue;
    let inside = true;
    for (let j = 0; j < planes.length; j += 1) {
      const [nx, ny, nz, d] = planes[j];
      if (nx * sx + ny * sy + nz * sz > d + 1e-3) {
        inside = false;
        break;
      }
    }
    if (inside) return formatCalloutName(hull.name) || String(fallbackName ?? '');
  }
  return String(fallbackName ?? '');
}

const WEAPON_PRICES = Object.freeze({
  'ak-47': 2700,
  m4a4: 3100,
  'm4a1-s': 2900,
  awp: 4750,
  'ssg 08': 1700,
  'desert eagle': 700,
  'r8 revolver': 600,
  p250: 300,
  'five-seven': 500,
  'tec-9': 500,
  'cz75-auto': 500,
  'dual berettas': 300,
  'glock-18': 200,
  'usp-s': 200,
  p2000: 200,
  famas: 2050,
  'galil ar': 1800,
  aug: 3300,
  'sg 553': 3000,
  mp9: 1250,
  'mac-10': 1050,
  'mp7': 1500,
  'mp5-sd': 1500,
  'ump-45': 1200,
  p90: 2350,
  'pp-bizon': 1400,
  'mag-7': 1300,
  nova: 1050,
  xm1014: 2000,
  'sawed-off': 1100,
  m249: 5200,
  negev: 1700,
  'he grenade': 300,
  flashbang: 200,
  'smoke grenade': 300,
  molotov: 400,
  'incendiary grenade': 600,
  'decoy grenade': 50,
});

/** CS:GO competitive kill reward in dollars for a weapon `{ name, category, melee }`. */
export function weaponKillReward(weapon) {
  if (!weapon) return 300;
  if (weapon.melee || weapon.category === 'Melee') return 1500;
  const name = String(weapon.name ?? '').toLowerCase();
  if (name === 'awp') return 100;
  if (weapon.category === 'Shotgun') return 900;
  if (weapon.category === 'SMG') return name === 'p90' ? 300 : 600;
  return 300;
}

/** CS:GO buy price in dollars for a weapon `{ name }`. */
export function weaponBuyPrice(weapon) {
  const name = String(weapon?.name ?? '').trim().toLowerCase();
  return WEAPON_PRICES[name] ?? 0;
}

/** CS:GO competitive round-end cash payout (`$3250` win, `$1400-$3400` loss streak). */
export function roundEndPayout(won, lossStreak = 0) {
  if (won) return 3250;
  return 1400 + Math.min(4, Math.max(0, lossStreak)) * 500;
}

export const SCALEFORM_EQUIP_ICONS = new Set([
  'ak47', 'aug', 'awp', 'bayonet', 'bizon', 'c4', 'cz75a', 'deagle', 'decoy2', 'defuser', 'elite',
  'famas', 'firebomb2', 'fiveseven', 'flashbang2', 'g3sg1', 'galilar', 'glock', 'hegrenade2', 'hkp2000',
  'incgrenade2', 'knife', 'knife_bowie', 'knife_butterfly', 'knife_canis', 'knife_cord', 'knife_css',
  'knife_falchion', 'knife_flip', 'knife_gut', 'knife_gypsy_jackknife', 'knife_karambit',
  'knife_m9_bayonet', 'knife_outdoor', 'knife_push', 'knife_skeleton', 'knife_stiletto',
  'knife_survival_bowie', 'knife_t', 'knife_tactical', 'knife_ursus', 'knife_widowmaker',
  'm249', 'm4a1', 'm4a1_silencer', 'm4a1_silencer_off', 'mac10', 'mag7', 'molotov2', 'mp5sd',
  'mp7', 'mp9', 'negev', 'nova', 'p2000', 'p250', 'p90', 'revolver', 'sawedoff', 'scar20',
  'sg556', 'smokegrenade2', 'ssg08', 'taser', 'tec9', 'ump45', 'usp_silencer', 'usp_silencer_off', 'xm1014',
]);

const KNIFE_ALIASES = [
  ['m9', 'knife_m9_bayonet'],
  ['bayonet', 'bayonet'],
  ['karambit', 'knife_karambit'],
  ['butterfly', 'knife_butterfly'],
  ['bowie', 'knife_survival_bowie'],
  ['flip', 'knife_flip'],
  ['gut', 'knife_gut'],
  ['huntsman', 'knife_tactical'],
  ['shadow', 'knife_push'],
  ['falchion', 'knife_falchion'],
  ['ursus', 'knife_ursus'],
  ['stiletto', 'knife_stiletto'],
  ['talon', 'knife_widowmaker'],
  ['skeleton', 'knife_skeleton'],
  ['nomad', 'knife_outdoor'],
  ['paracord', 'knife_cord'],
  ['survival', 'knife_canis'],
  ['classic knife', 'knife_css'],
  ['navaja', 'knife_gypsy_jackknife'],
];

const EQUIP_ICON_ALIASES = Object.freeze({
  hegrenade: 'hegrenade2',
  flashbang: 'flashbang2',
  smokegrenade: 'smokegrenade2',
  decoy: 'decoy2',
  inferno: 'molotov2',
});

/** Resolve the CS:GO Scaleform `equipment/*.svg` filename ID for a weapon `{ name, fallbackId }`. */
export function scaleformEquipmentIconId(name, fallbackId = 'knife') {
  const lowered = String(name ?? '').trim().toLowerCase();
  for (let i = 0; i < KNIFE_ALIASES.length; i += 1) {
    if (lowered.includes(KNIFE_ALIASES[i][0])) return KNIFE_ALIASES[i][1];
  }
  if (lowered.includes('m4a1-s') || lowered.includes('phantom')) return 'm4a1_silencer';
  if (lowered.includes('m4a4') || lowered.includes('m4a1')) return 'm4a1';
  if (lowered.includes('usp')) return 'usp_silencer';
  if (lowered.includes('glock')) return 'glock';
  if (lowered.includes('p250')) return 'p250';
  if (lowered.includes('dual')) return 'elite';
  if (lowered.includes('ssg') || lowered.includes('scout') || lowered.includes('marshal')) return 'ssg08';
  if (lowered.includes('mag-7')) return 'mag7';
  const mapped = EQUIP_ICON_ALIASES[fallbackId] ?? fallbackId;
  return SCALEFORM_EQUIP_ICONS.has(mapped) ? mapped : null;
}
