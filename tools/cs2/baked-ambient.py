"""Measure the indirect light of a CS2 map's bake for the surfaces the atlas does not cover.

usage: python baked-ambient.py <baked-irradiance.png> <output json>

CS2 lights props and characters from light probe volumes baked in the same solve as the lightmaps. Until those are
read, the app lights them with the atlas's own average: the mean linear irradiance of the chart texels the sun does
not reach (alpha, the sun's occlusion, above 0.8; gutters are black and left out). It is written in the atlas's units
(bake-lightmap.py divides irradiance by the sun brightness and RANGE), so the app scales it exactly as the atlas.
"""
import json
import os
import sys

import numpy as np
from PIL import Image

if len(sys.argv) != 3:
    sys.exit(__doc__)
source, output = sys.argv[1:]
image = Image.open(source).convert('RGBA')
# A quarter-size copy is plenty for a mean and keeps memory low on 4096 atlases.
image = image.resize((max(1, image.width // 4), max(1, image.height // 4)), Image.NEAREST)
rgba = np.asarray(image).astype(np.float32) / 255
srgb = rgba[..., :3]
linear = np.where(srgb <= 0.04045, srgb / 12.92, np.power((srgb + 0.055) / 1.055, 2.4))
chart = linear.max(axis=-1) > 0.002
shaded = chart & (rgba[..., 3] > 0.8)
if shaded.sum() < 64:
    sys.exit(f'{source}: too few shaded chart texels ({int(shaded.sum())})')
shade = linear[shaded].mean(axis=0)
result = {'shade': [round(float(value), 5) for value in shade], 'coverage': round(float(shaded.mean()), 4)}
staging = f'{output}.staging'
with open(staging, 'w') as handle:
    json.dump(result, handle)
os.replace(staging, output)
print(json.dumps(result))
