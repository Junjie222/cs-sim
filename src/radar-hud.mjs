// The radar of the CS:GO and Valorant HUDs: the map picture around the player, the bomb sites and the players on it.

import { bombSites } from './match.mjs';
import { SOURCE_UNITS_PER_METER } from './movement.mjs';
import { onLowerLevel, radarMarks } from './radar-spotting.mjs';
import { lookupCallout } from './scaleform-hud.mjs';

const OVERVIEWS = 'assets/scaleform/overviews/';
const MAX_SOLIDS = 180;
const OTHER_LEVEL_ALPHA = 0.4;

/** Where a point is on a 512-pixel overview picture, whose scale is written for 1024 pixels. */
export function overviewPoint(overview, x, z) {
  return [(z * SOURCE_UNITS_PER_METER - overview.posX) / (overview.scale * 2), (overview.posY - x * SOURCE_UNITS_PER_METER) / (overview.scale * 2)];
}

/** The height in metres under which a map's lower picture shows, or -Infinity for a map with one level. */
export const lowerLevelBelow = overview => overview?.lower && Number.isFinite(overview.lowerMax) ? overview.lowerMax / SOURCE_UNITS_PER_METER : -Infinity;

/** The overview picture to show at a height. */
export function overviewImage(overview, code, y) {
  return onLowerLevel(y, lowerLevelBelow(overview)) ? overview.lower : overview.image ?? `${code}.png`;
}

/** `changed` runs when a picture or table has loaded and the radar has to be drawn again. */
export function createRadar({ changed }) {
  const tables = {}, loading = {};
  const images = new Map();
  let lastKey = '';

  const redraw = () => {
    lastKey = '';
    changed();
  };
  function table(name) {
    if (tables[name] === undefined) {
      tables[name] = null;
      loading[name] = fetch(`${OVERVIEWS}${name}.json`).then(response => response.ok ? response.json() : {}).catch(() => ({}))
        .then(data => { tables[name] = data ?? {}; redraw(); });
    }
    return tables[name];
  }
  function picture(file) {
    let image = images.get(file);
    if (!image) {
      images.set(file, image = new Image());
      image.onload = redraw;
      image.src = OVERVIEWS + file;
    }
    return image.complete && image.naturalWidth > 0 ? image : null;
  }

  /**
   * Draws the radar on { canvas, context, callout } when something on it moved. `csgo` is the Scaleform look, the other is
   * Valorant's; `showAll` and `spotting` decide which enemies are on it (radar-spotting.mjs). `utility` are the smokes, fires
   * and decoys that lie on the map now (radar() in utility-live.mjs).
   */
  function draw({ canvas, context, callout }, { csgo, map, code, pose, bots, sites = bombSites(map), spotting, showAll, now, utility = [] }) {
    const callouts = table('callouts');
    const overview = csgo ? table('overviews')?.[code] : null;
    const image = overview ? picture(overviewImage(overview, code, pose.y)) : null;
    const lowerBelow = lowerLevelBelow(overview);
    const lower = onLowerLevel(pose.y, lowerBelow);
    const marks = radarMarks(spotting, { now, pose, bots, showAll, lowerBelow });
    let key = `${map.id}|${csgo ? 1 : 0}|${image ? image.src : ''}|${Math.round(pose.x * 4)},${Math.round(pose.y * 2)},${Math.round(pose.z * 4)},${Math.round(pose.yaw * 40)}`;
    for (const mark of marks) {
      key += `|${mark.team}:${Math.round(mark.x * 4)},${Math.round(mark.z * 4)},${mark.height},${mark.ghost ? Math.round(mark.alpha * 10) : mark.firing ? 'f' : ''}`;
    }
    for (const { kind, x, z, firing } of utility) key += `|${kind}${Math.round(x * 4)},${Math.round(z * 4)}${firing ? 'f' : ''}`;
    if (key === lastKey) return;
    lastKey = key;
    // The map pack names its own places; callouts.json is for packs without them.
    const label = csgo ? map.placeAt?.(pose) || lookupCallout(callouts, code, pose, map.name) : map.name.toUpperCase();
    if (callout.textContent !== label) callout.textContent = label;

    const { width: w, height: h } = canvas;
    const cx = w / 2;
    const cy = h / 2;
    const scale = (w / 164) * (csgo ? 1.85 : 2.4); // pixels per metre
    const px = w / 164;
    context.clearRect(0, 0, w, h);
    context.save();
    context.beginPath();
    context.arc(cx, cy, cx - 1, 0, Math.PI * 2);
    context.clip();

    // The map turns with the player, so "up" is always forward.
    const cos = Math.cos(pose.yaw);
    const sin = Math.sin(pose.yaw);
    const toScreen = (x, z) => {
      const dx = x - pose.x;
      const dz = z - pose.z;
      return [cx + (dx * cos - dz * sin) * scale, cy + (dx * sin + dz * cos) * scale];
    };
    if (image) drawPicture(context, image, overview, pose, w, h, scale);
    else {
      if (!csgo) drawRings(context, w, h);
      drawSolids(context, map, pose, csgo, toScreen, w, h, scale);
    }
    if (csgo) drawSites(context, sites, toScreen, cx, cy, px);
    for (const effect of utility) {
      const at = toScreen(effect.x, effect.z), dim = onLowerLevel(effect.y, lowerBelow) !== lower;
      if (effect.kind !== 'decoy') drawCloud(context, effect, at, { scale, px, dim });
      // A decoy looks like a player who shoots, until one looks closer.
      else drawMark(context, { team: effect.team, alpha: 1, firing: effect.firing }, at, { csgo, cx, cy, px, dim });
    }
    for (const mark of marks) drawMark(context, mark, toScreen(mark.x, mark.z), { csgo, cx, cy, px, dim: mark.lower !== lower });
    drawPlayer(context, csgo, cx, cy, px);
    context.restore();
  }

  /** Loads what the radar of a Counter-Strike map needs, so the next draw has it. */
  async function load(code) {
    table('callouts'); table('overviews');
    await Promise.all(Object.values(loading));
    const overview = tables.overviews?.[code];
    if (!overview) return;
    const files = [overview.image ?? `${code}.png`, overview.lower].filter(Boolean);
    await Promise.all(files.map(file => { picture(file); return images.get(file).decode().catch(() => {}); }));
  }

  return { draw, load, invalidate() { lastKey = ''; } };
}

function drawPicture(context, image, overview, pose, w, h, scale) {
  const [x, y] = overviewPoint(overview, pose.x, pose.z);
  const zoom = scale * (overview.scale * 2 / SOURCE_UNITS_PER_METER);
  context.fillStyle = 'rgba(10, 14, 18, 0.82)';
  context.fillRect(0, 0, w, h);
  context.save();
  context.translate(w / 2, h / 2);
  context.rotate(pose.yaw + Math.PI / 2);
  context.scale(zoom, zoom);
  context.globalAlpha = 0.88;
  context.drawImage(image, -x, -y);
  context.restore();
}

function drawRings(context, w, h) {
  context.strokeStyle = 'rgba(236, 232, 225, 0.08)';
  context.lineWidth = 1;
  context.beginPath();
  context.arc(w / 2, h / 2, 34, 0, Math.PI * 2);
  context.arc(w / 2, h / 2, 64, 0, Math.PI * 2);
  context.moveTo(w / 2, 0); context.lineTo(w / 2, h);
  context.moveTo(0, h / 2); context.lineTo(w, h / 2);
  context.stroke();
}

// Without a picture: the solids around the player as silhouettes.
function drawSolids(context, map, pose, csgo, toScreen, w, h, scale) {
  const solids = map.nearbySolids?.(pose.x, pose.z, csgo ? 48 : 34, pose.y - 4, pose.y + 4, MAX_SOLIDS) ?? map.solids ?? [];
  context.fillStyle = csgo ? 'rgba(150, 172, 196, 0.55)' : 'rgba(130, 152, 174, 0.28)';
  for (let i = 0; i < solids.length && i < MAX_SOLIDS; i++) {
    const solid = solids[i];
    if (solid.h < 0.7) continue;
    const [x, y] = toScreen(solid.x, solid.z);
    if (x < -24 || x > w + 24 || y < -24 || y > h + 24) continue;
    const width = Math.max(2, Math.min(28, solid.w * scale));
    const depth = Math.max(2, Math.min(28, solid.d * scale));
    context.fillRect(x - width / 2, y - depth / 2, width, depth);
  }
}

// Bomb site letters stay on the rim when the site is off the radar.
function drawSites(context, sites, toScreen, cx, cy, px) {
  context.font = `700 ${Math.round(13 * px)}px 'Stratum2', Bahnschrift, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  for (const site of sites) {
    let [x, y] = toScreen(site.x, site.z);
    const distance = Math.hypot(x - cx, y - cy);
    const rim = cx - 8 * px;
    if (distance > rim) {
      x = cx + (x - cx) * (rim / distance);
      y = cy + (y - cy) * (rim / distance);
    }
    const letter = site.id.toUpperCase();
    context.fillStyle = 'rgba(0, 0, 0, 0.85)';
    context.fillText(letter, x + px, y + px);
    context.fillStyle = '#e8b93c';
    context.fillText(letter, x, y);
  }
}

// A smoke or a fire, as big as it is on the map.
function drawCloud(context, { kind, radius }, [x, y], { scale, px, dim }) {
  context.globalAlpha = dim ? OTHER_LEVEL_ALPHA : 1;
  context.fillStyle = kind === 'fire' ? 'rgba(255, 122, 40, 0.5)' : 'rgba(206, 212, 218, 0.55)';
  context.strokeStyle = kind === 'fire' ? 'rgba(255, 160, 70, 0.9)' : 'rgba(236, 240, 244, 0.8)';
  context.lineWidth = px;
  context.beginPath();
  context.arc(x, y, radius * scale, 0, Math.PI * 2);
  context.fill();
  context.stroke();
  context.globalAlpha = 1;
}

function drawMark(context, mark, [x, y], { csgo, cx, cy, px, dim }) {
  if (Math.hypot(x - cx, y - cy) > cx - 6 * px) return;
  const radius = (csgo ? 3.5 : 4) * px;
  context.globalAlpha = mark.alpha * (dim ? OTHER_LEVEL_ALPHA : 1);
  const color = mark.team === 0 ? (csgo ? '#72b8ff' : '#5ce8d2') : (csgo ? '#e84d3d' : '#ff4655');
  if (mark.ghost) {
    context.font = `700 ${Math.round(11 * px)}px 'Stratum2', Bahnschrift, sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.lineWidth = 2 * px;
    context.strokeStyle = '#0f1923';
    context.strokeText('?', x, y);
    context.fillStyle = color;
    context.fillText('?', x, y);
    context.globalAlpha = 1;
    return;
  }
  if (mark.firing) {
    context.strokeStyle = '#ffd76a';
    context.lineWidth = 1.4 * px;
    context.beginPath();
    context.arc(x, y, radius + 2.4 * px, 0, Math.PI * 2);
    context.stroke();
  }
  context.fillStyle = color;
  context.beginPath();
  if (mark.height) {
    // An arrowhead for a player on another floor: up for above, down for below.
    const tip = -mark.height * radius * 1.35;
    context.moveTo(x, y + tip);
    context.lineTo(x + radius * 1.15, y - tip * 0.6);
    context.lineTo(x - radius * 1.15, y - tip * 0.6);
    context.closePath();
  } else context.arc(x, y, radius, 0, Math.PI * 2);
  context.fill();
  context.strokeStyle = '#0f1923';
  context.lineWidth = 1.2 * px;
  context.stroke();
  context.globalAlpha = 1;
}

function drawPlayer(context, csgo, cx, cy, px) {
  context.fillStyle = csgo ? 'rgba(255, 255, 255, 0.14)' : 'rgba(236, 232, 225, 0.14)';
  context.beginPath();
  context.moveTo(cx, cy);
  context.arc(cx, cy, (csgo ? 48 : 42) * px, -Math.PI * 0.72, -Math.PI * 0.28);
  context.closePath();
  context.fill();
  context.fillStyle = '#ffffff';
  context.beginPath();
  context.moveTo(cx, cy - 6 * px);
  context.lineTo(cx + 4.5 * px, cy + 4.5 * px);
  context.lineTo(cx, cy + 2 * px);
  context.lineTo(cx - 4.5 * px, cy + 4.5 * px);
  context.closePath();
  context.fill();
}
