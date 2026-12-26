// Which enemies the radar shows, by Counter-Strike's rule: an enemy is on it while the player or a teammate sees them, then a
// mark stays where they were last seen and fades. Also which level of a two-level map a height belongs to.

const CHECK_SECONDS = 1 / 8;
/** How long the last-seen mark stays, how long a shot marks the shooter, and the height that counts as another floor (metres). */
export const LAST_SEEN_SECONDS = 4;
export const SHOT_MARK_SECONDS = 0.35;
export const FLOOR_HEIGHT = 2.5;

export function createRadarSpotting() {
  // Per enemy id: what is known about it. `visible` is the last sight check, `seen` whether it was ever spotted in this life.
  return { marks: new Map(), shots: new Map() };
}

export function clearRadarSpotting(spotting) {
  spotting.marks.clear();
  spotting.shots.clear();
}

/** An actor fired: `seconds` is the session clock the other calls use too. */
export const noteRadarShot = (spotting, id, seconds) => { spotting.shots.set(id, seconds); };

/** Whether a point is inside the view: `tanH` and `tanV` are the tangents of half the picture's horizontal and vertical FOV. */
export function pointInView(pose, x, y, z, tanH, tanV) {
  const dx = x - pose.x, dy = y - pose.eyeY, dz = z - pose.z;
  const cos = Math.cos(pose.yaw), sin = Math.sin(pose.yaw);
  const ahead = -(dx * sin + dz * cos);
  const cosPitch = Math.cos(pose.pitch), sinPitch = Math.sin(pose.pitch);
  const depth = ahead * cosPitch + dy * sinPitch;
  return depth > 0.05 && Math.abs(dx * cos - dz * sin) <= depth * tanH && Math.abs(dy * cosPitch - ahead * sinPitch) <= depth * tanV;
}

/**
 * Brings the enemies' marks up to date. Call it as often as the radar draws; each enemy's own sight traces run eight times a
 * second, and only for one inside the view. `sightClear(from, to)` says whether nothing solid is between two points.
 */
export function stepRadarSpotting(spotting, { now, pose, alive = true, bots, sightClear, tanH, tanV }) {
  for (const bot of bots) {
    if (bot.team === 0) continue;
    let mark = spotting.marks.get(bot.id);
    if (!bot.alive) {
      if (mark) spotting.marks.delete(bot.id);
      continue;
    }
    if (!mark) {
      // Starting at different times spreads the enemies' traces over the frames.
      spotting.marks.set(bot.id, mark = { visible: false, seen: false, checkedAt: now - CHECK_SECONDS * (spotting.marks.size % 4) / 4, seenAt: -Infinity, x: 0, y: 0, z: 0 });
    }
    // The clock starts over with a new session.
    if (now < mark.checkedAt) { mark.checkedAt = -Infinity; mark.seen = false; }
    if (now - mark.checkedAt >= CHECK_SECONDS) {
      mark.checkedAt = now;
      mark.visible = alive && playerSees(pose, bot, sightClear, tanH, tanV);
    }
    if (mark.visible || bots.some(ally => ally.team === 0 && ally.alive && ally.visibleEnemy === bot)) {
      mark.seen = true;
      mark.seenAt = now;
      mark.x = bot.x;
      mark.y = bot.y;
      mark.z = bot.z;
    }
  }
}

/** The enemies the radar shows as a dot now, one bit for each place in `bots`: what a take keeps of the marks. */
export function spottedMask(spotting, bots, now) {
  let mask = 0;
  for (let i = 0; i < bots.length && i < 9; i++) {
    const mark = bots[i].team !== 0 && bots[i].alive && spotting.marks.get(bots[i].id);
    if (mark && mark.seen && now - mark.seenAt <= CHECK_SECONDS) mask |= 1 << i;
  }
  return mask;
}

function playerSees(pose, bot, sightClear, tanH, tanV) {
  const head = bot.y + (bot.crouched ? 1.2 : 1.62), chest = bot.y + (bot.crouched ? 0.75 : 1.15);
  for (const height of [head, chest]) {
    if (pointInView(pose, bot.x, height, bot.z, tanH, tanV) && sightClear([pose.x, pose.eyeY, pose.z], [bot.x, height, bot.z])) return true;
  }
  return false;
}

/** Whether every enemy is drawn all the time: the setting is 'spotted', 'practice' (always in Practice) or 'all'. */
export const radarShowsAll = (setting, practice) => setting === 'all' || (setting === 'practice' && practice);

/**
 * The marks to draw: { id, team, x, z, ghost, alpha, height, lower, firing }. `height` is 1 for one above the player, -1 below
 * and 0 on the same floor; `lower` is the level it is on (see onLowerLevel).
 */
export function radarMarks(spotting, { now, pose, bots, showAll, lowerBelow = -Infinity }) {
  const marks = [];
  for (const bot of bots) {
    if (!bot.alive) continue;
    const known = bot.team === 0 || showAll ? null : spotting.marks.get(bot.id);
    if (known === undefined || (known && !known.seen)) continue;
    const age = known ? now - known.seenAt : 0;
    if (age >= LAST_SEEN_SECONDS) continue;
    // The sight checks are a moment apart, so an enemy just seen is still a dot between two of them.
    const ghost = age > CHECK_SECONDS;
    const at = ghost ? known : bot;
    const rise = at.y - pose.y;
    marks.push({ id: bot.id, team: bot.team, x: at.x, z: at.z, ghost, alpha: ghost ? Math.min(1, 2 * (1 - age / LAST_SEEN_SECONDS)) : 1,
      height: rise > FLOOR_HEIGHT ? 1 : rise < -FLOOR_HEIGHT ? -1 : 0, lower: onLowerLevel(at.y, lowerBelow),
      firing: !ghost && now - (spotting.shots.get(bot.id) ?? -Infinity) < SHOT_MARK_SECONDS });
  }
  return marks;
}

/** Whether a height is on a map's lower level, under `lowerBelow` metres (-Infinity on a map with one level). */
export const onLowerLevel = (y, lowerBelow) => y < lowerBelow;
