"""The light that falls on what moves in a CS:GO map: vrad's ambient cubes (the leaf ambient lighting lumps) as one even grid.

The engine lights players, held weapons and dropped ones from the cubes of the leaf they stand in, plus the lamps near them
and the sun where it reaches them. The app reads them from a 3D texture (src/map-ambient.mjs), so they are resampled here: a cube per cell, over
the part of the map people can stand in. `ambient` in environment.json holds
  size [x, y, z], origin (the low corner, Source units), step (a cell's edges), range (the light 254 stands for) and
  cubes: base64 of gzipped bytes [face +x +y +z -x -y -z][z][y][x][r g b], each 254 * sqrt(light / range).
The lamps are added to the cubes; the sun is not.

usage: python ambient.py <map.bsp> <map pack> <backup folder> <pak01_dir.vpk> <archive cache>
(adds it, and the materials the map's fog leaves alone, to a pack that is already installed)
"""
import base64
import gzip
import hashlib
import importlib.util
import json
import os
import shutil
import sys
from pathlib import Path

import numpy as np

import vbsp
import vmt
from map_rules import lamp_fall, sample_weights

STEP = (64.0, 64.0, 48.0)
# The reader takes a megabyte of JSON, and a colour table needs its part of it.
ROOM = 720_000
FACES = (0, 2, 4, 1, 3, 5)      # the lump has +x -x +y -y +z -z
LUMP_WORLDLIGHTS, LUMP_WORLDLIGHTS_HDR = 15, 54
WORLD_LIGHT = np.dtype([('origin', '<f4', 3), ('intensity', '<f4', 3), ('normal', '<f4', 3), ('shadow', '<f4', 3), ('cluster', '<i4'),
                        ('type', '<i4'), ('style', '<i4'), ('stopdot', '<f4'), ('stopdot2', '<f4'), ('exponent', '<f4'), ('radius', '<f4'),
                        ('constant', '<f4'), ('linear', '<f4'), ('quadratic', '<f4'), ('flags', '<i4'), ('texinfo', '<i4'), ('owner', '<i4')])
SURFACE, POINT, SPOT = 0, 1, 2
IN_CUBES = 1                    # the flag of a light that is in the cubes already
# A lamp's light on a cell is left out below this, and no cell is taken to be nearer to it than half a cell.
FAINT, NEAR = 0.012, 32.0


def nav_corners(nav):
    """The corners of every nav area (n, 3), or None."""
    if not nav:
        return None
    path = Path(__file__).resolve().parent.parent / 'cs2' / 'extract-map-zones.py'
    spec = importlib.util.spec_from_file_location('map_zones', path)
    zones = importlib.util.module_from_spec(spec)
    if str(path.parent) not in sys.path:
        sys.path.append(str(path.parent))
    spec.loader.exec_module(zones)
    rows = [corners for _, corners in zones.csgo_nav_areas(nav)]
    return np.asarray(rows, np.float64).reshape(-1, 3) if rows else None


def leaves_at(bsp, points):
    """The leaf of every point."""
    nodes, planes = bsp.nodes, bsp.planes
    at = np.zeros(len(points), np.int64)
    walking = np.arange(len(points))
    while len(walking):
        node = nodes[at[walking]]
        plane = planes[node['plane']]
        behind = (plane['normal'] * points[walking]).sum(1) - plane['dist'] < 0
        at[walking] = np.where(behind, node['children'][:, 1], node['children'][:, 0])
        walking = walking[at[walking] >= 0]
    return -1 - at


def cubes_at(bsp, points):
    """The baked cubes (n, 6, 3) at the points, NaN where a leaf has none (solid)."""
    hdr = bsp.lumps[vbsp.LUMP_AMBIENT_LIGHTING_HDR][1] > 0
    index = bsp.array(vbsp.LUMP_AMBIENT_INDEX_HDR if hdr else vbsp.LUMP_AMBIENT_INDEX, vbsp.AMBIENT_INDEX)
    samples = bsp.array(vbsp.LUMP_AMBIENT_LIGHTING_HDR if hdr else vbsp.LUMP_AMBIENT_LIGHTING, vbsp.AMBIENT_SAMPLE)
    out = np.full((len(points), 6, 3), np.nan, np.float32)
    leaves = leaves_at(bsp, points)
    order = np.argsort(leaves, kind='stable')
    for rows in np.split(order, np.nonzero(np.diff(leaves[order]))[0] + 1):
        leaf = int(leaves[rows[0]]) if len(rows) else -1
        if leaf < 0 or leaf >= len(index) or not index[leaf]['count'] or int(bsp.leafs[leaf]['contents']) & 1:
            continue
        found = samples[index[leaf]['first']:index[leaf]['first'] + index[leaf]['count']]
        if not len(found):
            continue
        low, high = bsp.leafs[leaf]['min'].astype(np.float64), bsp.leafs[leaf]['max'].astype(np.float64)
        at = low + np.stack([found['x'], found['y'], found['z']], 1) / 255.0 * (high - low)
        weight = sample_weights(((points[rows][:, None] - at) ** 2).sum(2))
        light = vbsp.light_to_linear(found['cube']).reshape(len(found), -1) * 255
        out[rows] = (weight @ light / weight.sum(1, keepdims=True)).reshape(-1, 6, 3)
    return out


class Coarse:
    """What is solid on an even 16-unit grid: rules most rays out before the tree is asked."""
    def __init__(self, bsp, points, step=16.0):
        self.low, self.step = points.min(0) - 64, step
        self.size = np.ceil((points.max(0) + 64 - self.low) / step).astype(int)
        self.solid = np.zeros(self.size.prod(), bool)
        contents = (bsp.leafs['contents'] & 1).astype(bool)
        for rows in np.array_split(np.arange(len(self.solid)), max(1, len(self.solid) // 500_000)):
            at = np.stack(np.unravel_index(rows, self.size), 1)
            self.solid[rows] = contents[leaves_at(bsp, self.low + (at + 0.5) * step)]

    def at(self, points):
        cell = np.floor((points - self.low) / self.step).astype(int)
        inside = ((cell >= 0) & (cell < self.size)).all(1)
        out = np.zeros(len(points), bool)
        out[inside] = self.solid[np.ravel_multi_index(cell[inside].T, self.size)]
        return out


def walk(origin, points, blocked, step, start):
    """Which points a lamp sees, asking `blocked` every `step` units from `start` on."""
    way = points - origin
    far = np.sqrt((way ** 2).sum(1))
    clear = np.ones(len(points), bool)
    for at in np.arange(start, far.max() if len(far) else 0, step):
        going = np.nonzero(clear & (far > at))[0]
        if not len(going):
            break
        clear[going] = ~blocked(origin + way[going] * (at / far[going])[:, None])
    return clear


def open_between(bsp, coarse, origin, points):
    """Whether nothing of the world stands between a lamp and each point. The first steps leave the lamp's own housing."""
    solid = (bsp.leafs['contents'] & 1).astype(bool)
    clear = walk(origin, points, coarse.at, 16.0, 24.0)
    clear[clear] = walk(origin, points[clear], lambda at: solid[leaves_at(bsp, at)], 12.0, 12.0)
    return clear


def add_lamps(bsp, points, cubes):
    """Put the light of the map's lamps into the cubes. The ones the compiler baked into them hold the bounced light alone; the game
    adds the lamps near a model while it draws."""
    lump = LUMP_WORLDLIGHTS_HDR if bsp.lumps[LUMP_WORLDLIGHTS_HDR][1] else LUMP_WORLDLIGHTS
    lit = np.nonzero(~np.isnan(cubes[:, 0, 0]))[0]
    coarse = Coarse(bsp, points)
    for lamp in bsp.array(lump, WORLD_LIGHT):
        if lamp['type'] not in (SURFACE, POINT, SPOT) or lamp['style'] or lamp['flags'] & IN_CUBES:
            continue
        origin, power = lamp['origin'].astype(np.float64), float(lamp['intensity'].max())
        way = origin - points[lit]
        square = np.maximum((way ** 2).sum(1), NEAR ** 2)
        far = np.sqrt(square)
        way /= np.maximum(np.sqrt((way ** 2).sum(1)), 1e-6)[:, None]
        # `way` goes from the cell to the lamp, against the way the lamp shines.
        along = -(way @ lamp['normal'].astype(np.float64))
        fall = lamp_fall(lamp, far, square, along, SURFACE, POINT, SPOT)
        near = np.nonzero(fall * power > FAINT)[0]
        near = near[open_between(bsp, coarse, origin, points[lit[near]])]
        for axis in range(3):
            for face, sign in ((axis * 2, 1), (axis * 2 + 1, -1)):
                cubes[lit[near], face] += (np.maximum(way[near, axis] * sign, 0) * fall[near])[:, None] * lamp['intensity']
    return cubes


def spread(grid, steps=3):
    """Fill the cells without light from their neighbours, so that the filtering next to a wall does not mix in black."""
    for _ in range(steps):
        empty = np.isnan(grid[..., 0, 0])
        if not empty.any() or empty.all():
            break
        total, count = np.zeros(grid.shape, np.float32), np.zeros(grid.shape[:3], np.float32)
        lit, known = np.where(empty[..., None, None], 0, grid), (~empty).astype(np.float32)
        for axis in range(3):
            for way in (1, -1):
                into, source = [slice(None)] * 3, [slice(None)] * 3
                into[axis], source[axis] = (slice(1, None), slice(None, -1)) if way > 0 else (slice(None, -1), slice(1, None))
                total[tuple(into)] += lit[tuple(source)]
                count[tuple(into)] += known[tuple(source)]
        fill = empty & (count > 0)
        grid[fill] = total[fill] / count[fill][:, None, None]
    return np.nan_to_num(grid, nan=0.0)


def ambient_grid(bsp, nav=None):
    """The `ambient` entry of environment.json, or None for a map without baked cubes."""
    corners = nav_corners(nav)
    if corners is None:
        corners = [vbsp.vector(row, 'origin') for row in bsp.entities if vbsp.first(row.get('classname')) in
                   ('info_player_terrorist', 'info_player_counterterrorist', 'info_deathmatch_spawn')]
        margin = np.array([1536.0, 1536.0, 512.0])
    else:
        margin = np.array([192.0, 192.0, 128.0])
    if not len(corners):
        return None
    world = bsp.models[0]
    low = np.maximum(np.min(corners, 0) - margin, world['min'])
    high = np.minimum(np.max(corners, 0) + margin + (0, 0, 192), world['max'])
    scale = 1.0
    while True:
        step = np.array(STEP) * scale
        size = np.maximum(2, np.ceil((high - low) / step).astype(int))
        if size.prod() <= 400_000:
            axes = [low[i] + (np.arange(size[i]) + 0.5) * step[i] for i in range(3)]
            z, y, x = np.meshgrid(axes[2], axes[1], axes[0], indexing='ij')
            points = np.stack([x, y, z], -1).reshape(-1, 3)
            cubes = cubes_at(bsp, points)
            if np.isnan(cubes[:, 0, 0]).all():
                return None
            # The lamps take a while: only a grid that fits without them gets them.
            for lamps in (False, True):
                cubes = add_lamps(bsp, points, cubes) if lamps else cubes
                # Right under a lamp the light runs far past white; it must not cost the dark corners their levels.
                top = min(4.0, float(np.nanpercentile(cubes[~np.isnan(cubes[:, 0, 0])].max((1, 2)), 99.95)))
                grid = spread(cubes.reshape(size[2], size[1], size[0], 6, 3).copy())
                # 128 levels: the last bit is noise that packs badly, and a finer grid is worth more.
                data = np.round(np.sqrt(np.clip(grid / max(top, 1e-4), 0, 1)) * 127).astype(np.uint8) * 2
                packed = base64.b64encode(gzip.compress(np.moveaxis(data[..., FACES, :], 3, 0).tobytes(), 9, mtime=0)).decode('ascii')
                if len(packed) > ROOM:
                    break
            else:
                return {'size': [int(v) for v in size], 'origin': [round(float(v), 2) for v in low], 'step': [round(float(v), 2) for v in step],
                        'range': round(top, 5), 'cubes': packed}
        scale *= 1.12


def unfogged(files, bsp):
    """The glTF names of the map's materials that its fog leaves alone ($nofog)."""
    from materials import material_label
    from studiomdl import Model
    names = {(name.lower(),) for name in bsp.material_names}
    version, data = bsp.game_lumps().get('sprp', (0, b''))
    for name in vbsp.parse_static_props(version, data)[0] if len(data) else []:
        found = files.read(name)
        try:
            model = Model(found) if found is not None else None
        except (ValueError, IndexError):
            model = None
        names.update(tuple(model.material_paths(index)) for index in range(len(model.materials) if model else 0))
    out = set()
    for paths in names:
        for path in paths:
            source = vmt.load(files, path)
            if source.found:
                if source.flag('$nofog'):
                    out.add(material_label(path, source))
                break
    return sorted(out)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


# CS_ENVIRONMENT_MAX_BYTES in src/cs-environment.mjs.
MOST_BYTES = 1024 * 1024


def change_environment(pack, backup, changes):
    """Puts entries into an installed pack's environment.json, after keeping a copy of it."""
    manifest_path = pack / 'map-manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8-sig'))
    layer = manifest['layers']['source_environment']
    target = pack / layer['file']
    if digest(target) != layer['sha256']:
        sys.exit(f'{target} is not the file its manifest names')
    kept = backup / pack.name
    for path in (manifest_path, target):
        copy = kept / path.relative_to(pack)
        if not copy.exists():
            copy.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, copy)
    document = json.loads(target.read_text(encoding='utf-8'))
    document.update(changes)
    staging = target.with_name(target.name + '.staging')
    staging.write_text(json.dumps({name: value for name, value in document.items() if value is not None}, separators=(',', ':')), encoding='utf-8')
    # The app refuses a bigger one, and the map would lose all of it.
    if staging.stat().st_size > MOST_BYTES:
        staging.unlink()
        sys.exit(f'{pack.name}: no room for {", ".join(changes)} in environment.json')
    layer['sha256'] = digest(staging)
    listing = manifest_path.with_name(manifest_path.name + '.staging')
    listing.write_text(json.dumps(manifest, indent=2), encoding='utf-8')
    os.replace(staging, target)
    os.replace(listing, manifest_path)


def main(source, pack, backup, archives, cache):
    from vpkfile import GameFiles, Vpk
    bsp = vbsp.Bsp(source)
    clear = unfogged(GameFiles(bsp.pak, Vpk(archives, cache=cache)), bsp)
    nav = source.with_suffix('.nav')
    grid = ambient_grid(bsp, nav.read_bytes() if nav.exists() else None)
    if not grid:
        sys.exit(f'{source.name} has no ambient light')
    change_environment(pack, backup, {'ambient': grid, **({'noFog': clear} if clear else {})})
    print(f'{pack.name}: {grid["size"]} cells of {grid["step"]}, range {grid["range"]}, {len(grid["cubes"]) // 1024} KB; without fog: {clear}')


if __name__ == '__main__':
    main(*map(Path, sys.argv[1:6]))
