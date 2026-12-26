// A WebGL 2 context that draws nothing and counts what it is asked, so three's own renderer and the app's view run in Node:
// what a frame costs in JavaScript, and which passes, draws and uploads it makes, without a graphics card.
const NUMBERS = { FLOAT: 0x1406, FLOAT_VEC2: 0x8b50, FLOAT_VEC3: 0x8b51, FLOAT_VEC4: 0x8b52, INT: 0x1404, INT_VEC2: 0x8b53, INT_VEC3: 0x8b54, INT_VEC4: 0x8b55,
  BOOL: 0x8b56, FLOAT_MAT2: 0x8b5a, FLOAT_MAT3: 0x8b5b, FLOAT_MAT4: 0x8b5c, SAMPLER_2D: 0x8b5e, SAMPLER_3D: 0x8b5f, SAMPLER_CUBE: 0x8b60, SAMPLER_2D_SHADOW: 0x8b62,
  SAMPLER_2D_ARRAY: 0x8dc1, UNSIGNED_INT: 0x1405, UNSIGNED_INT_VEC2: 0x8dc6, UNSIGNED_INT_SAMPLER_2D: 0x8dd2, UNSIGNED_INT_SAMPLER_3D: 0x8dd3, UNSIGNED_INT_SAMPLER_2D_ARRAY: 0x8dd7,
  UNSIGNED_BYTE: 0x1401, BYTE: 0x1400, SHORT: 0x1402, UNSIGNED_SHORT: 0x1403, HALF_FLOAT: 0x140b, TEXTURE0: 0x84c0, COLOR_ATTACHMENT0: 0x8ce0, TRIANGLES: 4, NONE: 0, ZERO: 0, ONE: 1,
  COLOR_BUFFER_BIT: 0x4000, DEPTH_BUFFER_BIT: 0x100, STENCIL_BUFFER_BIT: 0x400, NO_ERROR: 0 };
const TYPES = { float: 'FLOAT', vec2: 'FLOAT_VEC2', vec3: 'FLOAT_VEC3', vec4: 'FLOAT_VEC4', int: 'INT', ivec2: 'INT_VEC2', ivec3: 'INT_VEC3', ivec4: 'INT_VEC4', bool: 'BOOL', uint: 'UNSIGNED_INT',
  uvec2: 'UNSIGNED_INT_VEC2', mat2: 'FLOAT_MAT2', mat3: 'FLOAT_MAT3', mat4: 'FLOAT_MAT4', sampler2D: 'SAMPLER_2D', sampler3D: 'SAMPLER_3D', samplerCube: 'SAMPLER_CUBE',
  sampler2DShadow: 'SAMPLER_2D_SHADOW', sampler2DArray: 'SAMPLER_2D_ARRAY', usampler2D: 'UNSIGNED_INT_SAMPLER_2D', usampler3D: 'UNSIGNED_INT_SAMPLER_3D', usampler2DArray: 'UNSIGNED_INT_SAMPLER_2D_ARRAY' };
let nextNumber = 0x20000;
const named = new Map(Object.entries(NUMBERS));
const constant = name => { if (!named.has(name)) named.set(name, nextNumber++); return named.get(name); };
const names = value => { for (const [name, number] of named) if (number === value) return name; return String(value); };

/** Which lines a compiler would keep: #if, #ifdef, #elif, #else with the source's own #defines. */
export function preprocess(source) {
  const defines = new Map([['GL_ES', '1'], ['__VERSION__', '300']]), out = [], stack = [];
  const live = () => stack.every(level => level.on);
  const evaluate = text => {
    let expression = text.replace(/\/\/.*$/, '').replace(/defined\s*\(\s*(\w+)\s*\)|defined\s+(\w+)/g, (_, a, b) => defines.has(a ?? b) ? '1' : '0');
    for (let i = 0; i < 8; i++) expression = expression.replace(/\b[A-Za-z_]\w*\b/g, name => defines.has(name) ? defines.get(name) || '1' : '0');
    try { return Boolean(Function(`return (${expression})`)()); } catch { return true; }
  };
  for (const line of source.split('\n')) {
    const match = /^\s*#\s*(ifdef|ifndef|if|elif|else|endif|define|undef)\b\s*(.*)$/.exec(line);
    if (!match) { if (live()) out.push(line); continue; }
    const [, kind, rest] = match;
    if (kind === 'ifdef' || kind === 'ifndef') { const on = defines.has(rest.trim().split(/\s/)[0]) === (kind === 'ifdef'); stack.push({ on, done: on }); }
    else if (kind === 'if') { const on = live() && evaluate(rest); stack.push({ on, done: on }); }
    else if (kind === 'elif') { const top = stack.at(-1); top.on = !top.done && evaluate(rest); top.done ||= top.on; }
    else if (kind === 'else') { const top = stack.at(-1); top.on = !top.done; top.done = true; }
    else if (kind === 'endif') stack.pop();
    else if (live() && kind === 'define') { const [, name, value] = /^(\w+)(?:\([^)]*\))?\s*(.*)$/.exec(rest) ?? []; if (name) defines.set(name, value.trim()); }
    else if (live() && kind === 'undef') defines.delete(rest.trim());
  }
  return out.join('\n');
}

export class WebGL2RenderingContext {}

export function createRecordingContext(canvas, { visible = () => 1 } = {}) {
  const counts = new Map(), uploads = { textures: new Map(), buffers: new Map(), bytes: 0 }, passes = [];
  let framebuffer = null, program = null, pass = null, programs = 0, viewport = [0, 0, canvas.width, canvas.height];
  const blend = { on: false };
  const count = name => counts.set(name, (counts.get(name) ?? 0) + 1);
  const drew = (indices, draws) => {
    if (!pass || pass.framebuffer !== framebuffer || pass.size !== viewport.slice(2).join('x')) passes.push(pass = { framebuffer, size: viewport.slice(2).join('x'), draws: 0, calls: 0, triangles: 0, blended: 0, programs: new Map() });
    pass.calls += 1; pass.draws += draws; pass.triangles += indices / 3; if (blend.on) pass.blended += indices / 3;
    pass.programs.set(program?.label, (pass.programs.get(program?.label) ?? 0) + 1);
  };
  const sizeOf = value => value?.byteLength ?? (typeof value === 'number' ? value : 0);
  const extension = name => new Proxy({}, { get: (target, key) => {
    if (key in target || typeof key === 'symbol') return target[key];
    if (/^multiDrawElementsWEBGL$/.test(key)) return target[key] = (_mode, lengths, at, _type, _offsets, _from, runs) => { count(key); let all = 0; for (let i = 0; i < runs; i++) all += lengths[at + i]; drew(all, runs); };
    if (key === 'MAX_TEXTURE_MAX_ANISOTROPY_EXT') return constant(key);
    return /^[A-Z0-9_]+$/.test(key) ? constant(key) : undefined;
  } });
  const extensions = new Map();
  const own = {
    canvas, drawingBufferWidth: canvas.width, drawingBufferHeight: canvas.height, drawingBufferColorSpace: 'srgb',
    isContextLost: () => false, getError: () => 0, getContextAttributes: () => ({ alpha: false, antialias: false, depth: false, stencil: false }),
    getSupportedExtensions: () => [], getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
    getExtension(name) {
      if (!/anisotropic|s3tc|rgtc|bptc|multi_draw|color_buffer|float_linear|timer_query|parallel/.test(name) || /parallel|timer_query/.test(name)) return null;
      if (!extensions.has(name)) extensions.set(name, extension(name));
      return extensions.get(name);
    },
    getParameter(which) {
      count('getParameter');
      const name = names(which);
      if (name === 'VERSION') return 'WebGL 2.0 (recording)';
      if (name === 'SHADING_LANGUAGE_VERSION') return 'WebGL GLSL ES 3.00';
      if (name === 'VIEWPORT' || name === 'SCISSOR_BOX') return Int32Array.from(viewport);
      if (name === 'MAX_SAMPLES') return 8;
      if (name === 'MAX_TEXTURE_MAX_ANISOTROPY_EXT') return 16;
      if (/^MAX_.*(TEXTURE_IMAGE_UNITS)/.test(name)) return 32;
      if (/^MAX_(TEXTURE|CUBE|RENDERBUFFER|3D)/.test(name)) return 16384;
      if (/^MAX_/.test(name)) return 4096;
      return null;
    },
    createShader: type => ({ type, source: '' }), shaderSource(shader, source) { shader.source = source; }, compileShader() {}, getShaderParameter: () => true, getShaderInfoLog: () => '', deleteShader() {},
    createProgram: () => ({ shaders: [], uniforms: null }), attachShader(target, shader) { target.shaders.push(shader); },
    linkProgram(target) {
      count('linkProgram'); programs += 1;
      target.uniforms = []; target.attributes = [];
      const seen = new Set();
      for (const shader of target.shaders) {
        const text = preprocess(shader.source).replace(/\/\*[\s\S]*?\*\//g, '');
        const values = new Map([...shader.source.matchAll(/^\s*#define\s+(\w+)\s+(\d+)\s*$/gm)].map(([, name, value]) => [name, Number(value)]));
        for (const [, type, name, size] of text.matchAll(/^\s*uniform\s+(?:(?:lowp|mediump|highp)\s+)?(\w+)\s+(\w+)\s*(?:\[\s*(\w+)\s*\])?\s*;/gm)) {
          if (!TYPES[type] || seen.has(name)) continue;
          // A compiler drops what nothing reads.
          if ((text.match(new RegExp(`\\b${name}\\b`, 'g')) ?? []).length < 2) continue;
          seen.add(name);
          target.uniforms.push({ name: size ? `${name}[0]` : name, type: NUMBERS[TYPES[type]], size: size ? Number(size) || values.get(size) || 1 : 1 });
        }
        if (names(shader.type) === 'VERTEX_SHADER') for (const [, type, name] of text.matchAll(/^\s*(?:in|attribute)\s+(?:(?:lowp|mediump|highp)\s+)?(\w+)\s+(\w+)\s*;/gm)) if (TYPES[type]) target.attributes.push({ name, type: NUMBERS[TYPES[type]], size: 1 });
        const label = /#define SHADER_NAME (.*)/.exec(shader.source)?.[1];
        if (label) target.label = label;
      }
    },
    getProgramParameter: (target, which) => ({ ACTIVE_UNIFORMS: target.uniforms?.length ?? 0, ACTIVE_ATTRIBUTES: target.attributes?.length ?? 0 })[names(which)] ?? true,
    getProgramInfoLog: () => '', deleteProgram() {}, getActiveUniform: (target, i) => target.uniforms[i], getActiveAttrib: (target, i) => target.attributes[i],
    getUniformLocation: (target, name) => ({ name, target }), getAttribLocation: (target, name) => target.attributes.findIndex(row => row.name === name),
    useProgram(target) { count('useProgram'); program = target; },
    checkFramebufferStatus: () => constant('FRAMEBUFFER_COMPLETE'),
    bindFramebuffer(slot, target) { count('bindFramebuffer'); if (names(slot) !== 'READ_FRAMEBUFFER') framebuffer = target; },
    createFramebuffer: () => ({ id: `fb${nextNumber++}` }),
    viewport(x, y, w, h) { count('viewport'); viewport = [x, y, w, h]; },
    enable(what) { count('enable'); if (names(what) === 'BLEND') blend.on = true; }, disable(what) { count('disable'); if (names(what) === 'BLEND') blend.on = false; },
    drawElements(_mode, length) { count('drawElements'); drew(length, 1); }, drawArrays(_mode, _first, length) { count('drawArrays'); drew(length, 1); },
    drawElementsInstanced(_mode, length, _type, _offset, instances) { count('drawElementsInstanced'); drew(length * instances, 1); }, drawArraysInstanced(_mode, _first, length, instances) { count('drawArraysInstanced'); drew(length * instances, 1); },
    blitFramebuffer(...args) { count('blitFramebuffer'); passes.push(pass = { blit: args[8], size: `${args[2]}x${args[3]}`, framebuffer }); pass = null; },
    clear(mask) { count('clear'); void mask; },
    bufferData(_slot, data) { count('bufferData'); uploads.bytes += sizeOf(data); }, bufferSubData(_slot, _at, data) { count('bufferSubData'); uploads.bytes += sizeOf(data); },
    createQuery: () => ({}), getQueryParameter: (_query, which) => { count('getQueryParameter'); return names(which) === 'QUERY_RESULT' ? visible(_query) : true; },
    fenceSync: () => ({}), getSyncParameter: () => constant('SIGNALED'), clientWaitSync: () => constant('CONDITION_SATISFIED'),
  };
  for (const name of ['texImage2D', 'texSubImage2D', 'texImage3D', 'texSubImage3D', 'compressedTexImage2D', 'compressedTexSubImage2D', 'compressedTexSubImage3D', 'texStorage2D', 'texStorage3D', 'generateMipmap', 'readPixels', 'finish', 'flush'])
    own[name] = (...args) => { count(name); uploads.textures.set(name, (uploads.textures.get(name) ?? 0) + 1); void args; };
  for (const name of ['Texture', 'Buffer', 'Renderbuffer', 'VertexArray', 'Sampler']) { own[`create${name}`] = () => ({}); own[`delete${name}`] = () => {}; }
  const gl = new Proxy(Object.assign(new WebGL2RenderingContext(), own), { get(target, key) {
    if (key in target || typeof key === 'symbol') return target[key];
    if (/^[A-Z][A-Z0-9_]*$/.test(key)) return target[key] = constant(key);
    return target[key] = () => { count(key); };
  } });
  return { gl, counts, passes, uploads, programs: () => programs, reset() { counts.clear(); passes.length = 0; pass = null; uploads.textures.clear(); uploads.bytes = 0; } };
}
