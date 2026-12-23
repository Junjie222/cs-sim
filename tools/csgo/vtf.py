"""Reads Valve VTF textures (7.0 to 7.5): the raw blocks of any mip, frame and face, or decoded RGBA pixels.

BC1/BC2/BC3/BC4/BC5 are decoded with numpy, so the converter needs no native decoder.
"""
import struct

import numpy as np

FORMATS = {
    0: 'RGBA8888', 1: 'ABGR8888', 2: 'RGB888', 3: 'BGR888', 4: 'RGB565', 5: 'I8', 6: 'IA88', 7: 'P8', 8: 'A8',
    9: 'RGB888', 10: 'BGR888', 11: 'ARGB8888', 12: 'BGRA8888', 13: 'DXT1', 14: 'DXT3', 15: 'DXT5', 16: 'BGRX8888',
    17: 'BGR565', 18: 'BGRX5551', 19: 'BGRA4444', 20: 'DXT1', 21: 'BGRA5551', 22: 'UV88', 23: 'UVWQ8888',
    24: 'RGBA16161616F', 25: 'RGBA16161616', 26: 'UVLX8888', 27: 'R32F', 28: 'RGB323232F', 29: 'RGBA32323232F',
    34: 'ATI2N', 35: 'ATI1N', 37: 'ATI2N', 38: 'ATI1N',
}
BLOCK_BYTES = {'DXT1': 8, 'DXT3': 16, 'DXT5': 16, 'ATI1N': 8, 'ATI2N': 16}
PIXEL_BYTES = {'RGBA8888': 4, 'ABGR8888': 4, 'RGB888': 3, 'BGR888': 3, 'RGB565': 2, 'I8': 1, 'IA88': 2, 'P8': 1, 'A8': 1,
               'ARGB8888': 4, 'BGRA8888': 4, 'BGRX8888': 4, 'BGR565': 2, 'BGRX5551': 2, 'BGRA4444': 2, 'BGRA5551': 2,
               'UV88': 2, 'UVWQ8888': 4, 'UVLX8888': 4, 'RGBA16161616F': 8, 'RGBA16161616': 8, 'R32F': 4,
               'RGB323232F': 12, 'RGBA32323232F': 16}
FLAG_POINT, FLAG_CLAMP_S, FLAG_CLAMP_T = 0x1, 0x4, 0x8
FLAG_NORMAL, FLAG_ONE_BIT_ALPHA, FLAG_EIGHT_BIT_ALPHA, FLAG_ENVMAP, FLAG_SSBUMP = 0x80, 0x1000, 0x2000, 0x4000, 0x8000000


def level_bytes(name, width, height):
    if name in BLOCK_BYTES:
        return max(1, (width + 3) // 4) * max(1, (height + 3) // 4) * BLOCK_BYTES[name]
    return width * height * PIXEL_BYTES[name]


class Vtf:
    def __init__(self, data):
        self.data = data
        if data[:4] != b'VTF\0':
            raise ValueError('not a VTF')
        major, minor, header = struct.unpack_from('<III', data, 4)
        self.version = (major, minor)
        self.width, self.height, self.flags, self.frames, first_frame = struct.unpack_from('<HHIHH', data, 16)
        self.reflectivity = struct.unpack_from('<3f', data, 32)
        self.bump_scale, image_format, self.mips = struct.unpack_from('<fiB', data, 48)
        low_format, low_width, low_height = struct.unpack_from('<iBB', data, 57)
        self.depth = max(1, struct.unpack_from('<H', data, 63)[0]) if minor >= 2 else 1
        self.format = FORMATS.get(image_format)
        if self.format is None:
            raise ValueError(f'VTF image format {image_format}')
        self.frames = max(1, self.frames)
        self.faces = 1
        if self.flags & FLAG_ENVMAP:
            # Before 7.5 a cube map also carries a sphere map, unless its first frame says otherwise.
            self.faces = 6 if minor >= 5 or first_frame == 0xffff else 7
        self.image_at = header
        if low_format >= 0 and low_width and low_height:
            self.image_at += level_bytes(FORMATS[low_format], low_width, low_height)
        if minor >= 3:
            count, = struct.unpack_from('<I', data, 68)
            for i in range(min(count, 32)):
                tag, value = struct.unpack_from('<II', data, 80 + i * 8)
                if tag & 0xffffff == 0x30:
                    self.image_at = value

    def size(self, mip=0):
        return max(1, self.width >> mip), max(1, self.height >> mip)

    def blocks(self, mip=0, frame=0, face=0):
        """The stored bytes of one image, exactly as the game uploads them."""
        at = self.image_at
        for level in range(self.mips - 1, mip, -1):
            at += level_bytes(self.format, *self.size(level)) * max(1, self.depth >> level) * self.frames * self.faces
        size = level_bytes(self.format, *self.size(mip))
        at += size * max(1, self.depth >> mip) * (frame * self.faces + face)
        return self.data[at:at + size]

    def mip_for(self, limit):
        """The first mip level whose sides fit `limit`."""
        mip = 0
        while mip + 1 < self.mips and max(self.size(mip)) > limit:
            mip += 1
        return mip

    def pixels(self, mip=0, frame=0, face=0):
        """RGBA uint8 pixels (height, width, 4); half-float formats come back as float32."""
        width, height = self.size(mip)
        return decode(self.format, self.blocks(mip, frame, face), width, height)

    @property
    def has_alpha(self):
        if self.format == 'DXT1':
            return bool(self.flags & FLAG_ONE_BIT_ALPHA)
        return self.format in ('RGBA8888', 'ABGR8888', 'IA88', 'A8', 'ARGB8888', 'BGRA8888', 'DXT3', 'DXT5', 'BGRA4444',
                               'BGRA5551', 'RGBA16161616F', 'RGBA16161616', 'RGBA32323232F')


def _unblock(texels, width, height):
    """(blocks, 16, channels) in block order -> (height, width, channels)."""
    across, down = max(1, (width + 3) // 4), max(1, (height + 3) // 4)
    channels = texels.shape[-1]
    image = texels.reshape(down, across, 4, 4, channels).transpose(0, 2, 1, 3, 4).reshape(down * 4, across * 4, channels)
    return image[:height, :width]


def _color_blocks(block, one_bit):
    """BC1 colour halves (n, 8 bytes) as (n, 16, 4) RGBA; `one_bit` lets c0 <= c1 mean three colours and transparent."""
    ends = block[:, :4].copy().view('<u2').astype(np.int32)
    rgb = np.empty((len(block), 4, 4), np.int32)
    for i in (0, 1):
        r, g, b = ends[:, i] >> 11, (ends[:, i] >> 5) & 63, ends[:, i] & 31
        rgb[:, i, 0], rgb[:, i, 1], rgb[:, i, 2] = (r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)
    rgb[:, :, 3] = 255
    rgb[:, 2, :3] = (2 * rgb[:, 0, :3] + rgb[:, 1, :3] + 1) // 3
    rgb[:, 3, :3] = (rgb[:, 0, :3] + 2 * rgb[:, 1, :3] + 1) // 3
    if one_bit:
        three = ends[:, 0] <= ends[:, 1]
        rgb[three, 2, :3] = (rgb[three, 0, :3] + rgb[three, 1, :3]) // 2
        rgb[three, 3] = 0
    bits = block[:, 4:8].copy().view('<u4')
    index = (bits >> (np.arange(16, dtype=np.uint32) * 2)) & 3
    return np.take_along_axis(rgb, index[..., None].astype(np.int64), 1).astype(np.uint8)


def _alpha_blocks(block):
    """BC4-style halves (n, 8 bytes) as (n, 16) values."""
    a0, a1 = block[:, 0].astype(np.int32), block[:, 1].astype(np.int32)
    table = np.empty((len(block), 8), np.int32)
    table[:, 0], table[:, 1] = a0, a1
    eight = a0 > a1
    for i in range(1, 7):
        table[:, i + 1] = np.where(eight, ((7 - i) * a0 + i * a1 + 3) // 7, 0)
    for i in range(1, 5):
        table[~eight, i + 1] = (((5 - i) * a0 + i * a1 + 2) // 5)[~eight]
    table[~eight, 6], table[~eight, 7] = 0, 255
    padded = np.zeros((len(block), 8), np.uint8)
    padded[:, :6] = block[:, 2:8]
    bits = padded.view('<u8')
    index = (bits >> (np.arange(16, dtype=np.uint64) * np.uint64(3))) & np.uint64(7)
    return np.take_along_axis(table, index.astype(np.int64), 1).astype(np.uint8)


def decode(name, data, width, height):
    raw = np.frombuffer(data, np.uint8)
    if name in BLOCK_BYTES:
        block = raw[:len(raw) // BLOCK_BYTES[name] * BLOCK_BYTES[name]].reshape(-1, BLOCK_BYTES[name])
        if name == 'DXT1':
            texels = _color_blocks(block, True)
        elif name in ('DXT3', 'DXT5'):
            texels = _color_blocks(block[:, 8:], False)
            if name == 'DXT5':
                texels[..., 3] = _alpha_blocks(block[:, :8])
            else:
                nibbles = np.stack([block[:, :8] & 15, block[:, :8] >> 4], 2).reshape(-1, 16)
                texels[..., 3] = nibbles * 17
        else:
            texels = np.full((len(block), 16, 4), 255, np.uint8)
            if name == 'ATI1N':
                texels[..., :3] = _alpha_blocks(block)[..., None]
            else:
                # ATI2N stores y then x; z is rebuilt.
                texels[..., 1], texels[..., 0] = _alpha_blocks(block[:, :8]), _alpha_blocks(block[:, 8:])
                xy = texels[..., :2].astype(np.float32) / 127.5 - 1
                texels[..., 2] = np.sqrt(np.clip(1 - (xy * xy).sum(-1), 0, 1)) * 127.5 + 127.5
        return _unblock(texels, width, height)
    if name == 'RGBA16161616F':
        return raw.view('<f2').reshape(height, width, 4).astype(np.float32)
    if name in ('RGBA32323232F', 'RGB323232F', 'R32F'):
        channels = {'RGBA32323232F': 4, 'RGB323232F': 3, 'R32F': 1}[name]
        values = raw.view('<f4').reshape(height, width, channels)
        out = np.ones((height, width, 4), np.float32)
        out[..., :3] = values[..., :3] if channels > 1 else values
        if channels == 4:
            out[..., 3] = values[..., 3]
        return out
    out = np.full((height, width, 4), 255, np.uint8)
    if name == 'RGBA16161616':
        # Integer HDR (4.12 fixed point) unless it is plain data; the top byte is what an 8-bit reader sees.
        return (raw.view('<u2').reshape(height, width, 4) >> 8).astype(np.uint8)
    orders = {'RGBA8888': (0, 1, 2, 3), 'ABGR8888': (3, 2, 1, 0), 'ARGB8888': (3, 0, 1, 2), 'BGRA8888': (2, 1, 0, 3),
              'BGRX8888': (2, 1, 0), 'RGB888': (0, 1, 2), 'BGR888': (2, 1, 0), 'UVWQ8888': (0, 1, 2, 3), 'UVLX8888': (0, 1, 2)}
    if name in orders:
        order = orders[name]
        source = raw.reshape(height, width, PIXEL_BYTES[name])
        for channel, at in enumerate(order):
            # ARGB8888 is stored A, R, G, B by name and as this order in memory.
            out[..., channel] = source[..., at]
        if name == 'ARGB8888':
            out = source[..., [1, 2, 3, 0]].copy()
        return out
    if name in ('I8', 'P8'):
        out[..., :3] = raw.reshape(height, width, 1)
    elif name == 'IA88':
        pair = raw.reshape(height, width, 2)
        out[..., :3], out[..., 3] = pair[..., :1], pair[..., 1]
    elif name == 'A8':
        out[..., 3] = raw.reshape(height, width)
    elif name == 'UV88':
        pair = raw.reshape(height, width, 2)
        out[..., 0], out[..., 1] = pair[..., 0] ^ 128, pair[..., 1] ^ 128
    elif name in ('RGB565', 'BGR565', 'BGRX5551', 'BGRA5551', 'BGRA4444'):
        word = raw.view('<u2').reshape(height, width).astype(np.int32)
        if name == 'BGRA4444':
            parts = (word >> 8) & 15, (word >> 4) & 15, word & 15, (word >> 12) & 15
            for channel, part in enumerate(parts):
                out[..., channel] = part * 17
        elif name in ('RGB565', 'BGR565'):
            high, mid, low = word >> 11, (word >> 5) & 63, word & 31
            r, b = (high, low) if name == 'BGR565' else (low, high)
            out[..., 0], out[..., 1], out[..., 2] = r * 255 // 31, mid * 255 // 63, b * 255 // 31
        else:
            out[..., 0], out[..., 1], out[..., 2] = ((word >> 10) & 31) * 255 // 31, ((word >> 5) & 31) * 255 // 31, (word & 31) * 255 // 31
            if name == 'BGRA5551':
                out[..., 3] = (word >> 15) * 255
    else:
        raise ValueError(f'no decoder for {name}')
    return out
