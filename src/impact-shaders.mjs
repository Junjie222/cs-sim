// The shaders of impact-fx.mjs: bullet marks, cracks in glass, bits and dust, tracers, barrel smoke.

const markTexel = `
  uniform sampler2D atlas;
  uniform vec2 grid;
  varying vec2 vUv;
  varying vec3 vData;
  // vData is (cover, tile, light). The first tile is at the top left and the picture is stored from the top.
  vec4 markTexel() {
    float tile = floor(vData.g + 0.5);
    vec2 cell = vec2(mod(tile, grid.x), floor(tile / grid.x));
    return texture2D(atlas, (cell + clamp(vec2(vUv.x, 1.0 - vUv.y), 0.01, 0.99)) / grid);
  }`;

export const markVertex = `
  varying vec2 vUv;
  varying vec3 vData;
  void main() {
    vUv = uv;
    vData = instanceColor;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }`;

// A mark is stored as how much darker or lighter it makes the wall, up to twice; the blend doubles what comes out here.
export const markFragment = `${markTexel}
  uniform float neutral;
  void main() {
    vec3 root = markTexel().rgb / neutral;
    vec3 ratio = mix(vec3(1.0), root * root, vData.r);
    if (all(lessThan(abs(ratio - 1.0), vec3(0.012)))) discard;
    gl_FragColor = vec4(linearToOutputTexel(vec4(ratio, 1.0)).rgb * 0.5, 1.0);
  }`;

// What you can see through cannot be darkened: a crack in glass is laid over it in its own colour.
export const crackFragment = `${markTexel}
  void main() {
    vec4 texel = markTexel();
    float cover = texel.a * vData.r;
    if (cover < 0.01) discard;
    gl_FragColor = vec4(pow(texel.rgb, vec3(2.2)) * vData.b, cover);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

const sheetTexel = `
  uniform sampler2D atlas;
  uniform vec2 cells;
  // Reads the picture sheet without its neighbours: never as less than 8 pixels, never past the picture's edge.
  vec4 sheetTexel(vec2 cell, float span, vec2 at) {
    vec2 across = fwidth(at) * span * 64.0;
    float lod = clamp(log2(max(max(across.x, across.y), 1e-3)), 0.0, 3.0);
    vec2 edge = vec2(0.5 * exp2(lod) / (span * 64.0));
    return textureLod(atlas, (cell + clamp(at, edge, 1.0 - edge) * span) / cells, lod);
  }
  // The colours have their cover multiplied in: taken out for the light, put back for the blend. "adds" is 0 for something
  // that covers what is behind it and 1 for light on top of it.
  vec4 finish(vec4 texel, vec3 colour, float alpha, float adds) {
    float cover = texel.a * alpha;
    vec3 light = pow(texel.rgb / max(texel.a, 1e-3), vec3(2.2)) * colour;
    #if defined( TONE_MAPPING )
      if (adds < 0.5) light = toneMapping(light);
    #endif
    light = linearToOutputTexel(vec4(light, 1.0)).rgb;
    return vec4(light * cover, cover * (1.0 - adds));
  }`;

/** The bits of up to `events` impacts. Their flight is worked out here from the age of their impact (see DEBRIS_FLOATS). */
export const bitVertex = events => `
  attribute vec4 a0, a1, a2, a3, a4, a5, a6, a7;
  uniform vec4 ages[${events / 4}];
  uniform vec4 nearA[${events}];
  uniform vec4 nearB[${events}];
  uniform float pixel;
  varying vec2 vAt;
  varying vec4 vCells;
  varying vec4 vColour;
  varying vec2 vMix;
  varying vec2 vNear;
  void main() {
    int event = int(a0.w + 0.5);
    float age = ages[event / 4][event % 4];
    float life = a2.x, t = age / life;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAt = vec2(0.0); vCells = vec4(0.0); vColour = vec4(0.0); vMix = vec2(0.0); vNear = vec2(1.0);
    if (t < 0.0 || t >= 1.0) return;
    float drag = a2.y, held = exp(-drag * age);
    bool slows = drag > 1e-4;
    float lost = slows ? (1.0 - held) / drag : age;
    vec3 way = a1.xyz * lost;
    way.y += slows ? a1.w / drag * (age - lost) : a1.w * age * age * 0.5;
    vec3 at = a0.xyz + way;
    float size = a3.x * mix(a3.y, a3.z, t / ((1.0 / a3.w - 2.0) * (1.0 - t) + 1.0));
    float fade = (a2.z > 0.0 ? min(1.0, t / a2.z) : 1.0) * (a2.w < 1.0 ? min(1.0, (1.0 - t) / (1.0 - a2.w)) : 1.0);
    float away = max(0.02, distance(at, cameraPosition));
    // A spark thinner than a pixel is drawn a pixel wide and fainter, so it does not flicker.
    float wide = max(size, pixel * away * 0.6);
    fade *= size / wide;
    vec3 place;
    if (a6.w > 0.0) {
      vec3 speed = a1.xyz * held;
      speed.y += slows ? a1.w / drag * (1.0 - held) : a1.w * age;
      float fast = length(speed);
      vec3 along = fast > 1e-4 ? speed / fast : vec3(0.0, 1.0, 0.0);
      float full = max(clamp(fast * a6.y, a6.z, a6.w), 1e-3);
      // A streak cannot reach back past where it started.
      float shown = min(full, length(way) + 0.02);
      place = at - along * shown * position.y;
      vec3 side = cross(along, cameraPosition - place);
      place += side / max(length(side), 1e-4) * wide * mix(a7.z, a7.w, position.y) * position.x;
      vAt = vec2(position.x * 0.5 + 0.5, 1.0 - position.y * shown / full);
    } else {
      float c = cos(a6.x), s = sin(a6.x);
      vec2 corner = vec2(position.x, position.y * 2.0 - 1.0);
      vec2 turned = vec2(corner.x * c - corner.y * s, corner.x * s + corner.y * c) * wide;
      place = at + vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]) * turned.x + vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]) * turned.y;
      // Dust is drawn a little nearer than it is, or the wall it comes from would cut it in half.
      place += (cameraPosition - at) / away * min(wide * 0.7, away * 0.3);
      vAt = vec2(corner.x * 0.5 + 0.5, 0.5 - corner.y * 0.5);
      if (size > 0.06) fade *= smoothstep(0.15, 0.7, away);
      // Where a wall near the impact cuts through it, it fades out over half its size instead.
      vNear = vec2(dot(nearA[event], vec4(place, 1.0)), dot(nearB[event], vec4(place, 1.0))) / (wide * 0.5);
    }
    float frame = t * (a5.w - 1.0), first = min(floor(frame), max(0.0, a5.w - 2.0));
    bool plays = a5.w > 1.5;
    vCells = vec4(a5.x + first * a5.z, a5.y, a5.z, plays ? a5.z : 0.0);
    vMix = vec2(plays ? frame - first : 0.0, a7.x);
    vColour = vec4(a4.rgb, a4.a * fade);
    gl_Position = projectionMatrix * viewMatrix * vec4(place, 1.0);
  }`;
export const bitFragment = `${sheetTexel}
  varying vec2 vAt;
  varying vec4 vCells;
  varying vec4 vColour;
  varying vec2 vMix;
  varying vec2 vNear;
  void main() {
    vec4 texel = sheetTexel(vCells.xy, vCells.z, vAt);
    if (vCells.w > 0.0) texel = mix(texel, sheetTexel(vCells.xy + vec2(vCells.w, 0.0), vCells.z, vAt), vMix.x);
    float alpha = vColour.a * clamp(min(vNear.x, vNear.y), 0.0, 1.0);
    if (texel.a * alpha < 0.004) discard;
    gl_FragColor = finish(texel, vColour.rgb, alpha, vMix.y);
  }`;

export const streakVertex = `
  attribute vec4 head, tail, tint, look;
  varying vec2 vAt;
  varying vec4 vTint;
  varying vec2 vCell;
  void main() {
    vec3 at = mix(head.xyz, tail.xyz, position.y);
    float ahead = max(0.03, -(viewMatrix * vec4(at, 1.0)).z);
    // The game keeps a tracer between two shares of the picture's width, however near or far it is.
    float share = head.w * projectionMatrix[0][0] / (2.0 * ahead);
    float wide = clamp(share, look.x, look.y) * 2.0 * ahead / projectionMatrix[0][0];
    vec3 side = cross(tail.xyz - head.xyz, cameraPosition - at);
    at += side / max(length(side), 1e-5) * wide * position.x;
    vAt = vec2(position.x * 0.5 + 0.5, 1.0 - position.y);
    vCell = look.zw;
    vTint = vec4(tint.rgb, tail.w);
    gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
  }`;
export const streakFragment = `${sheetTexel}
  varying vec2 vAt;
  varying vec4 vTint;
  varying vec2 vCell;
  void main() {
    vec4 texel = sheetTexel(vCell, 2.0, vAt);
    if (texel.a * vTint.a < 0.002) discard;
    gl_FragColor = finish(texel, vTint.rgb, vTint.a, 1.0);
  }`;

export const ropeVertex = `
  attribute vec2 rope;
  varying vec2 vRope;
  void main() {
    vRope = rope;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
// The game stretches one line of the picture over the whole rope; its grey is the middle of the range it picks from, for the
// two ropes it lays over each other.
export const ropeFragment = `${sheetTexel}
  uniform vec2 cell;
  varying vec2 vRope;
  void main() {
    vec4 texel = sheetTexel(cell, 2.0, vec2(vRope.x * 0.5 + 0.5, 0.06));
    gl_FragColor = finish(texel, vec3(0.105), vRope.y, 1.0);
  }`;
