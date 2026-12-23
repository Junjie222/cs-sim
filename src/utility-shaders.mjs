// The shaders of utility-fx.mjs: smoke marched through its volume, its composite over the frame, and the sprites.

const depthShader = `
  uniform float near, far;
  // How far in front of the camera a depth buffer value is, in metres.
  float distanceOf(float depth) {
    return depth >= 1.0 ? 1e5 : near * far / (far - depth * (far - near));
  }
`;

export const smokeVertex = `
  out vec3 vWorld;
  void main() {
    vWorld = position;
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }
`;

export const MAX_CARVES = 8;

/** One smoke at half size: its colour multiplied by how much it covers, and how far away its front is. */
export const smokeFragment = `
  precision highp sampler3D;
  uniform sampler3D volume, noise;
  uniform sampler2D worldDepth;
  uniform vec3 boxLow, boxHigh, eye, forward, center;
  uniform vec3 toSun, sunLight, skyLight, groundLight;
  uniform float front, thin, age, fineStep;
  uniform int steps, carveCount;
  uniform bool detailLight;
  uniform vec4 carveFrom[${MAX_CARVES}], carveTo[${MAX_CARVES}];
  in vec3 vWorld;
  layout(location = 0) out vec4 outColor;
  layout(location = 1) out vec4 outFront;
  ${depthShader}

  const float THICKNESS = 3.4; // how much of the light a metre of full smoke takes
  const float ALBEDO = 0.86;
  const float SPREAD = 0.05; // how much longer the steps get with every metre

  // The cloud's big shape at a point: how thick it is there by now (x), and the sun and sky that reach it.
  vec3 shapeAt(vec3 p) {
    // Read from a slightly wavy place, which hides the straight edges of the cells.
    vec4 cell = texture(volume, (p + 0.09 * sin(p.yzx * 3.1 + p.zxy * 1.7) - boxLow) / (boxHigh - boxLow));
    float here = cell.g * smoothstep(0.0, 0.14, front - cell.r * 1.25);
    for (int n = 0; n < carveCount; n++) {
      vec3 from = carveFrom[n].xyz, along = carveTo[n].xyz - from;
      float t = clamp(dot(p - from, along) / max(dot(along, along), 1e-6), 0.0, 1.0);
      here *= smoothstep(carveFrom[n].w * 0.55, carveFrom[n].w * 1.25 + 1e-4, distance(p, from + along * t));
    }
    return vec3(here, cell.b, cell.a);
  }
  // Billows: round lumps, in two sizes, that slowly roll upward and turn into each other.
  float billows(vec3 p) {
    vec3 q = (p - center) * mix(1.7, 1.0, min(front, 1.0));
    vec3 roll = vec3(sin(q.y * 0.9 + age * 0.21), -age * 0.16, cos(q.x * 0.8 + age * 0.17)) * vec3(0.18, 1.0, 0.18);
    float large = sqrt(texture(noise, (q + roll) * 0.16).r);
    float small = sqrt(texture(noise, (q + roll * 1.7) * 0.5 + 0.37).g);
    return min(1.0, (large * 0.84 + small * 0.16) * 1.55);
  }
  float carved(float shape, float lumps) {
    return smoothstep(0.0, 0.26, shape * 1.45 - (1.0 - lumps) * 1.0 - thin * (1.6 - 0.4 * lumps));
  }

  void main() {
    ivec2 pixel = ivec2(gl_FragCoord.xy);
    // Every other pixel reads the other corner of the four it stands for, so an edge in front is known on both sides.
    ivec2 texel = min(pixel * 2 + ((pixel.x + pixel.y) & 1), textureSize(worldDepth, 0) - 1);
    vec3 direction = normalize(vWorld - eye);
    float slant = max(dot(direction, forward), 1e-3);
    vec3 inverse = 1.0 / direction;
    vec3 a = (boxLow - eye) * inverse, b = (boxHigh - eye) * inverse;
    vec3 low = min(a, b), high = max(a, b);
    float start = max(max(low.x, max(low.y, low.z)), 0.02);
    float end = min(min(high.x, min(high.y, high.z)), distanceOf(texelFetch(worldDepth, texel, 0).r) / slant);
    if (end <= start) discard;

    // The steps end on shells around the eye. Four pixels that are blended into one later each have their own, a quarter of a
    // step apart, wherever they enter the smoke: together they see four times as fine and leave no pattern.
    ivec2 corner = pixel & 1;
    float jitter = 0.25 * (float((corner.x ^ corner.y) * 2 + corner.y) + 0.5);
    float grow = exp(SPREAD * fineStep), shift = (grow - 1.0) / SPREAD;
    float shell = ceil(log(1.0 + SPREAD * start) / (SPREAD * fineStep) - jitter) + jitter;
    float t = (exp(SPREAD * fineStep * shell) - 1.0) / SPREAD;
    float passed = 1.0, first = -1.0;
    vec3 light = vec3(0.0);
    for (int n = 0; n < steps && t < end; n++) {
      float next = t * grow + shift;
      vec3 p = eye + direction * t;
      vec3 shape = shapeAt(p);
      if (shape.x < 0.02) { t = next * grow + shift; continue; }
      float lumps = billows(p);
      float density = carved(shape.x, lumps);
      float stride = min(next - t, max(end - t, 0.02));
      if (density > 0.003) {
        if (first < 0.0) first = t;
        // The sun: through the cloud (baked) and past the lump in front of it.
        float sun = shape.y;
        if (detailLight && sun > 0.02) {
          vec3 beside = p + toSun * 0.45;
          sun *= exp(-2.7 * carved(shapeAt(beside).x, billows(beside)));
        } else sun *= 0.25 + 0.6 * lumps;
        float hollow = mix(0.5, 1.1, lumps);
        float up = clamp((p.y - boxLow.y) / (boxHigh.y - boxLow.y), 0.0, 1.0);
        vec3 lit = sunLight * sun * 0.95 + mix(groundLight, skyLight, 0.5 + 0.5 * up) * (0.24 + 0.76 * shape.z) * hollow;
        float taken = passed * (1.0 - exp(-THICKNESS * density * stride));
        light += lit * taken;
        passed -= taken;
        if (passed < 0.012) { passed = 0.0; break; }
      }
      t = next;
    }
    float cover = 1.0 - passed;
    if (cover < 0.004) discard;
    // Light that has gone from droplet to droplet loses most of the colour the ground gave it.
    vec3 color = light / cover * ALBEDO;
    color = mix(vec3(dot(color, vec3(0.2126, 0.7152, 0.0722))), color, 0.6);
    #if defined( TONE_MAPPING )
      color = toneMapping(color);
    #endif
    outColor = vec4(linearToOutputTexel(vec4(color, 1.0)).rgb * cover, cover);
    outFront = vec4(first * slant * cover, 0.0, 0.0, cover);
  }
`;

/**
 * A half-size smoke over the frame. Each pixel takes the nine half-size ones around it, weighted so that any four neighbours
 * count the same and the pattern in which they were marched cancels out. Those at its own depth count most, so smoke behind a
 * railing does not leak over it. The depth it writes is the smoke's front, which lets a multisampled frame keep the smooth
 * edges of what stands before it.
 */
export const compositeFragment = `
  uniform sampler2D smokeColor, smokeFront, worldDepth;
  uniform bool multisampled;
  in vec3 vWorld;
  layout(location = 0) out vec4 outColor;
  ${depthShader}
  float depthAt(ivec2 texel) { return texelFetch(worldDepth, clamp(texel, ivec2(0), textureSize(worldDepth, 0) - 1), 0).r; }

  void main() {
    ivec2 texel = ivec2(gl_FragCoord.xy);
    float own = depthAt(texel);
    // A pixel on an edge holds both sides; the far one decides how much smoke there is and the depth test does the rest.
    if (multisampled) {
      own = max(own, max(max(depthAt(texel + ivec2(1, 0)), depthAt(texel - ivec2(1, 0))), max(depthAt(texel + ivec2(0, 1)), depthAt(texel - ivec2(0, 1)))));
    }
    float here = distanceOf(own);
    ivec2 size = textureSize(smokeColor, 0);
    vec2 at = gl_FragCoord.xy * 0.5 - 1.0;
    ivec2 base = ivec2(floor(at));
    vec2 f = at - vec2(base);
    vec4 color = vec4(0.0);
    float front = 0.0, total = 0.0;
    for (int n = 0; n < 9; n++) {
      ivec2 way = ivec2(n % 3, n / 3), pixel = clamp(base + way, ivec2(0), size - 1);
      float there = distanceOf(depthAt(pixel * 2 + ((pixel.x + pixel.y) & 1)));
      float weight = (way.x == 1 ? 1.0 : way.x == 2 ? f.x : 1.0 - f.x) * (way.y == 1 ? 1.0 : way.y == 2 ? f.y : 1.0 - f.y);
      weight /= 0.03 + max(0.0, abs(there - here) / min(there, here) - 0.03);
      color += texelFetch(smokeColor, pixel, 0) * weight;
      front += texelFetch(smokeFront, pixel, 0).r * weight;
      total += weight;
    }
    color /= total;
    if (color.a < 0.004) discard;
    front = max(front / total / color.a, near * 1.01);
    gl_FragDepth = clamp((far - near * far / front) / (far - near), 0.0, 1.0);
    outColor = color;
  }
`;

/** Sprites: see SPRITE_FLOATS in utility-particles.mjs for the numbers of each. `position` is the corner and the sprite's row. */
export const spriteVertex = `
  uniform sampler2D rows;
  uniform float pixels; // how many a metre covers one metre away
  flat out vec4 vCells, vTint, vKind;
  flat out float vSize;
  out vec2 vCorner;
  out float vDistance;
  void main() {
    int row = int(position.z);
    vec4 place = texelFetch(rows, ivec2(0, row), 0);
    vCells = texelFetch(rows, ivec2(1, row), 0);
    vTint = texelFetch(rows, ivec2(2, row), 0);
    vKind = texelFetch(rows, ivec2(3, row), 0);
    float size = place.w, s = sin(vCells.w), c = cos(vCells.w);
    vec2 corner = mat2(c, s, -s, c) * position.xy * size;
    bool lying = vKind.z > 0.5;
    vec3 right = lying ? vec3(1.0, 0.0, 0.0) : vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 up = lying ? vec3(0.0, 0.0, -1.0) : vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec4 view = viewMatrix * vec4(place.xyz + right * corner.x + up * corner.y, 1.0);
    vCorner = position.xy;
    vSize = size;
    vDistance = -view.z;
    // The mip level is chosen here: neighbouring pixels of different cells must not blur into each other.
    vCells.w = clamp(log2(62.0 * max(-view.z, 0.05) / (size * pixels)), 0.0, 3.0);
    gl_Position = projectionMatrix * view;
  }
`;
export const spriteFragment = `
  uniform sampler2D atlas, worldDepth;
  uniform vec2 grid;
  uniform vec3 sunLight, skyLight;
  flat in vec4 vCells, vTint, vKind;
  flat in float vSize;
  in vec2 vCorner;
  in float vDistance;
  layout(location = 0) out vec4 outColor;
  ${depthShader}

  vec4 cellAt(float cell) {
    vec2 at = clamp(vec2(vCorner.x, -vCorner.y) * 0.5 + 0.5, 0.01, 0.99);
    return textureLod(atlas, (vec2(mod(cell, grid.x), floor(cell / grid.x)) + at) / grid, vCells.w);
  }
  vec3 onScreen(vec3 light) {
    #if defined( TONE_MAPPING )
      light = toneMapping(light);
    #endif
    return linearToOutputTexel(vec4(light, 1.0)).rgb;
  }

  void main() {
    float behind = distanceOf(texelFetch(worldDepth, ivec2(gl_FragCoord.xy), 0).r) - vDistance;
    // A sprite fades where it meets a wall and right in front of the eye. One on the floor lies on what is behind it.
    float soft = vKind.z > 0.5 ? smoothstep(-0.35, -0.1, behind) : clamp(behind / (vSize * 0.4), 0.0, 1.0);
    soft *= smoothstep(0.05, 0.6, vDistance);
    if (soft <= 0.0) discard;
    vec4 texel = mix(cellAt(vCells.x), cellAt(vCells.y), vCells.z);
    float cover = texel.a * vTint.a * soft;
    if (cover < 0.003) discard;
    if (vKind.y < 0.5) {
      outColor = vec4(texel.rgb * vTint.rgb * cover, cover * (1.0 - vKind.x));
      return;
    }
    // Lit by the map, a little brighter toward its top.
    vec3 light = sunLight * (0.45 + 0.25 * vCorner.y) + skyLight * (0.8 + 0.2 * vCorner.y);
    vec3 color = onScreen(vTint.rgb * light * mix(0.7, 1.35, min(1.0, texel.r * 2.2)));
    vec3 glow = vec3(0.0);
    // The fire inside an explosion's smoke cools from white over orange to dark red.
    if (vKind.y > 1.5) {
      float heat = texel.g * vKind.w;
      glow = vec3(1.0, 0.45, 0.13) * heat * 1.6 + vec3(0.6, 0.55, 0.4) * max(0.0, heat - 0.55);
    }
    outColor = vec4((color + glow) * cover, cover * (1.0 - vKind.x));
  }
`;

/** Being flashed: the picture seen at that moment stays in the eye while the white over it clears. */
export const whiteFragment = `
  uniform sampler2D seen;
  uniform float white, ghost;
  in vec2 vUv;
  layout(location = 0) out vec4 outColor;
  void main() {
    vec3 color = ghost > 0.0 ? texture(seen, vUv).rgb * ghost * (1.0 - white) : vec3(0.0);
    outColor = vec4(color + white, 1.0 - (1.0 - ghost) * (1.0 - white));
  }
`;

export const screenVertex = 'out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** A line of a fixed width on the screen: each point twice, with the next point and a side. */
export const ribbonVertex = `
  attribute vec3 toward;
  attribute float side, along;
  uniform vec2 screen;
  uniform float width;
  out float vAlong;
  void main() {
    vec4 here = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vec4 next = projectionMatrix * modelViewMatrix * vec4(toward, 1.0);
    vec2 way = (next.xy / max(next.w, 0.01) - here.xy / max(here.w, 0.01)) * screen;
    way = length(way) > 1e-4 ? normalize(way) : vec2(1.0, 0.0);
    here.xy += vec2(-way.y, way.x) * side * width / screen * here.w;
    vAlong = along;
    gl_Position = here;
  }
`;
export const ribbonFragment = `
  uniform vec3 color;
  in float vAlong;
  layout(location = 0) out vec4 outColor;
  void main() { outColor = linearToOutputTexel(vec4(color, 0.85 * smoothstep(0.0, 0.6, vAlong))); }
`;
