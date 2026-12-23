// The HUD styles, in the order the H key steps through them, and which one a saved profile has.

export const HUD_STYLES = Object.freeze(['csgo', 'indicators', 'valorant', 'clean']);
export const DEFAULT_HUD_STYLE = 'csgo';

/** The style a saved profile asks for. A valid choice is always kept; anything else gets the default. */
export function savedHudStyle(value) {
  if (HUD_STYLES.includes(value)) return value;
  // The clean HUD's first name.
  return value === 'minimal' ? 'clean' : DEFAULT_HUD_STYLE;
}
