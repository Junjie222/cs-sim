"""What the glass and windows of a CS:GO map show beside their colour: the picture around them, and the light of windows that glow.

The game adds a cube map ($envmap) to glass, and Nuke's window rows shine by the alpha of their $envmapmask
($selfillum_envmapmask_alpha). scene.glb has neither, so such glass is a dark sheet, and takes and the other layers name that file by
its hash. `windows` in environment.json therefore holds, for src/cs-windows.mjs,
  cubes: [side of a face, range, base64 of a JPEG: the six faces +x -x +y -y +z -z (Source axes) under each other,
          each 255 * (light / range) ^ (1 / 2.2)], ...
  masks: [base64 of a grey JPEG], ...
  materials: { "name|world or model|base texture": {
    env: { tint (linear), contrast, saturation, fresnel [bias, scale, power] or, for $phong, rim [head-on, between, edge],
           light [scale, least, gain], clamp (1: light at most 1) },
    mask (number: how much of the reflection a texel lets through), glow: { mask, tint }, blend (1: laid over what is behind it),
    spots: [x, y, z in tenths of a metre of the scene, number of the cube]: a surface shows the cube of the nearest spot } }
Only glass, windows and other see-through surfaces are listed: metal and floors keep the look they have.

src/window-glass.mjs says what is drawn from these numbers. Their names and defaults are those of the material files.
$envmaplightscaleminmax is written nowhere: Valve's own materials give concrete 0.3, metal 1 to 6 and glass 7 to 300, which only
makes sense as a gain on the light, less the first value, so the second is taken as it is written.

usage: python windows.py <map.bsp> <map pack> <backup folder> <pak01_dir.vpk> <archive cache>
"""
import base64
import io
import json
import re
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image

import vbsp
import vmt
import vtf
from map_rules import linear

ROOM = 200_000          # bytes of environment.json; less where the map's other entries need them
SPARE = 12_000          # stays free in the file
SIDES = (64, 32, 16)    # of a cube's face, the first that fits
DETAILS = (128, 64, 32) # texels of the mask of a reflection, the first that leaves half the room
CUBES, SOLID, COLOURS = 6, 2, 8 # of one glass, one solid window: every cube map and every painted copy of it is drawn on its own
GLASSY = re.compile(r'glass|window|wndw|wndo')
METRES = 0.0254


def numbers(source, key, default):
    """The numbers of a parameter, as many as `default` has."""
    found = [float(v) for v in re.findall(r'-?\d*\.?\d+(?:e[-+]?\d+)?', str(source.params.get(key, '')), re.I)]
    return (found + list(default[len(found):]))[:len(default)] if found else list(default)


def wanted(name, source):
    """Whether a material is glass or a window with something to add."""
    if source.shader not in ('lightmappedgeneric', 'vertexlitgeneric', 'unlitgeneric') or source.flag('$no_draw') or source.flag('$alphatest'):
        return False
    if source.flag('$selfillum_envmapmask_alpha') and source.texture('$envmapmask'):
        return True
    if not str(source.params.get('$envmap', '')).strip():
        return False
    named = GLASSY.search(name) or GLASSY.search(source.texture('$basetexture') or '')
    surface = str(source.params.get('$surfaceprop', '')).lower()
    return bool(named or source.flag('$translucent') and not re.search('metal|concrete', surface))


def describe(source, kind):
    """The numbers a surface is drawn with."""
    out = {}
    model, phong = kind == 'model', kind == 'model' and source.flag('$phong')
    if str(source.params.get('$envmap', '')).strip():
        tint = source.color('$envmaptint')
        # The tint of plain models is an encoded colour, that of walls and of $phong a linear one.
        env = {'tint': [round(linear(v) if model and not phong else v, 4) for v in tint],
               # $phong materials have neither of these two.
               'contrast': 0.0 if phong else source.number('$envmapcontrast', 0.0),
               'saturation': 1.0 if phong else source.number('$envmapsaturation', 1.0)}
        if not model:
            least = source.number('$fresnelreflection', 1.0)
            env['fresnel'] = [round(least, 4), round(1 - least, 4), 4]
        elif phong and source.flag('$envmapfresnel'):
            # The rim of its highlights, as much of it as $envmapfresnel says.
            share = source.number('$envmapfresnel')
            env['rim'] = [round(1 + (v - 1) * share, 4) for v in numbers(source, '$phongfresnelranges', (0.0, 0.5, 1.0))]
        elif source.flag('$envmapfresnel'):
            low, high, power = numbers(source, '$envmapfresnelminmaxexp', (0.0, 1.0, 2.0))
            env['fresnel'] = [round(low, 4), round(high - low, 4), power]
        scale = source.number('$envmaplightscale', 0.0)
        if scale and not phong:
            least, gain = numbers(source, '$envmaplightscaleminmax', (0.0, 1.0))
            env['light'] = [scale, least, gain]
            if not model:
                env['clamp'] = 1
        out['env'] = env
    if source.flag('$selfillum_envmapmask_alpha'):
        # This tint is linear as it is written.
        out['glow'] = {'tint': [round(v, 4) for v in source.color('$selfillumtint')]}
    if source.flag('$translucent') and not source.flag('$additive'):
        out['blend'] = 1
    return out


def shown(source, kind):
    """All of a material that `windows` draws, to tell whether two are the same."""
    return describe(source, kind), [source.texture(key) for key in ('$envmapmask', '$bumpmap')], source.flag('$invertphongmask')


def grey(pixels):
    return pixels[..., :3].astype(np.float32) @ np.array([0.299, 0.587, 0.114], np.float32)


def small(values, side):
    """0 to 255 as a picture whose longer side is at most `side`."""
    picture = Image.fromarray(np.clip(np.round(values), 0, 255).astype(np.uint8), 'L')
    size = max(picture.size)
    if size > side:
        picture = picture.resize([max(1, v * side // size) for v in picture.size], Image.BOX)
    return picture


def jpeg(picture, quality):
    out = io.BytesIO()
    picture.save(out, 'JPEG', quality=quality, optimize=True)
    return base64.b64encode(out.getvalue()).decode('ascii')


def reflection_mask(files, source, kind):
    """How much of the reflection each texel lets through, 0 to 255, or None when all of it."""
    def pixels(name):
        data = files.read(f'materials/{name}.vtf') if name else None
        return None if data is None else (lambda image: image.pixels(image.mip_for(512)))(vtf.Vtf(data))
    base, bump = source.texture('$basetexture'), source.texture('$bumpmap')
    if kind == 'model' and source.flag('$phong'):
        # The mask is the alpha of the normal map or, without $normalmapalphaenvmapmask, that of the picture, turned round for
        # $invertphongmask: a car's tail lights are solid and mirror nothing, its panes a little.
        found = pixels(bump if source.flag('$normalmapalphaenvmapmask') and not source.flag('$basemapalphaphongmask') else base)
        if found is None or found.dtype != np.uint8:
            return None
        return 255 - found[..., 3] if source.flag('$invertphongmask') else found[..., 3]
    mask = None
    if source.texture('$envmapmask'):
        found = pixels(source.texture('$envmapmask'))
        if found is not None and found.dtype == np.uint8:
            mask = found[..., 0].astype(np.float32) if kind == 'model' else grey(found)
    if source.flag('$normalmapalphaenvmapmask') and bump:
        found = pixels(bump)
        if found is not None and found.dtype == np.uint8:
            mask = found[..., 3]
    elif source.flag('$basealphaenvmapmask') and base:
        found = pixels(base)
        if found is not None and found.dtype == np.uint8:
            mask = 255 - found[..., 3].astype(np.float32)
    return mask


def glow_mask(files, source):
    image = vtf.Vtf(files.read(f'materials/{source.texture("$envmapmask")}.vtf'))
    return image.pixels(image.mip_for(512))[..., 3]


def cube_faces(files, name, side):
    """The six faces (6, side, side, 3) of a cube map in linear light, or None."""
    # With HDR on (CS:GO's default) the engine asks for .hdr first. The plain one of a cube map the compiler built is all black.
    data = files.read(f'materials/{name}.hdr.vtf') or files.read(f'materials/{name}.vtf')
    if data is None:
        return None
    image = vtf.Vtf(data)
    if image.faces < 6 or image.width != image.height:
        return None
    mip = image.mip_for(side)
    faces = np.stack([image.pixels(mip, 0, face)[..., :3] for face in range(6)])
    return np.maximum(faces, 0).astype(np.float32) if faces.dtype != np.uint8 else (faces / 255.0) ** 2.2


def cube_row(faces):
    """A cube as the `cubes` entry holds it."""
    side = faces.shape[1]
    # A lamp's few brightest texels would cost all others their precision.
    reach = max(float(np.quantile(faces, 0.9995)), 1e-3)
    bytes_ = np.round(np.clip(faces / reach, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)
    return [side, float(f'{reach:.4g}'), jpeg(Image.fromarray(bytes_.reshape(-1, side, 3), 'RGB'), 85)]


def scene_materials(scene):
    """{(name, kind): {base texture without its tint: set of keys}} of a scene's materials."""
    with Path(scene).open('rb') as file:
        head = file.read(20)
        tree = json.loads(file.read(struct.unpack('<I', head[12:16])[0]))
    out = {}
    for row in tree['materials']:
        vmat = (row.get('extras') or {}).get('vmat') or {}
        kind = {'csgo_vertexlitgeneric.vfx': 'model', 'csgo_lightmappedgeneric.vfx': 'world'}.get(vmat.get('ShaderName'))
        if not kind or not vmat.get('Source1') or (vmat.get('IntParams') or {}).get('F_OVERLAY'):
            continue
        texture = row.get('pbrMetallicRoughness', {}).get('baseColorTexture')
        base = tree['textures'][texture['index']].get('name', '') if texture else ''
        out.setdefault((row['name'], kind), {}).setdefault(base.split('__tint')[0], set()).add(f'{row["name"]}|{kind}|{base}')
    return out


def surfaces(bsp, files, load):
    """(material, kind, middle in Source units, size) of everything drawn: world and brush entity faces, then props."""
    origins = {0: np.zeros(3)}
    for row in bsp.entities:
        model = str(vbsp.first(row.get('model', '')))
        if re.fullmatch(r'\*\d+', model):
            origins[int(model[1:])] = vbsp.vector(row, 'origin')
    lookup = {}
    for number, origin in origins.items():
        model = bsp.models[number]
        for index in range(int(model['first_face']), int(model['first_face'] + model['num_faces'])):
            face = bsp.faces[index]
            name = bsp.material_names[bsp.texinfo[face['texinfo']]['texdata']]
            if name not in lookup:
                source = load(name)
                lookup[name] = source.found and wanted(name, source)
            if lookup[name]:
                points = bsp.face_vertices(face)
                fan = np.cross(points[1:-1] - points[0], points[2:] - points[0])
                yield name, 'world', points.mean(0) + origin, float(np.linalg.norm(fan, axis=1).sum() / 2)
    from props import PROP_CLASSES
    from studiomdl import load_model
    version, data = bsp.game_lumps().get('sprp', (0, b''))
    placed = []
    if len(data):
        names, rows = vbsp.parse_static_props(version, data)
        placed = [(names[row['model']], int(row['skin']), row['origin'].astype(np.float64)) for row in rows]
    for row in bsp.entities:
        name = str(vbsp.first(row.get('model', ''))).replace('\\', '/').lower().removeprefix('./')
        if vbsp.first(row.get('classname', '')) in PROP_CLASSES and name.endswith('.mdl'):
            placed.append((name, int(float(vbsp.first(row.get('skin', '0')) or 0)), vbsp.vector(row, 'origin')))
    models = {}
    for name, skin, origin in placed:
        if (name, skin) not in models:
            made = models[name, skin] = []
            try:
                model = load_model(files, name)
                meshes = model.meshes(0, 0) if model is not None and model.vvd is not None and model.vtx is not None else []
            except (ValueError, IndexError):
                meshes = []
            for mesh in meshes:
                path = next((path for path in model.material_paths(model.skin_material(skin, mesh.material)) if load(path).found), None)
                if path and wanted(path, load(path)) and len(mesh.indices):
                    corners = mesh.positions[np.asarray(mesh.indices).reshape(-1, 3)].astype(np.float64)
                    made.append((path, float(np.linalg.norm(np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]), axis=1).sum() / 2)))
        for path, size in models[name, skin]:
            yield path, 'model', origin, size


def cube_places(bsp):
    """{name: place} of the cube maps the compiler built into the map."""
    out = {}
    for name in bsp.pak.names():
        match = re.fullmatch(r'materials/(maps/[^/]+/c(-?\d+)_(-?\d+)_(-?\d+))\.vtf', name)
        if match:
            out[match[1]] = np.array([float(v) for v in match.groups()[1:]])
    return out


def windows(bsp, files, scene, room=ROOM, log=print):
    """The `windows` entry of environment.json, or None for a map without such glass."""
    from geometry import Skybox
    from materials import material_label
    loaded = {}

    def load(name):
        if name not in loaded:
            loaded[name] = vmt.load(files, name)
        return loaded[name]

    held, places = scene_materials(scene), cube_places(bsp)
    cameras = [row for row in bsp.entities if vbsp.first(row.get('classname', '')) == 'sky_camera']
    sky = Skybox(bsp, cameras[0]) if cameras else None
    if sky and any(sky.contains(vbsp.vector(row, 'origin')) for row in bsp.entities if vbsp.first(row.get('classname', '')) in
                   ('info_player_terrorist', 'info_player_counterterrorist')):
        sky = None
    names, spots = list(places), np.array(list(places.values())).reshape(-1, 3)
    # The converter draws materials that differ in their $envmap alone as one, under the name of the first.
    same, found = {}, {}
    for name, kind, middle, size in surfaces(bsp, files, load):
        source = load(name)
        cube = str(source.params.get('$envmap', '')).strip().lower().replace('\\', '/').removesuffix('.vtf')
        if cube == 'env_cubemap':
            # Props, and faces the compiler left alone, take the nearest.
            cube = names[int(np.linalg.norm(spots - middle, axis=1).argmin())] if len(names) else ''
        at = sky.expand(middle) if sky and sky.contains(middle) else middle
        alike = (kind, source.shader, tuple(sorted((k, v) for k, v in source.params.items() if isinstance(v, str) and not k.startswith(('$envmap', '%')))))
        same.setdefault(alike, set()).add(material_label(name, source))
        found.setdefault((alike, name if not re.match('maps/', name) else re.sub(r'(_-?\d+){3}$', '', name)), []).append((name, cube, at, size))
    materials, left = {}, set()
    for (alike, _), rows in sorted(found.items(), key=lambda item: -sum(row[3] for row in item[1])):
        kind, source = alike[0], load(rows[0][0])
        base = (source.texture('$basetexture') or '').replace('/', '__')
        keys = sorted({key for label in same[alike] for key in held.get((label, kind), {}).get(base, ())})
        if not keys:
            left.add(f'{rows[0][0]} is not in the scene')
        for key in keys:
            if key not in materials:
                materials[key] = (source, kind, list(rows))
            elif shown(materials[key][0], kind) == shown(source, kind):
                # What sets them apart is not drawn here; their cube maps are all this glass's.
                materials[key][2].extend(rows)
            else:
                left.add(f'{rows[0][0]} is drawn as another')
    copies = {}
    for key in materials:
        copies.setdefault(re.sub('__tint[^|]*$', '', key), []).append(key)
    for name, keys in copies.items():
        if len(keys) > COLOURS and 'glow' not in describe(*materials[keys[0]][:2]):
            left.add(f'{name} is painted in {len(keys)} colours, each of which would be drawn on its own')
            for key in keys:
                del materials[key]
    if not materials:
        return None

    def draw(detail):
        """(masks, materials, {cube: size of what shows it}), the masks of the reflections at most `detail` texels wide."""
        masks, out, cubes = [], {}, {}

        def add_mask(values, side, quality):
            text = jpeg(small(values, side), quality)
            if text not in masks:
                masks.append(text)
            return masks.index(text)

        for key, (source, kind, rows) in materials.items():
            row = describe(source, kind)
            if 'glow' in row:
                row['glow']['mask'] = add_mask(glow_mask(files, source), 512, 85)
            if 'env' in row:
                mask = reflection_mask(files, source, kind)
                if mask is not None and np.ptp(mask) > 2:
                    row['mask'] = add_mask(mask, detail, 80)
                elif mask is not None:
                    row['env']['tint'] = [round(v * float(np.mean(mask)) / 255, 4) for v in row['env']['tint']]
                for _, cube, _, size in rows:
                    cubes[cube] = cubes.get(cube, 0) + size
            out[key] = row
        return masks, out, cubes

    order = {key: rows for key, (_, _, rows) in materials.items()}
    listed = sum(min(len(rows), 60) * 22 for rows in order.values())
    for detail in DETAILS:
        masks, out, cubes = draw(detail)
        plain = len(json.dumps([masks, out], separators=(',', ':')))
        # A reflection needs its cube maps more than a sharp mask.
        if plain + listed < room / 2:
            break
    # What a map reflects most comes first; a cube there is no room for gives way to the nearest that stays.
    ranked = [cube for cube in sorted(cubes, key=lambda cube: -cubes[cube]) if cube and cube_faces(files, cube, 16) is not None]
    for side in SIDES:
        rows, used = [], plain + listed
        for cube in ranked:
            row = cube_row(cube_faces(files, cube, side))
            if used + len(row[2]) + 24 > room:
                break
            rows.append(row)
            used += len(row[2]) + 24
        if len(rows) == len(ranked):
            break
    kept = {cube: number for number, cube in enumerate(ranked[:len(rows)])}
    if len(kept) < len(ranked):
        left.add(f'{len(ranked) - len(kept)} of {len(ranked)} cube maps have no room and are drawn as their neighbours')
    for key, row in out.items():
        if 'env' not in row:
            continue
        def nearest(cube, choice):
            near = [name for name in choice if name in places]
            return min(near, key=lambda name: np.linalg.norm(places[name] - places[cube])) if near and cube in places else None

        shares = {}
        for _, cube, _, size in order[key]:
            if cube not in kept:
                cube = nearest(cube, kept)
            if cube is not None:
                shares[cube] = shares.get(cube, 0) + size
        chosen = sorted(shares, key=lambda cube: -shares[cube])[:CUBES if 'blend' in row else SOLID]
        taken = {}
        for _, cube, middle, _ in order[key]:
            number = kept.get(cube if cube in chosen else nearest(cube, chosen))
            if number is not None:
                # One spot for each cube in every four metres.
                at = middle[[1, 2, 0]] * METRES * 10
                taken.setdefault((number, *np.floor(at / 40).astype(int)), [*(int(round(float(v))) for v in at), number])
        if not taken:
            left.add(f'{key} has no cube map')
            del row['env']
        elif len({spot[3] for spot in taken.values()}) == 1:
            row['spots'] = [next(iter(taken.values()))]
        else:
            row['spots'] = list(taken.values())
    out = {key: row for key, row in out.items() if 'env' in row or 'glow' in row}
    # Cube maps that no material was left with.
    used = sorted({spot[3] for row in out.values() for spot in row.get('spots', ())})
    rows = [rows[number] for number in used]
    for row in out.values():
        if 'spots' in row:
            row['spots'] = [[*spot[:3], used.index(spot[3])] for spot in row['spots']]
    for text in sorted(left):
        log(f'  windows: {text}')
    made = {'cubes': rows, 'masks': masks, 'materials': out}
    log(f'  windows: {len(out)} materials, {len(rows)} cube maps of {rows[0][0] if rows else 0} px, {len(masks)} masks, '
        f'{len(json.dumps(made, separators=(",", ":"))) // 1024} KB')
    return made if out else None


def room_in(document):
    """The bytes the entry may take in an environment.json that holds the rest already."""
    from ambient import MOST_BYTES
    rest = len(json.dumps({key: value for key, value in document.items() if key != 'windows'}, separators=(',', ':')))
    return min(ROOM, MOST_BYTES - SPARE - rest)


def main(source, pack, backup, archives, cache):
    from ambient import change_environment
    from vpkfile import GameFiles, Vpk
    bsp = vbsp.Bsp(source)
    held = json.loads((pack / 'source-environment' / 'environment.json').read_text(encoding='utf-8'))
    made = windows(bsp, GameFiles(bsp.pak, Vpk(archives, cache=cache)), pack / 'scene.glb', room_in(held))
    if not made:
        sys.exit(f'{source.name}: no glass or window with anything to add')
    change_environment(pack, backup, {'windows': made})
    print(f'{pack.name}: windows written')


if __name__ == '__main__':
    main(*map(Path, sys.argv[1:6]))
