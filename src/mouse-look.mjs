const sensitivityScale = 0.002;
const sourceSensitivityScale = 0.022 * Math.PI / 180;
const smoothingSeconds = 0.004;
const subCount = 0.015;
const maxCarry = 0.75;

export const equivalentSourceSensitivity = sensitivity => sensitivity * sensitivityScale / sourceSensitivityScale;
export const sourceLookSensitivity = sensitivity => sensitivity * sourceSensitivityScale / sensitivityScale;

// Raw mode assigns input to the tick whose time window actually contains it.
export function mouseTickWindow(now, pendingSeconds, ticksRemaining, distribute, fireAt) {
  if (fireAt !== undefined) return { until: fireAt, subTicks: 1 };
  return distribute && ticksRemaining > 1
    ? { until: now, subTicks: ticksRemaining }
    : { until: now - pendingSeconds * 1000, subTicks: 1 };
}

function carry(delta, remainder) {
  const tail = Math.min(maxCarry, Math.abs(delta * remainder));
  return tail < subCount ? 0 : Math.sign(delta) * tail;
}

function clampRad(deltaRad, maxDegPerSec, seconds) {
  const maxRad = (Math.max(0, maxDegPerSec) * Math.PI / 180) * seconds;
  return Math.max(-maxRad, Math.min(maxRad, deltaRad));
}

function rotate(pose, x, y, sensitivity, recoilPitch = 0, msl = null) {
  if (x === 0 && y === 0) return;
  const scale = sensitivity * sensitivityScale;
  const stepSeconds = msl?.seconds > 0 ? msl.seconds : 1 / 128;
  let yawRad = x * scale;
  let pitchRad = y * scale;
  if (msl?.enabled) {
    if (msl.affectYaw && Number.isFinite(msl.yawLimit)) yawRad = clampRad(yawRad, msl.yawLimit, stepSeconds);
    if (msl.affectPitch && Number.isFinite(msl.pitchLimit)) pitchRad = clampRad(pitchRad, msl.pitchLimit, stepSeconds);
  }
  const yaw = pose.yaw - yawRad;
  pose.yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
  if (pitchRad !== 0) {
    // Limit the visible camera. The simulation consumes the part of this turn that counters recoil.
    const visiblePitch = Math.max(-1.53, Math.min(1.53, pose.pitch + recoilPitch));
    const nextPitch = Math.max(-1.53, Math.min(1.53, visiblePitch - pitchRad));
    if (nextPitch !== visiblePitch) pose.pitch = nextPitch - recoilPitch;
  }
}

export function createMouseLook() {
  let pendingX = 0;
  let pendingY = 0;
  let queuedX = 0;
  let queuedY = 0;
  const events = [];
  let next = 0;

  return {
    add(x, y, timestamp = -Infinity, arrivedAt = Infinity) {
      if ((!x && !y) || !Number.isFinite(x) || !Number.isFinite(y)) return;
      // An event cannot have happened after it arrived. A stamp ahead of the page clock (Windows input timestamps
      // can run ahead of it) would hold this event, and every later one ordered behind it, until the frame
      // clock caught up: high FPS with late aim until a pause cleared the queue.
      const stamped = Math.min(Number.isNaN(timestamp) ? -Infinity : timestamp, arrivedAt);
      // Keep dispatch order when the browser rounds adjacent timestamps differently.
      const time = Math.max(stamped, events.at(-1)?.time ?? -Infinity);
      events.push({ x, y, time });
      queuedX += x;
      queuedY += y;
    },

    apply(pose, sensitivity, seconds, smooth = true, until = Infinity, recoilPitch = 0, subTicks = 1, msl = null) {
      while (next < events.length && events[next].time <= until) {
        const { x, y } = events[next++];
        queuedX -= x;
        queuedY -= y;
        pendingX += x;
        pendingY += y;
      }
      if (next === events.length) {
        events.length = 0;
        next = queuedX = queuedY = 0;
      } else if (next > 128 && next * 2 >= events.length) {
        events.splice(0, next);
        next = 0;
      }
      if (pendingX === 0 && pendingY === 0) return;
      const clamp = msl?.enabled ? { ...msl, seconds: seconds > 0 ? seconds : 1 / 128 } : null;
      // On multi-tick frames (e.g. 60Hz render running 2-3 128Hz ticks), distribute
      // buffered mouse turn evenly across the frame's sub-ticks so fast 180° air-strafes
      // get smooth per-tick yaw velocity instead of chunked overshoots.
      if (subTicks > 1) {
        const stepX = pendingX / subTicks;
        const stepY = pendingY / subTicks;
        rotate(pose, stepX, stepY, sensitivity, recoilPitch, clamp);
        pendingX -= stepX;
        pendingY -= stepY;
        return;
      }
      const remainder = smooth && seconds > 0 ? Math.exp(-seconds / smoothingSeconds) : 0;
      const nextX = carry(pendingX, remainder);
      const nextY = carry(pendingY, remainder);
      rotate(pose, pendingX - nextX, pendingY - nextY, sensitivity, recoilPitch, clamp);
      pendingX = nextX;
      pendingY = nextY;
    },

    preview(pose, sensitivity, smooth = true, msl = null) {
      // Present fresh input without advancing the simulation or spending the smoothing tail twice.
      if (next === events.length) return;
      const remainder = smooth ? Math.exp(-(1 / 240) / smoothingSeconds) : 0;
      const x = pendingX + queuedX;
      const y = pendingY + queuedY;
      const clamp = msl?.enabled ? { ...msl, seconds: 1 / 128 } : null;
      rotate(pose, x - carry(x, remainder), y - carry(y, remainder), sensitivity, 0, clamp);
    },

    reset() {
      events.length = 0;
      next = queuedX = queuedY = pendingX = pendingY = 0;
    },
  };
}

export async function lockMouse(element, raw) {
  if (!raw) return element.requestPointerLock();
  try {
    return await element.requestPointerLock({ unadjustedMovement: true });
  } catch (error) {
    if (!['NotSupportedError', 'NotAllowedError', 'SecurityError', 'UnknownError'].includes(error.name)) throw error;
    return element.requestPointerLock();
  }
}
