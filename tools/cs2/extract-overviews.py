"""Install the radar pictures of Counter-Strike maps, with the position and scale the radar draws them at.

usage (CS2):   python extract-overviews.py <game/csgo folder of CS2> <map code> [<map code> ...]
usage (CS:GO): python extract-overviews.py <game/csgo folder of CS:GO> --csgo [<map name> ...]   (none: every map in its maps folder)

Writes assets/scaleform/overviews/<code>_radar.png (512 pixels), <code>_lower_radar.png when the map has a second level,
and the map's row in overviews.json:

  posX, posY   Source units of the picture's top left corner;  scale  units per pixel of a 1024 pixel picture
  image        the picture (without it: <code>.png)
  lower        the lower level's picture;  lowerMax  the height in Source units under which it shows
  generated    true when the game ships no radar for the map and this one was drawn from the map's own nav mesh

CS:GO maps get the code csgo_<name>. Other rows and pictures stay as they are.
Needs Pillow and numpy; CS2 also lz4 and texture2ddecoder.
"""
import argparse
import importlib.util
import io
import json
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from library_path import game_files  # noqa: E402

OUT = game_files('assets/scaleform/overviews')
SIZE = 512
IMAGES = 'panorama/images/overheadmaps'


def zones_module():
    """extract-map-zones.py has the nav mesh readers; its name cannot be imported directly."""
    spec = importlib.util.spec_from_file_location('map_zones', HERE / 'extract-map-zones.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def read_overview(text):
    """The row of overviews.json from an overview file, and the name of its lower section ('' for one level)."""
    text = re.sub(r'//[^\n]*', '', text)

    def value(name, source=text):
        return float(re.search(rf'"{name}"\s+"\s*(-?[\d.]+)\s*"', source, re.I)[1])

    row = {'posX': value('pos_x'), 'posY': value('pos_y'), 'scale': value('scale')}
    sections = re.search(r'"verticalsections"\s*\{((?:[^{}]|\{[^{}]*\})*)\}', text, re.I)
    levels = [(name, value('AltitudeMin', body), value('AltitudeMax', body))
              for name, body in re.findall(r'"([^"]+)"\s*\{([^{}]*)\}', sections[1] if sections else '')]
    below = [level for level in levels if level[0].lower() != 'default']
    if not below:
        return row, ''
    # The radar draws two levels. No map of either game has more.
    lower = min(below, key=lambda level: level[1])
    return {**row, 'lowerMax': lower[2]}, lower[0].lower()


def vtex_image(data):
    """The largest level of a compiled texture as a picture."""
    from source2 import Texture
    texture = Texture(data)
    width, height, raw = texture.levels()[0]
    if texture.encoding == 'bgra8':
        return Image.frombytes('RGBA', (width, height), raw, 'raw', 'BGRA')
    if texture.encoding == 'rgba8':
        return Image.frombytes('RGBA', (width, height), raw)
    import texture2ddecoder
    decode = {'bc1': texture2ddecoder.decode_bc1, 'bc3': texture2ddecoder.decode_bc3, 'bc7': texture2ddecoder.decode_bc7}[texture.encoding]
    return Image.frombytes('RGBA', (width, height), decode(raw, width, height), 'raw', 'BGRA')


def save(picture, name):
    OUT.mkdir(parents=True, exist_ok=True)
    picture.convert('RGBA').resize((SIZE, SIZE), Image.LANCZOS).save(OUT / name, optimize=True)
    return name


def draw_radar(polygons):
    """A radar of a map without one: its walkable ground from above, lighter where it is higher, with an outline.

    Returns the picture and its overviews.json row. The nav mesh leaves out what a player cannot stand on, so walls show
    as gaps, the way the game's own radars draw them.
    """
    corners = np.array([corner for polygon in polygons for corner in polygon])
    low, high = corners.min(axis=0), corners.max(axis=0)
    # A little air around the map; whole numbers, as Valve's files have.
    scale = max(1.0, round(float(max(high[0] - low[0], high[1] - low[1])) * 1.08 / 1024, 2))
    left = round(float(low[0] + high[0]) / 2 - 512 * scale)
    top = round(float(low[1] + high[1]) / 2 + 512 * scale)
    detail = 2048
    unit = 1024 * scale / detail
    # Low percentile to high: one tower or pit must not take the whole range.
    heights = np.percentile(corners[:, 2], [3, 97])
    ground = Image.new('L', (detail, detail), 0)
    mask = Image.new('L', (detail, detail), 0)
    for polygon in sorted(polygons, key=lambda polygon: sum(p[2] for p in polygon) / len(polygon)):
        height = sum(p[2] for p in polygon) / len(polygon)
        shade = float(np.clip((height - heights[0]) / max(64.0, heights[1] - heights[0]), 0, 1))
        points = [((p[0] - left) / unit, (top - p[1]) / unit) for p in polygon]
        ImageDraw.Draw(ground).polygon(points, fill=round(88 + 92 * shade))
        ImageDraw.Draw(mask).polygon(points, fill=255)
    # The nav mesh stops a player's half width from the walls. Grow it back by that much.
    grow = max(3, 2 * round(16 / unit / 2) + 1)
    solid, wide = mask, mask.filter(ImageFilter.MaxFilter(grow))
    shades = Image.composite(ground, ground.filter(ImageFilter.MaxFilter(grow)), solid)
    line = ImageChops.subtract(wide.filter(ImageFilter.MaxFilter(9)), wide)
    alpha = np.asarray(wide, dtype=np.float32) * 0.86
    edge = np.asarray(line, dtype=np.float32) / 255
    grey = np.asarray(shades, dtype=np.float32)
    picture = np.zeros((detail, detail, 4), np.float32)
    for channel, tint in enumerate((0.98, 1.0, 1.03)):
        picture[..., channel] = np.clip(grey * tint, 0, 255) * (1 - edge) + 214 * edge
    picture[..., 3] = np.maximum(alpha, edge * 235)
    return Image.fromarray(picture.astype(np.uint8), 'RGBA'), {'posX': left, 'posY': top, 'scale': scale, 'generated': True}


def install_cs2(game, code, pak):
    from source2 import Vpk
    archives = [pak] + ([Vpk(game / 'maps' / f'{code}.vpk')] if (game / 'maps' / f'{code}.vpk').is_file() else [])
    # A community map brings its overview in its own archive.
    text = next((a.read(f'resource/overviews/{code}.txt') for a in archives if f'resource/overviews/{code}.txt' in a), None)

    def pictures(name):
        names = [f'{IMAGES}/{name}_radar_{kind}.vtex_c' for kind in ('psd', 'tga', 'png')]
        return [vtex_image(a.read(path)) for a in archives for path in names if path in a and a.available(path)]

    nav = f'maps/{code}.nav'
    polygons = zones_module().cs2_nav_polygons(archives[-1].read(nav)) if nav in archives[-1] else []
    found = pictures(code) if text else []
    if not found:
        return drawn(code, polygons)
    row, section = read_overview(text.decode('utf-8', 'replace'))
    # Cache and Cobblestone ship an old and a new picture: take the one that shows the ground of this version of the map.
    row['image'] = save(max(found, key=lambda picture: ground_shown(picture, polygons, row)) if len(found) > 1 else found[0],
                        f'{code}_radar.png')
    return with_lower(row, code, next(iter(pictures(f'{code}_{section}')), None) if section else None)


def ground_shown(picture, polygons, row):
    """How much of the walkable ground a radar picture has something drawn on, 0 to 1."""
    walkable = Image.new('L', (1024, 1024), 0)
    for polygon in polygons:
        ImageDraw.Draw(walkable).polygon([((x - row['posX']) / row['scale'], (row['posY'] - y) / row['scale']) for x, y, _ in polygon], fill=255)
    ground = np.asarray(walkable) > 0
    texels = np.asarray(picture.convert('RGBA').resize((1024, 1024))).astype(int)
    return float(((texels[..., 3] > 100) & (texels[..., :3].sum(axis=-1) > 90) & ground).sum()) / max(1, ground.sum())


def install_csgo(game, name):
    code = f'csgo_{name}'
    folder = game / 'resource/overviews'
    sheet, picture = folder / f'{name}.txt', folder / f'{name}_radar.dds'
    if not sheet.is_file() or not picture.is_file():
        nav = game / 'maps' / f'{name}.nav'
        areas = zones_module().csgo_nav_areas(nav.read_bytes()) if nav.is_file() else []
        return code, drawn(code, [corners for _, corners in areas])
    row, section = read_overview(sheet.read_text(encoding='utf-8', errors='replace'))
    row['image'] = save(Image.open(io.BytesIO(picture.read_bytes())), f'{code}_radar.png')
    lower = folder / f'{name}_{section}_radar.dds'
    return code, with_lower(row, code, Image.open(lower) if section and lower.is_file() else None)


def with_lower(row, code, picture):
    if picture:
        row['lower'] = save(picture, f'{code}_lower_radar.png')
    else:
        row.pop('lowerMax', None)
    return row


def drawn(code, polygons):
    if not polygons:
        print(f'{code}: no radar and no nav mesh to draw one from', file=sys.stderr)
        return None
    picture, row = draw_radar(polygons)
    row['image'] = save(picture, f'{code}_radar.png')
    return row


def main():
    parser = argparse.ArgumentParser(description='Install the radar pictures of Counter-Strike maps.')
    parser.add_argument('game', type=Path)
    parser.add_argument('maps', nargs='*')
    parser.add_argument('--csgo', action='store_true')
    options = parser.parse_args()
    rows = {}
    if options.csgo:
        names = options.maps or sorted(path.stem for path in (options.game / 'maps').glob('*.bsp') if re.match(r'(de|cs|ar|gd)_', path.stem))
        for name in names:
            code, row = install_csgo(options.game, name)
            rows[code] = row
    else:
        from source2 import Vpk
        pak = Vpk(options.game / 'pak01_dir.vpk')
        for code in options.maps:
            rows[code] = install_cs2(options.game, code, pak)
    # Read again right before writing: another tool may have added a row meanwhile.
    table_path = OUT / 'overviews.json'
    table = json.loads(table_path.read_text(encoding='utf-8')) if table_path.is_file() else {}
    table.update({code: row for code, row in rows.items() if row})
    table_path.write_text(json.dumps(table, indent=2), encoding='utf-8')
    for code, row in rows.items():
        print(code, json.dumps(row))


if __name__ == '__main__':
    main()
