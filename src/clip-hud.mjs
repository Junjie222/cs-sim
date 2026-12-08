// The clip HUD drawn over review playback and burned into rendered video: the speed counter, a
// movement key overlay and a caption. All draw on a 2D canvas so the preview and the export match exactly.

export const KEY_BITS = Object.freeze({ forward: 1, back: 2, left: 4, right: 8, jump: 16, crouch: 32, walk: 64 });
export const MAX_KEY_BITS = 127;

/** Bitmask of the movement keys held in a tick, from the movement input ({ forward, strafe, jump, crouch, walk }). */
export function keyBits(input) {
  if (!input) return 0;
  return (input.forward > 0 ? KEY_BITS.forward : 0) | (input.forward < 0 ? KEY_BITS.back : 0) |
    (input.strafe < 0 ? KEY_BITS.left : 0) | (input.strafe > 0 ? KEY_BITS.right : 0) |
    (input.jump ? KEY_BITS.jump : 0) | (input.crouch ? KEY_BITS.crouch : 0) | (input.walk ? KEY_BITS.walk : 0);
}

export const CAPTION_LIMIT = 60;
export const CAPTION_PLACES = Object.freeze({
  'lower-left': 'Lower left', 'lower-right': 'Lower right', 'lower-center': 'Bottom center',
  'upper-left': 'Upper left', 'upper-right': 'Upper right', center: 'Center',
});
export const CAPTION_TIMES = Object.freeze({ clip: 'Whole clip', start: 'First 3 s', end: 'Last 3 s' });
export const CAPTION_SECONDS = 3;
const CAPTION_FADE = 0.4;

/** One line of caption text: control characters and runs of spaces removed, at most CAPTION_LIMIT characters. */
export function normalizeCaption(text) {
  return String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CAPTION_LIMIT);
}

/**
 * Caption opacity at `seconds` into a clip `duration` long. A start caption shows from the first frame and
 * fades out; an end caption fades in and stays to the last frame.
 */
export function captionAlpha(seconds, duration, timing = 'clip') {
  if (!(duration > 0)) return 0;
  const window = Math.min(CAPTION_SECONDS, duration);
  const clamp01 = value => Math.min(1, Math.max(0, value));
  if (timing === 'start') return seconds > window ? 0 : clamp01((window - seconds) / CAPTION_FADE);
  if (timing === 'end') return seconds < duration - window ? 0 : clamp01((seconds - (duration - window)) / CAPTION_FADE);
  return 1;
}

export function speedColor(units) {
  return units >= 280 ? '#7dff8a' : units >= 220 ? '#ffe27a' : '#ffffff';
}

// Key caps in key-size units: [label, bit, column, row, width].
const KEY_LAYOUT = Object.freeze([
  ['W', KEY_BITS.forward, 1.1, 0, 1],
  ['A', KEY_BITS.left, 0, 1.1, 1],
  ['S', KEY_BITS.back, 1.1, 1.1, 1],
  ['D', KEY_BITS.right, 2.2, 1.1, 1],
  ['JUMP', KEY_BITS.jump, 0, 2.2, 1.55],
  ['DUCK', KEY_BITS.crouch, 1.65, 2.2, 1.55],
]);

/**
 * Draws the HUD into a width × height frame. `speed` is in units per second (or null to hide it),
 * `keys` a key bitmask (or null to hide the overlay) and `caption` { text, place, alpha } or null.
 */
export function drawClipHud(context, { speed = null, keys = null, caption = null, font = 'Verdana' }, width, height) {
  // The height of a 16:9 frame with the same area, so vertical and square clips get a readable HUD.
  const scale = Math.sqrt(width * height * 9 / 16);
  context.save();
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  if (speed !== null) {
    const size = Math.round(scale * 0.042);
    context.font = `700 ${size}px ${font}, sans-serif`;
    context.lineWidth = Math.max(2, size * 0.12);
    context.lineJoin = 'round';
    context.strokeStyle = 'rgba(0, 0, 0, 0.75)';
    context.fillStyle = speedColor(speed);
    const y = height * 0.62;
    context.strokeText(String(speed), width / 2, y);
    context.fillText(String(speed), width / 2, y);
  }
  if (keys !== null) {
    const unit = scale * 0.034;
    const left = width / 2 - 1.6 * unit;
    const top = height * 0.68;
    context.font = `700 ${Math.round(unit * 0.42)}px ${font}, sans-serif`;
    context.lineWidth = Math.max(1, unit * 0.05);
    for (const [label, bit, column, row, span] of KEY_LAYOUT) {
      const held = (keys & bit) !== 0;
      const x = left + column * unit;
      const y = top + row * unit;
      const w = span * unit;
      const radius = unit * 0.14;
      context.beginPath();
      context.roundRect(x, y, w, unit, radius);
      context.fillStyle = held ? 'rgba(255, 255, 255, 0.92)' : 'rgba(10, 12, 16, 0.42)';
      context.fill();
      context.strokeStyle = held ? 'rgba(255, 255, 255, 0.95)' : 'rgba(255, 255, 255, 0.28)';
      context.stroke();
      context.fillStyle = held ? '#101317' : 'rgba(255, 255, 255, 0.55)';
      context.fillText(label, x + w / 2, y + unit / 2 + unit * 0.02);
    }
  }
  if (caption?.text && caption.alpha > 0) drawCaption(context, caption, font, scale, width, height);
  context.restore();
}

function drawCaption(context, { text, place, alpha }, font, scale, width, height) {
  const centered = place === 'center';
  const size = Math.round(scale * (centered ? 0.072 : 0.042));
  const margin = scale * 0.05;
  const [vertical, horizontal = 'center'] = centered ? ['middle'] : place.split('-');
  context.save();
  context.globalAlpha = Math.min(1, alpha);
  context.font = `800 ${size}px ${font}, sans-serif`;
  context.textAlign = horizontal === 'left' ? 'left' : horizontal === 'right' ? 'right' : 'center';
  context.textBaseline = vertical === 'upper' ? 'top' : vertical === 'lower' ? 'alphabetic' : 'middle';
  const x = horizontal === 'left' ? margin : horizontal === 'right' ? width - margin : width / 2;
  const y = vertical === 'upper' ? margin : vertical === 'lower' ? height - margin : height / 2;
  // Long captions shrink to fit the frame rather than run off its edge.
  const room = width - margin * 2;
  const measured = context.measureText(text).width;
  if (measured > room) context.font = `800 ${Math.max(8, Math.floor(size * room / measured))}px ${font}, sans-serif`;
  context.shadowColor = 'rgba(0, 0, 0, 0.65)';
  context.shadowBlur = size * 0.3;
  context.lineJoin = 'round';
  context.lineWidth = Math.max(2, size * 0.1);
  context.strokeStyle = 'rgba(0, 0, 0, 0.7)';
  context.strokeText(text, x, y);
  context.shadowBlur = 0;
  context.fillStyle = '#ffffff';
  context.fillText(text, x, y);
  context.restore();
}
