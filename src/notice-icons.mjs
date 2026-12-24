// The white icons of the kill feed and the weapon lists. They come from the Counter-Strike 2 files of this computer
// (assets/kill-feed/icons.json, written by tools/cs2/export-kill-feed-icons.mjs). A weapon whose icon is not there has none: it is
// shown by its name. The marks (headshot, through a wall, ...) have a plain sign of this project until the game's own are read.

const FILE = 'assets/kill-feed/icons.json';

const drawing = (width, shapes) => Object.freeze({ width, height: 32,
  svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 32" fill="#fff" stroke="none">${shapes}</svg>` });
const ring = '<circle cx="16" cy="16" r="11" fill="none" stroke="#fff" stroke-width="3"/>';

/** The signs of the marks: name -> { width, height, svg }, drawn 24 px tall in the kill feed. */
export const PLAIN_MARKS = Object.freeze({
  headshot: drawing(32, `${ring}<path d="M14.5 1h3v8h-3zm0 22h3v8h-3zM1 14.5h8v3H1zm22 0h8v3h-8z"/><circle cx="16" cy="16" r="3"/>`),
  wallbang: drawing(32, '<path d="M13 3h6v8h-6zm0 18h6v8h-6zM2 14h18V9l10 7-10 7v-5H2z"/>'),
  noscope: drawing(32, `${ring}<path d="M5 25L25 5l2 2L7 27z"/>`),
  smoke: drawing(32, '<circle cx="10" cy="19" r="7"/><circle cx="18" cy="13" r="8"/><circle cx="24" cy="20" r="6"/><path d="M10 20h14v6H10z"/>'),
  blind: drawing(32, '<path d="M2 16q14-17 28 0-14 17-28 0zm14-6a6 6 0 100 12 6 6 0 000-12z" fill-rule="evenodd"/><path d="M5 27L27 3l2 2L7 29z"/>'),
  air: drawing(32, '<path d="M16 4l11 11h-7v6h-8v-6H5zM8 25h16v3H8z"/>'),
  self: drawing(32, '<path d="M7 4l9 9 9-9 3 3-9 9 9 9-3 3-9-9-9 9-3-3 9-9-9-9z"/>'),
  mark: drawing(32, '<path d="M16 3l4 9 9 1-7 6 2 10-8-5-8 5 2-10-7-6 9-1z"/>'),
});

/** The weapons a death notice can show. */
const WEAPONS = new Set((
  'ak47 aug famas galilar m4a1 m4a1_silencer sg556 awp g3sg1 scar20 ssg08 bizon mac10 mp5sd mp7 mp9 p90 ump45 mag7 nova sawedoff xm1014 ' +
  'm249 negev cz75a deagle elite fiveseven glock hkp2000 p250 revolver taser tec9 usp_silencer ' +
  'bayonet knife knife_butterfly knife_canis knife_cord knife_css knife_falchion knife_flip knife_gut knife_gypsy_jackknife knife_karambit ' +
  'knife_kukri knife_m9_bayonet knife_outdoor knife_push knife_skeleton knife_stiletto knife_survival_bowie knife_t knife_tactical ' +
  'knife_ursus knife_widowmaker decoy flashbang flashbang_assist hegrenade inferno smokegrenade c4 planted_c4').split(' '));
/** The marks around a weapon, by their plain sign. */
const MARKS = {
  headshot: 'icon_headshot', wallbang: 'penetrate', noscope: 'noscope', smoke: 'smoke_kill', blind: 'blind_kill', air: 'inairkill',
  self: 'icon_suicide', mark: 'domination revenge world',
};
const markOf = new Map(Object.entries(MARKS).flatMap(([mark, ids]) => ids.split(' ').map(id => [id, mark])));
export const NOTICE_ICON_IDS = Object.freeze([...WEAPONS, ...markOf.keys()]);

let icons = {};
const usable = icon => icon?.width > 0 && icon.height > 0 && typeof icon.svg === 'string' && icon.svg.startsWith('<svg');

/** The icon { width, height, svg } for an id of the game, or null when it is not on this computer. */
export const noticeIcon = id => icons[id] ?? PLAIN_MARKS[markOf.get(id)] ?? null;
/** A data: URL of an icon, for <img> and canvas. */
export const iconUrl = icon => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(icon.svg)}`;

/** Takes the game's own icons from `table`; whatever is missing or damaged in it stays without one, and a mark keeps its plain sign. */
export function useNoticeIcons(table) {
  icons = Object.fromEntries(Object.entries(table && typeof table === 'object' ? table : {}).filter(([id, icon]) => (WEAPONS.has(id) || markOf.has(id)) && usable(icon)));
  return Object.keys(icons).length;
}

/** Reads the game's icons. Resolves to true when they are there; never rejects. */
export async function loadNoticeIcons(read = globalThis.fetch) {
  try {
    const response = await read(FILE);
    return response.ok ? useNoticeIcons(await response.json()) > 0 : false;
  } catch { return false; }
}
