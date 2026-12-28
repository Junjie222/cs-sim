// Which game's choices the menus offer. The page itself only holds what every player has; what belongs to Valorant is added when a
// prepared Valorant map is on this computer, and taken away again without one. A saved Valorant choice is never overwritten: it
// rests until the pack is there again.

import { DEFAULT_HUD_STYLE, HUD_STYLES } from './hud-style.mjs';
import { isCounterStrikeMap } from './viewmodel-motion.mjs';

// Legacy packs can still be read for old takes, but never populate the cs-sim lobby.
export const lobbyMaps = maps => maps.filter(row => row.external);

export const DEFAULT_MOVEMENT = 'csgo-kz';

/** Whether one of the catalogue's maps that are installed is a Valorant one. */
export const hasValorantMaps = (maps, installed) => maps.some(row => !row.external && installed.has(row.id));

/** The maps to list: the Counter-Strike ones, and all others once one of those is installed. */
export const offeredMaps = (maps, installed) => hasValorantMaps(maps, installed) ? maps : maps.filter(row => row.external);

/** The HUD styles the H key steps through. */
export const offeredHudStyles = valorant => HUD_STYLES.filter(style => valorant || style !== 'valorant');
/** The HUD style to show for a saved one. */
export const hudStyleFor = (saved, valorant) => offeredHudStyles(valorant).includes(saved) ? saved : DEFAULT_HUD_STYLE;
/** The movement preset to play with for a saved one. */
export const movementFor = (saved, valorant) => saved === 'valorant' && !valorant ? DEFAULT_MOVEMENT : saved;

/**
 * Whether the pack of `course` can draw somebody of `side` ('t' or 'ct'). `valorantPlayers` says whether the prepared Valorant pack
 * holds players: false when it was read and does not, null while nobody asked.
 */
export const hasPlayers = (course, side, valorantPlayers) => isCounterStrikeMap(course) ? Boolean(course.teamModels?.has(side)) : valorantPlayers !== false;

/** The Valorant entries of the menus: the select or button strip they go into, and the entry they stand before. */
export const VALORANT_CHOICES = Object.freeze([
  { menu: '#lobby-physics', text: 'Valorant Authentic' },
  { menu: '#lobby-hud-style', text: 'Valorant match', before: '[value="clean"]' },
  { menu: '#hud-style', text: 'Valorant match', before: '[value="clean"]' },
  { menu: '#physics-presets', text: 'Valorant', button: 'physicsPreset' },
  { menu: '#viewmodel-presets', text: 'Valorant', button: 'vmPreset', before: '[data-vm-preset="cs-couch"]' },
].map(Object.freeze));

/** Puts the Valorant entries into the menus of `root`, or takes them out. `press(kind, value)` runs for a preset button. */
export function offerValorant(root, shown, press) {
  for (const { menu, text, before, button } of VALORANT_CHOICES) {
    const list = root.querySelector(menu);
    const there = list.querySelector('[data-game="valorant"]');
    if (!shown) { there?.remove(); continue; }
    if (there) continue;
    const entry = root.createElement(button ? 'button' : 'option');
    entry.textContent = text;
    entry.dataset.game = 'valorant';
    if (button) {
      entry.type = 'button';
      entry.dataset[button] = 'valorant';
      if (button === 'physicsPreset') entry.setAttribute('aria-pressed', 'false');
      entry.onclick = () => press(button, 'valorant');
    } else entry.value = 'valorant';
    list.insertBefore(entry, before ? list.querySelector(before) : null);
  }
}
