import { NoColorSpace, RepeatWrapping, SRGBColorSpace, TextureLoader } from 'three';
import { gpuBytes } from './asset-textures.mjs';

// Runtime finish (paint kit) library for the skin menu.
//
// This module does not touch the CS2 files. It reads the manifest emitted by
// `tools/cs2/map-finish-textures.py` / `tools/cs2/extract-finish-textures.py`
// (by default `build/finishes/kits.json` plus the decoded PNG manifest at
// `build/finishes/textures/manifest.json`) and returns the usable finishes
// grouped by app armory slot.
//
// Canonical manifest shape (schemaVersion 2):
//
// {
//   "schemaVersion": 2,
//   "generatedAt": "2026-12-14T07:15:19+00:00",
//   "slots": {
//     "0": [
//       {
//         "id": "836",
//         "name": "Aztec",
//         "kitName": "cu_ak47_aztec",
//         "weapon": "weapon_ak47",
//         "swatchUrl": "textures/836-cu_ak47_aztec/swatch.png",
//         "previewUrl": "textures/836-cu_ak47_aztec/preview.png",
//         "colorUrl": "textures/836-cu_ak47_aztec/color.png",
//         "normalUrl": "textures/836-cu_ak47_aztec/normal.png"
//       }
//     ]
//   }
// }
//
// `name` (or `displayName` / `label`) is the display label, `kitName` the
// stable paint-kit token and `id` the kit id. Explicit display labels win over
// a token in `name` / `kitName` / report rows. `normalUrl` may be null;
// `swatchUrl` may be omitted and falls back to `colorUrl`; `previewUrl` comes
// from the manifest `previewUrl`/`preview` fields or the swatches report
// preview and falls back to `swatchUrl`. A flat
// `{ "<kitId>": { ...same fields..., "slot": 0 } }`
// map is also accepted (or give `weapon` and let the slot table map it), as is
// the older compact kits.json shape (`name`, `weapon`, `files`)
// when a decoded texture manifest is present. URLs may be absolute or relative
// to weaponsDir. `.vtex`/`.vmat` source paths are ignored: they are game
// files, not decodes. `swatches-report.json` from make-finish-swatches.py is
// read when present so the menu gets the 96 px swatch and 256 px preview
// instead of the atlas.
//
// `decodeFinish()` uses three's TextureLoader and returns textures ready for
// `applyWeaponFinish()`. The textures are cached and owned by this module;
// `releaseFinishTextures(inUse)` frees the ones no weapon uses beyond a few
// recent spares, and `disposeFinishTextures()` frees them all.

export const FINISH_MANIFEST_VERSION = 2;

const KITS_MANIFEST = 'kits.json';
const FALLBACK_MANIFEST = 'manifest.json';
const TEXTURE_MANIFEST = 'textures/manifest.json';
const SWATCHES_REPORT = 'swatches-report.json';

// Stable app slots. Keep in step with src/prepared-catalog.cjs; a kit may carry
// its own `slot`, which always wins over this table.
const WEAPON_SLOTS = Object.freeze({
  weapon_ak47: 0,
  weapon_glock: 1,
  weapon_knife_karambit: 12,
  weapon_p250: 32,
  weapon_knife_m9_bayonet: 33,
  weapon_knife_m9: 33,
  weapon_knife_t: 34,
  weapon_knife_default_t: 34,
  weapon_knife: 34,
  weapon_knife_ct: 35,
  weapon_knife_default_ct: 35,
  weapon_knife_butterfly: 36,
  weapon_awp: 43,
  weapon_deagle: 44,
  weapon_usp_silencer: 45,
  weapon_fiveseven: 46,
  weapon_tec9: 47,
  weapon_cz75a: 48,
  weapon_hkp2000: 49,
  weapon_revolver: 50,
  weapon_m4a1: 51,
  weapon_m4a1_silencer: 52,
  weapon_galilar: 53,
  weapon_famas: 54,
  weapon_sg556: 55,
  weapon_aug: 56,
  weapon_ssg08: 57,
  weapon_g3sg1: 58,
  weapon_scar20: 59,
  weapon_mp9: 60,
  weapon_mac10: 61,
  weapon_mp7: 62,
  weapon_mp5sd: 63,
  weapon_ump45: 64,
  weapon_p90: 65,
  weapon_bizon: 66,
  weapon_nova: 67,
  weapon_xm1014: 68,
  weapon_sawedoff: 69,
  weapon_mag7: 70,
  weapon_elite: 71,
  weapon_m249: 72,
  weapon_negev: 73,
  weapon_knife_bayonet: 74,
  weapon_knife_flip: 75,
  weapon_knife_gut: 76,
  weapon_knife_tactical: 77,
  weapon_knife_falchion: 78,
  weapon_knife_bowie: 79,
  weapon_knife_survival_bowie: 79,
  weapon_knife_push: 80,
  weapon_knife_ursus: 81,
  weapon_knife_navaja: 82,
  weapon_knife_gypsy_jackknife: 82,
  weapon_knife_stiletto: 83,
  weapon_knife_widowmaker: 84,
  weapon_knife_talon: 84,
  weapon_knife_css: 85,
  weapon_knife_cord: 86,
  weapon_knife_canis: 87,
  weapon_knife_outdoor: 88,
  weapon_knife_skeleton: 89,
  weapon_knife_kukri: 90,
});

const EMPTY_FINISHES = Object.freeze([]);
let activeLibrary = null;
let textureGeneration = 0;
const textureCache = new Map();
const textureLoader = new TextureLoader();

const MANIFEST_KEYS = new Set([
  'schemaVersion', 'schema', 'generatedAt', 'generated', 'source', 'counts', 'slots',
  'finishes', 'kits', 'results', 'entries', 'downloads', 'errors', 'selection',
  'weapon', 'slot', 'vpk', 'depot', 'chunkFileList', 'kitsJson', 'kitsSha256',
]);

/** App armory slot for a CS2 weapon entity (`weapon_ak47` -> 0), or null. */
export function finishSlotForWeapon(weapon) {
  if (typeof weapon !== 'string') return null;
  return WEAPON_SLOTS[weapon.trim().toLowerCase()] ?? null;
}

function integerSlot(value) {
  if (typeof value === 'number') return Number.isInteger(value) && value >= 0 ? value : null;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return Number(value);
  return null;
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function firstString(...values) {
  for (const value of values) {
    const text = nonEmpty(value);
    if (text) return text;
  }
  return null;
}

function isWindowsPath(value) {
  return /^[a-z]:[\\/]/i.test(value) || /^\\\\/.test(value);
}

function hasScheme(value) {
  return /^[a-z][a-z0-9+.-]*:/i.test(value);
}

function fileUrlFor(value) {
  let path = String(value).replace(/\\/g, '/');
  const encode = segment => encodeURI(segment).replace(/#/g, '%23').replace(/\?/g, '%3F');
  if (path.startsWith('//')) return `file:${encode(path)}`;
  if (/^[a-z]:\//i.test(path)) return `file:///${encode(path)}`;
  return `file://${encode(path.startsWith('/') ? path : `/${path}`)}`;
}

function cwdUrl() {
  return new URL(fileUrlFor(globalThis.process?.cwd?.() ?? '/'));
}

function asUrl(value, relativeTo) {
  const text = String(value);
  if (isWindowsPath(text)) return new URL(fileUrlFor(text));
  if (hasScheme(text)) return new URL(text);
  return new URL(text.replace(/\\/g, '/'), relativeTo ?? cwdUrl());
}

function directoryUrl(value, relativeTo) {
  const url = asUrl(value, relativeTo);
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url;
}

function looksLikeManifest(value) {
  return /\.json(?:[?#].*)?$/i.test(String(value));
}

function isSourceTexture(value) {
  return /\.(?:vtex|vtex_c|vmat|vmat_c|vcompmat|vcompmat_c)(?:[?#].*)?$/i.test(value);
}

function resolveAssetUrl(value, baseUrl) {
  const raw = nonEmpty(value);
  if (!raw || isSourceTexture(raw)) return null;
  if (/^(?:data|blob):/i.test(raw)) return raw;
  if (isWindowsPath(raw)) return fileUrlFor(raw);
  if (/^file:/i.test(raw)) return raw.replace(/\\/g, '/');
  if (hasScheme(raw)) return raw;
  try {
    return new URL(raw.replace(/\\/g, '/'), baseUrl).href;
  } catch {
    return null;
  }
}

// A texture slot can be a URL string, a decoded `{ url|png|path }` record, or an
// array of both (the extractor writes `[{ vtex, png }]`). Depot inputs are skipped.
function textureLeaf(value) {
  if (typeof value === 'string') return nonEmpty(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = textureLeaf(item);
      if (found) return found;
    }
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  for (const key of ['url', 'png', 'path', 'file', 'src', 'texture']) {
    const found = nonEmpty(value[key]);
    if (found) return found;
  }
  return null;
}

function firstTexture(...values) {
  for (const value of values) {
    const found = textureLeaf(value);
    if (found && !isSourceTexture(found)) return found;
  }
  return null;
}

function humanizeLocalization(value) {
  return value
    .replace(/^#?PaintKit[_:]?/i, '')
    .replace(/[_:]+/g, ' ')
    .replace(/\b\w/g, letter => letter.toUpperCase())
    .trim();
}

function internalTokens(entry, rows, fallback) {
  const tokens = new Set();
  const add = value => {
    const text = nonEmpty(value);
    if (text) tokens.add(text.toLowerCase());
  };
  // Internal paint-kit tokens are lowercase snake/kebab identifiers (`cu_ak47_aztec`).
  // A friendly label such as `Aztec` is not a token even when it doubles as the kitName fallback.
  const tokenLike = value => /^[a-z0-9]+(?:[_-][a-z0-9]+)*$/.test(value);
  if (tokenLike(nonEmpty(fallback) ?? '')) add(fallback);
  for (const source of [entry, ...rows]) {
    if (!source || typeof source !== 'object') continue;
    for (const key of [
      'kitName', 'kit', 'paintKit', 'paint_kit', 'id', 'kitIndex', 'kit_index',
      'kitId', 'key',
    ]) add(source[key]);
  }
  const entryName = nonEmpty(entry?.name);
  if (entryName && tokenLike(entryName)) add(entryName);
  // Texture-extractor and swatch-report rows carry the internal paint-kit token in `name`.
  for (const row of rows) add(row?.name);
  return tokens;
}

// A manifest record may hold the internal paint-kit token (`cu_ak47_aztec`) in `name`
// while `displayName` / `label` / a friendly `name` / a `display` localisation key carries
// the label a player should see. Prefer those explicit labels and leave tokens as the last
// resort; report rows are only consulted for labels and token fallbacks, never to replace an
// explicit manifest label.
function displayName(entry, fallback, ...rows) {
  const tokens = internalTokens(entry, rows, fallback);
  const deferred = [];
  const accept = value => {
    const text = nonEmpty(value);
    if (!text) return null;
    if (tokens.has(text.toLowerCase())) {
      deferred.push(text);
      return null;
    }
    return text;
  };
  const fromSource = source => {
    if (!source || typeof source !== 'object') return null;
    for (const key of ['displayName', 'display_name', 'label', 'name', 'title', 'localizedName']) {
      const text = accept(source[key]);
      if (text) return text;
    }
    const localized = accept(source.localized?.name);
    if (localized) return localized;
    const display = nonEmpty(source.display);
    if (display) {
      if (display.startsWith('#')) {
        const humanized = humanizeLocalization(display);
        if (humanized && !tokens.has(humanized.toLowerCase())) return humanized;
        if (humanized) deferred.push(humanized);
      } else {
        const text = accept(display);
        if (text) return text;
      }
    }
    return null;
  };

  for (const source of [entry, ...rows]) {
    const text = fromSource(source);
    if (text) return text;
  }
  for (const value of [entry?.preview?.name, ...deferred]) {
    const text = nonEmpty(value);
    if (text) return text;
  }
  for (const row of rows) {
    const text = nonEmpty(row?.name);
    if (text) return text;
  }
  return nonEmpty(fallback) ?? nonEmpty(entry?.name) ?? null;
}

function kitNameFor(entry, fallback) {
  return firstString(entry?.kitName, entry?.kit, entry?.paintKit, entry?.paint_kit, entry?.name, fallback);
}

function idFor(entry, fallback) {
  return firstString(entry?.id, entry?.kitIndex, entry?.kit_index, entry?.kitId, entry?.key, fallback);
}

function textureIndex(textureManifest) {
  const index = new Map();
  const rows = Array.isArray(textureManifest?.results)
    ? textureManifest.results
    : Array.isArray(textureManifest?.kits)
      ? textureManifest.kits
      : [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    for (const key of [row.kitIndex, row.kit_index, row.id, row.name]) {
      const text = nonEmpty(key);
      if (text && !index.has(text)) index.set(text, row);
    }
  }
  return index;
}

function swatchIndex(report) {
  const index = new Map();
  const rows = Array.isArray(report?.kits)
    ? report.kits
    : Array.isArray(report?.results)
      ? report.results
      : [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    for (const key of [row.kitId, row.kitIndex, row.kit_index, row.id, row.name]) {
      const text = nonEmpty(key);
      if (text && !index.has(text)) index.set(text, row);
    }
  }
  return index;
}

// `swatches-report.json` stores paths relative to the app root (`assets/finishes/...`), not
// relative to the manifest directory. Recover that root from the report's own paths so the
// same code works for `build/finishes`, `build/finishes/textures` and a served asset folder.
function reportRootUrl(baseUrl, report) {
  const pathname = decodeURIComponent(baseUrl.pathname).replace(/\\/g, '/');
  for (const value of [report?.textures, report?.out, 'build/finishes/textures', 'build/finishes', 'assets/finishes']) {
    const relative = String(value ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!relative || !pathname.endsWith(`/${relative}/`)) continue;
    return new URL('../'.repeat(relative.split('/').length), baseUrl);
  }
  return baseUrl;
}

function looksLikeFinish(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) &&
    ['id', 'kitIndex', 'kitName', 'name', 'colorUrl', 'color', 'textures', 'files', 'weapon']
      .some(key => key in value);
}

function entryRows(root) {
  const rows = [];
  const push = (entry, key, slotHint) => {
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) rows.push({ entry, key, slotHint });
  };
  const pushGroup = (value, slotHint) => {
    if (Array.isArray(value)) {
      for (const entry of value) push(entry, null, slotHint);
    } else if (value && typeof value === 'object') {
      if (Array.isArray(value.finishes)) {
        for (const entry of value.finishes) push(entry, null, value.slot ?? slotHint);
      } else if (looksLikeFinish(value)) {
        push(value, null, value.slot ?? slotHint);
      } else {
        for (const [id, entry] of Object.entries(value)) push(entry, id, slotHint);
      }
    }
  };

  if (root?.slots && typeof root.slots === 'object') {
    if (Array.isArray(root.slots)) {
      for (const group of root.slots) pushGroup(group, group?.slot ?? null);
    } else {
      for (const [slot, list] of Object.entries(root.slots)) pushGroup(list, slot);
    }
  }

  // Top-level slot arrays (`{ "0": [...] }`). A plain finish object under a numeric key is
  // left alone because the compact kits.json is a kit-id -> finish map.
  for (const [slot, value] of Object.entries(root ?? {})) {
    if (!/^\d+$/.test(slot) || !value || typeof value !== 'object') continue;
    if (Array.isArray(value) || Array.isArray(value.finishes)) pushGroup(value, slot);
  }

  for (const key of ['finishes', 'kits', 'entries', 'results']) {
    const list = root?.[key];
    if (Array.isArray(list)) {
      for (const entry of list) push(entry, null, null);
    } else if (list && typeof list === 'object' && key !== 'results') {
      for (const [id, entry] of Object.entries(list)) push(entry, id, null);
    }
  }

  if (!rows.length && root && typeof root === 'object') {
    if (['name', 'files', 'textures', 'weapon', 'kitName'].some(key => key in root)) {
      push(root, null, null);
    } else {
      for (const [key, entry] of Object.entries(root)) {
        if (!MANIFEST_KEYS.has(key)) push(entry, key, null);
      }
    }
  }
  return rows;
}

function nodeFileSystem() {
  try {
    return globalThis.process?.getBuiltinModule?.('node:fs/promises') ?? null;
  } catch {
    return null;
  }
}

async function readJson(url, readText, label) {
  let text;
  if (typeof readText === 'function') {
    text = await readText(url.href);
    if (text == null) {
      const missing = new Error(`${label} not found: ${url.href}`);
      missing.status = 404;
      throw missing;
    }
  } else if (url.protocol === 'file:' && nodeFileSystem()) {
    // Node tests and desktop tooling can read a file URL directly. The browser
    // bundle never calls process.getBuiltinModule, so it falls through to fetch.
    try {
      text = await nodeFileSystem().readFile(url, 'utf8');
    } catch (error) {
      const missing = new Error(`${label} not found: ${url.href}: ${error.message}`);
      missing.status = error.code === 'ENOENT' ? 404 : 500;
      throw missing;
    }
  } else {
    if (typeof fetch !== 'function') throw new Error(`No fetch implementation available to read ${label}.`);
    const response = await fetch(url.href);
    if (!response.ok) {
      const error = new Error(`${label} returned HTTP ${response.status}: ${url.href}`);
      error.status = response.status;
      throw error;
    }
    text = await response.text();
  }
  try {
    return JSON.parse(String(text).replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${url.href}: ${error.message}`);
  }
}

function manifestObjects(value) {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value.replace(/^\uFEFF/, ''));
    } catch (error) {
      throw new Error(`The finish manifest string is not valid JSON: ${error.message}`);
    }
  }
  return value;
}

function slotArray(value) {
  if (Array.isArray(value)) return value.map(integerSlot).filter(slot => slot != null);
  const one = integerSlot(value);
  return one == null ? [] : [one];
}

function slotsForEntry(entry, slotHint, fallbackWeapon) {
  const explicit = slotArray(entry?.slot ?? entry?.slots ?? slotHint);
  if (explicit.length) return explicit;
  const weapon = entry?.weapon ?? entry?.weaponEntity ?? entry?.entity ?? fallbackWeapon;
  const mapped = finishSlotForWeapon(weapon);
  return mapped == null ? slotArray(weapon) : [mapped];
}

/**
 * Loads the finish library for the skin menu.
 *
 * @param {{
 *   weaponsDir: string,
 *   manifest?: object | string,
 *   manifestUrl?: string,
 *   textureManifest?: object | string,
 *   textureManifestUrl?: string,
 *   readText?: (url: string) => Promise<string | null>,
 * }} options
 *   `weaponsDir` is a directory path/URL containing `kits.json` and the decoded
 *   texture tree (or a direct `kits.json`/`manifest.json` path). `manifest`
 *   injects an already-parsed object (used by tests); `readText` injects a
 *   loader. Relative texture URLs resolve against `weaponsDir`.
 * @returns {Promise<{
 *   slots: Record<string, readonly object[]>,
 *   get: (slot: number | string) => readonly object[],
 *   finishesFor: (slot: number | string) => readonly object[],
 *   slotCount: number,
 *   finishCount: number,
 *   skipped: number,
 *   warnings: readonly string[],
 *   manifest: object,
 * }>}
 */
export async function loadFinishLibrary({
  weaponsDir,
  manifest,
  manifestUrl,
  textureManifest,
  textureManifestUrl,
  readText,
} = {}) {
  if (!weaponsDir && !manifestUrl && manifest == null) {
    throw new TypeError('loadFinishLibrary requires weaponsDir (or an explicit manifest/manifestUrl).');
  }

  let baseUrl;
  let kitsUrl;
  if (manifestUrl) {
    kitsUrl = asUrl(manifestUrl, weaponsDir ? directoryUrl(weaponsDir) : cwdUrl());
    baseUrl = new URL('.', kitsUrl);
  } else if (weaponsDir && looksLikeManifest(weaponsDir)) {
    kitsUrl = asUrl(weaponsDir);
    baseUrl = new URL('.', kitsUrl);
  } else if (weaponsDir) {
    baseUrl = directoryUrl(weaponsDir);
    kitsUrl = new URL(KITS_MANIFEST, baseUrl);
  } else {
    baseUrl = cwdUrl();
    kitsUrl = null;
  }

  let root = manifestObjects(manifest);
  if (root == null) {
    try {
      root = await readJson(kitsUrl, readText, 'Finish manifest');
    } catch (error) {
      // Packaged libraries live at manifest.json while source workspaces use kits.json.
      // A missing kits.json can arrive as a 404 or, for a custom protocol, a network failure.
      if (manifestUrl) throw error;
      root = await readJson(new URL(FALLBACK_MANIFEST, baseUrl), readText, 'Finish manifest');
    }
  }
  if (!root || typeof root !== 'object') throw new Error('The finish manifest does not contain an object.');

  let textures = manifestObjects(textureManifest);
  let texturesUrl = null;
  if (textures == null && !Array.isArray(root.results) && (textureManifestUrl || weaponsDir)) {
    texturesUrl = textureManifestUrl
      ? asUrl(textureManifestUrl, baseUrl)
      : new URL(TEXTURE_MANIFEST, baseUrl);
    try {
      textures = await readJson(texturesUrl, readText, 'Finish texture manifest');
    } catch (error) {
      // An explicit texture manifest is a contract; the default one is
      // optional (the main manifest may already carry its own URLs).
      if (textureManifestUrl) throw error;
    }
  }

  // Optional 96/256 px swatches from tools/cs2/make-finish-swatches.py. The
  // library still works without them, falling back to the full colour atlas.
  let swatches = null;
  let swatchesUrl = null;
  if (weaponsDir || manifestUrl) {
    const candidates = [
      new URL(SWATCHES_REPORT, baseUrl),
      new URL(`../${SWATCHES_REPORT}`, baseUrl),
      new URL(`../../${SWATCHES_REPORT}`, baseUrl),
    ];
    const seen = new Set();
    for (const candidate of candidates) {
      if (seen.has(candidate.href)) continue;
      seen.add(candidate.href);
      try {
        swatches = await readJson(candidate, readText, 'Finish swatch report');
        swatchesUrl = candidate;
        break;
      } catch { /* Swatches are optional; keep looking next to the manifest. */ }
    }
  }

  const indexedTextures = textureIndex(textures);
  const indexedSwatches = swatchIndex(swatches);
  const swatchBase = swatches ? reportRootUrl(baseUrl, swatches) : baseUrl;
  const warnings = [];
  const skippedReasons = [];
  let skipped = 0;
  const warn = message => {
    skipped++;
    if (skippedReasons.length < 50) skippedReasons.push(message);
  };
  const groups = new Map();

  for (const { entry, key, slotHint } of entryRows(root)) {
    const id = idFor(entry, key);
    if (!id) continue;
    const kitName = kitNameFor(entry, id);
    const lookupName = displayName(entry, kitName);
    const row = indexedTextures.get(id) ?? indexedTextures.get(kitName) ?? indexedTextures.get(lookupName);
    const swatchRow = indexedSwatches.get(id) ?? indexedSwatches.get(kitName) ?? indexedSwatches.get(lookupName);
    const name = displayName(entry, kitName, row, swatchRow);
    const colorRaw = firstTexture(
      entry.colorUrl, entry.color, entry.colorPng, entry.colorTexture,
      entry.textures?.color, entry.files?.color, entry.previewColorTexture, entry.preview?.color,
      row?.colorUrl, row?.color, row?.textures?.color, row?.files?.color,
    );
    const normalRaw = firstTexture(
      entry.normalUrl, entry.normal, entry.normalPng, entry.normalTexture,
      entry.textures?.normal, entry.files?.normal, entry.previewNormalTexture, entry.preview?.normal,
      row?.normalUrl, row?.normal, row?.textures?.normal, row?.files?.normal,
    );
    const swatchRaw = firstTexture(
      entry.swatchUrl, entry.swatch, entry.swatchPng, entry.image, entry.preview,
      entry.textures?.swatch, entry.preview?.swatch,
      row?.swatchUrl, row?.swatch, row?.textures?.swatch,
    );
    const previewRaw = firstTexture(
      entry.previewUrl, entry.preview_url, entry.preview, entry.previewPng, entry.previewImage,
      entry.preview?.previewUrl, entry.preview?.preview,
      entry.textures?.preview, entry.files?.preview,
      row?.previewUrl, row?.preview_url, row?.preview, row?.previewPng, row?.previewImage,
      row?.preview?.previewUrl, row?.preview?.preview,
      row?.textures?.preview, row?.files?.preview,
    );
    const reportSwatchRaw = firstTexture(swatchRow?.swatch, swatchRow?.preview);
    const reportPreviewRaw = firstTexture(
      swatchRow?.previewUrl, swatchRow?.preview, swatchRow?.previewPng, swatchRow?.previewImage,
    );

    const entryBase = (entry.folder || row?.folder)
      ? directoryUrl(entry.folder || row.folder, baseUrl)
      : baseUrl;
    const colorUrl = resolveAssetUrl(colorRaw, entryBase);
    const normalUrl = resolveAssetUrl(normalRaw, entryBase);
    const swatchUrl = resolveAssetUrl(swatchRaw, entryBase)
      ?? resolveAssetUrl(reportSwatchRaw, swatchBase)
      ?? colorUrl;
    const previewUrl = resolveAssetUrl(previewRaw, entryBase)
      ?? resolveAssetUrl(reportPreviewRaw, swatchBase);
    if (!colorUrl) {
      warn(`${name} (${id}): no decoded color PNG; finish skipped.`);
      continue;
    }

    const slots = slotsForEntry(entry, slotHint, root.weapon);
    if (!slots.length) {
      warn(`${name} (${id}): no app slot for weapon ${entry.weapon ?? root.weapon ?? '(none)'}; finish skipped.`);
      continue;
    }

    for (const slot of slots) {
      let byId = groups.get(slot);
      if (!byId) { byId = new Map(); groups.set(slot, byId); }
      const existing = byId.get(id);
      if (existing) {
        existing.colorUrl ||= colorUrl;
        existing.normalUrl ||= normalUrl;
        existing.swatchUrl ||= swatchUrl;
        existing.previewUrl ||= previewUrl;
        continue;
      }
      byId.set(id, {
        id,
        name,
        kitName,
        swatchUrl,
        previewUrl,
        colorUrl,
        normalUrl: normalUrl ?? null,
        // Drawn for the gun CS:GO had, so it only fits that body (legacy-pov.mjs).
        ...((entry.oldModel ?? row?.oldModel) === true && { oldModel: true }),
      });
    }
  }

  for (const byId of groups.values()) {
    for (const finish of byId.values()) finish.previewUrl ||= finish.swatchUrl;
  }

  const slots = Object.create(null);
  for (const slot of [...groups.keys()].sort((a, b) => a - b)) {
    const list = [...groups.get(slot).values()].sort((a, b) =>
      a.name.localeCompare(b.name) || a.id.localeCompare(b.id, undefined, { numeric: true }));
    for (const finish of list) {
      // The skin menu's preferred record key is `image`; keep `swatchUrl` as
      // the public manifest field and expose the alias without widening it.
      Object.defineProperty(finish, 'image', {
        get() { return this.swatchUrl; },
        enumerable: false,
      });
      Object.freeze(finish);
    }
    slots[slot] = Object.freeze(list);
  }
  for (const slot of Object.keys(slots)) Object.freeze(slots[slot]);
  Object.freeze(slots);

  const slotNumbers = Object.keys(slots);
  const finishCount = slotNumbers.reduce((count, slot) => count + slots[slot].length, 0);
  if (!finishCount) {
    warnings.push('No decoded finishes were found. Run tools/cs2/extract-finish-textures.py, then pass the folder that holds kits.json and textures/.');
  }
  if (skipped > skippedReasons.length) {
    warnings.push(`${skipped - skippedReasons.length} more finish entries were skipped.`);
  }

  const library = {
    slots,
    slotCount: slotNumbers.length,
    size: slotNumbers.length,
    finishCount,
    skipped,
    warnings: Object.freeze([...skippedReasons, ...warnings]),
    manifest: Object.freeze({
      schemaVersion: root.schemaVersion ?? root.schema ?? null,
      generatedAt: root.generatedAt ?? root.generated ?? null,
      kitsUrl: kitsUrl?.href ?? null,
      texturesUrl: texturesUrl?.href ?? null,
      swatchesUrl: swatchesUrl?.href ?? null,
    }),
    get(slot) {
      return slots[integerSlot(slot)] ?? EMPTY_FINISHES;
    },
    finishesFor(slot) {
      return this.get(slot);
    },
    has(slot) {
      const index = integerSlot(slot);
      return index != null && Object.hasOwn(slots, index);
    },
    keys() {
      return slotNumbers.map(Number).values();
    },
    values() {
      return slotNumbers.map(slot => slots[slot]).values();
    },
  };
  for (const slot of slotNumbers) {
    Object.defineProperty(library, slot, { value: slots[slot], enumerable: true });
  }
  Object.defineProperty(library, Symbol.iterator, {
    value: function* iterateSlots() {
      for (const slot of slotNumbers) yield [Number(slot), slots[slot]];
    },
  });
  Object.freeze(library);
  activeLibrary = library;
  return library;
}

function prepareTexture(texture, kind, url) {
  texture.flipY = false;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.colorSpace = kind === 'normal' ? NoColorSpace : SRGBColorSpace;
  texture.needsUpdate = true;
  try {
    const name = decodeURIComponent(url.split(/[\\/]/).pop() ?? '');
    if (name) texture.name = name;
  } catch { /* Keep the loader's name for an oddly encoded URL. */ }
  return texture;
}

// The cache's entries are { promise, texture }, oldest request first: a hit moves its entry to the end.
function loadTexture(url, kind, label) {
  const key = `${kind}\u0000${url}`;
  const cached = textureCache.get(key);
  if (cached) {
    textureCache.delete(key);
    textureCache.set(key, cached);
    return cached.promise;
  }

  const generation = textureGeneration;
  const entry = { promise: null, texture: null };
  entry.promise = textureLoader.loadAsync(url).then(texture => {
    if (!texture?.isTexture) throw new Error('the loader did not return a three Texture');
    if (generation !== textureGeneration) {
      texture.dispose();
      throw new Error('the finish texture cache was disposed while loading');
    }
    entry.texture = prepareTexture(texture, kind, url);
    return entry.texture;
  }).catch(error => {
    if (textureCache.get(key) === entry) textureCache.delete(key);
    throw new Error(`Could not decode ${kind} texture for ${label}: ${error?.message ?? error}`);
  });
  textureCache.set(key, entry);
  return entry.promise;
}

// Decoded textures kept beyond the ones in use, for going back to a recent kit: about four finishes' colour and normal,
// or fewer of the 4096² ones (eight of those would be 680 MB).
export const SPARE_FINISH_TEXTURES = 8;
export const SPARE_FINISH_BYTES = 256 * 1024 ** 2;

/**
 * Releases the GPU copies of decoded finish textures nothing uses any more. A finish is 21-85 MB of VRAM per map
 * (4096² kits with mipmaps), and every kit tried in the buy menu stayed resident until quit. `inUse` lists the textures
 * applied or chosen anywhere; those stay, and of the others the most recently requested, up to SPARE_FINISH_TEXTURES of
 * them within `spareBytes`. Restore a weapon's materials before its finish is released, so a disposed texture is never
 * drawn again.
 */
export function releaseFinishTextures(inUse = [], spareBytes = SPARE_FINISH_BYTES) {
  const live = new Set(inUse);
  let spare = 0, bytes = 0;
  for (const [key, entry] of [...textureCache].reverse()) {
    if (!entry.texture || live.has(entry.texture)) continue;
    bytes += gpuBytes(entry.texture.image);
    if (spare++ < SPARE_FINISH_TEXTURES && bytes <= spareBytes && spareBytes > 0) continue;
    textureCache.delete(key);
    entry.texture.dispose();
  }
}

/**
 * Decodes a finish's colour/normal PNGs into three textures.
 *
 * `normalTexture` is null when the kit has no decoded normal map;
 * the gun then keeps its own. `oldModel` is true for a kit drawn for the old body.
 *
 * @param {number | string} slot App armory slot.
 * @param {string} id Finish id from the list returned by `loadFinishLibrary`.
 * @returns {Promise<{ colorTexture: import('three').Texture, normalTexture: import('three').Texture | null }>}
 */
export async function decodeFinish(slot, id) {
  if (!activeLibrary) throw new Error('Call loadFinishLibrary() before decodeFinish().');
  const slotNumber = integerSlot(slot);
  if (slotNumber == null) throw new TypeError('decodeFinish needs a numeric app slot.');
  const items = activeLibrary.get(slotNumber);
  const wanted = String(id);
  const finish = items.find(item => item.id === wanted) ?? items.find(item => item.kitName === wanted);
  if (!finish) throw new Error(`Unknown finish "${wanted}" for slot ${slotNumber}.`);

  const [colorTexture, normalTexture] = await Promise.all([
    loadTexture(finish.colorUrl, 'color', `${finish.name} colour`),
    finish.normalUrl
      ? loadTexture(finish.normalUrl, 'normal', `${finish.name} normal`)
      : Promise.resolve(null),
  ]);
  return { colorTexture, normalTexture, ...(finish.oldModel && { oldModel: true }) };
}

/** Disposes every texture decoded by `decodeFinish` and empties the cache. */
export function disposeFinishTextures() {
  textureGeneration++;
  for (const { promise } of textureCache.values()) {
    promise.then(texture => texture.dispose()).catch(() => {});
  }
  textureCache.clear();
}
