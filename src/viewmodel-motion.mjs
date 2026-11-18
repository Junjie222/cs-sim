const clamp = (number, min, max) => Math.max(min, Math.min(max, number));

export const DEFAULT_VIEWMODEL_MOTION = Object.freeze([0.4, 0.25, 0.78, 0.65]);

export function stepViewmodelSway(sway, yaw, pitch, seconds) {
  const retention = Math.exp(-seconds / 0.072);
  sway[0] = clamp(sway[0] * retention + Math.atan2(Math.sin(yaw), Math.cos(yaw)) * 0.48, -0.18, 0.18);
  sway[1] = clamp(sway[1] * retention + pitch * 0.48, -0.18, 0.18);
  if (Math.abs(sway[0]) < 1e-4) sway[0] = 0;
  if (Math.abs(sway[1]) < 1e-4) sway[1] = 0;
}

export function viewmodelMotion(pose, time) {
  const [lateral, vertical, cycle, scale] = pose.viewmodelMotion ?? DEFAULT_VIEWMODEL_MOTION;
  const speed = pose.grounded ? clamp(Math.hypot(pose.vx ?? 0, pose.vz ?? 0) / 6.25, 0, 1.15) : 0;
  const phase = time * 2 * Math.PI / clamp(cycle, 0.2, 1.5);
  const [yaw, pitch] = pose.sway ?? [0, 0];
  return {
    x: Math.sin(phase) * speed * lateral * 0.038 - yaw * scale * 0.15,
    y: (0.5 - 0.5 * Math.cos(2 * phase)) * speed * vertical * 0.055 - pitch * scale * 0.14,
    yaw: -yaw * scale * 0.7,
    pitch: -pitch * scale * 0.7,
    roll: Math.sin(phase) * speed * lateral * 0.024 - yaw * scale * 0.37,
  };
}
