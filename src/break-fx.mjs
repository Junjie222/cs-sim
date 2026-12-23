// What a breakable leaves behind for the eye when it goes (map-breakables.mjs): the bits CS2 throws up where a bullet meets
// the same material, spread over its face. Live play and takes work them out from the same `break` event.
import { IMPACT_SURFACES } from './impact-surfaces.mjs';

const LIKE = { glassbottle: 'glass', wood_box: 'wood', wood_crate: 'wood', wood_plank: 'wood', wood_furniture: 'wood', wood_panel: 'wood',
  wood_solid: 'wood', wood_basket: 'wood', metal_box: 'metal', metal_barrel: 'metal', metalgrate: 'grate', popcan: 'metal', paintcan: 'metal',
  paper: 'cardboard', papercup: 'cardboard', plastic_box: 'plastic', plastic_barrel: 'plastic', ceiling_tile: 'plaster', ceramic: 'tile',
  porcelain: 'tile', clay: 'dirt', cloth: 'upholstery' };
const SPACING = 0.45, MOST = 4;

/** The surface (impact-surfaces.mjs) a prop's surface property stands for, or undefined. */
export const breakSurface = name => LIKE[name] ?? (Object.hasOwn(IMPACT_SURFACES, name ?? '') ? name : undefined);

/** The `break` event of a prop { def, pos } of takeBroken (map-props.mjs), or null for one that breaks unseen and unheard. */
export function breakEvent({ def, pos }) {
  const surface = breakSurface(def.surface);
  if (!surface && !def.sound) return null;
  const { min, max } = def.bounds;
  // A vent cover's model is what is seen of it; the brush in front of it only makes the noise.
  const seen = !def.parts || def.parts.length > 0;
  return { type: 'break', pos, data: { ...(surface && { surface }), ...(def.sound && { sound: def.sound }),
    ...(seen && { size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] }) } };
}

/** Impacts of the bits of a `break` event: a few places on the prop's broad face, looking either way in turn. */
export function breakImpacts({ pos, data }) {
  if (!data?.surface || !data.size) return [];
  const { size } = data, thin = size.indexOf(Math.min(...size)), [u, v] = [0, 1, 2].filter(axis => axis !== thin);
  const across = Math.min(MOST, Math.max(1, Math.round(size[u] / SPACING))), along = Math.min(MOST, Math.max(1, Math.round(size[v] / SPACING)));
  const out = [];
  for (let i = 0; i < across; i += 1) {
    for (let j = 0; j < along; j += 1) {
      const at = [...pos], normal = [0, 0, 0];
      at[u] += ((i + 0.5) / across - 0.5) * size[u];
      at[v] += ((j + 0.5) / along - 0.5) * size[v];
      normal[thin] = (i + j) % 2 ? -1 : 1;
      out.push({ pos: at, normal, kind: 'wall', surface: data.surface });
    }
  }
  return out;
}
