// What a bullet does to each surface: the CS2 sound event it plays, the decal it leaves and the debris it throws up. The
// pairs come from the game's surfaceproperties.vsurf and surfaceproperties_impact_effects.txt. The surface names are the
// ones wall-surfaces.mjs reads from a map's materials.
import { decalFrame } from './blood.mjs';
import { wallSurfaceAt } from './wall-surfaces.mjs';

const row = (sound, decal, fx, graze = null) => Object.freeze({ sound: `${sound}.BulletImpact`, decal, fx, graze });
export const IMPACT_SURFACES = Object.freeze({
  concrete: row('Concrete', 'concrete', 'concrete'),
  asphalt: row('Concrete', 'asphalt', 'concrete', 'asphalt_grazing'),
  brick: row('Concrete', 'brick', 'brick'),
  rock: row('Concrete', 'rock', 'concrete'),
  gravel: row('Concrete', 'rock', 'dirt'),
  plaster: row('Concrete', 'plaster', 'plaster'),
  sheetrock: row('drywall', 'sheetrock', 'plaster'),
  tile: row('Tile', 'tile', 'tile'),
  pottery: row('Pottery', 'tile', 'tile'),
  metal: row('SolidMetal', 'metal', 'metal', 'metal_grazing'),
  solidmetal: row('SolidMetal', 'metal', 'metal', 'metal_grazing'),
  metalpanel: row('MetalVehicle', 'metal', 'metal', 'metal_grazing'),
  metalbarrel: row('MetalBarrel', 'metal', 'metal', 'metal_grazing'),
  metalvent: row('MetalVehicle', 'vent', 'metal'),
  grate: row('MetalGrate', 'metal', 'metal', 'metal_grazing'),
  computer: row('Computer', 'computer', 'metal'),
  wood: row('Wood_Plank', 'wood', 'wood', 'wood_grazing'),
  foliage: row('Foliage', null, 'foliage'),
  glass: row('Glass', 'glass', 'glass'),
  dirt: row('Dirt', 'dirt', 'dirt'),
  grass: row('Grass', null, 'grass'),
  mud: row('Mud', 'dirt', 'dirt'),
  sand: row('Sand', 'sand', 'sand'),
  snow: row('Snow', 'snow', 'snow', 'snow_grazing'),
  carpet: row('Carpet', 'upholstery', 'cloth', 'upholstery_grazing'),
  upholstery: row('Carpet', 'upholstery', 'cloth', 'upholstery_grazing'),
  cardboard: row('Cardboard', 'cardboard', 'cloth'),
  plastic: row('Plastic_Box', 'plastic', 'plastic'),
  rubber: row('Rubber', 'rubber', 'cloth'),
  water: row('Water', null, 'water'),
});

/** What a surface name stands for; anything unknown is concrete, as in CS. */
export const impactSurface = name => (Object.hasOwn(IMPACT_SURFACES, name ?? '') ? IMPACT_SURFACES[name] : IMPACT_SURFACES.concrete);

/**
 * The surface an impact hit: what the event says, or for one recorded before events said so, what the map's walls are
 * made of there (deriveWallSurfaces). 'concrete' when neither knows.
 */
export function surfaceOfImpact(impact, walls = null) {
  if (typeof impact.surface === 'string') return impact.surface;
  return (walls && wallSurfaceAt(walls, impact.pos)?.surface) || 'concrete';
}

/**
 * Writes what a shot that was just fired from `from` hit into its wall impacts, so a recording of it keeps it: the surface,
 * and for a bullet that scraped along one that shows it, how its mark is turned (`graze`).
 */
export function nameImpactSurfaces(impacts, walls, from = null) {
  if (!impacts || !walls) return;
  for (const impact of impacts) {
    if (impact.surface !== undefined || (impact.kind !== 'wall' && impact.kind !== 'exit')) continue;
    const found = wallSurfaceAt(walls, impact.pos)?.surface;
    if (found) impact.surface = found;
    if (!from || !impactSurface(found).graze) continue;
    const graze = grazeOf(impact.normal, from, impact.pos);
    if (graze !== undefined) impact.graze = graze;
  }
}

// A bullet this close to running along the wall scrapes it: 70 degrees or more off straight on.
const GRAZING = Math.cos(70 * Math.PI / 180);

/** The turn that lays a scrape along a bullet's way over the wall, or undefined when the bullet went into it. */
export function grazeOf(normal, from, to) {
  const way = [to[0] - from[0], to[1] - from[1], to[2] - from[2]], length = Math.hypot(...way);
  if (!normal || !(length > 1e-6)) return undefined;
  const dot = other => (way[0] * other[0] + way[1] * other[1] + way[2] * other[2]) / length;
  if (Math.abs(dot(normal)) / (Math.hypot(...normal) || 1) > GRAZING) return undefined;
  const { right, up } = decalFrame(normal, 0);
  return Math.atan2(dot(right), dot(up));
}
