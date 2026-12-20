// Counter-Strike 2's death notice ("kill feed"), as the game builds it: Panorama's huddeathnotice.xml / .css, in the
// same pixel sizes at a 1080-pixel-tall screen. This file is the part both renderers share, the live HUD (DOM) and the
// clip export (canvas): geometry, colours, timing, the order of icons and names, and the weapon icons.
//
// A notice is { killer: { name, team }, victim: { name, team }, weapon, headshot, penetrate, noscope, throughSmoke,
// attackerBlind, inAir, suicide, local } with team 'ct' | 't', `weapon` an icon id from `weaponIconId`, and `local`
// 'killer' (the player made the kill: red outline) or 'victim' (the player died: dark red) or null.
import { KILL_FEED_ICONS } from './kill-feed-icons.mjs';

/** huddeathnotice.css, in px at 1080p. Padding and margins read top, right, bottom, left. */
export const NOTICE = Object.freeze({
  top: 72, right: 10, gap: 3,
  padding: Object.freeze([6, 10, 3, 10]),
  radius: 3, border: 2,
  font: 16, killerFont: 15, labelHeight: 20, labelMargin: Object.freeze([0, 2, 2, 2]), labelMaxWidth: 160, shadow: 1,
  iconHeight: 24, iconMargin: Object.freeze([-2, 2, 0, 2]),
  // The in-air mark: `margin-right: -4px; margin-top: -14px` on a middle-aligned icon, which lifts it 7 px.
  inAir: Object.freeze({ marginRight: -4, lift: -7 }),
  colors: Object.freeze({
    ct: '#6f9ce6', t: '#eabe54',
    background: 'rgba(0, 0, 0, 0.627)', victim: 'rgba(99, 6, 6, 0.824)', killer: 'rgba(0, 0, 0, 0.906)', outline: '#e10000',
    shadow: '#000000',
  }),
  worldBlur: 2,
});

/** Stratum2 Bold is Valve's face and is not shipped; Bahnschrift (Windows) is the closest DIN-style match. A machine with Stratum2 installed uses it. */
export const NOTICE_FONT = 'Stratum2, "Stratum2 Bold", Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif';

/** DeathNoticeLifetime 5.0 s, DeathNoticeLocalPlayerLifetimeMod 1.5, DeathNoticeFadeOutTime 1.0 s, `.Available` fade-in 0.2 s. */
export const NOTICE_SECONDS = 5;
export const LOCAL_NOTICE_MULTIPLIER = 1.5;
export const NOTICE_FADE_OUT = 1;
export const NOTICE_FADE_IN = 0.2;
/** How many notices stack on screen; the oldest goes when another arrives. */
export const NOTICE_LIMIT = 6;

export const noticeLifetime = local => NOTICE_SECONDS * (local ? LOCAL_NOTICE_MULTIPLIER : 1);

// CSS `ease-out` is cubic-bezier(0, 0, 0.58, 1).
function easeOut(progress) {
  const x = Math.min(1, Math.max(0, progress));
  let lo = 0;
  let hi = 1;
  let t = x;
  for (let step = 0; step < 24; step += 1) {
    const u = 1 - t;
    const bx = 3 * u * t * t * 0.58 + t * t * t;
    if (bx < x) lo = t; else hi = t;
    t = (lo + hi) / 2;
  }
  const u = 1 - t;
  return 3 * u * t * t + t * t * t;
}

/**
 * How visible a notice is `age` seconds after it appeared: it fades in over 0.2 s, holds for its lifetime
 * (5 s, or 7.5 s when the player is in it), then fades out over a second. 0 once it is gone.
 */
export function noticeOpacity(age, local = false) {
  if (!(age >= 0)) return 0;
  const lifetime = noticeLifetime(local);
  if (age < NOTICE_FADE_IN) return easeOut(age / NOTICE_FADE_IN);
  if (age < lifetime) return 1;
  return age >= lifetime + NOTICE_FADE_OUT ? 0 : 1 - easeOut((age - lifetime) / NOTICE_FADE_OUT);
}

/** Seconds a notice stays in the list: its lifetime plus the fade out. */
export const noticeTotalSeconds = local => noticeLifetime(local) + NOTICE_FADE_OUT;

// ---------------------------------------------------------------------------------------------------------
// Player names. Opponents (and the bots that killed you) are random handles; the player's own name is never one.

const HANDLES = [
  'Vortex', 'n0tion', 'frostbyte', 'krillz', 'Sinister', 'mAgnus', 'tr1ckshot', 'Lunar',
  'Havoc', 'pixel', 'Zephyr', 'rav3n', 'Kestrel', 'stxrm', 'Obsidian', 'jinx',
  'Mirage_', 'ph4ntom', 'Cobalt', 'drift', 'Nyx', 'slyfox', 'Wraith', 'b1tter',
  'Echo', 'Fenrir', 'quasar', 'Lynx', 'ZeroCool', 'molten', 'Atlas', 'rift',
  'Specter', 'kodiak', 'Halcyon', 'v0id', 'Jackal', 'nomad', 'Riot_', 'solaris',
  'Talon', 'whisper', 'Onyx', 'z3ro', 'Maverick', 'cipher', 'Banshee', 'flux',
  'Dagger', 'kyro', 'Tundra', 'rogue', 'Ember', 'blaze', 'Cypher_', 'ghost',
  'Apex', 'smokey', 'Lotus', 'hexx', 'Orbit', 'ricochet', 'Valkyrie', 'tilt',
  'Zenith', 'ashen', 'Marauder', 'nitro', 'Pyro', 'static', 'Reaper', 'k1ng',
  'Falcon', 'sh4de', 'Titan', 'glitch', 'Viper_', 'moonlit', 'Brawler', 'swift',
  'Octane', 'daze', 'Nebula', 'crux', 'Sable', 'ripley', 'Warlock', 'frag',
  'Hydra', 'bishop', 'Inferno_', 'tempo', 'Sentinel', 'quill', 'Rook', 'dusk',
  'Paladin', 'neon', 'Gambit', 'ozone', 'Radiant', 'clutch', 'Bolt', 'ivory',
  'Oracle', 'flicker', 'Saber', 'mosaic', 'Typhoon', 'pulse', 'Corsair', 'axiom',
  'Nightfall', 'bravo', 'Spartan', 'prism', 'Anvil', 'ninja', 'Cinder', 'lotus',
  'Rampage', 'tango', 'Harbinger', 'wisp', 'Zodiac', 'gravel', 'Mythic', 'ranger',
  'Torque', 'sparks', 'Vandal_', 'oasis', 'Kraken', 'lowkey', 'Iron', 'vesper',
  'Tempest', 'halo', 'Basilisk', 'nimbus', 'Raptor', 'sonic', 'Cascade', 'trace',
  'Jester', 'bounty', 'Phoenix_', 'ricky', 'Mantis', 'echoes', 'Goliath', 'dash',
  'Argon', 'lucky', 'Condor', 'nacho', 'Tarantula', 'pogo', 'Bandit_', 'grim',
  'Ironside', 'mochi', 'Cobra', 'peaches', 'Gunner', 'sleet', 'Stallion', 'tofu',
  'Hunter', 'razor', 'Bruiser', 'sundown', 'Lancer', 'butter', 'Rhino', 'scout',
  'Vector_', 'jolt', 'Cadet', 'rumble',
];
// Steam-style personas: made up in the way people name their accounts (plain words, jokes, leetspeak, gun and
// map talk), so the feed reads like a public server without naming anyone.
const PERSONAS = [
  'big chungus', 'doinkdoink', 'xX_sn1per_Xx', 'ttv/ferret', 'certified hood classic', 'moms credit card',
  'just a chill guy', '1tap merchant', 'silver forever', 'dad gamer 43', 'awp or nothing', 'kebab',
  'Sir Peeksalot', 'skins > aim', 'no mic sorry', 'eco round', 'smurfing again', 'boost me pls',
  'unranked andy', 'fps_dips', 'polish jerry', 'baguette', 'Mr. Wallbang', 'nade stack',
  'grandmas glock', 'retake king', 'tilted tuesday', 'lurk lord', 'ninja defuse', 'baiter',
  'clutch or kick', 'hold w', 'deagle diva', 'spray n pray', 'flashbang fred', 'smoke criminal',
  'the entry frag', 'molly mayhem', 'rush b cyka', 'csgo veteran', 'boomer aim', 'tap tap tap',
  'one deag', 'kobe', 'pls no kick', 'i carry', 'ez4me', 'wifi warrior', 'ping 240',
  'lag compensator', 'bunny hopper', 'strafe god', 'jumpthrow', 'bhop andy', 'surf daddy',
  'rat main', 'vent peeker', 'plant on me', 'save gun', 'force buy', 'full eco', 'drop me awp',
  'stack a', 'b site only', 'mid to b', 'long doors', 'catwalk', 'banana enjoyer', 'ivy rat',
  'heaven sniper', 'boost hell', 'one way smoke', 'popflash', 'counterstrafe', 'tagged',
  'crosshair placement', 'prefire', 'wide peek', 'jiggle peek', 'shoulder peek', 'off angle',
  'xd', 'lol', 'gg wp', 'gl hf', 'nt', 'ns', 'wp', 'ff', 'brb', 'afk', 'ggez', 'ty',
  'kevin', 'steve from accounting', 'gary', 'big mike', 'lil timmy', 'uncle bob', 'tommy',
  'dmitri', 'sasha', 'vova', 'igor', 'pavel', 'alexei', 'kuba', 'mateusz', 'jonas', 'lukas',
  'felix', 'emil', 'oskar', 'henrik', 'mads', 'rasmus', 'tobias', 'jesper', 'mikkel', 'pierre',
  'theo', 'lucas_fr', 'diego', 'pablo', 'mateo', 'joao', 'gabriel', 'rafael', 'thiago',
  'kenji', 'haruto', 'minjun', 'jiho', 'wei', 'chen', 'arjun', 'rohan', 'ahmed', 'omar',
  'yusuf', 'emre', 'kaan', 'burak', 'nikola', 'luka', 'marko', 'stefan', 'andrei', 'bogdan',
  'pepega', 'kekw', 'monkaS', 'copium', 'sadge', 'pog', 'catJAM', 'peepoHappy', 'omegalul',
  'shrek', 'donkey', 'sigma', 'goblin', 'gremlin', 'potato', 'toaster', 'microwave',
  'fridge', 'lamp', 'chair', 'carrot', 'pickle', 'noodle', 'dumpling', 'burrito', 'taco',
  'nugget', 'waffle', 'pancake', 'muffin', 'cookie', 'brownie', 'donut', 'bagel', 'pretzel',
  'mango', 'kiwi', 'banana', 'coconut', 'avocado', 'cabbage', 'onion', 'garlic', 'pepper',
  'xX_Dark_Xx', 'xXProSniperXx', 'x_Shadow_x', 'NoScope420', 'HeadHunter99', 'Killer2007',
  'Sniper_Elite', 'DeathStrike', 'BlackOps', 'DarkKnight', 'SilentKiller', 'NightHawk',
  'ShadowWolf', 'IceCold', 'FireStorm', 'ThunderBolt', 'StormBreaker', 'BloodHound',
  'GhostRider', 'SoulReaper', 'DeathAngel', 'DemonSlayer', 'DragonSlayer', 'WolfPack',
  'LoneWolf', 'AlphaWolf', 'RedDragon', 'BlueFalcon', 'GreenArrow', 'WhiteTiger',
  'BlackPanther', 'GoldenEagle', 'SilverFox', 'IronFist', 'SteelHeart', 'StoneCold',
  'm0nkey', 'b0ss', 'h4ck3r', 'n00b', 'pwn3d', 'r3kt', 'l33t', 'sk1ll', '4im', 'h3adsh0t',
  'cl4p', 'fr4g', 'w4llh4ck', 'sp1nb0t', '1337', 'g0d', 'n1ce', 'w33b', 'b0t', 'sm0ke',
  'old man jenkins', 'wife said 1 more', 'gf is calling', 'mom says bed', 'homework later',
  'school tomorrow', 'night shift', 'work at 6', 'insomnia', 'caffeine', 'energy drink',
  'monster', 'redbull', 'coffee', 'tea time', 'milk', 'juice', 'soda', 'water bottle',
  'Swedish Chef', 'Danish Pastry', 'Finnish Line', 'Polish Cow', 'French Toast', 'German Engineering',
  'Brazilian Ping', 'Russian Roulette', 'Aussie Mate', 'Kiwi Bird', 'Canadian Sorry', 'Texas Toast',
  'bot jeff', 'not a bot', 'definitely human', 'real player', 'trust me', 'vac proof',
  'overwatch victim', 'reported', 'prime', 'non prime', 'fresh account', 'level 1',
  'global elite', 'supreme', 'legendary eagle', 'gold nova', 'silver 2', 'faceit 10',
  'premier 20k', 'premier 5k', 'wingman king', 'deathmatch hero', 'casual enjoyer', 'arms race',
  'hostage rescuer', 'bomb carrier', 'defuse kit', 'zeus x27', 'negev spray', 'nova god',
  'scout jumper', 'r8 revolver', 'p90 rush', 'mac10 abuser', 'sawed off', 'mag7',
  'tec9 spam', 'cz auto', 'five seven', 'dual berettas', 'p250 eco', 'usp tap',
  'krieg', 'aug scope', 'famas burst', 'galil', 'm249', 'xm1014', 'mp9', 'mp7', 'ump',
  'bizon', 'ssg08', 'scar20', 'g3sg1', 'kukri', 'karambit', 'butterfly', 'bayonet', 'huntsman',
];
const PLAYER_NAMES = Object.freeze([...new Map([...HANDLES, ...PERSONAS].map(name => [name.toLowerCase(), name])).values()]);

/** 32-bit string hash (FNV-1a). */
function hashSeed(text) {
  let hash = 2166136261;
  for (const char of String(text)) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function seededRandom(seed) {
  let state = hashSeed(seed) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A stable name for each player index: `book(0)`, `book(1)`, ... are different handles, in an order set by `seed`,
 * and none of them is in `avoid` (the player's own name, whatever its case). The same seed always gives the same book.
 */
export function createNameBook(seed, avoid = []) {
  const taken = new Set(avoid.map(name => String(name ?? '').trim().toLowerCase()).filter(Boolean));
  const pool = PLAYER_NAMES.filter(name => !taken.has(name.toLowerCase()));
  const random = seededRandom(`names:${seed}`);
  for (let index = pool.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [pool[index], pool[swap]] = [pool[swap], pool[index]];
  }
  return index => {
    const slot = ((Math.trunc(index) % 4096) + 4096) % 4096;
    const lap = Math.floor(slot / pool.length);
    return lap ? `${pool[slot % pool.length]}${lap + 1}` : pool[slot];
  };
}

const takeBooks = new WeakMap();
/** A name seed that belongs to one take, so its feed reads the same every time it is previewed or rendered. */
export function takeNameSeed(replay) {
  const first = replay?.frames?.[0];
  return [replay?.mapId, replay?.checkpointId ?? '', replay?.frames?.length ?? 0, replay?.tickRate ?? 0,
    first ? [first.x, first.y, first.z].map(value => Math.round((value ?? 0) * 100)).join(',') : ''].join('|');
}

/** The name book for a take, kept per (take, player name). */
export function takeNameBook(replay, ownName) {
  if (!replay || typeof replay !== 'object') return createNameBook('take', [ownName]);
  let books = takeBooks.get(replay);
  if (!books) { books = new Map(); takeBooks.set(replay, books); }
  const key = String(ownName ?? '').trim().toLowerCase();
  if (!books.has(key)) books.set(key, createNameBook(takeNameSeed(replay), [ownName]));
  return books.get(key);
}

// ---------------------------------------------------------------------------------------------------------
// Weapon icons: Counter-Strike 2's own `panorama/images/icons/equipment` art, by the name the app gives the weapon.

const WEAPON_ICONS = Object.freeze({
  'ak-47': 'ak47', 'glock-18': 'glock', 'usp-s': 'usp_silencer', 'p250': 'p250', 'awp': 'awp', 'desert eagle': 'deagle',
  'five-seven': 'fiveseven', 'tec-9': 'tec9', 'cz75-auto': 'cz75a', 'p2000': 'hkp2000', 'r8 revolver': 'revolver',
  'karambit': 'knife_karambit', 'm9 bayonet': 'knife_m9_bayonet', 'butterfly knife': 'knife_butterfly',
  't default knife': 'knife_t', 'ct default knife': 'knife',
  'he grenade': 'hegrenade', 'flashbang': 'flashbang', 'smoke grenade': 'smokegrenade', 'decoy grenade': 'decoy',
  'molotov': 'inferno', 'incendiary grenade': 'inferno',
  // The other game's guns get the Counter-Strike gun that does the same job.
  vandal: 'ak47', phantom: 'm4a1', sheriff: 'revolver', classic: 'glock', ghost: 'usp_silencer', frenzy: 'cz75a',
  shorty: 'sawedoff', bulldog: 'famas', guardian: 'scar20', marshal: 'ssg08', ares: 'm249', warden: 'aug',
  bandit: 'fiveseven', stinger: 'mp7', spectre: 'mp5sd', bucky: 'nova', judge: 'xm1014', outlaw: 'awp', odin: 'negev',
  operator: 'awp', 'kestrel bolt': 'ssg08',
});
const CATEGORY_ICONS = Object.freeze({
  Rifle: 'ak47', Pistol: 'glock', SMG: 'mp9', Shotgun: 'nova', Sniper: 'awp', Heavy: 'm249', Melee: 'knife', Grenade: 'hegrenade',
});

/** The equipment icon id for a weapon `{ name, category }`; always one that exists in the icon set. */
export function weaponIconId({ name = '', category = '' } = {}) {
  const key = String(name).trim().toLowerCase();
  let id = WEAPON_ICONS[key];
  if (!id && category === 'Melee') id = key.includes('karambit') ? 'knife_karambit' : key.includes('butterfly') ? 'knife_butterfly' : 'knife';
  id ??= CATEGORY_ICONS[category] ?? 'knife';
  return KILL_FEED_ICONS[id] ? id : 'knife';
}

const iconUrls = new Map();
/** A data: URL for an icon, for <img> and canvas drawing. Null for an id that is not in the set. */
export function noticeIconUrl(id) {
  const icon = KILL_FEED_ICONS[id];
  if (!icon) return null;
  if (!iconUrls.has(id)) iconUrls.set(id, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(icon.svg)}`);
  return iconUrls.get(id);
}

/** An icon's width at the notice's 24 px height, in 1080p px. */
export function noticeIconWidth(id) {
  const icon = KILL_FEED_ICONS[id];
  return icon ? icon.width * NOTICE.iconHeight / icon.height : 0;
}

/**
 * What a notice shows, left to right, in the order of Panorama's snippet: [blind mark] killer [in-air mark] weapon
 * [no-scope] [through-smoke] [wallbang] [headshot] [suicide mark] victim. Icons are { kind: 'icon', id, ... } and names
 * { kind: 'name', text, team, killer }.
 */
export function noticeParts(notice) {
  const parts = [];
  const icon = (id, extra) => { if (KILL_FEED_ICONS[id]) parts.push({ kind: 'icon', id, ...extra }); };
  if (notice.attackerBlind) icon('blind_kill');
  if (!notice.suicide) parts.push({ kind: 'name', text: notice.killer.name, team: notice.killer.team, killer: true });
  if (notice.inAir) icon('inairkill', { marginRight: NOTICE.inAir.marginRight, lift: NOTICE.inAir.lift });
  if (!notice.suicide) icon(notice.weapon);
  if (notice.noscope) icon('noscope');
  if (notice.throughSmoke) icon('smoke_kill');
  if (notice.penetrate) icon('penetrate');
  if (notice.headshot) icon('icon_headshot');
  if (notice.suicide) icon('icon_suicide');
  parts.push({ kind: 'name', text: notice.victim.name, team: notice.victim.team, killer: false });
  return parts;
}

/** Name label font in px: 16, or 15 black-weight with 0.5 px letter spacing when the player made the kill. */
export const labelFont = local => (local === 'killer' ? NOTICE.killerFont : NOTICE.font);
