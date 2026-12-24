import { PLAYER_RADIUS, SOURCE_UNITS_PER_METER, TICK } from './movement.mjs';

const RAD_TO_DEG = 180 / Math.PI;
// Match the actual player collision hull width (2 * PLAYER_RADIUS in Source units, ~25.20u)
// so jumpstat distance equals the exact block gap the player can clear on kz_baxter.
export const HULL_EDGE_BONUS = 2 * PLAYER_RADIUS * SOURCE_UNITS_PER_METER;
const MIN_REPORT_DISTANCE = Object.freeze({
  LJ: 225,
  BH: 225,
  MBH: 225,
  WJ: 225,
  JB: 225,
  LAJ: 130,
});
const MAX_FLAT_OFFSET = 1.5; // Flat/block-to-block jumpstats require same-level takeoff and landing.
const MAX_LAJ_OFFSET = 64;

const JUMP_TYPE_NAMES = Object.freeze({
  LJ: 'Long Jump',
  BH: 'Bunnyhop',
  MBH: 'Multi-Bhop',
  WJ: 'Weird Jump',
  LAJ: 'Ladder Jump',
  JB: 'Jumpbug',
});

export function jumpstatModeLabel(physicsPreset) {
  if (physicsPreset === 'csgo-kz') return 'KZT';
  if (physicsPreset === 'csgo-standard') return 'VNL';
  if (physicsPreset === 'csgo-bhop' || physicsPreset === 'css-bhop') return 'BHOP';
  if (physicsPreset === 'csgo-surf') return 'SURF';
  return 'Custom';
}

export function jumpstatTier(type, distance, mode = 'KZT') {
  const isVnl = mode === 'VNL';
  if (type === 'LJ') {
    if (isVnl) {
      if (distance >= 253) return 'holyshit';
      if (distance >= 250.5) return 'wickedsick';
      if (distance >= 248) return 'wrecker';
      if (distance >= 245) return 'ownage';
      if (distance >= 240) return 'godlike';
      if (distance >= 235) return 'perfect';
      if (distance >= 230) return 'impressive';
      if (distance >= 225) return 'good';
      return 'meh';
    }
    if (distance >= 283) return 'holyshit';
    if (distance >= 277) return 'wickedsick';
    if (distance >= 270) return 'wrecker';
    if (distance >= 260) return 'ownage';
    if (distance >= 250) return 'godlike';
    if (distance >= 244) return 'perfect';
    if (distance >= 238) return 'impressive';
    if (distance >= 230) return 'good';
    return 'meh';
  }
  if (isVnl) {
    if (distance >= 320) return 'holyshit';
    if (distance >= 305) return 'wickedsick';
    if (distance >= 295) return 'wrecker';
    if (distance >= 285) return 'ownage';
    if (distance >= 275) return 'godlike';
    if (distance >= 260) return 'perfect';
    if (distance >= 245) return 'impressive';
    if (distance >= 230) return 'good';
    return 'meh';
  }
  if (distance >= 355) return 'holyshit';
  if (distance >= 335) return 'wickedsick';
  if (distance >= 315) return 'wrecker';
  if (distance >= 300) return 'ownage';
  if (distance >= 285) return 'godlike';
  if (distance >= 270) return 'perfect';
  if (distance >= 255) return 'impressive';
  if (distance >= 240) return 'good';
  return 'meh';
}

const SOUND_TIERS = new Set(['impressive', 'perfect', 'godlike', 'ownage', 'wrecker', 'wickedsick', 'holyshit']);
const GODLIKE_PLUS_TIERS = new Set(['godlike', 'ownage', 'wrecker', 'wickedsick', 'holyshit']);
const KZTIMER_VARIANTS = Object.freeze({
  impressive: 'kzt_impressive',
  perfect: 'kzt_perfect',
  godlike: 'kzt_godlike',
  ownage: 'kzt_ownage',
});

export function jumpstatSoundName(tier) {
  return SOUND_TIERS.has(tier) ? tier : null;
}

export function jumpstatAudioFile(sound, pack = 'gokz') {
  if (!sound) return null;
  if (pack === 'kztimer' && KZTIMER_VARIANTS[sound]) return KZTIMER_VARIANTS[sound];
  return sound;
}

export function createJumpstatTracker() {
  return {
    active: null,
    wasGrounded: true,
    wasLadder: false,
    lastGroundX: null,
    lastGroundY: null,
    lastGroundZ: null,
    lastGroundSpeed: null,
    groundTicks: 100,
    bhopChain: 0,
    lastLandOffset: 0,
    godlikeStreak: 0,
    personalBests: Object.create(null),
  };
}

/** Forgets the jump in progress. A new session also starts the streak over and takes the personal bests to beat (see jumpBests). */
export function cancelJumpstat(tracker, { resetSession = false, personalBests } = {}) {
  if (!tracker) return;
  tracker.active = null;
  tracker.bhopChain = 0;
  tracker.groundTicks = 100;
  tracker.lastLandOffset = 0;
  // After a teleport into the air the last ground is somewhere else, so no jump starts from it.
  tracker.wasGrounded = tracker.wasLadder = false;
  if (resetSession) {
    tracker.godlikeStreak = 0;
    tracker.personalBests = personalBests ?? Object.create(null);
  }
}

function startJump(tracker, player, input, events, modeLabel, playerName) {
  const fromLadder = tracker.wasLadder || Boolean(player.ladder);
  const isJb = events.includes('jumpbug');
  const isBhop = events.includes('bhop') || (!fromLadder && tracker.groundTicks <= 6);
  let type = 'LJ';
  if (fromLadder) {
    type = 'LAJ';
    tracker.bhopChain = 0;
  } else if (isJb) {
    type = 'JB';
    tracker.bhopChain = 0;
  } else if (isBhop) {
    if (tracker.lastLandOffset < -8 && tracker.bhopChain === 0) {
      type = 'WJ';
      tracker.bhopChain = 1;
    } else {
      tracker.bhopChain += 1;
      type = tracker.bhopChain >= 2 ? 'MBH' : 'BH';
    }
  } else {
    tracker.bhopChain = 0;
  }
  const useLastGround = !fromLadder && tracker.wasGrounded && tracker.lastGroundX !== null;
  const currentSpeed = Math.hypot(player.vx ?? 0, player.vz ?? 0) * SOURCE_UNITS_PER_METER;
  // On ground-takeoff LJ, stepPlayer already ran 1 tick of air-accel after jump(); use the
  // pre-jump ground speed so VNL Pre reads 250.00 instead of 253+.
  const preSpeed = useLastGround && tracker.lastGroundSpeed !== null ? tracker.lastGroundSpeed : currentSpeed;
  const tx = useLastGround ? tracker.lastGroundX : player.x - (player.vx ?? 0) * TICK;
  const ty = useLastGround ? tracker.lastGroundY : (fromLadder ? player.y : player.y - (player.vy ?? 0) * TICK);
  const tz = useLastGround ? tracker.lastGroundZ : player.z - (player.vz ?? 0) * TICK;
  tracker.active = {
    type,
    modeLabel,
    playerName,
    takeoffX: tx,
    takeoffY: ty,
    takeoffZ: tz,
    prevX: tx,
    prevY: ty,
    prevZ: tz,
    prevVy: player.vy ?? 0,
    prevSpeed: preSpeed,
    preSpeed,
    maxSpeed: preSpeed,
    maxHeight: 0,
    airTicks: 0,
    syncTicks: 0,
    syncSampleTicks: 0,
    wTicks: 0,
    wReleasedClean: !input?.forward,
    olTicks: 0,
    daTicks: 0,
    crouchTicks: 0,
    airPathMeters: 0,
    fell: null,
    positions: [[player.x, player.z]],
    strafes: [],
  };
}

function maxPerpendicularDeviation(positions, x0, z0, x1, z1) {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) return 0;
  const invLen = 1 / len;
  let maxDist = 0;
  for (let i = 1; i < positions.length - 1; i += 1) {
    const [px, pz] = positions[i];
    const perp = Math.abs((px - x0) * dz - (pz - z0) * dx) * invLen;
    if (perp > maxDist) maxDist = perp;
  }
  return maxDist * SOURCE_UNITS_PER_METER;
}

/**
 * One tick. Returns the jump that ended on it, if it is worth reporting: at least `minDistance` units, or `minorDistance` for a
 * caller that shows every jump. A jump under `minDistance` is `minor`: it is no personal best and makes no sound.
 */
export function stepJumpstatTracker(tracker, player, input, yawDelta = 0, events = [], {
  modeLabel = 'KZT',
  playerName = 'Player',
  minDistance = null,
  minorDistance = null,
  showFailed = true,
} = {}) {
  if (!tracker || !player) return null;
  if (player.noclipOrigin) {
    cancelJumpstat(tracker);
    tracker.wasGrounded = false;
    tracker.wasLadder = false;
    return null;
  }

  const grounded = Boolean(player.grounded);
  const onLadder = Boolean(player.ladder);
  const jumpedEvent = events.some(e => e === 'jump' || e === 'bhop' || e === 'jumpbug' || e === 'edgejump');

  let completed = null;

  // Check landing while a jump is active (also handles instant bhop landing + re-takeoff on same tick).
  if (tracker.active && (grounded || onLadder || jumpedEvent)) {
    const j = tracker.active;
    const instantBounce = !grounded && !onLadder && jumpedEvent;
    const landX = instantBounce ? player.x - (player.vx ?? 0) * TICK : player.x;
    const landY = instantBounce ? player.y - (player.vy ?? 0) * TICK : player.y;
    const landZ = instantBounce ? player.z - (player.vz ?? 0) * TICK : player.z;
    const offsetU = (landY - j.takeoffY) * SOURCE_UNITS_PER_METER;
    tracker.lastLandOffset = offsetU;

    const maxOffset = j.type === 'LAJ' ? MAX_LAJ_OFFSET : MAX_FLAT_OFFSET;
    // A flat jump that lands lower than it took off missed its block: it is reported as FAILED, measured to the point
    // where the hull dropped below the takeoff level.
    const failed = showFailed && !onLadder && j.type !== 'LAJ' && offsetU < -maxOffset && j.fell !== null;
    if (!onLadder && j.airTicks >= 10 && (Math.abs(offsetU) <= maxOffset || failed)) {
      // Interpolate the landing tick back to the exact instant the hull crossed landY
      // (removes extra horizontal ground slide after touchdown inside the final tick).
      let landFrac = 1;
      const fallDist = j.prevY - landY;
      const expectedDrop = -(j.prevVy ?? 0) * TICK;
      if (fallDist >= 0 && expectedDrop > 1e-4 && fallDist < expectedDrop) {
        landFrac = Math.max(0, Math.min(1, fallDist / expectedDrop));
      }
      const trueLandX = failed ? j.fell.x : j.prevX + (landX - j.prevX) * landFrac;
      const trueLandZ = failed ? j.fell.z : j.prevZ + (landZ - j.prevZ) * landFrac;
      if (!failed) {
        j.airPathMeters += Math.hypot(trueLandX - j.prevX, trueLandZ - j.prevZ);
        j.positions.push([trueLandX, trueLandZ]);
      }
      const straightU = Math.hypot(trueLandX - j.takeoffX, trueLandZ - j.takeoffZ) * SOURCE_UNITS_PER_METER;
      const distance = straightU + (j.type === 'LAJ' ? 0 : HULL_EDGE_BONUS);
      const minDist = j.type === 'LAJ' || !Number.isFinite(minDistance) ? MIN_REPORT_DISTANCE[j.type] ?? 225 : minDistance;
      const minor = distance < minDist && !failed && Number.isFinite(minorDistance) && distance >= minorDistance;
      if ((distance >= minDist || minor) && straightU >= 64) {
        const airpath = straightU > 1 ? Math.max(1, (j.airPathMeters * SOURCE_UNITS_PER_METER) / straightU) : 1;
        const deviation = maxPerpendicularDeviation(j.positions, j.takeoffX, j.takeoffZ, trueLandX, trueLandZ);
        const syncDenom = j.syncSampleTicks > 0 ? j.syncSampleTicks : j.airTicks;
        const sync = syncDenom > 0 ? (j.syncTicks / syncDenom) * 100 : 0;
        const airtime = (j.airTicks + landFrac) * TICK;
        const strafes = j.strafes.map((s, idx) => {
          const sDenom = s.syncSampleTicks > 0 ? s.syncSampleTicks : s.ticks;
          return {
            index: idx + 1,
            sync: sDenom > 0 ? Math.round((s.syncTicks / sDenom) * 100) : 0,
            gain: s.gain,
            loss: s.loss,
            airtimePct: j.airTicks > 0 ? Math.round((s.ticks / j.airTicks) * 100) : 0,
            width: s.widthDeg,
            ol: s.ol,
            da: s.da,
          };
        });
        const avgWidth = strafes.length
          ? strafes.reduce((sum, s) => sum + s.width, 0) / strafes.length
          : 0;
        const tier = failed ? 'failed' : jumpstatTier(j.type, distance, j.modeLabel);
        let sound = null;
        let isPB = false;
        let newBest = false;
        let streak = 0;
        let streakLabel = null;
        if (!failed && !minor) {
          const pbKey = `${j.modeLabel}:${j.type}`;
          const prevBest = tracker.personalBests?.[pbKey];
          if (tracker.personalBests) {
            isPB = Boolean(jumpstatSoundName(tier) && Number.isFinite(prevBest) && distance > prevBest);
            newBest = !Number.isFinite(prevBest) || distance > prevBest;
            if (newBest) tracker.personalBests[pbKey] = distance;
          }
          if (GODLIKE_PLUS_TIERS.has(tier)) {
            tracker.godlikeStreak = (tracker.godlikeStreak ?? 0) + 1;
            streak = tracker.godlikeStreak;
          } else {
            tracker.godlikeStreak = 0;
          }
          if (streak === 3) {
            sound = 'rampage';
            streakLabel = 'RAMPAGE (3x)';
          } else if (streak === 5) {
            sound = 'dominating';
            streakLabel = 'DOMINATING (5x)';
          } else if (streak === 7) {
            sound = 'unstoppable';
            streakLabel = 'UNSTOPPABLE (7x)';
          } else if (streak >= 9 && streak % 2 === 1) {
            sound = 'holyshit';
            streakLabel = `HOLY SHIT (${streak}x)`;
          } else if (isPB && tier !== 'holyshit' && tier !== 'wrecker') {
            sound = 'wickedsick';
          } else {
            sound = jumpstatSoundName(tier);
          }
        }
        completed = {
          type: j.type,
          typeName: JUMP_TYPE_NAMES[j.type] ?? 'Long Jump',
          mode: j.modeLabel,
          playerName: j.playerName,
          distance,
          failed,
          minor,
          tier,
          sound,
          isPB,
          newBest,
          streak,
          streakLabel,
          pre: j.preSpeed,
          max: j.maxSpeed,
          airpath,
          deviation,
          height: j.maxHeight,
          sync,
          airTicks: j.airTicks,
          airtime,
          offset: offsetU,
          wTicks: j.wTicks,
          wReleasedClean: j.wReleasedClean,
          ol: j.olTicks,
          da: j.daTicks,
          crouched: j.crouchTicks,
          width: avgWidth,
          strafes,
        };
      }
    }
    tracker.active = null;
  }

  // Detect takeoff into a new jump.
  if (!grounded && !onLadder && (jumpedEvent || (!tracker.active && (tracker.wasGrounded || tracker.wasLadder)))) {
    startJump(tracker, player, input, events, modeLabel, playerName);
  }

  // Record airborne tick metrics.
  if (tracker.active && !grounded && !onLadder) {
    const j = tracker.active;
    j.airTicks += 1;
    const speedU = Math.hypot(player.vx ?? 0, player.vz ?? 0) * SOURCE_UNITS_PER_METER;
    const deltaSpeed = speedU - j.prevSpeed;
    if (speedU > j.maxSpeed) j.maxSpeed = speedU;
    const heightU = (player.y - j.takeoffY) * SOURCE_UNITS_PER_METER;
    if (heightU > j.maxHeight) j.maxHeight = heightU;
    // The first time the hull falls below its takeoff level, on the way down: where a jump that misses its block ends.
    if (!j.fell && j.airTicks > 1 && player.y < j.takeoffY && j.prevY >= j.takeoffY && j.prevY > player.y) {
      const t = (j.prevY - j.takeoffY) / (j.prevY - player.y);
      j.fell = { x: j.prevX + (player.x - j.prevX) * t, z: j.prevZ + (player.z - j.prevZ) * t };
    }

    const dx = player.x - j.prevX;
    const dz = player.z - j.prevZ;
    j.airPathMeters += Math.hypot(dx, dz);
    j.positions.push([player.x, player.z]);
    j.prevX = player.x;
    j.prevY = player.y;
    j.prevZ = player.z;
    j.prevVy = player.vy ?? 0;
    j.prevSpeed = speedU;

    const left = Boolean(input?.left);
    const right = Boolean(input?.right);
    const ol = left && right;
    const da = !left && !right;
    if (ol) j.olTicks += 1;
    if (da) j.daTicks += 1;
    if (input?.forward) {
      j.wTicks += 1;
      if (j.airTicks > 2) j.wReleasedClean = false;
    }
    if (player.crouched) j.crouchTicks += 1;

    // VNL (csgo-standard) runs 64 Hz air-strafe acceleration on odd player.airTicks only;
    // lock to player.airTicks so Sync can never go out of phase across bhops or frame boundaries.
    const simAirTick = Number.isFinite(player.airTicks) && player.airTicks > 0 ? player.airTicks : j.airTicks;
    const evalSync = j.modeLabel !== 'VNL' || simAirTick % 2 === 1;
    const gained = evalSync && deltaSpeed > 0.05;
    if (evalSync) j.syncSampleTicks += 1;
    if (gained) j.syncTicks += 1;

    // Strafe segmentation: A (-1) vs D (+1), falling back to mouse turn sign during dead-air transitions.
    let dir = 0;
    if (left && !right) dir = -1;
    else if (right && !left) dir = 1;
    else if (Math.abs(yawDelta) > 1e-4) dir = yawDelta > 0 ? -1 : 1;

    let strafe = j.strafes.at(-1);
    if (!strafe) {
      strafe = { dir, ticks: 0, syncTicks: 0, syncSampleTicks: 0, gain: 0, loss: 0, widthDeg: 0, ol: 0, da: 0 };
      j.strafes.push(strafe);
    } else if (dir !== 0 && strafe.dir === 0) {
      strafe.dir = dir;
    } else if (dir !== 0 && dir !== strafe.dir) {
      strafe = { dir, ticks: 0, syncTicks: 0, syncSampleTicks: 0, gain: 0, loss: 0, widthDeg: 0, ol: 0, da: 0 };
      j.strafes.push(strafe);
    }
    strafe.ticks += 1;
    if (evalSync) strafe.syncSampleTicks += 1;
    if (gained) strafe.syncTicks += 1;
    if (deltaSpeed > 0) strafe.gain += deltaSpeed;
    else if (deltaSpeed < 0) strafe.loss += -deltaSpeed;
    strafe.widthDeg += Math.abs(yawDelta) * RAD_TO_DEG;
    if (ol) strafe.ol += 1;
    if (da) strafe.da += 1;
  }

  if (grounded) {
    tracker.groundTicks += 1;
    tracker.lastGroundX = player.x;
    tracker.lastGroundY = player.y;
    tracker.lastGroundZ = player.z;
    tracker.lastGroundSpeed = Math.hypot(player.vx ?? 0, player.vz ?? 0) * SOURCE_UNITS_PER_METER;
  } else {
    tracker.groundTicks = 0;
  }
  tracker.wasGrounded = grounded;
  tracker.wasLadder = onLadder;
  return completed;
}

export function formatJumpstatSummaryLine(js) {
  return `[KZ] ${js.failed ? 'FAILED ' : ''}${js.type}: ${js.distance.toFixed(4)} ` +
    `[Pre: ${js.pre.toFixed(2)} | Max: ${js.max.toFixed(1)} | Airpath: ${js.airpath.toFixed(4)} | ` +
    `Deviation: ${js.deviation.toFixed(3)} | Height: ${js.height.toFixed(2)} | Sync: ${js.sync.toFixed(1)} | ` +
    `Air: ${js.airTicks} | -W: ${js.wReleasedClean ? '✓' : '✗'} | W: ${js.wTicks} | OL: ${js.ol} | DA: ${js.da}]`;
}

export function formatJumpstatConsole(js) {
  const lines = [
    formatJumpstatSummaryLine(js),
    `${js.playerName} jumped ${js.distance.toFixed(4)} units with a ${js.typeName}`,
    `${js.mode} | ${js.strafes.length} Strafes | ${Math.round(js.sync)}% Sync | ` +
      `${js.pre.toFixed(2)} Pre | ${js.max.toFixed(2)} Max | ${js.wTicks} W | ${js.ol} OL | ${js.da} DA | ` +
      `${js.width.toFixed(1)}° Width | ${js.height.toFixed(1)} Height | ${js.airtime.toFixed(3)} Airtime | ` +
      `${js.offset.toFixed(1)} Offset | ${js.crouched} Crouched`,
    '  #.  Sync      Gain      Loss      Airtime   Width     OL     DA',
  ];
  for (const s of js.strafes) {
    const num = `${s.index}.`.padStart(4);
    const sync = `${s.sync}%`.padStart(5);
    const gain = s.gain.toFixed(2).padStart(10);
    const loss = s.loss.toFixed(2).padStart(10);
    const air = `${s.airtimePct}%`.padStart(8);
    const width = `${s.width.toFixed(1)}°`.padStart(10);
    const ol = String(s.ol).padStart(6);
    const da = String(s.da).padStart(7);
    lines.push(`${num} ${sync} ${gain} ${loss} ${air} ${width} ${ol} ${da}`);
  }
  return lines;
}
