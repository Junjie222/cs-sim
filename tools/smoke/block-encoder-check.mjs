import path from 'node:path';
import { launchApp } from './app-session.mjs';

// Checks the GPU block encoder (src/block-encoder.mjs) in the off-screen smoke window: encodes test images, decodes
// the blocks here and compares them with the source and with linear-light mips.
// usage: node tools/smoke/block-encoder-check.mjs [output dir]
const outDir = path.resolve(process.argv[2] ?? 'build/block-encoder-check');

function decode({ width, height, data }, alpha) {
  const out = new Uint8Array(width * height * 4);
  const bw = Math.ceil(width / 4), size = alpha ? 16 : 8;
  const rgb = c => [((c >> 11) & 31) * 255 / 31, ((c >> 5) & 63) * 255 / 63, (c & 31) * 255 / 31].map(Math.round);
  for (let by = 0; by < Math.ceil(height / 4); by++) for (let bx = 0; bx < bw; bx++) {
    const at = (by * bw + bx) * size, ca = alpha ? at + 8 : at;
    const c0 = data[ca] | (data[ca + 1] << 8), c1 = data[ca + 2] | (data[ca + 3] << 8);
    const p0 = rgb(c0), p1 = rgb(c1);
    const palette = c0 > c1 || alpha
      ? [p0, p1, p0.map((v, i) => (2 * v + p1[i]) / 3), p0.map((v, i) => (v + 2 * p1[i]) / 3)]
      : [p0, p1, p0.map((v, i) => (v + p1[i]) / 2), [0, 0, 0]];
    const indices = data[ca + 4] | (data[ca + 5] << 8) | (data[ca + 6] << 16) | (data[ca + 7] * 2 ** 24);
    let alphas = null;
    if (alpha) {
      const a0 = data[at], a1 = data[at + 1];
      const values = [a0, a1, ...(a0 > a1 ? [1, 2, 3, 4, 5, 6].map(s => ((7 - s) * a0 + s * a1) / 7) : [1, 2, 3, 4].map(s => ((5 - s) * a0 + s * a1) / 5).concat([0, 255]))];
      let bits = 0n;
      for (let i = 0; i < 6; i++) bits |= BigInt(data[at + 2 + i]) << BigInt(i * 8);
      alphas = Array.from({ length: 16 }, (_, i) => values[Number((bits >> BigInt(i * 3)) & 7n)]);
    }
    for (let i = 0; i < 16; i++) {
      const x = bx * 4 + (i & 3), y = by * 4 + (i >> 2);
      if (x >= width || y >= height) continue;
      const color = palette[Math.floor(indices / 4 ** i) & 3], o = (y * width + x) * 4;
      out[o] = color[0]; out[o + 1] = color[1]; out[o + 2] = color[2]; out[o + 3] = alphas ? alphas[i] : 255;
    }
  }
  return out;
}
const toLinear = v => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const fromLinear = l => Math.round(255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055));
function halve(src, w, h) {
  const nw = w >> 1, nh = h >> 1, out = new Uint8Array(nw * nh * 4);
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) for (let c = 0; c < 4; c++) {
    const texels = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([dx, dy]) => src[((y * 2 + dy) * w + x * 2 + dx) * 4 + c]);
    out[(y * nw + x) * 4 + c] = c === 3 ? Math.round(texels.reduce((a, b) => a + b) / 4) : fromLinear(texels.map(toLinear).reduce((a, b) => a + b) / 4);
  }
  return out;
}
function halveGamma(src, w, h) {
  const nw = w >> 1, nh = h >> 1, out = new Uint8Array(nw * nh * 4);
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) for (let c = 0; c < 4; c++)
    out[(y * nw + x) * 4 + c] = Math.round([[0, 0], [1, 0], [0, 1], [1, 1]].map(([dx, dy]) => src[((y * 2 + dy) * w + x * 2 + dx) * 4 + c]).reduce((a, b) => a + b) / 4);
  return out;
}
const psnr = (a, b, channels) => {
  let sum = 0, count = 0;
  for (let i = 0; i < a.length; i += 4) for (const c of channels) { sum += (a[i + c] - b[i + c]) ** 2; count++; }
  return sum === 0 ? Infinity : 10 * Math.log10(255 * 255 / (sum / count));
};
const image = (w, h, texel) => {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.set(texel(x, y), (y * w + x) * 4);
  return out;
};

// Texture-like images: colour mostly varies along one line within a block, which block compression is built for.
// (Two independent colour gradients inside one block are its worst case, and no BC1 encoder holds them exactly.)
const field = (x, y) => 0.5 + 0.25 * Math.sin(x / 5) + 0.2 * Math.cos(y / 7 + x / 11);
const cases = [
  { name: 'stone', w: 64, h: 64, alpha: false, texel: (x, y) => [70 + 120 * field(x, y), 60 + 110 * field(x, y), 50 + 90 * field(x, y), 255].map(Math.round) },
  { name: 'painted wall', w: 128, h: 64, alpha: false,
    texel: (x, y) => (x >> 5) % 2 ? [180, 40 + 60 * field(x, y), 30, 255].map(Math.round) : [40, 90, 150 + 80 * field(x, y), 255].map(Math.round) },
  { name: 'foliage cut-out', w: 64, h: 64, alpha: true, texel: (x, y) => [40, 120 + 80 * field(x, y), 50, field(x, y) > 0.5 ? 255 : 0].map(Math.round) },
  { name: 'soft alpha', w: 32, h: 32, alpha: true, texel: (x, y) => [200, 120, 40, y * 8] },
];
const app = await launchApp(outDir);
let failed = 0;
try {
  await app.waitForMenu();
  for (const { name, w, h, alpha, texel } of cases) {
    const source = image(w, h, texel);
    const result = await app.evaluate(`window.__strafePerf().encodeBlocks(${JSON.stringify([...source])}, ${w}, ${h})`);
    if (!result) { console.log('the block encoder is unavailable on this GPU'); failed++; break; }
    const levels = result.levels.map(level => ({ ...level, data: Uint8Array.from(level.data) }));
    let expected = source, gamma = source, ew = w, eh = h;
    const scores = levels.map((level, index) => {
      if (index) { expected = halve(expected, ew, eh); gamma = halveGamma(gamma, ew, eh); ew >>= 1; eh >>= 1; }
      if (level.width < 4 || level.height < 4) return null;
      const decoded = decode(level, result.alpha);
      return { level: index, rgb: +psnr(decoded, expected, [0, 1, 2]).toFixed(1), a: +psnr(decoded, expected, [3]).toFixed(1),
        gammaRgb: +psnr(decoded, gamma, [0, 1, 2]).toFixed(1) };
    }).filter(Boolean);
    const ok = result.alpha === alpha && levels.length === Math.log2(Math.max(w, h)) + 1 &&
      scores.every(s => s.rgb >= (s.level ? 28 : 38) && s.a >= (s.level ? 24 : 38));
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${result.alpha ? 'BC3' : 'BC1'}, ${levels.length} levels`, JSON.stringify(scores));
  }
} finally {
  console.log(failed ? `${failed} failed` : 'all passed');
  await app.close();
}
process.exitCode = failed ? 1 : 0;
