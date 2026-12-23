// Writes PNG files the browser cannot: 16-bit grey (depth) and pictures too large for a canvas. Rows go through the platform's own
// deflate as they are made, so only the compressed file is held besides the pixels.

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
let crcTable;
/** The checksum PNG chunks end with. */
export function crc32(bytes, start = 0, end = bytes.length) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const bytes = new Uint8Array(12 + data.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) bytes[4 + i] = type.charCodeAt(i);
  bytes.set(data, 8);
  view.setUint32(8 + data.length, crc32(bytes, 4, 8 + data.length));
  return bytes;
}

const COLOUR = { 1: 0, 3: 2, 4: 6 };
/**
 * Encodes pixels as PNG and returns its bytes. `channels` is 1 (grey), 3 (RGB) or 4 (RGB and alpha); `data` is a Uint8Array, or a
 * Uint16Array for 16 bits a channel, top row first.
 */
export async function encodePng({ width, height, channels, data }) {
  const wide = data instanceof Uint16Array;
  const bytesPerPixel = channels * (wide ? 2 : 1);
  const stride = width * bytesPerPixel;
  if (!(channels in COLOUR) || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || data.length !== width * height * channels) {
    throw new RangeError('Invalid picture.');
  }
  const deflate = new CompressionStream('deflate');
  const writer = deflate.writable.getWriter();
  const collected = [];
  const reading = (async () => {
    const reader = deflate.readable.getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) collected.push(chunk('IDAT', part.value));
  })();
  const samples = width * channels;
  // The row above and this one as big-endian bytes; rows are stored as the difference from the row above (filter 2, "up").
  let above = new Uint8Array(stride), row = new Uint8Array(stride);
  const rows = Math.max(1, Math.floor((1 << 20) / (stride + 1)));
  const written = (async () => {
    for (let top = 0; top < height; top += rows) {
      const count = Math.min(rows, height - top);
      const block = new Uint8Array(count * (stride + 1));
      for (let y = 0; y < count; y++) {
        const from = (top + y) * samples;
        if (wide) {
          for (let i = 0; i < samples; i++) {
            const value = data[from + i];
            row[2 * i] = value >> 8;
            row[2 * i + 1] = value & 255;
          }
        } else row.set(data.subarray(from, from + samples));
        const to = y * (stride + 1);
        block[to] = 2;
        for (let i = 0; i < stride; i++) block[to + 1 + i] = row[i] - above[i];
        [above, row] = [row, above];
      }
      await writer.write(block);
    }
    await writer.close();
  })();
  await Promise.all([written, reading]);
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([wide ? 16 : 8, COLOUR[channels], 0, 0, 0], 8);
  const parts = [Uint8Array.from(SIGNATURE), chunk('IHDR', header), ...collected, chunk('IEND', new Uint8Array(0))];
  const file = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { file.set(part, at); at += part.length; }
  return file;
}

/** Sound as a 16-bit WAV file. `audio` is an AudioBuffer, or anything with its numberOfChannels, sampleRate, length and getChannelData. */
export function encodeWav(audio) {
  const channels = audio.numberOfChannels;
  const bytes = new Uint8Array(44 + audio.length * channels * 2);
  const view = new DataView(bytes.buffer);
  const text = (at, value) => { for (let i = 0; i < value.length; i++) bytes[at + i] = value.charCodeAt(i); };
  text(0, 'RIFF');
  view.setUint32(4, bytes.length - 8, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, audio.sampleRate, true);
  view.setUint32(28, audio.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, bytes.length - 44, true);
  const tracks = Array.from({ length: channels }, (_, channel) => audio.getChannelData(channel));
  for (let i = 0, at = 44; i < audio.length; i++) for (const track of tracks) {
    view.setInt16(at, Math.round(Math.min(1, Math.max(-1, track[i])) * 32767), true);
    at += 2;
  }
  return bytes;
}
