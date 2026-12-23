"""The second texture of a CS:GO map's static props.

Some big props (the tanks and silos of Nuke) are tinted by a $decaltexture that is multiplied over their own on the second texture
coordinates ($decalblendmode 1): plates in different greys, dirt under the seams. Without it they are twice too bright. scene.glb has
one set of coordinates, and takes and the other layers name the file by its hash, so the picture goes into the light of the vertices
when the app loads the map (src/prop-paint.mjs). `paint` in environment.json is
  kinds: [vertices of the mesh, base64 of gzipped bytes], ...
  props: { "x,y,z" of a scene node's translation in hundredths of a millimetre: [numbers of kinds] }
with a byte per vertex: 255 * sqrt(how much of the light the second texture leaves). The stickers of the crates, which are laid over
the first texture by their alpha ($decalblendmode 0), are too small for the vertices and are left out.

usage: python prop_paint.py <map.bsp> <map pack> <backup folder> <pak01_dir.vpk> <archive cache>
"""
import base64
import gzip
import sys
from pathlib import Path

import numpy as np

import vbsp
from prop_lamps import key

ROOM = 200_000          # bytes of environment.json; the models that cover most of the map come first
SPOTS = 40              # places a triangle is looked at in
COLOR = np.array([0.2126, 0.7152, 0.0722])


def shares(mesh, uvs, picture):
    """For each vertex the mean of the picture over the triangles around it, bigger ones counting more."""
    faces = np.asarray(mesh.indices).reshape(-1, 3)
    corners = mesh.positions[faces].astype(np.float64)
    size = np.linalg.norm(np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]), axis=1) + 1e-6
    a, b = np.random.default_rng(1).random((2, SPOTS))
    a, b = np.where(a + b > 1, 1 - a, a), np.where(a + b > 1, 1 - b, b)
    at = uvs[faces]
    spots = at[:, 0, None] + (at[:, 1] - at[:, 0])[:, None] * a[:, None] + (at[:, 2] - at[:, 0])[:, None] * b[:, None]
    high, wide = picture.shape
    seen = picture[np.floor(spots[..., 1] % 1 * high).astype(int) % high, np.floor(spots[..., 0] % 1 * wide).astype(int) % wide].mean(1)
    total, weight = np.zeros(len(uvs)), np.zeros(len(uvs))
    for corner in range(3):
        np.add.at(total, faces[:, corner], seen * size)
        np.add.at(weight, faces[:, corner], size)
    return np.where(weight > 0, total / np.maximum(weight, 1e-9), 1)


def prop_paint(bsp, files):
    """The `paint` entry of environment.json, or None for a map without such props."""
    import vmt
    from studiomdl import load_model
    from vtf import Vtf
    version, data = bsp.game_lumps().get('sprp', (0, b''))
    if not len(data):
        return None
    names, rows = vbsp.parse_static_props(version, data)
    models, places, covers = {}, {}, {}
    for row in rows:
        name = names[row['model']]
        if (name, int(row['skin'])) not in models:
            made = models[name, int(row['skin'])] = []
            try:
                model = load_model(files, name)
                meshes = model.meshes(0, 0) if model is not None and model.vvd is not None and model.vtx is not None else []
            except (ValueError, IndexError):
                meshes = []
            for mesh in meshes:
                source = next((found for path in model.material_paths(model.skin_material(int(row['skin']), mesh.material))
                               if (found := vmt.load(files, path)).found), None)
                # Valve's files have blanks after the name of the parameter, which the game reads all the same.
                values = {name.strip(): value for name, value in source.params.items()} if source else {}
                texture, uvs = values.get('$decaltexture'), model.second_uvs() if values.get('$decaltexture') else None
                if not texture or uvs is None or str(values.get('$decalblendmode', '0')).strip() != '1':
                    continue
                picture = files.read(f'materials/{texture.strip().lower().removesuffix(".vtf")}.vtf')
                if not picture:
                    continue
                found = (Vtf(picture).pixels()[..., :3] / 255.0) ** 2.2 @ COLOR
                kept = np.round(np.sqrt(shares(mesh, uvs[mesh.rows].astype(np.float64), found)) * 255).astype(np.uint8)
                made.append([len(kept), base64.b64encode(gzip.compress(kept.tobytes(), 9, mtime=0)).decode('ascii')])
                corners = mesh.positions[np.asarray(mesh.indices).reshape(-1, 3)].astype(np.float64)
                area = np.linalg.norm(np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]), axis=1).sum()
                covers[name, int(row['skin'])] = covers.get((name, int(row['skin'])), 0) + float(area)
        if models[name, int(row['skin'])]:
            places.setdefault((name, int(row['skin'])), []).append(key(row['origin'].astype(np.float64)[[1, 2, 0]] * 0.0254))
    kinds, props, used = [], {}, 0
    for model in sorted(places, key=lambda model: -covers[model] * len(places[model])):
        size = sum(len(text) + 12 for _, text in models[model])
        if used + size > ROOM:
            continue
        used += size
        numbers = list(range(len(kinds), len(kinds) + len(models[model])))
        kinds.extend(models[model])
        props.update({place: numbers for place in places[model]})
    return {'kinds': kinds, 'props': props} if props else None


def main(source, pack, backup, archives, cache):
    import json
    from ambient import change_environment
    from vpkfile import GameFiles, Vpk
    bsp = vbsp.Bsp(source)
    found = prop_paint(bsp, GameFiles(bsp.pak, Vpk(archives, cache=cache)))
    if not found:
        sys.exit(f'{source.name}: no prop has a second texture of this kind')
    change_environment(pack, backup, {'paint': found})
    print(f'{pack.name}: {len(found["props"])} props of {len(found["kinds"])} kinds, {len(json.dumps(found, separators=(",", ":"))) // 1024} KB')


if __name__ == '__main__':
    main(*map(Path, sys.argv[1:6]))
