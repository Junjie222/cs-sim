// Synchronous RGBA -> PNG encoder for the Director thumbnail (director-files encodes synchronously).
// Uses stored (uncompressed) deflate blocks: a 480x270 thumbnail is about 520 KB and needs no zlib.
const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(bytes, start, end) {
  let crc = 0xffffffff
  for (let i = start; i < end; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

export function encodePng(rgba, width, height) {
  const stride = width * 4 + 1
  const raw = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * stride + 1)
  const blocks = Math.max(1, Math.ceil(raw.length / 65535))
  const zlib = new Uint8Array(2 + raw.length + blocks * 5 + 4)
  zlib[0] = 0x78; zlib[1] = 0x01
  let at = 2
  for (let block = 0; block < blocks; block++) {
    const start = block * 65535, size = Math.min(65535, raw.length - start)
    zlib[at++] = block === blocks - 1 ? 1 : 0
    zlib[at++] = size & 255; zlib[at++] = size >>> 8
    zlib[at++] = ~size & 255; zlib[at++] = (~size >>> 8) & 255
    zlib.set(raw.subarray(start, start + size), at)
    at += size
  }
  let a = 1, b = 0
  for (let i = 0; i < raw.length; i++) { a = (a + raw[i]) % 65521; b = (b + a) % 65521 }
  new DataView(zlib.buffer).setUint32(at, ((b << 16) | a) >>> 0)

  const chunks = [['IHDR', (() => {
    const header = new Uint8Array(13), view = new DataView(header.buffer)
    view.setUint32(0, width); view.setUint32(4, height)
    header.set([8, 6, 0, 0, 0], 8)
    return header
  })()], ['IDAT', zlib], ['IEND', new Uint8Array(0)]]
  const total = 8 + chunks.reduce((n, [, data]) => n + 12 + data.length, 0)
  const png = new Uint8Array(total), view = new DataView(png.buffer)
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  let offset = 8
  for (const [type, data] of chunks) {
    view.setUint32(offset, data.length)
    for (let i = 0; i < 4; i++) png[offset + 4 + i] = type.charCodeAt(i)
    png.set(data, offset + 8)
    view.setUint32(offset + 8 + data.length, crc32(png, offset + 4, offset + 8 + data.length))
    offset += 12 + data.length
  }
  return png
}
