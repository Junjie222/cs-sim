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

const standardLoadouts = new Map([[0, 215], [1, 240], [12, 250]].map(([slot, units]) => {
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
    stepHeight: pick('stepHeight', 0.1, 0.8),
    edgebugFallSpeed: pick('edgebugFallSpeed', 1, 12),
  };
}

const EPSILON = 1e-7;
const AXES = ['x', 'y', 'z'];
const CROUCH_DELTA = STAND_HEIGHT - CROUCH_HEIGHT;
const CROUCH_BRAKE = 36;
const PIXEL_SURF_GAP = 0.025;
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

function coversFeet(solid, { x, z }) {
  return Math.abs(x - solid.x) < solid.w / 2 + PLAYER_RADIUS - EPSILON
    && Math.abs(z - solid.z) < solid.d / 2 + PLAYER_RADIUS - EPSILON;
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
  return !solids.some((solid) => coversFeet(solid, position)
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
function sweep(position, delta, height, solids) {
  let hit = null;
  for (const solid of solids) {
    const min = {
      x: solid.x - solid.w / 2 - PLAYER_RADIUS,
      y: solid.y - solid.h / 2 - height,
      z: solid.z - solid.d / 2 - PLAYER_RADIUS,
    };
    const max = {
      x: solid.x + solid.w / 2 + PLAYER_RADIUS,
      y: solid.y + solid.h / 2,
      z: solid.z + solid.d / 2 + PLAYER_RADIUS,
    };
    let entry = -Infinity;
    let exit = Infinity;
    let hitAxis;

    for (const axis of AXES) {
      const start = position[axis];
      const move = delta[axis];
      if (Math.abs(move) < EPSILON) {
        // A hull touching a face can move freely parallel to it.
        if (start <= min[axis] + EPSILON || start >= max[axis] - EPSILON) {
          exit = -Infinity;
          break;
        }
        continue;
      }

      const near = ((move > 0 ? min[axis] : max[axis]) - start) / move;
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
      };
    }
  }
  return hit;
}

const WALL_GLIDE_OFFSETS = [0.01, 0.025, 0.05, 0.085];

function tryWallGlide(position, velocity, hitAxis, remTime, height, solids) {
  if (Math.abs(velocity[hitAxis]) <= 0.25) return false;
  const sideAxis = hitAxis === 'x' ? 'z' : 'x';
  const sideVel = velocity[sideAxis];
  const dirs = Math.abs(sideVel) > 0.05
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
      const sideDelta = {
        x: sideAxis === 'x' ? shift : 0,
        y: 0,
        z: sideAxis === 'z' ? shift : 0,
      };
      if (sweep(position, sideDelta, height, solids)) continue;
      const cand = { ...position, [sideAxis]: position[sideAxis] + shift };
      if (!fits(cand, height, solids)) continue;
      const fwdHit = sweep(cand, remDelta, height, solids);
      if (!fwdHit || (fwdHit.axis !== hitAxis && fwdHit.time > 0.2) || fwdHit.time > 0.7) {
        position[sideAxis] = cand[sideAxis];
        return true;
      }
    }
  }
  return false;
}

function slide(position, velocity, height, solids, allowWallGlide = true) {
  let remaining = TICK;
  let impactSpeed = 0;
  let hitWall = false;
  let glided = false;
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
      if (allowWallGlide && !glided && remAfter > EPSILON &&
          tryWallGlide(position, velocity, hit.axis, remAfter, height, solids)) {
        glided = true;
        remaining = remAfter;
        continue;
      }
      hitWall = true;
    }
    velocity[hit.axis] = 0;
    remaining *= 1 - time;
  }
  return { position, velocity, impactSpeed, hitWall };
}

const STAIR_JUMP_CLEARANCE = 0.26;

function movePlayer(player, height, solids, onGround, physics, allowWallGlide = true) {
  const origin = { x: player.x, y: player.y, z: player.z };
  const velocity = { x: player.vx, y: player.vy, z: player.vz };
  const direct = slide({ ...origin }, { ...velocity }, height, solids, allowWallGlide);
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

  const raised = { ...origin, y: origin.y + lift };
  const stepVel = canStepRise ? { x: velocity.x, y: 0, z: velocity.z } : { ...velocity };
  const step = slide(raised, stepVel, height, solids, allowWallGlide);
  const stepFloor = floorBetween(step.position, origin.y, solids);
  if (stepFloor === null || stepFloor <= origin.y + EPSILON) return direct;
  if (canStepRise && stepFloor > origin.y + maxLift + EPSILON) return direct;

  const directDistance = Math.hypot(direct.position.x - origin.x, direct.position.z - origin.z);
  const stepDistance = Math.hypot(step.position.x - origin.x, step.position.z - origin.z);
  if (stepDistance <= directDistance + EPSILON) return direct;

  if (canStepRise) {
    const clearedY = Math.max(stepFloor, direct.position.y);
    const settle = { x: 0, y: clearedY - step.position.y, z: 0 };
    const obstruction = sweep(step.position, settle, height, solids);
    if (obstruction && obstruction.time < 1 - EPSILON) return direct;
    step.position.y = clearedY;
    step.velocity.y = velocity.y;
    return step;
  }

  const settle = { x: 0, y: stepFloor - step.position.y, z: 0 };
  const obstruction = sweep(step.position, settle, height, solids);
  if (obstruction && obstruction.time < 1 - EPSILON) return direct;
  step.position.y = stepFloor;
  return step;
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
  player.vy = physics.jumpSpeed * (event === 'jumpbug' ? 1.12 : 1);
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

function touchingSurfWall(position, velocity, height, solids) {
  for (const solid of solids) {
    if (position.y >= solid.y + solid.h / 2 - EPSILON || position.y + height <= solid.y - solid.h / 2 + EPSILON) continue;
    const dx = Math.abs(position.x - solid.x) - solid.w / 2 - PLAYER_RADIUS;
    const dz = Math.abs(position.z - solid.z) - solid.d / 2 - PLAYER_RADIUS;
    if (Math.abs(dx) <= PIXEL_SURF_GAP && dz < -PIXEL_SURF_GAP && Math.abs(velocity.z) >= 0.8 && Math.abs(velocity.x) <= 0.2) {
      return { axis: 'x', coordinate: solid.x + Math.sign(position.x - solid.x) * (solid.w / 2 + PLAYER_RADIUS) };
    }
    if (Math.abs(dz) <= PIXEL_SURF_GAP && dx < -PIXEL_SURF_GAP && Math.abs(velocity.x) >= 0.8 && Math.abs(velocity.z) <= 0.2) {
      return { axis: 'z', coordinate: solid.z + Math.sign(position.z - solid.z) * (solid.d / 2 + PLAYER_RADIUS) };
    }
  }
  return null;
}

/** Advance one 128 Hz tick. Position is the center of the hull's feet, in meters. */
export function stepPlayer(player, input, solids, { autoHop = false, physics: customPhysics, competitive = false } = {}) {
  const physics = customPhysics ? resolvePhysics(customPhysics) : MOVEMENT;
  const events = [];
  player.yaw = input.yaw ?? player.yaw;
  player.pitch = input.pitch ?? player.pitch;
  player.stepOffset = 0;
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
  const surfJump = input.allowSurfJump && pixelSurf && player.pixelSurfing && freshJump &&
    touchingSurfWall(player, { x: player.vx, z: player.vz }, height, solids);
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
  const lockedWall = creativeSurf && player.pixelSurfing && !onGround && player.vy <= 0
    ? touchingSurfWall(player, { x: player.vx, z: player.vz }, height, solids) : null;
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
  const { position, velocity, impactSpeed } = movePlayer(player, height, solids, onGround, physics, !pixelSurf);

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
    ? touchingSurfWall(position, velocity, height, solids) : null;
  let holdHeight = false;
  if (creativeSurf && surfWall) {
    const flush = { ...position, [surfWall.axis]: surfWall.coordinate };
    if (fits(flush, height, solids)) {
      position[surfWall.axis] = surfWall.coordinate;
      velocity[surfWall.axis] = 0;
      holdHeight = true;
    }
  }
  if (onGround && landing !== null && !landedUncrouching) player.stepOffset = landing - player.y;
  player.x = position.x;
  player.y = landing ?? position.y;
  player.z = position.z;
  player.vx = velocity.x;
  player.vz = velocity.z;
  player.vy = landing !== null || edged || holdHeight ? 0 : Math.max(surfWall ? -PIXEL_SURF_FALL_SPEED : -Infinity, velocity.y - halfGravity);
  player.grounded = landing !== null;
  player.pixelSurfing = Boolean(surfWall);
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
