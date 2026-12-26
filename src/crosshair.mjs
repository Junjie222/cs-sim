// The crosshair: its settings, its geometry and its share codes. The live crosshair, the settings preview and the exported HUD
// all take their sizes from here, so they agree.
//
// Two kinds of settings exist. The app's own have sizes in pixels: CSS pixels live, pixels at 1080p in a render, with the gap
// measured from the centre. Settings from a Counter-Strike code also carry `screenHeight`: their sizes are pixels at that
// height and scale with the picture, and the gap starts at the edge of the middle bar, as the game draws it.

import { decodeCrosshairCode, encodeCrosshairCode, findCrosshairCode } from './crosshair-code.mjs';
import { gapOfSetting, pixelsOfUnits, settingOfGap, unitsOfPixels } from './crosshair-units.mjs';

/** The game's style numbers. `shape` is what is drawn here, `moves` what opens the crosshair. */
export const CROSSHAIR_STYLES = Object.freeze([
  { label: 'Dynamic cross (CS2)', shape: 'cross', moves: 'all' },
  { label: 'Dynamic circle', shape: 'circle', moves: 'all' },
  { label: 'Dynamic cross', shape: 'cross', moves: 'all' },
  { label: 'Static circle', shape: 'circle', moves: 'none' },
  { label: 'Static cross', shape: 'cross', moves: 'none' },
  { label: 'Static cross, opens on shots', shape: 'cross', moves: 'shots' },
  { label: 'Dot only', shape: 'dot', moves: 'none' },
  { label: 'Dynamic quadrant', shape: 'cross', moves: 'all', approximate: true },
  { label: 'Static square', shape: 'cross', moves: 'none', approximate: true },
  { label: 'Static quadrant', shape: 'cross', moves: 'none', approximate: true },
].map((style, id) => Object.freeze({ id, ...style })));

const DYNAMIC = 2;
const STATIC = 4;
const HEX = /^#[0-9a-f]{6}$/i;
const MAX_SPREAD = 10;
const MAX_BLOOM = 0.12; // of the picture's height
const CODE_HEIGHT = 1080;
const CS_COLORS = [[250, 50, 50], [50, 250, 50], [250, 250, 50], [50, 50, 250], [50, 250, 250]];

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const finite = (value, fallback) => Number.isFinite(value) ? value : fallback;
const hex = (...parts) => `#${parts.map(part => part.toString(16).padStart(2, '0')).join('')}`;
const rgb = color => [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16));

/** Saved or preset settings with every field valid. Fields a plain crosshair never had stay out of it. */
export function normalizeCrosshair(value, fallback = {}) {
  const source = { ...fallback, ...(value && typeof value === 'object' ? value : {}) };
  const style = CROSSHAIR_STYLES[source.style] ? source.style : undefined;
  const result = {
    ...source,
    color: HEX.test(source.color ?? '') ? source.color : fallback.color ?? '#00f5d4',
    length: clamp(finite(source.length, 4), 0, 255), thickness: clamp(finite(source.thickness, 2), 0, 32), gap: clamp(finite(source.gap, 3), -3840, 3840),
    outline: Boolean(source.outline), dot: Boolean(source.dot),
    dynamic: style === undefined ? Boolean(source.dynamic) : CROSSHAIR_STYLES[style].moves === 'all',
  };
  if (style === undefined) delete result.style;
  if (Number.isFinite(source.alpha)) result.alpha = clamp(Math.round(source.alpha), 0, 255); else delete result.alpha;
  if (Number.isFinite(source.outlineThickness)) result.outlineThickness = clamp(source.outlineThickness, 0.5, 3); else delete result.outlineThickness;
  if (Number.isFinite(source.screenHeight)) result.screenHeight = clamp(Math.round(source.screenHeight), 240, 65535); else delete result.screenHeight;
  if (source.tStyle) result.tStyle = true; else delete result.tStyle;
  if (!source.code || findCrosshairCode(source.code) !== source.code) delete result.code;
  if (!source.cs || typeof source.cs !== 'object') delete result.cs;
  return result;
}

/** Settings changed by hand. They no longer are the imported code, but keep what the code said about the rest. */
export function editCrosshair(config, change) {
  const { code: _code, ...rest } = config;
  // A half outline is a choice of the code; setting the outline here means a whole one.
  if (change.outline !== undefined && rest.cs) rest.cs = { ...rest.cs, outlineMode: Number(change.outline) };
  return normalizeCrosshair({ ...rest, ...change });
}

export const crosshairStyle = config => CROSSHAIR_STYLES[config.style ?? (config.dynamic ? DYNAMIC : STATIC)];

/** Whether anything of this crosshair is drawn. */
export function crosshairVisible(config) {
  const { shape } = crosshairStyle(config);
  return shape !== 'cross' || config.length > 0 || Boolean(config.dot);
}

/**
 * How far a moving crosshair opens, in the settings' own pixels. `sinceShot` is in seconds. `bloom` is how far the gun's real
 * error reaches (CS2 guns, gunplay.mjs); a dynamic crosshair then shows that, shots included.
 */
export function crosshairSpread(config, { speed = 0, grounded = true, sinceShot = Infinity, bloom } = {}) {
  const { moves } = crosshairStyle(config);
  if (moves === 'none') return 0;
  if (moves === 'all' && bloom !== undefined) return Math.min((config.screenHeight ?? CODE_HEIGHT) * MAX_BLOOM, config.cs?.dynamicSpreadLimit || Infinity, bloom);
  const moving = moves === 'all' ? speed * 0.9 + (grounded ? 0 : 4) : 0;
  // Settings from before styles only opened while moving.
  const kick = config.style === undefined || !(sinceShot < 0.25) ? 0 : 5 * (1 - sinceShot / 0.25);
  return Math.min(MAX_SPREAD, config.cs?.dynamicSpreadLimit ?? MAX_SPREAD, moving + kick);
}

/**
 * Sizes in whole pixels of the picture: `bar` thick, `length` long, arms starting `before` the centre (top and left) and `after`
 * it (bottom and right), with the bars' own edge `half` before it. `scale` is picture pixels per setting pixel.
 */
export function crosshairSizes(config, scale, spread = 0) {
  const px = value => Math.round(value * scale);
  const bar = Math.max(1, px(config.thickness ?? 1));
  const length = config.length > 0 ? Math.max(1, px(config.length)) : 0;
  const half = Math.floor(bar / 2);
  const game = Number.isFinite(config.screenHeight);
  const gap = game ? px(config.gap + spread) : Math.max(0, px((config.gap ?? 0) + spread));
  return { bar, length, half, gap, before: game ? gap + half : gap, after: game ? gap + bar - half : gap,
    outline: config.outline ? Math.max(1, Math.round((config.outlineThickness ?? 1) * scale)) : 0 };
}

/** Picture pixels per setting pixel for a render `height` pixels high. */
export const renderScale = (config, height) => height / (config.screenHeight ?? CODE_HEIGHT);

/** The crosshair in a width × height render as [x, y, w, h] rectangles, snapped to whole pixels and opened by `spread` (crosshairSpread). */
export function crosshairRects(config, width, height, spread = 0) {
  const { bar, length, half, before, after } = crosshairSizes(config, renderScale(config, height), spread);
  const cx = Math.round(width / 2);
  const cy = Math.round(height / 2);
  const { shape } = crosshairStyle(config);
  const rects = [];
  if (length > 0 && shape === 'cross') {
    if (!config.tStyle) rects.push([cx - half, cy - before - length, bar, length]);
    rects.push([cx - half, cy + after, bar, length], [cx - before - length, cy - half, length, bar], [cx + after, cy - half, length, bar]);
  }
  if (config.dot || shape === 'dot') rects.push([cx - half, cy - half, bar, bar]);
  return rects;
}

/** The colours to draw with, as CSS. */
export function crosshairColors(config) {
  const alpha = (config.alpha ?? 255) / 255;
  const paint = (color, opacity) => opacity >= 1 ? color : `rgba(${rgb(color).join(', ')}, ${Math.round(opacity * 1000) / 1000})`;
  const outline = config.cs?.outlineColor;
  return { fill: paint(config.color ?? '#00f5d4', alpha),
    outline: outline ? paint(outline, (config.cs.outlineAlpha ?? 255) / 255) : `rgba(0, 0, 0, ${Math.round(alpha * 850) / 1000})`,
    halfOutline: config.cs?.outlineMode === 2 };
}

/** Draws the crosshair over a width × height render, opened by `spread` (crosshairSpread). */
export function drawCrosshair(context, config, width, height, spread = 0) {
  const rects = crosshairRects(config, width, height, spread);
  const { bar, gap, outline } = crosshairSizes(config, renderScale(config, height), spread);
  const circle = crosshairStyle(config).shape === 'circle';
  if (!rects.length && !circle) return;
  const colors = crosshairColors(config);
  context.save();
  if (outline) {
    context.fillStyle = colors.outline;
    // Around the bars only, like the live crosshair, so a see-through crosshair is not darkened by its own outline.
    for (const [x, y, w, h] of rects) {
      if (colors.halfOutline) {
        context.fillRect(x - outline, y - outline, w, outline);
        context.fillRect(x - outline, y, outline, h - outline);
        continue;
      }
      context.fillRect(x - outline, y - outline, w + outline * 2, outline);
      context.fillRect(x - outline, y + h, w + outline * 2, outline);
      context.fillRect(x - outline, y, outline, h);
      context.fillRect(x + w, y, outline, h);
    }
  }
  if (circle) {
    const radius = Math.max(0, gap) + bar / 2;
    const ring = (at, line, color) => {
      context.beginPath();
      context.arc(Math.round(width / 2), Math.round(height / 2), at, 0, Math.PI * 2);
      context.lineWidth = line;
      context.strokeStyle = color;
      context.stroke();
    };
    if (outline) {
      ring(radius + (bar + outline) / 2, outline, colors.outline);
      if (radius > (bar + outline) / 2) ring(radius - (bar + outline) / 2, outline, colors.outline);
    }
    ring(radius, bar, colors.fill);
  }
  context.fillStyle = colors.fill;
  for (const [x, y, w, h] of rects) context.fillRect(x, y, w, h);
  context.restore();
}

/**
 * Puts the crosshair on its page element (.crosshair or .ch-preview). `stageHeight` is the picture's height in CSS pixels, used
 * by settings that scale with it, and `pixelRatio` the screen's, so their bars land on whole screen pixels.
 */
export function styleCrosshair(target, config, { spread = 0, stageHeight = CODE_HEIGHT, pixelRatio = 1 } = {}) {
  const set = (name, value) => { if (value === null) target.style.removeProperty(name); else target.style.setProperty(name, value); };
  const { shape } = crosshairStyle(config);
  const colors = crosshairColors(config);
  const game = Number.isFinite(config.screenHeight);
  if (game) {
    const { bar, length, half, before, after, gap, outline } = crosshairSizes(config, stageHeight * pixelRatio / config.screenHeight, spread);
    const px = value => `${value / pixelRatio}px`;
    set('--ch-len', px(length));
    set('--ch-thick', px(bar));
    set('--ch-half', px(-half));
    set('--ch-gap', px(before));
    set('--ch-gap-after', px(after));
    set('--ch-ring', px(Math.max(0, gap)));
    set('--ch-outline', px(outline));
  } else {
    set('--ch-len', `${config.length}px`);
    set('--ch-thick', `${config.thickness}px`);
    set('--ch-half', null);
    set('--ch-gap', `${Math.round(config.gap + spread)}px`);
    set('--ch-gap-after', null);
    set('--ch-ring', `${Math.max(0, Math.round(config.gap + spread))}px`);
    set('--ch-outline', config.outline ? `${config.outlineThickness ?? 1}px` : '0px');
  }
  set('--ch-color', colors.fill);
  set('--ch-outline-color', colors.outline);
  target.classList.toggle('ch-half-outline', Boolean(config.outline) && colors.halfOutline);
  for (const part of target.children) {
    const arm = part.className.slice(3);
    part.hidden = arm === 'dot' ? !(config.dot || shape === 'dot') : arm === 'ring' ? shape !== 'circle'
      : shape !== 'cross' || config.length <= 0 || (arm === 'top' && Boolean(config.tStyle));
  }
}

/** The settings a share code stands for. Throws an Error with a message for the player. */
export function crosshairFromCode(text) {
  const raw = decodeCrosshairCode(text);
  const code = findCrosshairCode(text);
  if (raw.format === 'legacy-v1') {
    const [red, green, blue] = CS_COLORS[raw.color] ?? [raw.red, raw.green, raw.blue];
    return normalizeCrosshair({
      code, screenHeight: CODE_HEIGHT, color: hex(red, green, blue), alpha: raw.alphaEnabled ? raw.alpha : 255,
      length: pixelsOfUnits(raw.length), thickness: Math.max(1, pixelsOfUnits(raw.thickness)),
      gap: gapOfSetting(raw.gap), outline: raw.outlineEnabled && raw.outline > 0, outlineThickness: raw.outline || 1,
      dot: raw.centerDotEnabled, tStyle: raw.tStyleEnabled, style: raw.style === 1 || raw.style === 4 ? STATIC : raw.style === 5 ? 5 : DYNAMIC,
      cs: { followRecoil: raw.followRecoil, splitDistance: raw.splitDistance, innerSplitAlpha: raw.innerSplitAlpha,
        outerSplitAlpha: raw.outerSplitAlpha, splitSizeRatio: raw.splitSizeRatio },
    });
  }
  const { followRecoil, splitDistance, innerSplitAlpha, outerSplitAlpha, splitSizeRatio, dynamicSpreadLimit, outlineMode } = raw;
  return normalizeCrosshair({
    code, screenHeight: raw.screenHeight, color: hex(raw.red, raw.green, raw.blue), alpha: raw.alpha, length: raw.length, thickness: raw.thickness,
    gap: raw.gap, outline: outlineMode > 0, dot: raw.centerDotEnabled, tStyle: raw.tStyleEnabled, style: raw.style,
    cs: { followRecoil, splitDistance, innerSplitAlpha, outerSplitAlpha, splitSizeRatio, dynamicSpreadLimit, outlineMode,
      ...(raw.format === 'cs2-v1' && { outlineColor: hex(raw.outlineRed, raw.outlineGreen, raw.outlineBlue), outlineAlpha: raw.outlineAlpha,
        scopeDotScale: raw.scopeDotScale, scopeDotUseCrosshairColor: raw.scopeDotUseCrosshairColor }) },
  });
}

/**
 * The share code for a crosshair: `game` 'cs2' or 'csgo' (CS2 no longer takes CSGO- codes). An imported code that was not
 * changed comes back as it was. `stageHeight` is the picture height the app's own pixel settings are seen at.
 */
export function crosshairToCode(config, { game = 'cs2', stageHeight = CODE_HEIGHT } = {}) {
  const legacy = game === 'csgo';
  const oldContainer = Boolean(config.code?.startsWith('CSGO-'));
  if (config.code && legacy === oldContainer && (!legacy || decodeCrosshairCode(config.code).format === 'legacy-v1')) return config.code;
  const [red, green, blue] = rgb(config.color);
  const screenHeight = config.screenHeight ?? clamp(Math.round(stageHeight), 240, 65535);
  const thickness = Math.max(1, Math.round(config.thickness));
  const gap = Number.isFinite(config.screenHeight) ? config.gap : config.gap - Math.floor(thickness / 2);
  const cs = config.cs ?? {};
  const shared = { red, green, blue, alpha: config.alpha ?? 255, centerDotEnabled: Boolean(config.dot), tStyleEnabled: Boolean(config.tStyle),
    followRecoil: Boolean(cs.followRecoil), innerSplitAlpha: cs.innerSplitAlpha ?? 1, splitSizeRatio: cs.splitSizeRatio ?? 0.3 };
  const { id, moves, shape } = crosshairStyle(config);
  if (!legacy) {
    const [outlineRed, outlineGreen, outlineBlue] = rgb(cs.outlineColor ?? '#000000');
    return encodeCrosshairCode({ format: 'cs2-v1', ...shared, style: id, screenHeight, length: Math.round(config.length), thickness, gap,
      outlineMode: config.outline ? cs.outlineMode || 1 : 0, outlineRed, outlineGreen, outlineBlue, outlineAlpha: cs.outlineAlpha ?? 255,
      dynamicSpreadLimit: cs.dynamicSpreadLimit ?? 255, splitDistance: cs.splitDistance ?? 7, outerSplitAlpha: Math.max(0.3, cs.outerSplitAlpha ?? 0.5),
      scopeDotScale: cs.scopeDotScale ?? 1, scopeDotUseCrosshairColor: Boolean(cs.scopeDotUseCrosshairColor) });
  }
  return encodeCrosshairCode({ format: 'legacy-v1', ...shared, length: shape === 'dot' ? 0 : unitsOfPixels(config.length, screenHeight),
    thickness: unitsOfPixels(thickness, screenHeight),
    gap: settingOfGap(gap, screenHeight), centerDotEnabled: shared.centerDotEnabled || shape === 'dot',
    outlineEnabled: Boolean(config.outline), outline: config.outlineThickness ?? 1, color: 5, alphaEnabled: true, deployedWeaponGapEnabled: false,
    fixedCrosshairGap: 3, splitDistance: Math.min(7, cs.splitDistance ?? 7), outerSplitAlpha: cs.outerSplitAlpha ?? 0.5,
    style: moves === 'shots' ? 5 : moves === 'all' ? 2 : 4 });
}
