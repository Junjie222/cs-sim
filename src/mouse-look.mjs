const sensitivityScale = 0.002;
const smoothingSeconds = 0.004;
const subCount = 0.015;
const maxCarry = 0.75;

function carry(delta, remainder) {
  const tail = Math.min(maxCarry, Math.abs(delta * remainder));
  return tail < subCount ? 0 : Math.sign(delta) * tail;
}

function rotate(pose, x, y, sensitivity) {
  if (x === 0 && y === 0) return;
  const scale = sensitivity * sensitivityScale;
  const yaw = pose.yaw - x * scale;
  pose.yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
  pose.pitch = Math.max(-1.53, Math.min(1.53, pose.pitch - y * scale));
}

export function createMouseLook() {
  let pendingX = 0;
  let pendingY = 0;
  let queuedX = 0;
  let queuedY = 0;
  const events = [];
  let next = 0;

  return {
    add(x, y, timestamp = -Infinity) {
      if ((!x && !y) || !Number.isFinite(x) || !Number.isFinite(y)) return;
      // Keep dispatch order when the browser rounds adjacent timestamps differently.
      const time = Math.max(timestamp, events.at(-1)?.time ?? -Infinity);
      events.push({ x, y, time });
      queuedX += x;
      queuedY += y;
    },

    apply(pose, sensitivity, seconds, smooth = true, until = Infinity) {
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
      const remainder = smooth && seconds > 0 ? Math.exp(-seconds / smoothingSeconds) : 0;
      const nextX = carry(pendingX, remainder);
      const nextY = carry(pendingY, remainder);
      rotate(pose, pendingX - nextX, pendingY - nextY, sensitivity);
      pendingX = nextX;
      pendingY = nextY;
    },

    preview(pose, sensitivity, smooth = true) {
      // Present fresh input without advancing the simulation or spending the smoothing tail twice.
      if (next === events.length) return;
      const remainder = smooth ? Math.exp(-(1 / 240) / smoothingSeconds) : 0;
      const x = pendingX + queuedX;
      const y = pendingY + queuedY;
      rotate(pose, x - carry(x, remainder), y - carry(y, remainder), sensitivity);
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
    if (error.name !== 'NotSupportedError') throw error;
    return element.requestPointerLock();
  }
}
