import { createPlayer, CROUCH_HEIGHT, mirageMovement, PLAYER_RADIUS, STAND_HEIGHT, standingPosition,
  stepPlayer, supportTravelFraction, TICK, TICK_RATE } from './movement.mjs';

const SPRINT_TICKS = Math.round(0.85 * TICK_RATE);
const CONTACT_EPSILON = 1e-6;
const stanceHeight = actor => actor.crouched ? CROUCH_HEIGHT : STAND_HEIGHT;

function actorBox(actor) {
  const height = stanceHeight(actor);
  return { x: actor.x, y: actor.y + height / 2, z: actor.z, w: PLAYER_RADIUS * 2, h: height, d: PLAYER_RADIUS * 2 };
}

function shareHorizontalSpace(a, b) {
  return Math.abs(a.x - b.x) < PLAYER_RADIUS * 2 - CONTACT_EPSILON &&
    Math.abs(a.z - b.z) < PLAYER_RADIUS * 2 - CONTACT_EPSILON;
}

function overlapsActor(player, actor) {
  return player && !player.noclipOrigin && shareHorizontalSpace(player, actor) &&
    player.y < actor.y + stanceHeight(actor) - CONTACT_EPSILON &&
    player.y + stanceHeight(player) > actor.y + CONTACT_EPSILON;
}

function nearby(map, actor) {
  const travel = Math.hypot(actor.vx ?? 0, actor.vz ?? 0) * TICK;
  const verticalTravel = Math.abs(actor.vy ?? 0) * TICK;
  return map.nearbySolids?.(actor.x, actor.z, 0.8 + travel,
    actor.y - 2.5 - verticalTravel, actor.y + STAND_HEIGHT + 1.3 + verticalTravel) ?? map.solids;
}

function readyActor(anchor) {
  return Object.assign(createPlayer(anchor), { grounded: true, crouched: true, previousCrouch: true });
}

export function createRunboostTeammate(point, map, player) {
  const anchor = standingPosition(point, nearby(map, point));
  if (!anchor) return null;
  const actor = readyActor(anchor);
  return overlapsActor(player, actor) ? null : { anchor, actor, runTicks: 0, awaitingRider: false };
}

export function resetRunboostTeammate(teammate, player) {
  if (!teammate) return false;
  const actor = readyActor(teammate.anchor);
  if (overlapsActor(player, actor)) return false;
  teammate.actor = actor;
  teammate.runTicks = 0;
  teammate.awaitingRider = false;
  return true;
}

export function isOnRunboostTeammate(teammate, player) {
  if (!teammate || !player?.grounded || player.noclipOrigin) return false;
  const { actor } = teammate;
  return actor.grounded && shareHorizontalSpace(player, actor) &&
    Math.abs(player.y - actor.y - stanceHeight(actor)) <= CONTACT_EPSILON;
}

export function cueRunboost(teammate, player) {
  if (!isOnRunboostTeammate(teammate, player) || teammate.runTicks > 0) return false;
  if (!teammate.actor.crouched) teammate.runTicks = SPRINT_TICKS;
  return true;
}

export function runboostTeammatePose(teammate) {
  if (!teammate) return null;
  const { x, y, z, yaw, vx, vz, crouched } = teammate.actor;
  return { x, y, z, yaw, speed: Math.hypot(vx, vz), crouched };
}

/** Advance the teammate first, then run the player's ordinary collision tick on its moved hull. */
export function stepRunboost(teammate, player, input, solids, movement, map) {
  const before = teammate.actor;
  const mountedBefore = isOnRunboostTeammate(teammate, player);
  const running = teammate.runTicks > 0;
  const crouch = (mountedBefore && before.crouched) || (!running && !teammate.awaitingRider &&
    (before.crouched || (!mountedBefore && Math.hypot(before.vx, before.vz) < 0.1)));
  // The crouched teammate holds its position until a rider jumps clear.
  // Keep the waiting snapshot shared across route-search branches.
  const waiting = crouch && before.crouched && before.grounded && !before.vx && !before.vy && !before.vz;
  const next = waiting ? before : { ...before };
  if (!waiting) {
    const actorSolids = nearby(map, before);
    const actorMovement = movement.competitive ? mirageMovement(12, false, movement.physics) : movement;
    stepPlayer(next, { forward: Number(running), crouch },
      mountedBefore || player.noclipOrigin ? actorSolids : [...actorSolids, actorBox(player)], actorMovement);
  }

  const carry = { x: next.x - before.x, y: next.y + stanceHeight(next) - before.y - stanceHeight(before), z: next.z - before.z };
  const carryFraction = mountedBefore ? supportTravelFraction(player, carry, solids) : 0;
  // Stop before moving either hull through scenery or walking the support off a ledge.
  const blocked = !next.grounded || (running && next.crouched) ||
    (mountedBefore && carryFraction < 1 - CONTACT_EPSILON);
  if (blocked) {
    teammate.actor = { ...before, vx: 0, vz: 0 };
    teammate.runTicks = 0;
  } else {
    teammate.actor = next;
    if (running) teammate.runTicks--;
    player.x += carry.x * carryFraction;
    player.y += carry.y * carryFraction;
    player.z += carry.z * carryFraction;
  }

  const withTeammate = [...solids, actorBox(teammate.actor)];
  // Forward input aligned with the sprint follows the support's carry. Reverse
  // and strafe input can still step away from the teammate.
  const follow = running && mountedBefore && input.forward > 0 && Math.cos((input.yaw ?? player.yaw) - before.yaw) > 0.8;
  const events = stepPlayer(player, follow ? { ...input, forward: 0 } : input, withTeammate, movement);
  const mounted = isOnRunboostTeammate(teammate, player);
  if (mountedBefore && before.crouched && !mounted && player.vy > 0 && events.some(event => event === 'jump' || event === 'bhop')) {
    teammate.awaitingRider = true;
  } else if (teammate.awaitingRider && player.grounded) {
    teammate.awaitingRider = false;
    if (mounted && !teammate.actor.crouched) teammate.runTicks = SPRINT_TICKS;
  }
  let takeoffSpeed = null;
  if (running && !blocked && mountedBefore && !mounted && carryFraction > 0) {
    const inheritedX = carry.x * carryFraction / TICK;
    const inheritedZ = carry.z * carryFraction / TICK;
    player.vx += inheritedX;
    player.vz += inheritedZ;
    if (player.vy > 0 && Math.hypot(inheritedX, inheritedZ) > CONTACT_EPSILON) {
      takeoffSpeed = Math.hypot(player.vx, player.vz);
    }
  }
  return { events, solids: withTeammate, mounted, takeoffSpeed };
}
