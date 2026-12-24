// The white icons of the kill feed and the weapon lists. Counter-Strike 2's own come from the game files of this computer
// (assets/kill-feed/icons.json, written by tools/cs2/export-kill-feed-icons.mjs). Without them, and until they are read, the plain
// drawings below stand in: one per kind of weapon and one per mark, made for this project.

const FILE = 'assets/kill-feed/icons.json';

const drawing = (width, shapes) => Object.freeze({ width, height: 32,
  svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 32" fill="#fff" stroke="none">${shapes}</svg>` });
const ring = '<circle cx="16" cy="16" r="11" fill="none" stroke="#fff" stroke-width="3"/>';

/** name -> { width, height, svg }, drawn 24 px tall in the kill feed. */
export const PLAIN_ICONS = Object.freeze({
  rifle: drawing(90, '<path d="M2 11h15l6-2h36l3 2h12V8h3v3h11v3H64v3H48l5 12h-8l-6-12h-6l-4 9h-7l3-9h-5L4 22H2z"/>'),
  sniper: drawing(108, '<path d="M2 14h18l6-2h12v-2h-4V5h24v5h-4v2h16v2h36v3H68v3H50l3 8h-7l-4-8h-9l-4 7h-7l3-7h-6L4 25H2z"/>'),
  smg: drawing(66, '<path d="M2 10h8v3h6l3-4h32v3h13v3H51v4H36l2 11h-8l-3-11h-4l-3 8h-7l3-9H6v5H2z"/>'),
  shotgun: drawing(96, '<path d="M2 14l18-2 6-2h68v3H76v5H48v-3H34l-3 5h-7l1-3-19 8H2z"/>'),
  heavy: drawing(98, '<path d="M2 11h16l5-3h30l2 2h22V7h3v3h16v3H76l8 14h-4l-9-14H58v3h-4v12H38V16h-5l-3 9h-7l2-9h-7L5 22H2z"/>'),
  pistol: drawing(44, '<path d="M4 7h36v8H24l-1 5h-6l-3 9H4l4-14H4z"/>'),
  knife: drawing(76, '<path d="M2 17l22-3 1-4h3l1 3h32q9 0 13 3-14 6-30 6H29l-1 3h-3l-1-3-20 3q-3-4-2-8z"/>'),
  grenade: drawing(26, '<path d="M9 2h9l6 9-2 1-5-6v3q7 3 7 11 0 10-11 10T2 20q0-8 7-11z"/>'),
  bomb: drawing(32, '<path d="M4 8h24v18H4zm4 4v5h9v-5zm12 0v2h4v-2zm0 4v2h4v-2zM8 20v2h16v-2z" fill-rule="evenodd"/>'),
  headshot: drawing(32, `${ring}<path d="M14.5 1h3v8h-3zm0 22h3v8h-3zM1 14.5h8v3H1zm22 0h8v3h-8z"/><circle cx="16" cy="16" r="3"/>`),
  wallbang: drawing(32, '<path d="M13 3h6v8h-6zm0 18h6v8h-6zM2 14h18V9l10 7-10 7v-5H2z"/>'),
  noscope: drawing(32, `${ring}<path d="M5 25L25 5l2 2L7 27z"/>`),
  smoke: drawing(32, '<circle cx="10" cy="19" r="7"/><circle cx="18" cy="13" r="8"/><circle cx="24" cy="20" r="6"/><path d="M10 20h14v6H10z"/>'),
  blind: drawing(32, '<path d="M2 16q14-17 28 0-14 17-28 0zm14-6a6 6 0 100 12 6 6 0 000-12z" fill-rule="evenodd"/><path d="M5 27L27 3l2 2L7 29z"/>'),
  air: drawing(32, '<path d="M16 4l11 11h-7v6h-8v-6H5zM8 25h16v3H8z"/>'),
  self: drawing(32, '<path d="M7 4l9 9 9-9 3 3-9 9 9 9-3 3-9-9-9 9-3-3 9-9-9-9z"/>'),
  mark: drawing(32, '<path d="M16 3l4 9 9 1-7 6 2 10-8-5-8 5 2-10-7-6 9-1z"/>'),
});

/** Every icon the game's death notices use, by the plain drawing that stands in for it. */
const KINDS = {
  rifle: 'ak47 aug famas galilar m4a1 m4a1_silencer sg556', sniper: 'awp g3sg1 scar20 ssg08',
  smg: 'bizon mac10 mp5sd mp7 mp9 p90 ump45', shotgun: 'mag7 nova sawedoff xm1014', heavy: 'm249 negev',
  pistol: 'cz75a deagle elite fiveseven glock hkp2000 p250 revolver taser tec9 usp_silencer',
  knife: 'bayonet knife knife_butterfly knife_falchion knife_flip knife_gut knife_karambit knife_m9_bayonet knife_push knife_survival_bowie knife_t knife_tactical knife_ursus',
  grenade: 'decoy flashbang flashbang_assist hegrenade inferno smokegrenade', bomb: 'c4 planted_c4',
  headshot: 'icon_headshot', wallbang: 'penetrate', noscope: 'noscope', smoke: 'smoke_kill', blind: 'blind_kill', air: 'inairkill',
  self: 'icon_suicide', mark: 'domination revenge world',
};
const kindOf = new Map(Object.entries(KINDS).flatMap(([kind, ids]) => ids.split(' ').map(id => [id, kind])));
export const NOTICE_ICON_IDS = Object.freeze([...kindOf.keys()]);

let icons = {};
const usable = icon => icon?.width > 0 && icon.height > 0 && typeof icon.svg === 'string' && icon.svg.startsWith('<svg');

/** The icon { width, height, svg } for an id of the game, or null when there is no such icon. */
export const noticeIcon = id => icons[id] ?? PLAIN_ICONS[kindOf.get(id)] ?? null;
/** A data: URL of an icon, for <img> and canvas. */
export const iconUrl = icon => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(icon.svg)}`;

/** Takes the game's own icons from `table`; whatever is missing or damaged in it keeps its plain drawing. */
export function useNoticeIcons(table) {
  icons = Object.fromEntries(Object.entries(table && typeof table === 'object' ? table : {}).filter(([id, icon]) => kindOf.has(id) && usable(icon)));
  return Object.keys(icons).length;
}

/** Reads the game's icons. Resolves to true when they are there; never rejects. */
export async function loadNoticeIcons(read = globalThis.fetch) {
  try {
    const response = await read(FILE);
    return response.ok ? useNoticeIcons(await response.json()) > 0 : false;
  } catch { return false; }
}

/** The plain drawing for a picture of the game: `file` is its name in the game's equipment icons ("hegrenade2", "knife_canis"). */
export function plainIcon(file) {
  const id = String(file).replace(/2$/, ''), known = kindOf.get(id);
  if (known) return PLAIN_ICONS[known];
  if (/^knife/.test(id)) return PLAIN_ICONS.knife;
  if (/^m4a1/.test(id)) return PLAIN_ICONS.rifle;
  if (/^(?:usp|p2000)/.test(id)) return PLAIN_ICONS.pistol;
  return PLAIN_ICONS[/^(?:molotov|incgrenade|firebomb)/.test(id) ? 'grenade' : id === 'kill_pip_default' ? 'headshot' : 'mark'];
}

/**
 * Where a weapon picture of the game is missing on this computer, its plain drawing takes the picture's place. One listener on the
 * document covers every list and HUD. `weaponId(slot)` names the weapon of an armory slot.
 */
export function standInForMissingIcons(root, weaponId) {
  root.addEventListener('error', event => {
    const found = /\/assets\/(?:(weapon-icons)|scaleform\/(?:equipment|ui))\/([\w-]+)\.svg$/.exec(event.target?.src ?? '');
    if (!found) return;
    // The list's own handler for a picture that failed would take the image away.
    event.stopPropagation();
    event.target.src = iconUrl(plainIcon(found[1] ? weaponId(Number(found[2])) : found[2]));
  }, true);
}
