import * as THREE from 'three';

// Depth of field for the replay editor's look. The world is drawn into the frame's own multisampled surface like any other
// frame (`source`, frame-pipeline.mjs worldSource); over its resolved color and depth a
// single-pass bokeh gather blurs each pixel by its circle of confusion: |1 - focus / distance| times the
// largest blur, so the blur depends on how far a surface is from the focus plane relative to the focus
// distance. A focus of 0 focuses on whatever is at the centre of the frame. The viewmodel draws later and
// stays sharp.
//
// A look with an f-stop (look-focus.mjs) blurs as a lens does instead: by the difference in dioptres, one over the distance, times
// what the lens and its aperture make of it (`lens.perDioptre`, in pixels of a 1080-pixel-tall frame). `lens` also carries the shape of the bokeh and the focus aids.
import { LENS_MAX_RADIUS } from './look-focus.mjs';

export const DOF_TAP_LIMIT = 160;
// The largest blur radius at full strength, in pixels of a 1080-pixel-tall frame.
export const DOF_MAX_RADIUS = 22;

/** Circle of confusion as a fraction of the largest blur, for a surface `distance` meters away. */
export function circleOfConfusion(distance, focus) {
  if (!(distance > 0) || !(focus > 0)) return 0;
  return Math.min(1, Math.abs(1 - focus / distance));
}

const fragmentShader = `
  #include <packing>
  uniform sampler2D worldColor, worldDepth;
  uniform vec2 cameraRange, pixelSize;
  // The size the world was drawn at, and one over its texture's size, which can be larger (dynamic resolution).
  uniform vec2 worldSize, worldTexel;
  uniform float maxRadius, focus, radiusStep;
  // Pixels of blur per dioptre, 0 for the simple blur; the number of blades (0 is round); how oval; the extra light of highlights.
  uniform float perDioptre, blades, squeeze, glow;
  // What the editor shows over the picture: 1 near and far in colour, 2 the sharp edges.
  uniform int aid;
  varying vec2 screenUv;

  vec2 worldUv(vec2 uv) { return clamp(uv * worldSize, vec2(0.5), worldSize - 0.5) * worldTexel; }
  float distanceAt(vec2 uv) {
    return -perspectiveDepthToViewZ(texture2D(worldDepth, worldUv(uv)).r, cameraRange.x, cameraRange.y);
  }

  float blurSize(float distance, float focusDistance) {
    if (perDioptre > 0.0) return min(maxRadius, perDioptre * abs(1.0 / focusDistance - 1.0 / distance));
    return min(1.0, abs(1.0 - focusDistance / distance)) * maxRadius;
  }
  // How far a tap is out in the shape of the aperture: a tap on the flat side of a blade is at its edge sooner.
  float shapeRadius(float radius, float angle) {
    if (blades < 2.5) return radius;
    float side = 6.2831853 / blades;
    return radius * cos(mod(angle + 0.35, side) - side * 0.5) / cos(side * 0.5);
  }
  float lumaAt(vec2 uv) { return dot(texture2D(worldColor, worldUv(uv)).rgb, vec3(0.2126, 0.7152, 0.0722)); }

  void main() {
    // Autofocus reads five points around the centre of the frame.
    float focusDistance = focus;
    if (focusDistance <= 0.0) {
      vec2 spread = vec2(0.012 * pixelSize.x / pixelSize.y, 0.012);
      focusDistance = (distanceAt(vec2(0.5)) + distanceAt(vec2(0.5) + spread) + distanceAt(vec2(0.5) - spread) +
        distanceAt(vec2(0.5) + vec2(spread.x, -spread.y)) + distanceAt(vec2(0.5) + vec2(-spread.x, spread.y))) / 5.0;
    }
    focusDistance = max(focusDistance, 0.3);

    float centerDistance = distanceAt(screenUv);
    float centerSize = blurSize(centerDistance, focusDistance);
    vec4 center = texture2D(worldColor, worldUv(screenUv));
    vec3 color = sRGBTransferEOTF(center).rgb;
    float total = 1.0;
    float radius = 0.5;
    float angle = 0.0;
    for (int tap = 0; tap < ${DOF_TAP_LIMIT}; tap++) {
      if (radius >= maxRadius) break;
      vec2 uv = screenUv + vec2(cos(angle) / squeeze, sin(angle)) * pixelSize * radius;
      float edge = shapeRadius(radius, angle);
      angle += 2.39996323;
      radius += radiusStep / radius;
      if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) continue;
      float sampleDistance = distanceAt(uv);
      float sampleSize = blurSize(sampleDistance, focusDistance);
      // A sharp background never bleeds over a blurred subject in front of it.
      if (sampleDistance > centerDistance) sampleSize = min(sampleSize, centerSize * 2.0);
      vec3 sampleColor = sRGBTransferEOTF(texture2D(worldColor, worldUv(uv))).rgb;
      // Lights out of focus keep the strength the picture clipped away, so they read as discs.
      if (glow > 0.0) sampleColor *= 1.0 + glow * 7.0 * smoothstep(0.55, 1.0, dot(sampleColor, vec3(0.3333))) * min(1.0, sampleSize * 0.25);
      float coverage = smoothstep(edge - 0.5, edge + 0.5, sampleSize);
      color += mix(color / total, sampleColor, coverage);
      total += 1.0;
    }
    gl_FragColor = sRGBTransferOETF(vec4(min(color / total, vec3(1.0)), center.a));
    if (aid == 1) {
      // Red is nearer than the focus, blue is behind it; what is sharp stays as it is.
      float out_ = smoothstep(1.0, 6.0, centerSize);
      vec3 side = centerDistance < focusDistance ? vec3(1.0, 0.25, 0.15) : vec3(0.2, 0.45, 1.0);
      float grey = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
      gl_FragColor.rgb = mix(gl_FragColor.rgb, side * (0.25 + grey), out_ * 0.6);
    } else if (aid == 2) {
      float edgeLight = abs(lumaAt(screenUv + vec2(pixelSize.x, 0.0)) - lumaAt(screenUv - vec2(pixelSize.x, 0.0))) +
        abs(lumaAt(screenUv + vec2(0.0, pixelSize.y)) - lumaAt(screenUv - vec2(0.0, pixelSize.y)));
      gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.25, 1.0, 0.35), smoothstep(0.05, 0.16, edgeLight) * (1.0 - smoothstep(0.8, 1.8, centerSize)));
    }
  }
`;

export function createDepthOfFieldPass() {
  const scene = new THREE.Scene();
  scene.name = 'DepthOfFieldPost';
  const screenCamera = new THREE.Camera();
  const material = new THREE.ShaderMaterial({
    uniforms: {
      worldColor: { value: null },
      worldDepth: { value: null },
      cameraRange: { value: new THREE.Vector2() },
      pixelSize: { value: new THREE.Vector2() },
      worldSize: { value: new THREE.Vector2(1, 1) },
      worldTexel: { value: new THREE.Vector2(1, 1) },
      maxRadius: { value: 0 },
      radiusStep: { value: 2 },
      focus: { value: 0 },
      perDioptre: { value: 0 },
      blades: { value: 0 },
      squeeze: { value: 1 },
      glow: { value: 0 },
      aid: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    vertexShader: 'varying vec2 screenUv; void main() { screenUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);

  /**
   * Draws `world` through `camera` with depth of field into the bound target. `amount` is 0-1 and `focus` meters (0 is
   * autofocus). `source` lends the surface the world is drawn into and resolves it (frame-pipeline.mjs worldSource).
   * `afterWorld(renderer)` runs while that surface is still bound. `lens` is { perDioptre, blades, squeeze, glow, aid }, all optional.
   */
  function renderWorld(renderer, world, camera, amount, focus, source, afterWorld, lens = null) {
    const destination = renderer.getRenderTarget();
    const { autoClear } = renderer;
    try {
      source.bind(renderer);
      renderer.render(world, camera);
      afterWorld?.(renderer);
      const image = source.resolve(renderer);
      renderer.setRenderTarget(destination);
      filter(renderer, camera, image, amount, focus, lens);
    } finally {
      renderer.autoClear = autoClear;
      renderer.setRenderTarget(destination);
    }
  }

  /** Draws `image` (scene-target.mjs, with its depth) with depth of field into the target that is bound now. */
  function filter(renderer, camera, image, amount, focus, lens = null) {
    const { autoClear } = renderer;
    const uniforms = material.uniforms;
    try {
      const { width, height } = image;
      uniforms.worldColor.value = image.texture;
      uniforms.worldDepth.value = image.depthTexture;
      uniforms.worldSize.value.set(width, height);
      uniforms.worldTexel.value.set(1 / image.targetWidth, 1 / image.targetHeight);
      uniforms.pixelSize.value.set(1 / width, 1 / height);
      uniforms.cameraRange.value.set(camera.near, camera.far);
      uniforms.perDioptre.value = (lens?.perDioptre ?? 0) * height / 1080;
      uniforms.blades.value = lens?.blades ?? 0;
      uniforms.squeeze.value = lens?.squeeze || 1;
      uniforms.glow.value = lens?.glow ?? 0;
      uniforms.aid.value = lens?.aid ?? 0;
      const widest = lens?.perDioptre > 0 ? LENS_MAX_RADIUS : Math.max(0, amount) * DOF_MAX_RADIUS;
      uniforms.maxRadius.value = widest * height / 1080;
      // Taps spread with the resolution, so a 4K render takes the same number of taps and blurs as far as the preview.
      uniforms.radiusStep.value = (lens?.perDioptre > 0 ? 2.9 : 2) * (height / 1080) ** 2;
      uniforms.focus.value = Math.max(0, focus);
      // The quad covers the frame, so the world's depth stays as it is.
      renderer.autoClear = false;
      renderer.render(scene, screenCamera);
    } finally {
      renderer.autoClear = autoClear;
      // The surface can be freed or resized before the next use: hold none of its textures here.
      uniforms.worldColor.value = null;
      uniforms.worldDepth.value = null;
    }
  }

  return { renderWorld, filter, dispose() {
    quad.geometry.dispose();
    material.dispose();
  } };
}
