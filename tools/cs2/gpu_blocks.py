"""GPU block conversions for the source texture layer: everything the renderer samples becomes BC7 or BC5.

- bc1_to_bc7 copies endpoints and maps indices. BC1 is a line between two colours, BC7 mode 6 is the same line with more
  steps, so no encoder is needed (blocks with transparent black, which is not on the line, go through encode_bc7).
- encode_bc7 is a small mode 5/6 fit for the few sources that are neither BC1 nor BC7.
- bc4_pair puts two single-channel textures into the red and green of one BC5 block.
- encode_bc4 and halve only fill in mips that the source does not have.

All functions work on numpy arrays of whole blocks: (n, 8) or (n, 16) bytes, texels as (n, 16, 4) uint8 RGBA in row order.
Decoding for checks and mip filling uses texture2ddecoder.
"""
import numpy as np

WEIGHTS4 = np.array([0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64], np.int32)
WEIGHTS2 = np.array([0, 21, 43, 64], np.int32)
CHUNK = 16384   # blocks fitted at a time: keeps the working set of a 4096 px texture small


def block_count(width, height):
    return max(1, (width + 3) // 4) * max(1, (height + 3) // 4)


class _Bits:
    """Packs fields into 128-bit blocks, lowest bit first, for n blocks at once."""

    def __init__(self, count):
        self.words = np.zeros((count, 2), np.uint64)
        self.at = 0

    def put(self, value, size):
        value = np.broadcast_to(np.asarray(value), self.words.shape[:1]).astype(np.uint64)
        at = self.at
        if at < 64:
            self.words[:, 0] |= value << np.uint64(at)
            if at + size > 64:
                self.words[:, 1] |= value >> np.uint64(64 - at)
        else:
            self.words[:, 1] |= value << np.uint64(at - 64)
        self.at += size

    def blocks(self):
        assert self.at == 128
        return np.ascontiguousarray(self.words.astype('<u8')).view(np.uint8).reshape(-1, 16)


def _pack_mode6(ends, pbits, index):
    """ends (n, 2, 4) 7-bit values, pbits (n, 2), index (n, 16) 4-bit. The first index must have its top bit clear, so flip."""
    flip = index[:, 0] > 7
    ends = np.where(flip[:, None, None], ends[:, ::-1], ends)
    pbits = np.where(flip[:, None], pbits[:, ::-1], pbits)
    index = np.where(flip[:, None], 15 - index, index)
    bits = _Bits(len(index))
    bits.put(64, 7)
    for channel in range(4):
        bits.put(ends[:, 0, channel], 7)
        bits.put(ends[:, 1, channel], 7)
    bits.put(pbits[:, 0], 1)
    bits.put(pbits[:, 1], 1)
    for texel in range(16):
        bits.put(index[:, texel], 3 if texel == 0 else 4)
    return bits.blocks()


def _pack_mode5(rotation, color, alpha, color_index, alpha_index):
    """rotation (n,), color (n, 2, 3) 7-bit, alpha (n, 2) 8-bit, both indices (n, 16) 2-bit."""
    flip = color_index[:, 0] > 1
    color = np.where(flip[:, None, None], color[:, ::-1], color)
    color_index = np.where(flip[:, None], 3 - color_index, color_index)
    flip = alpha_index[:, 0] > 1
    alpha = np.where(flip[:, None], alpha[:, ::-1], alpha)
    alpha_index = np.where(flip[:, None], 3 - alpha_index, alpha_index)
    bits = _Bits(len(color_index))
    bits.put(32, 6)
    bits.put(rotation, 2)
    for channel in range(3):
        bits.put(color[:, 0, channel], 7)
        bits.put(color[:, 1, channel], 7)
    bits.put(alpha[:, 0], 8)
    bits.put(alpha[:, 1], 8)
    for index in (color_index, alpha_index):
        for texel in range(16):
            bits.put(index[:, texel], 1 if texel == 0 else 2)
    return bits.blocks()


def _bc1_parts(blocks):
    words = np.ascontiguousarray(blocks[:, :4]).view('<u2').reshape(-1, 2).astype(np.int32)
    red, green, blue = words >> 11 & 31, words >> 5 & 63, words & 31
    ends = np.stack([red << 3 | red >> 2, green << 2 | green >> 4, blue << 3 | blue >> 2], -1)
    bits = np.ascontiguousarray(blocks[:, 4:]).view('<u4').reshape(-1, 1).astype(np.uint32)
    index = (bits >> (np.arange(16, dtype=np.uint32) * 2) & 3).astype(np.int32)
    return ends, index, words[:, 0] <= words[:, 1]


def decode_bc1(blocks):
    """Texels of BC1 blocks as the game reads them: three-colour blocks have a transparent black fourth entry."""
    ends, index, three = _bc1_parts(blocks)
    first, second = ends[:, 0], ends[:, 1]
    palette = np.zeros((len(blocks), 4, 4), np.int32)
    palette[:, :, 3] = 255
    palette[:, 0, :3], palette[:, 1, :3] = first, second
    palette[:, 2, :3] = np.where(three[:, None], (first + second) // 2, (2 * first + second) // 3)
    palette[:, 3, :3] = np.where(three[:, None], 0, (first + 2 * second) // 3)
    palette[three, 3, 3] = 0
    return np.take_along_axis(palette, index[:, :, None], 1).astype(np.uint8)


def bc1_to_bc7(blocks):
    """BC1 blocks (n, 8) as BC7 mode 6 blocks (n, 16) without re-encoding."""
    blocks = np.ascontiguousarray(blocks).reshape(-1, 8)
    ends, index, three = _bc1_parts(blocks)
    # Weights of 64: 0, 64, a third (21) and two thirds (43). A three-colour block's half way point has no exact match, 30 is nearest.
    mapped = np.where(three[:, None], np.array([0, 15, 7, 7])[index], np.array([0, 15, 5, 10])[index])
    ends7 = np.full((len(blocks), 2, 4), 127, np.int32)
    ends7[:, :, :3] = ends >> 1
    out = _pack_mode6(ends7, np.ones((len(blocks), 2), np.int32), mapped)
    black = np.nonzero(three & (index == 3).any(1))[0]
    if len(black):
        out = out.copy()
        out[black] = encode_bc7(decode_bc1(blocks[black]))
    return out


def _line(texels):
    """Mean and main direction of each block's texels, (n, channels) both."""
    mean = texels.mean(1)
    offset = texels - mean[:, None]
    covariance = np.einsum('nti,ntj->nij', offset, offset)
    axis = texels.max(1) - texels.min(1)
    # A box diagonal misses channels that run against each other, so start from the largest column instead when it is longer.
    column = np.take_along_axis(covariance, np.argmax(np.einsum('nii->ni', covariance), 1)[:, None, None], 2)[:, :, 0]
    axis = np.where((np.abs(column).sum(1) > 0)[:, None], column, axis)
    for _ in range(6):
        axis = np.einsum('nij,nj->ni', covariance, axis)
        axis /= np.maximum(np.linalg.norm(axis, axis=1, keepdims=True), 1e-9)
    return mean, axis


def _nearest(texels, low, high, weights):
    """Index of the nearest step between two endpoints for every texel, by projection on the line."""
    direction = high - low
    length = np.maximum((direction * direction).sum(1), 1e-9)
    along = np.einsum('ntc,nc->nt', texels - low[:, None], direction) / length[:, None]
    steps = weights / 64
    return np.searchsorted((steps[1:] + steps[:-1]) / 2, np.clip(along, 0, 1)).astype(np.int32)


def _steps(low, high, index, weights):
    weight = weights[index][:, :, None]
    return ((64 - weight) * low[:, None] + weight * high[:, None] + 32) >> 6


def _refit(texels, index, weights, low, high):
    """Least squares endpoints for fixed indices; blocks whose indices are all equal keep theirs."""
    b = weights[index] / 64
    a = 1 - b
    aa, bb, ab = (a * a).sum(1), (b * b).sum(1), (a * b).sum(1)
    det = aa * bb - ab * ab
    ax, bx = np.einsum('nt,ntc->nc', a, texels), np.einsum('nt,ntc->nc', b, texels)
    good = det > 1e-6
    safe = np.where(good, det, 1)[:, None]
    new_low = np.where(good[:, None], (bb[:, None] * ax - ab[:, None] * bx) / safe, low)
    new_high = np.where(good[:, None], (aa[:, None] * bx - ab[:, None] * ax) / safe, high)
    return np.clip(new_low, 0, 255), np.clip(new_high, 0, 255)


def _fit_mode6(texels):
    exact = texels.astype(np.int32)
    values = texels.astype(np.float32)
    mean, axis = _line(values)
    along = np.einsum('ntc,nc->nt', values - mean[:, None], axis)
    low = np.clip(mean + axis * along.min(1)[:, None], 0, 255)
    high = np.clip(mean + axis * along.max(1)[:, None], 0, 255)
    count = len(texels)
    best = np.full(count, np.inf)
    opaque = (texels[:, :, 3] == 255).all(1)
    ends, pbits, chosen = np.zeros((count, 2, 4), np.int32), np.zeros((count, 2), np.int32), np.zeros((count, 16), np.int32)
    for _ in range(3):
        for p in range(4):
            first, second = p & 1, p >> 1
            a = np.clip(np.round((low - first) / 2), 0, 127).astype(np.int32)
            b = np.clip(np.round((high - second) / 2), 0, 127).astype(np.int32)
            full_a, full_b = a * 2 + first, b * 2 + second
            index = _nearest(values, full_a.astype(np.float32), full_b.astype(np.float32), WEIGHTS4)
            error = ((_steps(full_a, full_b, index, WEIGHTS4) - exact) ** 2).sum((1, 2))
            better = error < best
            if p < 3:
                better &= ~opaque       # alpha 255 needs both shared low bits set; 254 would read as slightly see-through
            best = np.where(better, error, best)
            ends[better] = np.stack([a, b], 1)[better]
            pbits[better] = (first, second)
            chosen[better] = index[better]
        low, high = _refit(values, chosen, WEIGHTS4, low, high)
    return best, ends, pbits, chosen


def _fit_mode5(texels, rotation):
    """Mode 5 gives one channel its own line. rotation 1, 2, 3 swaps red, green or blue with alpha before the split."""
    if rotation:
        texels = texels.copy()
        texels[:, :, [rotation - 1, 3]] = texels[:, :, [3, rotation - 1]]
    exact = texels.astype(np.int32)
    values = texels.astype(np.float32)
    color, alpha = values[:, :, :3], values[:, :, 3:]
    mean, axis = _line(color)
    along = np.einsum('ntc,nc->nt', color - mean[:, None], axis)
    low = np.clip(mean + axis * along.min(1)[:, None], 0, 255)
    high = np.clip(mean + axis * along.max(1)[:, None], 0, 255)
    alpha_low, alpha_high = alpha.min(1), alpha.max(1)
    count = len(texels)
    best = [np.full(count, np.inf), np.full(count, np.inf)]
    ends = [np.zeros((count, 2, 3), np.int32), np.zeros((count, 2, 1), np.int32)]
    index = [np.zeros((count, 16), np.int32), np.zeros((count, 16), np.int32)]
    for _ in range(3):
        a, b = (np.clip(np.round(v * 127 / 255), 0, 127).astype(np.int32) for v in (low, high))
        pairs = ((0, color, exact[:, :, :3], a, b, a << 1 | a >> 6, b << 1 | b >> 6),
                 (1, alpha, exact[:, :, 3:], *(np.round(v).astype(np.int32) for v in (alpha_low, alpha_high)) , None, None))
        for part, value, target, first, second, full_a, full_b in pairs:
            full_a, full_b = first if full_a is None else full_a, second if full_b is None else full_b
            found = _nearest(value, full_a.astype(np.float32), full_b.astype(np.float32), WEIGHTS2)
            error = ((_steps(full_a, full_b, found, WEIGHTS2) - target) ** 2).sum((1, 2))
            better = error < best[part]
            best[part] = np.where(better, error, best[part])
            ends[part][better] = np.stack([first, second], 1)[better]
            index[part][better] = found[better]
        low, high = _refit(color, index[0], WEIGHTS2, low, high)
        alpha_low, alpha_high = _refit(alpha, index[1], WEIGHTS2, alpha_low, alpha_high)
    return best[0] + best[1], ends[0], ends[1][:, :, 0], index[0], index[1]


def encode_bc7(texels):
    """RGBA texels (n, 16, 4) as BC7 blocks, each with the better of mode 6 and the four rotations of mode 5."""
    texels = np.ascontiguousarray(texels).reshape(-1, 16, 4)
    out = np.empty((len(texels), 16), np.uint8)
    for start in range(0, len(texels), CHUNK):
        part = texels[start:start + CHUNK]
        best, ends, pbits, index = _fit_mode6(part)
        blocks = _pack_mode6(ends, pbits, index)
        # Mode 6 already hits smooth blocks; only the rest is worth trying with a separate channel.
        rest = np.nonzero(best > 16)[0]
        for rotation in range(4) if len(rest) else ():
            error, color, alpha, color_index, alpha_index = _fit_mode5(part[rest], rotation)
            better = error < best[rest]
            if better.any():
                chosen = rest[better]
                blocks[chosen] = _pack_mode5(np.full(len(chosen), rotation), color[better], alpha[better], color_index[better], alpha_index[better])
                best[chosen] = error[better]
        out[start:start + CHUNK] = blocks
    return out


def solid_bc4(value):
    """One BC4 block that decodes to the same 0-255 value everywhere."""
    return np.array([value, value, 0, 0, 0, 0, 0, 0], np.uint8)


def encode_bc4(values):
    """Single-channel texels (n, 16) as BC4 blocks with eight even steps."""
    values = np.asarray(values).reshape(-1, 16).astype(np.int32)
    high, low = values.max(1), values.min(1)
    span = np.maximum(high - low, 1)
    step = np.round((high[:, None] - values) * 7 / span[:, None]).astype(np.uint64)      # 0 = high ... 7 = low
    code = np.where(step == 0, 0, np.where(step == 7, 1, step + 1)).astype(np.uint64)
    code[high == low] = 0
    bits = np.zeros(len(values), np.uint64)
    for texel in range(16):
        bits |= code[:, texel] << np.uint64(16 + texel * 3)
    bits |= high.astype(np.uint64) | low.astype(np.uint64) << np.uint64(8)
    return np.ascontiguousarray(bits.astype('<u8')).view(np.uint8).reshape(-1, 8)


def bc4_pair(red, green):
    """Two BC4 textures of the same size as one BC5 texture; no re-encoding."""
    return np.concatenate([np.asarray(red).reshape(-1, 8), np.asarray(green).reshape(-1, 8)], 1)


def to_blocks(image):
    """An (h, w, c) image as (n, 16, c) block texels; short edges repeat their last row or column."""
    height, width = image.shape[:2]
    image = np.pad(image, ((0, -height % 4), (0, -width % 4), (0, 0)), mode='edge')
    rows, columns = image.shape[0] // 4, image.shape[1] // 4
    return image.reshape(rows, 4, columns, 4, -1).transpose(0, 2, 1, 3, 4).reshape(rows * columns, 16, -1)


def decode(encoding, data, width, height):
    """Any source mip as an (h, w, 4) RGBA image."""
    if encoding == 'bc1':
        blocks = decode_bc1(np.frombuffer(data, np.uint8).reshape(-1, 8))
        rows, columns = (height + 3) // 4, (width + 3) // 4
        image = blocks.reshape(rows, columns, 4, 4, 4).transpose(0, 2, 1, 3, 4).reshape(rows * 4, columns * 4, 4)
        return image[:height, :width]
    if encoding in ('rgba8', 'bgra8'):
        image = np.frombuffer(data, np.uint8).reshape(height, width, 4)
        return image if encoding == 'rgba8' else image[:, :, [2, 1, 0, 3]]
    if encoding in ('r8', 'rg8'):
        raw = np.frombuffer(data, np.uint8).reshape(height, width, -1)
        image = np.zeros((height, width, 4), np.uint8)
        image[:, :, 3] = 255
        image[:, :, :raw.shape[2]] = raw
        return image
    import texture2ddecoder
    reader = {'bc3': texture2ddecoder.decode_bc3, 'bc4': texture2ddecoder.decode_bc4, 'bc5': texture2ddecoder.decode_bc5,
              'bc7': texture2ddecoder.decode_bc7}.get(encoding)
    if reader is None:
        raise ValueError(f'cannot decode {encoding}')
    return np.frombuffer(reader(bytes(data), width, height), np.uint8).reshape(height, width, 4)[:, :, [2, 1, 0, 3]]


def to_linear(value):
    value = np.asarray(value, np.float64)
    return np.where(value <= 0.04045, value / 12.92, ((value + 0.055) / 1.055) ** 2.4)


def to_srgb(value):
    value = np.asarray(value, np.float64)
    return np.where(value <= 0.0031308, value * 12.92, 1.055 * np.maximum(value, 1e-12) ** (1 / 2.4) - 0.055)


def halve(image, srgb):
    """The next smaller mip of an RGBA image, averaged in linear light when the colour is sRGB."""
    height, width = image.shape[:2]
    value = image.astype(np.float64) / 255
    if srgb:
        value[:, :, :3] = to_linear(value[:, :, :3])
    if height > 1:
        value = (value[0:height // 2 * 2:2] + value[1::2]) / 2
    if width > 1:
        value = (value[:, 0:width // 2 * 2:2] + value[:, 1::2]) / 2
    if srgb:
        value[:, :, :3] = to_srgb(value[:, :, :3])
    return np.clip(np.round(value * 255), 0, 255).astype(np.uint8)


def to_bc7(encoding, data, width, height):
    """One source mip as BC7 blocks. BC7 is returned as it is."""
    if encoding == 'bc7':
        return bytes(data)
    if encoding == 'bc1':
        return bc1_to_bc7(np.frombuffer(data, np.uint8).reshape(-1, 8)).tobytes()
    return encode_bc7(to_blocks(decode(encoding, data, width, height))).tobytes()
