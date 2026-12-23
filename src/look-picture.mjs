// The styles look-post.mjs adds to the finished picture: brightness, one kept colour, cel shading, Dream, VHS, rain on the lens, the
// flash of a kill and the fade. They are in a second version of the last pass, which is only made and used while a look has one of
// them, so every other look runs the program it always did.
import * as THREE from 'three';
import { pictureStyleIsNeutral } from './look-extra.mjs';
import { flashAt } from './look-cues.mjs';

const NUMBERS = ['brightness', 'fade', 'keepColor', 'keepRange', 'dream', 'vhs', 'cel', 'celSteps', 'lensRain', 'lensDrops'];
const COLORS = ['fadeColor', 'keepHue', 'killFlashColor'];

export const pictureUniforms = () => ({
  ...Object.fromEntries(NUMBERS.map(name => [name, { value: 0 }])), ...Object.fromEntries(COLORS.map(name => [name, { value: new THREE.Color() }])),
  killFlash: { value: 0 }, filmTime: { value: 0 }, rainTime: { value: 0 },
});
export const usesPictureStyle = look => !pictureStyleIsNeutral(look);

/** `film` and `take` are the two clocks, `sinceKill` the film seconds since the last kill that counts. */
export function setPictureUniforms(uniforms, look, { film = 0, take = 0, sinceKill = Infinity } = {}) {
  for (const name of NUMBERS) uniforms[name].value = look[name] ?? 0;
  for (const name of COLORS) uniforms[name].value.setStyle(look[name] ?? '#000000', THREE.LinearSRGBColorSpace);
  uniforms.killFlash.value = look.killFlash > 0 ? look.killFlash * flashAt(sinceKill, look.killFlashTime) : 0;
  // Kept small for the shader's precision; both clocks start over together with their patterns.
  uniforms.filmTime.value = film % 600;
  uniforms.rainTime.value = take % 600;
}

export const pictureDeclarations = `
  uniform float brightness, fade, keepColor, keepRange, dream, vhs, cel, celSteps, lensRain, lensDrops, killFlash, filmTime, rainTime;
  uniform vec3 fadeColor, keepHue, killFlashColor;
  float roll(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }`;

/** After sampleImage: where the picture is read from, and what VHS and Dream read around it. */
export const pictureFunctions = `
  // Drops on a lens: still ones that come and go, and a few that run down. Returns how far the picture shifts under a drop, and its shine.
  vec3 lensDrop(vec2 uv) {
    vec3 found = vec3(0.0);
    float wide = resolution.x / resolution.y, size = mix(26.0, 9.0, lensDrops);
    for (int layer = 0; layer < 2; layer++) {
      vec2 p = uv * vec2(wide, 1.0) * size * (layer == 0 ? 1.0 : 1.9);
      vec2 cell = floor(p), at = fract(p) - 0.5;
      float chance = roll(cell + float(layer) * 57.0), life = fract(rainTime * mix(0.05, 0.16, chance) + chance * 7.0);
      if (roll(cell * 1.7 + 9.0) > lensRain * 0.75) continue;
      vec2 middle = (vec2(roll(cell + 3.1), roll(cell + 8.7)) - 0.5) * 0.5;
      float radius = mix(0.12, 0.27, chance) * smoothstep(0.0, 0.06, life) * (1.0 - smoothstep(0.75, 1.0, life));
      vec2 off = (at - middle) * vec2(1.0, 0.86);
      float inside = 1.0 - smoothstep(radius * 0.72, radius, length(off));
      if (inside > 0.0) found = vec3(off / max(radius, 1e-3) * inside, inside);
    }
    // Runners: one track in each column, wobbling as it goes, with a trail that dries.
    vec2 lane = vec2(uv.x * wide * size * 0.55, uv.y);
    float column = floor(lane.x), dice = roll(vec2(column, 4.0));
    if (dice < lensRain * 0.6) {
      float fall = 1.15 - fract(rainTime * mix(0.05, 0.13, roll(vec2(column, 9.0))) + dice * 9.0) * 1.4;
      float sway = sin(uv.y * 17.0 + dice * 40.0) * 0.12 + sin(uv.y * 41.0 + dice * 11.0) * 0.05;
      vec2 off = vec2(fract(lane.x) - 0.5 - sway, (uv.y - fall) * size * 0.55);
      float head = 1.0 - smoothstep(0.1, 0.17, length(off * vec2(1.0, 0.7)));
      float trail = off.y > 0.0 ? (1.0 - smoothstep(0.03, 0.08, abs(off.x))) * (1.0 - smoothstep(0.0, 4.5, off.y)) * 0.6 : 0.0;
      float wet = max(head, trail);
      if (wet > found.z) found = vec3(off * vec2(6.0, head > trail ? 5.0 : 0.0) * wet, wet);
    }
    return found;
  }
  // Tape: the lines shake sideways, a band of noise climbs, and the colour is smeared far wider than the light.
  vec2 tapeUv(vec2 uv) {
    float line = floor(uv.y * 240.0), beat = floor(filmTime * 30.0);
    float jitter = (roll(vec2(line, beat)) - 0.5) * 0.0016 + sin(uv.y * 9.0 + filmTime * 2.1) * 0.0007;
    float band = fract(uv.y + filmTime * 0.11);
    jitter += smoothstep(0.035, 0.0, abs(band - 0.5)) * (roll(vec2(line, beat + 7.0)) - 0.35) * 0.02;
    jitter += smoothstep(0.02, 0.0, uv.y) * (0.03 + 0.03 * roll(vec2(beat, line)));
    return vec2(uv.x + jitter * vhs, uv.y);
  }
  vec3 tapeColor(vec2 uv, vec3 here) {
    vec3 smear = vec3(0.0);
    for (int i = 0; i < 7; i++) smear += sampleImage(uv - vec2((float(i) - 1.5) * 0.0021 * vhs, 0.0));
    smear /= 7.0;
    vec3 weights = vec3(0.299, 0.587, 0.114);
    float edge = dot(here, weights), beside = dot(sampleImage(uv + vec2(0.0016 * vhs, 0.0)), weights);
    // The light keeps its place with a bright ghost beside each edge; the colour is the smeared one.
    vec3 made = vec3(edge + (edge - beside) * 0.55) + (smear - dot(smear, weights)) * 1.15;
    float beat = floor(filmTime * 30.0), line = floor(uv.y * 240.0);
    float band = fract(uv.y + filmTime * 0.11);
    made += (roll(vec2(floor(uv.x * 420.0), line) + beat) - 0.5) * (0.07 + 0.35 * smoothstep(0.02, 0.0, abs(band - 0.5)));
    made *= 1.0 - 0.09 * step(0.5, fract(uv.y * 240.0));
    return mix(here, made * 0.95 + 0.03, vhs);
  }
  vec3 dreamColor(vec2 uv, vec3 here) {
    float far = length((uv - 0.5) * vec2(resolution.x / resolution.y, 1.0));
    vec2 reach = vec2(resolution.y / resolution.x, 1.0) * mix(0.012, 0.03, smoothstep(0.2, 0.9, far));
    vec3 soft = vec3(0.0);
    for (int i = 0; i < 16; i++) {
      float angle = float(i) * 2.39996323, radius = sqrt((float(i) + 0.5) / 16.0);
      soft += sampleImage(uv + vec2(cos(angle), sin(angle)) * reach * radius);
    }
    soft /= 16.0;
    vec3 veiled = mix(here, soft, smoothstep(0.3, 0.95, far) * 0.75);
    return mix(here, 1.0 - (1.0 - veiled) * (1.0 - soft * soft * 0.75), dream);
  }`;

/** In main(), once \`lens\` says where to read. */
export const pictureLens = `
    vec3 drop = vec3(0.0);
    if (lensRain > 0.0) { drop = lensDrop(uv); lens = clamp(lens - drop.xy * vec2(resolution.y / resolution.x, 1.0) * 0.055, 0.0, 1.0); }
    if (vhs > 0.0) lens = tapeUv(lens);`;
/** Once the picture is read and sharpened. */
export const pictureColor = `
    if (vhs > 0.0) color = tapeColor(lens, color);
    if (dream > 0.0) color = dreamColor(lens, color);
    if (drop.z > 0.0) color = color * (1.0 - 0.16 * drop.z * smoothstep(-0.2, 0.9, drop.y)) + 0.22 * drop.z * smoothstep(0.55, 0.0, distance(drop.xy, vec2(-0.35, 0.45)));`;
/** Before the saturation: which colours stay. */
export const pictureKeep = `
    if (keepColor > 0.0) {
      vec3 own = color - luma, key = keepHue - dot(keepHue, vec3(0.2126, 0.7152, 0.0722));
      float strength = length(own), alike = dot(own, key) / max(strength * length(key), 1e-4);
      float stays = smoothstep(1.0 - keepRange * 0.9 - 0.02, 1.0 - keepRange * 0.35, alike) * smoothstep(0.05, 0.16, strength);
      color = mix(color, vec3(luma), keepColor * (1.0 - stays));
    }`;
/** After the contrast. */
export const pictureTone = `
    if (brightness != 0.0) color = pow(max(color, 0.0), vec3(exp2(-brightness)));
    if (cel > 0.0) {
      // Steps of light with a narrow soft edge; the colour keeps its hue and gains a little strength.
      float level = max(dot(color, vec3(0.2126, 0.7152, 0.0722)), 1e-3), scaled = level * celSteps;
      float stepped = (floor(scaled) + smoothstep(0.42, 0.58, fract(scaled)) + 0.35) / (celSteps + 0.35);
      color = mix(color, (color - level) * 1.15 * stepped / level + stepped, cel);
    }`;
/** Last, under the bars. */
export const pictureEnd = `
    if (killFlash > 0.0) color = mix(color, killFlashColor, clamp(killFlash, 0.0, 1.0));
    if (fade > 0.0) color = mix(color, fadeColor, fade);`;
