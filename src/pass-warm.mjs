import * as THREE from 'three';
import { asScreen } from './scene-target.mjs';

/**
 * Prepares full-screen passes before a frame needs them. Each pass is { scene, camera, screen, use }: `screen` says whether it
 * draws onto the screen (sRGB encoded) or into a half-float data target, as three compiles a program of its own for each, and
 * `use` puts the pass's material on a quad several passes share. Programs compile on the driver's parallel path; one draw
 * into a tiny target then finishes the work that ANGLE leaves to a program's first draw, which used to land on the first
 * frame that turned the camera, aimed or was graded.
 */
export async function warmPasses(renderer, passes, { cancelled = () => false } = {}) {
  if (!renderer.isWebGLRenderer || !renderer.compileAsync || !passes.length) return;
  const screen = asScreen(new THREE.WebGLRenderTarget(4, 4, { colorSpace: renderer.outputColorSpace, internalFormat: 'RGBA8', depthBuffer: false }));
  const data = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
  const into = (pass, action) => {
    const previous = renderer.getRenderTarget();
    const { autoClear } = renderer;
    pass.use?.();
    try {
      renderer.autoClear = false;
      renderer.setRenderTarget(pass.screen ? screen : data);
      return action(pass.scene, pass.camera);
    } finally {
      renderer.setRenderTarget(previous);
      renderer.autoClear = autoClear;
    }
  };
  try {
    await Promise.all(passes.map(pass => into(pass, (scene, camera) => renderer.compileAsync(scene, camera))));
    for (const pass of passes) {
      if (cancelled()) return;
      into(pass, (scene, camera) => renderer.render(scene, camera));
    }
  } finally {
    screen.dispose();
    data.dispose();
  }
}

/**
 * Makes the blurred copies of a reflection picture before anything that shows it is drawn. three makes them in the middle of
 * the first such draw otherwise, and then goes on counting that draw's textures from where the frame before left off: a
 * weapon with 12 textures asked for a 17th unit on a card that has 16.
 */
export function warmReflection(renderer, reflection) {
  if (!renderer.isWebGLRenderer || !renderer.compile || !reflection) return;
  const material = new THREE.MeshStandardMaterial({ envMap: reflection });
  const geometry = new THREE.PlaneGeometry();
  renderer.compile(new THREE.Mesh(geometry, material), new THREE.PerspectiveCamera(), new THREE.Scene());
  geometry.dispose();
  material.dispose();
}

/**
 * Prepares the meshes that lie hidden straight in a scene until play shows them, such as the smoke off a hot barrel in the
 * gun's own scene. A program belongs to a scene's lights, so having compiled the same material with the map does not help.
 */
export async function warmHidden(renderer, scene, camera, { cancelled = () => false } = {}) {
  const meshes = scene.children.filter(node => node.isMesh && !node.visible);
  if (!renderer.isWebGLRenderer || !renderer.compileAsync || !meshes.length) return;
  const screen = asScreen(new THREE.WebGLRenderTarget(4, 4, { colorSpace: renderer.outputColorSpace, internalFormat: 'RGBA8' }));
  const onScreen = action => {
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(screen);
    try {
      return action();
    } finally {
      renderer.setRenderTarget(previous);
    }
  };
  try {
    await Promise.all(meshes.map(mesh => onScreen(() => renderer.compileAsync(mesh, camera, scene))));
    if (cancelled()) return;
    // Only these meshes: whatever else is in the scene may still be loading.
    const others = scene.children.filter(node => node.visible && !node.isLight && !node.isCamera);
    const waiting = meshes.filter(mesh => !mesh.visible);
    for (const node of others) node.visible = false;
    for (const mesh of waiting) mesh.visible = true;
    try {
      onScreen(() => renderer.render(scene, camera));
    } finally {
      for (const node of others) node.visible = true;
      for (const mesh of waiting) mesh.visible = false;
    }
  } finally {
    screen.dispose();
  }
}
