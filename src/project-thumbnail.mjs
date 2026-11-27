import { Vector4 } from 'three';

const width = 480;
const height = 270;

export function thumbnailTime(take, start, end, playhead) {
  if (playhead > start && playhead < end) return playhead;
  const middle = (start + end) / 2;
  let best, distance = Infinity;
  function consider(seconds) {
    const delta = Math.abs(seconds - middle);
    if (seconds >= start && seconds <= end && delta < distance) {
      best = seconds;
      distance = delta;
    }
  }
  for (const event of take.events) {
    if (['edgebug', 'jumpbug', 'bhop'].includes(event.type)) {
      const seconds = event.tick / take.tickRate;
      if (seconds >= start && seconds <= end) consider(Math.min(end, seconds + 0.1));
    }
  }
  for (let tick = Math.ceil(start * take.tickRate); tick <= Math.min(take.frames.length - 1, end * take.tickRate); tick++) {
    if (take.frames[tick].shot) consider(tick / take.tickRate);
  }
  return best ?? middle;
}

// Use the existing display framebuffer so its output transform, lighting and
// loaded map match playback. Read only a small viewport before the browser presents it.
export function captureThumbnail(renderer, draw) {
  const source = renderer.domElement;
  if (renderer.getRenderTarget() || renderer.getContext().isContextLost()) return;
  const scale = Math.min(1, source.width / width, source.height / height);
  const w = Math.floor(width * scale), h = Math.floor(height * scale);
  if (!w || !h) return;
  const viewport = renderer.getViewport(new Vector4());
  const scissor = renderer.getScissor(new Vector4());
  const tested = renderer.getScissorTest();
  const ratio = renderer.getPixelRatio();
  try {
    renderer.setViewport(0, 0, w / ratio, h / ratio);
    renderer.setScissor(0, 0, w / ratio, h / ratio);
    renderer.setScissorTest(true);
    draw({ width: w, height: h });
    if (renderer.getContext().isContextLost()) return;
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
    context.drawImage(source, 0, source.height - h, w, h, 0, 0, width, height);
    return context.getImageData(0, 0, width, height).data.buffer;
  } finally {
    renderer.setViewport(viewport);
    renderer.setScissor(scissor);
    renderer.setScissorTest(tested);
  }
}
