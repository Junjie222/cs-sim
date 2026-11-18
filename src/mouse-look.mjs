const sensitivityScale = 0.002;
const smoothingSeconds = 0.004;
const subCount = 0.015;

export function createMouseLook() {
  let pendingX = 0;
  let pendingY = 0;

  return {
    add(x, y) {
      if (Number.isFinite(x) && Number.isFinite(y)) {
        pendingX += x;
        pendingY += y;
      }
    },

    apply(pose, sensitivity, seconds, smooth = true) {
      if (pendingX === 0 && pendingY === 0) return;
      const remainder = smooth && seconds > 0 ? Math.exp(-seconds / smoothingSeconds) : 0;
      const tailX = pendingX * remainder;
      const tailY = pendingY * remainder;
      const nextX = Math.abs(tailX) < subCount ? 0 : tailX;
      const nextY = Math.abs(tailY) < subCount ? 0 : tailY;
      const scale = sensitivity * sensitivityScale;
      const yaw = pose.yaw - (pendingX - nextX) * scale;
      pose.yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
      pose.pitch = Math.max(-1.53, Math.min(1.53, pose.pitch - (pendingY - nextY) * scale));
      pendingX = nextX;
      pendingY = nextY;
    },

    reset() { pendingX = pendingY = 0; },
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
