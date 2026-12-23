// Look shaders: a few lines of GLSL that belong to the film. A shader has one or both of
//   vec3 world(vec2 uv)   the world's colour at uv, before focus, blur and the weapon in hand; it can read depth and distance
//   vec3 final(vec2 uv)   the finished picture's colour at uv, after every other setting of the look
// and can name up to eight settings of its own, which get a slider and can be keyed:
//   // @param strength "Strength" 0.5 0 1        (its default, lowest and highest value)
//   // @color ink "Ink" #101018                  (a fixed colour)
// The code is text in the look, so it is saved with the film and in presets, and the preview and every render run the same program.
import * as THREE from 'three';
import { SHADER_VALUES, shaderOn } from './look-extra.mjs';

const ID = /^[A-Za-z_]\w{0,31}$/;
const RESERVED = new Set(['world', 'final', 'main', 'scene', 'depth', 'isSky', 'worldPos', 'viewPos', 'normal', 'luma', 'saturate', 'toLinear', 'toSrgb', 'hash', 'noise', 'px', 'outColor',
  'screenUv', 'bars', 'fadeTo', 'fadeShare', 'shown', 'made', 'uTime', 'uTake', 'uKill', 'uResolution', 'uCamera', 'uSunDir']);
const NUMBER = '(-?\\d*\\.?\\d+)';
const PARAM = new RegExp(`^\\s*//\\s*@param\\s+(\\S+)\\s+"([^"]{1,40})"\\s+${NUMBER}\\s+${NUMBER}\\s+${NUMBER}\\s*$`);
const COLOR = /^\s*\/\/\s*@color\s+(\S+)\s+"([^"]{1,40})"\s+(#[0-9a-fA-F]{6})\s*$/;

/** What a shader declares: { params: [{ id, label, value, min, max }], colors: [{ id, label, value }], world, final, errors: [{ line, text }] }. */
export function parseLookShader(code) {
  const params = [], colors = [], errors = [];
  const names = new Set();
  code.split('\n').forEach((text, index) => {
    const line = index + 1;
    const say = message => { errors.push({ line, text: message }); };
    if (!/^\s*\/\/\s*@/.test(text)) return;
    const param = text.match(PARAM), color = text.match(COLOR);
    if (!param && !color) {
      return say(/@param/.test(text) ? 'Write it as: // @param id "Name" default lowest highest'
        : /@color/.test(text) ? 'Write it as: // @color id "Name" #ffffff' : 'Only @param and @color are known here.');
    }
    const [, id, label] = param ?? color;
    if (!ID.test(id) || id.startsWith('gl_') || RESERVED.has(id)) return say(`"${id}" cannot be used as a name.`);
    if (names.has(id)) return say(`"${id}" is there twice.`);
    names.add(id);
    if (color) { colors.push({ id, label, value: color[3].toLowerCase() }); return; }
    const [value, min, max] = param.slice(3).map(Number);
    if (!(max > min)) return say('The highest value has to be above the lowest.');
    if (params.length >= SHADER_VALUES) return say(`A shader can have ${SHADER_VALUES} settings.`);
    params.push({ id, label, value: Math.min(max, Math.max(min, value)), min, max });
  });
  const plain = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const has = name => new RegExp(`\\bvec3\\s+${name}\\s*\\(\\s*vec2\\b`).test(plain);
  const world = has('world'), final = has('final');
  if (!world && !final) errors.push({ line: 1, text: 'Write a function called world or final: vec3 final(vec2 uv) { return scene(uv); }' });
  return { params, colors, world, final, errors };
}

/** The look's 0 to 1 setting as the number the shader declared, and back. */
export const shaderValue = (param, share) => param.min + (param.max - param.min) * share;
export const shaderShare = (param, value) => (value - param.min) / (param.max - param.min);
/** The settings to start a new shader with: each parameter at its own default. */
export const shaderDefaults = code => Object.fromEntries(parseLookShader(code).params.map((param, index) => [`shader${index + 1}`, shaderShare(param, param.value)]));

const vertexShader = `in vec3 position; in vec2 uv; out vec2 screenUv;
void main() { screenUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const helpers = `precision highp float;
precision highp int;
precision highp sampler2D;
#define texture2D texture
in vec2 screenUv;
out vec4 outColor;
uniform sampler2D sceneImage, sceneDepth;
uniform vec2 sceneSize, sceneTexel, cameraRange, viewSpan, uResolution;
uniform mat4 cameraWorld;
uniform vec3 uCamera, uSunDir;
uniform float uTime, uTake, uKill, shaderMix, hasDepth, px, bars, fadeShare;
uniform vec3 fadeTo;
vec2 sceneUv(vec2 uv) { return clamp(uv * sceneSize, vec2(0.5), sceneSize - 0.5) * sceneTexel; }
vec3 scene(vec2 uv) { return texture(sceneImage, sceneUv(vec2(uv.x, clamp(uv.y, bars + 1.0 / uResolution.y, 1.0 - bars - 1.0 / uResolution.y)))).rgb; }
float storedDepth(vec2 uv) { return hasDepth > 0.5 ? texture(sceneDepth, sceneUv(uv)).x : 1.0; }
bool isSky(vec2 uv) { return storedDepth(uv) >= 1.0; }
float depth(vec2 uv) { float d = storedDepth(uv); return cameraRange.x * cameraRange.y / (cameraRange.y - d * (cameraRange.y - cameraRange.x)); }
vec3 viewPos(vec2 uv) { return vec3((uv * 2.0 - 1.0) * viewSpan, -1.0) * depth(uv); }
vec3 worldPos(vec2 uv) { return (cameraWorld * vec4(viewPos(uv), 1.0)).xyz; }
vec3 normal(vec2 uv) {
  vec2 s = 1.0 / uResolution;
  vec3 c = viewPos(uv);
  return normalize(mat3(cameraWorld) * cross(viewPos(uv + vec2(s.x, 0.0)) - c, viewPos(uv + vec2(0.0, s.y)) - c));
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float saturate(float v) { return clamp(v, 0.0, 1.0); }
vec3 saturate(vec3 v) { return clamp(v, 0.0, 1.0); }
vec3 toLinear(vec3 c) { return pow(max(c, 0.0), vec3(2.2)); }
vec3 toSrgb(vec3 c) { return pow(max(c, 0.0), vec3(1.0 / 2.2)); }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

/** The whole program for one of the two functions. The first line of `code` is line 1 of what the compiler reports. */
export function shaderSource(code, stage) {
  const { params, colors } = parseLookShader(code);
  const own = [...params.map(({ id }) => `uniform float ${id};`), ...colors.map(({ id }) => `uniform vec3 ${id};`)].join('\n');
  return `${helpers}${own}
#line 1
${code}
#line 100000
void main() {
${stage === 'final' ? '  if (abs(screenUv.y - 0.5) > 0.5 - bars) { outColor = vec4(texture(sceneImage, sceneUv(screenUv)).rgb, 1.0); return; }\n' : ''}  vec3 made = ${stage}(screenUv);
  if (any(isnan(made)) || any(isinf(made))) made = scene(screenUv);
  vec3 shown = clamp(mix(scene(screenUv), made, shaderMix), 0.0, 1.0);
  outColor = vec4(mix(shown, fadeTo, fadeShare), 1.0);
}`;
}

/** The compiler's log as [{ line, text }], in the lines of the code that was typed. */
export function readShaderLog(log, lines = Infinity) {
  const errors = [];
  for (const row of String(log ?? '').split('\n')) {
    const found = row.match(/^ERROR:\s*\d+:(\d+):\s*(.*)$/);
    if (!found) continue;
    const line = Number(found[1]);
    const text = found[2].replaceAll('\u0000', '').replace(/^'([^']*)' : /, (_, word) => word ? `${word}: ` : '').trim();
    errors.push(line > lines ? { line: lines, text: `At the end of the code: ${text}` } : { line, text });
  }
  return errors;
}

/** Compiles `code` on the graphics card without drawing anything: [] when it works, else [{ line, text }]. */
export function testLookShader(renderer, code) {
  const parsed = parseLookShader(code);
  if (parsed.errors.length) return parsed.errors;
  const gl = renderer.getContext();
  const lines = code.split('\n').length;
  for (const stage of ['world', 'final']) {
    if (!parsed[stage]) continue;
    const shader = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(shader, `#version 300 es\n${shaderSource(code, stage)}`);
    gl.compileShader(shader);
    const good = gl.getShaderParameter(shader, gl.COMPILE_STATUS), log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    if (good) continue;
    const errors = readShaderLog(log, lines);
    return errors.length ? errors : [{ line: 1, text: 'The graphics card refused this shader.' }];
  }
  return [];
}

/**
 * Draws one function of the look's shader over what is bound now. The program is made when the code changes; code that does not
 * compile here (a film from another computer) draws nothing instead of a black picture.
 */
export function createShaderPass(stage) {
  const scene = new THREE.Scene(), flatCamera = new THREE.Camera();
  scene.name = 'LookShader';
  const uniforms = {
    sceneImage: { value: null }, sceneDepth: { value: null }, sceneSize: { value: new THREE.Vector2(1, 1) }, sceneTexel: { value: new THREE.Vector2(1, 1) },
    cameraRange: { value: new THREE.Vector2(0.1, 100) }, viewSpan: { value: new THREE.Vector2(1, 1) }, uResolution: { value: new THREE.Vector2(1, 1) },
    cameraWorld: { value: new THREE.Matrix4() }, uCamera: { value: new THREE.Vector3() }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uTime: { value: 0 }, uTake: { value: 0 }, uKill: { value: 1000 }, shaderMix: { value: 1 }, hasDepth: { value: 0 }, px: { value: 1 },
    bars: { value: 0 }, fadeShare: { value: 0 }, fadeTo: { value: new THREE.Vector3() },
  };
  const fadeColor = new THREE.Color();
  let material, quad, made = null, parsed = null;
  function use(renderer, code) {
    if (made === code) return Boolean(material);
    made = code;
    material?.dispose();
    material = undefined;
    parsed = parseLookShader(code);
    if (!parsed[stage] || testLookShader(renderer, code).length) return false;
    const own = {};
    for (const { id, value } of parsed.params) own[id] = { value };
    for (const { id, value } of parsed.colors) {
      const { r, g, b } = new THREE.Color().setStyle(value, THREE.LinearSRGBColorSpace);
      own[id] = { value: new THREE.Vector3(r, g, b) };
    }
    material = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { ...uniforms, ...own }, vertexShader, fragmentShader: shaderSource(code, stage),
      depthTest: false, depthWrite: false, toneMapped: false });
    if (!quad) {
      quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
      quad.frustumCulled = false;
      scene.add(quad);
    }
    quad.material = material;
    return true;
  }
  return {
    /** True when the look's shader has this function and it works here. */
    ready: (renderer, look) => shaderOn(look) && use(renderer, look.shader),
    /** `image()` gives what is drawn so far ({ texture, depthTexture, width, height, targetWidth, targetHeight }) and leaves the target bound. */
    render(renderer, { image, camera, look, film = 0, take = 0, sun, sinceKill = Infinity }) {
      if (!shaderOn(look) || !use(renderer, look.shader)) return false;
      const picture = image();
      uniforms.sceneImage.value = picture.texture;
      uniforms.sceneDepth.value = picture.depthTexture ?? null;
      uniforms.hasDepth.value = picture.depthTexture && camera ? 1 : 0;
      uniforms.sceneSize.value.set(picture.width, picture.height);
      uniforms.sceneTexel.value.set(1 / picture.targetWidth, 1 / picture.targetHeight);
      uniforms.uResolution.value.set(picture.width, picture.height);
      uniforms.px.value = picture.height / 1080;
      if (camera) {
        const high = Math.tan(camera.fov * Math.PI / 360) / camera.zoom;
        uniforms.viewSpan.value.set(high * camera.aspect, high);
        uniforms.cameraRange.value.set(camera.near, camera.far);
        uniforms.cameraWorld.value.copy(camera.matrixWorld);
        uniforms.uCamera.value.setFromMatrixPosition(camera.matrixWorld);
      }
      if (sun?.direction) uniforms.uSunDir.value.copy(sun.direction);
      uniforms.uTime.value = film;
      uniforms.uTake.value = take;
      uniforms.uKill.value = Math.min(1000, sinceKill);
      uniforms.shaderMix.value = look.shaderMix;
      if (stage === 'final') {
        // The bars stay as they are, and a fade covers what the shader makes of the picture (look-post.mjs leaves it out before).
        uniforms.bars.value = look.letterbox > 0 ? Math.max(0, 1 - picture.width / picture.height / look.letterbox) / 2 : 0;
        uniforms.fadeShare.value = look.fade || 0;
        const { r, g, b } = fadeColor.setStyle(look.fadeColor ?? '#000000', THREE.LinearSRGBColorSpace);
        uniforms.fadeTo.value.set(r, g, b);
      }
      parsed.params.forEach((param, index) => { material.uniforms[param.id].value = shaderValue(param, look[`shader${index + 1}`]); });
      const { autoClear } = renderer;
      renderer.autoClear = false;
      try { renderer.render(scene, flatCamera); } finally {
        renderer.autoClear = autoClear;
        uniforms.sceneImage.value = uniforms.sceneDepth.value = null;
      }
      return true;
    },
    dispose() {
      material?.dispose();
      quad?.geometry.dispose();
      quad?.removeFromParent();
      material = quad = undefined;
      made = null;
    },
  };
}

/** Shaders to start from. */
export const SHADER_EXAMPLES = Object.freeze({
  heat: { name: 'Heat view', code: `// Near is hot, far is cold.
// @param reach "Reach" 35 5 120
// @param keep "Keep picture" 0.25 0 1
vec3 world(vec2 uv) {
  vec3 c = scene(uv);
  float heat = isSky(uv) ? 0.0 : saturate(1.0 - depth(uv) / reach) * 0.65 + luma(c) * 0.35;
  vec3 map = saturate(vec3(heat * 3.0 - 1.0, heat * 3.0 - 1.9, sin(heat * 3.14) * 0.8));
  return mix(map, c, keep);
}` },
  halftone: { name: 'Halftone print', code: `// Dots of ink that grow in the dark.
// @param size "Dot size" 6 3 24
// @param strength "Strength" 0.8 0 1
// @color paper "Paper" #f4ecd8
// @color ink "Ink" #16181d
vec3 final(vec2 uv) {
  vec3 c = scene(uv);
  vec2 cell = mat2(0.866, 0.5, -0.5, 0.866) * uv * uResolution / (size * px);
  float far = length(fract(cell) - 0.5);
  float spot = smoothstep(0.72, 0.62, far / max(sqrt(1.0 - luma(c)), 0.02));
  return mix(c, mix(paper, ink, spot), strength);
}` },
  ripple: { name: 'Kill ripple', code: `// The picture ripples for a moment after each kill.
// @param power "Power" 0.5 0 1
// @param seconds "Seconds" 0.6 0.1 2
vec3 final(vec2 uv) {
  float t = uKill / seconds;
  if (t > 1.0) return scene(uv);
  vec2 way = uv - 0.5;
  float far = length(way * vec2(uResolution.x / uResolution.y, 1.0));
  float x = (far - t * 0.9) * 14.0;
  float ring = exp(-x * x) * (1.0 - t);
  vec2 push = way * ring * power * 0.25;
  return vec3(scene(uv - push * 1.15).r, scene(uv - push).g, scene(uv - push * 0.85).b) + ring * power * 0.12;
}` },
});
