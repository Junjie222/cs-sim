import { STAND_HEIGHT, SURF_SNAP_RISE, TICK, resolvePhysics, stepPlayer } from './movement.mjs';
import { isOnRunboostTeammate } from './runboost.mjs';

export const MAX_ROUTE_POINTS = 4;
const MAX_ROUTE_TICKS = 960;
const EXPANSION_TICKS = 12;
const BEAM_WIDTH = 26;
const MAX_SIMULATED_TICKS = 145_000;
const GATE_RADIUS = 0.56;
const LANDING_RADIUS = 0.38;
const LANDING_HEIGHT = 0.14;

const ahead = { forward: 1, strafe: 0 };
const left = { forward: 1, strafe: -1 };
const right = { forward: 1, strafe: 1 };
const coast = { forward: 0, strafe: 0 };
const groundMoves = [ahead, left, right, { forward: 0, strafe: -1 }, { forward: 0, strafe: 1 }, coast];
const jumpMoves = [{ ...ahead, jumpAt: 0 }, { ...ahead, jumpAt: 6 },
  { ...left, jumpAt: 0 }, { ...right, jumpAt: 0 }, { ...ahead, jumpAt: 0, crouch: true }];
const airMoves = [ahead, left, right, { forward: 0, strafe: -1 }, { forward: 0, strafe: 1 }, coast,
  { forward: -1, strafe: 0 }, { ...ahead, crouch: true }, { ...coast, crouch: true }];

export function routeSolids(player, nearbySolids) {
  const travel = Math.hypot(player.vx, player.vz) * TICK;
  const verticalTravel = Math.abs(player.vy) * TICK;
  return nearbySolids(player.x, player.z, 0.8 + travel,
    player.y - 2.5 - verticalTravel, player.y + STAND_HEIGHT + (player.pixelSurfing ? SURF_SNAP_RISE : 1.3) + verticalTravel);
}

function nextPointIndex(player, points, index) {
  while (index < points.length) {
    const point = points[index];
    const dx = player.x - point.x;
    const dy = Math.abs(player.y - point.y);
    const dz = player.z - point.z;
    const final = index === points.length - 1;
    if (final ? (!player.grounded || dy > LANDING_HEIGHT || Math.hypot(dx, dz) > LANDING_RADIUS)
      : Math.hypot(dx, dy, dz) > GATE_RADIUS) break;
    index++;
  }
  return index;
}

function stepInput(player, point, move, tick) {
  const dx = player.x - point.x, dz = player.z - point.z;
  const face = Math.hypot(dx, dz) > 0.18 ? Math.atan2(dx, dz) : player.yaw;
  const delta = face - player.yaw;
  const yawDelta = Math.atan2(Math.sin(delta), Math.cos(delta));
  return {
    yaw: player.yaw + Math.max(-0.084, Math.min(0.084, yawDelta)),
    pitch: Math.sign(player.pitch) * Math.max(0, Math.abs(player.pitch) - 0.018),
    forward: move.forward,
    strafe: move.strafe,
    jump: tick === move.jumpAt,
    crouch: Boolean(move.crouch && (move.jumpAt === undefined || tick > move.jumpAt)),
  };
}

function stateKey(player, index) {
  return [index, Math.round(player.x * 2.8), Math.round(player.z * 2.8), Math.round(player.y * 5),
    Math.round(player.vx * 0.55), Math.round(player.vz * 0.55), Math.round(player.vy * 0.45),
    Number(player.grounded), Number(player.crouched), Number(player.previousJump)].join(',');
}

function estimateCost(player, target, isLanding, gravity) {
  const dx = target.x - player.x, dz = target.z - player.z;
  const distance = Math.hypot(dx, dz);
  const dy = target.y - player.y;
  const progressSpeed = (dx * player.vx + dz * player.vz) / Math.max(distance, 0.25);
  if (player.grounded) return distance + Math.abs(dy) * 2.6 - 0.085 * progressSpeed;
  const discriminant = player.vy ** 2 - 2 * gravity * dy;
  if (discriminant < 0) return distance + Math.abs(dy) * 2.6 + 0.18;
  const root = Math.sqrt(discriminant);
  const ascent = (player.vy - root) / gravity;
  const flight = Math.max(0, !isLanding && ascent >= 0 ? ascent : (player.vy + root) / gravity);
  const remaining = Math.hypot(dx - player.vx * flight, dz - player.vz * flight);
  return remaining * 0.55 + distance * 0.45 + flight * 0.4 - 0.03 * progressSpeed;
}

/** Searches the offline player simulation. There is no interpolation across missing contacts. */
export async function calculateRoute({ player, points, movement, nearbySolids, signal, requireBoost = false,
  step = stepPlayer, report }) {
  signal?.throwIfAborted();
  if (!player || player.noclipOrigin || player.ladder || player.ascender || typeof nearbySolids !== 'function' ||
      !Array.isArray(points) || !points.length || points.length > MAX_ROUTE_POINTS ||
      points.some(point => ![point?.x, point?.y, point?.z].every(Number.isFinite))) return null;

  const physics = resolvePhysics(movement?.physics);
  const start = { ...player };
  const lowestY = Math.min(start.y, ...points.map(point => point.y)) - 2.4;
  const root = { player: start, index: nextPointIndex(start, points, 0), ticks: 0 };
  if (root.index === points.length) return null;
  let simulated = 0;
  let deadline = performance.now() + 7;
  let reached = root.index;

  function expand(parent, move, duration, capture) {
    const current = { ...parent.player };
    let index = parent.index;
    let steps = 0;
    let lastEvents;
    while (steps < duration && parent.ticks + steps < MAX_ROUTE_TICKS) {
      const input = stepInput(current, points[index], move, steps++);
      lastEvents = step(current, input, routeSolids(current, nearbySolids), movement);
      if (capture) {
        capture.inputs.push(input);
        const { boostState, ...pose } = current;
        capture.poses.push(pose);
        capture.events.push(lastEvents);
      } else simulated++;
      if (current.y < lowestY) return null;
      index = nextPointIndex(current, points, index);
      reached = Math.max(reached, index);
      if (index === points.length) break;
    }
    return steps ? { player: current, index, ticks: parent.ticks + steps, parent, move, steps, lastEvents } : null;
  }

  function finishRoute(node) {
    // Materialize frame history only for the winning chain. During a long
    // search, discarded candidates then own no per-tick states or input arrays.
    const chain = [];
    while (node.parent) {
      chain.push(node);
      node = node.parent;
    }
    const { boostState, ...initialPose } = node.player;
    const result = { inputs: [], poses: [initialPose], events: [] };
    for (const chosen of chain.reverse()) {
      node = expand(node, chosen.move, chosen.steps, result);
      if (!node || node.index !== chosen.index || node.ticks !== chosen.ticks ||
          Math.hypot(node.player.x - chosen.player.x, node.player.y - chosen.player.y, node.player.z - chosen.player.z) > 1e-6) return null;
    }
    return result;
  }

  let frontier = [root];
  if (requireBoost) {
    let setup = root;
    if (start.boostState?.actor.crouched) {
      // Clear the teammate's crouched hull, then let the pair establish a
      // new standing contact before searching for the actual launch timing.
      if (start.previousJump) setup = expand(setup, coast, 1);
      if (!setup || setup.index === points.length) return null;
      setup = expand(setup, { ...coast, jumpAt: 0 }, 1);
      while (setup && !setup.player.grounded && setup.ticks < 256) {
        if (performance.now() >= deadline) {
          await new Promise(resolve => setTimeout(resolve, 0));
          signal?.throwIfAborted();
          deadline = performance.now() + 7;
        }
        setup = expand(setup, coast, 1);
      }
    }
    if (!setup || setup.index === points.length || setup.player.boostState?.actor.crouched ||
        !isOnRunboostTeammate(setup.player.boostState, setup.player)) return null;

    frontier = [];
    for (const delay of [12, 20, 32, 48, 64]) {
      const launch = expand(setup, { ...coast, jumpAt: delay }, delay + 1);
      if (!launch?.lastEvents.includes('runboost')) continue;
      if (launch.index === points.length) return finishRoute(launch);
      frontier.push(launch);
    }
  }

  while (frontier.length && simulated < MAX_SIMULATED_TICKS) {
    const candidates = new Map();
    for (const node of frontier) {
      if (node.ticks >= MAX_ROUTE_TICKS) continue;
      const moves = node.player.grounded ? [...groundMoves, ...jumpMoves] : airMoves;
      for (const move of moves) {
        if (performance.now() >= deadline) {
          await new Promise(resolve => setTimeout(resolve, 0));
          signal?.throwIfAborted();
          deadline = performance.now() + 7;
        }
        const branch = expand(node, move, EXPANSION_TICKS);
        if (!branch) continue;
        if (branch.index === points.length) return finishRoute(branch);
        const goal = points[branch.index];
        const cost = estimateCost(branch.player, goal, branch.index === points.length - 1, physics.gravity);
        branch.cost = cost + branch.ticks * TICK * 0.2;
        const key = stateKey(branch.player, branch.index);
        if (!candidates.has(key) || candidates.get(key).cost > branch.cost) candidates.set(key, branch);
      }
    }
    frontier = [...candidates.values()].sort((a, b) => b.index - a.index || a.cost - b.cost).slice(0, BEAM_WIDTH);
  }
  signal?.throwIfAborted();
  report?.({ reached, total: points.length });
  return null;
}
