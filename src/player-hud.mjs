// The HUD of the running game over a recorded take: what the player saw while playing, drawn on a 2D canvas over a finished picture.
// `playerHud` works out what it shows at a moment of the take, `drawPlayerHud` draws that. Places, sizes and colours are those of the page's
// own HUD (#csgo-hud and .ih-indicators in styles.css, tactical-hud.mjs), in the pixels of a 1080 line picture.
import { noticeIconUrl } from './kill-notice.mjs';
import { HOLD_BITS, holdsAt, hudAt, SEES_ALL, shotTickBefore, WINNERS } from './hud-log.mjs';
import { createSpeedSparkline, drawSpeedSparkline, pushSpeedSparkline } from './kz-telemetry.mjs';
import { alliedBotCount } from './match.mjs';
import { SOURCE_UNITS_PER_METER } from './movement.mjs';
import { LAST_SEEN_SECONDS, SHOT_MARK_SECONDS } from './radar-spotting.mjs';

const FACE = 'Stratum2, Bahnschrift, sans-serif', MONO = "Consolas, 'Cascadia Mono', monospace", DISPLAY = "Bahnschrift, 'DIN Alternate', 'Segoe UI', sans-serif";
const PICTURES = 'assets/scaleform/';
export const BULLET = `${PICTURES}ui/bullet.svg`;
export const KILL_PIP = `${PICTURES}ui/kill_pip_default.svg`;
export const EMBLEMS = Object.freeze({ ct: `${PICTURES}hud/teamcounter/teamcounter_alivebgCT.png`, t: `${PICTURES}hud/teamcounter/teamcounter_alivebgT.png` });
const SPARK_TICKS = 96, TAKEOFF_SECONDS = 0.85, JUMP_SECONDS = 2.8, PAID_SECONDS = 2.9;
const TOKENS = Object.freeze([['eb', HOLD_BITS.edgebug], ['jb', HOLD_BITS.jumpbug], ['ej', HOLD_BITS.edgejump], ['px', HOLD_BITS.pixelSurf]]);
/** How high the CS:GO HUD's bars at the bottom are, and how far down the indicators begin. */
const BAR = 60, UNDER_MIDDLE = 44;

const unit = value => Math.min(1, Math.max(0, value));
const easeOut = share => 1 - (1 - unit(share)) ** 1.8;
const blend = (from, to, share) => from + (to - from) * share;

// ── What it shows ──

// The enemies as the radar had them: a dot while one was seen, then where that ended.
function radarPlayers(replay, tick, hud) {
  const at = Math.floor(tick), { frames, tickRate } = replay, { bots: rows = [] } = frames[at];
  const allies = alliedBotCount(frames[at]), marks = new Map(), shots = new Map(), now = tick / tickRate;
  const bots = rows.map(([x, y, z, , , health], id) => ({ id, team: id < allies ? 0 : 1, alive: health > 0, x, y, z }))
    // Without knowing what the radar showed, an enemy is not put on it.
    .filter(bot => bot.team === 0 || hud);
  const showAll = !hud || hud.seen === SEES_ALL;
  if (!showAll) {
    for (const { id, team, alive, x, y, z } of bots) {
      if (team === 0 || !alive) continue;
      if (hud.seen & 1 << id) { marks.set(id, { seen: true, seenAt: now, x, y, z }); continue; }
      const last = hud.seenTicks[id];
      if (last < 0 || at - last > LAST_SEEN_SECONDS * tickRate) continue;
      let dead = false;
      for (let i = last; i <= at && !dead; i += 4) dead = !(frames[i].bots?.[id]?.[5] > 0);
      const [seenX, seenY, seenZ] = frames[last].bots?.[id] ?? [];
      if (!dead && seenX !== undefined) marks.set(id, { seen: true, seenAt: last / tickRate, x: seenX, y: seenY, z: seenZ });
    }
  }
  for (let i = at; i >= 0 && at - i < SHOT_MARK_SECONDS * tickRate; i--) {
    frames[i].bots?.forEach((row, id) => { if (row[6] && !shots.has(id)) shots.set(id, i / tickRate); });
  }
  return { bots, spotting: { marks, shots }, showAll, now };
}

/** The held binds as the game writes them, [name, whether it shines], from holdsAt (hud-log.mjs). */
export const holdTokens = holds => holds ? TOKENS.filter(([, bit]) => holds.held & bit).map(([name, bit]) => [name, Boolean(holds.hit & bit)]) : [];

// How far down the indicators can reach, whatever happens to be on now: what is drawn below them must not jump about.
function deepestIndicator(hud, { prefs, skip, hasKeys, holds }) {
  let deepest = 0;
  for (const [on, height] of [[prefs.indShowSpeed && !skip.speed, 18.7], [prefs.indShowTakeoff && !skip.jump && hud, 13.2], [prefs.indShowSparkline, 28],
    [(prefs.indShowTech || holds) && hud, 19.8], [prefs.indShowKeys && !skip.keys && hasKeys, 76], [prefs.indShowJumpstats && !skip.jump && hud, 48]]) if (on) deepest += height + 3;
  return deepest;
}

function indicators(replay, pose, tick, hud, { prefs, skip, hasKeys, holds }) {
  if (!(pose.health === undefined || pose.health > 0)) return null;
  const age = name => hud?.[`${name}Tick`] === undefined ? Infinity : (tick - hud[`${name}Tick`]) / replay.tickRate;
  return {
    speed: prefs.indShowSpeed && !skip.speed ? Math.round(Math.hypot(pose.vx ?? 0, pose.vz ?? 0) * SOURCE_UNITS_PER_METER) : null,
    takeoff: prefs.indShowTakeoff && !skip.jump && hud?.takeoff > 0 && age('takeoff') < TAKEOFF_SECONDS ? hud.takeoff : null,
    spark: prefs.indShowSparkline ? Math.floor(tick) : null,
    tokens: prefs.indShowTech || holds ? holdTokens(holdsAt(replay, tick)) : [],
    keys: prefs.indShowKeys && !skip.keys && hasKeys ? pose.keys ?? 0 : null,
    jump: prefs.indShowJumpstats && !skip.jump && age('jump') < JUMP_SECONDS ? hud.jump : null,
  };
}

function flashes(replay, tick) {
  const { frames, tickRate } = replay, at = Math.floor(tick);
  let hurt = 0;
  for (let i = at; i > 0 && tick - i < 0.4 * tickRate; i--) {
    if (Math.ceil(frames[i].health ?? 100) < Math.ceil(frames[i - 1].health ?? 100)) { hurt = unit(1 - (tick - i) / tickRate / 0.4); break; }
  }
  const shot = shotTickBefore(replay, tick, 0.105 * tickRate);
  return { hurt, shot: shot < 0 ? 1 : blend(0.45, 1, unit((tick - shot) / tickRate / 0.105)) };
}

function csgoHud(replay, pose, tick, hud, { solo, itemFor, labelFor, iconFor, color, alpha, plain }) {
  const { weapon } = pose, item = itemFor(weapon), { hurt, shot } = flashes(replay, tick);
  const health = Math.max(0, Math.ceil(pose.health ?? 100));
  // An old take only knows the weapon in the hands.
  const carried = hud ? [hud.primary, hud.sidearm, hud.melee, hud.grenade] : [];
  const slots = carried.length ? carried.map((slot, i) => ({ slot, number: i + 1 })).filter(row => row.slot >= 0) : [{ slot: weapon, number: null }];
  const firearm = item && !item.melee && item.category !== 'Grenade';
  const winner = hud ? WINNERS[hud.winner] : null;
  const paidAge = hud?.paidTick === undefined ? Infinity : (tick - hud.paidTick) / replay.tickRate;
  return {
    color, alpha, plain, health, hurt, armor: hud ? health > 0 ? hud.armor : 0 : null,
    slots: slots.map(({ slot, number }) => ({ number, label: labelFor(slot), icon: iconFor(slot), selected: slot === weapon })),
    equip: easeOut((pose.equipAge ?? Infinity) / 0.15),
    ammo: firearm && hud ? { mag: hud.ammo, reserve: hud.reserve, low: hud.ammo <= Math.ceil(item.magazine / 4), shot,
      loading: pose.reloading ? pose.reloadAge : null } : null,
    kills: hud ? Math.min(5, hud.kills) : 0,
    money: hud && !solo ? { now: hud.money, paid: paidAge < PAID_SECONDS && hud.paid ? hud.paid : null, age: paidAge } : null,
    score: hud && !solo ? { ct: hud.ct, t: hud.t, ctAlive: hud.ctAlive, tAlive: hud.tAlive } : null,
    result: winner && !solo ? { title: winner === 'draw' ? 'Round drawn' : winner === 'ct' ? 'Counter-Terrorists win' : 'Terrorists win',
      detail: `Round ${hud.round} / ${hud.kills} eliminations` } : null,
  };
}

/**
 * What the HUD shows at `seconds` of the take. `pose` is the take's moment there (sampleReplay). Options:
 *   style          'csgo', 'indicators' or 'clean', the player's own choice
 *   csMap, solo    a Counter-Strike map shows the indicators in every style; a movement map has no score and money
 *   prefs          the settings of the indicators and the radar, by their names in settings-model.mjs
 *   skip           { speed, keys, jump }: drawn beside the HUD already, so not in it
 *   holds          true to have the held binds among the indicators whatever the settings say
 *   hasKeys        false for a take that does not know which keys were held
 *   itemFor, labelFor, iconFor   a weapon slot's data, name and picture
 *   color, alpha, plain          of the CS:GO HUD; plain without the game's pictures
 *   radar          true while the map has one
 * Null when there is nothing to show.
 */
export function playerHud(replay, pose, seconds, options) {
  const tick = Math.min(replay.frames.length - 1, Math.max(0, seconds * replay.tickRate));
  const hud = hudAt(replay, tick), { style, csMap, prefs } = options, indicated = style === 'indicators' || csMap;
  const model = {
    // Nothing of the indicators shows while the player is dead, and the room they take stays theirs.
    deepest: indicated ? deepestIndicator(hud, options) : 0,
    indicators: indicated ? indicators(replay, pose, tick, hud, options) : null,
    csgo: style === 'csgo' ? csgoHud(replay, pose, tick, hud, options) : null,
    radar: style === 'csgo' && options.radar && prefs.valShowMinimap && !options.solo ? radarPlayers(replay, tick, hud) : null,
  };
  if (model.indicators) model.replay = replay;
  return indicated || model.csgo ? model : null;
}

/** Everything that changes the picture, as text: the same text is the same picture. */
export function playerHudKey(model, pose) {
  const { indicators, csgo, radar } = model;
  return JSON.stringify([indicators, csgo, radar && [pose.x, pose.y, pose.z, pose.yaw, radar.now]]);
}

/** Room the HUD keeps to itself for the movement overlay beside it, in pixels of a frame: { below, lift } (clip-hud.mjs movementLayout). */
export function hudRoom(model, width, height) {
  const s = hudScale(width, height);
  return { below: model.deepest ? height / 2 + (UNDER_MIDDLE + model.deepest + 8) * s : 0, lift: model.csgo ? BAR * s : 0 };
}

/** Pixels per pixel of a 1080 line picture: the clip HUD's own size, but never too wide for a narrow frame. */
export const hudScale = (width, height) => Math.min(Math.sqrt(width * height * 9 / 16) / 1080, width / 900);

// ── The pictures ──

/** Loads and tints the HUD's pictures; `changed` runs when one arrives late. */
export function createHudPictures({ changed = () => {} } = {}) {
  const images = new Map(), tints = new Map();
  function get(url) {
    if (!url || typeof Image === 'undefined') return null;
    let image = images.get(url);
    if (!image) {
      images.set(url, image = new Image());
      image.onload = changed;
      image.src = url;
    }
    return image.complete && image.naturalWidth ? image : null;
  }
  return {
    get,
    load: urls => Promise.all(urls.filter(Boolean).map(url => { get(url); return images.get(url)?.decode().catch(() => {}); })),
    /** The shape of a picture in one colour, `width` × `height` pixels, the picture as large as it fits in the middle. */
    tint(url, width, height, color) {
      const image = get(url), w = Math.max(1, Math.ceil(width)), h = Math.max(1, Math.ceil(height));
      if (!image) return null;
      const key = `${url}|${w}x${h}|${color}`;
      let canvas = tints.get(key);
      if (!canvas) {
        // A few sizes at a time: the preview, the export and a still.
        if (tints.size > 120) tints.clear();
        tints.set(key, canvas = new OffscreenCanvas(w, h));
        const context = canvas.getContext('2d'), fit = Math.min(w / image.naturalWidth, h / image.naturalHeight);
        context.drawImage(image, (w - image.naturalWidth * fit) / 2, (h - image.naturalHeight * fit) / 2, image.naturalWidth * fit, image.naturalHeight * fit);
        context.globalCompositeOperation = 'source-in';
        context.fillStyle = color;
        context.fillRect(0, 0, w, h);
      }
      return canvas;
    },
  };
}

// ── Drawing ──

/** A pen in HUD pixels. Canvas shadows do not follow a scale, so they are told here. */
function penFor(context, s) {
  const shadow = (x, y, blur, color) => {
    context.shadowOffsetX = x * s; context.shadowOffsetY = y * s; context.shadowBlur = blur * s; context.shadowColor = color;
  };
  return {
    context, s, shadow,
    plainShadow: () => shadow(0, 0, 0, 'transparent'),
    /** One line of text whose line box is `line` tall and starts at `top`. Returns its width. */
    text(value, x, top, size, { color, align = 'left', face = FACE, weight = 700, line = size, spacing = 0, shadows = [[0, 1, 2, 'rgba(0, 0, 0, 0.67)']], max } = {}) {
      context.font = `${weight} ${size}px ${face}`;
      context.letterSpacing = `${spacing}px`;
      context.textAlign = 'left';
      context.textBaseline = 'alphabetic';
      const box = context.measureText(value), width = max ? Math.min(max, box.width) : box.width;
      const up = box.fontBoundingBoxAscent ?? size * 0.8, down = box.fontBoundingBoxDescent ?? size * 0.2;
      const from = align === 'right' ? x - width : align === 'center' ? x - width / 2 : x, base = top + (line - up - down) / 2 + up;
      context.fillStyle = color;
      for (const row of shadows.length ? shadows : [[0, 0, 0, 'transparent']]) { shadow(...row); context.fillText(value, from, base, max); }
      shadow(0, 0, 0, 'transparent');
      context.letterSpacing = '0px';
      return width;
    },
    width(value, size, { face = FACE, weight = 700, spacing = 0 } = {}) {
      context.font = `${weight} ${size}px ${face}`;
      context.letterSpacing = `${spacing}px`;
      const { width } = context.measureText(value);
      context.letterSpacing = '0px';
      return width;
    },
    box(x, y, w, h, fill, radius = 0) {
      context.beginPath();
      if (radius) context.roundRect(x, y, w, h, radius); else context.rect(x, y, w, h);
      context.fillStyle = fill;
      context.fill();
    },
    frame(x, y, w, h, color, radius = 0, thick = 1) {
      context.beginPath();
      context.roundRect(x + thick / 2, y + thick / 2, w - thick, h - thick, Math.max(0, radius - thick / 2));
      context.strokeStyle = color;
      context.lineWidth = thick;
      context.stroke();
    },
    /** A picture or a tinted canvas at a place in HUD pixels. */
    picture(image, x, y, w, h, mirrored = false) {
      if (!image) return;
      if (!mirrored) { context.drawImage(image, x, y, w, h); return; }
      context.save();
      context.translate(x + w, y);
      context.scale(-1, 1);
      context.drawImage(image, 0, 0, w, h);
      context.restore();
    },
  };
}

const IND_SHADOW = [[0, 1, 2, 'rgba(0, 0, 0, 0.92)'], [1, 1, 0, 'rgba(0, 0, 0, 0.72)']];
const GLOW = [[0, 0, 18, 'rgba(255, 196, 60, 0.78)'], [0, 0, 8, 'rgba(255, 228, 120, 0.95)'], [0, 1, 2, 'rgba(0, 0, 0, 0.95)']];
const CAPS = Object.freeze([['W', 1, 31, 0, 28], ['A', 4, 0, 25, 28], ['S', 2, 31, 25, 28], ['D', 8, 62, 25, 28], ['JMP', 16, 0, 50, 42], ['DUCK', 32, 48, 50, 42]]);

let sparkCanvas = null;
function sparkline(replay, tick, s) {
  const line = createSpeedSparkline(SPARK_TICKS);
  for (let i = Math.max(0, tick - SPARK_TICKS + 1); i <= tick; i++) pushSpeedSparkline(line, Math.hypot(replay.frames[i].vx, replay.frames[i].vz) * SOURCE_UNITS_PER_METER);
  // Drawn at the size it is shown in, where one of its 160 pixels is 142 / 160 of the HUD's.
  const w = Math.max(1, Math.round(142 * s)), h = Math.max(1, Math.round(24 * s));
  sparkCanvas ??= new OffscreenCanvas(w, h);
  sparkCanvas.width = w;
  sparkCanvas.height = h;
  const context = sparkCanvas.getContext('2d');
  context.scale(w / 160, h / 30);
  drawSpeedSparkline(context, line, 160, 30);
  return sparkCanvas;
}

// The held binds in a row, around `x` or from it to the right.
function drawTokens(pen, tokens, x, y, face, align = 'center') {
  const { context } = pen, options = { face, spacing: 0.36, weight: 700 }, widths = tokens.map(([name]) => pen.width(name, 18, options));
  let at = align === 'left' ? x : x - (widths.reduce((sum, width) => sum + width, 0) + 10 * (tokens.length - 1)) / 2;
  for (const [i, [name, glows]] of tokens.entries()) {
    const middle = at + widths[i] / 2;
    context.save();
    if (glows) { context.translate(middle, y + 9.9); context.scale(1.08, 1.08); context.translate(-middle, -y - 9.9); }
    pen.text(name, middle, y, 18, { ...options, align: 'center', line: 19.8, color: glows ? '#ffe478' : '#f5f5f5', shadows: glows ? GLOW : IND_SHADOW });
    context.restore();
    at += widths[i] + 10;
  }
}
/** The held binds (holdTokens) by themselves, as they look among the indicators: `x` and `y` in the frame's pixels, `s` pixels per HUD pixel. */
export function drawHolds(context, tokens, { x, y, s, align, font }) {
  context.save();
  context.scale(s, s);
  drawTokens(penFor(context, s), tokens, x / s, y / s, `${font}, sans-serif`, align);
  context.restore();
}

function drawIndicators(pen, model, replay, W, H, font) {
  const { context, s } = pen, x = W / 2, face = `${font}, sans-serif`;
  let y = H / 2 + UNDER_MIDDLE;
  const line = (value, size, options) => { pen.text(value, x, y, size, { align: 'center', face, line: size * 1.1, shadows: IND_SHADOW, ...options }); y += size * 1.1 + 3; };
  const { speed, takeoff, spark, tokens, keys, jump } = model;
  if (speed !== null) {
    line(String(speed), 17, speed < 220 ? { color: '#ff8a8a' } : speed < 280 ? { color: '#f5f5f5' }
      : { color: '#62f2a2', shadows: [[0, 0, 8, 'rgba(98, 242, 162, 0.48)'], [0, 1, 2, 'rgba(0, 0, 0, 0.92)']] });
  }
  if (takeoff !== null) line(`(${takeoff})`, 12, { color: 'rgba(245, 245, 245, 0.82)', shadows: [[0, 1, 2, 'rgba(0, 0, 0, 0.92)']] });
  if (spark !== null) {
    y += 2;
    pen.picture(sparkline(replay, spark, s), x - 71, y + 1, 142, 24);
    y += 29;
  }
  if (tokens.length) {
    drawTokens(pen, tokens, x, y, face);
    y += 22.8;
  }
  if (keys !== null) {
    y += 4;
    for (const [label, bit, left, top, width] of CAPS) {
      const on = (keys & bit) !== 0, size = width > 28 ? 8.5 : 9.5;
      if (on) pen.shadow(0, 0, 8, 'rgba(255, 255, 255, 0.35)');
      pen.box(x - 45 + left, y + top, width, 22, on ? 'rgba(255, 255, 255, 0.9)' : 'rgba(10, 12, 16, 0.42)', 4);
      pen.plainShadow();
      pen.frame(x - 45 + left, y + top, width, 22, on ? '#ffffff' : 'rgba(255, 255, 255, 0.2)', 4);
      pen.text(label, x - 45 + left + width / 2, y + top, size, { align: 'center', face: MONO, line: 22, color: on ? '#101317' : 'rgba(255, 255, 255, 0.56)', shadows: [] });
    }
    y += 75;
  }
  if (jump) {
    y += 6;
    const [headline, detail, best] = jump, head = { face: DISPLAY, spacing: 0.39 }, small = { face: MONO, weight: 600 }, shadows = [[0, 1, 2, 'rgba(0, 0, 0, 0.85)']];
    const wide = Math.max(pen.width(headline, 13, head), pen.width(detail, 9.5, small)) + 22, tall = 12 + 16 + (best ? 14 : 0) + 12;
    pen.box(x - wide / 2, y, wide, tall, 'rgba(12, 16, 22, 0.78)', 6);
    pen.frame(x - wide / 2, y, wide, tall, 'rgba(255, 255, 255, 0.14)', 6);
    pen.text(headline, x, y + 6, 13, { ...head, align: 'center', line: 15.6, color: '#7dff8a', shadows });
    if (best) {
      pen.box(x - 12, y + 22.6, 24, 13, 'rgba(245, 176, 65, 0.25)', 3);
      pen.frame(x - 12, y + 22.6, 24, 13, 'rgba(245, 176, 65, 0.65)', 3);
      pen.text('PB', x, y + 22.6, 9, { face: DISPLAY, align: 'center', line: 13, color: '#ffd47a', shadows });
    }
    pen.text(detail, x, y + tall - 17.5, 9.5, { ...small, align: 'center', line: 11.2, color: 'rgba(226, 232, 240, 0.82)', shadows });
  }
}

/** Where in a round trip of `seconds` each way a value is, 0 to 1 and back. */
const swing = (age, seconds) => { const at = age / seconds % 2; return at < 1 ? at : 2 - at; };

function drawCsgo(pen, model, radar, W, H, pictures) {
  const { context, s } = pen, { color, alpha, plain } = model;
  const shade = `rgba(3, 5, 7, ${unit(1.12 * alpha)})`, half = `rgba(5, 7, 9, ${unit(0.86 * alpha)})`, plate = `rgba(9, 15, 20, ${alpha})`;
  const fade = (x, y, w, h, right = false) => {
    const gradient = context.createLinearGradient(right ? x + w : x, 0, right ? x : x + w, 0);
    gradient.addColorStop(0, shade); gradient.addColorStop(right ? 0.48 : 0.62, half); gradient.addColorStop(1, 'rgba(5, 7, 9, 0)');
    pen.box(x, y, w, h, gradient);
  };

  if (radar) {
    const label = radar.label(), wide = Math.max(310, 78 + pen.width(label, 27));
    fade(0, 0, wide, 52);
    pen.text(label, 18, 12.5, 27, { color });
    // The shadow lies around the radar, not behind its see-through disc.
    const disc = fill => { context.beginPath(); context.arc(168, 222, 144, 0, Math.PI * 2); context.fillStyle = fill; context.fill(); };
    context.save();
    context.beginPath();
    context.rect(0, 52, 340, 340);
    context.arc(168, 222, 144, 0, Math.PI * 2, true);
    context.clip();
    pen.shadow(0, 1, 4, 'rgba(0, 0, 0, 0.47)');
    disc('#000000');
    context.restore();
    pen.plainShadow();
    disc('rgba(8, 12, 16, 0.79)');
    pen.picture(radar.draw(Math.max(1, Math.round(284 * s))), 26, 80, 284, 284);
    context.beginPath();
    context.arc(168, 222, 143, 0, Math.PI * 2);
    context.lineWidth = 2;
    context.strokeStyle = 'rgba(211, 226, 235, 0.4)';
    context.stroke();
  }

  if (model.money) {
    const { now, paid, age } = model.money;
    fade(0, 386, 300, 48);
    pen.text(`$${now}`, 68, 392, 34, { color });
    if (paid !== null) {
      const share = unit(age / PAID_SECONDS), [from, to, low, high, on, off] = share < 0.12 ? [0, 0.12, -12, 5, 0, 1] : share < 0.85 ? [0.12, 0.85, 5, 5, 1, 1] : [0.85, 1, 5, 16, 1, 0];
      const along = easeOut((share - from) / (to - from));
      context.save();
      context.globalAlpha *= blend(on, off, along);
      pen.text(`${paid > 0 ? '+' : '-'}$${Math.abs(paid)}`, 68, 434 + blend(low, high, along), 34, { color: paid > 0 ? '#96ed65' : '#ff6363' });
      context.restore();
    }
  }

  if (model.score) {
    const { ct, t, ctAlive, tAlive } = model.score, left = W / 2 - 88.5;
    pen.box(left + 50, 1, 77, 28, plate);
    pen.box(left + 50, 30, 38, 24, plate);
    pen.box(left + 89, 30, 38, 24, plate);
    // The round has no clock in this game: the sign for that.
    context.save();
    context.translate(W / 2 - 11, 9);
    context.strokeStyle = '#ffffff';
    context.lineWidth = 2.3;
    context.stroke(new Path2D('M11 6C9 3.3 8 1.5 5.8 1.5a4.5 4.5 0 0 0 0 9C10 10.5 12 1.5 16.2 1.5a4.5 4.5 0 0 1 0 9C14 10.5 13 8.7 11 6Z'));
    context.restore();
    pen.text(String(ct), left + 69, 31.5, 21, { color: '#96b6d0', align: 'center' });
    pen.text(String(t), left + 108, 31.5, 21, { color: '#dbbd78', align: 'center' });
    const near = [[0, 0, 8, '#000000'], [0, 1, 5, '#000000'], [0, 0, 3, '#000000']];
    for (const [side, x, alive] of [['ct', left, ctAlive], ['t', left + 128, tAlive]]) {
      const emblem = plain ? null : pictures.get(EMBLEMS[side]);
      if (emblem) {
        // As large as covers the box, the rest cut off.
        const by = Math.max(49 / emblem.naturalWidth, 53 / emblem.naturalHeight), w = 49 / by, h = 53 / by;
        context.drawImage(emblem, (emblem.naturalWidth - w) / 2, (emblem.naturalHeight - h) / 2, w, h, x, 1, 49, 53);
      }
      const over = context.createLinearGradient(0, 1, 0, 54);
      const [above, under] = !plain ? ['rgba(0, 0, 0, 0.2)', 'rgba(0, 0, 0, 0.47)'] : side === 'ct' ? ['rgba(91, 143, 194, 0.4)', 'rgba(26, 44, 64, 0.8)'] : ['rgba(201, 162, 74, 0.4)', 'rgba(64, 51, 15, 0.8)'];
      over.addColorStop(0, above); over.addColorStop(1, under);
      pen.box(x, 1, 49, 53, over);
      pen.frame(x, 1, 49, 53, 'rgba(255, 255, 255, 0.28)');
      pen.text(String(alive), x + 24.5, 6, 34, { color: '#ffffff', align: 'center', shadows: near });
      pen.text('ALIVE', x + 24.5, 40, 11, { color: 'rgba(255, 255, 255, 0.93)', align: 'center', spacing: 0.66, shadows: near });
    }
  }

  if (model.result) {
    const { title, detail } = model.result, wide = Math.max(pen.width(title, 34), pen.width(detail, 18)) + 96;
    pen.box(W / 2 - wide / 2, 108, wide, 96, plate);
    pen.box(W / 2 - wide / 2, 108, wide, 2, color);
    pen.text(title, W / 2, 126, 34, { color: '#ffffff', align: 'center' });
    pen.text(detail, W / 2, 170, 18, { color: '#ffffff', align: 'center' });
  }

  drawVitals(pen, model, H, fade);
  drawSlots(pen, model, W, H, pictures);

  const top = H - BAR;
  if (model.kills) {
    pen.shadow(0, 1, 4, '#000000');
    for (let i = 0; i < model.kills; i++) {
      pen.picture(pictures.get(plain ? noticeIconUrl('icon_headshot') : KILL_PIP), W - 275 - 28 * (model.kills - i), H - 43, 28, 28);
    }
    pen.plainShadow();
  }
  if (!model.ammo) return;
  const { mag, reserve, low, shot, loading } = model.ammo, ink = low ? '#ff6356' : color;
  const magWide = Math.max(64, pen.width(String(mag), 44)), spareWide = Math.max(48, pen.width(`/${reserve}`, 24)), wide = 85 + magWide + 3 + spareWide + 12 + 62 + 32;
  fade(W - wide, top, wide, BAR, true);
  context.save();
  context.globalAlpha *= shot;
  pen.text(String(mag), W - wide + 85 + magWide, top + 8, 44, { color: ink, align: 'right' });
  context.restore();
  pen.text(`/${reserve}`, W - wide + 88 + magWide, top + 25, 24, { color: ink });
  context.save();
  if (loading !== null) context.globalAlpha *= blend(1, 0.25, swing(loading, 0.4));
  const pulse = context.globalAlpha;
  pen.shadow(0, 1, 2, 'rgba(0, 0, 0, 0.73)');
  for (let i = 0; i < 5; i++) {
    context.globalAlpha = i >= mag ? pulse * 0.2 : pulse;
    const x = W - 94 + i * 10, y = top + 24;
    if (plain) { context.beginPath(); context.roundRect(x + 8, y + 2, 6, 18, [4, 4, 1, 1]); context.fillStyle = ink; context.fill(); }
    else pen.picture(pictures.tint(BULLET, 22 * s, 22 * s, ink), x, y, 22, 22);
  }
  context.restore();
  pen.plainShadow();
}

function drawVitals(pen, { health, armor, hurt, color }, H, fade) {
  const { context } = pen, top = H - BAR, parts = [[health, health <= 30 ? '#ff6356' : color, 'cross']];
  if (armor !== null) parts.push([armor, color, 'shield']);
  const widths = parts.map(([value]) => Math.max(64, pen.width(String(value), 44)));
  const wide = 16 + widths.reduce((sum, width) => sum + 25 + 9 + width + 9 + 88, 0) + 28 * (parts.length - 1) + 64;
  if (hurt > 0) pen.box(0, top, wide, BAR, `rgba(195, 54, 54, ${0.67 * hurt})`);
  fade(0, top, wide, BAR);
  let x = 16;
  for (const [i, [value, ink, sign]] of parts.entries()) {
    const y = top + 17.5;
    context.beginPath();
    const points = sign === 'cross' ? [34, 0, 66, 0, 66, 34, 100, 34, 100, 66, 66, 66, 66, 100, 34, 100, 34, 66, 0, 66, 0, 34, 34, 34] : [50, 0, 95, 14, 90, 65, 50, 100, 10, 65, 5, 14];
    for (let n = 0; n < points.length; n += 2) context.lineTo(x + points[n] / 4, y + points[n + 1] / 4);
    context.closePath();
    context.save();
    context.globalAlpha *= 0.85;
    context.fillStyle = ink;
    context.fill();
    context.restore();
    x += 34 + widths[i];
    pen.text(String(value), x, top + 8, 44, { color: ink, align: 'right' });
    x += 9;
    pen.box(x, top + 32.5, 88, 11, 'rgba(7, 16, 25, 0.6)');
    pen.box(x, top + 32.5, 0.88 * Math.min(100, value), 11, ink);
    x += 88 + 28;
  }
}

function drawSlots(pen, { slots, equip, color, alpha }, W, H, pictures) {
  const { context, s } = pen;
  let bottom = H - 92;
  for (const { number, label, icon, selected } of [...slots].reverse()) {
    const image = pictures.get(icon), wide = image ? Math.min(172, 48 * image.naturalWidth / image.naturalHeight) : 0;
    const named = selected || !image, labelWide = named ? Math.min(420, pen.width(label, 18, { spacing: -0.4 })) : 0;
    const tall = Math.max(68, 12 + (image ? 48 : 0) + (named ? 20.7 : 0)), top = bottom - tall, right = W - 31;
    context.save();
    if (selected) {
      context.globalAlpha *= blend(0.55, 1, equip);
      context.translate(blend(8, 0, equip), 0);
      const across = Math.max(238, 67 + Math.max(wide, labelWide)), gradient = context.createLinearGradient(W, 0, W - across, 0);
      gradient.addColorStop(0, `rgba(8, 10, 12, ${0.46 * alpha})`); gradient.addColorStop(1, 'rgba(8, 10, 12, 0)');
      pen.box(W - across, top, across, tall, gradient);
    }
    const inner = image ? top + (tall - 12 - 48 - (named ? 20.7 : 0)) / 2 + 6 : top;
    if (image) {
      if (selected) if (label.includes('|')) pen.shadow(0, 0, 6, color); else pen.shadow(0, 1, 4, 'rgba(0, 0, 0, 0.6)');
      pen.picture(pictures.tint(icon, wide * s, 48 * s, selected ? '#ffffff' : 'rgb(89, 89, 89)'), right - wide, inner, wide, 48, true);
      pen.plainShadow();
    }
    if (named) pen.text(label, right, image ? inner + 48 : top + (tall - 20.7) / 2, 18, { color: '#ffffff', align: 'right', line: 20.7, spacing: -0.4, max: 420 });
    if (number !== null) pen.text(String(number), W - 7, top + 6, 18, { color: '#ffffff', align: 'right' });
    context.restore();
    bottom = top - 5;
  }
}

/**
 * Draws the HUD into a width × height frame. `pictures` is createHudPictures(), `radar` { label(), draw(size) } the round picture of the map and
 * the name of the place, or null; `font` the indicators' typeface.
 */
export function drawPlayerHud(context, model, width, height, { pictures, radar = null, font = 'Verdana' }) {
  const s = hudScale(width, height), pen = penFor(context, s), W = width / s, H = height / s;
  context.save();
  context.scale(s, s);
  if (model.csgo) drawCsgo(pen, model.csgo, model.radar && radar, W, H, pictures);
  if (model.indicators) drawIndicators(pen, model.indicators, model.replay, W, H, font);
  context.restore();
}
