// The armory specs of the Counter-Strike 2 weapons, read from the generated weapon table (cs2-weapon-data.mjs). The catalog keeps
// only what the table cannot know: slots, categories and Strafe's own handling times.
import { CS2_WEAPON_DATA } from './cs2-weapon-data.mjs';
import { CS2_KNIFE } from './cs2-damage.mjs';
import { SOURCE_UNITS_PER_METER as U } from './movement.mjs';

// These load shell by shell, so the table's time is one shell; the installed reload clip gives the whole reload.
const TUBE_RELOADS = new Set(['Nova', 'XM1014', 'Sawed-Off']);
// Magnification against the 90 degree view, for code that reads `zoom` rather than the scope's own FOV.
const magnification = fov => Number((0.75 / Math.tan(fov * Math.PI / 360)).toFixed(2));

/** The spec fields of a CS2 weapon: `handling` supplies equip, reload and older zoom steps where Strafe has its own. */
export function cs2Spec(name, handling = {}) {
  const data = CS2_WEAPON_DATA[name];
  if (!data) throw new Error(`No CS2 numbers for ${name}.`);
  return {
    cs2: name,
    damage: data.damage,
    headDamage: Math.round(data.damage * data.headshot),
    stomachDamage: Math.floor(data.damage * 1.25),
    legDamage: Math.floor(data.damage * 0.75),
    armorRatio: data.armorRatio,
    range: data.range / U,
    interval: data.cycle[0],
    magazine: data.magazine,
    reserve: data.reserve,
    reload: TUBE_RELOADS.has(name) && handling.reload ? handling.reload : data.reload,
    equip: handling.equip ?? Math.min(0.75, handling.ready ?? data.deploy),
    ready: data.deploy,
    automatic: data.automatic,
    ...(data.pellets > 1 && { pellets: data.pellets, spread: data.spread[0] }),
    ...(data.zoomFov.length > 0 && {
      zoom: data.zoomFov.map((fov, level) => handling.zoom?.[level] ?? magnification(fov)),
      zoomFov: [...data.zoomFov], unzoomOnShot: data.unzoomOnShot,
    }),
    ...(data.silencer && { suppressed: true }),
    ...(data.silencer === 'detachable' && { altToggle: 'silencer' }),
    ...(data.burst && { altToggle: 'burst', burst: data.burst }),
    ...(name === 'R8 Revolver' && { secondary: Object.freeze({ damage: data.damage, range: data.range / U, interval: data.cycle[1] }) }),
  };
}

/** The spec fields every CS knife shares. */
export const cs2KnifeSpec = () => ({
  cs2: 'Knife', magazine: 0, reserve: 0, damage: CS2_KNIFE.slash.first, armorRatio: CS2_WEAPON_DATA.Knife.armorRatio,
  range: CS2_KNIFE.slash.range, interval: CS2_KNIFE.slash.miss, equip: 0.45, automatic: false, melee: true,
  secondary: Object.freeze({ damage: CS2_KNIFE.stab.first, range: CS2_KNIFE.stab.range, interval: CS2_KNIFE.stab.miss }),
});

/**
 * Which column of the table a gun uses: scoped, bursting, or fanned guns the second one. A gun with its silencer on is the second
 * column too: the game starts the USP-S and M4A1-S there, and taking the silencer off goes back to the first.
 */
export function cs2WeaponMode(spec, { scoped = false, altFire = false, secondary = false } = {}) {
  if (spec?.zoomFov) return scoped ? 1 : 0;
  if (spec?.altToggle === 'silencer') return altFire ? 0 : 1;
  if (spec?.altToggle === 'burst') return altFire ? 1 : 0;
  return secondary && spec?.secondary && !spec.melee ? 1 : 0;
}
