import * as THREE from 'three';
import { frameImageShader, frameImageUniforms, setFrameImage } from './frame-image.mjs';
import { gradeIsNeutral } from './editor-look.mjs';
import { lightningFlash, strikeAt } from './weather.mjs';
import { shaderOn } from './look-extra.mjs';
import { createShaderPass } from './look-shader.mjs';
import { pictureColor, pictureDeclarations, pictureEnd, pictureFunctions, pictureKeep, pictureLens, pictureTone, pictureUniforms, setPictureUniforms,
  usesPictureStyle } from './look-picture.mjs';

// The Look tab's final frame grade, after the world, viewmodel and scope have drawn. It replaces editor-look.mjs
// createGradePass: the colour, contrast, temperature / tint, vignette, lens fringe and letterbox maths are the same, so
// saved takes keep their look, and the lens effects are rebuilt in linear light:
// - glow is a mip-chain bloom (Jimenez 2014, CoD: Advanced Warfare): a 13-tap downsample with a Karis average on the
//   first level, then 3x3 tent upsamples that add the levels back up, weighted by the glow size;
// - halation is a red-orange glow of the brightest highlights carried in the same chain's alpha channel;
// - the lens flare is John Chapman's pseudo lens flare (ghosts mirrored through the centre and a halo ring);
// - the anamorphic streak is Kawase's directional streak: passes of 4 taps whose spacing grows 4x per pass;
// - lens distortion, resolution-independent film grain and a halo-free sharpen;
// - lightning: the whole frame, sky included, flashes cold white on the take's clock (weather.mjs lightningFlash).
// The canvas holds display-referred sRGB values (tone mapping already applied), and so does what this pass writes back.

// The bloom chain of a 1080p frame: six levels from half resolution down. A level's blur is a fixed number of pixels,
// so other resolutions use the levels whose blur matches 1080p's in frame heights: a 4K export runs one level more and
// skips its finest, a small preview folds 1080p's finest levels into its first.
export const BLOOM_LEVELS = 6;
export const REFERENCE_HEIGHT = 1080;
// The flare reads 1080p's 1/8-resolution level (soft enough that its ghosts need no extra blur) and draws, like the
// streak, at 1080p's quarter resolution.
export const FLARE_LEVEL = 2;
export const STREAK_LEVEL = 1;
// The soft-knee bright pass, in linear light. The frame is display-referred, so lamps and the sky top out at 1.
export const BLOOM_THRESHOLD = 0.8;
export const BLOOM_KNEE = 0.5;
// Where the highlight key used by halation, the streak and the flare starts (linear peak channel).
export const HOT_START = 0.75;
// Halation comes from the wider levels only: film halation is light scattered back through the emulsion.
export const HALATION_WEIGHTS = Object.freeze([0, 0.15, 0.3, 0.3, 0.15, 0.1]);
export const STREAK_PASSES = 4;
export const STREAK_TAPS = 4;
// The streak reaches this fraction of the frame width on each side and fades by 1/e every STREAK_FALLOFF of it.
export const STREAK_REACH = 0.6;
export const STREAK_FALLOFF = 0.1;
// Grain strength at a midtone matches the old grain's (uniform noise times 0.11) at the same setting.
export const GRAIN_AMPLITUDE = 0.105;
export const GRAIN_FPS = 24;
// Radial distortion k1 r^2 + k2 r^4 at full strength, with r = 1 in the corners. Small enough that the strongest
// pincushion never folds over (1 + 3 k1 + 5 k2 stays positive).
export const DISTORTION_K1 = 0.18;
export const DISTORTION_K2 = 0.06;

const BLOOM_GAIN = 2.2;
const HALATION_GAIN = 0.9;
const FLARE_GAIN = 1.3;
// The streak sums its taps, so a highlight's streak grows with its width in taps. Scaled by one tap's share of the
// fade it reads as average light; the soft knee then lets a glint streak visibly without the sun painting a bar.
const STREAK_PEAK = 0.6;
const STREAK_RESPONSE = 3 * (STREAK_REACH / (STREAK_TAPS ** STREAK_PASSES - 1)) / STREAK_FALLOFF;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** True when the frame needs no grade at all. */
export function lookPostIsNeutral(look) {
  return gradeIsNeutral(look);
}

const levelShift = height => Math.log2(Math.max(1, height) / REFERENCE_HEIGHT);

/** How many levels the bloom chain needs at this drawing-buffer height to blur as far across the frame as 1080p's. */
export function bloomLevelCount(height) {
  return Math.max(2, Math.ceil(BLOOM_LEVELS - 1 + levelShift(height)) + 1);
}

/** The chain level at this height whose blur matches level `index` of the 1080p chain. */
export function referenceLevel(index, height) {
  return clamp(Math.round(index + levelShift(height)), 0, bloomLevelCount(height) - 1);
}

/**
 * Spreads weights given per 1080p level over this height's chain: each goes to the two levels nearest in scale, split by
 * how close each is, and weights finer or coarser than the chain reaches go to its first or last level. The sum is kept.
 */
export function levelWeights(reference, height, out = []) {
  const levels = bloomLevelCount(height);
  const shift = levelShift(height);
  out.length = levels;
  out.fill(0);
  for (let k = 0; k < reference.length; k++) {
    const at = k + shift;
    if (at <= 0) out[0] += reference[k];
    else if (at >= levels - 1) out[levels - 1] += reference[k];
    else {
      const below = Math.floor(at);
      const share = at - below;
      out[below] += reference[k] * (1 - share);
      out[below + 1] += reference[k] * share;
    }
  }
  return out;
}

/**
 * Which passes a look needs at a drawing-buffer height. `levels` is how many bloom levels to downsample (0 skips the
 * chain); `bloom` runs the upsample chain (glow or halation); `streakLevel` sizes the streak and flare images and
 * `flareLevel` is the level the flare reads; `passes` counts every full-screen draw including the final one.
 */
export function lookPostPlan(look, height = REFERENCE_HEIGHT, plan = {}) {
  plan.bloom = look.bloom > 0 || look.halation > 0;
  plan.flare = look.flare > 0;
  plan.streak = look.streak > 0;
  plan.streakLevel = referenceLevel(STREAK_LEVEL, height);
  plan.flareLevel = referenceLevel(FLARE_LEVEL, height);
  // The streak reads the level above its own (or the first level when its own is the first).
  plan.levels = plan.bloom ? bloomLevelCount(height)
    : Math.max(plan.flare ? plan.flareLevel + 1 : 0, plan.streak ? Math.max(plan.streakLevel, 1) : 0);
  plan.passes = plan.levels + (plan.bloom ? plan.levels - 1 : 0) + (plan.streak ? 1 + STREAK_PASSES : 0) +
    (plan.flare ? 1 : 0) + 1;
  return plan;
}

/** Sizes of the bloom levels: half the frame, then half again each level, never below one pixel. */
export function bloomLevelSizes(width, height, levels = bloomLevelCount(height), out = []) {
  out.length = levels;
  let w = width;
  let h = height;
  for (let i = 0; i < levels; i++) {
    w = Math.max(1, Math.floor(w / 2));
    h = Math.max(1, Math.floor(h / 2));
    const size = out[i] ?? (out[i] = { width: 0, height: 0 });
    size.width = w;
    size.height = h;
  }
  return out;
}

/**
 * How much each level of the 1080p chain adds, summing to 1 so the glow only spreads light and never makes more of it.
 * Glow size 0 keeps the glow tight around the source, 1 throws it wide; 0.5 falls off gently like a camera lens.
 */
export function bloomLevelWeights(size = 0.5, out = new Array(BLOOM_LEVELS)) {
  const ratio = 2 ** (3 * clamp(Number.isFinite(size) ? size : 0.5, 0, 1) - 2);
  let total = 0;
  for (let i = 0; i < BLOOM_LEVELS; i++) total += (out[i] = ratio ** i);
  for (let i = 0; i < BLOOM_LEVELS; i++) out[i] /= total;
  return out;
}

/** The film grain cell in drawing-buffer pixels: `grainSize` is in pixels of a 1080-pixel-tall frame. */
export function grainCellSize(grainSize, height) {
  return Math.max(0.05, (Number.isFinite(grainSize) ? grainSize : 1) * height / 1080);
}

/** The grain pattern changes 24 times a second of take time and is the same every time that frame is drawn. */
export function grainSeed(time) {
  const frame = Math.floor((Number.isFinite(time) ? time : 0) * GRAIN_FPS);
  return ((frame % 1048576) + 1048576) % 1048576;
}

/**
 * Grain colour blends shared (mono) noise with per-channel noise. Halfway, the blend of two independent noises is
 * weaker than either; this scale keeps every channel's grain equally strong at any colour setting.
 */
export function grainChannelNorm(color) {
  const c = clamp(Number.isFinite(color) ? color : 0, 0, 1);
  const shared = (1 - c) / Math.sqrt(3);
  return 1 / Math.sqrt((shared + c) ** 2 + 2 * shared * shared);
}

/** The sharpen tap distance in pixels: one pixel of a 1080p frame, never less than one pixel. */
export function sharpenTap(height) {
  return Math.max(1, height / 1080);
}

/** Lens distortion coefficients for a -1..1 setting: positive is barrel, negative is pincushion. */
export function distortionCoefficients(amount) {
  const value = clamp(Number.isFinite(amount) ? amount : 0, -1, 1);
  return { k1: DISTORTION_K1 * value, k2: DISTORTION_K2 * value };
}

function distortionScale(k1, k2, x, y, halfDiagonal) {
  const r2 = (x * x + y * y) / (halfDiagonal * halfDiagonal);
  return 1 + k1 * r2 + k2 * r2 * r2;
}

/**
 * The zoom that keeps a distorted frame filled: the source is sampled at centre + offset * g(r) * zoom, and the zoom
 * is the largest that keeps every edge sample inside the frame. Barrel zooms in; pincushion zooms out to keep the
 * widest view without showing past the frame edge.
 */
export function distortionZoom(amount, aspect) {
  const value = clamp(Number.isFinite(amount) ? amount : 0, -1, 1);
  if (!value || !(aspect > 0)) return 1;
  const k1 = DISTORTION_K1 * value;
  const k2 = DISTORTION_K2 * value;
  // Offsets in frame heights: the frame is aspect wide and 1 tall.
  const halfWidth = aspect / 2;
  const halfDiagonal = Math.hypot(aspect, 1) / 2;
  let worst = 0;
  const steps = 128;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    // Along the right edge and the top edge; the frame is symmetric about both axes.
    worst = Math.max(worst, distortionScale(k1, k2, halfWidth, t * 0.5, halfDiagonal));
    worst = Math.max(worst, distortionScale(k1, k2, t * halfWidth, 0.5, halfDiagonal));
  }
  return 1 / worst;
}

/**
 * One pass of the streak: four taps `stride` apart (in frame widths) with weights decay^(tap * 4^index). Four such
 * passes add up to one exponential fade sampled at every step out to the full reach, with no gaps or ripples.
 */
export function streakPass(index, out = { stride: 0, weights: [0, 0, 0, 0] }) {
  const step = STREAK_REACH / (STREAK_TAPS ** STREAK_PASSES - 1);
  const span = STREAK_TAPS ** index;
  const decay = Math.exp(-step / STREAK_FALLOFF);
  out.stride = step * span;
  for (let tap = 0; tap < STREAK_TAPS; tap++) out.weights[tap] = decay ** (tap * span);
  return out;
}

const quadVertex = 'varying vec2 screenUv; void main() { screenUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';
const f = value => value.toFixed(6);

const colorFunctions = `
  vec3 srgbToLinear(vec3 c) {
    c = max(c, 0.0);
    return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
  }
  vec3 linearToSrgb(vec3 c) {
    c = max(c, 0.0);
    return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  }
  // The highlight key: 0 below HOT_START, rising to 1 at full white.
  float hotKey(float peak) {
    float hot = clamp((peak - ${f(HOT_START)}) / ${f(1 - HOT_START)}, 0.0, 1.0);
    return hot * hot;
  }`;

const lutUniforms = `
  #ifdef USE_CS_LUT
  precision highp sampler3D;
  uniform sampler3D lut;
  uniform float lutSize;
  #endif`;

const tentFunction = `
  vec4 tentSample(sampler2D tex, vec2 uv, vec2 texel) {
    vec4 sum = texture2D(tex, uv) * 4.0;
    sum += (texture2D(tex, uv + vec2(texel.x, 0.0)) + texture2D(tex, uv - vec2(texel.x, 0.0)) +
      texture2D(tex, uv + vec2(0.0, texel.y)) + texture2D(tex, uv - vec2(0.0, texel.y))) * 2.0;
    sum += texture2D(tex, uv + texel) + texture2D(tex, uv - texel) +
      texture2D(tex, uv + vec2(texel.x, -texel.y)) + texture2D(tex, uv + vec2(-texel.x, texel.y));
    return sum * 0.0625;
  }`;

// The first bloom level: the frame (through the CS2 LUT when the map has one) in linear light, through a soft-knee
// bright pass, with the highlight key in alpha for halation, the streak and the flare. Jimenez's 13 bilinear taps
// cover the 6x6 frame pixels around this pixel's 2x2, so those pixels are read one by one and each goes through the
// bright pass before any averaging: averaging first darkened a one- or two-pixel highlight (a far lamp, a glint) below
// the threshold in the 1080p preview, while the same highlight, twice as many pixels wide in a 4K export, still glowed.
// The five overlapping 4x4 boxes are the taps' five groups of four, each weighted by 1 / (1 + luma) (Karis) so a
// single bright pixel cannot flicker the whole glow from frame to frame.
const prefilterFragment = `
  ${lutUniforms}
  uniform sampler2D source;
  uniform vec2 sourceSize;
  varying vec2 screenUv;
  ${colorFunctions}
  vec4 brightPixel(ivec2 pixel) {
    vec3 c = texelFetch(source, pixel, 0).rgb;
    #ifdef USE_CS_LUT
    c = texture(lut, clamp(c, 0.0, 1.0) * ((lutSize - 1.0) / lutSize) + 0.5 / lutSize).rgb;
    #endif
    c = srgbToLinear(c);
    float peak = max(c.r, max(c.g, c.b));
    // A quadratic knee from threshold - knee that meets the straight line peak - threshold.
    float soft = clamp(peak - ${f(BLOOM_THRESHOLD - BLOOM_KNEE)}, 0.0, ${f(2 * BLOOM_KNEE)});
    soft = soft * soft * ${f(1 / (4 * BLOOM_KNEE))};
    return vec4(c * (max(soft, peak - ${f(BLOOM_THRESHOLD)}) / max(peak, 1e-4)), hotKey(peak));
  }
  float karis(vec4 box, float weight) { return weight / (1.0 + dot(box.rgb, vec3(0.2126, 0.7152, 0.0722))); }
  void main() {
    ivec2 last = ivec2(sourceSize) - 1;
    // The lower-left of the 2x2 frame pixels under this pixel is local (2, 2) of the 6x6 block.
    ivec2 origin = ivec2(floor(screenUv * sourceSize - 0.5)) - 2;
    vec4 inner = vec4(0.0), topLeft = vec4(0.0), topRight = vec4(0.0), bottomLeft = vec4(0.0), bottomRight = vec4(0.0);
    for (int y = 0; y < 6; y++) {
      for (int x = 0; x < 6; x++) {
        vec4 v = brightPixel(clamp(origin + ivec2(x, y), ivec2(0), last));
        if (x >= 1 && x <= 4 && y >= 1 && y <= 4) inner += v;
        if (x <= 3 && y >= 2) topLeft += v;
        if (x >= 2 && y >= 2) topRight += v;
        if (x <= 3 && y <= 3) bottomLeft += v;
        if (x >= 2 && y <= 3) bottomRight += v;
      }
    }
    inner *= 0.0625;
    topLeft *= 0.0625;
    topRight *= 0.0625;
    bottomLeft *= 0.0625;
    bottomRight *= 0.0625;
    float innerWeight = karis(inner, 0.5), topLeftWeight = karis(topLeft, 0.125), topRightWeight = karis(topRight, 0.125);
    float bottomLeftWeight = karis(bottomLeft, 0.125), bottomRightWeight = karis(bottomRight, 0.125);
    gl_FragColor = (inner * innerWeight + topLeft * topLeftWeight + topRight * topRightWeight +
      bottomLeft * bottomLeftWeight + bottomRight * bottomRightWeight) /
      (innerWeight + topLeftWeight + topRightWeight + bottomLeftWeight + bottomRightWeight);
  }`;

// Jimenez's 13-tap downsample for the later levels: five overlapping groups of four bilinear taps.
const downFragment = `
  uniform sampler2D source;
  uniform vec2 sourceTexel;
  varying vec2 screenUv;
  void main() {
    vec2 t = sourceTexel;
    vec4 a = texture2D(source, screenUv + t * vec2(-2.0, 2.0)), b = texture2D(source, screenUv + t * vec2(0.0, 2.0));
    vec4 c = texture2D(source, screenUv + t * vec2(2.0, 2.0)), d = texture2D(source, screenUv + t * vec2(-2.0, 0.0));
    vec4 e = texture2D(source, screenUv), f = texture2D(source, screenUv + t * vec2(2.0, 0.0));
    vec4 g = texture2D(source, screenUv + t * vec2(-2.0, -2.0)), h = texture2D(source, screenUv + t * vec2(0.0, -2.0));
    vec4 i = texture2D(source, screenUv + t * vec2(2.0, -2.0));
    vec4 j = texture2D(source, screenUv + t * vec2(-1.0, 1.0)), k = texture2D(source, screenUv + t * vec2(1.0, 1.0));
    vec4 l = texture2D(source, screenUv + t * vec2(-1.0, -1.0)), m = texture2D(source, screenUv + t * vec2(1.0, -1.0));
    // The centre group weighs 0.5 and the four corner groups 0.125 each; every group is the mean of its four taps.
    gl_FragColor = (j + k + l + m) * 0.125 + (a + b + d + e + b + c + e + f + d + e + g + h + e + f + h + i) * 0.03125;
  }`;

// Each upsample adds the coarser level (tent filtered) to this level: weights put the glow size into the sum.
const upFragment = `
  uniform sampler2D coarse, fine;
  uniform vec2 coarseTexel;
  uniform vec4 coarseWeight, fineWeight;
  varying vec2 screenUv;
  ${tentFunction}
  void main() {
    gl_FragColor = tentSample(coarse, screenUv, coarseTexel) * coarseWeight + texture2D(fine, screenUv) * fineWeight;
  }`;

// The streak's source: the highlight key at 1080p's quarter resolution, read from the level above it and filtered
// horizontally only so the streak stays thin. Red carries light streaking to the right, green light streaking left.
const streakPrefilterFragment = `
  uniform sampler2D source;
  uniform vec2 sourceTexel;
  varying vec2 screenUv;
  void main() {
    float x = sourceTexel.x;
    float hot = (texture2D(source, screenUv - vec2(1.5 * x, 0.0)).a + texture2D(source, screenUv + vec2(1.5 * x, 0.0)).a) * 0.125 +
      (texture2D(source, screenUv - vec2(0.5 * x, 0.0)).a + texture2D(source, screenUv + vec2(0.5 * x, 0.0)).a) * 0.375;
    gl_FragColor = vec4(hot, hot, 0.0, 1.0);
  }`;

const streakFragment = `
  uniform sampler2D source;
  uniform float stride;
  uniform vec4 weights;
  varying vec2 screenUv;
  void main() {
    vec2 sum = vec2(0.0);
    for (int tap = 0; tap < ${STREAK_TAPS}; tap++) {
      float offset = stride * float(tap);
      // Light reaching this pixel from the left travels right, and the other way round. Nothing comes from past the edge.
      vec2 fromLeft = screenUv - vec2(offset, 0.0);
      vec2 fromRight = screenUv + vec2(offset, 0.0);
      if (fromLeft.x >= 0.0) sum.x += texture2D(source, fromLeft).r * weights[tap];
      if (fromRight.x <= 1.0) sum.y += texture2D(source, fromRight).g * weights[tap];
    }
    gl_FragColor = vec4(sum, 0.0, 1.0);
  }`;

// John Chapman's pseudo lens flare: ghosts of the highlights mirrored through the centre of the frame, and a halo ring.
// A ghost scaled up by the lens spreads its light thinner, so it is dimmed by its scale.
const GHOSTS = 6;
const GHOST_SPACING = 0.35;
const HALO_RADIUS = 0.45;
const flareFragment = `
  uniform sampler2D source;
  uniform float aspect;
  varying vec2 screenUv;
  vec3 highlight(vec2 uv) {
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return vec3(0.0);
    vec4 s = texture2D(source, uv);
    // The bright pass gives the colour, the highlight key the strength: only the hottest spots flare.
    return s.rgb / max(max(s.r, max(s.g, s.b)), 1e-4) * s.a;
  }
  vec3 fringed(vec2 uv, vec2 spread) {
    return vec3(highlight(uv + spread).r, highlight(uv).g, highlight(uv - spread).b);
  }
  vec3 spectrum(float x) {
    return clamp(abs(fract(x + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
  }
  void main() {
    vec2 frame = vec2(aspect, 1.0);
    float corner = length(0.5 * frame);
    vec2 mirrored = 1.0 - screenUv;
    vec2 toCentre = 0.5 - mirrored;
    vec3 sum = vec3(0.0);
    for (int i = 0; i < ${GHOSTS}; i++) {
      float shift = ${f(GHOST_SPACING)} * float(i);
      vec2 uv = mirrored + toCentre * shift;
      vec2 fromCentre = (uv - 0.5) * frame;
      float r = length(fromCentre) / corner;
      float weight = pow(clamp(1.0 - r, 0.0, 1.0), 1.5) * pow(abs(1.0 - shift), 1.5);
      if (weight <= 0.0) continue;
      vec2 radial = fromCentre / max(length(fromCentre), 1e-5) / frame;
      vec3 tint = mix(vec3(1.0), spectrum(float(i) * 0.23 + r * 0.45), 0.35);
      // The fringe widens for the ghosts further down the lens, but stays narrower than a small ghost.
      sum += fringed(uv, radial * 0.0015 * (1.0 + 0.5 * float(i))) * tint * weight;
    }
    vec2 haloDirection = toCentre * frame;
    haloDirection /= max(length(haloDirection), 1e-5);
    vec2 haloUv = mirrored + haloDirection * ${f(HALO_RADIUS)} / frame;
    float haloR = length((haloUv - 0.5) * frame) / corner;
    float haloWeight = pow(clamp(1.0 - haloR, 0.0, 1.0), 4.0) * 0.6;
    vec3 haloTint = mix(vec3(1.0), spectrum(0.55 + haloR * 0.8), 0.3);
    sum += fringed(haloUv, haloDirection / frame * 0.005) * haloTint * haloWeight;
    gl_FragColor = vec4(sum, 1.0);
  }`;

const compositeFragment = `
  ${lutUniforms}
  ${frameImageShader}
  uniform sampler2D bloomTexture, streakTexture, flareTexture;
  uniform vec2 resolution, bloomTexel;
  uniform vec3 distortion;
  uniform float saturation, contrast, temperature, tint, vignette, sharpen, sharpenTap, chromatic, letterbox;
  uniform float bloomGain, halationGain, streakAmount, flareGain;
  uniform float grain, grainCell, grainColor, grainNorm, grainSeed;
  uniform float flash;
  varying vec2 screenUv;
  ${colorFunctions}
  ${tentFunction}

  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  vec3 sampleImage(vec2 uv) {
    vec3 c = frameImage(uv);
    #ifdef USE_CS_LUT
    vec3 coords = clamp(c, 0.0, 1.0) * ((lutSize - 1.0) / lutSize) + 0.5 / lutSize;
    c = texture(lut, coords).rgb + (hash(gl_FragCoord.xy) - 0.5) / 255.0;
    #endif
    return c;
  }

  // Radial lens distortion with r = 1 in the corners; the zoom keeps the frame filled.
  vec2 lensUv(vec2 uv) {
    if (distortion.x == 0.0 && distortion.y == 0.0) return uv;
    vec2 frame = vec2(resolution.x / resolution.y, 1.0);
    vec2 p = (uv - 0.5) * frame / (0.5 * length(frame));
    float r2 = dot(p, p);
    return 0.5 + (uv - 0.5) * (1.0 + distortion.x * r2 + distortion.y * r2 * r2) * distortion.z;
  }

  // PCG3D (Jarzynski and Olano 2020): independent values for each grain cell, channel and frame.
  uvec3 pcg3d(uvec3 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    return v;
  }
  // Triangular noise in -1..1: the sum of two uniform values.
  vec3 latticeGrain(ivec2 cell, uint seed) {
    uvec3 a = pcg3d(uvec3(uvec2(cell), seed));
    uvec3 b = pcg3d(uvec3(uvec2(cell), seed ^ 0x5bd1e995u));
    return (vec3(a >> 8u) + vec3(b >> 8u)) * (1.0 / 16777216.0) - 1.0;
  }
  // Value noise on a lattice of grainCell pixels, turned so the cells never line up with the pixel grid.
  vec3 filmGrain(vec2 pixel) {
    vec2 p = mat2(0.8, 0.6, -0.6, 0.8) * pixel / grainCell;
    vec2 base = floor(p);
    vec2 w = p - base;
    w = w * w * (3.0 - 2.0 * w);
    ivec2 cell = ivec2(base);
    uint seed = uint(grainSeed);
    vec3 n = mix(mix(latticeGrain(cell, seed), latticeGrain(cell + ivec2(1, 0), seed), w.x),
      mix(latticeGrain(cell + ivec2(0, 1), seed), latticeGrain(cell + ivec2(1, 1), seed), w.x), w.y);
    vec3 mono = vec3((n.r + n.g + n.b) * 0.57735027);
    return mix(mono, n, grainColor) * grainNorm;
  }

  #ifdef LOOK_STYLE
  ${pictureDeclarations}
  ${pictureFunctions}
  #endif

  void main() {
    vec2 uv = screenUv;
    vec2 lens = lensUv(uv);
    #ifdef LOOK_STYLE
    ${pictureLens}
    #endif
    vec3 color;
    if (chromatic > 0.0) {
      vec2 offset = (lens - 0.5) * chromatic * 0.012;
      color = vec3(sampleImage(lens + offset).r, sampleImage(lens).g, sampleImage(lens - offset).b);
    } else color = sampleImage(lens);
    if (sharpen > 0.0) {
      // Unsharp mask held inside the 3x3 neighbourhood's range, so edges get crisper without bright or dark halos.
      vec2 tap = sharpenTap / resolution;
      vec3 e = sampleImage(lens + vec2(tap.x, 0.0)), w = sampleImage(lens - vec2(tap.x, 0.0));
      vec3 n = sampleImage(lens + vec2(0.0, tap.y)), s = sampleImage(lens - vec2(0.0, tap.y));
      vec3 ne = sampleImage(lens + tap), sw = sampleImage(lens - tap);
      vec3 nw = sampleImage(lens + vec2(-tap.x, tap.y)), se = sampleImage(lens + vec2(tap.x, -tap.y));
      vec3 low = min(min(min(min(e, w), min(n, s)), min(min(ne, sw), min(nw, se))), color);
      vec3 high = max(max(max(max(e, w), max(n, s)), max(max(ne, sw), max(nw, se))), color);
      color = clamp(color + (color - (e + w + n + s) * 0.25) * sharpen * 1.6, low, high);
    }
    #ifdef LOOK_STYLE
    ${pictureColor}
    #endif
    if (bloomGain > 0.0 || halationGain > 0.0 || streakAmount > 0.0 || flareGain > 0.0) {
      // Light adds up in linear light, not in the display encoding.
      vec3 light = srgbToLinear(color);
      vec3 base = light;
      if (bloomGain > 0.0 || halationGain > 0.0) {
        vec4 glow = tentSample(bloomTexture, lens, bloomTexel);
        light += glow.rgb * bloomGain;
        // Halation shows around a highlight, not on it: the highlight's own key is taken back out.
        float hot = hotKey(max(base.r, max(base.g, base.b)));
        light += vec3(1.0, 0.35, 0.15) * max(glow.a - hot, 0.0) * halationGain;
      }
      if (streakAmount > 0.0) {
        vec4 streak = texture2D(streakTexture, lens);
        // Soft-saturated so a small glint still streaks and the sun does not paint a solid bar.
        light += vec3(0.55, 0.7, 1.0) * (1.0 - exp(-(streak.r + streak.g) * ${f(STREAK_RESPONSE)})) * streakAmount * ${f(STREAK_PEAK)};
      }
      if (flareGain > 0.0) light += texture2D(flareTexture, lens).rgb * flareGain;
      color = linearToSrgb(light);
    }
    if (flash > 0.0) {
      // A strike lights everything at once with cold light: a gain in linear light, and a lift so dark corners show too.
      color = linearToSrgb(srgbToLinear(color) * (1.0 + flash * 2.2) + vec3(0.7, 0.78, 1.0) * flash * 0.05);
    }
    color *= vec3(1.0 + temperature * 0.11 + tint * 0.04, 1.0 - tint * 0.07, 1.0 - temperature * 0.13 + tint * 0.04);
    float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
    #ifdef LOOK_STYLE
    ${pictureKeep}
    #endif
    color = mix(vec3(luma), color, saturation);
    color = (color - 0.45) * contrast + 0.45;
    #ifdef LOOK_STYLE
    ${pictureTone}
    #endif
    if (vignette > 0.0) {
      vec2 centered = (uv - 0.5) * vec2(resolution.x / resolution.y, 1.0);
      float edge = length(centered) / length(vec2(resolution.x / resolution.y, 1.0) * 0.5);
      color *= 1.0 - vignette * 0.75 * smoothstep(0.32, 1.05, edge);
    }
    if (grain > 0.0) {
      // Film grain shows most in the midtones.
      float level = clamp(dot(color, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
      color += filmGrain(gl_FragCoord.xy) * grain * ${f(GRAIN_AMPLITUDE)} * (0.2 + 3.2 * level * (1.0 - level));
    }
    #ifdef LOOK_STYLE
    ${pictureEnd}
    #endif
    if (letterbox > 0.0) {
      float aspect = resolution.x / resolution.y;
      float visible = min(1.0, aspect / letterbox);
      float bar = (1.0 - visible) * 0.5;
      if (uv.y < bar || uv.y > 1.0 - bar) color = vec3(0.0);
    }
    gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
  }`;

// The grade settings copied straight into the final pass, with the value that leaves the frame alone when a look lacks one.
const GRADE_DEFAULTS = Object.freeze({
  saturation: 1, contrast: 1, temperature: 0, tint: 0, vignette: 0, sharpen: 0, chromatic: 0, letterbox: 0, grain: 0,
});
const GRADE_NAMES = Object.freeze(Object.keys(GRADE_DEFAULTS));

function passMaterial(fragmentShader, uniforms, defines) {
  return new THREE.ShaderMaterial({
    uniforms, ...(defines && { defines }), vertexShader: quadVertex, fragmentShader, depthTest: false, depthWrite: false,
    toneMapped: false,
  });
}

// Intermediate images hold linear light above 1 (glow sums, streaks), so they are half float.
function linearTarget() {
  return new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
  });
}

/**
 * The Look tab's frame grade: runs the lens passes the look needs over the finished frame and draws the graded frame onto
 * the canvas. `csLut` is the map's CS2 colour-correction LUT (cs-look.mjs createLutTexture), applied first.
 */
export function createLookPost(csLut = null) {
  const scene = new THREE.Scene();
  scene.name = 'LookPost';
  const camera = new THREE.Camera();
  const lutDefines = csLut ? { USE_CS_LUT: 1 } : undefined;
  const lut = csLut ? { lut: { value: csLut }, lutSize: { value: csLut.image.width } } : {};

  const prefilter = passMaterial(prefilterFragment, {
    ...lut, source: { value: null }, sourceSize: { value: new THREE.Vector2(1, 1) },
  }, lutDefines);
  const down = passMaterial(downFragment, { source: { value: null }, sourceTexel: { value: new THREE.Vector2() } });
  const up = passMaterial(upFragment, {
    coarse: { value: null }, fine: { value: null }, coarseTexel: { value: new THREE.Vector2() },
    coarseWeight: { value: new THREE.Vector4() }, fineWeight: { value: new THREE.Vector4() },
  });
  const streakPrefilter = passMaterial(streakPrefilterFragment, {
    source: { value: null }, sourceTexel: { value: new THREE.Vector2() },
  });
  const streak = passMaterial(streakFragment, {
    source: { value: null }, stride: { value: 0 }, weights: { value: new THREE.Vector4() },
  });
  const flare = passMaterial(flareFragment, { source: { value: null }, aspect: { value: 1 } });
  const composite = passMaterial(compositeFragment, {
    ...lut,
    ...frameImageUniforms(), bloomTexture: { value: null }, streakTexture: { value: null }, flareTexture: { value: null },
    resolution: { value: new THREE.Vector2(1, 1) }, bloomTexel: { value: new THREE.Vector2(1, 1) },
    distortion: { value: new THREE.Vector3(0, 0, 1) },
    saturation: { value: 1 }, contrast: { value: 1 }, temperature: { value: 0 }, tint: { value: 0 }, vignette: { value: 0 },
    sharpen: { value: 0 }, sharpenTap: { value: 1 }, chromatic: { value: 0 }, letterbox: { value: 0 },
    bloomGain: { value: 0 }, halationGain: { value: 0 }, streakAmount: { value: 0 }, flareGain: { value: 0 },
    grain: { value: 0 }, grainCell: { value: 1 }, grainColor: { value: 0 }, grainNorm: { value: 1 }, grainSeed: { value: 0 },
    flash: { value: 0 },
  }, lutDefines);
  const materials = [prefilter, down, up, streakPrefilter, streak, flare, composite];
  // The last pass with the styles of look-picture.mjs in it, made by the first look that has one. It shares the plain one's uniforms.
  let styled;
  function lastPass(look) {
    if (!usesPictureStyle(look)) return composite;
    if (!styled) {
      styled = passMaterial(compositeFragment, { ...composite.uniforms, ...pictureUniforms() }, { ...lutDefines, LOOK_STYLE: 1 });
      materials.push(styled);
    }
    return styled;
  }
  let ownShader;

  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), composite);
  quad.frustumCulled = false;
  scene.add(quad);

  const size = new THREE.Vector2();
  const plan = {};
  const levelSizes = [];
  const referenceWeights = new Array(BLOOM_LEVELS);
  const weights = [];
  const halation = [];
  const streakStep = { stride: 0, weights: [0, 0, 0, 0] };
  const downTargets = [];
  const upTargets = [];
  const streakTargets = [];
  const flareTargets = [];
  // The canvas as an image, only for renderers that hand over no finished frame of their own.
  let frame;
  const canvasImage = { texture: null, width: 1, height: 1, targetWidth: 1, targetHeight: 1 };
  let zoomAmount = 0;
  let zoomAspect = 0;
  let zoom = 1;

  // Targets are made on first use and only resized when the drawing buffer changes size.
  function sized(list, index, width, height) {
    const target = list[index] ?? (list[index] = linearTarget());
    if (target.width !== width || target.height !== height) target.setSize(width, height);
    return target;
  }

  function draw(renderer, material, target) {
    quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
  }

  // `width` and `height` are the canvas's: the levels keep their size whatever part of its texture the image fills.
  function renderBloom(renderer, look, image, width, height) {
    bloomLevelSizes(width, height, bloomLevelCount(height), levelSizes);
    const first = levelSizes[0];
    prefilter.uniforms.source.value = image.texture;
    prefilter.uniforms.sourceSize.value.set(image.width, image.height);
    draw(renderer, prefilter, sized(downTargets, 0, first.width, first.height));
    for (let i = 1; i < plan.levels; i++) {
      const source = levelSizes[i - 1];
      down.uniforms.source.value = downTargets[i - 1].texture;
      down.uniforms.sourceTexel.value.set(1 / source.width, 1 / source.height);
      draw(renderer, down, sized(downTargets, i, levelSizes[i].width, levelSizes[i].height));
    }
    if (plan.bloom) {
      levelWeights(bloomLevelWeights(look.bloomSize ?? 0.5, referenceWeights), height, weights);
      levelWeights(HALATION_WEIGHTS, height, halation);
      const last = plan.levels - 1;
      for (let i = last - 1; i >= 0; i--) {
        const coarse = levelSizes[i + 1];
        up.uniforms.coarse.value = (i === last - 1 ? downTargets[last] : upTargets[i + 1]).texture;
        up.uniforms.coarseTexel.value.set(1 / coarse.width, 1 / coarse.height);
        // The coarsest level enters the sum once, with its own weight; after that the running sum passes through.
        if (i === last - 1) up.uniforms.coarseWeight.value.set(weights[last], weights[last], weights[last], halation[last]);
        else up.uniforms.coarseWeight.value.set(1, 1, 1, 1);
        up.uniforms.fineWeight.value.set(weights[i], weights[i], weights[i], halation[i]);
        up.uniforms.fine.value = downTargets[i].texture;
        draw(renderer, up, sized(upTargets, i, levelSizes[i].width, levelSizes[i].height));
      }
    }
    const quarter = levelSizes[plan.streakLevel];
    if (plan.streak) {
      const source = levelSizes[Math.max(0, plan.streakLevel - 1)];
      streakPrefilter.uniforms.source.value = downTargets[Math.max(0, plan.streakLevel - 1)].texture;
      streakPrefilter.uniforms.sourceTexel.value.set(1 / source.width, 1 / source.height);
      let target = sized(streakTargets, 0, quarter.width, quarter.height);
      draw(renderer, streakPrefilter, target);
      for (let pass = 0; pass < STREAK_PASSES; pass++) {
        const { weights: taps } = streakPass(pass, streakStep);
        streak.uniforms.source.value = target.texture;
        streak.uniforms.stride.value = streakStep.stride;
        streak.uniforms.weights.value.set(taps[0], taps[1], taps[2], taps[3]);
        target = sized(streakTargets, (pass + 1) % 2, quarter.width, quarter.height);
        draw(renderer, streak, target);
      }
      composite.uniforms.streakTexture.value = target.texture;
    }
    if (plan.flare) {
      const flareTarget = sized(flareTargets, 0, quarter.width, quarter.height);
      flare.uniforms.source.value = downTargets[plan.flareLevel].texture;
      flare.uniforms.aspect.value = width / height;
      draw(renderer, flare, flareTarget);
      composite.uniforms.flareTexture.value = flareTarget.texture;
    }
    if (plan.bloom) {
      composite.uniforms.bloomTexture.value = upTargets[0].texture;
      composite.uniforms.bloomTexel.value.set(1 / first.width, 1 / first.height);
    }
  }

  function setGrade(look, time, image, width, height) {
    const uniforms = composite.uniforms;
    setFrameImage(uniforms, image, width, height);
    uniforms.resolution.value.set(width, height);
    for (let i = 0; i < GRADE_NAMES.length; i++) {
      const name = GRADE_NAMES[i];
      uniforms[name].value = Number.isFinite(look[name]) ? look[name] : GRADE_DEFAULTS[name];
    }
    // In canvas pixels, and never less than a pixel of the image: closer taps would only see its own enlargement.
    uniforms.sharpenTap.value = Math.max(sharpenTap(height), height / image.height);
    const amount = clamp(look.distortion || 0, -1, 1);
    const aspect = width / height;
    if (amount !== zoomAmount || aspect !== zoomAspect) {
      zoomAmount = amount;
      zoomAspect = aspect;
      zoom = distortionZoom(amount, aspect);
    }
    uniforms.distortion.value.set(DISTORTION_K1 * amount, DISTORTION_K2 * amount, zoom);
    uniforms.bloomGain.value = plan.bloom ? Math.max(0, look.bloom || 0) * BLOOM_GAIN : 0;
    uniforms.halationGain.value = plan.bloom ? Math.max(0, look.halation || 0) * HALATION_GAIN : 0;
    uniforms.streakAmount.value = plan.streak ? look.streak : 0;
    uniforms.flareGain.value = plan.flare ? look.flare * FLARE_GAIN : 0;
    uniforms.grainCell.value = grainCellSize(look.grainSize ?? 1, height);
    uniforms.grainColor.value = clamp(look.grainColor ?? 0, 0, 1);
    uniforms.grainNorm.value = grainChannelNorm(look.grainColor ?? 0);
    uniforms.grainSeed.value = grainSeed(time);
    uniforms.flash.value = lightningFlash(look.lightning, time);
  }

  // Without an image from the frame pipeline, the canvas is copied and graded in place.
  function copyCanvas(renderer, width, height) {
    if (!frame || frame.image.width !== width || frame.image.height !== height) {
      frame?.dispose();
      frame = new THREE.FramebufferTexture(width, height);
      frame.minFilter = frame.magFilter = THREE.LinearFilter;
    }
    renderer.copyFramebufferToTexture(frame);
    canvasImage.texture = frame;
    canvasImage.width = canvasImage.targetWidth = width;
    canvasImage.height = canvasImage.targetHeight = height;
    return canvasImage;
  }

  /**
   * Grades `image`, the finished frame (frame-pipeline.mjs end()), onto the canvas; without one, what is on the canvas. `time` is the
   * film's clock; `moment` ({ take, sinceKill }) is what the effects on kills and the rain on the lens go by.
   */
  function render(renderer, look, time = 0, image = null, moment = null) {
    if ((!image && !renderer.copyFramebufferToTexture) || renderer.getRenderTarget()) return false;
    if (image && !renderer.getDrawingBufferSize) size.set(image.targetWidth, image.targetHeight);
    else renderer.getDrawingBufferSize(size);
    const width = size.x;
    const height = size.y;
    const source = image ?? copyCanvas(renderer, width, height);
    const last = lastPass(look);
    const shaded = shaderOn(look) && Boolean(renderer.copyFramebufferToTexture) && (ownShader ??= createShaderPass('final')).ready(renderer, look);
    if (image && frame && !shaded) {
      frame.dispose();
      frame = undefined;
    }
    lookPostPlan(look, height, plan);
    const { autoClear } = renderer;
    renderer.autoClear = false;
    try {
      if (plan.levels > 0) renderBloom(renderer, look, source, width, height);
      setGrade(look, time, source, width, height);
      if (look.lightning > 0 && look.lightningCue === 'kills') composite.uniforms.flash.value = look.lightning * strikeAt(moment?.sinceKill ?? Infinity);
      if (last !== composite) {
        setPictureUniforms(last.uniforms, look, { film: time, take: moment?.take ?? time, sinceKill: moment?.sinceKill });
        if (shaded) last.uniforms.fade.value = 0;   // the film's shader comes after this and fades itself
      }
      draw(renderer, last, null);
      // The film's own shader goes over the finished picture.
      if (shaded) ownShader.render(renderer, { image: () => copyCanvas(renderer, width, height), look, film: time, take: moment?.take ?? time, sinceKill: moment?.sinceKill });
    } finally {
      renderer.setRenderTarget(null);
      renderer.autoClear = autoClear;
    }
    return true;
  }

  // The passes a look can use, for pass-warm.mjs: the final one always, the lens passes when the look has any.
  function passes(look) {
    lookPostPlan(look, REFERENCE_HEIGHT, plan);
    const last = lastPass(look);
    const used = [last];
    if (plan.levels > 0) used.push(prefilter, down);
    if (plan.bloom) used.push(up);
    if (plan.streak) used.push(streakPrefilter, streak);
    if (plan.flare) used.push(flare);
    return used.map(material => ({ scene, camera, screen: material === last, use() { quad.material = material; } }));
  }

  return { render, passes, dispose() {
    frame?.dispose();
    frame = undefined;
    for (const list of [downTargets, upTargets, streakTargets, flareTargets]) {
      for (const target of list) target.dispose();
      list.length = 0;
    }
    quad.geometry.dispose();
    ownShader?.dispose();
    for (const material of materials) material.dispose();
  } };
}
