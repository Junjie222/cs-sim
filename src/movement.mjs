import prepared from './prepared-catalog.cjs';

export const TICK_RATE = 128;
export const TICK = 1 / TICK_RATE;
export const PLAYER_RADIUS = 0.32;
export const STAND_HEIGHT = 1.78;
export const CROUCH_HEIGHT = 1.15;

export const MOVEMENT = Object.freeze({
  runSpeed: 6.25,
  maxHorizontalSpeed: 7.5, // 300 Source units per second at 40 units per metre.
  crouchSpeed: 2.6,
  // CS:GO KZTimer coefficients, with speed and impulse converted at 40 units/metre.
  groundAcceleration: 6.5,
  airAcceleration: 100,
  airSpeedCap: 30 / 40,
  friction: 5,
  stopSpeed: 2.25,
  gravity: 20,
  jumpSpeed: 301.993377 / 40,
  jumpbugBoost: 0.95,
  stepHeight: 0.42,
  edgebugFallSpeed: 4,
});

export const SOURCE_UNITS_PER_METER = 40;

const standardPhysics = Object.freeze({
  ...MOVEMENT,
  groundAcceleration: 5.5,
  airAcceleration: 12,
  friction: 5.2,
  stopSpeed: 80 / SOURCE_UNITS_PER_METER,
  stepHeight: 18 / SOURCE_UNITS_PER_METER,
  maxHorizontalSpeed: 30,
});

const standardLoadouts = new Map([[0, 215], [1, 240], [12, 250], [prepared.p250Slot, 240]].map(([slot, units]) => {
  const runSpeed = units / SOURCE_UNITS_PER_METER;
  return [slot, Object.freeze({ competitive: true, physics: Object.freeze({
    ...standardPhysics, runSpeed, crouchSpeed: runSpeed * 0.34,
  }) })];
}));

export function mirageMovement(slot, autoHop = false, overrides = null) {
  const settings = standardLoadouts.get(slot) ?? standardLoadouts.get(12);
  if (!overrides || typeof overrides !== 'object') {
    return autoHop ? { ...settings, autoHop: true } : settings;
  }
  const physics = {
    ...settings.physics,
    ...overrides,
    runSpeed: settings.physics.runSpeed,
    crouchSpeed: settings.physics.crouchSpeed,
  };
  return { competitive: true, autoHop: Boolean(autoHop), physics };
}

export const MOVEMENT_PRESETS = Object.freeze({
  'csgo-kz': Object.freeze({
    id: 'csgo-kz',
    name: 'CS:GO KZ (128t)',
    summary: 'Authentic 128-tick KZTimer air-strafe (100 AA, 450 u/s air), jumpbug, edgebug & edgejump.',
    autoHop: true,
    physics: { ...MOVEMENT, maxHorizontalSpeed: 11.25 },
  }),
  'csgo-standard': Object.freeze({
    id: 'csgo-standard',
    name: 'CS:GO Comp',
    summary: 'CS:GO/CS2 competitive weapon speed, 12 AA & Shift walk with full assist support.',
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
    physics: { ...MOVEMENT, airAcceleration: 120, airSpeedCap: 34 / 40, maxHorizontalSpeed: 16.5, friction: 4.0, groundAcceleration: 5.5 },
  }),
  'csgo-surf': Object.freeze({
    id: 'csgo-surf',
    name: 'CS:GO Surf',
    summary: 'High air control (180 AA) and smooth momentum preservation.',
    autoHop: true,
    physics: { ...MOVEMENT, airAcceleration: 180, airSpeedCap: 32 / 40, maxHorizontalSpeed: 18, friction: 4.2 },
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
    crouchSpeed: pick('crouchSpeed', 1, 6),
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
  };
}

const EPSILON = 1e-7;
const AXES = ['x', 'y', 'z'];
const CROUCH_DELTA = STAND_HEIGHT - CROUCH_HEIGHT;
const CROUCH_BRAKE = 36;
const PIXEL_SURF_GAP = 0.025;
const PIXEL_SURF_FOLLOW_GAP = 0.14;
const PIXEL_SURF_FALL_SPEED = 0.5;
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
    edgebugSkid: false,
    pixelSurfing: false,
    stepOffset: 0,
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

function fits(position, height, solids) {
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
  player.edgebugSkid = false;
  player.pixelSurfing = false;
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

export function stepThrownGrenade(grenade, map) {
  const radius = 0.055;
  grenade.vy -= MOVEMENT.gravity * TICK;
  const delta = { x: grenade.vx * TICK, y: grenade.vy * TICK, z: grenade.vz * TICK };
  const solids = map.nearbySolids?.(grenade.x, grenade.z, radius + Math.hypot(delta.x, delta.z),
    grenade.y + Math.min(0, delta.y), grenade.y + 2 * radius + Math.max(0, delta.y)) ?? map.solids;
  const hit = sweep(grenade, delta, 2 * radius, solids, radius);
  const way = hit ? hit.time : 1;
  for (const axis of AXES) grenade[axis] += delta[axis] * way;
  if (hit) {
    grenade[`v${hit.axis}`] *= -0.42;
    const onFloor = hit.axis === 'y' && hit.normal > 0;
    if (onFloor) {
      grenade.vx *= 0.75;
      grenade.vz *= 0.75;
      if (grenade.vy < 0.45) grenade.vy = 0;
    }
  }
  grenade.age += TICK;
}

const WALL_GLIDE_OFFSETS = [0.01, 0.025, 0.05, 0.085];
const MAX_WALL_SEAM = 0.15;

function followWallSeam(position, velocity, hit, remaining, height, solids) {
  const sideAxis = hit.axis === 'x' ? 'z' : 'x';
  const along = velocity[hit.axis];
  if (Math.abs(along) < 0.8 || Math.abs(velocity[sideAxis]) > Math.abs(along) * 0.35) return false;
  const tangent = { x: 0, z: 0, [hit.axis]: along };
  const wall = touchingSurfWall(position, tangent, height, solids);
  if (!wall || wall.axis !== sideAxis) return false;

  const extent = sideAxis === 'x' ? hit.solid.w : hit.solid.d;
  const face = hit.solid[sideAxis] + wall.normal * (extent / 2 + PLAYER_RADIUS);
  const distance = (face - position[sideAxis]) * wall.normal;
  if (distance <= EPSILON || distance > MAX_WALL_SEAM) return false;
  const side = { x: 0, y: 0, z: 0, [sideAxis]: wall.normal * (distance + EPSILON) };
  if (sweep(position, side, height, solids)) return false;
  const clear = { ...position, [sideAxis]: position[sideAxis] + side[sideAxis] };
  const sideSpeed = Math.max(0, velocity[sideAxis] * wall.normal) * wall.normal;
  const travel = { x: tangent.x * remaining, y: velocity.y * remaining, z: tangent.z * remaining,
    [sideAxis]: sideSpeed * remaining };
  if (!fits(clear, height, solids) || sweep(clear, travel, height, solids)) return false;
  position[sideAxis] = clear[sideAxis];
  velocity[sideAxis] = sideSpeed;
  return true;
}

function tryWallGlide(position, velocity, hit, remTime, height, solids, wallGlide) {
  const hitAxis = hit.axis;
  if (Math.abs(velocity[hitAxis]) <= 0.25) return false;
  const sideAxis = hitAxis === 'x' ? 'z' : 'x';
  const surfWall = wallGlide === true ? null : wallGlide;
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
      if (wallGlide && !glided && remAfter > EPSILON &&
          ((wallGlide === true && followWallSeam(position, velocity, hit, remAfter, height, solids)) ||
            tryWallGlide(position, velocity, hit, remAfter, height, solids, wallGlide))) {
        glided = true;
        wallGlideX = position.x - x;
        wallGlideZ = position.z - z;
        remaining = remAfter;
        continue;
      }
      hitWall = true;
      stepTop ??= top;
    }
    velocity[hit.axis] = 0;
    remaining *= 1 - time;
  }
  return { position, velocity, impactSpeed, hitWall, stepTop, wallGlideX, wallGlideZ };
}

const STAIR_JUMP_CLEARANCE = 0.26;

function movePlayer(player, height, solids, onGround, physics, wallGlide = true) {
  const origin = { x: player.x, y: player.y, z: player.z };
  const velocity = { x: player.vx, y: player.vy, z: player.vz };
  const direct = slide({ ...origin }, { ...velocity }, height, solids, wallGlide, onGround ? physics.stepHeight : 0);
  if (!direct.hitWall) return direct;

  // On ground: step up walkable steps up to physics.stepHeight.
  // While rising right after a jump (e.g. jumping up discrete stair AABBs instead of a
  // Source playerclip ramp): smoothly clear low stair risers (<= 26 cm) without losing
  // horizontal speed or upward jump impulse.
  const canStepRise = !onGround && velocity.y > 0;
  if (!onGround && !canStepRise) return direct;
  const maxLift = onGround ? physics.stepHeight : Math.min(physics.stepHeight, STAIR_JUMP_CLEARANCE);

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

function adjustStance(player, crouch, onGround, solids) {
  if (crouch && !player.crouched) {
    if (!onGround) player.y += CROUCH_DELTA;
    player.crouched = true;
    return false;
  }
  if (crouch || !player.crouched) return false;

  const standingFeet = onGround ? player.y : player.y - CROUCH_DELTA;
  const reachableFloor = onGround ? player.y : floorBetween(player, standingFeet, solids);
  const position = { ...player, y: reachableFloor ?? standingFeet };
  if (!fits(position, STAND_HEIGHT, solids)) return false;

  player.y = position.y;
  player.crouched = false;
  return !onGround && reachableFloor !== null;
}

/** Friction of one tick on the ground. */
function slowOnGround(player, physics, competitive) {
  const speed = Math.hypot(player.vx, player.vz);
  if (speed === 0) return;
  let left = Math.max(0, speed - Math.max(speed, physics.stopSpeed) * physics.friction * TICK);
  // Crouching while still running fast brakes harder, down to the crouching speed and no further.
  if (player.crouched && !competitive && left > physics.crouchSpeed) left = Math.max(physics.crouchSpeed, left - CROUCH_BRAKE * TICK);
  const kept = left / speed;
  player.vx *= kept;
  player.vz *= kept;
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

function accelerate(player, input, onGround, crouched, physics, competitive) {
  const wish = wishDirection(player, input);
  if (!wish) return;
  const along = player.vx * wish.x + player.vz * wish.z;
  const reach = Math.min(1, wish.magnitude);
  // Crouching lowers the wanted speed only on the ground; in the air a crouched strafe keeps the full run speed.
  const goal = reach * (onGround && crouched ? physics.crouchSpeed : physics.runSpeed * (input.walk ? 0.52 : 1));
  const missing = (onGround ? goal : Math.min(physics.airSpeedCap, goal)) - along;
  if (missing <= 0) return;
  const gain = (onGround ? physics.groundAcceleration : physics.airAcceleration) * goal * TICK;
  const part = Math.min(missing, gain);
  player.vx += part * wish.x;
  player.vz += part * wish.z;
}

function jump(player, event, events, physics, competitive = false) {
  if (competitive) {
    const speed = Math.hypot(player.vx, player.vz);
    const cap = physics.runSpeed * 1.1;
    if (speed > cap) {
      player.vx *= cap / speed;
      player.vz *= cap / speed;
    }
  }
  player.vy = physics.jumpSpeed * (event === 'jumpbug' ? physics.jumpbugBoost : 1);
  player.grounded = false;
  player.edgebugSkid = false;
  player.pixelSurfing = false;
  player.ticksSinceLanding = Infinity;
  events.push(event);
}

function hopEvent(player, physics) {
  const speed = Math.hypot(player.vx, player.vz);
  return player.ticksSinceLanding <= 1 && speed >= physics.runSpeed * 0.8 ? 'bhop' : 'jump';
}

function touchingSurfWall(position, velocity, height, solids, previous) {
  const axis = previous?.axis ?? (Math.abs(velocity.z) >= 0.8 && Math.abs(velocity.x) <= 0.2 ? 'x'
    : Math.abs(velocity.x) >= 0.8 && Math.abs(velocity.z) <= 0.2 ? 'z' : null);
  if (!axis) return null;
  const tangent = axis === 'x' ? 'z' : 'x';
  if (previous && (Math.abs(velocity[tangent]) < 0.8 || velocity[axis] * previous.normal > 0.2)) return null;
  const span = axis === 'x' ? 'w' : 'd';
  const length = axis === 'x' ? 'd' : 'w';
  let closest = previous ? PIXEL_SURF_FOLLOW_GAP : PIXEL_SURF_GAP;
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
    if (previous && (normal !== previous.normal || Math.abs(coordinate - previous.coordinate) > PIXEL_SURF_FOLLOW_GAP)) continue;
    closest = gap;
    wall = { axis, normal, coordinate };
  }
  return wall;
}

/** Advance one 128 Hz tick. Position is the center of the hull's feet, in meters. */
export function stepPlayer(player, input, solids, { autoHop = false, physics: customPhysics, competitive = false } = {}) {
  const physics = customPhysics ? resolvePhysics(customPhysics) : MOVEMENT;
  const events = [];
  player.yaw = input.yaw ?? player.yaw;
  player.pitch = input.pitch ?? player.pitch;
  player.stepOffset = 0;
  player.wallGlideX = player.wallGlideZ = 0;
  if (player.noclipOrigin) {
    fly(player, input);
    return events;
  }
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
  const support = !noStand && player.vy <= 0 ? floorBetween(player, player.y - groundTolerance, solids) : null;
  let onGround = support !== null;
  if (onGround) player.y = support;

  const jumpbugAssist = !noStand && input.jumpbugAssist && !onGround && player.vy < 0;
  const assistRange = player.crouched ? CROUCH_DELTA : Math.max(0.06, (-player.vy + physics.gravity * TICK) * TICK * 2);
  const timedAssist = jumpbugAssist
    && floorBetween(player, player.y - assistRange, solids) !== null;
  const assistRelease = timedAssist && player.crouched;
  const assistCrouch = jumpbugAssist && player.crouched;
  const crouchDown = !assistRelease && (Boolean(input.crouch) || timedAssist || assistCrouch);
  const releasedCrouch = player.previousCrouch && !crouchDown;
  player.previousCrouch = crouchDown;

  const landedUncrouching = adjustStance(player, crouchDown, onGround, solids) && !noStand;
  if (landedUncrouching && player.vy <= 0) {
    player.ticksSinceLanding = 0;
    onGround = true;
  }
  const jumpRequested = manualJump || (assistRelease && landedUncrouching);
  const height = player.crouched ? CROUCH_HEIGHT : STAND_HEIGHT;
  const pixelSurf = Boolean(input.pixelSurf);
  const previousSurfWall = player.pixelSurfing ? player.surfWall : null;
  const surfJump = input.allowSurfJump && pixelSurf && player.pixelSurfing && freshJump &&
    touchingSurfWall(player, { x: player.vx, z: player.vz }, height, solids, previousSurfWall);
  const jumped = (onGround && jumpRequested) || surfJump;
  if (jumped) {
    const jumpbug = landedUncrouching && (releasedCrouch || assistRelease) && player.vy < 0;
    jump(player, jumpbug ? 'jumpbug' : surfJump ? 'jump' : hopEvent(player, physics), events, physics, competitive);
    onGround = false;
  } else if (onGround) {
    player.vy = 0;
    slowOnGround(player, physics, competitive);
    if (!landedUncrouching) player.ticksSinceLanding++;
  }

  const halfGravity = physics.gravity * TICK / 2;
  const creativeSurf = pixelSurf && input.pixelSurfMode === 'creative';
  const surfContact = pixelSurf && player.pixelSurfing && !onGround && player.vy <= 0
    ? touchingSurfWall(player, { x: player.vx, z: player.vz }, height, solids, previousSurfWall) : null;
  const lockedWall = creativeSurf && surfContact;
  if (lockedWall) player.vy = 0;
  else if (!onGround) player.vy -= halfGravity;
  accelerate(player, input, onGround, player.crouched && (input.crouch || !jumpbugAssist), physics, competitive);
  if (lockedWall) player[`v${lockedWall.axis}`] = 0;
  const horizontalSpeed = Math.hypot(player.vx, player.vz);
  if (horizontalSpeed > physics.maxHorizontalSpeed) {
    const scale = physics.maxHorizontalSpeed / horizontalSpeed;
    player.vx *= scale;
    player.vz *= scale;
  }
  const movement = movePlayer(player, height, solids, onGround, physics, pixelSurf ? surfContact : true);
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
  const surfWall = pixelSurf && !onGround && !edged && floor === null && (velocity.y < 0 || lockedWall)
    ? touchingSurfWall(position, velocity, height, solids, surfContact) : null;
  let holdHeight = false;
  if (creativeSurf && surfWall) {
    const flush = { ...position, [surfWall.axis]: surfWall.coordinate };
    const touch = { x: flush.x - position.x, y: 0, z: flush.z - position.z };
    const obstacle = sweep(position, touch, height, solids);
    if ((!obstacle || obstacle.time >= 1 - EPSILON) && fits(flush, height, solids)) {
      position[surfWall.axis] = surfWall.coordinate;
      velocity[surfWall.axis] = 0;
      holdHeight = true;
    }
  }
  if (onGround && landing !== null && !landedUncrouching) {
    player.stepOffset = landing - player.y;
    player.wallGlideX = movement.wallGlideX;
    player.wallGlideZ = movement.wallGlideZ;
  }
  player.x = position.x;
  player.y = landing ?? position.y;
  player.z = position.z;
  player.vx = velocity.x;
  player.vz = velocity.z;
  player.vy = landing !== null || edged || holdHeight ? 0 : Math.max(surfWall ? -PIXEL_SURF_FALL_SPEED : -Infinity, velocity.y - halfGravity);
  player.grounded = landing !== null;
  player.pixelSurfing = Boolean(surfWall);
  player.surfWall = surfWall;
  player.edgebugSkid = floor !== null && skidImpact && Math.hypot(player.vx, player.vz) > EPSILON;

  if (edgeJumped) {
    if (input.edgejumpCrouch && !player.crouched) {
      player.y += CROUCH_DELTA;
      player.crouched = true;
    }
    jump(player, 'edgejump', events, physics, competitive);
  }
  if (edged) events.push('edgebug');
  if (!onGround && player.grounded) {
    player.ticksSinceLanding = 0;
    if (jumpbugAssist && !jumped && fits(player, STAND_HEIGHT, solids)) {
      player.crouched = false;
      jump(player, 'jumpbug', events, physics);
    } else if (jumpRequested && !jumped) jump(player, hopEvent(player, physics), events, physics, competitive);
  }
  return events;
}
