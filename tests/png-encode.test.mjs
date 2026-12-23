import assert from 'node:assert/strict';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import { crc32, encodePng, encodeWav } from '../src/png-encode.mjs';

/** Reads back what encodePng writes: no other filters than "up". */
function decode(file) {
  const view = new DataView(file.buffer);
  assert.deepEqual([...file.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const data = [];
  let header;
  for (let at = 8; at < file.length;) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...file.subarray(at + 4, at + 8));
    assert.equal(view.getUint32(at + 8 + length), crc32(file, at + 4, at + 8 + length), `${type} checksum`);
    if (type === 'IHDR') header = { width: view.getUint32(at + 8), height: view.getUint32(at + 12), bits: file[at + 16], colour: file[at + 17] };
    if (type === 'IDAT') data.push(file.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = raw.length / header.height - 1;
  const rows = [];
  let above = new Uint8Array(stride);
  for (let y = 0; y < header.height; y++) {
    assert.equal(raw[y * (stride + 1)], 2);
    above = Uint8Array.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), (value, i) => value + above[i]);
    rows.push(...above);
  }
  return { ...header, bytes: rows };
}

test('the checksum is the one PNG uses', () => assert.equal(crc32(new TextEncoder().encode('IEND')), 0xae426082));

test('pictures come back as they went in, 8 and 16 bits', async () => {
  const rgb = Uint8Array.from({ length: 7 * 5 * 3 }, (_, i) => i * 37);
  assert.deepEqual(decode(await encodePng({ width: 7, height: 5, channels: 3, data: rgb })), { width: 7, height: 5, bits: 8, colour: 2, bytes: [...rgb] });
  const grey = Uint16Array.from([0, 1, 256, 65535, 4660, 9]);
  assert.deepEqual(decode(await encodePng({ width: 3, height: 2, channels: 1, data: grey })),
    { width: 3, height: 2, bits: 16, colour: 0, bytes: [0, 0, 0, 1, 1, 0, 255, 255, 0x12, 0x34, 0, 9] });
  await assert.rejects(encodePng({ width: 3, height: 3, channels: 1, data: grey }), /Invalid/);
});

test('a picture of many blocks is one file', async () => {
  const width = 900, height = 1300;
  const data = Uint8Array.from({ length: width * height * 4 }, (_, i) => (i * 2654435761) >>> 24);
  assert.deepEqual(Buffer.from(decode(await encodePng({ width, height, channels: 4, data })).bytes).equals(Buffer.from(data)), true);
});

test('sound is written as a 16-bit WAV', () => {
  const wav = encodeWav({ numberOfChannels: 2, sampleRate: 48000, length: 2, getChannelData: channel => channel ? [0, 2] : [-1, 0.5] });
  const view = new DataView(wav.buffer);
  assert.equal(wav.length, 52);
  assert.equal(view.getUint32(40, true), 8);
  assert.deepEqual([44, 46, 48, 50].map(at => view.getInt16(at, true)), [-32767, 0, 16384, 32767]);
});
