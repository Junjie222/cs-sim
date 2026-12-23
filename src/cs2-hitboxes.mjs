// The Counter-Strike 2 agent hitboxes: 19 capsules on the agent's bones, each with a damage zone. A pose is a flat list of the
// capsule ends, six numbers each, in the agent's own frame (metres from the feet, facing -z before its yaw). The view reads one
// off the drawn bones; where no rig is drawn (off screen, benchmarks, tests) the standing or crouched stance stands in.
import { CS2_HITBOX_CROUCH, CS2_HITBOX_STAND, CS2_HITBOXES } from './cs2-hitbox-data.mjs';

export const HITBOX_FLOATS = CS2_HITBOXES.length * 6;
const HEAD = CS2_HITBOXES.findIndex(({ bone }) => bone === 'head_0');
const CHEST = CS2_HITBOXES.findIndex(({ bone }) => bone === 'spine_2');
const standing = Float64Array.from(CS2_HITBOX_STAND.flat());
const crouching = Float64Array.from(CS2_HITBOX_CROUCH.flat());
const blended = new Float64Array(HITBOX_FLOATS);
// No capsule of a living agent reaches further than this from the middle of its body.
const REACH = 1.45;
const MIDDLE = 0.95;

/** The capsules of an agent with no drawn rig: 0 standing, 1 crouched. The blended list is reused by the next call. */
export function stanceHitboxes(crouch = 0) {
  if (!(crouch > 0)) return standing;
  if (crouch >= 1) return crouching;
  for (let i = 0; i < HITBOX_FLOATS; i += 1) blended[i] = standing[i] + (crouching[i] - standing[i]) * crouch;
  return blended;
}

/** The damage multiplier of a zone. CS2 gives the neck the chest's x1; only a head hit takes the weapon's own multiplier. */
export function zoneMultiplier(zone, headshot = 4) {
  return zone === 'head' ? headshot : zone === 'stomach' ? 1.25 : zone === 'leg' ? 0.75 : 1;
}

/** The three zones a take and the death poses know. */
export const bodyZone = zone => zone === 'head' || zone === 'leg' ? zone : 'body';

// Distance along the ray to where it enters the capsule a-b, or Infinity. `ray` is unit length.
function rayCapsule(ox, oy, oz, dx, dy, dz, ends, at, radius) {
  const ax = ends[at], ay = ends[at + 1], az = ends[at + 2];
  const bx = ends[at + 3] - ax, by = ends[at + 4] - ay, bz = ends[at + 5] - az;
  const px = ox - ax, py = oy - ay, pz = oz - az;
  const baba = bx * bx + by * by + bz * bz;
  const bard = bx * dx + by * dy + bz * dz;
  const baoa = bx * px + by * py + bz * pz;
  const rdoa = dx * px + dy * py + dz * pz;
  const oaoa = px * px + py * py + pz * pz;
  const rr = radius * radius;
  // A shot fired from inside the capsule hits it at once.
  const along = baba > 1e-12 ? Math.max(0, Math.min(1, baoa / baba)) : 0;
  if ((px - bx * along) ** 2 + (py - by * along) ** 2 + (pz - bz * along) ** 2 <= rr) return 0;
  const a = baba - bard * bard;
  if (a > 1e-10) {
    const b = baba * rdoa - baoa * bard;
    const c = baba * oaoa - baoa * baoa - rr * baba;
    const h = b * b - a * c;
    if (h >= 0) {
      const t = (-b - Math.sqrt(h)) / a;
      const y = baoa + t * bard;
      if (t >= 0 && y >= 0 && y <= baba) return t;
    }
  }
  // The round ends.
  let best = Infinity;
  for (let end = 0; end < 2; end += 1) {
    const qx = px - bx * end, qy = py - by * end, qz = pz - bz * end;
    const b = qx * dx + qy * dy + qz * dz;
    const h = b * b - (qx * qx + qy * qy + qz * qz - rr);
    if (h < 0) continue;
    const t = -b - Math.sqrt(h);
    if (t >= 0 && t < best) best = t;
  }
  return best;
}

/**
 * The first capsule a world ray enters within `maxDistance`, as `{ distance, zone, hitbox }`, or null. `actor` gives the feet
 * and yaw the pose `ends` belongs to; `vector` must be unit length.
 */
export function rayHitboxes(from, vector, actor, ends, maxDistance) {
  const wx = from[0] - actor.x, wy = from[1] - actor.y, wz = from[2] - actor.z;
  const along = -(wx * vector[0] + (wy - MIDDLE) * vector[1] + wz * vector[2]);
  if (along < -REACH || along > maxDistance + REACH) return null;
  const off = wx * wx + (wy - MIDDLE) ** 2 + wz * wz - along * along;
  if (off > REACH * REACH) return null;
  const cos = Math.cos(actor.yaw ?? 0), sin = Math.sin(actor.yaw ?? 0);
  const ox = wx * cos - wz * sin, oz = wx * sin + wz * cos;
  const dx = vector[0] * cos - vector[2] * sin, dz = vector[0] * sin + vector[2] * cos;
  let distance = maxDistance;
  let hitbox = -1;
  for (let i = 0; i < CS2_HITBOXES.length; i += 1) {
    const t = rayCapsule(ox, wy, oz, dx, vector[1], dz, ends, i * 6, CS2_HITBOXES[i].radius);
    if (t < distance) { distance = t; hitbox = i; }
  }
  return hitbox < 0 ? null : { distance, zone: CS2_HITBOXES[hitbox].zone, hitbox };
}

/** The world middle of the head or chest capsule: what aim assist aims at. */
export function hitboxAimPoint(actor, ends, bone = 'head') {
  const at = (bone === 'chest' ? CHEST : HEAD) * 6;
  const x = (ends[at] + ends[at + 3]) / 2, y = (ends[at + 1] + ends[at + 4]) / 2, z = (ends[at + 2] + ends[at + 5]) / 2;
  const cos = Math.cos(actor.yaw ?? 0), sin = Math.sin(actor.yaw ?? 0);
  return [actor.x + x * cos + z * sin, actor.y + y, actor.z - x * sin + z * cos];
}

/**
 * Reads the capsules off a posed rig into `out`: `matrices[i]` is the 16-number world matrix of capsule i's bone, and
 * `actor` the position and yaw the rig was drawn at. The rig's own scale is part of the matrices.
 */
export function readHitboxPose(matrices, actor, out) {
  const cos = Math.cos(actor.yaw), sin = Math.sin(actor.yaw);
  for (let i = 0; i < CS2_HITBOXES.length; i += 1) {
    const m = matrices[i];
    const { from, to } = CS2_HITBOXES[i];
    for (let end = 0; end < 2; end += 1) {
      const [x, y, z] = end ? to : from;
      const wx = m[0] * x + m[4] * y + m[8] * z + m[12] - actor.x;
      const wz = m[2] * x + m[6] * y + m[10] * z + m[14] - actor.z;
      const at = i * 6 + end * 3;
      out[at] = wx * cos - wz * sin;
      out[at + 1] = m[1] * x + m[5] * y + m[9] * z + m[13] - actor.y;
      out[at + 2] = wx * sin + wz * cos;
    }
  }
  return out;
}
