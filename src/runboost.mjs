import { createPlayer, CROUCH_HEIGHT, fits, mirageMovement, PLAYER_RADIUS, STAND_HEIGHT, standingPosition,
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
  return (map.nearbyPlayerSolids ?? map.nearbySolids)?.(actor.x, actor.z, 0.8 + travel,
    actor.y - 2.5 - verticalTravel, actor.y + STAND_HEIGHT + 1.3 + verticalTravel) ?? map.solids;
}

// A crouched teammate waits for a rider to jump; a dynamic one stands, ready to mirror whoever lands on it.
function readyActor(anchor, crouched = true) {
  return Object.assign(createPlayer(anchor), { grounded: true, crouched, previousCrouch: crouched });
}

/**
 * `dynamic` teammates need no cue: while a rider stands on their head they walk wherever the rider's movement keys point,
 * and when the rider jumps clear the rider keeps that velocity (the runboost). The classic teammate crouches until the
 * rider jumps in place, then sprints the way it faces.
 */
export function createRunboostTeammate(point, map, player, dynamic = false) {
  const anchor = standingPosition(point, nearby(map, point));
  if (!anchor) return null;
  const actor = readyActor(anchor, !dynamic);
  return overlapsActor(player, actor) ? null : { anchor, actor, runTicks: 0, awaitingRider: false, dynamic };
}

/**
 * Put the teammate where the player stands and lift the player onto its head: a standing (dynamic) teammate
 * carries the rider at STAND_HEIGHT, a crouched (classic) one at CROUCH_HEIGHT. Needs the player on the ground
 * and room for their hull above the teammate; otherwise nothing changes.
 */
export function placeRunboostUnderPlayer(player, map, dynamic = false) {
  if (!player?.grounded || player.noclipOrigin || player.ladder || player.ascender) return null;
  const anchor = standingPosition({ x: player.x, y: player.y, z: player.z, yaw: player.yaw }, nearby(map, player));
  if (!anchor) return null;
  const actor = readyActor(anchor, !dynamic);
  const ride = { x: anchor.x, y: anchor.y + stanceHeight(actor), z: anchor.z };
  if (!fits(ride, stanceHeight(player), nearby(map, ride))) return null;
  Object.assign(player, { y: ride.y, vx: 0, vy: 0, vz: 0, grounded: true, stepOffset: 0 });
  return { anchor, actor, runTicks: 0, awaitingRider: false, dynamic };
}

export function resetRunboostTeammate(teammate, player) {
  if (!teammate) return false;
  const actor = readyActor(teammate.anchor, !teammate.dynamic);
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
  if (teammate.dynamic || !isOnRunboostTeammate(teammate, player) || teammate.runTicks > 0) return false;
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
  const dynamic = Boolean(teammate.dynamic);
  // A dynamic teammate mirrors its rider's movement keys for as long as the rider stands on it.
  const driven = dynamic && mountedBefore;
  const running = teammate.runTicks > 0;
  const crouch = !dynamic && ((mountedBefore && before.crouched) || (!running && !teammate.awaitingRider &&
    (before.crouched || (!mountedBefore && Math.hypot(before.vx, before.vz) < 0.1))));
  // The crouched teammate holds its position until a rider jumps clear; an idle dynamic one stands still.
  // Keep the waiting snapshot shared across route-search branches.
  const still = !before.vx && !before.vy && !before.vz && before.grounded;
  const waiting = dynamic ? !driven && !before.crouched && still : crouch && before.crouched && still;
  const next = waiting ? before : { ...before };
  if (!waiting) {
    const actorSolids = nearby(map, before);
    const actorMovement = movement.competitive ? mirageMovement(12, false, movement.physics) : movement;
    const actorInput = dynamic
      ? { forward: driven ? input.forward ?? 0 : 0, strafe: driven ? input.strafe ?? 0 : 0, walk: driven && Boolean(input.walk),
        yaw: driven ? input.yaw ?? player.yaw : before.yaw, crouch: false }
      : { forward: Number(running), crouch };
    stepPlayer(next, actorInput,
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
  // A dynamic teammate takes over the rider's movement keys, so the rider is carried rather than walking on top of it.
  const riderInput = driven ? { ...input, forward: 0, strafe: 0 } : follow ? { ...input, forward: 0 } : input;
  const events = stepPlayer(player, riderInput, withTeammate, movement);
  const mounted = isOnRunboostTeammate(teammate, player);
  if (mountedBefore && before.crouched && !mounted && player.vy > 0 && events.some(event => event === 'jump' || event === 'bhop')) {
    teammate.awaitingRider = true;
  } else if (!dynamic && teammate.awaitingRider && player.grounded) {
    teammate.awaitingRider = false;
    if (mounted && !teammate.actor.crouched) teammate.runTicks = SPRINT_TICKS;
  }
  let takeoffSpeed = null;
  if ((running || driven) && !blocked && mountedBefore && !mounted && carryFraction > 0) {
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
