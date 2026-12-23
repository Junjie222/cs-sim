"""Which lamps light which prop of a CS:GO map.

On some maps (Mirage, Office) the compiler baked only the bounced light and the sun's share into the vertices of the static props. The
direct light of the lamps is left to the game there, which adds the ones a prop's lighting origin sees while it draws, each vertex by its
own distance and angle: without them a sofa under a lamp is ten times too dark. On others (Nuke, Train) it is in the vertices, and
only the props without vertex light need it; `bakes_lamps` finds out which. The app adds the lamps to the vertices when it loads the
map (src/prop-lamps.mjs), so the scene file stays the one that takes and the other layers name. `lamps` in environment.json holds
  lights: [x, y, z, r, g, b, constant, linear, quadratic, radius, and for a spot nx, ny, nz, cos inner, cos outer, exponent;
           a glowing surface has the normal alone] in Source units
  props: { "x,y,z" of a scene node's translation in hundredths of a millimetre: [lamp numbers, the brightest first] }

usage: python prop_lamps.py <map.bsp> <map pack> <backup folder> <pak01_dir.vpk> <archive cache>
"""
import json
import struct
import sys
from pathlib import Path

import numpy as np

import vbsp
from ambient import FAINT, IN_CUBES, LUMP_WORLDLIGHTS, LUMP_WORLDLIGHTS_HDR, POINT, SPOT, SURFACE, WORLD_LIGHT, leaves_at, walk
from map_rules import lamp_fall

MOST = 8                # lamps for one prop, the brightest
STEP = 8.0


def lamps_of(bsp):
    """The world lights the game adds itself. Those with a style can be off or flicker; the ones in the cubes are in the vertices too."""
    lump = LUMP_WORLDLIGHTS_HDR if bsp.lumps[LUMP_WORLDLIGHTS_HDR][1] else LUMP_WORLDLIGHTS
    rows = bsp.array(lump, WORLD_LIGHT)
    return rows[np.isin(rows['type'], (SURFACE, POINT, SPOT)) & (rows['style'] == 0) & ((rows['flags'] & IN_CUBES) == 0)]


def fall_off(lamp, points):
    """A lamp's light at the points before the surface's own angle: its colour times this."""
    way = points - lamp['origin']
    far = np.maximum(np.sqrt((way ** 2).sum(1)), 1.0)
    along = (way / far[:, None]) @ lamp['normal'].astype(np.float64)
    return lamp_fall(lamp, far, far ** 2, along, SURFACE, POINT, SPOT)


def clear_points(bsp, points):
    """The lighting origins, moved a little where they sit inside a wall."""
    solid = (bsp.leafs['contents'] & 1).astype(bool)
    out = points.copy()
    stuck = solid[leaves_at(bsp, out)]
    for step in (8, 16, 32, 64):
        for axis in ((0, 0, 1), (1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, -1)):
            rows = np.nonzero(stuck)[0]
            if not len(rows):
                return out
            near = points[rows] + np.array(axis) * float(step)
            free = ~solid[leaves_at(bsp, near)]
            out[rows[free]] = near[free]
            stuck[rows[free]] = False
    return out


def light_props(bsp, points, reach):
    """For each lighting origin (with the size of its prop) the lamps it sees, brightest first."""
    solid = (bsp.leafs['contents'] & 1).astype(bool)
    lamps, points = lamps_of(bsp), clear_points(bsp, points)
    found = [[] for _ in points]
    for number, lamp in enumerate(lamps):
        origin, power = lamp['origin'].astype(np.float64), float(lamp['intensity'].max())
        # A big prop is lit by a lamp at its end as well, so the nearest its hull comes to the lamp decides.
        way = points - origin
        far = np.maximum(np.sqrt((way ** 2).sum(1)), 1e-6)
        bright = np.maximum(fall_off(lamp, points), fall_off(lamp, origin + way * (np.maximum(far - reach, 8) / far)[:, None])) * power
        rows = np.nonzero(bright > FAINT)[0]
        if not len(rows):
            continue
        rows = rows[walk(origin, points[rows], lambda at: solid[leaves_at(bsp, at)], STEP, 12.0)]
        for row in rows:
            found[row].append((float(bright[row]), number))
    return lamps, [[number for _, number in sorted(rows, reverse=True)[:MOST]] for rows in found]


def scene_props(scene):
    """(translation, middle and reach of its box) of every node with vertex light, in Source units."""
    with scene.open('rb') as file:
        head = file.read(20)
        tree = json.loads(file.read(struct.unpack('<I', head[12:16])[0]))
    out = []
    for node in tree['nodes']:
        rows = tree['meshes'][node['mesh']]['primitives'] if 'mesh' in node else []
        boxes = [tree['accessors'][row['attributes']['POSITION']] for row in rows if '_BAKEDLIGHT' in row['attributes']]
        if not boxes or node.get('name', '').startswith('skybox3d_'):
            continue
        low, high = np.min([box['min'] for box in boxes], 0), np.max([box['max'] for box in boxes], 0)
        x, y, z, w = node.get('rotation', (0, 0, 0, 1))
        turn = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                         [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                         [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
        scale, place = np.array(node.get('scale', (1, 1, 1))), node.get('translation', [0, 0, 0])
        middle = turn @ ((low + high) / 2 * scale) + place
        out.append((place, middle[[2, 0, 1]] / 0.0254, float(np.linalg.norm((high - low) * scale) / 2 / 0.0254)))
    return out


def key(place):
    return ','.join(str(int(round(float(value) * 1e5))) for value in place)


def bakes_lamps(bsp, files, samples=90):
    """Whether the compiler put the lamps' direct light into the props' vertices, and the scene places of the props that have such light.

    A prop in strong lamp light tells: its vertices either follow the direct light (fall-off times angle) or only the ambient cube.
    """
    from ambient import cubes_at
    from props import cube_light, vhv_light
    from studiomdl import angle_matrix, load_model, parse_vhv
    version, data = bsp.game_lumps().get('sprp', (0, b''))
    if not len(data):
        return False, set()
    names, rows = vbsp.parse_static_props(version, data)
    file_of = lambda index: next((name for name in (f'sp_hdr_{index}.vhv', f'sp_{index}.vhv') if name in bsp.pak), None)
    baked = [index for index in range(len(rows)) if file_of(index)]
    places = {key(rows[index]['origin'].astype(np.float64)[[1, 2, 0]] * 0.0254) for index in baked}
    if not baked:
        return False, places
    points = clear_points(bsp, rows['origin'][baked].astype(np.float64) + (0, 0, 24))
    cubes = cubes_at(bsp, points)
    lamps, lit = light_props(bsp, points, np.zeros(len(points)))
    colour = np.array([0.2126, 0.7152, 0.0722])
    direct = np.array([sum(float(fall_off(lamps[number], points[i:i + 1])[0] * (lamps[number]['intensity'] @ colour)) for number in numbers) for i, numbers in enumerate(lit)])
    around = (cubes @ colour).mean(1)
    strong = np.nonzero((direct > 6 * around) & (around > 0.003))[0]
    shares, models = [], {}
    for i in np.random.default_rng(1).permutation(strong)[:samples]:
        row = rows[baked[i]]
        name = names[row['model']]
        if name not in models:
            model = load_model(files, name)
            models[name] = model.meshes(0, 0) if model is not None and model.vvd is not None and model.vtx is not None else []
        light, turn = parse_vhv(bsp.pak.read(file_of(baked[i])))[1], angle_matrix(row['angles'])
        for mesh in models[name]:
            own = light.get((0, mesh.light_mesh))
            if own is None or len(own) != len(mesh.positions) or len(own) < 24:
                continue
            normals, at, falls = mesh.normals @ turn.T, mesh.positions @ turn.T * float(row['scale']) + row['origin'], np.zeros(len(own))
            for number in lit[i]:
                way = lamps[number]['origin'] - at
                way /= np.linalg.norm(way, axis=1)[:, None]
                falls += fall_off(lamps[number], at) * (lamps[number]['intensity'] @ colour) * np.maximum((way * normals).sum(1), 0)
            ambient = cube_light(cubes[i], normals) @ colour
            if falls.max() >= 4 * ambient.mean():
                shares.append(np.linalg.lstsq(np.stack([ambient, falls], 1), vhv_light(own)[0] @ colour, rcond=None)[0][1])
    share = float(np.median(shares)) if len(shares) >= 5 else 1.0
    print(f'{len(shares)} meshes in lamp light hold {share:.2f} of it')
    return share > 0.1, places


def prop_lamps(bsp, files, scene):
    """The `lamps` entry of environment.json, or None for a map no lamp of which reaches a prop."""
    props = scene_props(scene)
    done, baked = bakes_lamps(bsp, files)
    if done:
        props = [row for row in props if key(row[0]) not in baked]
    if not props or not len(lamps_of(bsp)):
        return None
    lamps, lit = light_props(bsp, np.array([row[1] for row in props]), np.array([row[2] for row in props]))
    used = sorted({number for rows in lit for number in rows})
    if not used:
        return None
    place, lights = {number: i for i, number in enumerate(used)}, []
    fine = lambda value: float(f'{float(value):.5g}')
    for number in used:
        lamp = lamps[number]
        surface = lamp['type'] == SURFACE
        row = [*lamp['origin'], *lamp['intensity'], *((0, 0, 1) if surface else (lamp['constant'], lamp['linear'], lamp['quadratic'])), lamp['radius']]
        if lamp['type'] != POINT:
            row += [*lamp['normal']]
        if lamp['type'] == SPOT:
            row += [lamp['stopdot'], lamp['stopdot2'], lamp['exponent']]
        lights.append([fine(value) for value in row])
    out = {}
    for (translation, _, _), rows in zip(props, lit):
        if rows:
            out.setdefault(key(translation), []).extend(place[number] for number in rows if place[number] not in out.get(key(translation), []))
    return {'lights': lights, 'props': out}


def main(source, pack, backup, archives, cache):
    from ambient import change_environment
    from vpkfile import GameFiles, Vpk
    bsp = vbsp.Bsp(source)
    found = prop_lamps(bsp, GameFiles(bsp.pak, Vpk(archives, cache=cache)), pack / 'scene.glb')
    if not found:
        sys.exit(f'{source.name}: no lamp of its own lights a prop')
    change_environment(pack, backup, {'lamps': found})
    print(f'{pack.name}: {len(found["lights"])} lamps on {len(found["props"])} props, {len(json.dumps(found, separators=(",", ":"))) // 1024} KB')


if __name__ == '__main__':
    main(*map(Path, sys.argv[1:6]))
