"""CS:GO materials (VMT) and textures (VTF) as glTF materials the app draws.

CS:GO's lightmapped shaders are plain diffuse: colour times lightmap. The materials therefore carry the extras of CS2's
legacy ports (csgo_lightmappedgeneric.vfx, csgo_vertexlitgeneric.vfx, csgo_static_overlay.vfx, csgo_water_fancy.vfx), which
the app already draws without a highlight and, for two-layer blends, with the second texture painted in.
"""
import io
import re

import numpy as np
from PIL import Image

import vmt
import vtf

COLOR_LIMIT, MODEL_LIMIT, DATA_LIMIT = 2048, 1024, 1024
# Tool textures are never drawn, except the plain black and white ones.
DRAWN_TOOLS = {'tools/toolsblack', 'tools/toolsblack_noportal', 'tools/toolswhite'}
# What a surface property adds to a material's name when the name does not say it, for footsteps and bullet holes.
SURFACES = ('metal', 'wood', 'tile', 'dirt', 'grass', 'gravel', 'snow', 'sand', 'carpet', 'glass', 'rubber', 'concrete',
            'brick', 'plaster', 'mud', 'rock', 'water', 'plastic', 'cardboard')
SURFACE_ALIAS = {'solidmetal': 'metal', 'metalpanel': 'metal', 'metal_box': 'metal', 'metalvehicle': 'metal', 'metalgrate': 'metal_grate',
                 'metalvent': 'metal_vent', 'chainlink': 'chainlink', 'ladder': 'metal', 'wood_box': 'wood', 'wood_crate': 'wood',
                 'wood_plank': 'wood', 'wood_furniture': 'wood', 'wood_solid': 'wood', 'boulder': 'rock', 'slime': 'water',
                 'clay': 'dirt', 'antlionsand': 'sand', 'ceiling_tile': 'tile', 'asphalt': 'concrete', 'glassbottle': 'glass',
                 'foliage': 'foliage', 'cloth': 'cloth', 'sheetrock': 'sheetrock', 'plastic_box': 'plastic'}
SSBUMP = np.array([[0.81649658, 0, 0.57735027], [-0.40824829, 0.70710678, 0.57735027], [-0.40824829, -0.70710678, 0.57735027]])


class Material:
    """One glTF material and how the geometry that uses it has to be built."""
    decal_scale, size, label, index, transform, repeats, lit, layers = 1.0, (1, 1), '', -1, None, True, True, None

    def paint_row(self, values, count):
        """The blend weight of the second layer per vertex, or None when the material has one layer."""
        if self.layers is None:
            return None
        if values is None:
            return np.zeros(count)
        if getattr(values, 'ndim', 1) == 1:
            return values
        weights = layer_weights(values)
        a, b = weights[:, self.layers[0]], weights[:, self.layers[1]]
        return np.divide(b, a + b, out=np.zeros(count), where=a + b > 1e-4)


def layer_weights(blend):
    """The share of each texture in Lightmapped_4WayBlend: layers 2, 3 and 4 are laid over the first in turn."""
    y, z, w = (np.clip(blend[:, i], 0, 1) for i in (1, 2, 3))
    return np.stack([(1 - y) * (1 - z) * (1 - w), y * (1 - z) * (1 - w), z * (1 - w), w], 1)


def srgb_to_linear(value):
    value = np.asarray(value, np.float64)
    return np.where(value <= 0.04045, value / 12.92, ((value + 0.055) / 1.055) ** 2.4)


def normal_pixels(texture, mip, ssbump):
    """A Source normal map as glTF wants it: +Y up instead of down, self-shadowing bump maps turned back into normals."""
    pixels = texture.pixels(mip)[..., :3].astype(np.float32)
    if ssbump:
        pixels = pixels / 255 @ SSBUMP.astype(np.float32)
        length = np.linalg.norm(pixels, axis=-1, keepdims=True)
        pixels = np.where(length > 1e-3, pixels / np.maximum(length, 1e-3), np.array([0, 0, 1], np.float32)) * 127.5 + 127.5
    pixels[..., 1] = 255 - pixels[..., 1]
    return np.clip(np.round(pixels), 0, 255).astype(np.uint8)


def material_label(name, source):
    """The glTF name of a VMT: the last part of its path, with its surface property when that does not say it."""
    plain = re.sub(r'(_-?\d+){3}$', '', re.sub(r'^maps/[^/]+/', '', name))
    prop = (source.params.get('$surfaceprop') or '')
    prop = SURFACE_ALIAS.get(prop.lower(), prop.lower()) if isinstance(prop, str) else ''
    label = plain.split('/')[-1]
    if prop and prop not in label and (prop in SURFACES or prop in SURFACE_ALIAS.values()):
        label = f'{label}_{prop}'
    return re.sub(r'[^a-z0-9_]+', '_', label)


class Materials:
    def __init__(self, files, glb):
        self.files, self.glb = files, glb
        self.made, self.textures, self.vtfs, self.vmts = {}, {}, {}, {}
        self.missing_materials, self.missing_textures, self.dropped = set(), set(), {}
        self.unfogged = set()   # materials the map's fog leaves alone ($nofog)
        self.layer_users = {}   # texture name -> True when a drawn material has it as its base map

    # ---- textures ----

    def vtf(self, name):
        if name not in self.vtfs:
            data = self.files.read(f'materials/{name}.vtf')
            header = None
            if data is not None:
                try:
                    header = vtf.Vtf(data)
                except (ValueError, KeyError) as error:
                    print(f'{name}: {error}')
            if header is None:
                self.missing_textures.add(name)
                self.vtfs[name] = None
            else:
                self.vtfs[name] = (header.width, header.height, header.flags, header.format, header.has_alpha, header.bump_scale)
            return header
        if self.vtfs[name] is None:
            return None
        return vtf.Vtf(self.files.read(f'materials/{name}.vtf'))

    def texture(self, name, role, limit):
        """The glTF texture of a VTF in a role: 'color', 'alpha' (colour with opacity), 'normal', 'glow' (colour by alpha), 'masks'
        (channels that are no colour), or a tint (r, g, b) that colours it where its alpha says so."""
        key = (name, role, limit)
        if key in self.textures:
            return self.textures[key]
        self.textures[key] = None
        source = self.vtf(name)
        if source is None:
            return None
        # The app finds a blend's second layer by the last part of its path, so names carry no slashes.
        label = name.replace('/', '__') + ('' if role in ('color', 'alpha') else '__tint%02x%02x%02x' % role if isinstance(role, tuple) else f'__{role}')
        clamp = bool(source.flags & vtf.FLAG_CLAMP_S), bool(source.flags & vtf.FLAG_CLAMP_T)
        image = self.glb.image(lambda: picture(source, role, limit), label)
        self.textures[key] = self.glb.texture(image, label, clamp, bool(source.flags & vtf.FLAG_POINT))
        return self.textures[key]

    # ---- materials ----

    def load(self, name):
        if name not in self.vmts:
            self.vmts[name] = vmt.load(self.files, name)
            if not self.vmts[name].found:
                self.missing_materials.add(name)
        return self.vmts[name]

    def drop(self, name, why):
        self.dropped.setdefault(why, set()).add(name)

    def make(self, name, kind, variant=None, tint=None, reflectivity=None):
        source = self.load(name)
        if not source.found:
            return None
        params = {key: value for key, value in source.params.items() if not key.startswith(('$envmap', '%'))}
        # Cubemap-patched copies of one material (maps/<map>/..._x_y_z) differ only in $envmap: they share one glTF material.
        key = (source.shader, tuple(sorted((k, v) for k, v in params.items() if isinstance(v, str))), kind, variant, tint)
        if key not in self.made:
            self.made[key] = self.build(name, source, kind, variant, tint)
        return self.made[key]

    def build(self, name, source, kind, variant, tint):
        shader = source.shader
        if source.flag('$no_draw') or shader in ('', 'occlusion', 'volumetriclightmap') or source.flag('%compilenodraw') or \
                source.flag('%compiletrigger') or source.flag('%compilesky'):
            return None
        if shader in ('sprite', 'spritecard', 'cable', 'splinerope'):
            self.drop(name, 'sprite or rope')
            return None
        out = Material()
        out.label = material_label(name, source)
        if source.flag('$nofog'):
            self.unfogged.add(out.label)
        limit = MODEL_LIMIT if kind == 'model' else COLOR_LIMIT
        value = {'name': out.label, 'pbrMetallicRoughness': {'metallicFactor': 0, 'roughnessFactor': 1}}
        vmat = {'ShaderName': 'csgo_vertexlitgeneric.vfx' if kind == 'model' else 'csgo_lightmappedgeneric.vfx'}
        base = source.texture('$basetexture')
        layers = None
        if shader == 'lightmapped_4wayblend' and variant:
            layers = [source.texture('$basetexture' if i == 0 else f'$basetexture{i + 1}') for i in variant]
            base = layers[0]
            out.layers = variant
        elif shader in ('worldvertextransition', 'lightmapped_4wayblend') and source.texture('$basetexture2'):
            layers = [base, source.texture('$basetexture2')]
            out.layers = (0, 1)
        if 'water' in shader:
            return self.water(out, value, source)
        if shader in ('refract', 'refract_dx90') or (shader == 'unlitgeneric' and not base):
            if shader == 'unlitgeneric' and name not in DRAWN_TOOLS:
                self.drop(name, 'no texture')
                return None
            value['alphaMode'] = 'BLEND'
            value['extras'] = {'vmat': {'ShaderName': 'csgo_glass.vfx'}}
            out.lit = False
            out.index = self.glb.material(value)
            return out
        out.transform = source.transform('$basetexturetransform')
        tested = source.flag('$alphatest')
        # Glows and light shafts add their light to the frame (src/cs-source1.mjs reads F_ADDITIVE).
        additive = source.flag('$additive') and not tested
        blended = source.flag('$translucent') and not tested or shader == 'decalmodulate' or \
            (kind == 'overlay' and not tested and bool(source.flag('$decal')) and self.alpha_varies(base))
        # Beach foam keeps three masks in its picture's channels (src/cs-source1.mjs beachFoam).
        opaque = 'masks' if source.flag('$beachfoam') else 'color'
        texture = self.texture(base, tint or ('alpha' if tested or blended else opaque), limit) if base else None
        info = self.vtfs.get(base) if base else None
        if info:
            out.size = info[:2]
            out.repeats = not info[2] & (vtf.FLAG_CLAMP_S | vtf.FLAG_CLAMP_T)
        pbr = value['pbrMetallicRoughness']
        if texture is not None:
            pbr['baseColorTexture'] = {'index': texture}
        color = np.array(source.color('$color')) * np.array(source.color('$color2'))
        color = np.clip(color, 0, 1) ** 2.2
        if texture is None and name not in ('tools/toolswhite',):
            # A texture the game files do not have: its material keeps the compiler's average colour, not a placeholder.
            color = np.array(self.reflectivity.get(name, (0.0, 0.0, 0.0) if name.startswith('tools/') else (0.2, 0.2, 0.2)))
        alpha = source.number('$alpha', 1.0)
        if np.any(np.abs(color - 1) > 0.004) or alpha < 1:
            pbr['baseColorFactor'] = [round(float(v), 4) for v in color] + [round(alpha, 3) if blended or alpha < 1 else 1]
        if tested:
            value['alphaMode'], value['alphaCutoff'] = 'MASK', min(0.95, max(0.05, source.number('$alphatestreference', 0.5) or 0.5))
        elif blended or alpha < 1 or additive:
            value['alphaMode'] = 'BLEND'
        if source.flag('$nocull'):
            value['doubleSided'] = True
        bump = source.texture('$bumpmap') or source.texture('$normalmap')
        if bump and kind != 'overlay' and 'flat_normal' not in bump and 'null-bumpmap' not in bump:
            normal = self.texture(bump, 'normal', DATA_LIMIT)
            if normal is not None:
                value['normalTexture'] = {'index': normal}
        if shader in ('unlitgeneric', 'unlittwotexture', 'monitorscreen') and name not in DRAWN_TOOLS:
            glow = self.texture(base, opaque, limit) if not blended else texture
            if opaque == 'masks':
                vmat['IntParams'] = {'F_BEACHFOAM': 1}
            if glow is not None:
                value['emissiveTexture'], value['emissiveFactor'] = {'index': glow}, [round(float(v), 4) for v in np.clip(color, 0, 1)]
                pbr['baseColorFactor'] = [0, 0, 0, round(alpha, 3)]
            out.lit = False
        elif source.flag('$selfillum') and base and not layers:
            mask = source.texture('$selfillummask')
            glow = self.texture(base, 'glow' if not mask else 'color', 512)
            if glow is not None and (mask or (info and info[4])):
                value['emissiveTexture'] = {'index': glow}
                value['emissiveFactor'] = [round(float(v), 4) for v in np.clip(source.color('$selfillumtint'), 0, 1)]
        if shader == 'decalmodulate':
            vmat = {'ShaderName': 'csgo_static_overlay.vfx', 'IntParams': {'F_BLEND_MODE': 3}}
        if layers and all(layers) and layers[0] != layers[1] and self.texture(layers[1], 'color', limit) is not None:
            vmat['IntParams'] = {'F_LAYERS': 1}
            vmat['TextureParams'] = {'g_tLayer2Color': layers[1].replace('/', '__')}
            self.layer_users.setdefault(layers[1], False)
        elif layers:
            out.layers = None
        if kind == 'overlay':
            vmat.setdefault('IntParams', {})['F_OVERLAY'] = 1
            out.decal_scale = source.number('$decalscale', 1.0) or 1.0
        if additive:
            vmat.setdefault('IntParams', {})['F_ADDITIVE'] = 1
        vmat['Source1'] = 1
        value['extras'] = {'vmat': vmat}
        if texture is not None and base and not (tested or blended or additive):
            self.layer_users[base] = True
        out.index = self.glb.material(value)
        return out

    reflectivity = {}

    def alpha_varies(self, name):
        if not name:
            return False
        self.vtf(name)
        return bool(self.vtfs.get(name) and self.vtfs[name][4])

    def water(self, out, value, source):
        """A water surface: the app tints it with its fog colour and lets the bed show through by its fog distance."""
        fog = source.color('$fogcolor', (0.2, 0.25, 0.2))
        end = max(8.0, source.number('$fogend', 200.0))
        # As a plain factor: Lake's screenshots show its {100 100 100} as a good third of the sky's light.
        mirror = np.array(source.color('$reflecttint'))
        # Without refraction the game's water is solid fog colour under its mirror image, or blended by a fixed factor.
        solid = not source.flag('$refract')
        opacity = source.number('$waterblendfactor', 1.0) if solid and source.flag('$pseudotranslucent') else 1.0
        ripples = source.texture('$normalmap') or source.texture('$bumpmap')
        normal = self.texture(ripples, 'normal', DATA_LIMIT) if ripples else None
        if normal is not None:
            value['normalTexture'] = {'index': normal, 'scale': 0.5}
        value['extras'] = {'vmat': {'ShaderName': 'csgo_water_fancy.vfx', 'Source1': 1,
                                    'VectorParams': {'g_vWaterFogColor': [round(float(v), 4) for v in fog],
                                                     'g_vReflectTint': [round(float(v), 4) for v in mirror]},
                                    'FloatParams': {'g_flWaterFogStrength': round(min(3.5, 400.0 / end), 3), 'g_flWaterOpacity': round(opacity, 3)},
                                    'IntParams': {'F_REFRACT': int(not solid)}}}
        out.lit = source.flag('$lightmapwaterfog')
        out.label = 'water_' + out.label if 'water' not in out.label else out.label
        value['name'] = out.label
        if source.flag('$abovewater') or '$abovewater' not in source.params:
            value['doubleSided'] = True
            out.index = self.glb.material(value)
            return out
        return None

    def world(self, name, blends=None):
        if name.startswith('tools/') and name not in DRAWN_TOOLS:
            return None
        variant = None
        if blends is not None:
            totals = layer_weights(blends).sum(0)
            variant = tuple(sorted(np.argsort(-totals)[:2].tolist()))
        return self.make(name, 'world', variant)

    def overlay(self, name):
        return self.make(name.lower().replace('\\', '/'), 'overlay')

    def model(self, paths, tint=None):
        """(a studio model's material, the tint its vertices still have to carry): the first of its search paths that exists.

        Maps tint thousands of props each in its own colour, so the tint goes into the vertices and they share a material.
        """
        for path in paths:
            source = self.load(path)
            if source.found:
                self.missing_materials.difference_update(paths)
                if tint is not None and source.flag('$blendtintbybasealpha') and source.texture('$basetexture'):
                    return self.make(path, 'model', tint=tint), None
                return self.make(path, 'model'), None if source.flag('$notint') else tint
        return None, None

    def rope(self, name):
        """A cable's material. Cache names one the game files lack: its texture of the same name stands in."""
        key = ('rope', name)
        if key not in self.made:
            source = self.load(name)
            base = source.texture('$basetexture') if source.found else name
            see_through = source.found and (source.flag('$alphatest') or source.flag('$translucent')) and self.alpha_varies(base)
            texture = self.texture(base, 'alpha' if see_through else 'color', 256) if base else None
            self.made[key] = None
            if texture is not None:
                out = Material()
                out.label, out.size = 'cable', self.vtfs[base][:2]
                value = {'name': 'cable', 'pbrMetallicRoughness': {'metallicFactor': 0, 'roughnessFactor': 1, 'baseColorTexture': {'index': texture}},
                         'extras': {'vmat': {'ShaderName': 'csgo_vertexlitgeneric.vfx', 'Source1': 1}}}
                if see_through:
                    value['alphaMode'], value['alphaCutoff'] = 'MASK', 0.5
                out.index = self.glb.material(value)
                self.made[key] = out
        return self.made[key]

    def carriers(self):
        """The second layers no drawn material has as its base map; the app needs a material that carries each."""
        return sorted(name for name, used in self.layer_users.items() if not used)

    def carrier(self, name):
        texture = self.texture(name, 'color', COLOR_LIMIT)
        return self.glb.material({'name': 'layer_' + re.sub(r'[^a-z0-9_]+', '_', name.split('/')[-1]),
                                  'pbrMetallicRoughness': {'metallicFactor': 0, 'roughnessFactor': 1, 'baseColorTexture': {'index': texture}}})


def picture(source, role, limit):
    """The image file of a VTF in one of the roles of Materials.texture."""
    mip = source.mip_for(limit)
    if role == 'normal':
        return encode(normal_pixels(source, mip, bool(source.flags & vtf.FLAG_SSBUMP)), 92, 0)
    pixels = source.pixels(mip)
    if pixels.dtype != np.uint8:
        pixels = np.clip(np.where(pixels > 0, pixels, 0) ** (1 / 2.2) * 255, 0, 255).astype(np.uint8)
    if role == 'masks':
        return encode(pixels[..., :3], 92, 0)
    if role == 'glow':
        return encode((pixels[..., :3].astype(np.float32) * (pixels[..., 3:] / 255.0)).astype(np.uint8), 88, 2)
    if role == 'alpha':
        return encode(pixels, 90, None)
    if isinstance(role, tuple):
        painted = 1 - (1 - np.array(role, np.float32) / 255) * (pixels[..., 3:] / np.float32(255))
        return encode((pixels[..., :3] * painted).astype(np.uint8), 90, 2)
    return encode(pixels[..., :3], 90, 2)


def encode(pixels, quality, subsampling):
    """(bytes, MIME type) of an image: JPEG, or WebP when it has opacity."""
    out = io.BytesIO()
    if subsampling is None:
        Image.fromarray(pixels, 'RGBA').save(out, 'WEBP', quality=quality, method=2, exact=True)
        return out.getvalue(), 'image/webp'
    Image.fromarray(pixels, 'RGB').save(out, 'JPEG', quality=quality, subsampling=subsampling)
    return out.getvalue(), 'image/jpeg'
