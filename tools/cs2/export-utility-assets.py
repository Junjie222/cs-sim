"""Packs what CS2's grenades look like into two textures for src/utility-fx.mjs.

    py -3 tools/cs2/export-utility-assets.py [--s2v <Source2Viewer-CLI.exe>] [--cs2 <CS2 folder> | --vpk <pak01_dir.vpk>] [--work <folder>]
                                               [--table <file>]

Decompiles the game's own flipbooks and noise (or reuses a decompiled copy in --work), then writes:
  assets/utility/sprites.webp  16 x 14 cells of 128 px: fire, explosion and smoke flipbooks, 16 evenly spaced frames each,
                               and single flares, sparks and debris
  assets/utility/noise.png     the noise CS2's smoke is made of, 64 slices of 64 x 64 in 8 rows: red large billows,
                               green small ones, blue a soft cloud
  src/utility-sprites.mjs      where each flipbook starts
Both pictures stay out of git, like the other CS2 textures.
"""
import argparse
import json
import subprocess
import sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cs2_game import HELP as CS2_HELP, game_vpk  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from library_path import game_files  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
CELL, MARGIN, COLUMNS, FRAMES = 128, 2, 16, 16
PARTICLE = 'materials/particle/'
# name in the table, file, sequences
BOOKS = [
    ('fire', 'fire_small_sim/fire_small_sim_b', [0, 1, 2, 3]),        # the flames of a molotov on the floor
    ('fireWhite', 'fire_small_sim/fire_small_sim_a', [0, 1]),         # an incendiary's
    ('gas', 'fire_gas/fire_gas_batch_b', [0]),                        # the burst when the bottle breaks
    ('surface', 'fire_onsurface/fire_onsurface', [0]),                # fire creeping over the floor
    ('blast', 'explosion_fireballs/explosion_fireball_01', [0, 1]),   # an HE: red its smoke, green its glow
    ('burst', 'simulated/smoke/smoke_gr_burst_10', [0]),              # a smoke popping
    ('puff', 'smoke/smokeburst/smokeloop_i_0', [0]),                  # rolling smoke
    ('steam', 'smoke/steam/steam', [0]),                              # thin smoke rising from a fire
]
SINGLES = [('flare', 'particle_flares/particle_flare_001'), ('glow', 'particle_flares/aircraft_white'),
           *[(f'flek{n}', f'impact/fleks_seq{n * 5}') for n in range(6)],
           *[(f'ember{n}', f'impact/fleks_ember_seq{n * 9}') for n in range(4)],
           *[(f'spark{n}', f'sparks/sparks_seq{n * 2}') for n in range(4)]]
FOLDERS = ['fire_small_sim/', 'fire_gas/', 'fire_onsurface/', 'explosion_fireballs/', 'simulated/smoke/smoke_gr_burst_10',
           'smoke/smokeburst/smokeloop_i_0', 'smoke/steam/', 'particle_flares/', 'impact/fleks', 'sparks/sparks']
NOISE = 'materials/dev/noise/worley_perlin'


def fit(image):
    """A frame in its cell, with a clear border so neighbours do not show through when it is drawn small."""
    size = CELL - 2 * MARGIN
    cell = Image.new('RGBA', (CELL, CELL), (0, 0, 0, 0))
    # Resized with the colour multiplied by alpha, or the hidden colour of clear pixels would make a fringe.
    image = image.convert('RGBa').resize((size, size), Image.LANCZOS)
    cell.paste(image.convert('RGBA'), (MARGIN, MARGIN))
    return cell


def frames_of(folder, name, sequence):
    found = []
    while (path := folder / f'{name}_seq{sequence}_{len(found)}.png').exists():
        found.append(path)
    if not found:
        sys.exit(f'No frames of {name}, sequence {sequence}, in {folder}')
    return [found[round(n * (len(found) - 1) / (FRAMES - 1))] for n in range(FRAMES)]


def blast_frame(folder, name, path):
    """The smoke of an explosion in red and the fire inside it in green: the game tints and fades the two apart."""
    base = Image.open(path).convert('RGBA')
    heat = folder / 'explosion_fireballs/heat' / path.name.replace('explosion_fireball_01', 'explosion_fireball_01_heat')
    smoke = folder / 'explosion_fireballs/smoke' / path.name.replace('explosion_fireball_01', 'explosion_fireball_01_smoke')
    sequence, frame = path.stem.split('_seq')[1].split('_')
    if not heat.exists():  # the heat has half as many frames
        heat = heat.with_name(f'explosion_fireball_01_heat_seq{sequence}_{int(frame) // 2}.png')
    red = Image.open(smoke).convert('RGBA').getchannel('R').resize(base.size)
    green = Image.open(heat).convert('RGB').getchannel('G').resize(base.size)
    return Image.merge('RGBA', (red, green, red, base.getchannel('A')))


def noise_volume(folder, size=64):
    slices = lambda n, tag: next(folder.glob(f'worley_perlin_z{n:04d}_tga_{tag}.png'))
    tags = sorted({path.stem.split('_tga_')[1] for path in folder.glob('worley_perlin_z0000_tga_*.png')})
    # The two halves of the texture are told apart by their alpha: the second has none.
    first = next(tag for tag in tags if Image.open(slices(0, tag)).getchannel('A').getextrema() != (255, 255))
    volume = []
    for n in range(size):
        pair = []
        for z in (2 * n, 2 * n + 1):
            red, _, blue, alpha = Image.open(slices(z, first)).split()
            pair.append(Image.merge('RGB', (alpha, red, blue)))
        volume.append(Image.blend(*pair, 0.5).resize((size, size), Image.BOX))
    sheet = Image.new('RGB', (size * 8, size * 8))
    for n, layer in enumerate(volume):
        sheet.paste(layer, (n % 8 * size, n // 8 * size))
    # Every channel uses the whole range.
    channels = []
    for channel in sheet.split():
        low, high = channel.getextrema()
        channels.append(channel.point(lambda value, low=low, high=high: round((value - low) * 255 / (high - low))))
    return Image.merge('RGB', channels)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--s2v', default=str(ROOT / 'build/counter-strike-export/source2viewer-cli/Source2Viewer-CLI.exe'))
    parser.add_argument('--cs2', help=CS2_HELP)
    parser.add_argument('--vpk', help='pak01_dir.vpk to read instead of the one in the CS2 folder')
    parser.add_argument('--work', default=str(ROOT / 'build/cs2-utility'))
    parser.add_argument('--table', type=Path, default=ROOT / 'src/utility-sprites.mjs')
    args = parser.parse_args()
    work = Path(args.work)
    folder = work / PARTICLE
    for part in [PARTICLE + name for name in FOLDERS] + [NOISE]:
        parent = (work / part) if part.endswith('/') else (work / part).parent
        if not parent.exists() or not any(parent.rglob('*.png')):
            subprocess.run([args.s2v, '-i', args.vpk or str(game_vpk(args.cs2)), '-f', part, '-d', '-o', str(work), '-q'], check=True)

    cells, table = [], {}
    for name, file, sequences in BOOKS:
        table[name] = len(cells)
        for sequence in sequences:
            for path in frames_of(folder, file, sequence):
                cells.append(fit(blast_frame(folder, file, path) if name == 'blast' else Image.open(path)))
    for name, file in SINGLES:
        table.setdefault(name.rstrip('0123456789'), len(cells))
        cells.append(fit(Image.open(folder / f'{file}.png')))
    rows = -(-len(cells) // COLUMNS)
    atlas = Image.new('RGBA', (CELL * COLUMNS, CELL * rows), (0, 0, 0, 0))
    for index, cell in enumerate(cells):
        atlas.paste(cell, (index % COLUMNS * CELL, index // COLUMNS * CELL))

    out = game_files('assets/utility')
    out.mkdir(parents=True, exist_ok=True)
    atlas.save(out / 'sprites.webp', quality=90, alpha_quality=95, method=6, exact=True)
    noise_volume(work / 'materials/dev/noise').save(out / 'noise.png', optimize=True)
    text = (
        '// Generated by tools/cs2/export-utility-assets.py: the first cell of each flipbook in assets/utility/sprites.webp.\n'
        f'// A flipbook has {FRAMES} frames and the next variant of it follows right after; flek, ember and spark are single pictures.\n'
        f'export const SPRITE_COLUMNS = {COLUMNS}, SPRITE_ROWS = {rows}, SPRITE_FRAMES = {FRAMES};\n'
        f'export const SPRITES = Object.freeze({json.dumps(table)});\n'
    )
    args.table.write_text(text, encoding='utf-8', newline='')
    print(f'{len(cells)} cells -> {out / "sprites.webp"}')


if __name__ == '__main__':
    main()
