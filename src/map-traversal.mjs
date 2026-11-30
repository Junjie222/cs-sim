import { CROUCH_HEIGHT, MOVEMENT, PLAYER_RADIUS, STAND_HEIGHT, TICK, standingPosition } from './movement.mjs';

const coordinate = point => Array.isArray(point) && point.length === 3 &&
  point.every(n => Number.isFinite(n) && Math.abs(n) <= 10000);

function validPortal(portal) {
  return [portal?.min, portal?.max, portal?.destination].every(coordinate) &&
    portal.max.every((n, i) => n > portal.min[i] && n - portal.min[i] <= 12);
}

function validLadder(row) {
  if (!coordinate(row?.bottom) || !coordinate(row.top) || !Number.isFinite(row.width) ||
      row.width < 0.1 || row.width > 4 || !Array.isArray(row.normal) || row.normal.length !== 2 ||
      !row.normal.every(Number.isFinite) || Math.abs(Math.hypot(...row.normal) - 1) > 0.001) return false;
  const height = row.top[1] - row.bottom[1];
  return height >= 0.5 && height <= 30 &&
    Math.hypot(row.top[0] - row.bottom[0], row.top[2] - row.bottom[2]) <= height * 0.5 &&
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
      !Array.isArray(data.portals) || data.portals.length > 8 || !data.portals.every(validPortal)) return undefined;
  const rawAscenders = data.ascenders ?? [];
  if (!Array.isArray(rawAscenders) || rawAscenders.length > 40) return undefined;
  const ascenders = rawAscenders.map(prepareAscender);
  if (ascenders.includes(null)) return undefined;
  const ladders = data.ladders ?? [];
  if (!Array.isArray(ladders) || ladders.length > 40 || !ladders.every(validLadder)) return undefined;
  return { portals: data.portals, ascenders, ladders };
}

const ladderSpeed = 2.8;
const ladderReach = PLAYER_RADIUS + 0.42;

function ladderCenter(ladder, y) {
  const { bottom, top } = ladder;
  const t = Math.max(0, Math.min(1, (y - bottom[1]) / (top[1] - bottom[1])));
  return [bottom[0] + t * (top[0] - bottom[0]), bottom[2] + t * (top[2] - bottom[2])];
}

function approachLadder(player, ladders, moveX, moveZ) {
  for (const ladder of ladders) {
    const [nx, nz] = ladder.normal;
    if (moveX * nx + moveZ * nz >= -0.12 ||
        player.y < ladder.bottom[1] - 0.28 || player.y > ladder.top[1] + 0.16) continue;
    const [x, z] = ladderCenter(ladder, player.y);
    const dx = player.x - x, dz = player.z - z;
    const gap = dx * nx + dz * nz;
    if (gap >= 0.02 && gap <= ladderReach && Math.abs(dx * nz - dz * nx) <= ladder.width / 2 + PLAYER_RADIUS) {
      return { ladder, gap };
    }
  }
}

function leaveLadderAtTop(player, contact, nearbySolids) {
  const { ladder } = contact;
  if (!ladder.landing || !nearbySolids) return false;
  const [x, y, z] = ladder.landing;
  const floor = contact.exitFloor ?? standingPosition({ x, y, z },
    nearbySolids(x, z, PLAYER_RADIUS + 0.1, y - 0.1, y + STAND_HEIGHT + 0.1));
  if (!floor) return false;
  const dx = x - player.x, dz = z - player.z;
  const distance = Math.hypot(dx, dz);
  const height = player.crouched ? CROUCH_HEIGHT : STAND_HEIGHT;
  const travel = Math.min(1, ladderSpeed * TICK / Math.max(distance, 1e-6));
  const nextX = player.x + dx * travel, nextZ = player.z + dz * travel;
  const step = ladderSpeed * TICK;
  const heightChange = Math.max(-step, Math.min(step, floor.y - player.y));
  const nextY = distance < 1e-6 ? player.y + heightChange : player.y;
  if (blockedAt(nearbySolids, nextX, nextY, nextZ, height)) return false;
  contact.exitFloor = floor;
  const landed = distance < 1e-6 && Math.abs(nextY - floor.y) < 1e-6;
  Object.assign(player, { x: nextX, y: nextY, z: nextZ, vx: dx * travel / TICK, vz: dz * travel / TICK,
    vy: landed || distance >= 1e-6 ? 0 : heightChange / TICK });
  if (landed) Object.assign(player, { ladder: null, ladderExit: ladder, vx: 0, vz: 0, grounded: true, ticksSinceLanding: 0 });
  return true;
}

export function stepLadder(player, { forward, strafe, jump }, ladders, nearbySolids) {
  if (!ladders?.length || player.noclipOrigin || player.ascender) {
    player.ladder = null;
    player.ladderExit = null;
    return false;
  }
  if (player.ladderCooldown > 0) {
    player.ladderCooldown -= TICK;
    return false;
  }
  const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
  const moveX = -sin * forward + cos * strafe;
  const moveZ = -cos * forward - sin * strafe;
  if (player.ladderExit) {
    const [x, y, z] = player.ladderExit.landing;
    if (player.y >= y - 0.3 && Math.hypot(player.x - x, player.z - z) < 1.25) return false;
    player.ladderExit = null;
  }
  const contact = player.ladder ?? approachLadder(player, ladders, moveX, moveZ);
  if (!contact) return false;

  const { ladder, gap } = contact;
  const [nx, nz] = ladder.normal;
  if (jump) {
    Object.assign(player, { ladder: null, ladderCooldown: 0.3, grounded: false, previousJump: true,
      vx: nx * 3.3, vy: 3, vz: nz * 3.3 });
    return true;
  }

  const climb = Math.max(-1, Math.min(1, -(moveX * nx + moveZ * nz)));
  const y = player.y + climb * ladderSpeed * TICK;
  if ((contact.exitFloor || (climb > 0 && player.y >= ladder.top[1])) && leaveLadderAtTop(player, contact, nearbySolids)) return true;
  if (y < ladder.bottom[1] - 0.08 || y > ladder.top[1] + 0.12) {
    player.ladder = null;
    player.ladderCooldown = 0.22;
    player.vx = moveX * MOVEMENT.runSpeed;
    player.vz = moveZ * MOVEMENT.runSpeed;
    return false;
  }
  const [priorX, priorZ] = ladderCenter(ladder, player.y);
  const [centerX, centerZ] = ladderCenter(ladder, y);
  const side = (player.x - priorX) * nz - (player.z - priorZ) * nx;
  const slide = side + (moveX * nz - moveZ * nx) * ladderSpeed * TICK;
  if (Math.abs(slide) > ladder.width / 2 + PLAYER_RADIUS) {
    player.ladder = null;
    player.ladderCooldown = 0.18;
    return false;
  }
  let x = centerX + nx * gap + nz * slide;
  let z = centerZ + nz * gap - nx * slide;
  const height = player.crouched ? CROUCH_HEIGHT : STAND_HEIGHT;
  if (blockedAt(nearbySolids, x, y, z, height)) {
    // Treads can protrude in front of the compiled plane. Only move outward
    // enough to clear them, and only while the corrected pose remains in reach.
    const clearance = Math.min(0.16, ladderReach - gap);
    x += nx * clearance;
    z += nz * clearance;
    if (clearance <= 0 || blockedAt(nearbySolids, x, y, z, height)) {
      player.ladder = null;
      player.ladderCooldown = 0.18;
      return false;
    }
    contact.gap += clearance;
  }
  const vy = (y - player.y) / TICK;
  Object.assign(player, { x, y, z, ladder: contact, vx: 0, vy, vz: 0, grounded: false,
    pixelSurfing: false, edgebugSkid: false, stepOffset: 0 });
  return true;
}

function blockedAt(nearbySolids, x, y, z, height) {
  return nearbySolids?.(x, z, PLAYER_RADIUS + .1, y, y + height).some(s =>
    Math.abs(x - s.x) < s.w / 2 + PLAYER_RADIUS - 1e-5 && Math.abs(z - s.z) < s.d / 2 + PLAYER_RADIUS - 1e-5 &&
    y + height > s.y - s.h / 2 + 1e-4 && y < s.y + s.h / 2 - 1e-4);
}

function insidePortal(portal, feet) {
  return feet.x >= portal.min[0] && feet.x <= portal.max[0] &&
    feet.y < portal.max[1] && feet.y + STAND_HEIGHT * 0.5 > portal.min[1] &&
    feet.z >= portal.min[2] && feet.z <= portal.max[2];
}

// The cooked target may sit at capsule height. Resolve the supporting floor at
// its authored horizontal position before transferring the player.
export function portalArrival(portals, previous, player, nearbySolids) {
  if (!portals?.length || player.noclipOrigin || !nearbySolids) return undefined;
  for (const portal of portals) {
    if (!insidePortal(portal, player) || insidePortal(portal, previous)) continue;
    const [x, y, z] = portal.destination;
    const solids = nearbySolids(x, z, PLAYER_RADIUS + 0.1, y - 2.5, y + STAND_HEIGHT + 0.35);
    let best;
    for (const solid of solids) {
      const top = solid.y + solid.h / 2;
      if (top < y - 2.5 || top > y + 0.35 || (best && top <= best.y)) continue;
      const floor = standingPosition({ x, y: top, z }, solids);
      if (floor) best = floor;
    }
    if (best) return best;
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
