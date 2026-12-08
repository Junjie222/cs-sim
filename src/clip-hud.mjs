// The clip HUD drawn over review playback and burned into rendered video: the speed counter, a
// movement key overlay, the player's crosshair, a kill feed and a caption. All draw on a 2D canvas so the preview and the export match exactly.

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
 * `keys` a key bitmask (or null to hide the overlay), `crosshair` the crosshair settings (or null),
 * `killFeed` [{ killer, weapon, victim, headshot, alpha }] (or null) and `caption` { text, place, alpha } or null.
 */
export function drawClipHud(context, { speed = null, keys = null, crosshair = null, killFeed = null, caption = null, font = 'Verdana' }, width, height) {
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
  if (crosshair) drawCrosshair(context, crosshair, width, height);
  if (killFeed?.length) drawKillFeed(context, killFeed, font, scale / 1080, width);
  if (caption?.text && caption.alpha > 0) drawCaption(context, caption, font, scale, width, height);
  context.restore();
}

/**
 * The crosshair from the HUD settings ({ color, length, thickness, gap, outline, dot } in pixels at 1080p),
 * scaled to the frame height and snapped to whole pixels like the in-game one.
 */
export function crosshairRects({ length = 0, thickness = 1, gap = 0, dot = false }, width, height) {
  const scale = height / 1080;
  const px = value => Math.max(0, Math.round(value * scale));
  const t = Math.max(1, px(thickness));
  const l = length > 0 ? Math.max(1, px(length)) : 0;
  const g = px(gap);
  const cx = Math.round(width / 2);
  const cy = Math.round(height / 2);
  const half = Math.floor(t / 2);
  const rects = [];
  if (l > 0) {
    rects.push([cx - half, cy - g - l, t, l], [cx - half, cy + g, t, l], [cx - g - l, cy - half, l, t], [cx + g, cy - half, l, t]);
  }
  if (dot) rects.push([cx - half, cy - half, t, t]);
  return rects;
}

function drawCrosshair(context, crosshair, width, height) {
  const rects = crosshairRects(crosshair, width, height);
  if (!rects.length) return;
  context.save();
  if (crosshair.outline) {
    const o = Math.max(1, Math.round(height / 1080));
    context.fillStyle = 'rgba(0, 0, 0, 0.85)';
    for (const [x, y, w, h] of rects) context.fillRect(x - o, y - o, w + o * 2, h + o * 2);
  }
  context.fillStyle = crosshair.color ?? '#00f5d4';
  for (const [x, y, w, h] of rects) context.fillRect(x, y, w, h);
  context.restore();
}

// CS-style death notices in the top right, newest last: the player's kills carry the red outline.
const KILLER_COLOR = '#eabe54';
const VICTIM_COLOR = '#b5d4ee';
const KILL_OUTLINE = '#e1352b';

/** Row boxes for the kill feed: [x, y, width, height] each, right-aligned under the top edge. */
export function killFeedLayout(widths, s, frameWidth) {
  const rowHeight = 30 * s;
  const right = frameWidth - 14 * s;
  return widths.map((width, index) => [right - width, 14 * s + index * (rowHeight + 4 * s), width, rowHeight]);
}

function drawKillFeed(context, entries, font, s, width) {
  const nameFont = `700 ${Math.round(16 * s)}px ${font}, sans-serif`;
  const weaponFont = `600 ${Math.round(13 * s)}px ${font}, sans-serif`;
  const pad = 9 * s;
  const gap = 8 * s;
  const icon = 16 * s;
  const measured = entries.map(entry => {
    context.font = nameFont;
    const killer = context.measureText(entry.killer).width;
    const victim = context.measureText(entry.victim).width;
    context.font = weaponFont;
    const weapon = context.measureText(entry.weapon).width;
    return { killer, victim, weapon, total: pad * 2 + killer + gap + weapon + (entry.headshot ? gap + icon : 0) + gap + victim };
  });
  const rows = killFeedLayout(measured.map(row => row.total), s, width);
  context.save();
  context.textBaseline = 'middle';
  context.textAlign = 'left';
  for (const [index, entry] of entries.entries()) {
    const [x, y, w, h] = rows[index];
    const size = measured[index];
    const middle = y + h / 2;
    context.globalAlpha = Math.min(1, entry.alpha ?? 1);
    context.beginPath();
    context.roundRect(x, y, w, h, 3 * s);
    context.fillStyle = 'rgba(0, 0, 0, 0.58)';
    context.fill();
    context.lineWidth = Math.max(1, 2 * s);
    context.strokeStyle = KILL_OUTLINE;
    context.stroke();
    let cursor = x + pad;
    context.font = nameFont;
    context.fillStyle = KILLER_COLOR;
    context.fillText(entry.killer, cursor, middle);
    cursor += size.killer + gap;
    context.font = weaponFont;
    context.fillStyle = '#ffffff';
    context.fillText(entry.weapon, cursor, middle);
    cursor += size.weapon + gap;
    if (entry.headshot) {
      // A head with a hole through it.
      const radius = icon * 0.42;
      context.beginPath();
      context.arc(cursor + icon / 2, middle - icon * 0.04, radius, 0, Math.PI * 2);
      context.fillStyle = '#ffffff';
      context.fill();
      context.beginPath();
      context.arc(cursor + icon * 0.62, middle - icon * 0.12, radius * 0.32, 0, Math.PI * 2);
      context.fillStyle = 'rgba(20, 20, 20, 0.95)';
      context.fill();
      cursor += icon + gap;
    }
    context.font = nameFont;
    context.fillStyle = VICTIM_COLOR;
    context.fillText(entry.victim, cursor, middle);
  }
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
