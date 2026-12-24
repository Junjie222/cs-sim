"""Paint the finishes that CS2 keeps as a pattern and four colours.

A hydrographic, sprayed or anodized finish has no picture of its own. The game ships a pattern whose red, green and blue
say where the colours go, and mixes the finish while it runs. This does that mixing once, for each gun the finish library
lists, and writes the picture the app shows. It also notes in the manifest which finishes are drawn for the old gun body
(src/legacy-pov.mjs) and can put the game's own picture of the painted gun in the buy menu.

  a sprayed or airbrushed pattern is laid over the gun by position, the others over its sheet
  colour 0, then 1 by the pattern's red, 2 by its green and 3 by its blue, mixed as light
  the gun's own paint areas say where that goes: the red ones take the pattern, a hydrographic finish gives the blue ones
  colour 3, a sprayed one covers the green ones too, and the rest of the gun stays bare
  the newer kits of flat colours give each area its own colour and may lay a picture over one of them

usage: python tools/cs2/paint-finishes.py [--cs2 <folder>] [--viewer <Source2Viewer-CLI.exe>] [--kits 14,51] [--pictures] [--out <folder>]
"""
import argparse
import json
import math
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from cs2_game import HELP, game_folder  # noqa: E402
from library_path import game_files  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
SIDE = 2048
ITEMS = 'scripts/items/items_game.txt'
OLD_KITS = 'materials/models/weapons/customization/paints/vmats/'
SOLID, HYDROGRAPHIC, SPRAY, AIRBRUSH = 0, 1, 2, 5
PATTERN_STYLES = range(1, 7)
# The guns whose paint folder is not named after the weapon.
GUNS = {('old', 'cz75a'): 'cz_75', ('old', 'glock'): 'glock18', ('old', 'm249'): 'm249para', ('new', 'm4a1'): 'm4a4', ('old', 'm4a1_silencer'): 'm4a1_s',
        ('old', 'usp_silencer'): '223'}
# A sprayed finish that follows the size of the gun repeats in inches, once every this many.
SPRAY_INCHES = 36
# The laminate is drawn for the wood of one gun and says in its fourth channel where the metal is.
LAMINATE = 'laminate_ak47'
# Where an airbrushed fade starts along the gun, against the game's picture of the AWP.
AIRBRUSH_START = 0.2


class Game:
    """Files out of the game's archive, read through Source 2 Viewer into a folder that goes away."""

    def __init__(self, folder, viewer, work):
        self.vpk, self.viewer, self.work = Path(folder) / 'pak01_dir.vpk', viewer, Path(work)

    def run(self, *arguments):
        done = subprocess.run([str(self.viewer), '-i', str(self.vpk), *arguments], cwd=self.work, capture_output=True, text=True, encoding='utf8', errors='replace')
        return done.stdout

    def take(self, names, decode=True):
        wanted = [name for name in dict.fromkeys(names) if name and not self.path(name).is_file()]
        for start in range(0, len(wanted), 40):
            self.run('-f', ','.join(wanted[start:start + 40]), '-o', str(self.work), *(['-d'] if decode else []))
        return self

    def path(self, name):
        return self.work / re.sub(r'\.vtex_c$', '.exr' if '_pos_pfm' in name else '.png', name)

    def positions(self, name):
        """Where on the gun each texel of its sheet lies: across, along and up, as a share of its length."""
        try:
            os.environ.setdefault('OPENCV_IO_ENABLE_OPENEXR', '1')
            import cv2
        except ImportError as error:
            raise FileNotFoundError('a finish laid over the gun needs opencv-python') from error
        data = cv2.imread(str(self.path(name)), cv2.IMREAD_UNCHANGED)
        if data is None:
            raise FileNotFoundError(f'{name} could not be read. Verify the game files in Steam.')
        return cv2.resize(data[..., 2::-1], (SIDE, SIDE), interpolation=cv2.INTER_LINEAR)

    def picture(self, name):
        path = self.path(name)
        if not path.is_file():
            raise FileNotFoundError(f'{name} could not be read. Verify the game files in Steam.')
        return Image.open(path)

    def text(self, names):
        """The data of resources as text, by name."""
        found = {}
        for start in range(0, len(names), 40):
            for part in re.split(r'(?:^|\n)\[\d+/\d+\] ', self.run('-f', ','.join(names[start:start + 40]), '-b', 'DATA'))[1:]:
                name, _, body = part.partition('\n')
                found[name.strip()] = body
        return found


def paint_kits(text):
    """(id, name) -> the lines of a kit in items_game.txt."""
    kits = {}
    for kit in re.finditer(r'\n\t\t"(\d+)"\s*\n\t\t\{(.*?)\n\t\t\}', text[text.index('"paint_kits"'):], re.S):
        name = re.search(r'"name"\s+"([^"]+)"', kit.group(2))
        if name:
            kits.setdefault((kit.group(1), name.group(1)), dict(re.findall(r'\n\t\t\t"(\w+)"\s+"([^"]*)"', kit.group(2))))
    return kits


def to_light(value):
    value = np.asarray(value, np.float32)
    return np.where(value <= 0.04045, value / 12.92, ((value + 0.055) / 1.055) ** 2.4)


def to_screen(value):
    value = np.clip(value, 0, 1)
    return np.where(value <= 0.0031308, value * 12.92, 1.055 * np.maximum(value, 1e-9) ** (1 / 2.4) - 0.055)


def material_settings(text):
    """The numbers and pictures of a material (vmat_c)."""
    settings = {}
    for name, value in re.findall(r'm_name = "(\w+)"\s+m_(?:n|fl|p)?[vV]alue = (resource:"[^"]*"|\[[^\]]*\]|[-\d.]+)', text):
        if value.startswith('resource'):
            settings[name] = value.split('"')[1] + '_c'
        elif value.startswith('['):
            settings[name] = [float(part) for part in re.findall(r'[-\d.]+', value)]
        else:
            settings[name] = float(value)
    return settings


def composite_settings(text):
    """The same out of a kit made in the workshop tools (vcompmat_c). Its colours are bytes."""
    settings = {}
    for part in re.split(r'm_strName = ', text)[1:]:
        name = re.match(r'"([^"]*)"', part).group(1)
        # The first mention holds the kit's value; the ones after it list the choices of the shader.
        if name in settings:
            continue
        picture = re.search(r'm_strTextureRuntimeResourcePath = (?:resource_name:)?"([^"]*)"', part)
        colour = re.search(r'm_cValueColor4 = \[([^\]]*)\]', part)
        flag = re.search(r'm_bValueBoolean = (true|false)', part)
        whole = re.search(r'm_nValueIntX = (-?\d+)', part)
        numbers = [re.search(rf'm_flValueFloat{axis} = (\S+)', part) for axis in 'XY']
        if picture and picture.group(1):
            settings[name] = picture.group(1) + '_c'
        elif colour:
            settings[name] = [int(value) / 255 for value in colour.group(1).split(',')[:3]]
        elif flag:
            settings[name] = float(flag.group(1) == 'true')
        elif numbers[0]:
            values = [float(number.group(1)) for number in numbers if number]
            settings[name] = values if len(values) > 1 else values[0]
        elif whole:
            settings[name] = float(whole.group(1))
    template = re.search(r'templates/(\w+?)_extended_template', text)
    settings['style'] = {'so': SOLID, 'hy': HYDROGRAPHIC, 'sp': SPRAY}.get(template.group(1)) if template else None
    return settings


def resize(image, size, how):
    """Every channel on its own: the fourth is data, and a common resize would darken the colours by it."""
    return Image.merge(image.mode, [band.resize(size, how) for band in image.split()])


def sheet_places():
    y, x = (np.mgrid[:SIDE, :SIDE].astype(np.float32) + 0.5) / SIDE
    return x, y


def spread(image, scale, turn, shift, places=None, hold=False):
    """A pattern repeated over the sheet, or over `places` on the gun. A drawn pixel averages the texels it covers."""
    texels = max(1, round(scale * image.width / SIDE))
    if texels > 1:
        image = resize(image, (max(1, image.width // texels), max(1, image.height // texels)), Image.BOX)
    pixels = np.asarray(image, np.float32) / 255
    height, width = pixels.shape[:2]
    x, y = places or sheet_places()
    cos, sin = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    u, v = (cos * x - sin * y) * scale + shift[0], (sin * x + cos * y) * scale + shift[1]
    if hold:
        u, v = np.clip(u, 0.5 / width, 1 - 0.5 / width), np.clip(v, 0.5 / height, 1 - 0.5 / height)
    u, v = u % 1 * width - 0.5, v % 1 * height - 0.5
    left, top = np.floor(u).astype(int), np.floor(v).astype(int)
    across, down = (u - left)[..., None], (v - top)[..., None]
    at = lambda i, j: pixels[j % height, i % width]  # noqa: E731
    return (at(left, top) * (1 - across) + at(left + 1, top) * across) * (1 - down) + (at(left, top + 1) * (1 - across) + at(left + 1, top + 1) * across) * down


def spray(image, scale, turn, shift, positions):
    """A pattern sprayed from the side, from above and from the front, each on the faces that look that way."""
    faces = np.abs(np.cross(np.gradient(positions, axis=1), np.gradient(positions, axis=0))) ** 4
    faces /= np.maximum(faces.sum(axis=-1, keepdims=True), 1e-30)
    across, along, up = (positions[..., index] for index in range(3))
    sides = [spread(image, scale, turn, shift, places) for places in ((along, up), (across, up), (along, across))]
    return sum(side * faces[..., index:index + 1] for index, side in enumerate(sides))


def sheet(image, mode='RGB'):
    image = image.convert(mode)
    return np.asarray(image if image.size == (SIDE, SIDE) else resize(image, (SIDE, SIDE), Image.LANCZOS if image.width > SIDE else Image.BICUBIC), np.float32) / 255


def mix(colours, by):
    out = np.broadcast_to(colours[0], (*by.shape[:2], 3))
    for index in range(3):
        out = out + (colours[index + 1] - out) * by[..., index:index + 1]
    return out


def paint(settings, gun, game):
    """The picture of a finish on the sheet of its gun."""
    bare = to_light(sheet(game.picture(gun['g_tColor'])))
    own_areas = settings.get('g_bOverrideDefaultMasks') and settings.get('g_tPaintByNumberMasks')
    areas = sheet(game.picture(own_areas or gun['g_tMasks']))
    colours = [to_light(settings[f'g_vColor{index}'][:3]) for index in range(4)]
    scale, turn = settings.get('g_flPatternTexCoordScale', 1), settings.get('g_flPatternTexCoordRotation', 0)
    shift = (settings.get('g_vPatternTexCoordOffset') or [0, 0])[:2]
    follows = not settings.get('g_bIgnoreWeaponSizeScale')
    on_sheet = scale * (gun['g_flUvScale1'] if follows else 1)
    style = settings['style']
    if style == SOLID:
        out = mix(colours, areas)
        if settings.get('g_bUseOverlay'):
            over = game.picture(settings['g_tOverlay']).convert('RGBA')
            over = spread(over, on_sheet, turn, shift) if settings.get('g_bOverlayUsesPatternUVs') else sheet(over, 'RGBA')
            only = int(settings.get('F_OVERLAY_MASK', 0))
            red, green, blue = (areas[..., index:index + 1] for index in range(3))
            where = [1, (1 - red) * (1 - green) * (1 - blue), red, green, blue][only] * over[..., 3:] * settings.get('g_fOverlayStrength', 1)
            out = out + (to_light(over[..., :3]) * settings.get('g_fOverlayBrightness', 1) - out) * where
        return to_screen(out)
    pattern = game.picture(settings['g_tPattern']).convert('RGBA')
    if style == SPRAY:
        pattern = spray(pattern, scale * (gun['g_flWeaponLength1'] / SPRAY_INCHES if follows else 1), turn, shift, game.positions(gun['g_tPosition']))
    elif style == AIRBRUSH:
        across, along, up = np.moveaxis(game.positions(gun['g_tPosition']), -1, 0)
        pattern = spread(pattern, scale, turn, (shift[0] + AIRBRUSH_START, shift[1]), (up, along), hold=True)
    else:
        pattern = spread(pattern, on_sheet, turn, shift)
    bright = settings.get('g_flColorBrightness', 1)
    out = mix(colours, pattern) * bright
    if LAMINATE in settings['g_tPattern']:
        return to_screen(bare + (out - bare) * (pattern[..., 3:] < 0.4))
    red, green, blue = (areas[..., index:index + 1] for index in range(3))
    body = np.maximum(red, green * (1 - blue)) if style == SPRAY else red
    painted = bare + (out - bare) * body
    if style == HYDROGRAPHIC:
        flat = blue * (1 - green) * (1 - red)
        painted = painted + (colours[3] * bright - painted) * flat
    return to_screen(painted)


def pictures(game, listed, out):
    """The game's own picture of each painted gun, on nothing, as the buy menu's two sizes."""
    names = {finish['id']: f"panorama/images/econ/default_generated/{finish['weapon']}_{finish['kitName']}_light_png.vtex_c" for finish in listed}
    game.take(names.values())
    missing = 0
    for ident, name in names.items():
        if not game.path(name).is_file():
            missing += 1
            continue
        image = game.picture(name).convert('RGBA')
        image = image.crop(image.getbbox())
        for file, size in (('preview.png', (384, 256)), ('swatch.png', (144, 96))):
            small = image.copy()
            small.thumbnail((size[0] - 8, size[1] - 8), Image.LANCZOS)
            card = Image.new('RGBA', size)
            card.paste(small, ((size[0] - small.width) // 2, (size[1] - small.height) // 2))
            replace(out / ident / file, lambda path, card=card: card.save(path, 'PNG'))
    print(f'{len(names) - missing} pictures of painted guns, {missing} missing')


def replace(path, save):
    """The library may share its files with a backup, so a file is replaced and never written into."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fresh = path.with_name(path.name + '.new')
    save(fresh)
    fresh.replace(path)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--cs2', help=HELP)
    parser.add_argument('--viewer', default=ROOT / 'build/counter-strike-export/source2viewer-cli/Source2Viewer-CLI.exe', type=Path)
    parser.add_argument('--library', default=game_files('assets/finishes'), type=Path, help='the finish library, with its manifest.json')
    parser.add_argument('--out', type=Path, help='where to write (default: the library)')
    parser.add_argument('--kits', help='only these ids')
    parser.add_argument('--pictures', action='store_true', help="also take the game's pictures of the painted guns for the buy menu")
    options = parser.parse_args(argv)
    out = options.out or options.library
    manifest = json.loads((options.library / 'manifest.json').read_text(encoding='utf8'))
    listed = [finish for finishes in manifest['slots'].values() for finish in finishes]
    chosen = set(options.kits.split(',')) if options.kits else None
    with tempfile.TemporaryDirectory(prefix='finishes-') as work:
        game = Game(game_folder(options.cs2), options.viewer.resolve(), work)
        kits = paint_kits(game.take([ITEMS], decode=False).path(ITEMS).read_text(encoding='utf8', errors='replace'))
        jobs = []
        for finish in listed:
            kit = kits.get((finish['id'], finish['kitName']))
            if not kit:
                continue
            old = kit.get('use_legacy_model') == '1'
            finish.pop('oldModel', None)
            if old:
                finish['oldModel'] = True
            if int(kit.get('style', 0)) in PATTERN_STYLES and (not chosen or finish['id'] in chosen):
                path = kit.get('composite_material_path')
                jobs.append((finish, old, path + '_c' if path else f"{OLD_KITS}{finish['kitName']}.vmat_c"))
        guns = {}
        for name in re.findall(r'\S+_composite_inputs\.vmat_c', game.run('-l')):
            short = re.sub(r'^weapon_|_composite_inputs\.vmat_c$', '', name.rsplit('/', 1)[1])
            guns['old' if name.startswith('materials/') else 'new', short] = name

        def inputs(finish, old):
            age, weapon = 'old' if old else 'new', finish['weapon'].removeprefix('weapon_')
            weapon = GUNS.get((age, weapon), weapon)
            return next((name for (when, gun), name in guns.items() if when == age and re.fullmatch(rf'[a-z]+_{weapon}', gun)), None)

        texts = game.text(list(dict.fromkeys(name for finish, old, kit in jobs for name in (kit, inputs(finish, old)) if name)))
        painted = {}
        for finish, old, name in jobs:
            text, gun = texts.get(name), texts.get(inputs(finish, old))
            if not text or not gun:
                print(f"{finish['name']} ({finish['kitName']}): {name if not text else inputs(finish, old)} could not be read")
                continue
            settings = composite_settings(text) if name.endswith('.vcompmat_c') else material_settings(text)
            settings.setdefault('style', int(settings.get('F_PAINT_STYLE', 0)))
            painted[finish['id']] = (finish, settings, material_settings(gun))
        game.take([value for _, settings, gun in painted.values() for value in (settings.get('g_tPattern'), settings.get('g_tOverlay') if settings.get('g_bUseOverlay') else None,
                   settings.get('g_tPaintByNumberMasks') if settings.get('g_bOverrideDefaultMasks') else None, gun['g_tColor'], gun['g_tMasks'],
                   gun['g_tPosition'] if settings['style'] in (SPRAY, AIRBRUSH) else None)])
        done = 0
        for ident, (finish, settings, gun) in painted.items():
            try:
                picture = Image.fromarray((paint(settings, gun, game) * 255 + 0.5).astype(np.uint8))
            except (FileNotFoundError, KeyError) as error:
                print(f"{finish['name']} ({finish['kitName']}): {error}")
                continue
            replace(out / ident / 'color.png', lambda path: picture.save(path, 'PNG', compress_level=6))
            finish['colorUrl'] = f'{ident}/color.png'
            done += 1
        if options.pictures:
            pictures(game, listed, out)
        replace(out / 'manifest.json', lambda path: path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf8'))
        print(f"{done} of {len(jobs)} painted; {sum('oldModel' in finish for finish in listed)} of {len(listed)} finishes are drawn for the old gun")
        return 0 if done == len(jobs) else 1


if __name__ == '__main__':
    raise SystemExit(main())
