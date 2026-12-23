// Finds the floor a ladder of a CS map pack leads onto, with the app's own movement code. Used by derive-ladders.mjs for new
// packs and by fix-ladder-landings.mjs for installed ones.
import { standingPosition, createPlayer, MOVEMENT_PRESETS, stepPlayer } from '../../src/movement.mjs';
import { landingHasFloor, stepLadder } from '../../src/map-traversal.mjs';

const PRESETS = [MOVEMENT_PRESETS['csgo-standard'].physics, MOVEMENT_PRESETS['csgo-kz'].physics];
const BEHIND = [-0.45, -0.55, -0.65, -0.8, -0.95, -1.1, -1.25, -1.4, -1.55, -1.7, -1.85];
const SIDES = [0, -0.27, 0.27, -0.5, 0.5];

const query = (near, player) => near(player.x, player.z, 1.2, player.y - 2.6, player.y + 3.6);

/** A player who walked into the foot of a ladder and climbed, W held, to `below` under its top, or null. */
export function climberNearTop(ladder, near, { physics = PRESETS[0], below = 0.8, start = null } = {}) {
  const [nx, nz] = ladder.normal, yaw = Math.atan2(nx, nz);
  // From the floor in front; a ladder that starts above it is jumped onto.
  for (const [out, lift, jumped] of start ? [[0, 0]] : [[1, 0.5], [0.7, 0.5], [1.3, 0.5], [0.45, 0.6, true], [0.45, 1.3, true], [0.7, 1.3, true]]) {
    const player = start ? { ...start, yaw, pitch: 0 }
      : createPlayer({ x: ladder.bottom[0] + nx * out, y: ladder.bottom[1] + lift, z: ladder.bottom[2] + nz * out, yaw });
    if (jumped) player.grounded = false;
    if (!start && !jumped) for (let tick = 0; tick < 64; tick++) stepPlayer(player, { yaw }, query(near, player), { physics });
    const limit = 256 + (ladder.top[1] - ladder.bottom[1]) * 45;
    for (let tick = 0; tick < limit; tick++) {
      const climbing = stepLadder(player, { forward: 1, ladderScale: physics.ladderScale }, [ladder], near);
      if (climbing && player.ladder && player.y >= ladder.top[1] - below) return player;
      if (!climbing) stepPlayer(player, { forward: 1, yaw }, query(near, player), { physics });
    }
  }
  return null;
}

/**
 * Goes on from `climber` for up to `seconds` and returns the player where they first stand on a floor near the top, or null.
 * With `turn` ({ yaw, input }) they turn and change keys just under the top; otherwise W stays held, facing the ladder.
 */
export function leaveTop(climber, ladder, near, { physics = PRESETS[0], seconds = 4, turn = null, rails = false } = {}) {
  const facing = Math.atan2(...ladder.normal);
  const player = { ...climber, ladder: climber.ladder && { ...climber.ladder, ladder } };
  let turned = false, stood = 0;
  for (let tick = 0; tick < seconds * 128; tick++) {
    if (turn && player.y >= ladder.top[1] - 0.05) turned = true;
    player.yaw = facing + (turned ? turn.yaw : 0);
    const input = { forward: 1, yaw: player.yaw, ...(turned && turn.input) };
    const climbing = stepLadder(player, { ...input, ladderScale: physics.ladderScale }, [ladder], near);
    if (!climbing) stepPlayer(player, input, query(near, player), { physics });
    if (player.y < ladder.top[1] - 2.5) return null;
    // The narrow top of the rails also holds a player; that is not the floor above. With `rails` it will do, once they stay.
    if (climbing || !player.grounded || player.y < ladder.top[1] - 1.3) { stood = 0; continue; }
    if (landingHasFloor([player.x, player.y, player.z], near)) return player;
    if (rails && ++stood > 64) return player;
  }
  return null;
}

// A hop may come down a little short or far of the landing; one who is carried across ends on it.
const arrives = (player, floor, depth) => player && (depth < 0 || Math.abs(player.y - floor.y) < 0.2);

/** Whether a climber who just keeps W held gets off the top onto a floor (or stands on the rails), with both CS:GO movement presets. */
export function climbsOver(ladder, near, start = null, { rails = false } = {}) {
  return PRESETS.every(physics => {
    const climber = climberNearTop(ladder, near, { physics, start });
    return Boolean(climber && leaveTop(climber, ladder, near, { physics, rails }));
  });
}

/**
 * The same ladder with a landing on a real floor: the nearest one behind the top, else, only when W alone does not end on any
 * floor or standing on the rails, one beside or in front of it. Without either it is `open`: no landing, and the ladder holds on
 * a little above its top (see landingBehind in map-traversal.mjs). Every landing is one the climber reached.
 */
export function findLadderLanding(ladder, near, start = null) {
  const { landing, open: _, ...plain } = ladder;
  const open = { ...plain, open: true };
  const [x, top, z] = plain.top, [nx, nz] = plain.normal;
  const climbers = PRESETS.map(physics => climberNearTop(plain, near, { physics, start }));
  if (climbers.includes(null)) return plain;
  const tried = (depth, side) => {
    const px = x + nx * depth + nz * side, pz = z + nz * depth - nx * side;
    const solids = near(px, pz, 0.52, top - 1.4, top + 2.4);
    const heights = [...new Set(solids.map(s => s.y + s.h / 2))].filter(y => y >= top - 1.25 && y <= top + 0.4).sort((a, b) => b - a);
    const seen = new Set();
    for (const height of heights) {
      const floor = standingPosition({ x: px, y: height, z: pz }, solids);
      if (!floor || seen.has(floor.y) || !landingHasFloor([px, floor.y, pz], near)) continue;
      seen.add(floor.y);
      if (Math.hypot(depth, side, floor.y - top) >= 1.95) continue;
      const found = { ...plain, landing: [px, floor.y, pz].map(n => +n.toFixed(4)) };
      if (PRESETS.every((physics, i) => arrives(leaveTop(climbers[i], found, near, { physics, seconds: 2.5 }), floor, depth))) return found;
    }
    return null;
  };
  for (const depth of BEHIND) for (const side of SIDES) {
    const found = Math.abs(side) <= plain.width / 2 && tried(depth, side);
    if (found) return found;
  }
  if (PRESETS.every((physics, i) => leaveTop(climbers[i], open, near, { physics, rails: true }))) return open;
  const beside = [];
  for (let depth = 0; depth <= 1.51; depth += 0.25) for (let side = -1.5; side <= 1.51; side += 0.25) beside.push([depth, side]);
  beside.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  for (const spot of beside) {
    const found = tried(...spot);
    if (found) return found;
  }
  return open;
}
