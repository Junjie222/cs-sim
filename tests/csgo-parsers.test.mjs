// The CS:GO map converter's file readers (tools/csgo), on tiny files made here: no game data is needed.
import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { python, pythonMissing } from './python.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const NEEDS_PYTHON = { skip: pythonMissing('numpy', 'PIL') }

const PRELUDE = String.raw`
import json, lzma, struct, sys, zlib
from pathlib import Path
sys.path.insert(0, str(Path(sys.argv[1]) / 'tools' / 'csgo'))
tmp = Path(sys.argv[2])
import numpy as np

def answer(value):
    print(json.dumps(value, default=lambda v: v.tolist() if hasattr(v, 'tolist') else str(v)))

class Files:
    def __init__(self, files):
        self.files = {name: value.encode() if isinstance(value, str) else value for name, value in files.items()}
    def read(self, name):
        return self.files.get(name.lower())

def bsp_file(lumps):
    """A VBSP 21 with the given {index: bytes} lumps."""
    head, body, at = [], b'', 8 + 64 * 16 + 4
    for index in range(64):
        data = lumps.get(index, b'')
        head.append(struct.pack('<IIII', at + len(body), len(data), 0, 0))
        body += data + b'\0' * (-len(data) % 4)
    return struct.pack('<4sI', b'VBSP', 21) + b''.join(head) + struct.pack('<I', 1) + body
`

function run(t, script) {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'csgo-parsers-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const result = spawnSync(python, ['-c', PRELUDE + script, root, tmp], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout, (key, value) => value === 0 ? 0 : value) // no negative zeros
}

test('reads VPK entries and refuses data that is still zeros', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
from vpkfile import Vpk
text, late = b'"LightmappedGeneric" {}', b'x' * 40
tree = b'vmt\0materials/a\0' + b'wall\0' + struct.pack('<IHHIIH', zlib.crc32(text), 5, 0, 8, len(text) - 5, 0xffff) + text[:5]
tree += b'late\0' + struct.pack('<IHHIIH', zlib.crc32(late), 0, 0, 100, 40, 0xffff) + b'\0\0\0'
(tmp / 'pak01_dir.vpk').write_bytes(struct.pack('<IIIIIII', 0x55aa1234, 2, len(tree), 0, 0, 0, 0) + tree)
(tmp / 'pak01_000.vpk').write_bytes(b'\0' * 8 + text[5:] + b'\0' * 200)
vpk = Vpk(tmp / 'pak01_dir.vpk', cache=tmp / 'cache')
try:
    vpk.read('materials/a/late.vmt'); refused = False
except EOFError:
    refused = True
answer([vpk.read('Materials/A/wall.vmt').decode(), vpk.read('materials/a/wall.vmt').decode(), vpk.read('none.vmt'), refused,
        vpk.prefetch(['materials/a/late.vmt', 'materials/a/wall.vmt']), len(list((tmp / 'cache').rglob('*.bin')))])
`)
  assert.deepEqual(found, ['"LightmappedGeneric" {}', '"LightmappedGeneric" {}', null, true, 1, 1])
})

test('finds the mips of a VTF and decodes its blocks', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
import vtf
def header(width, height, flags, image_format, mips, minor=2):
    head = struct.pack('<4sIII', b'VTF\0', 7, minor, 80) + struct.pack('<HHIHH', width, height, flags, 1, 0) + b'\0' * 4
    head += struct.pack('<3f', .5, .5, .5) + b'\0' * 4 + struct.pack('<fiB', 1, image_format, mips) + struct.pack('<iBB', -1, 0, 0) + struct.pack('<H', 1)
    return head.ljust(80, b'\0')
red = struct.pack('<HHI', 0xf800, 0x001f, 0)
blue = struct.pack('<HHI', 0xf800, 0x001f, 0x55555555)
# Mips are stored smallest first: 1x1, 2x2, 4x4 and the 8x8 base.
source = vtf.Vtf(header(8, 8, 0, 13, 4) + red * 3 + blue * 4)
alpha = vtf.Vtf(header(4, 4, 0, 15, 1) + bytes([200, 40, 0, 0, 0, 0, 0, 0]) + red)
swizzled = vtf.Vtf(header(1, 1, 0, 12, 1) + bytes([10, 20, 30, 40]))
half = vtf.Vtf(header(1, 1, 0, 24, 1) + struct.pack('<4e', 3.5, .25, 0, 1))
answer([source.pixels(0)[7, 7], source.pixels(1)[0, 0], source.mip_for(4), len(source.blocks(0)), alpha.pixels()[0, 0], swizzled.pixels()[0, 0], half.pixels()[0, 0]])
`)
  assert.deepEqual(found, [[0, 0, 255, 255], [255, 0, 0, 255], 1, 32, [255, 0, 0, 200], [30, 20, 10, 40], [3.5, 0.25, 0, 1]])
})

test('resolves patched materials, colours and texture transforms', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
import vmt
files = Files({
  'materials/a/base.vmt': '''"WorldVertexTransition" // two layers
{
  $basetexture "A\\Ground.vtf"
  "$basetexture2" a/rock
  $color "{255 0 51}"
  $envmap env_cubemap
  "Proxies" { "Sine" { "resultVar" "$alpha" } }
}''',
  'materials/a/patched.vmt': 'patch\n{\n include "materials/a/base.vmt"\n replace { "$basetexture2" "a/moss" }\n insert { "$surfaceprop" "dirt" "$basetexturetransform" "center 0 0 scale 1 2 rotate 0 translate 0 0" }\n}',
})
m = vmt.load(files, 'a/patched')
answer([m.shader, m.texture('$basetexture'), m.texture('$basetexture2'), m.texture('$envmap'), m.color('$color'), m.params['$surfaceprop'],
        m.transform('$basetexturetransform'), vmt.load(files, 'a/none').found])
`)
  assert.deepEqual(found, ['worldvertextransition', 'a/ground', 'a/moss', null, [1, 0, 0.2], 'dirt', [[1, 0, 0], [0, 2, 0]], false])
})

test('reads a BSP: packed lumps, entities, faces and their light', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
import vbsp, environment
text = b'{\n"classname" "worldspawn"\n"skyname" "sky_test"\n}\n{\n"classname" "light_environment"\n"_light" "255 255 255 510"\n"_ambient" "128 128 255 100"\n"angles" "0 90 0"\n"pitch" "-30"\n"OnA" "x"\n"OnA" "y"\n}\n\0'
packed = lzma.compress(text, format=lzma.FORMAT_ALONE, filters=[{'id': lzma.FILTER_LZMA1, 'dict_size': 1 << 16}])
entities = b'LZMA' + struct.pack('<II', len(text), len(packed) - 13) + packed[:5] + packed[13:]
face = np.zeros(1, vbsp.FACE)
face['num_edges'], face['styles'], face['lm_size'] = 4, [0, 255, 255, 255], [1, 1]
face['plane'], face['side'] = 1, 1
planes = np.zeros(2, vbsp.PLANE)
planes['normal'] = [[0, 0, 1], [0, 0, -1]]
light = np.zeros((8, 4), np.uint8)
light[:4] = [128, 64, 32, 1]    # 2 x 2 luxels, exponent 1
light[4:, 0] = [255, 0, 51, 255] # the sun's share of each
bsp = vbsp.Bsp(bsp_file({0: entities, 1: planes.tobytes(), 7: face.tobytes(), 58: face.tobytes(), 53: light.tobytes(), 8: light.tobytes(),
  3: np.array([[0, 0, 0], [64, 0, 0], [64, 64, 0], [0, 64, 0]], '<f4').tobytes(), 6: np.zeros(1, vbsp.TEXINFO).tobytes(),
  12: np.array([[0, 1], [2, 1], [2, 3], [3, 0]], '<u2').tobytes(), 13: np.array([0, -1, 2, 3], '<i4').tobytes()}))
bsp.cache['sun share'] = True
total, share = vbsp.face_light(bsp, bsp.faces[0], False)
sun = environment.find_sun(bsp.entities)
answer([bsp.entities[1]['ona'], bsp.face_vertices(bsp.faces[0])[:, :2], total[0, 0], share, vbsp.triangulate_face(bsp, bsp.faces[0], 4),
        sun['brightness'], np.round(sun['direction'], 4), vbsp.first(bsp.entities[0]['skyname']), bsp.face_normal(bsp.faces[0])])
`)
  assert.deepEqual(found[0], ['x', 'y'])
  assert.deepEqual(found[1], [[0, 0], [64, 0], [64, 64], [0, 64]], 'a negative surfedge walks its edge backwards')
  assert.ok(Math.abs(found[2][0] - 256 / 255) < 1e-6 && Math.abs(found[2][2] - 64 / 255) < 1e-6)
  assert.deepEqual(found[3].flat().map(value => Math.round(value * 100)), [100, 0, 20, 100])
  assert.deepEqual(found[4], [[0, 1, 2], [0, 2, 3]])
  assert.equal(found[5], 2)
  // Shining down 30 degrees towards +y: the sun stands behind, up in -y.
  assert.deepEqual(found[6], [0, -0.866, 0.5])
  assert.equal(found[7], 'sky_test')
  assert.deepEqual(found[8], [0, 0, -1], 'the plane a face names already looks its way: the side flag does not turn it')
})

test('clips brushes, builds displacements and reads scaled static props', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
import vbsp
box = [((1, 0, 0), 8), ((-1, 0, 0), 8), ((0, 1, 0), 8), ((0, -1, 0), 8), ((0, 0, 1), 4), ((0, 0, -1), 0)]
faces = vbsp.brush_windings(box + [((0, 0, 1), 100)])
points = np.concatenate([f for f in faces if f is not None])
info = np.zeros(1, vbsp.DISPINFO)
info['start'], info['power'] = [0, 64, 0], 2
verts = np.zeros(25, vbsp.DISPVERT)
verts['vector'], verts['dist'], verts['alpha'] = [0, 0, 1], 10, np.arange(25) * 10
face = np.zeros(1, vbsp.FACE)
face['num_edges'] = 4
bsp = vbsp.Bsp(bsp_file({26: info.tobytes(), 33: verts.tobytes(), 7: face.tobytes(),
  3: np.array([[0, 0, 0], [0, 64, 0], [64, 64, 0], [64, 0, 0]], '<f4').tobytes(),
  12: np.array([[0, 1], [1, 2], [2, 3], [3, 0]], '<u2').tobytes(), 13: np.arange(4, dtype='<i4').tobytes()}))
grid, flat, alpha, side = vbsp.displacement(bsp, bsp.faces[0], None)
size = 80
row = bytearray(size)
struct.pack_into('<6f', row, 0, 1, 2, 3, 0, 90, 0)
struct.pack_into('<HHH', row, 24, 0, 5, 1)
row[30], row[31] = 6, 0
struct.pack_into('<i', row, 32, 2)
row[64:68] = bytes([255, 128, 0, 255])
struct.pack_into('<f', row, size - 4, 1.5)
sprp = struct.pack('<i', 1) + b'.\\models\\Props\\Crate.mdl'.ljust(128, b'\0') + struct.pack('<iH', 1, 5) + struct.pack('<i', 1) + bytes(row)
names, props = vbsp.parse_static_props(11, sprp)
answer([[f is not None for f in faces], points.min(0), points.max(0), side, grid[0], grid[24], round(float(alpha[1]) * 255), len(vbsp.displacement_triangles(side)),
        names, props['origin'][0], int(props['skin'][0]), props['color'][0], float(props['scale'][0])])
`)
  assert.deepEqual(found[0], [true, true, true, true, true, true, false], 'a plane that cuts nothing has no face')
  assert.deepEqual([found[1], found[2]], [[-8, -8, 0], [8, 8, 4]])
  // The grid starts at the corner the displacement names and ends at the opposite one.
  assert.deepEqual([found[3], found[4], found[5], found[6], found[7]], [5, [0, 64, 10], [64, 0, 10], 10, 32])
  assert.deepEqual(found.slice(8), [['models/props/crate.mdl'], [1, 2, 3], 2, [255, 128, 0, 255], 1.5])
})

test('reads a studio model through its strips and turns angles as Source does', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
import studiomdl
mdl = bytearray(1400)
struct.pack_into('<4sii', mdl, 0, b'IDST', 49, 7)
struct.pack_into('<iii', mdl, 152, 0x10, 0, 0)
# one material, one folder, one skin family with one reference, one body part
struct.pack_into('<9i', mdl, 204, 1, 500, 1, 600, 1, 1, 700, 1, 800)
struct.pack_into('<i', mdl, 500, 64); mdl[564:570] = b'crate\0'
struct.pack_into('<i', mdl, 600, 620); mdl[620:634] = b'models\\Props\\\0'
struct.pack_into('<4i', mdl, 800, 0, 1, 1, 16)      # part: one model, right behind it
struct.pack_into('<4i', mdl, 816 + 72, 1, 148, 3, 0) # model: one mesh
struct.pack_into('<4i', mdl, 816 + 148, 0, 0, 3, 0)
vertices = np.zeros(3, studiomdl.VVD_VERTEX)
vertices['position'], vertices['normal'], vertices['uv'] = [[0, 0, 0], [8, 0, 0], [0, 8, 0]], [0, 0, 1], [[0, 0], [1, 0], [0, 1]]
vvd = struct.pack('<4s3i', b'IDSV', 4, 7, 1) + struct.pack('<8i', *[3] * 8) + struct.pack('<4i', 0, 0, 64, 0) + vertices.tobytes()
ids = np.zeros(3, studiomdl.VTX_VERTEX); ids['id'] = [2, 1, 0]
group = struct.pack('<6iB2i', 3, 68, 3, 95, 1, 33, 0, 0, 0)
strip = struct.pack('<iiiihB4i', 3, 0, 3, 0, 0, 1, 0, 0, 0, 0)
vtx = struct.pack('<i', 7) + b'\0' * 24 + struct.pack('<ii', 1, 36) + struct.pack('<ii', 1, 8) + struct.pack('<ii', 1, 8)
vtx += struct.pack('<iif', 1, 12, 0) + struct.pack('<iiB', 1, 9, 0) + group + strip + ids.tobytes() + np.array([0, 1, 2], '<u2').tobytes()
model = studiomdl.Model(bytes(mdl), vvd, vtx)
mesh, = model.meshes()
answer([model.static, model.material_paths(0), mesh.positions[mesh.indices[0]], np.round(studiomdl.angle_matrix((0, 90, 0))[:, 0], 6),
        np.round(studiomdl.angle_matrix((90, 0, 0))[:, 0], 6), np.round(studiomdl.angle_matrix((0, 0, 90))[:, 1], 6)])
`)
  assert.equal(found[0], true)
  assert.deepEqual(found[1], ['models/props/crate'])
  assert.deepEqual(found[2], [[0, 0, 0], [8, 0, 0], [0, 8, 0]], 'the winding is turned round for glTF')
  // Yaw turns forward to +y, pitch turns it down, roll turns left up.
  assert.deepEqual(found.slice(3), [[0, 1, 0], [0, 0, -1], [0, 0, 1]])
})

test('takes the sun out of a lightmap and packs the rest as RGBM', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
import lightmap
sun = np.array([2.0, 1.8, 1.5], np.float32)
sky = np.array([.2, .3, .4], np.float32)
share, facing = np.array([[.5, 0, .25]], np.float32), np.array([[.5, .5, .5]], np.float32)
rest, occlusion = lightmap.split_sun(sky + share[..., None] * sun, share, facing, sun)
code = lightmap.encode_rgbm(rest, 2.0).astype(np.float64) / 255
places, height = lightmap.shelf_pack([(4, 4), (6, 2), (4, 4), (3, 1)], 8)
answer([np.round(rest.astype(np.float64), 4), np.round(occlusion.astype(np.float64), 4), np.abs(code[..., :3] * code[..., 3:] * 2 - rest).max(), places, height])
`)
  assert.deepEqual(found[0], [[[0.2, 0.3, 0.4], [0.2, 0.3, 0.4], [0.2, 0.3, 0.4]]])
  assert.deepEqual(found[1], [[0, 1, 0.5]])
  assert.ok(found[2] < 0.01)
  assert.deepEqual([found[3], found[4]], [[[0, 0], [0, 4], [4, 0], [0, 6]], 7])
})

test('lays the sky faces out by the engine\'s axes and keeps Sky colours linear', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
import environment
names = {'rt': (255, 0, 0), 'lf': (0, 255, 0), 'bk': (0, 0, 255), 'ft': (255, 255, 0), 'up': (255, 255, 255), 'dn': (0, 0, 0)}
head = struct.pack('<4sIII', b'VTF\0', 7, 2, 80) + struct.pack('<HHIHH', 4, 4, 0, 1, 0) + b'\0' * 4 + b'\0' * 16
head = (head + struct.pack('<fiB', 1, 0, 1) + struct.pack('<iBB', -1, 0, 0) + struct.pack('<H', 1)).ljust(80, b'\0')
files = {}
for face, color in names.items():
    files[f'materials/skybox/test{face}.vmt'] = '"sky" { "$hdrcompressedtexture" "skybox/test%s" "$color" "[.125 .125 .125]" }' % face
    files[f'materials/skybox/test{face}.vtf'] = head + bytes((*color, 255)) * 16
picture = np.asarray(environment.panorama(environment.sky_light(Files(files), 'test', (64, 32))))
answer([picture[16, 0], picture[16, 16], picture[16, 32], picture[16, 48], picture[0, 5], picture[31, 5]])
`)
  // Column u looks at azimuth -360u: +x first, then -y, -x and +y. The brightest 2 % (white) is held at 0.8.
  const level = found[4][0]
  assert.ok(level > 225 && level < 235, `white is ${level}`)
  assert.deepEqual(found, [[level, 0, 0], [level, level, 0], [0, level, 0], [0, 0, level], [level, level, level], [0, 0, 0]])
})

test('sets one exposure from what the game would settle on around the map', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
import exposure
def auto(*outputs):
    return [{'classname': 'logic_auto', 'onmapspawn': [f'tonemap\x1b{name}\x1b{value}\x1b0\x1b-1' for name, value in outputs]}]
# A wall across +x: its near half is lit at 2, its far half at .5, and the sky is everywhere else.
SKY, WALL = 0, 1
face = {'disp': -1, 'lm_min': np.array([0, 0])}
class Bsp:
    faces = [dict(face, texinfo=SKY), dict(face, texinfo=WALL)]
    texinfo = [{'flags': 4, 'texdata': 0, 'lm': np.zeros((2, 4))}, {'flags': 0, 'texdata': 0, 'lm': np.array([[0, .01, 0, 1], [0, 0, 0, 0]])}]
    texdata = [{'reflectivity': np.array([.5, .5, .5])}]
faces = object.__new__(exposure.Faces)
faces.bsp = Bsp
wall = [[[100, -100, -300], [100, 100, -300], [100, 0, 300]]]
box = [[[-900, -9000, -9000], [-900, 9000, -9000], [-900, 0, 9000]], [[900, -9000, -9000], [900, 9000, -9000], [900, 0, 9000]],
       [[-9000, -900, -9000], [9000, -900, -9000], [0, -900, 9000]], [[-9000, 900, -9000], [9000, 900, -9000], [0, 900, 9000]]]
faces.corners = np.array(wall + box, np.float32)
faces.owners = np.array([WALL, SKY, SKY, SKY, SKY])
faces.middles = faces.corners.mean(1)
faces.radii = np.linalg.norm(faces.corners - faces.middles[:, None], axis=2).max(1)
faces.light = {WALL: np.array([[[.5] * 3, [2] * 3]])}
triangle, where = faces.cast((0, 0, 0), np.array([[1, 0, 0], [-1, 0, 0], [0, 0, 1]], np.float32))
sky = np.full((8, 16, 3), .25, np.float32)
views = exposure.view_exposures(faces, sky, [np.zeros(3)], (.1, 10), .02, .6)
answer([exposure.targets(auto(('SetTonemapPercentTarget', 80), ('SetTonemapPercentBrightPixels', 3))), exposure.targets([]),
    exposure.pick([[0, 0, 0], [1, 0, 0], [9, 0, 0], [5, 0, 0]], 3), triangle, where[:2],
    [faces.level(0, np.array(point), 0) for point in ([100, -50, 0], [100, 50, 0])], faces.level(1, np.zeros(3), 0),
    [views[0], views[4]], exposure.view_exposures(faces, sky, [np.zeros(3)], (.1, 1), .02, .6)[4], exposure.map_exposure(Bsp, None)])
`)
  assert.deepEqual(found.slice(0, 3), [[0.03, 0.8], [0.02, 0.6], [[0, 0, 0], [9, 0, 0], [5, 0, 0]]])
  assert.deepEqual(found.slice(3, 5), [[0, 1, -1], [[100, 0, 0], [-900, 0, 0]]])
  assert.ok(Math.abs(found[5][0] - 0.325) < 1e-6 && Math.abs(found[5][1] - 1.3) < 1e-6, String(found[5]))
  assert.equal(found[6], null)
  // Towards the lit wall the brightest pixels are 1.3, away from it the sky's .25.
  assert.ok(Math.abs(found[7][0] - 0.6 / 1.3) < 1e-3 && Math.abs(found[7][1] - 2.4) < 1e-3, String(found[7]))
  assert.deepEqual(found.slice(8), [1, null])
})

test('meters surfaces by the colour they are drawn in', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
import exposure
def picture(level):
    head = struct.pack('<4sIII', b'VTF\0', 7, 2, 80) + struct.pack('<HHIHH', 4, 4, 0, 1, 0) + b'\0' * 4 + struct.pack('<3f', *[level] * 3) + b'\0' * 4
    return (head + struct.pack('<fiB', 1, 0, 1) + struct.pack('<iBB', -1, 0, 0) + struct.pack('<H', 1)).ljust(80, b'\0') + bytes(64)
files = Files({
    'materials/river.vmt': '"LightmappedGeneric" { "$basetexture" "dark" "$reflectivity" "[.5 .55 .6]" }',
    'materials/tinted.vmt': '"LightmappedGeneric" { "$basetexture" "dark" "$reflectivity" "[.6 .6 .6]" "$color" "[.5 .5 .5]" }',
    'materials/plain.vmt': '"LightmappedGeneric" { "$basetexture" "dark" }', 'materials/lost.vmt': '"LightmappedGeneric" { "$basetexture" "none" "$reflectivity" "[.5 .5 .5]" }',
    'materials/dome.vmt': '"VertexLitGeneric" { "$basetexture" "light" "$decaltexture " "dark" "$decalblendmode " "1" }',
    'materials/over.vmt': '"VertexLitGeneric" { "$basetexture" "light" "$decaltexture" "dark" "$decalblendmode" "0" }',
    'materials/dark.vtf': picture(.1), 'materials/light.vtf': picture(.8)})
class Bsp:
    material_names = ['river', 'tinted', 'plain', 'lost']
    texdata = [{'reflectivity': np.full(3, .5), 'name': i} for i in range(4)]
class Model:
    skin_material = lambda self, skin, index: index
    material_paths = lambda self, name: [name]
scene = object.__new__(exposure.Scene)
scene.bsp, scene.files, scene.painted = Bsp, files, {}
answer([[float(scene.world_color(i)[0]) for i in range(4)], [float(scene.color(Model(), 0, name)[0][0]) for name in ('dome', 'over')]])
`)
  const near = (values, wanted) => values.forEach((value, i) => assert.ok(Math.abs(value - wanted[i]) < 1e-5, `${values} against ${wanted}`))
  // $reflectivity is for the light compiler alone: a surface that has one is drawn by its texture and tint. Without a texture to read, the compiler's stands.
  near(found[0], [0.1, 0.1 * 0.5 ** 2.2, 0.5, 0.5])
  // A second picture that is multiplied over the first darkens a prop; one that is only laid on in places does not.
  near(found[1], [0.08, 0.8])
})

test('takes the fog of the master controller and gives the 3D skybox its own', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
import environment
def fog(kind, end, on='1', **more):
    return {'classname': kind, 'fogenable': on, 'fogstart': '0', 'fogend': str(end), 'fogcolor': '10 20 30', 'fogmaxdensity': '.5', **more}
def layers(*rows):
    made = environment.environment('csgo_test', list(rows), Files({}), None, np.zeros(3))
    return [made.get('fog', {}).get('end'), made.get('skyFog', {}).get('end'), made.get('skyFog', {}).get('maxDensity')]
near, master, far = fog('env_fog_controller', 1000), fog('env_fog_controller', 2000, spawnflags='1'), fog('sky_camera', 4000)
answer([layers(near, master), layers(near, far), layers(near, fog('sky_camera', 9000), far), layers(far), layers(near, fog('sky_camera', 1, '0')), layers(near, fog('sky_camera', 1000))])
`)
  assert.deepEqual(found, [[50.8, null, null], [25.4, 101.6, 0.5], [25.4, 101.6, 0.5], [null, 101.6, 0.5], [25.4, 25.4, 0], [25.4, null, null]])
})

test('hangs ropes with their slack and turns their sides outwards', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
import ropes
entities = [
    {'classname': 'move_rope', 'origin': '0 0 100', 'nextkey': 'B', 'slack': '120', 'width': '2', 'ropematerial': 'cable\\cable.vmt'},
    {'classname': 'keyframe_rope', 'targetname': 'b', 'origin': '200 0 100'},
    {'classname': 'keyframe_rope', 'targetname': 'c', 'origin': '0 0 0', 'nextkey': 'nowhere'}]
rows = list(ropes.rows(entities))
start, end, width, slack, material, scale = rows[0]
taut = ropes.hang(start, end, 200 + 25 - 100)
loose = ropes.hang(start, end, 200 + slack - 100)
positions, normals, uvs, indices = ropes.tube(loose, width, 64, scale)
a, b, c = (positions[indices.reshape(-1, 3)[:, i]] for i in range(3))
faces = np.cross(b - a, c - a)
outward = (faces * normals[indices.reshape(-1, 3)[:, 0]]).sum(1)
print(json.dumps({'ropes': len(rows), 'material': material, 'taut': taut.tolist(), 'length': float(np.linalg.norm(np.diff(loose, axis=0), axis=1).sum()),
    'lowest': float(loose[:, 2].min()), 'ends': [loose[0].tolist(), loose[-1].tolist()], 'outward': bool((outward > 0).all()),
    'thick': float(np.linalg.norm(positions[0] - positions[2])), 'last': float(uvs[-1, 1])}))
`)
  assert.equal(found.ropes, 1)
  assert.equal(found.material, 'cable/cable')
  assert.deepEqual(found.taut, [[0, 0, 100], [200, 0, 100]])
  assert.ok(Math.abs(found.length - 220) < 0.1)
  assert.ok(found.lowest < 65 && found.lowest > 50, `sags to ${found.lowest}`)
  assert.deepEqual(found.ends, [[0, 0, 100], [200, 0, 100]])
  assert.ok(found.outward)
  assert.ok(Math.abs(found.thick - 2) < 1e-6)
  assert.ok(Math.abs(found.last - 220 * 4 / 64) < 0.01)
})

test('scales the ambient cubes as the engine does and places props whatever their no-draw flag says', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
import vbsp
from props import Props
sample = np.zeros(1, vbsp.AMBIENT_SAMPLE)
sample['cube'][:, :, :3], sample['cube'][:, :, 3] = 128, 256 - 8
index = np.zeros(1, vbsp.AMBIENT_INDEX)
index['count'] = 1
leaf = np.zeros(1, vbsp.LEAF)
leaf['max'] = 64
bsp = vbsp.Bsp(bsp_file({55: sample.tobytes(), 51: index.tobytes(), 10: leaf.tobytes()}))
row = bytearray(80)
row[31] = 4
struct.pack_into('<f', row, 76, 1)
sprp = struct.pack('<i', 1) + b'models/a.mdl'.ljust(128, b'\0') + struct.pack('<ii', 0, 1) + bytes(row)
props = Props.__new__(Props)
class Map: pak = {}
props.bsp, props.stats, props.add = Map(), {'static': 0}, lambda *a, **k: True
Map.game_lumps = lambda self: {'sprp': (11, sprp)}
props.add_static()
answer([vbsp.ambient_cube(bsp, 0, np.array([1.0, 1, 1])), props.stats])
`)
  assert.deepEqual(found[0], Array(6).fill([0.5, 0.5, 0.5]))
  assert.deepEqual(found[1], { static: 1, 'in the map': 1 })
})

test('reads baked vertex light blue first, one or three streams of it', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
from studiomdl import parse_vhv
def vhv(size, *meshes):
    head, data, table = 40 + 28 * len(meshes), b'', b''
    for lod, colors in meshes:
        table += struct.pack('<III', lod, len(colors) // size, head + len(data)) + bytes(16)
        data += bytes(colors)
    return struct.pack('<iIIIIi', 2, 77, 0, size, 0, len(meshes)).ljust(40, b'\0') + table + data
checksum, one = parse_vhv(vhv(4, (0, [1, 2, 3, 4, 5, 6, 7, 8]), (1, [9, 10, 11, 12])))
three = parse_vhv(vhv(12, (0, list(range(12)))))[1]
answer([checksum, one[(0, 0)], one[(1, 1)], three[(0, 0)]])
`)
  assert.deepEqual(found, [77, [[[3, 2, 1, 4]], [[7, 6, 5, 8]]], [[[11, 10, 9, 12]]], [[[2, 1, 0, 3], [6, 5, 4, 7], [10, 9, 8, 11]]]])
})

test('writes pictures made on other threads in the order they were asked for', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
import tempfile, time
from pathlib import Path
from glb import Glb
def picture(i):
    time.sleep(0.05 if i == 0 else 0)
    return bytes([i]) * (i + 1), 'image/jpeg'
with tempfile.TemporaryDirectory() as folder:
    glb = Glb(Path(folder) / 'test.glb')
    for i in range(12):
        glb.image(lambda i=i: picture(i), f'p{i}')
    glb.save()
    data = (Path(folder) / 'test.glb').read_bytes()
size, = struct.unpack_from('<I', data, 12)
doc, body = json.loads(data[20:20 + size]), data[28 + size:]
views = [doc['bufferViews'][image['bufferView']] for image in doc['images']]
answer([[image['name'] for image in doc['images']] == [f'p{i}' for i in range(12)],
    all(body[v['byteOffset']:v['byteOffset'] + v['byteLength']] == bytes([i]) * (i + 1) for i, v in enumerate(views)),
    [v['byteOffset'] for v in views] == sorted(v['byteOffset'] for v in views)])
`)
  assert.deepEqual(found, [true, true, true])
})

test('tinted copies of a prop share one material', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
from materials import Materials
class Files:
    rows = {'materials/a.vmt': b'"VertexLitGeneric" {}', 'materials/b.vmt': b'"VertexLitGeneric" { "$notint" "1" }'}
    def read(self, name): return self.rows.get(name)
    def __contains__(self, name): return name in self.rows
class Glb:
    made = []
    def material(self, value):
        self.made.append(value)
        return len(self.made) - 1
materials = Materials(Files(), Glb())
red, blue, plain, fixed = materials.model(['x', 'a'], (255, 0, 0)), materials.model(['a'], (0, 0, 255)), materials.model(['a']), materials.model(['b'], (255, 0, 0))
answer([[red[0].index, blue[0].index, plain[0].index, fixed[0].index], [red[1], blue[1], plain[1], fixed[1]], len(Glb.made), sorted(materials.missing_materials)])
`)
  assert.deepEqual(found, [[0, 0, 0, 1], [[255, 0, 0], [0, 0, 255], null, null], 2, []])
})

test('beach foam is marked and keeps its channels apart', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
import io
from PIL import Image
from materials import Materials
head = b'VTF\0' + struct.pack('<IIIHHIHH', 7, 2, 80, 4, 4, 0, 1, 0) + bytes(4) + struct.pack('<3f', 0, 0, 0) + bytes(4) + struct.pack('<fiB', 1, 0, 1) + \
    struct.pack('<iBB', -1, 0, 0) + struct.pack('<H', 1)
files = Files({'materials/a/foam.vmt': '"UnlitTwoTexture" { "$beachfoam" "1" "$basetexture" "a/foam" "$additive" "1" }',
    'materials/a/foam.vtf': head.ljust(80, b'\0') + bytes((200, 10, 90, 255)) * 8 + bytes((10, 200, 90, 255)) * 8})
class Glb:
    images, made = [], []
    def image(self, make, name): self.images.append(make()); return len(self.images) - 1
    def texture(self, image, *rest): return image
    def material(self, value): self.made.append(value); return len(self.made) - 1
made = Materials(files, Glb()).model(['a/foam'])[0]
data, kind = Glb.images[0]
picture = Image.open(io.BytesIO(data))
row, vmat = Glb.made[made.index], Glb.made[made.index]['extras']['vmat']
answer([vmat['IntParams'], row['emissiveTexture'], row['pbrMetallicRoughness']['baseColorFactor'], row['alphaMode'], len(Glb.images), kind,
        [layer[1:3] for layer in picture.layer], picture.size])
`)
  assert.deepEqual(found, [{ F_BEACHFOAM: 1, F_ADDITIVE: 1 }, { index: 0 }, [0, 0, 0, 1], 'BLEND', 1, 'image/jpeg',
    [[1, 1], [1, 1], [1, 1]], [4, 4]])
})

test('glass and windows are told from metal, with the numbers of the game shaders', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
import vmt, windows
files = Files({'materials/' + name + '.vmt': text for name, text in {
    'a/window_row': '"VertexLitGeneric" { "$envmap" "env_cubemap" "$envmapmask" "a/mask" "$selfillum_envmapmask_alpha" "1" "$selfillumtint" "[1 .9 .8]" "$envmaptint" "[.5 1 1.25]" "$envmapfresnel" "1" "$envmapfresnelminmaxexp" "[.1 1 1.5]" }',
    'a/pane': '"LightmappedGeneric" { "$translucent" "1" "$surfaceprop" "glass" "$envmap" "env_cubemap" "$envmaptint" "[.5 .5 .5]" "$fresnelreflection" ".3" "$envmaplightscale" "1" "$envmaplightscaleminmax" "[0 300]" }',
    'a/pipe': '"VertexLitGeneric" { "$surfaceprop" "metal" "$envmap" "env_cubemap" }',
    'a/grate': '"LightmappedGeneric" { "$translucent" "1" "$surfaceprop" "metalgrate" "$envmap" "env_cubemap" }',
    'a/plain_window': '"LightmappedGeneric" { "$basetexture" "a/window" }',
}.items()})
load = lambda name: vmt.load(files, name)
answer([[name for name in ('a/window_row', 'a/pane', 'a/pipe', 'a/grate', 'a/plain_window') if windows.wanted(name, load(name))],
    windows.describe(load('a/window_row'), 'model'), windows.describe(load('a/pane'), 'world'),
    windows.shown(load('a/pane'), 'world') == windows.shown(load('a/grate'), 'world')])
`)
  assert.deepEqual(found, [['a/window_row', 'a/pane'],
    { env: { tint: [0.2176, 1, 1.25], contrast: 0, saturation: 1, fresnel: [0.1, 0.9, 1.5] }, glow: { tint: [1, 0.9, 0.8] } },
    { env: { tint: [0.5, 0.5, 0.5], contrast: 0, saturation: 1, fresnel: [0.3, 0.7, 4], light: [1, 0, 300], clamp: 1 }, blend: 1 }, false])
})

test('the glass of $phong models mirrors by its own rim, and only where it is clear when the mask is turned round', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
import types, vmt, vtf, windows
glass = '"VertexLitGeneric" { "$basetexture" "a/car" "$bumpmap" "a/flat" "$translucent" "1" "$envmap" "env_cubemap" "$envmaptint" "[.8 .8 .8]" "$envmapcontrast" "1" "$phong" "1" "$phongfresnelranges" "[.3 .6 4]" %s }'
files = Files({'materials/a/car.vtf': b'car', 'materials/a/flat.vtf': b'flat', **{'materials/a/' + name + '.vmt': glass % more for name, more in {
    'glass': '"$envmapfresnel" "1" "$invertphongmask" "1"', 'half': '"$envmapfresnel" "0.5"', 'plain': '', 'normal': '"$normalmapalphaenvmapmask" "1"'}.items()}})
alpha = {b'car': [255, 184], b'flat': [255, 255]}
vtf.Vtf = lambda data: types.SimpleNamespace(mip_for=lambda side: 0, pixels=lambda mip: np.array([[[0, 0, 0, a] for a in alpha[data]]], np.uint8))
load = lambda name: vmt.load(files, 'a/' + name)
answer([[windows.describe(load(name), 'model')['env'] for name in ('glass', 'half', 'plain')],
    [windows.reflection_mask(files, load(name), 'model')[0] for name in ('glass', 'plain', 'normal')]])
`)
  const env = { tint: [0.8, 0.8, 0.8], contrast: 0, saturation: 1 }
  assert.deepEqual(found, [[{ ...env, rim: [0.3, 0.6, 4] }, { ...env, rim: [0.65, 0.8, 2.5] }, env], [[0, 71], [255, 184], [255, 255]]])
})

test('a cube map is held as one picture of six faces with its range', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
import base64, io
from PIL import Image
from windows import cube_row, room_in
faces = np.zeros((6, 16, 16, 3), np.float32)
for i in range(6): faces[i] = 0.5 * (i + 1)
side, reach, text = cube_row(faces)
picture = np.asarray(Image.open(io.BytesIO(base64.b64decode(text)))).astype(float)
back = (picture.reshape(6, 16, 16, 3).mean((1, 2, 3)) / 255) ** 2.2 * reach
answer([side, reach, picture.shape, bool(np.abs(back - 0.5 * np.arange(1, 7)).max() < 0.03), room_in({}), room_in({'windows': 'x' * 900000}),
    room_in({'paint': 'x' * 1000000}) < 40000])
`)
  assert.deepEqual(found, [16, 3, [96, 16, 3], true, 200000, 200000, true])
})

test('the exposure grid sees the panes that glow and not the bars between them', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
import vmt, windows
from exposure import texels, window_glow
files = Files({'materials/w.vmt': '"VertexLitGeneric" { "$envmapmask" "m" "$selfillum_envmapmask_alpha" "1" "$selfillumtint" "[2 1 1]" }', 'materials/p.vmt': '"VertexLitGeneric" { "$envmapmask" "m" }'})
windows.glow_mask = lambda files, source: np.repeat(np.array([[0, 255]], np.uint8), 2, 0)
own, shine = window_glow(files, vmt.load(files, 'w'), np.full(3, 0.5))
bar, pane = np.array([[0, 0], [0.4, 0], [0, 0.9]]), np.array([[1.6, 0], [1.9, 0], [1.6, -0.9]])
at = texels(np.stack([bar, pane]), own.shape)
answer([window_glow(files, vmt.load(files, 'p'), np.ones(3)) is None, own[at].mean(1), shine[at].mean(1)])
`)
  assert.deepEqual(found, [true, [1, 0], [[0, 0, 0], [8, 4, 4]]])
})

test('a cube map is read from its .hdr file, as the plain one the compiler leaves is black', NEEDS_PYTHON, t => {
  const found = run(t, String.raw`
import struct, windows
def cube(code, texel):
    head = bytearray(88)
    head[:16] = b'VTF\0' + struct.pack('<III', 7, 5, 88)
    struct.pack_into('<HHIHH', head, 16, 4, 4, 0x4000, 1, 0)
    struct.pack_into('<fiB', head, 48, 1.0, code, 1)
    struct.pack_into('<iBB', head, 57, -1, 0, 0)
    struct.pack_into('<HxxxI', head, 63, 1, 1)
    struct.pack_into('<II', head, 80, 0x30, 88)
    return bytes(head) + b''.join(texel(face) * 16 for face in range(6))
black = cube(12, lambda face: bytes(4))
light = cube(24, lambda face: np.array([face / 2, 0.25, 4, 1], '<f2').tobytes())
both = Files({'materials/maps/a/c1_2_3.vtf': black, 'materials/maps/a/c1_2_3.hdr.vtf': light, 'materials/old.vtf': black})
answer([windows.cube_faces(both, 'maps/a/c1_2_3', 64)[:, 0, 0], windows.cube_faces(both, 'old', 64).max(), windows.cube_faces(both, 'none', 64) is None])
`)
  assert.deepEqual(found, [[0, 1, 2, 3, 4, 5].map(face => [face / 2, 0.25, 4]), 0, true])
})
