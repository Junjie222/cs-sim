"""Copy the stock weapon sheets the first-person rigs sample into assets/legacy-pov.

src/legacy-pov-maps.json lists them by their path under the weapon export (weapons/models/). The export keeps them at up
to 4096 px (410 MB); the game samples colour at 1024 px and the other maps at 512 px, so that is the size written here
and the size it decodes. Alpha is a material mask, so every channel is resized on its own and nothing is premultiplied.
The AWP fills half the screen and is one sheet for the whole gun, so it keeps twice that size.

CS2 only ships the bare grey sheet under the old AWP's paint kits. With --csgo the olive of CS:GO's own stock AWP is laid
over it: both of CS:GO's sheets (stock and bare) share its UVs, and their ratio is the paint.

usage: python tools/cs2/build-legacy-pov.py [--source <weapons/models folder>] [--force] [--csgo <pak01_dir.vpk>]
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from library_path import game_files  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / 'build/counter-strike-export/weapon-export-raw/weapons/models'
TARGET = game_files('assets/legacy-pov')
COLOR_WIDTH, DATA_WIDTH = 1024, 512
AWP_STOCK, AWP_BARE = 'awp/awp_stock_color.png', 'awp/awp_substrate_color_psd_5f931239.png'


def sheet_widths():
    widths = {}
    for parts in json.loads((ROOT / 'src/legacy-pov-maps.json').read_text(encoding='utf8')).values():
        for part in parts:
            for key, file in part.items():
                width = COLOR_WIDTH if key == 'map' else DATA_WIDTH
                if file.startswith('awp/'):
                    width *= 2
                widths[file] = max(widths.get(file, 0), width)
    return widths


def resize(image, width):
    if image.mode not in ('L', 'RGB', 'RGBA'):
        image = image.convert('RGBA')
    if image.width <= width:
        return image
    size = (width, max(1, round(image.height * width / image.width)))
    return Image.merge(image.mode, [band.resize(size, Image.Resampling.LANCZOS) for band in image.split()])


def linear(srgb):
    value = np.asarray(srgb, dtype=np.float64) / 255
    return np.where(value <= 0.04045, value / 12.92, ((value + 0.055) / 1.055) ** 2.4)


def srgb(value):
    value = np.clip(value, 0, 1)
    return np.where(value <= 0.0031308, value * 12.92, 1.055 * value ** (1 / 2.4) - 0.055) * 255


def painted(bare_cs2, stock_csgo, bare_csgo):
    """CS2's bare sheet with CS:GO's stock paint. Only the hue is taken: CS2's sheet already holds the brightness of a
    physically based material, where CS:GO's is darker and made up for by its phong."""
    paint = linear(stock_csgo[..., :3]) / np.maximum(linear(bare_csgo[..., :3]), 0.002)
    # Black gaps between the parts have no ratio.
    paint[bare_csgo[..., :3].max(axis=-1) < 6] = 1
    luma = paint @ np.array([0.2126, 0.7152, 0.0722])
    out = np.array(bare_cs2)
    out[..., :3] = np.rint(srgb(linear(bare_cs2[..., :3]) * paint / np.maximum(luma, 1e-3)[..., None]))
    return out


def write_awp_stock(source, pak):
    sys.path.insert(0, str(ROOT / 'tools/csgo'))
    import vpkfile
    import vtf
    files = vpkfile.Vpk(pak)
    folder = 'materials/models/weapons/'
    stock, bare = (np.asarray(vtf.Vtf(files.read(folder + name)).pixels())
                   for name in ('v_models/snip_awp/awp.vtf', 'customization/snip_awp/snip_awp.vtf'))
    with Image.open(source / AWP_BARE) as image:
        sheet = painted(np.asarray(image.convert('RGBA')), stock, bare)
    staged = (TARGET / AWP_STOCK).with_suffix('.tmp')
    Image.fromarray(sheet).save(staged, 'PNG', optimize=True)
    staged.replace(TARGET / AWP_STOCK)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--source', type=Path, default=SOURCE)
    parser.add_argument('--force', action='store_true', help='write sheets that are already up to date again')
    parser.add_argument('--csgo', type=Path, help="CS:GO's pak01_dir.vpk, to write the stock AWP again")
    args = parser.parse_args()
    if args.csgo:
        write_awp_stock(args.source, args.csgo)
    written = total = 0
    missing = []
    for file, width in sorted(sheet_widths().items()):
        source, target = args.source / file, TARGET / file
        if not source.is_file():
            if not target.is_file():
                missing.append(file)
            continue
        if args.force or not target.is_file() or target.stat().st_mtime < source.stat().st_mtime:
            target.parent.mkdir(parents=True, exist_ok=True)
            staged = target.with_suffix('.tmp')
            with Image.open(source) as image:
                resize(image, width).save(staged, 'PNG', optimize=True)
            staged.replace(target)
            written += 1
        total += target.stat().st_size
    print(f'{written} sheets written, {total / 1e6:.1f} MB in {TARGET}')
    if missing:
        raise SystemExit(f'{len(missing)} sheets are missing from {args.source}:\n  ' + '\n  '.join(missing))


if __name__ == '__main__':
    main()
