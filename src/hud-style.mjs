// The HUD styles, in the order the H key steps through them, and which one a saved profile has.

export const HUD_STYLES = Object.freeze(['csgo', 'indicators', 'valorant', 'clean']);
export const DEFAULT_HUD_STYLE = 'csgo';

/** The choices a film with the player's HUD is drawn by, by their names in settings-model.mjs. */
export const HUD_LOOK_PREFS = Object.freeze(['indShowTech', 'indShowSpeed', 'indShowTakeoff', 'indShowSparkline', 'indShowKeys', 'indShowJumpstats', 'valShowMinimap']);

/** The HUD as it is chosen now, for a film that may be rendered later: { style, color, alpha, plain, prefs }. */
export const hudLook = (style, prefs, plain) => ({ style, color: prefs.csgoHudColor, alpha: prefs.csgoHudAlpha, plain,
  prefs: Object.fromEntries(HUD_LOOK_PREFS.map(name => [name, prefs[name] === true])) });
/** The same from a stored file, or undefined when it is not one: the film then goes by what is chosen when it is rendered. */
export function cleanHudLook(from) {
  if (!from || !HUD_STYLES.includes(from.style) || !/^#[0-9a-f]{6}$/i.test(from.color) || !(from.alpha >= 0 && from.alpha <= 1) || !from.prefs || typeof from.prefs !== 'object') return undefined;
  return hudLook(from.style, { ...from.prefs, csgoHudColor: from.color, csgoHudAlpha: from.alpha }, from.plain === true);
}

/** The style a saved profile asks for. A valid choice is always kept; anything else gets the default. */
export function savedHudStyle(value) {
  if (HUD_STYLES.includes(value)) return value;
  // The clean HUD's first name.
  return value === 'minimal' ? 'clean' : DEFAULT_HUD_STYLE;
}
