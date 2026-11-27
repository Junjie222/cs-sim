import { CROUCH_HEIGHT, MOVEMENT, PLAYER_RADIUS, STAND_HEIGHT, TICK, standingPosition } from './movement.mjs';

const coordinate = point => Array.isArray(point) && point.length === 3 &&
  point.every(n => Number.isFinite(n) && Math.abs(n) <= 10000);

function validPortal(portal) {
  return [portal?.min, portal?.max, portal?.destination].every(coordinate) &&
    portal.max.every((n, i) => n > portal.min[i] && n - portal.min[i] <= 12);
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
  return { portals: data.portals, ascenders };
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
  const blocked = nearbySolids?.(x, z, PLAYER_RADIUS + .1, y, y + height).some(s =>
    Math.abs(x - s.x) < s.w / 2 + PLAYER_RADIUS - 1e-5 && Math.abs(z - s.z) < s.d / 2 + PLAYER_RADIUS - 1e-5 &&
    y + height > s.y - s.h / 2 + 1e-4 && y < s.y + s.h / 2 - 1e-4);
  if (blocked) {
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
