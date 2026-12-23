// Saved frames against each other, for the smokes: reads the 8-bit PNGs Chromium writes and says how much two of them differ.
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';

export async function readPng(file) {
  const data = await fs.readFile(file);
  const width = data.readUInt32BE(16), height = data.readUInt32BE(20), channels = data[25] === 6 ? 4 : 3, parts = [];
  for (let at = 8; at < data.length;) {
    const size = data.readUInt32BE(at);
    if (data.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(data.subarray(at + 8, at + 8 + size));
    at += size + 12;
  }
  const raw = zlib.inflateSync(Buffer.concat(parts)), stride = width * channels, out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[y * stride + x - channels] : 0, b = y ? out[(y - 1) * stride + x] : 0, c = x >= channels && y ? out[(y - 1) * stride + x - channels] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      out[y * stride + x] = raw[y * (stride + 1) + 1 + x] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
    }
  }
  return { width, height, channels, out };
}
/** { mean, off }: the average difference of a channel (0 to 255) and the share of pixels that differ by more than 24. */
export async function differ(one, two) {
  const [a, b] = await Promise.all([readPng(one), readPng(two)]);
  assert.deepEqual([a.width, a.height], [b.width, b.height]);
  let sum = 0, off = 0;
  for (let i = 0; i < a.width * a.height; i++) {
    let most = 0;
    for (let c = 0; c < 3; c++) { const d = Math.abs(a.out[i * a.channels + c] - b.out[i * b.channels + c]); sum += d; most = Math.max(most, d); }
    if (most > 24) off++;
  }
  return { mean: Number((sum / (a.width * a.height * 3)).toFixed(3)), off: Number((off / (a.width * a.height)).toFixed(5)) };
}
