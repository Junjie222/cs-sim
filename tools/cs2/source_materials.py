"""Turns a CS2 material (the vmat parameters the exporter writes into each glTF material) into the row the world renderer reads.

A row holds what the shader needs after the material's own expressions ran: rotations, colour matrices and gamma are evaluated here.
Parameter names and defaults are as Counter-Strike 2's materials use them, needed to read its files. The coordinate transforms and the
shading follow the reference renderer, Source 2 Viewer (MIT). build_row leaves out every field that has its default, so a short row is a plain material.
Two values stay as the material has them, because the reference's formulas take them that way: the bevel strength of the blend shader
(the game scales it by 0.01 first) and the border offset of the lightmapped one (the game turns its sign).

Optional fields:
  layers[].normalXform   the normal map's own transform when it differs from the colour's (lightmapped, vertexlit)
  generic.aoXform        the occlusion map's transform when it is not the colour's (vertexlit samples the mesh UV as it is)
  generic.metal2         metalness of the second layer (twoway)
  generic.aoFromAlpha    occlusion sits in the colour alpha (twoway)
  generic.paintColor     COLOR_0 multiplies the tint (complex, simple, twoway); without it the attribute is ignored
  generic.blend.tint1    tint of the first layer before the blend (lightmapped with two layers)
  generic.transmissive   { albedo: true } or { tex } or { color }: light through the back side
  scaleUv                [u, v] axis (1 x, 2 y, 3 z of the model) whose scale multiplies that coordinate
  depthBias              drawn just in front of the surface behind it
  address                [u, v] what the textures do outside 0..1, as the game counts it: 0 repeat, 1 mirror, 2 clamp, 3 border, 4 mirror once
"""
import math

import numpy as np

SKIP_SHADERS = {
    'csgo_static_overlay.vfx': 'overlay', 'csgo_decalmodulate.vfx': 'overlay', 'csgo_projected_decals.vfx': 'overlay',
    'csgo_glass.vfx': 'glass', 'csgo_water_fancy.vfx': 'water', 'csgo_simple_liquid.vfx': 'water', 'csgo_effects.vfx': 'effects',
    'csgo_unlitgeneric.vfx': 'unlit', 'csgo_black_unlit.vfx': 'unlit', 'csgo_lightmapped_4wayblend.vfx': '4way',
    'csgo_simple_3layer_parallax.vfx': 'parallax',
}
ENVIRONMENT, BLEND = 'csgo_environment.vfx', 'csgo_environment_blend.vfx'
KINDS = {'csgo_lightmappedgeneric.vfx': 'lightmapped', 'csgo_complex.vfx': 'complex', 'csgo_simple.vfx': 'simple',
         'csgo_vertexlitgeneric.vfx': 'vertexlit', 'csgo_foliage.vfx': 'foliage', 'csgo_simple_2way_blend.vfx': 'twoway'}

# Feature switches that a row expresses, per shader.
_SURFACE = {'F_RENDER_BACKFACES', 'F_DEPTH_BIAS'}
_UPPER = {f'F_{name}_{layer}' for layer in (2, 3) for name in
          ('BLEND_BY_FACING_DIRECTION', 'BLEND_EFFECTS', 'BORDER_ROUGHNESS', 'BORDER_BLEND_MODE')}
HANDLED = {
    ENVIRONMENT: _SURFACE | {'F_ALPHA_TEST', 'F_DETAIL_NORMAL', 'F_MATERIAL_REFERENCE'},
    BLEND: _SURFACE | _UPPER | {'F_ALPHA_TEST', 'F_DETAIL_NORMAL', 'F_ENABLE_LAYER_3', 'F_SHARED_COLOR_OVERLAY', 'F_USE_NEW_BLENDING'},
    'csgo_lightmappedgeneric.vfx': _SURFACE | {'F_ALPHA_TEST', 'F_TRANSLUCENT', 'F_ADDITIVE_BLEND', 'F_OVERLAY', 'F_SPECULAR_DIRECT',
                                               'F_SPECULAR_INDIRECT', 'F_LAYERS', 'F_TEXTURETRANSFORMS', 'F_FANCY_BLENDING', 'F_DETAILTEXTURE'},
    'csgo_vertexlitgeneric.vfx': _SURFACE | {'F_ALPHA_TEST', 'F_TRANSLUCENT', 'F_ADDITIVE_BLEND', 'F_TINT_MASK', 'F_SPECULAR_DIRECT',
                                             'F_SPECULAR_INDIRECT', 'F_SELF_ILLUM', 'F_DECAL_TEXTURE', 'F_DECAL_BLEND_MODE', 'F_DETAIL_TEXTURE',
                                             'F_NOTINT', 'F_FORCE_UV2'},
    'csgo_complex.vfx': _SURFACE | {'F_ALPHA_TEST', 'F_TRANSLUCENT', 'F_ADDITIVE_BLEND', 'F_TINT_MASK', 'F_SELF_ILLUM', 'F_DETAIL_TEXTURE',
                                    'F_METALNESS_TEXTURE', 'F_SECONDARY_UV', 'F_DECAL_TEXTURE', 'F_DECAL_BLEND_MODE', 'F_PAINT_VERTEX_COLORS',
                                    'F_TRANSMISSIVE_BACKFACE_NDOTL', 'F_USE_ALBEDO_FOR_TRANSMISSIVE'},
    'csgo_simple.vfx': _SURFACE | {'F_METALNESS_TEXTURE', 'F_AMBIENT_OCCLUSION_TEXTURE', 'F_PAINT_VERTEX_COLORS'},
    'csgo_foliage.vfx': _SURFACE | {'F_ALPHA_TEST', 'F_TINT_MASK', 'F_TRANSMISSIVE_BACKFACE_NDOTL', 'F_USE_ALBEDO_FOR_TRANSMISSIVE'},
    'csgo_simple_2way_blend.vfx': _SURFACE | {'F_ENABLE_TINT_MASKS', 'F_ENABLE_AMBIENT_OCCLUSION', 'F_PAINT_VERTEX_COLORS'},
}
# Switches the shaders have that do not change a still, dry surface, or whose effect is small and named in the report.
IGNORED = {
    'F_DO_NOT_CAST_SHADOWS', 'F_DONT_FLIP_BACKFACE_NORMALS', 'F_DISABLE_Z_PREPASS', 'F_OCCLUSION_CULLING_BOUNDS_SCALE', 'F_WETNESS',
    'F_CLOTH_SHADING', 'F_VERTEX_ANIMATION', 'F_FOLIAGE_ANIMATION', 'F_FOLIAGE_UV_ANIMATION', 'F_ANIMATED_SHADOWS',
    'F_DISABLE_TRANSMISSIVE_SHADOWS', 'F_IGNORE_FACE_NORMALS_FOR_LIGHTING', 'F_NO_SPECULAR_AT_FULL_ROUGHNESS',
}
# Left over in materials from older versions of the shaders. The game's present shaders do not have them.
STALE = {
    BLEND: {'F_BIPLANAR_MAPPING_2', 'F_BIPLANAR_MAPPING_3', 'F_SECONDARY_UV', 'F_BLEND_EFFECTS', 'F_BORDER_ROUGHNESS', 'F_BORDER_BLEND_MODE'},
    'csgo_lightmappedgeneric.vfx': {'F_VERTEX_COLOR'},
    'csgo_complex.vfx': {'F_SPECULAR', 'F_SPECULAR_CUBE_MAP', 'F_HIGH_QUALITY_GLOSS', 'F_VERTEX_COLOR'},
}
ANIMATED = {'F_TEXTURE_ANIMATION', 'F_PRE_BAKED_VERTEX_ANIMATION'}
IDENTITY = [1, 0, 0, 0, 1, 0]


class Params:
    """Parameters of one material by name. The exporter files a value by how the vmat stores it, so numbers are looked up in both tables."""

    def __init__(self, vmat):
        self.shader = vmat.get('ShaderName', '')
        self.ints = vmat.get('IntParams') or {}
        self.floats = vmat.get('FloatParams') or {}
        self.vectors = vmat.get('VectorParams') or {}
        self.textures = vmat.get('TextureParams') or {}

    def number(self, name, default):
        return float(self.floats.get(name, self.ints.get(name, default)))

    def integer(self, name, default=0):
        return int(self.ints.get(name, self.floats.get(name, default)))

    def flag(self, name, default=False):
        return bool(self.integer(name, int(default)))

    def vector(self, name, default):
        value = self.vectors.get(name)
        if value is None:
            return list(default)
        if isinstance(value, dict):
            value = [value.get(axis, 0) for axis in 'XYZW']
        return [float(v) for v in value[:len(default)]]

    def switches(self):
        return {name for name, value in self.ints.items() if name.startswith('F_') and value}


# --- the expressions the materials run -------------------------------------------------------------------------------------------------

def linear(color):
    return [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in color]


def _turn(rotation):
    angle = math.radians(rotation)
    return math.cos(angle), math.sin(angle)


def primary_xform(rotation, scale, center, offset):
    """TexCoordXform0/1: scales about the origin and turns about the centre."""
    c, s = _turn(rotation)
    return [c * scale[0], -s * scale[1], center[0] + offset[0] + s * center[1] - c * center[0],
            s * scale[0], c * scale[1], center[1] + offset[1] - s * center[0] - c * center[1]]


def secondary_xform(rotation, scale, center, offset):
    """The transform of the extra texture coordinates of the generic shaders. The plus in the second row is the game's own."""
    c, s = _turn(rotation)
    return [c * scale[0], -s * scale[1], center[0] + offset[0] + s * scale[1] * center[1] - c * scale[0] * center[0],
            s * scale[0], c * scale[1], center[1] + offset[1] + s * scale[0] * center[0] - c * scale[1] * center[1]]


def detail_xform(rotation, scale, offset):
    """scale * rotate(uv - 0.5) + 0.5 + offset"""
    c, s = _turn(rotation)
    return [c * scale[0], -s * scale[0], offset[0] + 0.5 * (1 - scale[0] * (c - s)),
            s * scale[1], c * scale[1], offset[1] + 0.5 * (1 - scale[1] * (s + c))]


def compose(second, first):
    """The transform that applies `first`, then `second`."""
    a, b, c, d, e, f = second
    g, h, i, j, k, l = first
    return [a * g + b * j, a * h + b * k, a * i + b * l + c, d * g + e * j, d * h + e * k, d * i + e * l + f]


def scaled(xform, scale):
    return [xform[0] * scale[0], xform[1] * scale[0], xform[2] * scale[0], xform[3] * scale[1], xform[4] * scale[1], xform[5] * scale[1]]


# How much red, green and blue count in the grey of a colour:
# the squared Rec. 709 luminance weights, scaled to add up to 1.
_GREY_WEIGHTS = np.square([0.2125, 0.7154, 0.0721])
_GREY_WEIGHTS /= _GREY_WEIGHTS.sum()

# _TO_GREY @ colour is the grey of the colour, in all three channels.
_TO_GREY = np.tile(_GREY_WEIGHTS, (3, 1))
_TO_DIFFERENCE = np.eye(3) - _TO_GREY


def color_matrix(contrast, saturation, brightness, average, tint=(1, 1, 1)):
    """Return 12 numbers, three rows of four: row times [r, g, b, 1] is a channel of the new colour.

    Colours are linear and nothing is clamped. `average` is the mean colour of the
    texture; a fourth number in it is ignored.
    """
    average = np.asarray(average, dtype=float)[:3]
    tint = np.asarray(tint, dtype=float)

    # The new colour is matrix @ colour + offset. Contrast about the average, then brightness:
    matrix = brightness * contrast * np.eye(3)
    offset = brightness * (1 - contrast) * average

    saturate = _TO_GREY + saturation * _TO_DIFFERENCE
    matrix = saturate @ matrix
    offset = saturate @ offset

    # The more saturated the tint, the more of it replaces the colour. The grey
    # follows by the square, so that the strength of the colour changes less.
    strongest = tint.max()
    amount = (strongest - tint.min()) / strongest if strongest > 0 else 0.0
    keep = (1 - amount) * _TO_DIFFERENCE + (1 - amount**2) * _TO_GREY
    blend_in = amount * _TO_DIFFERENCE + amount**2 * _TO_GREY
    matrix = keep @ matrix
    offset = keep @ offset + blend_in @ tint

    return np.column_stack([matrix, offset]).ravel().tolist()


def _is(value, default):
    if isinstance(value, (list, tuple)) and isinstance(default, (list, tuple)):
        return len(value) == len(default) and all(_is(a, b) for a, b in zip(value, default))
    if isinstance(value, (int, float)) and isinstance(default, (int, float)):
        return abs(value - default) < 1e-6
    return value == default


def _tidy(value):
    """Six significant digits, and whole numbers without a fraction: enough for a shader and a third of the JSON."""
    if isinstance(value, bool) or not isinstance(value, (int, float, list, tuple, dict)):
        return value
    if isinstance(value, dict):
        return {key: _tidy(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_tidy(item) for item in value]
    number = float(f'{value:.6g}')
    return int(number) if number == int(number) and abs(number) < 1e9 else number


def _keep(row, **fields):
    """Adds each field=(value, default) that differs from its default."""
    for name, (value, default) in fields.items():
        if not _is(value, default):
            row[name] = value
    return row


# --- skipping ---------------------------------------------------------------------------------------------------------------------------

def skip_reason(params, alpha_mode=None):
    """(reason, detail) when the material stays on the old path, else None. Missing textures are found by build_row."""
    if params.shader in SKIP_SHADERS:
        return SKIP_SHADERS[params.shader], ''
    if params.shader not in HANDLED:
        return 'unknown shader', params.shader
    if params.flag('F_OVERLAY'):
        return 'overlay', ''
    if params.flag('F_TRANSLUCENT') or params.flag('F_ADDITIVE_BLEND') or alpha_mode == 'BLEND':
        return 'blended', ''
    switches = params.switches()
    if switches & ANIMATED or any(params.vector('g_vTexCoordScrollSpeed', (0, 0))):
        return 'animated', ''
    if params.flag('F_SELF_ILLUM') and any(params.vector('g_vSelfIllumScrollSpeed', (0, 0))):
        return 'animated', ''
    unknown = switches - HANDLED[params.shader] - IGNORED - STALE.get(params.shader, set())
    limits = {'csgo_lightmappedgeneric.vfx': {'F_LAYERS': 1, 'F_DETAILTEXTURE': 2, 'F_FANCY_BLENDING': 3}, 'csgo_vertexlitgeneric.vfx': {'F_DETAIL_TEXTURE': 1},
              'csgo_complex.vfx': {'F_DETAIL_TEXTURE': 4}}.get(params.shader, {})
    unknown |= {name for name, top in limits.items() if params.integer(name) > top}
    if unknown:
        return 'unknown combo', ' '.join(sorted(unknown))
    return None


def required_textures(params):
    """Slots a material cannot do without: every colour and normal map its shader samples."""
    if params.shader == ENVIRONMENT:
        return ['g_tColor1', 'g_tNormal1']
    if params.shader == BLEND:
        layers = '123' if params.flag('F_ENABLE_LAYER_3') else '12'
        return [name + layer for layer in layers for name in ('g_tColor', 'g_tNormal')]
    if params.shader == 'csgo_lightmappedgeneric.vfx':
        return ['g_tColor', 'g_tLayer1NormalRoughness'] + (['g_tLayer2Color', 'g_tLayer2NormalRoughness'] if params.flag('F_LAYERS') else [])
    if params.shader == 'csgo_simple_2way_blend.vfx':
        return ['g_tColorA', 'g_tNormalA', 'g_tColorB', 'g_tNormalB']
    return ['g_tColor', 'g_tNormal']


# --- rows -------------------------------------------------------------------------------------------------------------------------------

def _environment_layer(p, layer, textures, blended):
    n = str(layer)
    row = {'color': textures.color('g_tColor' + n), 'normal': textures.normal('g_tNormal' + n), 'height': textures.height('g_tHeight' + n)}
    rotation, scale = p.number('g_flTexCoordRotation' + n, 0), p.vector('g_vTexCoordScale' + n, (1, 1))
    mean = textures.mean(row['color'])
    correction = [p.number(f'g_fTextureColor{name}{n}', 1) for name in ('Contrast', 'Saturation', 'Brightness')]
    identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]
    _keep(row,
          uv=(p.integer('g_nUVSet' + n, 1), 1),
          xform=(primary_xform(rotation, scale, p.vector('g_vTexCoordCenter' + n, (.5, .5)), p.vector('g_vTexCoordOffset' + n, (0, 0))), IDENTITY),
          spin=(list(_turn(rotation)), [1, 0]),
          scale=(scale, [1, 1]),
          tintMask=([p.number('g_fTintMaskContrast' + n, 1), p.number('g_fTintMaskBrightness' + n, 1)], [1, 1]),
          roughness=([p.number('g_fTextureRoughnessContrast' + n, 1), p.number('g_fTextureRoughnessBrightness' + n, 1)], [1, 1]),
          ao=(p.vector('g_vAmbientOcclusionLevels' + n, (0, .5, 1)), [0, .5, 1]),
          normalContrast=(p.number('g_fTextureNormalContrast' + n, 1), 1),
          metal=(p.flag('g_bMetalness' + n, True), True),
          modelTint=(p.flag('g_bModelTint' + n, True), True))
    if p.integer('g_nColorCorrectionMode' + n) == 1:
        _keep(row, adjust=(color_matrix(*correction, mean), identity))
    if blended or p.flag('F_MATERIAL_REFERENCE'):
        _keep(row, colorAdjust=(color_matrix(*correction, mean, p.vector('g_vTextureColorTint' + n, (1, 1, 1))), identity))
    if blended:
        _keep(row, heightScale=(p.number('g_flHeightMapScale' + n, 1), 1), heightZero=(p.number('g_flHeightMapZeroPoint' + n, .5), .5),
              vertexColor=(p.integer('g_nVertexColorMode' + n), 0))
    if p.flag('F_DETAIL_NORMAL'):
        detail = textures.data('g_tNormalDetail' + n)
        if detail >= 0:
            turn, size = p.number('g_flDetailTexCoordRotation' + n, 0), p.vector('g_vDetailTexCoordScale' + n, (1, 1))
            xform = primary_xform(turn, size, p.vector('g_vDetailTexCoordCenter' + n, (.5, .5)), p.vector('g_vDetailTexCoordOffset' + n, (0, 0)))
            uv = p.integer('g_nDetailUVSet' + n, -1)
            if blended and uv == -1:    # a detail that follows its layer is scaled with it as well, only in the blend shader
                xform, size = scaled(xform, scale), [size[0] * scale[0], size[1] * scale[1]]
            row['detail'] = _keep({'normal': detail}, uv=(uv, -1), xform=(xform, IDENTITY), spin=(list(_turn(turn)), [1, 0]),
                                  scale=(size, [1, 1]), contrast=(p.number('g_fDetailTextureNormalContrast' + n, 1), 1))
    return row


def _upper_layer(p, layer):
    n = str(layer)
    row = _keep({}, softness=(p.number('g_flBlendSoftness' + n, .01), .01), underlying=(p.number('g_flUnderlyingHeightMapInfluence' + n, 1), 1),
                maskWithHeight=(p.number('g_flMaskWithHeight' + n, 0), 0))
    combine = {}
    for name, first, second in (('color', 'ColorOverlay', 'ColorReplace'), ('normal', 'NormalCombine', 'NormalReplace'), ('ao', 'AOCombine', 'AOReplace'),
                                ('roughness', 'RoughnessCombine', 'RoughnessReplace'), ('metal', 'MetalnessCombine', 'MetalnessReplace')):
        _keep(combine, **{name: ([p.number(f'g_fl{first}{n}', 0), p.number(f'g_fl{second}{n}', 1)], [0, 1])})
    if combine:
        row['combine'] = combine
    if p.integer('F_BLEND_BY_FACING_DIRECTION_' + n):
        row['facing'] = {'dir': p.vector('g_vFacingDirection' + n, (0, 0, 1)), 'spread': p.number('g_flFacingDirectionMaskSpread' + n, .5),
                         'normal': p.number('g_vFacingDirectionMaskNormalMapStrength' + n, 1), 'softness': p.number('g_vFacingDirectionMaskSoftness' + n, .1)}
    if p.flag('F_BLEND_EFFECTS_' + n):
        row['border'] = {'spread': p.number('g_flBorderSpread' + n, .1), 'softness': p.number('g_flBorderSoftness' + n, .1),
                         'offset': p.number('g_flBorderOffset' + n, 0), 'tint': linear(p.vector('g_vBorderTint' + n, (1, 1, 1))),
                         'layers': p.vector('g_vBorderLayerAmount' + n, (1, 0)), 'masked': p.flag('g_bBorderTintMask' + n),
                         'mode': p.integer('F_BORDER_BLEND_MODE_' + n)}
        if p.flag('F_BORDER_ROUGHNESS_' + n):
            row['border']['roughness'] = p.number('g_fBorderRoughness' + n, .5)
        if p.number('g_flBevelStrength' + n, 0):
            row['bevel'] = {'spread': p.number('g_flBevelSpread' + n, .1), 'softness': p.number('g_flBevelSoftness' + n, .1),
                            'offset': p.number('g_flBevelOffset' + n, 0), 'strength': p.number('g_flBevelStrength' + n, 0),
                            'curve': p.number('g_flBevelCurve' + n, 0), 'layers': p.vector('g_vBevelLayerAmount' + n, (1, 1))}
    return row


def _environment(p, textures, row):
    blended = p.shader == BLEND
    count = (3 if p.flag('F_ENABLE_LAYER_3') else 2) if blended else 1
    _keep(row, reflectance=(p.number('g_flReflectance', .04), .04))
    row['layers'] = [_environment_layer(p, layer, textures, blended) for layer in range(1, count + 1)]
    if not blended:
        return
    row['blend'] = _keep({}, new=(p.flag('F_USE_NEW_BLENDING'), False), rangeStrength=(p.number('g_flBlendSoftnessDistanceModifierStrength', 1), 1))
    row['blend']['upper'] = [_upper_layer(p, layer) for layer in range(2, count + 1)]
    if p.flag('F_SHARED_COLOR_OVERLAY'):
        texture = textures.data('g_tSharedColorOverlay', srgb=True)
        if texture >= 0:
            row['overlay'] = _keep(
                {'tex': texture}, uv=(p.integer('g_nColorOverlayUVSet', 2), 2),
                xform=(primary_xform(p.number('g_flOverlayTexCoordRotation', 0), p.vector('g_vOverlayTexCoordScale', (1, 1)),
                                     p.vector('g_vOverlayTexCoordCenter', (.5, .5)), p.vector('g_vOverlayTexCoordOffset', (0, 0))), IDENTITY),
                dark=(p.number('g_flOverlayDarknessContrast', 1), 1), bright=(p.number('g_flOverlayBrightnessContrast', 1), 1),
                mode=(p.integer('g_nColorOverlayMode'), 0), mask=(p.integer('g_nColorOverlayTintMask'), 0),
                layerStrengths=(p.vector('g_vColorOverlayLayerStrengths', (1, 1, 1)), [1, 1, 1]),
                maskStrengths=(p.vector('g_vColorOverlayTintMaskStrengths', (0, 0, 0)), [0, 0, 0]))


def _secondary(p, name):
    return secondary_xform(p.number(f'g_fl{name}TexCoordRotation', 0), p.vector(f'g_v{name}TexCoordScale', (1, 1)),
                           p.vector(f'g_v{name}TexCoordCenter', (.5, .5)), p.vector(f'g_v{name}TexCoordOffset', (0, 0)))


def _generic_layer(color, normal, height, xform, normal_xform=None):
    return _keep({'color': color, 'normal': normal, 'height': height}, xform=(xform, IDENTITY), normalXform=(normal_xform or xform, xform))


def _lightmapped(p, textures, row, base):
    generic, transforms, layered = row['generic'], p.flag('F_TEXTURETRANSFORMS'), p.flag('F_LAYERS')
    first = compose(_secondary(p, 'Layer1'), base) if transforms else base
    on_top = lambda name: compose(_secondary(p, name), first) if transforms else first
    row['layers'] = [_generic_layer(textures.color('g_tColor'), textures.normal('g_tLayer1NormalRoughness'), textures.masks('g_tLayer1AmbientOcclusion', None),
                                    first, on_top('Layer1Normal'))]
    generic['metal'] = p.number('g_flMetalness', 0)
    tint = linear(p.vector('g_vLayer1Tint', (1, 1, 1)))
    if layered:
        row['layers'].append(_generic_layer(textures.color('g_tLayer2Color'), textures.normal('g_tLayer2NormalRoughness'),
                                            textures.masks('g_tLayer2AmbientOcclusion', None), on_top('Layer2'), on_top('Layer2Normal')))
        fancy = p.integer('F_FANCY_BLENDING')
        blend = generic['blend'] = _keep({'fancy': fancy}, tint1=(tint, [1, 1, 1]), tint2=(linear(p.vector('g_vLayer2Tint', (1, 1, 1))), [1, 1, 1]))
        if fancy:
            blend['mod'] = textures.data('g_tBlendModulation')
            _keep(blend, modXform=(on_top('BlendModulate'), IDENTITY))
            blend['softness'] = p.number('g_flBlendSoftness', .5)
        if fancy > 1:
            strength = p.number('g_flLayerBorderStrength', .5)
            if strength:
                blend['border'] = {'strength': strength, 'offset': p.number('g_flLayerBorderOffset', 0), 'softness': p.number('g_flLayerBorderSoftness', .5),
                                   'tint': linear(p.vector('g_vLayerBorderTint', (1, 1, 1)))}
            # The bevel's own normal bends the surface even at strength 0, so it goes by the sharpness.
            if p.number('g_flBevelBlendSharpness', 2):
                blend['bevel'] = {'width': p.number('g_flBevelBlendWidth', 4), 'sharpness': p.number('g_flBevelBlendSharpness', 2),
                                  'strength': p.number('g_flBevelBlendStrength', 0)}
    else:       # one layer: both tints multiply the same colour
        tint = [a * b for a, b in zip(tint, row.get('tint', [1, 1, 1]))]
        row.pop('tint', None)
        _keep(row, tint=(tint, [1, 1, 1]))
    details = []
    for layer in range(1, 1 + min(p.integer('F_DETAILTEXTURE'), 2 if layered else 1)):
        scale, blend = p.vector(f'g_vLayer{layer}DetailScale', (4, 4)), p.vector(f'g_vLayer{layer}DetailTintAndBlend', (1, 1, 1, 1))
        texture = textures.data(f'g_tLayer{layer}Detail')
        if texture < 0:
            break
        details.append(_keep({'tex': texture, 'mode': 1}, xform=(scaled(first, scale), IDENTITY), tint=(blend[:3], [1, 1, 1]), amount=(blend[3], 1)))
    if details:
        generic['details'] = details


def _detail(p, textures, second_uv, forced):
    """F_DETAIL_TEXTURE of csgo_complex and csgo_vertexlitgeneric: 1 mod2x, 2 overlay, 3 normals, 4 overlay and normals."""
    mode = p.integer('F_DETAIL_TEXTURE')
    if not mode:
        return []
    amount, to_full = p.number('g_flDetailBlendFactor', 1), p.number('g_flDetailBlendToFull', 0)
    mask, constant = textures.data_or_value('g_tDetailMask', [255, 255, 255, 255])
    if constant is not None:    # a flat mask is only a number
        amount, to_full = amount * max(constant[0] / 255, to_full), 0
    if not amount:
        return []
    row = {'mode': mode}
    if mode != 3:
        row['tex'] = textures.data('g_tDetail')
        if row['tex'] < 0:
            return []
    if mode > 2:
        row['normal'] = textures.data('g_tNormalDetail')
        if row['normal'] < 0:
            return []
        _keep(row, strength=(p.number('g_flDetailNormalStrength', 1), 1))
    scale = p.vector('g_vDetailTexCoordScale', (1, 1))
    second = lambda name: 2 if second_uv and (forced or p.flag(name, True)) else 1
    _keep(row, uv=(second('g_bUseSecondaryUvForDetailTexture'), 1), amount=(amount, 1), toFull=(to_full, 0),
          xform=(detail_xform(p.number('g_flDetailTexCoordRotation', 0), scale, p.vector('g_vDetailTexCoordOffset', (0, 0))), IDENTITY))
    if constant is None:
        row['mask'] = mask
        _keep(row, maskUv=(second('g_bUseSecondaryUvForDetailMask'), 1))
    return [row]


def _emissive(p, textures, uv):
    if not p.flag('F_SELF_ILLUM'):
        return None
    gain = 2 ** p.number('g_flSelfIllumBrightness', 0) * p.number('g_flSelfIllumScale', 1)
    tint = [c * gain for c in linear(p.vector('g_vSelfIllumTint', (1, 1, 1)))]
    mask, constant = textures.data_or_value('g_tSelfIllumMask', [255, 255, 255, 255], srgb=True)
    if constant is not None:
        tint = [c * m for c, m in zip(tint, linear([v / 255 for v in constant[:3]]))]
    if not any(tint):
        return None
    row = _keep({'tint': tint}, albedo=(p.number('g_flSelfIllumAlbedoFactor', 1), 1))
    if constant is None:
        row['mask'] = mask
        _keep(row, uv=(uv, 1))
    return row


def _transmissive(p, textures):
    if not p.flag('F_TRANSMISSIVE_BACKFACE_NDOTL'):
        return None
    if p.flag('F_USE_ALBEDO_FOR_TRANSMISSIVE'):
        return {'albedo': True}
    texture, constant = textures.data_or_value('g_tTransmissiveColor', [0, 0, 0, 255], srgb=True)
    if constant is None:
        return {'tex': texture}
    return {'color': linear([v / 255 for v in constant[:3]])} if any(constant[:3]) else None


def _single(p, textures, row, base):
    """csgo_complex, csgo_simple, csgo_vertexlitgeneric and csgo_foliage: one layer of the usual maps."""
    generic, kind = row['generic'], row['generic']['kind']
    masked = p.flag('F_TINT_MASK') and kind != 'simple'
    forced = kind == 'vertexlit' and p.flag('F_FORCE_UV2')
    second_uv = p.flag('F_FORCE_UV2') or p.flag('F_DECAL_TEXTURE') if kind == 'vertexlit' else kind == 'complex' and p.flag('F_SECONDARY_UV')
    second = lambda name, default: 2 if second_uv and (forced or p.flag(name, default)) else 1
    normal_xform = _secondary(p, 'Normal') if kind == 'vertexlit' else base
    layer = _generic_layer(textures.color('g_tColor'), textures.normal('g_tNormal'), textures.masks('g_tAmbientOcclusion', 'g_tTintMask' if masked else None),
                           base, normal_xform)
    row['layers'] = [layer]
    ao_uv = second('g_bUseSecondaryUvForAmbientOcclusion', True)
    _keep(generic, vertexTint=('none' if kind == 'vertexlit' and p.flag('F_NOTINT') else 'masked' if masked else 'all', 'all'), aoUv=(ao_uv, 1),
          maskUv=(second('g_bUseSecondaryUvForTintMask', False) if masked else 1, 1), paintColor=(p.flag('F_PAINT_VERTEX_COLORS'), False))

    if kind == 'vertexlit':
        generic['aoScale'] = p.number('g_flAmbientOcclusionScale', 0)
        _keep(generic, normalStrength=(p.number('g_flBumpStrength', 1), 1))
        if ao_uv == 1 and not _is(base, IDENTITY):
            generic['aoXform'] = IDENTITY
        texture, constant = textures.data_or_value('g_tMetalness', [0, 0, 0, 255])
        generic['metal'] = 0 if constant is None else constant[1] / 255
        if constant is None:
            generic['metalMap'] = texture
    elif p.flag('F_METALNESS_TEXTURE'):
        if kind == 'complex' and p.flag('F_ALPHA_TEST'):
            texture, constant = textures.data_or_value('g_tMetalness', [0, 0, 0, 255])
            generic['metal'] = 0 if constant is None else constant[1] / 255
            if constant is None:
                generic['metalMap'] = texture
        else:
            generic['metal'], generic['metalFromAlpha'] = 0, True
    else:
        generic['metal'] = p.number('g_flMetalness', 0) if kind != 'foliage' else 0

    if kind in ('vertexlit', 'complex'):
        details = _detail(p, textures, second_uv, forced)
        if details:
            generic['details'] = details
        emissive = _emissive(p, textures, second('g_bUseSecondaryUvForSelfIllum', False))
        if emissive:
            generic['emissive'] = emissive
        if p.flag('F_DECAL_TEXTURE'):
            texture = textures.data('g_tDecal', srgb=True)
            if texture >= 0:
                generic['decal'] = _keep({'tex': texture}, uv=(second('g_bUseSecondaryUvForDecal', True), 1), mode=(p.integer('F_DECAL_BLEND_MODE'), 0))
    if kind in ('foliage', 'complex'):
        transmissive = _transmissive(p, textures)
        if transmissive:
            generic['transmissive'] = transmissive
    if kind == 'foliage':
        row['flatLightmap'] = True
        matrix = color_matrix(*(p.number(f'g_fTextureColor{name}', 1) for name in ('Contrast', 'Saturation', 'Brightness')), textures.mean(layer['color']),
                              p.vector('g_vTextureColorCorrectionTint', (1, 1, 1)))
        _keep(generic, colorAdjust=(matrix, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]))
        _keep(layer, normalContrast=(p.number('g_fTextureNormalContrast', 1), 1),
              roughness=([p.number('g_fTextureRoughnessContrast', 1), p.number('g_fTextureRoughnessBrightness', 1)], [1, 1]))
        generic['foliage'] = {
            'gradientPower': p.number('g_flHeightGradientPower', 1), 'gradientAmount': p.number('g_flHeightGradientAmount', 0),
            'aoPower': p.number('g_flVertexAmbientOcclusionPower', 1), 'aoAmount': p.number('g_flVertexAmbientOcclusionAmount', 0),
            'grazing': p.number('g_flGrazingAngleMask', 0), 'boost': p.number('g_flAlphaBoostStrength', 3), 'boostDistance': p.number('g_flAlphaBoostDistance', 20000)}


def _two_way(p, textures, row, base):
    generic, masked = row['generic'], p.flag('F_ENABLE_TINT_MASKS')
    second = scaled(base, p.vector('g_vTexCoordScale2', (1, 1)))
    # One texture holds both tint masks here: red for the first layer, green for the second.
    masks = textures.mask_pair('g_tTintMask') if masked else textures.masks(None, None)
    row['layers'] = [_generic_layer(textures.color('g_tColorA'), textures.normal('g_tNormalA'), masks, base),
                     _generic_layer(textures.color('g_tColorB'), textures.normal('g_tNormalB'), masks, second)]
    generic['blend'] = _keep({'fancy': 1, 'mod': textures.data('g_tMask')}, modXform=(second, IDENTITY))
    generic['metal'] = p.number('g_flMetalnessA', 0)
    _keep(generic, metal2=(p.number('g_flMetalnessB', 0), generic['metal']), vertexTint=('masked' if masked else 'all', 'all'),
          aoFromAlpha=(p.flag('F_ENABLE_AMBIENT_OCCLUSION'), False), paintColor=(p.flag('F_PAINT_VERTEX_COLORS'), False))


def build_row(vmat, alpha_mode, textures):
    """The row of one material. `textures` stores what the row refers to and hands out ids: color, normal, height (environment shaders),
    masks(ao slot, tint mask slot), mask_pair(slot), data(slot, srgb), data_or_value(slot, default, srgb) -> (id, None) or (-1, value), mean(id),
    and missing(slot), which says whether a slot has no texture to store."""
    p = Params(vmat)
    reason = skip_reason(p, alpha_mode)
    if reason is None:
        gone = [slot for slot in required_textures(p) if textures.missing(slot)]
        if gone:
            reason = 'missing texture', ' '.join(gone)
    if reason:
        return {'shader': p.shader, 'skip': reason[0]}, reason[1]

    row = {'shader': p.shader, 'family': 'E' if p.shader in (ENVIRONMENT, BLEND) else 'G'}
    if p.flag('F_ALPHA_TEST'):
        row.update(alpha='mask', cutoff=p.number('g_flAlphaTestReference', .01 if p.shader == 'csgo_lightmappedgeneric.vfx' else .5))
        _keep(row, aaEdge=(p.number('g_flAntiAliasedEdgeStrength', 1), 1))
    untinted = p.shader == 'csgo_vertexlitgeneric.vfx' and p.flag('F_NOTINT')
    _keep(row, doubleSided=(p.flag('F_RENDER_BACKFACES'), False), depthBias=(p.flag('F_DEPTH_BIAS'), False),
          tint=([1, 1, 1] if untinted else linear(p.vector('g_vColorTint', (1, 1, 1))), [1, 1, 1]),
          modelTint=(0 if untinted else p.number('g_flModelTintAmount', 1), 1),
          scaleUv=([p.integer('g_nScaleTexCoordUByModelScaleAxis'), p.integer('g_nScaleTexCoordVByModelScaleAxis')], [0, 0]),
          address=([p.integer('g_nTextureAddressModeU'), p.integer('g_nTextureAddressModeV')], [0, 0]))
    if row['family'] == 'E':
        _environment(p, textures, row)
        return _tidy(row), ''

    kind = KINDS[p.shader]
    # The occlusion maps of these shaders only darken baked and ambient light.
    row['aoOnDirect'] = False
    if kind in ('lightmapped', 'vertexlit'):
        _keep(row, directSpecular=(p.flag('F_SPECULAR_DIRECT'), True), indirectSpecular=(p.flag('F_SPECULAR_INDIRECT'), True))
    # Always written: 0 means the occlusion map is used as it is.
    row['generic'] = {'kind': kind, 'aoScale': 0}
    base = primary_xform(p.number('g_flTexCoordRotation', 0), p.vector('g_vTexCoordScale', (1, 1)), p.vector('g_vTexCoordCenter', (.5, .5)),
                         p.vector('g_vTexCoordOffset', (0, 0)))
    {'lightmapped': _lightmapped, 'twoway': _two_way}.get(kind, _single)(p, textures, row, base)
    return _tidy(row), ''


def reads_second_uv(row):
    """Whether any texture of the row is sampled with the mesh's second UV set."""
    if row.get('skip'):
        return False
    layers = row.get('layers', [])
    if any(2 in (layer.get('uv'), (layer.get('detail') or {}).get('uv')) for layer in layers):
        return True
    if row.get('overlay') and row['overlay'].get('uv', 2) == 2:
        return True
    generic = row.get('generic') or {}
    if 2 in (generic.get('aoUv'), generic.get('maskUv')):
        return True
    parts = [*(generic.get('details') or []), generic.get('emissive') or {}, generic.get('decal') or {}]
    return any(2 in (part.get('uv'), part.get('maskUv')) for part in parts)


def reads_paint(row):
    """Whether the vertex paint changes the row's surface: blended layers. (Wetness also reads it, but dry maps have none.)"""
    return not row.get('skip') and (bool(row.get('blend')) or bool((row.get('generic') or {}).get('blend')))
