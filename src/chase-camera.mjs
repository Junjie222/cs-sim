// The game's own cameras as numbers: where Follow and Wide stand around the player, and how far a scope zooms. The picture (view.mjs) and
// everything that needs the camera without drawing it (glides, camera export, first person as a path) ask here, so they agree.
import { AWP_SLOT, usesScope, WEAPONS } from './match.mjs';

const OFFSETS = Object.freeze({ follow: [0.48, 0.55, 3.75], wide: [5.2, 2.5, 7.8] });
/** How far up and down Wide sees, in degrees. */
export const WIDE_VERTICAL_FOV = 53;
const NEAREST = 0.14, WALL_GAP = 0.13;
const RAD = Math.PI / 180;
/** A field of view up and down as the one the editor counts in: the width of a 4:3 picture. */
export const fovFromVertical = degrees => 2 * Math.atan(Math.tan(degrees / 2 * RAD) / 0.75) / RAD;

/** Where a ray from [x, y, z] enters a solid ({ x, y, z, w, h, d }, its middle and size), or Infinity: also when it starts inside. */
function enters([x, y, z], [dx, dy, dz], solid) {
  let near = 0, far = Infinity, inside = true;
  for (const [from, way, middle, half] of [[x, dx, solid.x, solid.w / 2], [y, dy, solid.y, solid.h / 2], [z, dz, solid.z, solid.d / 2]]) {
    const low = middle - half, high = middle + half;
    if (from < low || from > high) inside = false;
    if (way === 0) { if (from < low || from > high) return Infinity; continue; }
    const a = (low - from) / way, b = (high - from) / way;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  return inside || near > far ? Infinity : near;
}

/** How far along that way Follow and Wide may stand off the eyes, for the solids to look through. */
export const chaseReach = mode => Math.hypot(...(OFFSETS[mode] ?? OFFSETS.follow));

/**
 * Follow or Wide around the player: { x, y, z, yaw, pitch }. `eye` is where his eyes are, `y` his feet, `stance` 0 standing to 1 crouched,
 * `fall` 0 to 1 once he goes down and `solids` what is in the way.
 */
export function chaseCamera(mode, { x, y, z, eye, yaw, stance = 0, fall = 0 }, solids, out = {}) {
  let [ox, oy, oz] = OFFSETS[mode] ?? OFFSETS.follow;
  if (mode === 'follow') { const c = Math.cos(yaw), s = Math.sin(yaw); [ox, oz] = [ox * c + oz * s, oz * c - ox * s]; }
  const reach = Math.hypot(ox, oy, oz);
  const way = [ox / reach, oy / reach, oz / reach], from = [x, eye, z];
  let distance = reach;
  for (const solid of solids) distance = Math.min(distance, Math.max(NEAREST, enters(from, way, solid) - WALL_GAP));
  out.x = x + way[0] * distance;
  out.y = eye + way[1] * distance;
  out.z = z + way[2] * distance;
  const dx = x - out.x, dy = y + (1.12 - 0.85 * fall) * (1 - stance * 0.32) - out.y, dz = z - out.z;
  out.yaw = Math.atan2(-dx, -dz);
  out.pitch = Math.atan2(dy, Math.hypot(dx, dz));
  return out;
}

/** The field of view through the scope of a recorded moment, or `fov` without one up. The same rule for the picture and for a copy of it. */
export function scopedFov({ weapon, scoped, scopeLevel, zoomFov, health }, fov) {
  const level = usesScope(weapon) && health !== 0 ? scopeLevel ?? Number(Boolean(scoped)) : 0;
  if (!level) return fov;
  // A CS2 scope states its own. Takes from before that keep the zoom they were made with.
  const own = zoomFov || (weapon === AWP_SLOT && WEAPONS[AWP_SLOT].zoomFov?.[level - 1]);
  if (own) return own;
  const zoom = WEAPONS[weapon]?.zoom?.[level - 1];
  return zoom ? 2 * Math.atan(Math.tan(fov / 2 * RAD) / zoom) / RAD : fov;
}
