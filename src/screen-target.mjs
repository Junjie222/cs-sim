// "The screen" for passes that only draw to the screen: the canvas, or one of the frame pipeline's internal targets
// (frame-pipeline.mjs), which are flagged userData.screen. Kept free of other imports so any pass can use it.

/** True for the canvas (no target) and for the frame pipeline's screen targets. */
export const isScreenTarget = target => !target || target.userData?.screen === true;

/** True when what is being drawn now ends up on screen: passes that skip offscreen targets check this. */
export const onScreen = renderer => isScreenTarget(renderer.getRenderTarget?.() ?? null);

/**
 * The size of the screen being drawn, in pixels: what a pipeline target's viewport covers (dynamic resolution draws into
 * part of a target that keeps its size), else the canvas's drawing buffer.
 */
export function screenSize(renderer, out = { width: 0, height: 0 }) {
  const target = renderer.getRenderTarget?.() ?? null;
  if (target?.userData?.screen) {
    out.width = target.viewport?.z || target.width;
    out.height = target.viewport?.w || target.height;
  } else {
    out.width = renderer.domElement?.width ?? 1;
    out.height = renderer.domElement?.height ?? 1;
  }
  return out;
}
