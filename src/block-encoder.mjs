// Block compression of map colour textures on the GPU: BC1 (DXT1) for opaque images and BC3 (DXT5) for images with
// any transparency, with every mip level. A BC1 texel is half a byte and a BC3 texel one byte, against four for the
// RGBA8 textures they replace, and the graphics driver keeps a copy of each texture in RAM as well as in VRAM, so this
// is the largest memory saving on a map. CS2 ships its own colour textures block compressed too.
//
// The decoded image goes up once as an sRGB texture, the GPU builds its mips (in linear light, as it does for any
// sRGB texture), then a shader writes one 128-bit BC3 block per output texel for every level. The blocks come back
// through a pixel buffer and a fence, so the page never waits on the GPU. If no block has any transparency, the
// colour halves alone are the BC1 texture.

const VERTEX = `#version 300 es
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D source;
uniform int level;
uniform ivec2 levelSize;
uniform int rowOffset;
uniform bool plain;
out uvec4 block;

vec3 colors[16];
float alphas[16];
uint chosen[16];
uint trial[16];

vec3 toSrgb(vec3 linear) {
  vec3 low = linear * 12.92;
  vec3 high = 1.055 * pow(max(linear, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
  return mix(high, low, vec3(lessThanEqual(linear, vec3(0.0031308))));
}

uint quantize(vec3 c) {
  uvec3 q = uvec3(clamp(round(c * vec3(31.0, 63.0, 31.0) / 255.0), vec3(0.0), vec3(31.0, 63.0, 31.0)));
  return (q.r << 11) | (q.g << 5) | q.b;
}

vec3 expand(uint c) {
  uvec3 q = uvec3(c >> 11, (c >> 5) & 63u, c & 31u);
  return vec3((q.r << 3) | (q.r >> 2), (q.g << 2) | (q.g >> 4), (q.b << 3) | (q.b >> 2));
}

// Each texel's nearest of the four colours between c0 and c1 (0 = c0, 1 = c1, 2 = two thirds c0, 3 = one third c0),
// found by projecting onto the line between them; returns the weighted squared error.
float pick(uint c0, uint c1, bool intoTrial) {
  vec3 p0 = expand(c0), p1 = expand(c1);
  vec3 d = p0 - p1;
  float length2 = dot(d, d);
  float error = 0.0;
  for (int i = 0; i < 16; i++) {
    float step = length2 > 0.0 ? clamp(round(dot(colors[i] - p1, d) * 3.0 / length2), 0.0, 3.0) : 0.0;
    uint index = step == 3.0 ? 0u : step == 0.0 ? 1u : step == 2.0 ? 2u : 3u;
    if (intoTrial) trial[i] = index; else chosen[i] = index;
    vec3 e = colors[i] - (p1 + floor(d * step / 3.0));
    error += dot(e * e, vec3(2.0, 4.0, 1.0));
  }
  return error;
}

uvec2 colorBlock() {
  vec3 mean = vec3(0.0);
  for (int i = 0; i < 16; i++) mean += colors[i];
  mean /= 16.0;
  vec3 diagonal = vec3(0.0), cross = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    vec3 c = colors[i] - mean;
    diagonal += c * c;
    cross += c.rrg * c.gbb;
  }
  // The block's principal colour axis (power iterations on its covariance) bounds the endpoints.
  mat3 covariance = mat3(diagonal.r, cross.x, cross.y, cross.x, diagonal.g, cross.z, cross.y, cross.z, diagonal.b);
  vec3 axis = vec3(1.0);
  for (int k = 0; k < 4; k++) {
    vec3 next = covariance * axis;
    float largest = max(abs(next.r), max(abs(next.g), abs(next.b)));
    if (largest < 1e-6) break;
    axis = next / largest;
  }
  float lo = 1e30, hi = -1e30;
  int iLo = 0, iHi = 0;
  for (int i = 0; i < 16; i++) {
    float t = dot(colors[i], axis);
    if (t < lo) { lo = t; iLo = i; }
    if (t > hi) { hi = t; iHi = i; }
  }
  uint c0 = quantize(colors[iHi]), c1 = quantize(colors[iLo]);
  float error = pick(c0, c1, false);
  // Least squares endpoints for those choices, as stb_dxt refines its blocks; kept only when they do better.
  for (int pass = 0; pass < 2; pass++) {
    if (error <= 0.0) break;
    float aa = 0.0, bb = 0.0, ab = 0.0;
    vec3 ax = vec3(0.0), bx = vec3(0.0);
    for (int i = 0; i < 16; i++) {
      float wa = chosen[i] == 0u ? 1.0 : chosen[i] == 1u ? 0.0 : chosen[i] == 2u ? 2.0 / 3.0 : 1.0 / 3.0, wb = 1.0 - wa;
      aa += wa * wa; bb += wb * wb; ab += wa * wb;
      ax += wa * colors[i]; bx += wb * colors[i];
    }
    float det = aa * bb - ab * ab;
    if (abs(det) < 1e-6) break;
    uint n0 = quantize((ax * bb - bx * ab) / det), n1 = quantize((bx * aa - ax * ab) / det);
    if (n0 == c0 && n1 == c1) break;
    float refined = pick(n0, n1, true);
    if (refined >= error) break;
    c0 = n0; c1 = n1; error = refined;
    for (int i = 0; i < 16; i++) chosen[i] = trial[i];
  }
  // Four-colour mode needs c0 > c1; swapping the endpoints swaps index 0 with 1 and 2 with 3.
  bool swapped = c0 < c1;
  if (swapped) { uint t = c0; c0 = c1; c1 = t; }
  uint indices = 0u;
  if (c0 != c1) for (int i = 0; i < 16; i++) indices |= (swapped ? chosen[i] ^ 1u : chosen[i]) << (2 * i);
  return uvec2(c0 | (c1 << 16), indices);
}

uvec2 alphaBlock() {
  float a0 = 0.0, a1 = 255.0;
  for (int i = 0; i < 16; i++) { a0 = max(a0, alphas[i]); a1 = min(a1, alphas[i]); }
  uint low = 0u, high = 0u;
  for (int i = 0; i < 16; i++) {
    uint index = 0u;
    if (a0 != a1) {
      // Eight values: a0, a1 and six steps between them (indices 2..7 run from a0 towards a1).
      float step = round((a0 - alphas[i]) * 7.0 / (a0 - a1));
      index = step == 0.0 ? 0u : step == 7.0 ? 1u : uint(step) + 1u;
    }
    int bit = 3 * i;
    if (bit + 3 <= 16) low |= index << bit;
    else if (bit >= 16) high |= index << (bit - 16);
    else { low |= (index & 1u) << 15; high |= index >> 1; }
  }
  return uvec2(uint(a0) | (uint(a1) << 8) | (low << 16), high);
}

void main() {
  ivec2 blockAt = ivec2(gl_FragCoord.xy) - ivec2(0, rowOffset);
  for (int i = 0; i < 16; i++) {
    // Texels past the edge of a 1 or 2 texel level repeat the last row and column.
    ivec2 at = min(blockAt * 4 + ivec2(i & 3, i >> 2), levelSize - 1);
    vec4 texel = texelFetch(source, at, level);
    // Data (a normal map) is stored as it is; only a colour was made linear by the read.
    colors[i] = round(clamp(plain ? texel.rgb : toSrgb(texel.rgb), 0.0, 1.0) * 255.0);
    alphas[i] = round(clamp(texel.a, 0.0, 1.0) * 255.0);
  }
  block = uvec4(alphaBlock(), colorBlock());
}`;

// The power of two nearest a size (in octaves), so every level of a block compressed texture stays valid.
export function blockTextureSize(size) {
  return Math.max(4, 2 ** Math.round(Math.log2(Math.max(1, size))));
}

// Level sizes WebGL accepts for a block compressed texture: the top level a multiple of four a side, the rest 1, 2 or
// a multiple of four. Power of two sizes keep every level down to 1 x 1.
export function blockLevels(width, height) {
  if (width % 4 || height % 4) return [];
  const levels = [[width, height]];
  for (;;) {
    const [w, h] = levels.at(-1);
    if (w === 1 && h === 1) break;
    const nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1);
    if (!((nw <= 2 || nw % 4 === 0) && (nh <= 2 || nh % 4 === 0))) break;
    levels.push([nw, nh]);
  }
  return levels;
}

// Splits read back BC3 blocks into levels; when every alpha block is solid white, keeps only the colour halves (BC1).
export function blockLevelData(words, levels, rowWidth) {
  // Only the blocks of each level: levels narrower than the target leave the rest of their rows unwritten.
  let opaque = true;
  for (let level = 0, row = 0; level < levels.length && opaque; level++) {
    const bw = Math.ceil(levels[level][0] / 4), bh = Math.ceil(levels[level][1] / 4);
    for (let y = 0; y < bh && opaque; y++) {
      for (let x = 0; x < bw; x++) if ((words[((row + y) * rowWidth + x) * 4] & 0xffff) !== 0xffff) { opaque = false; break; }
    }
    row += bh;
  }
  let row = 0;
  const out = levels.map(([width, height]) => {
    const bw = Math.ceil(width / 4), bh = Math.ceil(height / 4);
    const data = new Uint32Array(bw * bh * (opaque ? 2 : 4));
    if (opaque) {
      for (let y = 0; y < bh; y++) {
        const srcRow = (row + y) * rowWidth * 4;
        const dstRow = y * bw * 2;
        for (let x = 0; x < bw; x++) {
          const from = srcRow + x * 4, to = dstRow + x * 2;
          data[to] = words[from + 2];
          data[to + 1] = words[from + 3];
        }
      }
    } else {
      for (let y = 0; y < bh; y++) {
        const srcRow = (row + y) * rowWidth * 4;
        const dstRow = y * bw * 4;
        for (let x = 0; x < bw; x++) {
          const from = srcRow + x * 4, to = dstRow + x * 4;
          data[to] = words[from];
          data[to + 1] = words[from + 1];
          data[to + 2] = words[from + 2];
          data[to + 3] = words[from + 3];
        }
      }
    }
    row += bh;
    return { width, height, data: new Uint8Array(data.buffer) };
  });
  return { alpha: !opaque, levels: out };
}

export function createBlockEncoder(renderer) {
  const gl = renderer?.getContext?.();
  if (typeof WebGL2RenderingContext === 'undefined' || !(gl instanceof WebGL2RenderingContext)) return null;
  if (!renderer.extensions.has('WEBGL_compressed_texture_s3tc') || !renderer.extensions.has('WEBGL_compressed_texture_s3tc_srgb')) return null;
  const compile = (type, source) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
  };
  const vertex = compile(gl.VERTEX_SHADER, VERTEX), fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl.createProgram();
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn('Block texture encoder unavailable:', gl.getShaderInfoLog(fragment) || gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  const uniforms = Object.fromEntries(['source', 'level', 'levelSize', 'rowOffset', 'plain'].map(name => [name, gl.getUniformLocation(program, name)]));
  const vao = gl.createVertexArray();
  const framebuffer = gl.createFramebuffer();
  let fboChecked = false;
  let disposed = false;

  // Pipeline up to 6 PBO readbacks in flight at once: source & target textures are freed immediately
  // after readPixels, so only the small compressed PBOs stay in flight while the GPU stays saturated
  // and multiple fences complete per poll tick instead of serializing 15 ms timer waits per texture.
  const MAX_IN_FLIGHT = 6;
  const pending = [];
  const inFlight = [];
  let pollTimer = null;
  let resetScheduled = false;

  function scheduleStateReset() {
    if (resetScheduled) return;
    resetScheduled = true;
    queueMicrotask(() => {
      resetScheduled = false;
      if (!disposed && !gl.isContextLost()) renderer.resetState();
    });
  }

  function submitJob(job) {
    const { image, srgb, resolve, reject } = job;
    if (disposed || gl.isContextLost()) {
      reject(new Error('The block texture encoder was released.'));
      return;
    }
    const { width, height } = image;
    const levels = blockLevels(width, height);
    if (!levels.length) {
      reject(new Error('Block compressed textures need sizes in multiples of four.'));
      return;
    }
    const rowWidth = Math.ceil(width / 4);
    const rows = levels.reduce((sum, [, h]) => sum + Math.ceil(h / 4), 0);
    const fullLevels = Math.floor(Math.log2(Math.max(width, height))) + 1;
    const bytes = rowWidth * rows * 16;
    const source = gl.createTexture();
    const target = gl.createTexture();
    const buffer = gl.createBuffer();
    let srcAlive = true, tgtAlive = true, bufAlive = true;
    try {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, source);
      gl.texStorage2D(gl.TEXTURE_2D, fullLevels, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, width, height);
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

      gl.bindTexture(gl.TEXTURE_2D, target);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32UI, rowWidth, rows);
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
      if (!fboChecked) {
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          throw new Error('The block texture target is not renderable.');
        }
        fboChecked = true;
      }

      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE);
      gl.disable(gl.SCISSOR_TEST); gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.disable(gl.RASTERIZER_DISCARD);
      gl.colorMask(true, true, true, true);
      gl.depthMask(false);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, source);
      gl.bindSampler(0, null);
      gl.uniform1i(uniforms.source, 0);
      gl.uniform1i(uniforms.plain, srgb ? 0 : 1);
      let row = 0;
      for (let index = 0; index < levels.length; index++) {
        const [w, h] = levels[index];
        const bw = Math.ceil(w / 4), bh = Math.ceil(h / 4);
        gl.viewport(0, row, bw, bh);
        gl.uniform1i(uniforms.level, index);
        gl.uniform2i(uniforms.levelSize, w, h);
        gl.uniform1i(uniforms.rowOffset, row);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        row += bh;
      }
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_READ);
      gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
      gl.pixelStorei(gl.PACK_ROW_LENGTH, 0);
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.readPixels(0, 0, rowWidth, rows, gl.RGBA_INTEGER, gl.UNSIGNED_INT, 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteTexture(source); srcAlive = false;
      gl.deleteTexture(target); tgtAlive = false;
      bufAlive = false; // ownership moves to inFlight
      scheduleStateReset();
      inFlight.push({ sync, buffer, bytes, levels, rowWidth, resolve, reject });
    } catch (error) {
      if (!gl.isContextLost()) {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        if (srcAlive) gl.deleteTexture(source);
        if (tgtAlive) gl.deleteTexture(target);
        if (bufAlive) gl.deleteBuffer(buffer);
      }
      scheduleStateReset();
      reject(error);
    }
  }

  function pump() {
    while (inFlight.length < MAX_IN_FLIGHT && pending.length > 0 && !disposed) {
      submitJob(pending.shift());
    }
    if (inFlight.length > 0 && pollTimer === null) {
      pollTimer = setTimeout(pollInFlight, 1);
    }
  }

  function pollInFlight() {
    pollTimer = null;
    if (disposed || gl.isContextLost()) {
      const err = new Error('The block texture encoder was released.');
      while (inFlight.length) {
        const item = inFlight.shift();
        if (!gl.isContextLost()) { gl.deleteSync(item.sync); gl.deleteBuffer(item.buffer); }
        item.reject(err);
      }
      while (pending.length) pending.shift().reject(err);
      return;
    }
    let drained = 0;
    while (inFlight.length > 0) {
      const item = inFlight[0];
      const status = gl.clientWaitSync(item.sync, 0, 0);
      if (status === gl.TIMEOUT_EXPIRED) break;
      inFlight.shift();
      gl.deleteSync(item.sync);
      if (status === gl.WAIT_FAILED) {
        gl.deleteBuffer(item.buffer);
        item.reject(new Error('The GPU could not finish a block texture.'));
      } else {
        try {
          const words = new Uint32Array(item.bytes / 4);
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, item.buffer);
          gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, words);
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
          gl.deleteBuffer(item.buffer);
          item.resolve(blockLevelData(words, item.levels, item.rowWidth));
        } catch (error) {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
          gl.deleteBuffer(item.buffer);
          item.reject(error);
        }
      }
      drained++;
    }
    if (drained > 0) scheduleStateReset();
    pump();
  }

  /**
   * Compresses an image (width and height powers of two, at least 4) into block compressed levels.
   * @returns {Promise<{ alpha: boolean, levels: { width: number, height: number, data: Uint8Array }[] }>}
   */
  function encode(image, { srgb = true } = {}) {
    if (disposed) return Promise.reject(new Error('The block texture encoder was released.'));
    return new Promise((resolve, reject) => {
      pending.push({ image, srgb, resolve, reject });
      pump();
    });
  }

  return {
    encode,
    dispose() {
      disposed = true;
      if (pollTimer !== null) { clearTimeout(pollTimer); pollTimer = null; }
      const err = new Error('The block texture encoder was released.');
      while (inFlight.length) {
        const item = inFlight.shift();
        if (!gl.isContextLost()) { gl.deleteSync(item.sync); gl.deleteBuffer(item.buffer); }
        item.reject(err);
      }
      while (pending.length) pending.shift().reject(err);
      if (!gl.isContextLost()) {
        gl.deleteFramebuffer(framebuffer);
        gl.deleteProgram(program);
        gl.deleteVertexArray(vao);
      }
    },
  };
}
