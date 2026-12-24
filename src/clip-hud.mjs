// The clip HUD drawn over review playback and burned into rendered video: the speed counter, a
// movement key overlay, the player's crosshair, a kill feed and a caption. All draw on a 2D canvas so the preview and the export match exactly.

import { drawCrosshair } from './crosshair.mjs';
import { NOTICE_ICON_IDS } from './notice-icons.mjs';
import { labelFont, NOTICE, NOTICE_FONT, noticeIconUrl, noticeIconWidth, noticeParts } from './kill-notice.mjs';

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

export const HUD_PLACES = Object.freeze({ middle: 'Under the middle', lower: 'Bottom', corner: 'Lower left corner' });
export const HUD_SIZES = Object.freeze([0.75, 1, 1.25, 1.5, 2]);
const SPEED_SIZE = 0.042, JUMP_SIZE = 0.022, KEY_SIZE = 0.034, KEY_COLUMNS = 3.2;

/**
 * Where the speed number, the jump line and the keys go in a frame: the middles of the two lines of text and the top left of the keys, all
 * `unit`s of `scale` large. In the middle everything hangs from a fixed height; at the bottom it stands on the margin, without gaps for
 * what is not shown.
 */
export function movementLayout({ place = 'middle', size = 1, speed, jump, keys }, scale, width, height) {
  const k = scale * size, unit = k * KEY_SIZE, extra = jump ? k * 0.018 : 0;
  if (place === 'middle') {
    const y = height * 0.62;
    return { unit, x: width / 2, align: 'center', speedY: y, jumpY: speed ? y + k * 0.039 : y, keysX: width / 2 - KEY_COLUMNS / 2 * unit,
      keysY: size === 1 && !extra ? height * 0.68 : y + (height * 0.06) * size + extra };
  }
  const margin = scale * 0.05, corner = place === 'corner';
  let bottom = height - margin;
  const at = { unit, x: corner ? margin : width / 2, align: corner ? 'left' : 'center', keysX: corner ? margin : width / 2 - KEY_COLUMNS / 2 * unit };
  if (keys) { at.keysY = bottom - KEY_COLUMNS * unit; bottom = at.keysY - k * 0.012; }
  if (jump) { at.jumpY = bottom - k * JUMP_SIZE / 2; bottom -= k * (JUMP_SIZE + 0.01); }
  at.speedY = bottom - k * SPEED_SIZE / 2;
  return at;
}

/**
 * Draws the HUD into a width × height frame. `speed` is in units per second (or null to hide it),
 * `keys` a key bitmask (or null to hide the overlay), `crosshair` the crosshair settings (or null),
 * `jump` a line about the last jump (or null), `hud` { place, size, plain } how the three movement ones are drawn,
 * `killFeed` [kill notices (kill-notice.mjs) with an `alpha`] (or null) and `caption` { text, place, alpha } or null.
 */
export function drawClipHud(context, { speed = null, keys = null, crosshair = null, killFeed = null, caption = null, jump = null, hud = {}, font = 'Verdana' }, width, height) {
  // The height of a 16:9 frame with the same area, so vertical and square clips get a readable HUD.
  const scale = Math.sqrt(width * height * 9 / 16);
  context.save();
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const k = scale * (hud.size ?? 1);
  const at = speed !== null || keys !== null || jump ? movementLayout({ ...hud, speed: speed !== null, jump: Boolean(jump), keys: keys !== null }, scale, width, height) : null;
  if (speed !== null) {
    const size = Math.round(k * SPEED_SIZE);
    context.font = `700 ${size}px ${font}, sans-serif`;
    context.lineWidth = Math.max(2, size * 0.12);
    context.lineJoin = 'round';
    context.strokeStyle = 'rgba(0, 0, 0, 0.75)';
    context.fillStyle = hud.plain ? '#ffffff' : speedColor(speed);
    context.textAlign = at.align;
    context.strokeText(String(speed), at.x, at.speedY);
    context.fillText(String(speed), at.x, at.speedY);
  }
  if (jump) {
    const size = Math.max(8, Math.round(k * JUMP_SIZE));
    context.font = `700 ${size}px ${font}, sans-serif`;
    context.lineWidth = Math.max(2, size * 0.16);
    context.lineJoin = 'round';
    context.strokeStyle = 'rgba(0, 0, 0, 0.75)';
    context.fillStyle = '#ffffff';
    context.textAlign = at.align;
    context.strokeText(jump, at.x, at.jumpY);
    context.fillText(jump, at.x, at.jumpY);
  }
  context.textAlign = 'center';
  if (keys !== null) {
    const { unit, keysX: left, keysY: top } = at;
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
  if (killFeed?.length) drawKillFeed(context, killFeed, scale / 1080, width);
  if (caption?.text && caption.alpha > 0) drawCaption(context, caption, font, scale, width, height);
  context.restore();
}

// Counter-Strike 2's death notices in the top right, oldest first (see kill-notice.mjs for the shared geometry).

const noticeImages = new Map();
function noticeImage(id) {
  const url = noticeIconUrl(id);
  if (!noticeImages.has(url)) {
    if (!url || typeof Image === 'undefined') return null;
    const image = new Image();
    image.src = url;
    noticeImages.set(url, image);
  }
  return noticeImages.get(url);
}

/** Starts decoding every kill feed icon; resolves when they can all be drawn. Await it before rendering frames. */
export function preloadNoticeIcons(ids = NOTICE_ICON_IDS) {
  return Promise.all(ids.map(id => noticeImage(id)?.decode().catch(() => {})));
}

/** Row boxes for the kill feed: [x, y, width, height] each, right-aligned from the top margin, at scale `s` (1 = 1080p). */
export function killFeedLayout(widths, s, frameWidth) {
  const [paddingTop, , paddingBottom] = NOTICE.padding;
  const rowHeight = (paddingTop + NOTICE.labelHeight + NOTICE.labelMargin[2] + paddingBottom) * s;
  const right = frameWidth - NOTICE.right * s;
  return widths.map((width, index) => [right - width, (NOTICE.top + NOTICE.gap) * s + index * (rowHeight + NOTICE.gap * s), width, rowHeight]);
}

function drawKillFeed(context, entries, s, width) {
  const [paddingTop, paddingRight, , paddingLeft] = NOTICE.padding;
  const [, labelRight, , labelLeft] = NOTICE.labelMargin;
  const [, iconRight, , iconLeft] = NOTICE.iconMargin;
  const measured = entries.map(entry => {
    const local = entry.local ?? null;
    const parts = noticeParts(entry).map(part => {
      if (part.kind === 'icon') {
        const w = noticeIconWidth(part.id) * s;
        return { ...part, w, advance: iconLeft * s + w + (part.marginRight ?? iconRight) * s };
      }
      context.font = `${local === 'killer' ? 900 : 700} ${labelFont(local) * s}px ${NOTICE_FONT}`;
      context.letterSpacing = `${(local === 'killer' ? 0.5 : 0) * s}px`;
      const natural = context.measureText(part.text).width;
      const w = Math.min(natural, NOTICE.labelMaxWidth * s);
      return { ...part, w, natural, advance: labelLeft * s + w + labelRight * s };
    });
    return { local, parts, total: (paddingLeft + paddingRight) * s + parts.reduce((sum, part) => sum + part.advance, 0) };
  });
  const rows = killFeedLayout(measured.map(row => row.total), s, width);
  context.save();
  context.textBaseline = 'middle';
  context.textAlign = 'left';
  for (const [index, entry] of entries.entries()) {
    const [x, y, w, h] = rows[index];
    const { local, parts } = measured[index];
    context.globalAlpha = Math.min(1, Math.max(0, entry.alpha ?? 1));
    context.beginPath();
    context.roundRect(x, y, w, h, NOTICE.radius * s);
    context.fillStyle = local === 'killer' ? NOTICE.colors.killer : local === 'victim' ? NOTICE.colors.victim : NOTICE.colors.background;
    context.fill();
    if (local === 'killer') {
      const inset = NOTICE.border * s / 2;
      context.beginPath();
      context.roundRect(x + inset, y + inset, w - inset * 2, h - inset * 2, Math.max(0, NOTICE.radius * s - inset));
      context.lineWidth = NOTICE.border * s;
      context.strokeStyle = NOTICE.colors.outline;
      context.stroke();
    }
    let cursor = x + paddingLeft * s;
    const contentTop = y + paddingTop * s;
    for (const part of parts) {
      if (part.kind === 'icon') {
        cursor += iconLeft * s;
        const image = noticeImage(part.id);
        // Panorama centres the 22 px margin box (24 px icon, -2 px top margin), so icons sit a pixel above the labels.
        const top = contentTop + (NOTICE.labelHeight / 2 - NOTICE.iconHeight / 2) * s + (part.lift ?? 0) * s;
        if (image?.complete && image.naturalWidth) context.drawImage(image, cursor, top, part.w, NOTICE.iconHeight * s);
        cursor += part.w + (part.marginRight ?? iconRight) * s;
        continue;
      }
      cursor += labelLeft * s;
      context.font = `${local === 'killer' ? 900 : 700} ${labelFont(local) * s}px ${NOTICE_FONT}`;
      context.letterSpacing = `${(local === 'killer' ? 0.5 : 0) * s}px`;
      context.shadowColor = NOTICE.colors.shadow;
      context.shadowOffsetX = context.shadowOffsetY = NOTICE.shadow * s;
      context.shadowBlur = NOTICE.shadow * s;
      context.fillStyle = part.kind === 'weapon' ? NOTICE.colors.weapon : NOTICE.colors[part.team === 'ct' ? 'ct' : 't'];
      const middle = contentTop + NOTICE.labelHeight / 2 * s;
      if (part.natural > part.w) context.fillText(ellipsize(context, part.text, part.w), cursor, middle);
      else context.fillText(part.text, cursor, middle);
      context.shadowColor = 'transparent';
      cursor += part.w + labelRight * s;
    }
    context.letterSpacing = '0px';
  }
  context.restore();
}

function ellipsize(context, text, room) {
  let shown = text;
  while (shown.length > 1 && context.measureText(`${shown}\u2026`).width > room) shown = shown.slice(0, -1);
  return `${shown}\u2026`;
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
