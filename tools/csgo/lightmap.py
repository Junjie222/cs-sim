"""Packs a map's face lightmaps into one atlas and writes the baked-lighting layers the app draws for CS2 maps.

CS:GO bakes the sun into its lightmaps and keeps, per luxel, how much sun is in there. The two are taken apart here:
  irradiance = lightmap - share * sun            -> baked-irradiance-rgbm.png (sky, bounced and lamp light)
  occlusion  = 1 - share / (N.L of the surface)  -> baked-sun-shadow.png (how much of the live sun is blocked)
so the app's sun, times N.L, times (1 - occlusion), gives back exactly the sun light vrad baked, and normal maps, the
World page's sun and the players' light all work as they do on CS2 maps.
"""
import json
from pathlib import Path

import numpy as np
from PIL import Image

LIMIT = 4096
RANGE = 16.0  # what the layer's descriptor may hold at most; darker maps get a finer scale


def shelf_pack(sizes, width):
    """Places (w, h) rectangles on shelves `width` wide: ([(x, y)], height). Tall charts go first."""
    order = sorted(range(len(sizes)), key=lambda i: (-sizes[i][1], -sizes[i][0]))
    places = [None] * len(sizes)
    x = y = shelf = 0
    for i in order:
        w, h = sizes[i]
        if x + w > width:
            x, y, shelf = 0, y + shelf, 0
        places[i] = (x, y)
        x += w
        shelf = max(shelf, h)
    return places, y + shelf


def encode_rgbm(rgb, scale):
    """Linear light as RGBM bytes: rgb * a * scale."""
    value = np.clip(np.asarray(rgb, np.float32) / scale, 0, 1)
    alpha = np.maximum(np.ceil(value.max(-1) * 255), 1)
    out = np.empty(value.shape[:-1] + (4,), np.uint8)
    out[..., :3] = np.clip(np.round(value * 255 / alpha[..., None] * 255), 0, 255)
    out[..., 3] = alpha
    return out


def split_sun(total, share, facing, sun):
    """(light without the sun, sun occlusion) of lightmap samples; `facing` is N.L towards the sun."""
    rest = np.maximum(total - share[..., None] * np.asarray(sun, np.float32), 0)
    visible = np.where(facing > 0.02, share / np.maximum(facing, 0.02), 0)
    return rest, 1 - np.clip(visible, 0, 1)


def fill_left(image, used):
    """Gives every unused texel the nearest used one to its left, so mips and gutters hold no foreign colours."""
    columns = np.arange(image.shape[1])
    for row in range(image.shape[0]):
        source = np.maximum.accumulate(np.where(used[row], columns, 0))
        image[row] = image[row][source]


class Atlas:
    def __init__(self, sun):
        self.sun = np.asarray(sun, np.float32)
        self.charts = []
        self.places = None
        self.shade = np.zeros(4)

    def add(self, total, share, facing):
        """A chart from a face's lightmap; returns its number."""
        rest, occlusion = split_sun(total, share, np.broadcast_to(facing, share.shape), self.sun)
        self.charts.append((rest.astype(np.float16), np.round(occlusion * 255).astype(np.uint8)))
        # What a player standing in the shade gets: the mean of the texels the sun does not reach (baked-ambient.py).
        shaded = rest[(occlusion > 0.9) & (rest.max(-1) > 0)]
        self.shade += (*shaded.sum(0), len(shaded))
        return len(self.charts) - 1

    def pack(self):
        shapes = [occlusion.shape for _, occlusion in self.charts]
        area = sum((h + 4) * (w + 4) for h, w in shapes)
        for pad in (2, 1):
            sizes = [(w + pad * 2, h + pad * 2) for h, w in shapes]
            for width in (512, 1024, 2048, 4096):
                if width * width < area * 0.8 and width < LIMIT:
                    continue
                places, height = shelf_pack(sizes, width)
                if height <= width:
                    self.places, self.pad, self.width, self.height = places, pad, width, max(4, (height + 3) // 4 * 4)
                    return
        raise SystemExit(f'lightmaps do not fit a {LIMIT} atlas: {area} luxels')

    def uv(self, chart, s, t):
        """Atlas coordinates of luxel positions (0.5 = the middle of the first luxel)."""
        x, y = self.places[chart]
        return np.stack([(x + self.pad + s) / self.width, (y + self.pad + t) / self.height], -1)

    def save(self, folder, brightness):
        """Writes both layers and their baked-lighting-meta.json (install-cs-map.py pins them); returns the mean shade."""
        folder = Path(folder)
        folder.mkdir(parents=True, exist_ok=True)
        peak = max((float(rest.max()) for rest, _ in self.charts), default=1.0)
        scale = min(RANGE, max(0.5, peak / brightness * 1.001))
        used = np.zeros((self.height, self.width), bool)
        light = np.zeros((self.height, self.width, 4), np.uint8)
        shadow = np.zeros((self.height, self.width), np.uint8)
        pad = self.pad
        for (rest, occlusion), (x, y) in zip(self.charts, self.places):
            h, w = occlusion.shape
            box = np.s_[y:y + h + pad * 2, x:x + w + pad * 2]
            light[box] = np.pad(encode_rgbm(rest, scale * brightness), ((pad, pad), (pad, pad), (0, 0)), 'edge')
            shadow[box] = np.pad(occlusion, pad, 'edge')
            used[box] = True
        fill_left(light, used)
        fill_left(shadow, used)
        Image.fromarray(light, 'RGBA').save(folder / 'baked-irradiance-rgbm.png', compress_level=6)
        Image.fromarray(shadow, 'L').save(folder / 'baked-sun-shadow.png', compress_level=6)
        size = {'width': self.width, 'height': self.height}
        meta = {'sourceSize': [self.width, self.height], 'brightness': brightness,
                'shadow': {**size, 'sourceWidth': self.width, 'sourceHeight': self.height, 'channel': 0, 'convention': 'occlusion'},
                'irradiance': {**size, 'encoding': 'rgbm', 'range': scale}}
        (folder / 'baked-lighting-meta.json').write_text(json.dumps(meta), encoding='utf-8')
        return (self.shade[:3] / max(self.shade[3], 1)).tolist()
