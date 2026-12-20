// Sun placement for the World page: a camera-relative sky pad
// (SunPlacementMap, PlaceSun, SunPreset).
//
// Angles are degrees. Azimuth turns around the world's vertical axis with the custom skies' convention
// (custom-sky.mjs: a direction (x, y, z) has azimuth atan2(x, z)); elevation is the height above the horizon.
// The pad is camera-relative: its middle is the direction the camera faces, left and right are the camera's
// left and right, and up is higher. Placing the sun therefore always reads the same on screen, whatever map or
// camera angle you are on.

export const SUN_ELEVATION_MIN = -10;
export const SUN_ELEVATION_MAX = 90;
// The pad's horizon line sits 90% of the way down: 100 degrees of elevation span its height.
const PAD_SPAN = SUN_ELEVATION_MAX - SUN_ELEVATION_MIN;

const DEG = Math.PI / 180;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** An angle in degrees, wrapped to (-180, 180]. */
export function wrapDegrees(value) {
  const wrapped = ((value + 180) % 360 + 360) % 360 - 180;
  return wrapped === -180 ? 180 : wrapped;
}

export const clampElevation = elevation => clamp(Number.isFinite(elevation) ? elevation : 45, SUN_ELEVATION_MIN, SUN_ELEVATION_MAX);

/** Unit vector toward the sun: { x, y, z }. */
export function sunVector(azimuth, elevation) {
  const a = azimuth * DEG, e = elevation * DEG;
  return { x: Math.cos(e) * Math.sin(a), y: Math.sin(e), z: Math.cos(e) * Math.cos(a) };
}

/** Azimuth and elevation of a direction toward the sun (need not be normalized). */
export function sunAngles({ x, y, z }) {
  const length = Math.hypot(x, y, z) || 1;
  return {
    azimuth: wrapDegrees(Math.atan2(x, z) / DEG),
    elevation: Math.asin(clamp(y / length, -1, 1)) / DEG,
  };
}

/**
 * The azimuth the camera faces. A camera with yaw `yaw` (radians, three.js YXZ order) looks along
 * (-sin yaw, 0, -cos yaw).
 */
export const cameraAzimuth = yaw => wrapDegrees((Number.isFinite(yaw) ? yaw : 0) / DEG + 180);

/** Where the sun sits relative to the view, in degrees: 0 ahead, positive to the right, +-180 behind. */
export const relativeAzimuth = (azimuth, yaw) => wrapDegrees(cameraAzimuth(yaw) - azimuth);

/** The pad point (0-1 on both axes, y down) that shows the sun at these angles for a camera with `yaw`. */
export function padPoint(azimuth, elevation, yaw) {
  return { x: (relativeAzimuth(azimuth, yaw) + 180) / 360, y: (SUN_ELEVATION_MAX - clampElevation(elevation)) / PAD_SPAN };
}

/** The sun angles for a pad point (0-1 on both axes, y down), for a camera with `yaw`. */
export function padAngles(x, y, yaw) {
  const relative = clamp(x, 0, 1) * 360 - 180;
  return {
    azimuth: Math.round(wrapDegrees(cameraAzimuth(yaw) - relative) * 10) / 10,
    elevation: Math.round(clampElevation(SUN_ELEVATION_MAX - clamp(y, 0, 1) * PAD_SPAN) * 10) / 10,
  };
}

/** Plain words for where the sun is: "40° high, to your left". */
export function describeSun(azimuth, elevation, yaw) {
  const relative = relativeAzimuth(azimuth, yaw);
  const side = Math.abs(relative) < 15 ? 'ahead' : Math.abs(relative) > 165 ? 'behind you' : relative < 0 ? 'to your left' : 'to your right';
  const height = elevation < 0 ? `${Math.round(-elevation)}° below the horizon` : `${Math.round(elevation)}° high`;
  return `${height}, ${side}`;
}

// Camera-relative placements. Left, Front and Right keep the sun at least 15° up; Aim puts it where the camera looks.
export const SUN_SIDES = Object.freeze({
  left: { label: 'Left', relative: -70, title: 'Sun from your left' },
  front: { label: 'Front', relative: 0, title: 'Sun ahead of the camera (backlight)' },
  right: { label: 'Right', relative: 70, title: 'Sun from your right' },
  behind: { label: 'Behind', relative: 180, title: 'Sun behind the camera (front light)' },
  aim: { label: 'Aim', relative: 0, title: 'Put the sun exactly where the camera looks' },
});

/** The look values for a side button, from the camera's `yaw` and `pitch` (radians) and the current sun height. */
export function placeSunAt(side, yaw, pitch, elevation) {
  const entry = SUN_SIDES[side];
  if (!entry) return null;
  const azimuth = wrapDegrees(cameraAzimuth(yaw) - entry.relative);
  const height = side === 'aim' ? (Number.isFinite(pitch) ? pitch / DEG : 30) : Math.max(15, Number.isFinite(elevation) ? elevation : 45);
  return { sunPlace: 'placed', sunAzimuth: Math.round(azimuth * 10) / 10, sunElevation: Math.round(clampElevation(height) * 10) / 10 };
}

/**
 * Warm or cool sunlight as a hex colour: -1 is cold blue, 0 white, 1 deep gold. The tint keeps its brightest channel at
 * full, so the Sun slider alone sets how strong the light is.
 */
export function warmthColor(warmth) {
  const w = clamp(Number.isFinite(warmth) ? warmth : 0, -1, 1);
  const rgb = [2 ** (0.6 * w), 1, 2 ** (-0.6 * w)];
  const peak = Math.max(...rgb);
  return `#${rgb.map(channel => Math.round(channel / peak * 255).toString(16).padStart(2, '0')).join('')}`;
}

// Times of day, placed front-left of the camera, so the light rakes across the frame.
export const SUN_TIMES = Object.freeze({
  morning: { label: 'Morning', elevation: 18, sun: 1, ambient: 0.92, warmth: 0.45, ambientColor: '#e6e9f2' },
  daylight: { label: 'Daylight', elevation: 55, sun: 1.1, ambient: 1, warmth: 0, ambientColor: '#ffffff' },
  sunset: { label: 'Sunset', elevation: 8, sun: 1.15, ambient: 0.74, warmth: 0.85, ambientColor: '#e2d6ec' },
});

/** The look values for a time-of-day button, from the camera's `yaw` (radians). */
export function sunTimeLook(time, yaw) {
  const entry = SUN_TIMES[time];
  if (!entry) return null;
  return {
    sunPlace: 'placed',
    sunAzimuth: Math.round(wrapDegrees(cameraAzimuth(yaw) + 45) * 10) / 10,
    sunElevation: entry.elevation,
    sun: entry.sun,
    ambient: entry.ambient,
    sunColor: warmthColor(entry.warmth),
    ambientColor: entry.ambientColor,
  };
}

/**
 * How much direct sunlight is left as the sun nears the horizon: 1 above 3°, none below -3°. A sun under the
 * horizon would otherwise light the map from beneath.
 */
export function horizonFade(elevation) {
  const t = clamp((elevation + 3) / 6, 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Shadow-map softness: the light's PCF radius for a 0-1 `softness`, relative to the map's own radius. The default
 * look (0.25) keeps the map's radius.
 */
export const shadowRadiusFor = (baseRadius, softness) => baseRadius * (0.4 + clamp(softness, 0, 1) * 2.4);

/**
 * Points a directional light (three.js) at the sun direction `toSun` ({x,y,z} unit vector) and fits its orthographic
 * shadow camera around `bounds` (a world-space Box3), as local-scene.mjs configureImportedSun does for the map's own sun.
 * `THREE` is passed in so this module stays free of the renderer for tests.
 */
export function aimSunLight(THREE, light, toSun, bounds) {
  const center = bounds.getCenter(new THREE.Vector3());
  const radius = bounds.getSize(new THREE.Vector3()).length() / 2;
  light.target.position.copy(center);
  light.position.copy(center).add(new THREE.Vector3(toSun.x, toSun.y, toSun.z).multiplyScalar(radius + 4));
  light.target.updateMatrixWorld();
  light.updateMatrixWorld();
  const shadow = light.shadow;
  if (!shadow?.camera?.isOrthographicCamera) return;
  shadow.updateMatrices(light);
  const corner = new THREE.Vector3();
  const local = new THREE.Box3();
  for (let i = 0; i < 8; i += 1) {
    corner.set(i & 1 ? bounds.max.x : bounds.min.x, i & 2 ? bounds.max.y : bounds.min.y, i & 4 ? bounds.max.z : bounds.min.z);
    local.expandByPoint(corner.applyMatrix4(shadow.camera.matrixWorldInverse));
  }
  Object.assign(shadow.camera, {
    left: local.min.x - 2, right: local.max.x + 2, bottom: local.min.y - 2, top: local.max.y + 2,
    near: -local.max.z - 2, far: -local.min.z + 2,
  });
  shadow.camera.updateProjectionMatrix();
  shadow.updateMatrices(light);
}

/**
 * The camera-relative sky pad: a <canvas> that shows the sun around the current view and places it on drag. `place`
 * receives { azimuth, elevation }; `update(state)` redraws for { azimuth, elevation, placed, yaw, disabled }.
 */
export function createSunPad(canvas, { place, label = 'Sun position in the sky' } = {}) {
  let state = { azimuth: 0, elevation: 45, placed: false, yaw: 0, disabled: true };
  let dragging = false;
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'slider');
  canvas.setAttribute('aria-label', label);
  canvas.title = 'Drag to place the sun around your current view; up is higher. Arrow keys move 5°, Shift 1°.';

  function pointAngles(event) {
    const box = canvas.getBoundingClientRect();
    return padAngles((event.clientX - box.left) / Math.max(1, box.width), (event.clientY - box.top) / Math.max(1, box.height), state.yaw);
  }
  canvas.addEventListener('pointerdown', event => {
    if (state.disabled || event.button !== 0) return;
    event.preventDefault();
    canvas.focus();
    canvas.setPointerCapture?.(event.pointerId);
    dragging = true;
    place?.(pointAngles(event), { start: true });
  });
  canvas.addEventListener('pointermove', event => {
    if (!dragging || state.disabled) return;
    place?.(pointAngles(event), { start: false });
  });
  const stop = event => {
    if (!dragging) return;
    dragging = false;
    canvas.releasePointerCapture?.(event.pointerId);
  };
  canvas.addEventListener('pointerup', stop);
  canvas.addEventListener('pointercancel', stop);
  canvas.addEventListener('keydown', event => {
    if (state.disabled) return;
    const step = event.shiftKey ? 1 : 5;
    let { azimuth, elevation } = state;
    // Left and right turn the sun across the view, as on the pad.
    if (event.key === 'ArrowLeft') azimuth += step;
    else if (event.key === 'ArrowRight') azimuth -= step;
    else if (event.key === 'ArrowUp') elevation += step;
    else if (event.key === 'ArrowDown') elevation -= step;
    else return;
    event.preventDefault();
    event.stopPropagation();
    place?.({ azimuth: wrapDegrees(azimuth), elevation: clampElevation(elevation) }, { start: true });
  });

  function draw() {
    const context = canvas.getContext?.('2d');
    if (!context) return;
    const ratio = globalThis.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    const horizon = height * (SUN_ELEVATION_MAX / PAD_SPAN);
    context.clearRect(0, 0, width, height);
    const sky = context.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, state.disabled ? '#2a2f36' : '#29445b');
    sky.addColorStop(1, state.disabled ? '#3c434a' : '#6c8994');
    context.fillStyle = sky;
    context.fillRect(0, 0, width, horizon);
    context.fillStyle = '#2f373b';
    context.fillRect(0, horizon, width, height - horizon);
    context.strokeStyle = 'rgba(211, 225, 233, 0.33)';
    context.lineWidth = ratio;
    context.beginPath();
    for (let i = 1; i < 4; i += 1) {
      context.moveTo(Math.round(width * i / 4) + 0.5, 0);
      context.lineTo(Math.round(width * i / 4) + 0.5, horizon);
    }
    context.moveTo(0, Math.round(horizon) + 0.5);
    context.lineTo(width, Math.round(horizon) + 0.5);
    context.stroke();
    context.fillStyle = 'rgba(255, 255, 255, 0.78)';
    context.font = `${Math.round(10 * ratio)}px "Segoe UI", system-ui, sans-serif`;
    context.textBaseline = 'top';
    context.textAlign = 'center';
    context.fillText('High', width / 2, 4 * ratio);
    context.textBaseline = 'bottom';
    for (const [text, x] of [['Left', 0.25], ['Ahead', 0.5], ['Right', 0.75]]) context.fillText(text, width * x, height - 2 * ratio);
    const point = padPoint(state.azimuth, state.elevation, state.yaw);
    const x = clamp(point.x * width, 10 * ratio, width - 10 * ratio);
    const y = clamp(point.y * height, 10 * ratio, height - 10 * ratio);
    context.strokeStyle = 'rgba(255, 218, 131, 0.5)';
    context.beginPath();
    context.moveTo(width / 2, horizon);
    context.lineTo(x, y);
    context.stroke();
    const sunColor = state.placed ? '#ffdb87' : '#d9c8a0';
    context.strokeStyle = sunColor;
    context.lineWidth = 1.5 * ratio;
    context.beginPath();
    for (let i = 0; i < 8; i += 1) {
      const angle = i * Math.PI / 4;
      context.moveTo(x + Math.cos(angle) * 10 * ratio, y + Math.sin(angle) * 10 * ratio);
      context.lineTo(x + Math.cos(angle) * 14 * ratio, y + Math.sin(angle) * 14 * ratio);
    }
    context.stroke();
    context.fillStyle = sunColor;
    context.strokeStyle = '#ffffff';
    context.lineWidth = ratio;
    context.beginPath();
    context.arc(x, y, 6 * ratio, 0, Math.PI * 2);
    context.fill();
    context.stroke();
  }

  return {
    update(next) {
      const merged = { ...state, ...next };
      const ratio = globalThis.devicePixelRatio || 1;
      const sized = canvas.width === Math.max(1, Math.round(canvas.clientWidth * ratio)) &&
        canvas.height === Math.max(1, Math.round(canvas.clientHeight * ratio));
      if (sized && merged.azimuth === state.azimuth && merged.elevation === state.elevation && merged.placed === state.placed &&
          Math.abs(merged.yaw - state.yaw) < 1e-4 && merged.disabled === state.disabled) return;
      state = merged;
      canvas.setAttribute('aria-valuetext', describeSun(state.azimuth, state.elevation, state.yaw));
      canvas.setAttribute('aria-disabled', String(Boolean(state.disabled)));
      draw();
    },
    redraw: draw,
  };
}
