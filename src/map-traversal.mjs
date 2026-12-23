import { CROUCH_HEIGHT, MOVEMENT, PLAYER_RADIUS, SOURCE_UNITS_PER_METER, STAND_HEIGHT, TICK, standingPosition } from './movement.mjs';

const coordinate = point => Array.isArray(point) && point.length === 3 &&
  point.every(n => Number.isFinite(n) && Math.abs(n) <= 10000);

function validPortal(portal) {
  return [portal?.min, portal?.max, portal?.destination].every(coordinate) &&
    portal.max.every((n, i) => n > portal.min[i] && n - portal.min[i] <= 120) &&
    (portal.yaw === undefined || (Number.isFinite(portal.yaw) && Math.abs(portal.yaw) <= Math.PI * 2)) &&
    (portal.hull === undefined || typeof portal.hull === 'boolean') &&
    (portal.clearVelocity === undefined || typeof portal.clearVelocity === 'boolean') &&
    (portal.allowAirDestination === undefined || typeof portal.allowAirDestination === 'boolean');
}

function validLadder(row) {
  if (!coordinate(row?.bottom) || !coordinate(row.top) || !Number.isFinite(row.width) ||
      row.width < 0.1 || row.width > 4 || !Array.isArray(row.normal) || row.normal.length !== 2 ||
      !row.normal.every(Number.isFinite) || Math.abs(Math.hypot(...row.normal) - 1) > 0.001) return false;
  const height = row.top[1] - row.bottom[1];
  return height >= 0.5 && height <= 30 &&
    Math.hypot(row.top[0] - row.bottom[0], row.top[2] - row.bottom[2]) <= height * 0.5 &&
    (row.reach === undefined || (Number.isFinite(row.reach) && row.reach >= 0.3 && row.reach <= 1.5)) &&
    (row.landing === undefined || (coordinate(row.landing) &&
      Math.hypot(...row.landing.map((value, axis) => value - row.top[axis])) < 2));
}

function prepareAscender(row) {
  const points = row?.points;
  if (!Array.isArray(points) || points.length < 2 || points.length > 128 || !points.every(coordinate)) return null;
  const speed = row.speed ?? 6.75; // BP_RopeAscender's default RunSpeed is 675 cm/s.
  if (!Number.isFinite(speed) || speed <= 0 || speed > 25 || ![undefined, 0, 1].includes(row.autoStart)) return null;
  const segments = [];
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1], to = points[i];
    const delta = to.map((n, axis) => n - from[axis]);
    const distance = Math.hypot(...delta);
    if (distance < 0.01 || distance > 150 || length + distance > 180) return null;
    segments.push({ from, delta, distance, start: length });
    length += distance;
  }
  const [x, y, z] = points.at(-1).map((v, axis) => v - points[0][axis]);
  const verticalDirection = Math.abs(y) > Math.hypot(x, z) ? Math.sign(y) : 0;
  return { segments, length, speed, verticalDirection, autoStart: row.autoStart };
}

export async function loadMapTraversal(file, code, sceneHash) {
  if (!(file instanceof Blob) || file.size > 32 * 1024 || !/^[0-9a-f]{64}$/.test(sceneHash)) return undefined;
  const data = JSON.parse(await file.text());
  if (data?.schema !== 'valorant-source-traversal-1' || data.codename !== code || data.scene !== sceneHash ||
      !Array.isArray(data.portals) || data.portals.length > 64 || !data.portals.every(validPortal)) return undefined;
  const rawAscenders = data.ascenders ?? [];
  if (!Array.isArray(rawAscenders) || rawAscenders.length > 40) return undefined;
  const ascenders = rawAscenders.map(prepareAscender);
  if (ascenders.includes(null)) return undefined;
  const ladders = data.ladders ?? [];
  if (!Array.isArray(ladders) || ladders.length > 40 || !ladders.every(validLadder)) return undefined;
  return { portals: data.portals, ascenders, ladders };
}

// Ladders feel as in Counter-Strike: pushing into the ladder climbs, strafing slides along it at full speed but hardly while
// climbing, a jump leaves it at 270 u/s, and moving away from it at its foot walks off.
const LADDER_SPEED = 200 / SOURCE_UNITS_PER_METER;
const ladderReach = PLAYER_RADIUS + 0.10;
const ladderSideReach = PLAYER_RADIUS * 0.5;
const LADDER_TOP_REACH = 0.40;
const LADDER_TOP_HOLD = LADDER_TOP_REACH - 0.02;
// A ladder may reach further out (a ledge in front of its rails); the climber then eases in to here.
const LADDER_CLIMB_GAP = ladderReach - 0.1;
const LADDER_EASE_SPEED = 1.5;
const LADDER_OUTWARD_SLACK = 0.45;
// Walking out over the top of a ladder catches it, as the Source hull does when it sweeps into the ladder volume.
const TOP_MOUNT_BEHIND = PLAYER_RADIUS + 0.25;
const GRAVITY = MOVEMENT.gravity;

const JUMP = 270 / SOURCE_UNITS_PER_METER;
const DRIFT = 0.2; // sideways share left while climbing
const EPS = 1e-9; // rounding must not decide between along and away, nor at exactly 45 degrees

// The push of the keys is split into a part into the ladder, which becomes height, and a part along it.
function climb({ forward, strafe, yaw, pitch, nx, nz, speed, atFoot }) {
  const sin = Math.sin(yaw), cos = Math.cos(yaw), level = forward * Math.cos(pitch);
  const px = strafe * cos - level * sin, pz = -strafe * sin - level * cos;
  const into = -(px * nx + pz * nz);
  let along = px * nz - pz * nx; // on the level tangent (nz, -nx)
  if (into > EPS && into + EPS >= Math.abs(along)) along *= DRIFT;
  const leaves = Boolean(atFoot) && into < -EPS;
  const out = leaves ? speed : 0;
  let y = leaves ? 0 : (into + forward * Math.sin(pitch)) * speed;
  if (atFoot) y = Math.max(0, y);
  along *= speed;
  // + 0 turns -0 into 0.
  return { x: along * nz + out * nx + 0, y: y + 0, z: out * nz - along * nx + 0, leaves };
}

function pushOff(nx, nz) {
  return { x: nx * JUMP + 0, y: 0, z: nz * JUMP + 0 };
}

function ladderCenter(ladder, y) {
  const { bottom, top } = ladder;
  const t = Math.max(0, Math.min(1, (y - bottom[1]) / (top[1] - bottom[1])));
  return [bottom[0] + t * (top[0] - bottom[0]), bottom[2] + t * (top[2] - bottom[2])];
}

function approachLadder(player, ladders, wishX, wishZ) {
  for (const ladder of ladders) {
    const [nx, nz] = ladder.normal;
    if (wishX * nx + wishZ * nz >= -0.42 * Math.hypot(wishX, wishZ) ||
        player.y < ladder.bottom[1] - 0.16 || player.y > ladder.top[1] + LADDER_TOP_REACH) continue;
    const hopped = player.ladderHopped === ladder;
    // After letting go over an open top the ladder catches only feet that are below its top again, as in Source. One who came
    // down on the rails stands there, as on CS:GO's solid ladders.
    if (hopped && player.y > ladder.top[1] - (player.grounded ? 0.05 : 0)) continue;
    const [x, z] = ladderCenter(ladder, player.y);
    const dx = player.x - x, dz = player.z - z;
    const gap = dx * nx + dz * nz;
    // The hop with W held can end up over the rails instead of in front of them.
    if (gap >= (hopped && !player.grounded ? -0.12 : 0.02) && gap <= (ladder.reach ?? ladderReach) && Math.abs(dx * nz - dz * nx) <= ladder.width / 2 + ladderSideReach) {
      return { ladder, gap };
    }
  }
}

function mountFromTop(player, ladders, wishX, wishZ) {
  const wish = Math.hypot(wishX, wishZ);
  if (wish < 1e-6) return undefined;
  for (const ladder of ladders) {
    const [nx, nz] = ladder.normal;
    const floor = Math.min(ladder.top[1], ladder.landing?.[1] ?? ladder.top[1]);
    if (wishX * nx + wishZ * nz < 0.42 * wish || player.y < floor - 0.1 ||
        player.y > Math.max(ladder.top[1], ladder.landing?.[1] ?? -Infinity) + 0.1) continue;
    const [x, z] = ladderCenter(ladder, ladder.top[1]);
    const dx = player.x - x, dz = player.z - z;
    const gap = dx * nx + dz * nz;
    if (gap < 0.02 && gap >= -TOP_MOUNT_BEHIND && Math.abs(dx * nz - dz * nx) <= ladder.width / 2) {
      return { ladder, gap, mounting: true };
    }
  }
}

// Landings beside or in front of the rails (hatches) cannot be reached by stepping off the top; the climber
// is carried across to them instead. An `open` ladder has no floor there at all: it holds on to LADDER_TOP_REACH above its
// top, so that a turn, a strafe or a jump there still leaves with the ladder's speed.
function landingBehind(ladder) {
  if (!ladder.landing) return !ladder.open;
  const [x, z] = ladderCenter(ladder, ladder.top[1]);
  return (ladder.landing[0] - x) * ladder.normal[0] + (ladder.landing[2] - z) * ladder.normal[1] < -0.1;
}

const FLOOR_PROBE = PLAYER_RADIUS * 0.75;
const FLOOR_HEIGHT_SLACK = 0.07;

/**
 * Whether a ladder's landing is a floor to stand on, and not the narrow top of the ladder's own rails or a lip the hull only
 * overhangs: more than half of the ground under the hull has to be there.
 */
export function landingHasFloor([x, y, z], nearbySolids) {
  const solids = nearbySolids(x, z, PLAYER_RADIUS, y - 0.1, y + 0.1)
    .filter(s => !s.landingEdges && Math.abs(s.y + s.h / 2 - y) < FLOOR_HEIGHT_SLACK);
  let held = 0;
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
    const px = x + i * FLOOR_PROBE / 2, pz = z + j * FLOOR_PROBE / 2;
    if (solids.some(s => Math.abs(px - s.x) <= s.w / 2 + 0.01 && Math.abs(pz - s.z) <= s.d / 2 + 0.01)) held++;
  }
  return held >= 13;
}

/** Whether a landing is the ladder's own rails: level with the top, and no floor there. */
export const landingOnRails = ({ top, landing }, nearbySolids) => Math.abs(landing[1] - top[1]) <= 0.12 && !landingHasFloor(landing, nearbySolids);

/**
 * The ladders of a map without the landings on their own rails, which packs made before 2026-12-22 can hold: the climber was
 * carried onto those and lost all speed. Those ladders are `open` at the top instead. With `holdTop` (CS:GO maps, whose landings
 * lie so close that the hop has little speed) a ladder with a floor behind it also `hold`s on over its top, so that a flick or a
 * jump that comes a little late still has the ladder's speed; with W held the climber hops onto the floor as before.
 */
export function checkLadderLandings(ladders, nearbySolids, { holdTop = false } = {}) {
  if (!nearbySolids || !ladders?.some(ladder => ladder.landing)) return ladders;
  return ladders.map(ladder => {
    if (!ladder.landing || !landingOnRails(ladder, nearbySolids)) return holdTop && ladder.landing && landingBehind(ladder) ? { ...ladder, hold: true } : ladder;
    const { landing, ...rest } = ladder;
    return { ...rest, open: true };
  });
}

function leaveLadderAtTop(player, contact, nearbySolids, exitSpeed = LADDER_SPEED) {
  const { ladder } = contact;
  if (!ladder.landing || !nearbySolids) return false;
  const [x, y, z] = ladder.landing;
  const floor = contact.exitFloor ?? standingPosition({ x, y, z },
    nearbySolids(x, z, PLAYER_RADIUS + 0.1, y - 0.1, y + STAND_HEIGHT + 0.1));
  if (!floor) return false;
  const dx = x - player.x, dz = z - player.z;
  const distance = Math.hypot(dx, dz);
  const height = player.crouched ? CROUCH_HEIGHT : STAND_HEIGHT;
  const speed = Math.max(LADDER_SPEED, exitSpeed);
  const travel = Math.min(1, speed * TICK / Math.max(distance, 1e-6));
  const nextX = player.x + dx * travel, nextZ = player.z + dz * travel;
  const step = speed * TICK;
  const heightChange = Math.max(-step, Math.min(step, floor.y - player.y));
  const nextY = distance < 1e-6 ? player.y + heightChange : player.y;
  if (blockedAt(nearbySolids, nextX, nextY, nextZ, height)) return false;
  contact.exitFloor = floor;
  const landed = distance < 1e-6 && Math.abs(nextY - floor.y) < 1e-6;
  const vx = dx * travel / TICK;
  const vz = dz * travel / TICK;
  Object.assign(player, { x: nextX, y: nextY, z: nextZ, vx, vz,
    vy: landed || distance >= 1e-6 ? 0 : heightChange / TICK });
  if (landed) {
    Object.assign(player, { ladder: null, ladderExit: ladder, grounded: true, ticksSinceLanding: 0 });
  }
  return true;
}

// Climbing past the top of the ladder lets go with the climb speed still upward, as Source does when the hull
// leaves the ladder volume. Pushing into the ladder carries the hop onto the floor behind the top.
function hopOffTop(player, ladder, x, y, z, lift, pushing, alongX, alongZ) {
  let vx = alongX, vz = alongZ;
  if (pushing && ladder.landing) {
    const dx = ladder.landing[0] - x, dz = ladder.landing[2] - z;
    const distance = Math.hypot(dx, dz);
    const rise = y - ladder.landing[1];
    const airtime = (lift + Math.sqrt(lift * lift + 2 * GRAVITY * Math.max(0, rise))) / GRAVITY;
    const speed = Math.min(LADDER_SPEED, distance / Math.max(airtime, 0.05));
    if (distance > 1e-6) { vx += dx / distance * speed; vz += dz / distance * speed; }
  }
  Object.assign(player, { x, y, z, vx, vy: lift, vz, ladder: null, ladderCooldown: 0.25, grounded: false,
    pixelSurfing: false, edgebugSkid: false, stepOffset: 0 });
}

export function stepLadder(player, { forward = 0, strafe = 0, jump = false, walk = false, crouch = false, ladderScale = 1 }, ladders, nearbySolids) {
  if (!ladders?.length || player.noclipOrigin || player.ascender) {
    player.ladder = null;
    player.ladderExit = null;
    return false;
  }
  if (player.ladderCooldown > 0) {
    player.ladderCooldown -= TICK;
    return false;
  }
  // Forward and strafe each push at the climb speed, so looking about 45 degrees off the ladder while holding W+A or W+D
  // climbs at about 283 u/s (the fast ladder).
  const sinY = Math.sin(player.yaw), cosY = Math.cos(player.yaw);
  const pitch = player.pitch ?? 0;
  const scale = (walk ? 0.52 : (crouch ? 0.34 : 1)) * ladderScale;
  const ahead = Math.max(-1, Math.min(1, forward)) * scale, aside = Math.max(-1, Math.min(1, strafe)) * scale;
  const level = ahead * Math.cos(pitch) * LADDER_SPEED;
  const wishX = cosY * aside * LADDER_SPEED - sinY * level, wishZ = -sinY * aside * LADDER_SPEED - cosY * level;
  if (player.ladderExit) {
    const [x, y, z] = player.ladderExit.landing;
    if (player.y >= y - 0.3 && Math.hypot(player.x - x, player.z - z) < 1.25) return false;
    player.ladderExit = null;
  }
  const moving = forward !== 0 || strafe !== 0;
  const contact = player.ladder ??
    (!jump && moving && (approachLadder(player, ladders, wishX, wishZ) ?? mountFromTop(player, ladders, wishX, wishZ)));
  if (!contact) return false;

  const { ladder } = contact;
  if (player.ladderHopped && (player.ladderHopped !== ladder || (player.grounded && player.y < ladder.top[1] - 0.05))) player.ladderHopped = null;
  const [nx, nz] = ladder.normal;
  if (jump) {
    const out = pushOff(nx, nz);
    Object.assign(player, { ladder: null, ladderCooldown: 0.25, grounded: false, previousJump: true,
      vx: out.x, vy: out.y, vz: out.z });
    return true;
  }
  player.previousJump = false;
  // Letting go of crouch after crouch-jumping onto a ladder stands the player up again, at full speed.
  if (crouch) player.crouched = true;
  else if (player.crouched && !blockedAt(nearbySolids, player.x, player.y, player.z, STAND_HEIGHT)) {
    player.crouched = false;
  }
  const height = player.crouched ? CROUCH_HEIGHT : STAND_HEIGHT;

  if (contact.mounting) {
    // Step out over the top until the hull hangs in front of the rails, then climb as usual.
    const target = Math.min(contact.gap + LADDER_SPEED * TICK, LADDER_CLIMB_GAP);
    const x = player.x + nx * (target - contact.gap), z = player.z + nz * (target - contact.gap);
    if (blockedAt(nearbySolids, x, player.y, z, height)) {
      player.ladder = null;
      player.ladderCooldown = 0.18;
      return false;
    }
    if (target >= LADDER_CLIMB_GAP) delete contact.mounting;
    contact.gap = target;
    Object.assign(player, { x, z, vx: (x - player.x) / TICK, vy: 0, vz: (z - player.z) / TICK, ladder: contact,
      grounded: false, pixelSurfing: false, edgebugSkid: false, stepOffset: 0 });
    return true;
  }

  const atFoot = player.y <= ladder.bottom[1] + 1e-3 || blockedAt(nearbySolids, player.x, player.y - 0.02, player.z, height);
  const move = climb({ forward: ahead, strafe: aside, yaw: player.yaw, pitch, nx, nz, speed: LADDER_SPEED, atFoot });
  const { x: alongX, y: lift, z: alongZ } = move;
  if (move.leaves) {
    Object.assign(player, { ladder: null, ladderCooldown: 0.1, vx: alongX, vy: 0, vz: alongZ });
    return false;
  }
  const sideways = alongX * nz - alongZ * nx;
  const pushingIn = wishX * nx + wishZ * nz < 0;
  if (!landingBehind(ladder) && lift > 0 && (contact.exitFloor || player.y >= ladder.top[1]) &&
      leaveLadderAtTop(player, contact, nearbySolids, Math.abs(lift))) return true;
  const y = player.y + lift * TICK;
  if (y < ladder.bottom[1] - 0.08 || y > ladder.top[1] + LADDER_TOP_REACH) {
    if (lift > 0 && ladder.open) player.ladderHopped = ladder;
    Object.assign(player, { ladder: null, ladderCooldown: 0.22, vx: alongX, vy: lift, vz: alongZ });
    return false;
  }
  const [priorX, priorZ] = ladderCenter(ladder, player.y);
  const [centerX, centerZ] = ladderCenter(ladder, y);
  const side = (player.x - priorX) * nz - (player.z - priorZ) * nx;
  const slide = side + sideways * TICK;
  if (Math.abs(slide) > ladder.width / 2 + ladderSideReach) {
    // Slid off the side: the ladder lets go and the move carries on under gravity.
    Object.assign(player, { ladder: null, ladderCooldown: 0.18, vx: alongX, vy: lift, vz: alongZ });
    return false;
  }
  if (ladder.open && contact.gap < 0.02) contact.gap = Math.min(0.02, contact.gap + LADDER_EASE_SPEED * TICK);
  let x = centerX + nx * contact.gap + nz * slide;
  let z = centerZ + nz * contact.gap - nx * slide;
  if (blockedAt(nearbySolids, x, y, z, height)) {
    // Treads, ledges and hatch lips can sit in the climb path. Step outward until the hull fits, as far as
    // LADDER_OUTWARD_SLACK beyond the ladder's reach, and release the ladder only if nothing fits.
    const limit = (ladder.reach ?? ladderReach) + LADDER_OUTWARD_SLACK - contact.gap;
    let clearance = 0;
    for (let step = 0.04; step <= limit + 1e-9; step += 0.04) {
      if (!blockedAt(nearbySolids, x + nx * step, y, z + nz * step, height)) { clearance = step; break; }
    }
    if (clearance <= 0 && lift > 0 && y > ladder.top[1] - LADDER_TOP_REACH && ladder.open) {
      // A ceiling at the top: hang there.
      Object.assign(player, { ladder: contact, vx: 0, vy: 0, vz: 0, grounded: false });
      return true;
    }
    if (clearance <= 0 && lift > 0 && player.y >= ladder.top[1] && ladder.hold) {
      // A ceiling over the top: hop from below it.
      hopOffTop(player, ladder, player.x, player.y, player.z, 0, pushingIn, alongX, alongZ);
      return true;
    }
    if (clearance <= 0) {
      player.ladder = null;
      player.ladderCooldown = 0.18;
      return false;
    }
    x += nx * clearance;
    z += nz * clearance;
    contact.gap += clearance;
  } else if (contact.gap > LADDER_CLIMB_GAP) {
    const eased = Math.max(LADDER_CLIMB_GAP, contact.gap - LADDER_EASE_SPEED * TICK);
    const easedX = x - nx * (contact.gap - eased), easedZ = z - nz * (contact.gap - eased);
    if (!blockedAt(nearbySolids, easedX, y, easedZ, height)) {
      x = easedX;
      z = easedZ;
      contact.gap = eased;
    }
  }
  const over = ladder.hold ? y - ladder.top[1] : 0;
  if (lift > 0 && y >= ladder.top[1] + (ladder.hold ? LADDER_TOP_HOLD : 0) && landingBehind(ladder)) {
    // As fast as a hop from the top would still rise up here, so holding on does not make it a higher one.
    hopOffTop(player, ladder, x, y, z, Math.sqrt(Math.max(0, lift * lift - 2 * GRAVITY * over)), pushingIn, alongX, alongZ);
    return true;
  }
  const vy = (y - player.y) / TICK;
  const vx = (x - player.x) / TICK;
  const vz = (z - player.z) / TICK;
  Object.assign(player, { x, y, z, ladder: contact, vx, vy, vz, grounded: false,
    pixelSurfing: false, edgebugSkid: false, stepOffset: 0 });
  return true;
}

function blockedAt(nearbySolids, x, y, z, height) {
  return nearbySolids?.(x, z, PLAYER_RADIUS + .1, y, y + height).some(s =>
    !s.landingEdges && Math.abs(x - s.x) < s.w / 2 + PLAYER_RADIUS - 1e-5 && Math.abs(z - s.z) < s.d / 2 + PLAYER_RADIUS - 1e-5 &&
    y + height > s.y - s.h / 2 + 1e-4 && y < s.y + s.h / 2 - 1e-4);
}

function insidePortal(portal, feet) {
  if (portal.hull) {
    const height = feet.crouched ? CROUCH_HEIGHT : STAND_HEIGHT;
    return feet.x + PLAYER_RADIUS >= portal.min[0] && feet.x - PLAYER_RADIUS <= portal.max[0] &&
      feet.y < portal.max[1] && feet.y + height > portal.min[1] &&
      feet.z + PLAYER_RADIUS >= portal.min[2] && feet.z - PLAYER_RADIUS <= portal.max[2];
  }
  return feet.x >= portal.min[0] && feet.x <= portal.max[0] &&
    feet.y < portal.max[1] && feet.y + STAND_HEIGHT * 0.5 > portal.min[1] &&
    feet.z >= portal.min[2] && feet.z <= portal.max[2];
}

// Swept segment-vs-expanded-AABB test so high-speed bhops (up to 600+ u/s) never tunnel through a thin 4-unit doorway.
function sweptIntoPortal(portal, prev, curr) {
  if (insidePortal(portal, curr)) return true;
  const padXZ = portal.hull ? PLAYER_RADIUS : 0;
  const height = portal.hull ? (curr.crouched ? CROUCH_HEIGHT : STAND_HEIGHT) : STAND_HEIGHT * 0.5;
  const minX = portal.min[0] - padXZ, maxX = portal.max[0] + padXZ;
  const minY = portal.min[1] - height, maxY = portal.max[1];
  const minZ = portal.min[2] - padXZ, maxZ = portal.max[2] + padXZ;
  let tMin = 0, tMax = 1;
  const axes = [
    [prev.x, curr.x - prev.x, minX, maxX],
    [prev.y, curr.y - prev.y, minY, maxY],
    [prev.z, curr.z - prev.z, minZ, maxZ],
  ];
  for (let i = 0; i < 3; i += 1) {
    const [p, d, lo, hi] = axes[i];
    if (Math.abs(d) < 1e-9) {
      if (p < lo || p > hi) return false;
    } else {
      let t0 = (lo - p) / d;
      let t1 = (hi - p) / d;
      if (t0 > t1) { const tmp = t0; t0 = t1; t1 = tmp; }
      if (t0 > tMin) tMin = t0;
      if (t1 < tMax) tMax = t1;
      if (tMin > tMax) return false;
    }
  }
  return true;
}

// The cooked target may sit at capsule height. Resolve the supporting floor at
// its authored horizontal position before transferring the player.
// Where a portal puts the player: standing on the floor at its destination, or in the air where the map allows it.
export function portalLanding(portal, nearbySolids) {
  const [x, y, z] = portal.destination;
  const solids = nearbySolids(x, z, PLAYER_RADIUS + 0.1, y - 2.5, y + STAND_HEIGHT + 0.35);
  let best;
  for (const solid of solids) {
    const top = solid.y + solid.h / 2;
    if (top < y - 2.5 || top > y + 0.35 || (best && top <= best.y)) continue;
    const floor = standingPosition({ x, y: top, z }, solids);
    if (floor) best = floor;
  }
  if (!best && portal.allowAirDestination && !blockedAt(nearbySolids, x, y, z, STAND_HEIGHT)) {
    best = { x, y, z };
  }
  return best;
}

export function portalArrival(portals, previous, player, nearbySolids) {
  if (!portals?.length || player.noclipOrigin || !nearbySolids) return undefined;
  for (const portal of portals) {
    if (insidePortal(portal, previous) || !sweptIntoPortal(portal, previous, player)) continue;
    const best = portalLanding(portal, nearbySolids);
    if (best) {
      return {
        ...best,
        ...(Number.isFinite(portal.yaw) && { yaw: portal.yaw }),
        ...(portal.clearVelocity && { vx: 0, vy: 0, vz: 0, grounded: false }),
      };
    }
  }
}

const chestHeight = player => (player.crouched ? CROUCH_HEIGHT : STAND_HEIGHT) * 0.55;

export function toggleAscender(player, ascenders) {
  if (player.ascender) {
    if (player.ascender.rope.autoStart === undefined) player.ascender = null;
    return true;
  }
  if (!ascenders?.length || player.noclipOrigin) return false;
  const chest = player.y + chestHeight(player);
  let best, nearest = 1.25;
  for (const rope of ascenders) {
    for (const segment of rope.segments) {
      const [x, y, z] = segment.from, [dx, dy, dz] = segment.delta;
      const dot = (player.x - x) * dx + (chest - y) * dy + (player.z - z) * dz;
      const u = Math.max(0, Math.min(1, dot / segment.distance ** 2));
      const position = segment.start + u * segment.distance;
      if (rope.autoStart === 0 && position > 6 || rope.autoStart === 1 && rope.length - position > 6) continue;
      const ox = player.x - (x + u * dx), oy = chest - (y + u * dy), oz = player.z - (z + u * dz);
      const gap = Math.hypot(ox, oy, oz);
      if (gap >= nearest) continue;
      nearest = gap;
      // Keep the player on the side they approached so a cable against a wall
      // never snaps their body into that wall when attaching.
      best = { rope, position, ox, oy, oz };
    }
  }
  if (!best) return false;
  player.ascender = best;
  player.vx = player.vy = player.vz = 0;
  player.grounded = false;
  return true;
}

function atDistance(rope, position) {
  return rope.segments.find(s => position <= s.start + s.distance) ?? rope.segments.at(-1);
}

export function stepAscender(player, forward, jump, nearbySolids) {
  const attached = player.ascender;
  if (!attached) return false;
  if (player.noclipOrigin || (jump && attached.rope.autoStart === undefined)) {
    player.ascender = null;
    if (jump && !player.noclipOrigin) player.vy = MOVEMENT.jumpSpeed;
    return false;
  }
  const { rope } = attached;
  const current = atDistance(rope, attached.position);
  const [dx, , dz] = current.delta;
  const direction = rope.verticalDirection ||
    ((-Math.sin(player.yaw) * dx - Math.cos(player.yaw) * dz) >= 0 ? 1 : -1);
  const movement = rope.autoStart === 0 ? 1 : rope.autoStart === 1 ? -1 : forward * direction;
  const travel = rope.speed * TICK * movement;
  const next = Math.max(0, Math.min(rope.length, attached.position + travel));
  const segment = atDistance(rope, next);
  const t = (next - segment.start) / segment.distance;
  const x = segment.from[0] + segment.delta[0] * t + attached.ox;
  const y = segment.from[1] + segment.delta[1] * t + attached.oy - chestHeight(player);
  const z = segment.from[2] + segment.delta[2] * t + attached.oz;
  const height = player.crouched ? CROUCH_HEIGHT : STAND_HEIGHT;
  if (blockedAt(nearbySolids, x, y, z, height)) {
    player.ascender = null;
    return false;
  }
  player.vx = (x - player.x) / TICK;
  player.vy = (y - player.y) / TICK;
  player.vz = (z - player.z) / TICK;
  Object.assign(player, { x, y, z, grounded: false, pixelSurfing: false, edgebugSkid: false, stepOffset: 0 });
  attached.position = next;
  if (travel && (next === 0 || next === rope.length)) player.ascender = null;
  return true;
}
