// The app's side of the CS2 guns: scope zoom and mouse speed, going back into the scope after a bolt, the crosshair that opens
// with the gun's error, and the gunplay settings as the match reads them. The rules themselves are in match.mjs.
import { infiniteAmmoEnabled, usesScope, WEAPONS } from './match.mjs';
import { CS2_WEAPON_DATA } from './cs2-weapon-data.mjs';

const VIEW_TAN = 0.75; // half the picture's height at distance 1 in the game's 90 degree view

/** The FOV of a CS2 scope at a zoom level, 0 without one (Valorant scopes magnify the picture instead). */
export const scopeFov = (slot, level) => (level > 0 && WEAPONS[slot]?.zoomFov?.[level - 1]) || 0;

/** How much bigger a scope draws the world than the plain view. */
export function scopeMagnification(slot, level) {
  const fov = scopeFov(slot, level);
  return fov ? 1 / Math.tan(fov * Math.PI / 360) : WEAPONS[slot]?.zoom?.[level - 1] ?? 1;
}

/** Mouse speed in a scope against the plain view. CS2 slows it by FOV over 90, times its zoom sensitivity ratio. */
export function scopeSensitivity(slot, level, ratio = 1) {
  const fov = scopeFov(slot, level);
  return fov ? fov / 90 * ratio : 1 / (WEAPONS[slot]?.zoom?.[level - 1] ?? 1);
}

/** Whether a weapon has no crosshair until it is scoped: snipers. A CS2 rifle with a scope (AUG, SG 553) keeps its own. */
export const scopeOnlyAim = slot => usesScope(slot) && (!WEAPONS[slot].cs2 || WEAPONS[slot].category === 'Sniper');

/** The AWP and SSG 08 drop their scope for the bolt and raise it again once they can fire. */
export function createScopeResume() {
  let level = 0, slot = -1;
  return {
    clear() { level = 0; },
    /** A shot that dropped the scope from `scopeLevel`. */
    dropped(weapon, scopeLevel) { if (WEAPONS[weapon]?.cs2) { level = scopeLevel; slot = weapon; } },
    /** The level to go back to on this tick, else 0. Another weapon, a reload, an empty magazine or death forgets it. */
    due(loadout) {
      if (!level) return 0;
      const gun = loadout.inventory[loadout.weapon];
      if (loadout.weapon !== slot || loadout.reloading || loadout.health <= 0 || (gun.ammo <= 0 && !infiniteAmmoEnabled())) return level = 0;
      if (loadout.tick + 1 < gun.ready) return 0;
      const back = level;
      level = 0;
      return back;
    },
  };
}

/**
 * How far the gun's present error reaches past its error when standing still, in pixels of a picture `height` high: how much a
 * dynamic crosshair opens. Undefined for a weapon without CS2 numbers.
 */
export function crosshairBloom(loadout, height) {
  const { accuracy, mode } = loadout;
  const data = accuracy && CS2_WEAPON_DATA[accuracy.name];
  return data ? Math.max(0, accuracy.value - data.stand[mode]) * height / 2 / VIEW_TAN : undefined;
}

const ALT_FIRE_TEXT = { burst: ['Semi-automatic', 'Burst fire'], silencer: ['Silencer on', 'Silencer off'] };
/** What to tell the player when right click changed the gun this tick, or null. */
export const altFireText = loadout => loadout.altToggled
  ? ALT_FIRE_TEXT[loadout.altToggled][Number(loadout.inventory[loadout.weapon].altFire)] : null;

/**
 * The match options that come from the gunplay settings, in one reused object. Every new loadout gets its own seed, so no two
 * sessions fire the same bullets; a take keeps where they went.
 */
export function createGunplayOptions(prefs, hitboxPose) {
  let current = null;
  const options = { accuracy: 'cs2', penetration: 'all', shotSeed: 0, hitboxPose };
  return loadout => {
    if (loadout !== current) { current = loadout; options.shotSeed = Math.floor(Math.random() * 2 ** 32); }
    options.accuracy = prefs.shotAccuracy;
    options.penetration = prefs.csWalls;
    return options;
  };
}
