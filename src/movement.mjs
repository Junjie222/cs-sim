import { prestrafe } from './prestrafe.mjs';
import prepared from './prepared-catalog.cjs';
import { CS2_WEAPON_DATA } from './cs2-weapon-data.mjs';
import { flyGrenade, launchGrenade, traceThroughPanes } from './grenade-flight.mjs';
import { runningPush, slowOnGround } from './ground-push.mjs';

export const TICK_RATE = 128;
// One Source unit is one inch (2.54 cm). CS map packs are exported at this scale, so the
// hull, speeds and gravity must use it too or the player is 1.6% small relative to the map.
export const SOURCE_UNITS_PER_METER = 1 / 0.0254;
const U = SOURCE_UNITS_PER_METER;
export const TICK = 1 / TICK_RATE;
export const PLAYER_RADIUS = 0.32; // CS:GO is 32 units wide (0.41 m); see PLAYING.md
// CS:GO hull: 72 units standing, 54 crouched (VDC CS:GO Mapper's Reference). Ducking in the air
// raises the feet 9 units: 128-tick blocks of 55 (standing) and 64 (jump, then crouch) are reachable.
export const STAND_HEIGHT = 72 / U;
export const CROUCH_HEIGHT = 54 / U;
export const AIR_DUCK_LIFT = 9 / U;

export const MOVEMENT = Object.freeze({
  runSpeed: 250 / U,
  maxHorizontalSpeed: 300 / U,
  crouchSpeed: 250 * 0.34 / U, // CS:GO duck speed modifier 0.34
  // CS:GO KZTimer coefficients; distances and speeds converted at one Source unit per inch.
  groundAcceleration: 6.5,
  airAcceleration: 100,
  airSpeedCap: 30 / U,
  friction: 5,
  stopSpeed: 80 / U, // sv_stopspeed 80
  gravity: 800 / U, // sv_gravity 800
  jumpSpeed: 301.993377 / U,
  jumpbugBoost: 0.95,
  stepHeight: 18 / U, // sv_stepsize 18
  edgebugFallSpeed: 4,
  perfSpeedCap: 0, // 0 = no takeoff cap on perfect bhops
  prestrafe: false,
  ladderScale: 1, // sv_ladder_scale_speed
});


const standardPhysics = Object.freeze({
  ...MOVEMENT,
  groundAcceleration: 5.5,
  airAcceleration: 12,
  friction: 5.2,
  stopSpeed: 80 / SOURCE_UNITS_PER_METER,
  stepHeight: 18 / SOURCE_UNITS_PER_METER,
  maxHorizontalSpeed: 30,
  ladderScale: 0.78,
});

const loadoutAt = units => {
  const runSpeed = units / SOURCE_UNITS_PER_METER;
  return Object.freeze({ competitive: true, cs2GroundMovement: true, physics: Object.freeze({
    ...standardPhysics, runSpeed, crouchSpeed: runSpeed * 0.34,
  }) });
};

// The run speeds of the CS2 weapons come from the weapon table. A scoped one uses its second speed (the AWP drops to 100, and a
// crouched scope then walks at 0.34 of that); the R8's first speed is only for a cocked hammer, so it runs at its second.
const cs2Guns = [[0, 'AK-47'], [1, 'Glock-18'], [prepared.p250Slot, 'P250'], [prepared.awpSlot, 'AWP'], [prepared.deagleSlot, 'Desert Eagle'],
  [prepared.uspSlot, 'USP-S'], ...[...prepared.extraPistols, ...prepared.cs2Roster].map(({ slot, name }) => [slot, name])]
  .filter(([, name]) => CS2_WEAPON_DATA[name]).map(([slot, name]) => [slot, CS2_WEAPON_DATA[name]]);
const scopedLoadouts = new Map(cs2Guns.filter(([, data]) => data.zoomFov.length).map(([slot, { speed }]) => [slot, loadoutAt(speed[1])]));
const knifeLoadout = loadoutAt(CS2_WEAPON_DATA.Knife.speed[0]);
const standardLoadouts = new Map([[12, knifeLoadout],
  ...cs2Guns.map(([slot, data]) => [slot, loadoutAt(data.speed[data === CS2_WEAPON_DATA['R8 Revolver'] ? 1 : 0])])]);

export function mirageMovement(slot, autoHop = false, overrides = null, scoped = false) {
  const settings = (scoped && scopedLoadouts.get(slot)) || standardLoadouts.get(slot) || standardLoadouts.get(12);
  if (!overrides || typeof overrides !== 'object') {
    return autoHop ? { ...settings, autoHop: true } : settings;
  }
  const physics = {
    ...settings.physics,
    ...overrides,
    runSpeed: settings.physics.runSpeed,
    crouchSpeed: settings.physics.crouchSpeed,
  };
  return { ...settings, autoHop: Boolean(autoHop), physics };
}

export const MOVEMENT_PRESETS = Object.freeze({
  'csgo-kz': Object.freeze({
    id: 'csgo-kz',
    name: 'CS:GO KZ (128t)',
    summary: 'GOKZ KZTimer at 128 tick: 6.5 accel, 100 AA, 276 u/s prestrafe, 380 u/s perfect-bhop cap.',
    autoHop: true,
    // GOKZ KZTimer mode: sv_accelerate 6.5, sv_airaccelerate 100, sv_friction 5, no stamina,
    // prestrafe to 276 u/s (prestrafe.mjs) and PERF_SPEED_CAP 380 on perfect bhops.
    physics: { ...MOVEMENT, maxHorizontalSpeed: 30, perfSpeedCap: 380 / U, prestrafe: true },
  }),
  'csgo-standard': Object.freeze({
    id: 'csgo-standard',
    name: 'CS:GO Comp',
    summary: 'CS:GO/CS2 competitive weapon speed, 12 AA at the 64 Hz rate & Shift walk with full assist support.',
    autoHop: true,
    physics: { ...standardPhysics, runSpeed: 250 / SOURCE_UNITS_PER_METER, crouchSpeed: (250 / SOURCE_UNITS_PER_METER) * 0.34 },
  }),
  'csgo-bhop': Object.freeze({
    id: 'csgo-bhop',
    name: 'CS:GO Bhop',
    summary: 'Uncapped speed chains (600 u/s) with crisp 150 air acceleration.',
    autoHop: true,
    physics: { ...MOVEMENT, airAcceleration: 150, maxHorizontalSpeed: 15, friction: 4.5 },
  }),
  'css-bhop': Object.freeze({
    id: 'css-bhop',
    name: 'CS:S Classic',
    summary: 'Floaty Counter-Strike: Source bhop feel with higher air gain.',
    autoHop: true,
    physics: { ...MOVEMENT, airAcceleration: 120, airSpeedCap: 34 / U, maxHorizontalSpeed: 16.5, friction: 4.0, groundAcceleration: 5.5 },
  }),
  'csgo-surf': Object.freeze({
    id: 'csgo-surf',
    name: 'CS:GO Surf',
    summary: 'High air control (180 AA) and smooth momentum preservation.',
    autoHop: true,
    physics: { ...MOVEMENT, airAcceleration: 180, airSpeedCap: 32 / U, maxHorizontalSpeed: 18, friction: 4.2 },
  }),
  'valorant': Object.freeze({
    id: 'valorant',
    name: 'Valorant Authentic',
    summary: 'True Valorant run speed & grounded feel for believable match clips.',
    autoHop: false,
    physics: { ...MOVEMENT, runSpeed: 5.4, maxHorizontalSpeed: 6.4, groundAcceleration: 9.5, airAcceleration: 18, friction: 7.5, jumpSpeed: 6.65 },
  }),
});

export function resolvePhysics(physics) {
  if (!physics || typeof physics !== 'object') return MOVEMENT;
  const pick = (key, min, max) => {
    const value = physics[key];
    return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : MOVEMENT[key];
  };
  return {
    runSpeed: pick('runSpeed', 2, 12),
    maxHorizontalSpeed: pick('maxHorizontalSpeed', 4, 30),
    crouchSpeed: pick('crouchSpeed', 0.5, 6),
    groundAcceleration: pick('groundAcceleration', 1, 20),
    airAcceleration: pick('airAcceleration', 5, 400),
    airSpeedCap: pick('airSpeedCap', 0.25, 2.5),
    friction: pick('friction', 1, 15),
    stopSpeed: pick('stopSpeed', 0.5, 6),
    gravity: pick('gravity', 6, 40),
    jumpSpeed: pick('jumpSpeed', 3, 14),
    jumpbugBoost: pick('jumpbugBoost', 0.85, 1.25),
    stepHeight: pick('stepHeight', 0.1, 0.8),
    edgebugFallSpeed: pick('edgebugFallSpeed', 1, 12),
    perfSpeedCap: pick('perfSpeedCap', 0, 30),
    prestrafe: typeof physics.prestrafe === 'boolean' ? physics.prestrafe : MOVEMENT.prestrafe,
    ladderScale: pick('ladderScale', 0.5, 1.5),
  };
}

// CS:GO Comp: a hop straight off a landing leaves the ground a little slower than a jump from standing, and no slower after a long
// drop. It rises 50 units instead of 57, about halfway to the 43 units of such hops in recordings of real matches (0.135), which
// felt too low. HOP_LOSS is the part of the jump speed that is missing, and the one number to change for higher or lower hops (0
// gives every hop its full height).
const HOP_LOSS = 0.065;
// A landing slower than this many units a second costs less, in proportion, and after this many seconds nothing is left of it.
const HOP_LOSS_FULL_FALL = 272, HOP_LOSS_SECONDS = 0.19;

const EPSILON = 1e-7;
const AXES = ['x', 'y', 'z'];
const CROUCH_BRAKE = 36;
const STANDS_BELOW = 0.1 / U; // slower than this a Counter-Strike player counts as standing: no friction
const PIXEL_SURF_GAP = 0.04;
const PIXEL_SURF_FOLLOW_GAP = 0.2;
const PIXEL_SURF_FALL_SPEED = 0.5;
const PIXEL_SURF_HEAD_TAP_RISE = 2 / U;
const PIXEL_SURF_HEAD_TAP_TICKS = Math.ceil(0.038 / TICK);
const NOCLIP_SPEED = 9;

export function createPlayer({ x, y, z, yaw = 0, pitch = 0 }) {
  return {
    x, y, z, yaw, pitch,
    vx: 0, vy: 0, vz: 0,
    grounded: false,
    crouched: false,
    previousCrouch: false,
    previousJump: false,
    ticksSinceLanding: Infinity,
    landingLoss: 0,
    edgebugSkid: false,
    pixelSurfing: false,
    surfBoost: false,
    stepOffset: 0,
    airTicks: 0,
    noclipOrigin: null,
  };
}

function coversFeet(solid, { x, z }, radius = PLAYER_RADIUS) {
  if (Math.abs(x - solid.x) >= solid.w / 2 + radius - EPSILON ||
      Math.abs(z - solid.z) >= solid.d / 2 + radius - EPSILON) return false;
  return !solid.landingEdges || solid.landingEdges.every(([nx, nz, edge]) =>
    nx * x + nz * z + radius * (Math.abs(nx) + Math.abs(nz)) > edge + EPSILON);
}

function floorBetween(position, minimum, solids) {
  let floor = -Infinity;
  for (const solid of solids) {
    const top = solid.y + solid.h / 2;
    if (top >= minimum - EPSILON && top <= position.y + EPSILON
        && top > floor && coversFeet(solid, position)) {
      floor = top;
    }
  }
  return Number.isFinite(floor) ? floor : null;
}

export function fits(position, height, solids) {
  return !solids.some((solid) => !solid.landingEdges && coversFeet(solid, position)
    && position.y < solid.y + solid.h / 2 - EPSILON
    && position.y + height > solid.y - solid.h / 2 + EPSILON);
}

export function standingPosition(point, solids) {
  const probe = { ...point, y: point.y + 0.06 };
  const floor = floorBetween(probe, point.y - 0.06, solids);
  if (floor === null) return null;
  const position = { ...point, y: floor };
  return fits(position, STAND_HEIGHT, solids) ? position : null;
}

export function toggleNoclip(player, solids) {
  const origin = player.noclipOrigin;
  if (!origin) {
    player.noclipOrigin = { x: player.x, y: player.y, z: player.z, crouched: player.crouched };
    player.crouched = false;
    player.grounded = false;
  } else {
    if (!fits(player, STAND_HEIGHT, solids)) Object.assign(player, origin);
    player.noclipOrigin = null;
    player.grounded = floorBetween(player, player.y, solids) !== null && fits(player, player.crouched ? CROUCH_HEIGHT : STAND_HEIGHT, solids);
  }
  player.vx = player.vy = player.vz = 0;
  player.previousJump = player.previousCrouch = false;
  player.ticksSinceLanding = Infinity;
  player.landingLoss = 0;
  player.edgebugSkid = false;
  player.pixelSurfing = false;
  player.surfBoost = false;
  player.edgejumpCrouching = false;
  player.stepOffset = 0;
}

function fly(player, input) {
  const forward = input.forward ?? 0;
  const strafe = input.strafe ?? 0;
  const vertical = Number(Boolean(input.jump)) - Number(Boolean(input.crouch));
  const sin = Math.sin(player.yaw);
  const cos = Math.cos(player.yaw);
  const ahead = forward * Math.cos(player.pitch);
  const x = strafe * cos - ahead * sin;
  const y = vertical + forward * Math.sin(player.pitch);
  const z = -strafe * sin - ahead * cos;
  const speed = NOCLIP_SPEED / Math.max(1, Math.hypot(x, y, z));
  player.vx = x * speed;
  player.vy = y * speed;
  player.vz = z * speed;
  player.x += player.vx * TICK;
  player.y += player.vy * TICK;
  player.z += player.vz * TICK;
}

// Expand each obstacle by the player hull and sweep the player's feet as a point.
function sweep(position, delta, height, solids, radius = PLAYER_RADIUS) {
  let hit = null;
  const fromX = position.x + Math.min(0, delta.x) - radius - EPSILON;
  const toX = position.x + Math.max(0, delta.x) + radius + EPSILON;
  const fromY = position.y + Math.min(0, delta.y) - EPSILON;
  const toY = position.y + Math.max(0, delta.y) + height + EPSILON;
  const fromZ = position.z + Math.min(0, delta.z) - radius - EPSILON;
  const toZ = position.z + Math.max(0, delta.z) + radius + EPSILON;
  for (const solid of solids) {
    if (solid.x + solid.w / 2 < fromX || solid.x - solid.w / 2 > toX ||
        solid.y + solid.h / 2 < fromY || solid.y - solid.h / 2 > toY ||
        solid.z + solid.d / 2 < fromZ || solid.z - solid.d / 2 > toZ) continue;
    if (solid.landingEdges) {
      if (delta.y >= 0 || position.y < solid.y - EPSILON) continue;
      const time = Math.max(0, (solid.y - position.y) / delta.y);
      if (time <= 1 && (!hit || time < hit.time) &&
          coversFeet(solid, { x: position.x + delta.x * time, z: position.z + delta.z * time }, radius)) {
        hit = { time, axis: 'y', normal: 1, solid };
      }
      continue;
    }
    const min = {
      x: solid.x - solid.w / 2 - radius,
      y: solid.y - solid.h / 2 - height,
      z: solid.z - solid.d / 2 - radius,
    };
    const max = {
      x: solid.x + solid.w / 2 + radius,
      y: solid.y + solid.h / 2,
      z: solid.z + solid.d / 2 + radius,
    };
    let entry = -Infinity;
    let exit = Infinity;
    let hitAxis;

    for (const axis of AXES) {
      const start = position[axis];
      const move = delta[axis];
      if (move === 0) {
        // A hull touching a face can move freely parallel to it.
        if (start <= min[axis] + EPSILON || start >= max[axis] - EPSILON) {
          exit = -Infinity;
          break;
        }
        continue;
      }

      const nearDistance = (move > 0 ? min[axis] : max[axis]) - start;
      const near = Math.abs(nearDistance) <= EPSILON ? 0 : nearDistance / move;
      const far = ((move > 0 ? max[axis] : min[axis]) - start) / move;
      if (near > entry) {
        entry = near;
        hitAxis = axis;
      }
      exit = Math.min(exit, far);
    }

    if (hitAxis && entry >= -EPSILON && entry <= 1 + EPSILON
        && exit > Math.max(0, entry) + EPSILON && (!hit || entry < hit.time)) {
      hit = {
        time: Math.max(0, Math.min(entry, 1)),
        axis: hitAxis,
        normal: delta[hitAxis] > 0 ? -1 : 1,
        solid,
      };
    }
  }
  return hit;
}

export function supportTravelFraction(player, delta, solids) {
  const height = player.crouched ? CROUCH_HEIGHT : STAND_HEIGHT;
  return sweep(player, delta, height, solids)?.time ?? 1;
}

function traceGrenade(map, position, delta, radius, passed = null) {
  let solids = map.nearbySolids?.(position.x, position.z, radius + Math.hypot(delta.x, delta.z),
    position.y + Math.min(0, delta.y), position.y + 2 * radius + Math.max(0, delta.y)) ?? map.solids;
  if (passed) solids = solids.filter(solid => !passed.has(solid.propId));
  return sweep(position, delta, 2 * radius, solids, radius);
}

export function throwGrenade(map, id, slot, player, eyeY, aim, strength = 1) {
  return launchGrenade({ id, slot, player, eyeY, aim, strength,
    trace: (position, delta, radius) => traceGrenade(map, position, delta, radius) });
}

/** One tick of a thrown grenade. Only a real one (`breaks`) breaks the panes in its way; a prediction flies through them. */
export function stepThrownGrenade(grenade, map, { breaks = false } = {}) {
  grenade.tickCarry ??= 0;
  flyGrenade(grenade, TICK, (position, delta, radius) =>
    traceThroughPanes(() => traceGrenade(map, position, delta, radius, grenade.passed), map.mapProps, grenade, delta, breaks));
}

const WALL_GLIDE_OFFSETS = [0.01, 0.025, 0.05, 0.085, 0.12, 0.16];
const MAX_WALL_SEAM = 0.15;
const MAX_GROUNDED_WALL_SEAM = 8 / SOURCE_UNITS_PER_METER;

function followWallSeam(position, velocity, hit, remaining, height, solids, grounded, surfWall, retries = 3) {
  const sideAxis = hit.axis === 'x' ? 'z' : 'x';
  const along = velocity[hit.axis];
  if (Math.abs(along) < 0.8 || Math.abs(velocity[sideAxis]) > Math.abs(along) * 0.35) return false;
  // Walking straight along a wall must not be nudged sideways by a seam or
  // trim bump. Only engage grounded seam-following while actually strafing.
  if (grounded && Math.abs(velocity[sideAxis]) < 0.02) return false;
  const tangent = { x: 0, z: 0, [hit.axis]: along };
  const wall = surfWall?.seamLimit ? surfWall : touchingSurfWall(position, tangent, height, solids);
  if (!wall || wall.axis !== sideAxis) return false;

  const extent = sideAxis === 'x' ? hit.solid.w : hit.solid.d;
  const face = hit.solid[sideAxis] + wall.normal * (extent / 2 + PLAYER_RADIUS);
  const distance = (face - position[sideAxis]) * wall.normal;
  if (distance <= EPSILON || distance > (grounded ? MAX_GROUNDED_WALL_SEAM : wall.seamLimit ?? MAX_WALL_SEAM)) return false;
  const side = { x: 0, y: 0, z: 0, [sideAxis]: wall.normal * (distance + EPSILON) };
  if (sweep(position, side, height, solids)) return false;
  const clear = { ...position, [sideAxis]: position[sideAxis] + side[sideAxis] };
  const sideSpeed = Math.max(0, velocity[sideAxis] * wall.normal) * wall.normal;
  const travel = { x: tangent.x * remaining, y: velocity.y * remaining, z: tangent.z * remaining,
    [sideAxis]: sideSpeed * remaining };
  if (!fits(clear, height, solids)) return false;
  const nextHit = sweep(clear, travel, height, solids);
  // Adjacent slivers can share a leading edge. Try the outer face from
  // the original position, keeping one displacement limit for the whole tick.
  if (wall.seamLimit && nextHit?.axis === hit.axis && retries > 0 && nextHit.solid !== hit.solid) {
    return followWallSeam(position, velocity, nextHit, remaining, height, solids, grounded, wall, retries - 1);
  }
  // The slide loop still clips against the next wall. Accept partial travel past
  // the seam so two nearby contacts do not stop the player at the first lip.
  if (nextHit && (!grounded || nextHit.time <= EPSILON)) return false;
  position[sideAxis] = clear[sideAxis];
  velocity[sideAxis] = sideSpeed;
  return true;
}

function tryWallGlide(position, velocity, hit, remTime, height, solids, wallGlide) {
  const hitAxis = hit.axis;
  if (Math.abs(velocity[hitAxis]) <= 0.25) return false;
  const sideAxis = hitAxis === 'x' ? 'z' : 'x';
  const surfWall = wallGlide && typeof wallGlide === 'object' ? wallGlide : null;
  if (surfWall && surfWall.axis !== sideAxis) return false;
  const sideVel = velocity[sideAxis];
  const dirs = surfWall ? [surfWall.normal] : Math.abs(sideVel) > 0.05
    ? [Math.sign(sideVel), -Math.sign(sideVel)]
    : [1, -1];
  const remDelta = {
    x: velocity.x * remTime,
    y: velocity.y * remTime,
    z: velocity.z * remTime,
  };
  for (const dist of WALL_GLIDE_OFFSETS) {
    for (const dir of dirs) {
      const shift = dir * dist;
      // On a wall slide, a nudge back along the wall can run the hull
      // into the leading edge of the same lip again.
      if (!surfWall && shift * sideVel < 0 && Math.abs(sideVel) >= Math.abs(velocity[hitAxis])) continue;
      const sideDelta = {
        x: sideAxis === 'x' ? shift : 0,
        y: 0,
        z: sideAxis === 'z' ? shift : 0,
      };
      if (sweep(position, sideDelta, height, solids)) continue;
      const cand = { ...position, [sideAxis]: position[sideAxis] + shift };
      if (!fits(cand, height, solids)) continue;
      const fwdHit = sweep(cand, remDelta, height, solids);
      if (surfWall) {
        if (fwdHit) continue;
        const end = { x: cand.x + remDelta.x, y: cand.y + remDelta.y, z: cand.z + remDelta.z };
        if (!touchingSurfWall(end, velocity, height, solids, surfWall)) continue;
      } else if (fwdHit && !(fwdHit.axis !== hitAxis && fwdHit.time > 0.2) && fwdHit.time <= 0.7) {
        continue;
      }
      // Clip against the wall face if a side shift would send the player
      // back into the same obstacle's leading edge.
      if (fwdHit?.solid === hit.solid) continue;
      position[sideAxis] = cand[sideAxis];
      return true;
    }
  }
  return false;
}

function slide(position, velocity, height, solids, wallGlide = true, endStepHeight = 0) {
  let remaining = TICK;
  let impactSpeed = 0;
  let hitWall = false;
  let stepTop;
  let stepSolid;
  let glided = false;
  let wallGlideX = 0;
  let wallGlideZ = 0;
  for (let contact = 0; contact < 4 && remaining > EPSILON; contact++) {
    const delta = {
      x: velocity.x * remaining,
      y: velocity.y * remaining,
      z: velocity.z * remaining,
    };
    if (Math.hypot(delta.x, delta.y, delta.z) < EPSILON) break;

    const hit = sweep(position, delta, height, solids);
    const time = hit?.time ?? 1;
    for (const axis of AXES) position[axis] += delta[axis] * time;
    if (!hit) break;

    if (hit.axis === 'y' && hit.normal === 1) impactSpeed = -velocity.y;
    if (hit.axis !== 'y') {
      const remAfter = remaining * (1 - time);
      const top = hit.solid.y + hit.solid.h / 2;
      const riser = top - position.y;
      // Arriving exactly at a tread leaves no travel for the step solver this tick.
      // Keep speed so it can finish the step at the start of the next tick.
      if (remAfter <= EPSILON && riser > EPSILON && riser <= endStepHeight + EPSILON) break;
      const x = position.x, z = position.z;
      const stepLike = endStepHeight > 0 && riser > EPSILON && riser <= endStepHeight + EPSILON;
      // On the ground, prefer a real step over lateral nudging. Sideways
      // wall-glide is reserved for airborne movement and pixel-surf contact;
      // otherwise tiny floor bumps feel like the wall is pulling the player.
      const allowSideGlide = !endStepHeight || wallGlide !== true;
      if (!stepLike && wallGlide && !glided && remAfter > EPSILON &&
          ((wallGlide && followWallSeam(position, velocity, hit, remAfter, height, solids, endStepHeight > 0, wallGlide)) ||
            (allowSideGlide && tryWallGlide(position, velocity, hit, remAfter, height, solids, wallGlide)))) {
        glided = true;
        wallGlideX = position.x - x;
        wallGlideZ = position.z - z;
        remaining = remAfter;
        continue;
      }
      hitWall = true;
      stepTop ??= top;
      stepSolid ??= hit.solid;
    }
    velocity[hit.axis] = 0;
    remaining *= 1 - time;
  }
  return { position, velocity, impactSpeed, hitWall, stepTop, stepSolid, wallGlideX, wallGlideZ };
}

// Collision grids can round a legal stair tread up past 18 units. Allow a
// small overstep only for thin riser boxes so thick walls stay solid.
const THIN_STEP_DEPTH = 0.55;
const THIN_STEP_OVERSTEP = 1.1 / SOURCE_UNITS_PER_METER;

function movePlayer(player, height, solids, onGround, physics, wallGlide = true, airStep = true, surfBoost = false) {
  const origin = { x: player.x, y: player.y, z: player.z };
  const velocity = { x: player.vx, y: player.vy, z: player.vz };
  const direct = slide({ ...origin }, { ...velocity }, height, solids, wallGlide, onGround ? physics.stepHeight : 0);
  if (!direct.hitWall) return direct;

  // On ground: step up walkable steps up to physics.stepHeight.
  // In the air these stairs are separate treads where Source has a playerclip ramp, so a jump
  // keeps horizontal speed against a low riser while the jump clears it naturally.
  // Only a riser above stair-like ground counts: a tread within one step below it
  // must lie under the player, which is the step a grounded player would take anyway. A crate
  // or ledge has open floor there, and stops the jump as it does in Source instead of adding
  // to its height.
  const canStepRise = !onGround && velocity.y > 0 && airStep;
  if (!onGround && !canStepRise) {
    return airStep ? landOnTread(origin, velocity, direct, height, solids, physics, wallGlide) : direct;
  }
  const thinStep = onGround && direct.stepSolid &&
    Math.min(direct.stepSolid.w, direct.stepSolid.d) <= THIN_STEP_DEPTH;
  const maxLift = physics.stepHeight + (thinStep ? THIN_STEP_OVERSTEP : 0);

  const rise = { x: 0, y: maxLift, z: 0 };
  const ceiling = sweep(origin, rise, height, solids);
  const lift = rise.y * (ceiling?.time ?? 1);
  if (lift <= EPSILON) return direct;

  const treadLift = direct.stepTop - origin.y;
  const lifts = treadLift > EPSILON && treadLift < lift - EPSILON ? [treadLift, lift] : [lift];
  const progress = ({ position }) => Math.hypot(position.x - origin.x, position.z - origin.z);
  let best = direct;
  for (const amount of lifts) {
    const raised = { ...origin, y: origin.y + amount };
    const stepVel = { ...velocity, y: canStepRise ? 0 : velocity.y };
    const step = slide(raised, stepVel, height, solids, wallGlide);
    const stepFloor = floorBetween(step.position, origin.y, solids);
    if (stepFloor === null || stepFloor <= origin.y + EPSILON || progress(step) <= progress(best) + EPSILON) continue;
    if (canStepRise && stepFloor > origin.y + maxLift + EPSILON) continue;
    if (canStepRise && floorBetween({ x: origin.x, y: stepFloor - EPSILON, z: origin.z },
      stepFloor - physics.stepHeight, solids) === null) continue;
    // The raised sweep only tests clearance. Moving the feet up to a tread
    // while keeping the jump impulse would add up to a step of free height.
    if (canStepRise && !surfBoost && stepFloor > direct.position.y) {
      if (direct.velocity.y > 0) {
        direct.velocity.x = velocity.x;
        direct.velocity.z = velocity.z;
      }
      return direct;
    }
    const targetY = canStepRise ? Math.max(stepFloor, direct.position.y) : stepFloor;
    const obstruction = sweep(step.position, { x: 0, y: targetY - step.position.y, z: 0 }, height, solids);
    if (obstruction && obstruction.time < 1 - EPSILON) continue;
    step.position.y = targetY;
    if (canStepRise) step.velocity.y = velocity.y;
    best = step;
    if (!step.hitWall) break;
  }
  return best;
}

// A jump coming down onto a Source staircase lands on its clip ramp and keeps its speed. Here
// the same jump meets the face of a riser below its lip and would stop dead. When that riser
// sits on stair-like ground (a tread within one step below it lies under the player), land on
// its tread instead.
function landOnTread(origin, velocity, direct, height, solids, physics, wallGlide) {
  const top = direct.stepTop;
  if (top === undefined || top - Math.min(origin.y, direct.position.y) > physics.stepHeight + EPSILON) return direct;
  if (floorBetween({ x: origin.x, y: top - EPSILON, z: origin.z }, top - physics.stepHeight, solids) === null) return direct;
  const raised = { ...origin, y: Math.max(origin.y, top) };
  if (raised.y > origin.y) {
    const ceiling = sweep(origin, { x: 0, y: raised.y - origin.y, z: 0 }, height, solids);
    if (ceiling && ceiling.time < 1 - EPSILON) return direct;
  }
  const step = slide(raised, { ...velocity, y: 0 }, height, solids, wallGlide);
  const travelled = ({ position }) => Math.hypot(position.x - origin.x, position.z - origin.z);
  if (travelled(step) <= travelled(direct) + EPSILON) return direct;
  const tread = floorBetween(step.position, top - EPSILON, solids);
  if (tread === null) return direct;
  step.position.y = tread;
  step.velocity.y = velocity.y;
  return step;
}

function adjustStance(player, crouch, onGround, solids) {
  if (crouch && !player.crouched) {
    if (!onGround) player.y += AIR_DUCK_LIFT;
    player.crouched = true;
    return false;
  }
  if (crouch || !player.crouched) return false;

  const standingFeet = onGround ? player.y : player.y - AIR_DUCK_LIFT;
  const reachableFloor = onGround ? player.y : floorBetween(player, standingFeet, solids);
  const position = { ...player, y: reachableFloor ?? standingFeet };
  if (!fits(position, STAND_HEIGHT, solids)) return false;

  player.y = position.y;
  player.crouched = false;
  return !onGround && reachableFloor !== null;
}

function wishDirection(player, input) {
  const forward = input.forward ?? 0;
  const strafe = input.strafe ?? 0;
  const magnitude = Math.hypot(forward, strafe);
  if (magnitude === 0) return null;
  const sin = Math.sin(player.yaw);
  const cos = Math.cos(player.yaw);
  return { x: (-forward * sin + strafe * cos) / magnitude, z: (-forward * cos - strafe * sin) / magnitude, magnitude };
}

/** On the ground: the speed missing along the keys, and how much of it this step can give. */
function groundPush(input, along, reach, crouched, physics, slowed, seconds, cs2GroundMovement, leftover) {
  const run = physics.runSpeed * ((input.walk ? 0.52 : 1) * slowed);
  const goal = reach * (crouched ? physics.crouchSpeed : run);
  // Crouching changes the hull at once here, so a crouched player keeps the plain push and does not start too slowly.
  // Crouching and walking lower the top speed, but the plain push still comes from the full run speed of the gun, so friction never
  // holds a crouched or walking player in place.
  const gain = cs2GroundMovement && !crouched
    ? runningPush({ goal, along, gunSpeed: physics.runSpeed, acceleration: physics.groundAcceleration, seconds, walking: Boolean(input.walk), leftover })
    : physics.groundAcceleration * Math.max(goal, reach * physics.runSpeed * slowed) * seconds;
  return { missing: goal - along, gain };
}

/** In the air: prestrafe does not count, and a crouched strafe keeps the full run speed for smooth 180s and crouched long jumps. */
function airPush(input, along, reach, physics, seconds) {
  const goal = reach * (physics.runSpeed * (input.walk ? 0.52 : 1));
  return { missing: Math.min(physics.airSpeedCap, goal) - along, gain: physics.airAcceleration * goal * seconds };
}

function accelerate(player, input, onGround, crouched, physics, velocityModifier, step, cs2GroundMovement, excessFriction) {
  const wish = wishDirection(player, input);
  if (!wish) return;
  const along = player.vx * wish.x + player.vz * wish.z;
  const reach = Math.min(1, wish.magnitude);
  const { missing, gain } = onGround
    ? groundPush(input, along, reach, crouched, physics, velocityModifier, step, cs2GroundMovement, excessFriction)
    : airPush(input, along, reach, physics, step);
  if (missing <= 0) return;
  const part = Math.min(missing, gain);
  player.vx += part * wish.x;
  player.vz += part * wish.z;
}

function jump(player, event, events, physics, competitive = false) {
  if (physics.perfSpeedCap > 0 && player.ticksSinceLanding === 0) {
    const speed = Math.hypot(player.vx, player.vz);
    if (speed > physics.perfSpeedCap) {
      player.vx *= physics.perfSpeedCap / speed;
      player.vz *= physics.perfSpeedCap / speed;
    }
  }
  if (competitive) {
    const speed = Math.hypot(player.vx, player.vz);
    const cap = physics.runSpeed * 1.1;
    if (speed > cap) {
      player.vx *= cap / speed;
      player.vz *= cap / speed;
    }
  }
  player.vy = physics.jumpSpeed * (event === 'jumpbug' ? physics.jumpbugBoost : 1);
  // Only a plain jump off the ground: jumpbugs, edgejumps and jumps off a pixel surf keep their height.
  if (competitive && !player.pixelSurfing && (event === 'jump' || event === 'bhop')) player.vy *= 1 - HOP_LOSS * (player.landingLoss ?? 0);
  player.grounded = false;
  player.edgebugSkid = false;
  player.pixelSurfing = false;
  if (event !== 'edgejump') player.edgejumpCrouching = false;
  player.ticksSinceLanding = Infinity;
  events.push(event);
}

function noteLanding(player, fallSpeed) {
  player.landingLoss = Math.min(1, Math.max(player.landingLoss, fallSpeed * SOURCE_UNITS_PER_METER / HOP_LOSS_FULL_FALL));
}

function hopEvent(player, physics) {
  const speed = Math.hypot(player.vx, player.vz);
  return player.ticksSinceLanding <= 1 && speed >= physics.runSpeed * 0.8 ? 'bhop' : 'jump';
}

function prestrafeFactor(player, { strafe = 0 }, onGround, turn) {
  return prestrafe(player, { strafe, turn: Math.abs(turn) > 1e-9 ? turn : 0, onGround,
    speed: Math.hypot(player.vx, player.vz) * SOURCE_UNITS_PER_METER,
    forwards: -Math.sin(player.yaw) * player.vx - Math.cos(player.yaw) * player.vz > 0 });
}

// A diagonal wall becomes a staircase of boxes in the collision grid. Bridge
// nearby rises before the hull meets their leading edge, in either direction.
// Only add clearance outside a face, never subtract from a solid.
function surfClearance(position, velocity, height, solids, wall) {
  const { axis, coordinate, normal } = wall;
  const along = axis === 'x' ? 'z' : 'x';
  const span = axis === 'x' ? 'w' : 'd';
  const length = axis === 'x' ? 'd' : 'w';
  const direction = Math.sign(velocity[along]);
  let offset = 0;
  for (const s of solids) {
    if (s.landingEdges || position.y >= s.y + s.h / 2 - EPSILON || position.y + height <= s.y - s.h / 2 + EPSILON) continue;
    const rise = (s[axis] - coordinate) * normal + s[span] / 2 + PLAYER_RADIUS;
    if (rise <= offset || rise > PLAYER_RADIUS) continue;
    const distance = direction * (s[along] - position[along]) - s[length] / 2 - PLAYER_RADIUS;
    if (distance > 0) offset = Math.max(offset, rise - distance * 0.65);
  }
  return coordinate + normal * offset;
}

function touchingSurfWall(position, velocity, height, solids, previous) {
  const axis = previous?.axis ?? (Math.abs(velocity.z) >= 0.8 && Math.abs(velocity.x) <= 0.2 ? 'x'
    : Math.abs(velocity.x) >= 0.8 && Math.abs(velocity.z) <= 0.2 ? 'z' : null);
  if (!axis) return null;
  const tangent = axis === 'x' ? 'z' : 'x';
  if (previous && (Math.abs(velocity[tangent]) < 0.8 || velocity[axis] * previous.normal > 0.2)) return null;
  const span = axis === 'x' ? 'w' : 'd';
  const length = axis === 'x' ? 'd' : 'w';
  const followGap = previous?.seamLimit ?? PIXEL_SURF_FOLLOW_GAP;
  let closest = previous ? followGap : PIXEL_SURF_GAP;
  let wall = null;
  for (const solid of solids) {
    if (solid.landingEdges) continue;
    if (position.y >= solid.y + solid.h / 2 - EPSILON || position.y + height <= solid.y - solid.h / 2 + EPSILON) continue;
    const overlap = solid[length] / 2 + PLAYER_RADIUS - Math.abs(position[tangent] - solid[tangent]);
    if (overlap <= (previous ? EPSILON : PIXEL_SURF_GAP)) continue;
    const normal = Math.sign(position[axis] - solid[axis]);
    const coordinate = solid[axis] + normal * (solid[span] / 2 + PLAYER_RADIUS);
    const gap = (position[axis] - coordinate) * normal;
    if (gap < -EPSILON || gap > closest) continue;
    if (previous && (normal !== previous.normal || Math.abs(coordinate - previous.coordinate) > followGap)) continue;
    closest = gap;
    wall = { axis, normal, coordinate };
    if (previous?.seamLimit) {
      // Reach a recessed face before the hull leaves its end, even on short tiles.
      const run = (solid[tangent] - position[tangent]) * Math.sign(velocity[tangent]) + solid[length] / 2 + PLAYER_RADIUS;
      wall.followTicks = Math.min(8, Math.max(1, Math.floor(run / (Math.abs(velocity[tangent]) * TICK))));
      wall.seamLimit = previous.seamLimit;
    }
  }
  return wall;
}

/** Advance one 128 Hz tick. Position is the center of the hull's feet, in meters. */
export function stepPlayer(player, input, solids, { autoHop = false, physics: customPhysics, competitive = false, cs2GroundMovement = false } = {}) {
  const physics = customPhysics ? resolvePhysics(customPhysics) : MOVEMENT;
  const events = [];
  const previousYaw = player.yaw;
  player.yaw = input.yaw ?? player.yaw;
  const turnDelta = Math.atan2(Math.sin(player.yaw - previousYaw), Math.cos(player.yaw - previousYaw));
  player.pitch = input.pitch ?? player.pitch;
  player.stepOffset = 0;
  player.wallGlideX = player.wallGlideZ = 0;
  if (player.noclipOrigin) {
    fly(player, input);
    return events;
  }
  player.landingLoss = Math.max(0, (player.landingLoss ?? 0) - TICK / HOP_LOSS_SECONDS);
  const jumpDown = Boolean(input.jump);
  const freshJump = jumpDown && !player.previousJump;
  const manualJump = freshJump || (jumpDown && autoHop);
  player.previousJump = jumpDown;

  // Like raising the standable normal above 1, keep solid contacts but refuse
  // to settle onto a ground plane while the player holds the bind.
  // When already grounded (e.g. running over stairs or sloped ramp facets),
  // look about 6 cm down for the ground, so running over
  // stairs never counts as airborne for a single tick.
  const noStand = Boolean(input.edgebugAssist);
  const groundTolerance = player.grounded ? 0.06 : 0;
  const previousY = player.y;
  const support = !noStand && player.vy <= 0 ? floorBetween(player, player.y - groundTolerance, solids) : null;
  let onGround = support !== null;
  if (onGround) player.y = support;

  if (onGround || !input.edgejump) player.edgejumpCrouching = false;
  const jumpbugAssist = !noStand && input.jumpbugAssist && !onGround && player.vy < 0;
  const assistRange = player.crouched ? AIR_DUCK_LIFT : Math.max(0.06, (-player.vy + physics.gravity * TICK) * TICK * 2);
  const timedAssist = jumpbugAssist
    && floorBetween(player, player.y - assistRange, solids) !== null;
  const assistRelease = timedAssist && player.crouched;
  const assistCrouch = jumpbugAssist && player.crouched;
  // Real CS:GO LJ bind (+duck; +jump; -forward): holds crouch only while the edgejump key is held;
  // releasing the key uncrouches in midair so you strafe normally and crouch manually before landing.
  const ejCrouchHold = Boolean(player.edgejumpCrouching && input.edgejump) && !onGround;
  const crouchDown = !assistRelease && (Boolean(input.crouch) || timedAssist || assistCrouch || ejCrouchHold);
  const releasedCrouch = player.previousCrouch && !crouchDown;
  player.previousCrouch = crouchDown;

  const landedUncrouching = adjustStance(player, crouchDown, onGround, solids) && !noStand;
  if (landedUncrouching && player.vy <= 0) {
    player.ticksSinceLanding = 0;
    noteLanding(player, -player.vy);
    onGround = true;
  }
  const jumpRequested = manualJump || (assistRelease && landedUncrouching);
  const height = player.crouched ? CROUCH_HEIGHT : STAND_HEIGHT;
  const pixelSurf = Boolean(input.pixelSurf);
  let previousSurfWall = player.pixelSurfing ? player.surfWall : null;
  if (previousSurfWall?.seamLimit && (!input.roughSurf || input.pixelSurfMode !== 'creative')) {
    const { axis, normal, coordinate } = previousSurfWall;
    previousSurfWall = { axis, normal, coordinate };
  }
  const wantsHeadTap = input.surfHeadTap && input.crouch && player.crouched && !onGround;
  const surfJump = (input.allowSurfJump || wantsHeadTap) && pixelSurf && player.pixelSurfing && freshJump &&
    touchingSurfWall(player, { x: player.vx, z: player.vz }, height, solids, previousSurfWall);
  const surfHeadTap = Boolean(surfJump && wantsHeadTap);
  const headTapRecovering = player.surfHeadTapTicks > 0;
  if (headTapRecovering) player.surfHeadTapTicks--;
  const jumped = (onGround && jumpRequested) || surfJump;
  let excessFriction = 0;
  if (jumped) {
    const jumpbug = landedUncrouching && (releasedCrouch || assistRelease) && player.vy < 0;
    jump(player, jumpbug ? 'jumpbug' : surfJump ? 'jump' : hopEvent(player, physics), events, physics, competitive && !surfHeadTap);
    onGround = false;
  } else if (onGround) {
    player.vy = 0;
    excessFriction = slowOnGround(player, physics, { seconds: TICK, crouchBrake: CROUCH_BRAKE, competitive, standsBelow: cs2GroundMovement ? STANDS_BELOW : 0 });
    if (!landedUncrouching) player.ticksSinceLanding++;
  }

  const halfGravity = physics.gravity * TICK / 2;
  const creativeSurf = pixelSurf && input.pixelSurfMode === 'creative';
  // Creative surf jumps deliberately keep the old riser boost until the apex.
  player.surfBoost = Boolean(!surfHeadTap && player.vy > 0 &&
    ((creativeSurf && surfJump) || (!jumped && player.surfBoost)));
  if (surfHeadTap) player.vy = Math.min(player.vy, PIXEL_SURF_HEAD_TAP_RISE / TICK + halfGravity);
  const surfContact = pixelSurf && player.pixelSurfing && !headTapRecovering && !onGround && player.vy <= 0
    ? touchingSurfWall(player, { x: player.vx, z: player.vz }, height, solids, previousSurfWall) : null;
  // Overpass trim and stair-stepped diagonal walls often exceed the normal seam
  // tolerance. Only follow them once attached, with a swept shift of at most one radius.
  if (creativeSurf && surfContact && input.roughSurf) surfContact.seamLimit = PLAYER_RADIUS;
  const lockedWall = creativeSurf && surfContact;
  if (lockedWall) player.vy = 0;
  else if (!onGround) player.vy -= halfGravity;
  // `tagged` is what a bullet that just hit the player left of their speed (cs2-damage.mjs); absent, nothing slows them.
  const velocityModifier = (physics.prestrafe ? prestrafeFactor(player, input, onGround, turnDelta) : 1) * (input.tagged ?? 1);
  // CS2 and Valve matchmaking simulate at 64 Hz, where the 30-unit wish-speed cap allows one
  // air-strafe push per tick. At 128 Hz the same strafe gets two, and gains nearly twice the
  // speed. Competitive air acceleration therefore takes one 64 Hz step every other airborne tick.
  player.airTicks = onGround ? 0 : (player.airTicks ?? 0) + 1;
  const airStrafeAt64 = competitive && !onGround;
  if (!airStrafeAt64 || player.airTicks % 2 === 1) {
    accelerate(player, input, onGround, player.crouched && (input.crouch || !jumpbugAssist), physics,
      velocityModifier, airStrafeAt64 ? 2 * TICK : TICK, cs2GroundMovement, excessFriction);
  }
  if (lockedWall) player[`v${lockedWall.axis}`] = 0;
  // The assist skips ground friction, so cap the assisted slide independently
  // of the preset's higher (or uncapped) air speed.
  const speedCap = noStand ? Math.min(physics.maxHorizontalSpeed, 300 / SOURCE_UNITS_PER_METER)
    : physics.maxHorizontalSpeed;
  const horizontalSpeed = Math.hypot(player.vx, player.vz);
  if (horizontalSpeed > speedCap) {
    const scale = speedCap / horizontalSpeed;
    player.vx *= scale;
    player.vz *= scale;
  }
  const stepOnGround = onGround || (noStand && player.vy <= 0);
  const fallSpeed = Math.max(0, -player.vy);
  const movement = movePlayer(player, height, solids, stepOnGround, physics,
    pixelSurf ? surfContact : (stepOnGround ? (input.strafe ? 'grounded-strafe' : false) : true),
    !surfHeadTap, player.surfBoost);
  const { position, velocity, impactSpeed } = movement;

  const probe = onGround ? physics.stepHeight : 0;
  const floor = velocity.y <= 0 ? floorBetween(position, position.y - probe, solids) : null;
  // Only fire EdgeJump on genuine ledge drops (>= 32 cm / ~13 units), never on
  // individual stair treads (15-24 cm) or voxelized ramp facets (5-15 cm).
  const EDGEJUMP_MIN_DROP = 0.32;
  const edgeSupport = onGround && velocity.y <= 0 ? floorBetween(position, position.y - EDGEJUMP_MIN_DROP, solids) : floor;
  const edgeJumped = onGround && !jumped && !noStand && Boolean(input.edgejump) && edgeSupport === null;
  const landing = noStand || edgeJumped ? null : floor;
  const skidImpact = noStand && impactSpeed > EPSILON;
  const edged = !edgeJumped && floor === null && (skidImpact || impactSpeed >= physics.edgebugFallSpeed);
  const surfWall = pixelSurf && !headTapRecovering && !surfHeadTap && !onGround && !edged && floor === null && (velocity.y < 0 || lockedWall)
    ? touchingSurfWall(position, velocity, height, solids, surfContact) : null;
  let holdHeight = false;
  if (creativeSurf && surfWall) {
    const target = lockedWall && input.roughSurf ? surfClearance(position, velocity, height, solids, surfWall) : surfWall.coordinate;
    const flush = { ...position, [surfWall.axis]: target };
    const touch = { x: flush.x - position.x, y: 0, z: flush.z - position.z };
    const obstacle = sweep(position, touch, height, solids);
    if ((!obstacle || obstacle.time >= 1 - EPSILON) && fits(flush, height, solids)) {
      const gap = target - position[surfWall.axis];
      if (lockedWall && input.roughSurf && surfWall.followTicks > 1 && Math.abs(gap) > 0.03) {
        // Ease back into the wall instead of snapping inward after each protrusion.
        position[surfWall.axis] += Math.sign(gap) * Math.max(0.03, Math.abs(gap) / surfWall.followTicks);
      } else position[surfWall.axis] = target;
      velocity[surfWall.axis] = 0;
      holdHeight = true;
    }
  }
  if (stepOnGround && landing !== null && !landedUncrouching) {
    // Track the full vertical change, including the support snap at the start
    // of this tick. Voxelized ramps rarely land on the same height twice.
    player.stepOffset = landing - previousY;
    player.wallGlideX = movement.wallGlideX;
    player.wallGlideZ = movement.wallGlideZ;
  }
  if (input.roughSurf && !stepOnGround) {
    // Include both the outward collision shift and the return to the wall.
    // Leave actual movement along the wall untouched.
    player.wallGlideX = movement.wallGlideX;
    player.wallGlideZ = movement.wallGlideZ;
    if (holdHeight && lockedWall) {
      if (surfWall.axis === 'x') player.wallGlideX = position.x - player.x;
      else player.wallGlideZ = position.z - player.z;
    }
  }
  player.x = position.x;
  player.y = landing ?? position.y;
  player.z = position.z;
  player.vx = velocity.x;
  player.vz = velocity.z;
  player.vy = landing !== null || edged || holdHeight ? 0 : Math.max(surfWall ? -PIXEL_SURF_FALL_SPEED : -Infinity, velocity.y - halfGravity);
  if (surfHeadTap && landing === null) {
    player.vy = -0.85;
    player.surfHeadTapTicks = PIXEL_SURF_HEAD_TAP_TICKS;
  }
  player.grounded = landing !== null;
  player.pixelSurfing = Boolean(surfWall);
  player.surfWall = surfWall;
  player.edgebugSkid = floor !== null && skidImpact && Math.hypot(player.vx, player.vz) > EPSILON;

  if (edgeJumped) {
    if (input.edgejumpCrouch) {
      if (!player.crouched) {
        player.y += AIR_DUCK_LIFT;
        player.crouched = true;
      }
      player.edgejumpCrouching = true;
    }
    jump(player, 'edgejump', events, physics, competitive);
    // Crouching and jumping in the same tick lifts about 1.2 units higher (1-2 ticks longer in the air, 3-4 units
    // further), even if the bind is let go and the player stands up in midair.
    if (input.edgejumpCrouch) player.vy *= 1.011;
  }
  if (edged) events.push('edgebug');
  if (!onGround && player.grounded) {
    player.ticksSinceLanding = 0;
    noteLanding(player, fallSpeed);
    player.edgejumpCrouching = false;
    if (jumpbugAssist && !jumped && fits(player, STAND_HEIGHT, solids)) {
      player.crouched = false;
      jump(player, 'jumpbug', events, physics);
    } else if (jumpRequested && !jumped) jump(player, hopEvent(player, physics), events, physics, competitive);
    if (player.grounded && player.crouched && Boolean(input.crouch)) {
      // A settled crouch landing enters the ground movement speed immediately.
      const speed = Math.hypot(player.vx, player.vz);
      if (speed > physics.crouchSpeed) {
        const scale = physics.crouchSpeed / speed;
        player.vx *= scale;
        player.vz *= scale;
      }
    }
  }
  return events;
}
