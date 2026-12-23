// Counter-Strike crosshair share codes. A code is a number in base 57 whose bytes hold the settings; byte 0 is a checksum.
//
//   legacy-v1   CSGO-xxxxx-…, CS:GO and CS2 until September 2026. Sizes are in CS units (tenths), the gap is an offset.
//   legacy-v3/4 CSGO-xxxxx-…, two short-lived CS2 formats. Sizes are pixels at the screen height stored in the code.
//   cs2-v1      CS followed by 44 characters, what CS2 writes and accepts now. Pixels, plus the outline's colour.
//
// The byte layouts follow the documentation of the MIT-licensed csgo-sharecode project (github.com/akiver/csgo-sharecode);
// tests/crosshair-code.test.mjs checks them against its real codes.

const ALPHABET = 'ABCDEFGHJKLMNOPQRSTUVWXYZabcdefhijkmnopqrstuvwxyz23456789';
const BASE = BigInt(ALPHABET.length);
const LEGACY = { bytes: 18, chars: 25 };
const CS2 = { bytes: 32, chars: 44 };

const clamp = (value, min, max) => Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
const byte = value => Math.round(clamp(value, 0, 255));
const signed8 = value => (value << 24) >> 24;
const checksum = bytes => bytes.reduce((sum, value, index) => index ? sum + value : 0, 0) & 0xff;

const NOT_A_CODE = 'This is not a crosshair code. Codes start with CS or CSGO-.';
const BAD_CHECKSUM = 'The code is damaged or not a crosshair code: its checksum does not match. Copy it again.';

function readBytes(chars, size) {
  let number = 0n;
  // The least significant character comes first.
  for (let index = chars.length - 1; index >= 0; index--) number = number * BASE + BigInt(ALPHABET.indexOf(chars[index]));
  if (number >> BigInt(size * 8)) throw new Error(BAD_CHECKSUM);
  const bytes = new Array(size);
  for (let index = size - 1; index >= 0; index--) {
    bytes[index] = Number(number & 0xffn);
    number >>= 8n;
  }
  if (bytes[0] !== checksum(bytes)) throw new Error(BAD_CHECKSUM);
  return bytes;
}

function writeChars(bytes, count) {
  bytes[0] = checksum(bytes);
  let number = 0n;
  for (const value of bytes) number = (number << 8n) | BigInt(value);
  let chars = '';
  for (let index = 0; index < count; index++) {
    chars += ALPHABET[Number(number % BASE)];
    number /= BASE;
  }
  return chars;
}

/** The code inside pasted text (a console command, quotes and spaces around it are fine), or null. */
export function findCrosshairCode(text) {
  const source = String(text ?? '');
  const letter = `[${ALPHABET}]`;
  const legacy = source.match(new RegExp(`CSGO(?:-?${letter}{5}){5}(?![A-Za-z0-9-])`));
  if (legacy) return legacy[0].slice(4).replaceAll('-', '').match(/.{5}/g).reduce((code, part) => `${code}-${part}`, 'CSGO');
  return source.match(new RegExp(`(?<![A-Za-z0-9])CS${letter}{${CS2.chars}}(?![A-Za-z0-9])`))?.[0] ?? null;
}

const legacyV1 = bytes => ({
  format: 'legacy-v1', gap: signed8(bytes[2]) / 10, outline: bytes[3] / 2, red: bytes[4], green: bytes[5], blue: bytes[6], alpha: bytes[7],
  splitDistance: bytes[8] & 7, followRecoil: Boolean(bytes[8] & 0x80), fixedCrosshairGap: signed8(bytes[9]) / 10,
  color: bytes[10] & 7, outlineEnabled: Boolean(bytes[10] & 8), innerSplitAlpha: (bytes[10] >> 4) / 10,
  outerSplitAlpha: (bytes[11] & 15) / 10, splitSizeRatio: (bytes[11] >> 4) / 10, thickness: bytes[12] / 10,
  centerDotEnabled: Boolean(bytes[13] & 0x10), deployedWeaponGapEnabled: Boolean(bytes[13] & 0x20), alphaEnabled: Boolean(bytes[13] & 0x40),
  tStyleEnabled: Boolean(bytes[13] & 0x80), style: (bytes[13] & 15) >> 1, length: bytes[14] / 10,
});

function legacyPixels(bytes, version) {
  const bits = bytes[10] | (bytes[11] << 8) | (bytes[12] << 16) | (bytes[13] << 24);
  return {
    format: `legacy-v${version}`, style: bytes[2] & 15, followRecoil: Boolean(bytes[2] & 0x10), centerDotEnabled: Boolean(bytes[2] & 0x40),
    tStyleEnabled: Boolean(bytes[2] & 0x80), outlineMode: version === 3 ? Number(Boolean(bytes[2] & 0x20)) : Math.min(2, (bytes[13] >> 4) & 3),
    red: bytes[3], green: bytes[4], blue: bytes[5], alpha: bytes[6], gap: bytes[7], length: bytes[8], dynamicSpreadLimit: bytes[9],
    splitDistance: bits & 127, innerSplitAlpha: ((bits >> 7) & 31) / 20, outerSplitAlpha: (((bits >> 12) & 15) + 6) / 20,
    splitSizeRatio: ((bits >> 16) & 127) / 100, thickness: (bits >> 23) & 31, screenHeight: bytes[14] | (bytes[15] << 8),
  };
}

function cs2V1(bytes) {
  const bits = bytes[18] | (bytes[19] << 8) | (bytes[20] << 16) | (bytes[21] << 24);
  return {
    format: 'cs2-v1', style: Math.min(9, bytes[4] & 31), followRecoil: Boolean(bytes[4] & 0x20), centerDotEnabled: Boolean(bytes[4] & 0x40),
    tStyleEnabled: Boolean(bytes[4] & 0x80), outlineMode: Math.min(2, bytes[13] >> 6), red: bytes[5], green: bytes[6], blue: bytes[7],
    alpha: bytes[8], outlineRed: bytes[9], outlineGreen: bytes[10], outlineBlue: bytes[11], outlineAlpha: bytes[12],
    gap: clamp(((bytes[14] | (bytes[15] << 8)) << 16) >> 16, -3840, 3840), length: bytes[16], thickness: Math.min(32, bytes[13] & 63),
    dynamicSpreadLimit: bytes[17], splitDistance: bits & 127, innerSplitAlpha: Math.min(100, (bits >> 7) & 127) / 100,
    outerSplitAlpha: (Math.min(70, (bits >> 14) & 127) + 30) / 100, splitSizeRatio: Math.min(100, (bits >> 21) & 127) / 100,
    screenHeight: bytes[2] | (bytes[3] << 8), scopeDotScale: Math.min(200, bytes[22] + 10) / 100,
    scopeDotUseCrosshairColor: Boolean((bits >>> 28) & 1),
  };
}

/** Everything a code holds, in the game's own terms. Throws an Error with a message for the player. */
export function decodeCrosshairCode(text) {
  const code = findCrosshairCode(text);
  if (!code) throw new Error(NOT_A_CODE);
  if (code.startsWith('CSGO-')) {
    const bytes = readBytes(code.slice(5).replaceAll('-', ''), LEGACY.bytes);
    if (bytes[1] === 1) return legacyV1(bytes);
    if (bytes[1] === 3 || bytes[1] === 4) {
      const raw = legacyPixels(bytes, bytes[1]);
      if (raw.screenHeight) return { ...raw, screenHeight: Math.max(240, raw.screenHeight) };
    }
  } else {
    const bytes = readBytes(code.slice(2), CS2.bytes);
    if (bytes[1] === 1) {
      const raw = cs2V1(bytes);
      if (raw.screenHeight) return { ...raw, screenHeight: Math.max(240, raw.screenHeight) };
    }
  }
  throw new Error('This crosshair code is from a newer or unknown version of the game.');
}

function legacyV1Bytes(raw) {
  const tenth = value => Math.round(value * 10);
  return [0, 1, clamp(tenth(raw.gap), -128, 127) & 0xff, byte(raw.outline * 2), byte(raw.red), byte(raw.green), byte(raw.blue), byte(raw.alpha),
    (raw.splitDistance & 7) | (Number(raw.followRecoil) << 7), clamp(tenth(raw.fixedCrosshairGap), -128, 127) & 0xff,
    (raw.color & 7) | (Number(raw.outlineEnabled) << 3) | (clamp(tenth(raw.innerSplitAlpha), 0, 15) << 4),
    clamp(tenth(raw.outerSplitAlpha), 0, 15) | (clamp(tenth(raw.splitSizeRatio), 0, 15) << 4), byte(raw.thickness * 10),
    (clamp(raw.style, 0, 7) << 1) | (Number(raw.centerDotEnabled) << 4) | (Number(raw.deployedWeaponGapEnabled) << 5) |
      (Number(raw.alphaEnabled) << 6) | (Number(raw.tStyleEnabled) << 7),
    byte(raw.length * 10), 0, 0, 0];
}

function cs2V1Bytes(raw) {
  const hundredth = (value, min, max) => Math.round(clamp(value, min, max) * 100);
  const bits = clamp(raw.splitDistance, 0, 127) | (hundredth(raw.innerSplitAlpha, 0, 1) << 7) | ((hundredth(raw.outerSplitAlpha, 0.3, 1) - 30) << 14) |
    (hundredth(raw.splitSizeRatio, 0, 1) << 21) | (Number(raw.scopeDotUseCrosshairColor) << 28);
  const height = clamp(raw.screenHeight, 240, 65535);
  const gap = Math.round(clamp(raw.gap, -3840, 3840));
  const bytes = new Array(CS2.bytes).fill(0);
  bytes[1] = 1;
  bytes[2] = height & 0xff;
  bytes[3] = height >> 8;
  bytes[4] = clamp(raw.style, 0, 9) | (Number(raw.followRecoil) << 5) | (Number(raw.centerDotEnabled) << 6) | (Number(raw.tStyleEnabled) << 7);
  for (const [index, name] of ['red', 'green', 'blue', 'alpha', 'outlineRed', 'outlineGreen', 'outlineBlue', 'outlineAlpha'].entries()) bytes[5 + index] = byte(raw[name]);
  bytes[13] = Math.round(clamp(raw.thickness, 0, 32)) | (clamp(raw.outlineMode, 0, 2) << 6);
  bytes[14] = gap & 0xff;
  bytes[15] = (gap >> 8) & 0xff;
  bytes[16] = byte(raw.length);
  bytes[17] = byte(raw.dynamicSpreadLimit);
  for (let index = 0; index < 4; index++) bytes[18 + index] = (bits >>> (index * 8)) & 0xff;
  bytes[22] = hundredth(raw.scopeDotScale, 0.1, 2) - 10;
  return bytes;
}

/** The code for settings in the game's own terms. `format` is 'cs2-v1' (CS2 now) or 'legacy-v1' (CS:GO). */
export function encodeCrosshairCode(raw) {
  if (raw.format === 'cs2-v1') return `CS${writeChars(cs2V1Bytes(raw), CS2.chars)}`;
  if (raw.format === 'legacy-v1') return `CSGO-${writeChars(legacyV1Bytes(raw), LEGACY.chars).match(/.{5}/g).join('-')}`;
  throw new Error('Unknown crosshair code format.');
}
