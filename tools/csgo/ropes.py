"""Hangs a map's cables: move_rope and keyframe_rope entities, each a thin four-sided tube to the entity its nextkey names.

A rope is as long as the whole inches between its ends, plus its slack, less 100; at rest it is a hanging curve, or a straight line
when it is no longer than the gap. All ropes of a region and material are one mesh.
"""
import numpy as np

import vbsp
from geometry import axes, to_scene
from map_rules import hang
from props import cube_light, encode_light

ROPES = {'move_rope', 'keyframe_rope'}
SLACK_REST = 100        # the slack at which a rope is just as long as the way between its ends
PIXELS_PER_INCH = 4     # how densely a rope's texture lies along it
CELL = 3000             # inches of map drawn together


def tube(points, width, texture_height, texture_scale):
    """(positions, normals, uvs, indices) of a four-sided tube; the texture's width spans the side one sees."""
    way = np.gradient(points, axis=0) if len(points) > 2 else np.repeat(points[1:] - points[:1], 2, 0)
    way /= np.maximum(np.linalg.norm(way, axis=1, keepdims=True), 1e-9)
    # One side vector for the whole rope: a rope hangs in a plane, so the tube never twists.
    chord = points[-1] - points[0]
    up = np.array([0, 0, 1.0]) if abs(chord[2]) < 0.98 * np.linalg.norm(chord) else np.array([1.0, 0, 0])
    side = np.cross(way, up)
    side /= np.maximum(np.linalg.norm(side, axis=1, keepdims=True), 1e-9)
    over = np.cross(side, way)
    normals = np.stack([side, over, -side, -over], 1)
    positions = points[:, None] + normals * width / 2
    along = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=1))]) * PIXELS_PER_INCH * texture_scale / texture_height
    uvs = np.stack([np.tile([0, 0.5, 1, 0.5], (len(points), 1)), np.repeat(along[:, None], 4, 1)], 2)
    corner = np.arange(len(points) - 1)[:, None] * 4 + np.arange(4)
    follow = np.arange(len(points) - 1)[:, None] * 4 + np.roll(np.arange(4), -1)
    indices = np.stack([corner, corner + 4, follow, follow, corner + 4, follow + 4], 2)
    return positions.reshape(-1, 3), normals.reshape(-1, 3), uvs.reshape(-1, 2), indices.reshape(-1)


def rows(entities):
    """(start, end, width, slack, material, texture scale) of every rope."""
    def number(row, key, default):
        try:
            return float(vbsp.first(row.get(key, default)) or default)
        except ValueError:
            return float(default)
    named = {}
    for row in entities:
        if vbsp.first(row.get('classname', '')) in ROPES and row.get('targetname'):
            named.setdefault(str(vbsp.first(row['targetname'])).lower(), row)
    for row in entities:
        if vbsp.first(row.get('classname', '')) not in ROPES or not row.get('nextkey'):
            continue
        target = named.get(str(vbsp.first(row['nextkey'])).lower())
        if target is None or target is row or number(row, 'dangling', 0):
            continue
        material = str(vbsp.first(row.get('ropematerial', 'cable/cable'))).lower().replace('\\', '/').removesuffix('.vmt').removeprefix('materials/')
        yield (vbsp.vector(row, 'origin'), vbsp.vector(target, 'origin'), max(0.5, number(row, 'width', 2)), number(row, 'slack', 25),
               material, number(row, 'texturescale', 1) or 1)


def add_ropes(entities, materials, props, glb, sky=None):
    """Adds the ropes to the scene; returns how many there are."""
    groups, count = {}, 0
    for start, end, width, slack, name, scale in rows(entities):
        material = materials.rope(name)
        if material is None:
            continue
        points = hang(start, end, int(np.linalg.norm(end - start)) + slack - SLACK_REST)
        positions, normals, uvs, indices = tube(points, width, material.size[1], scale)
        # Light at both ends and the middle, a little off the ends since those sit in walls.
        spots = [points[0] + (points[-1] - points[0]) * 0.08, points[len(points) // 2], points[-1] + (points[0] - points[-1]) * 0.08]
        lit = [props.ambient(spot) for spot in spots] if material.lit else []
        shade = np.zeros((len(positions), 4), np.uint8)
        if lit:
            at = np.repeat(np.linspace(0, 2, len(points)), 4)
            weights = np.maximum(0, 1 - np.abs(at[:, None] - np.arange(3)))
            shade = encode_light(sum(cube_light(cube, normals) * weights[:, [i]] for i, (cube, _) in enumerate(lit)),
                                 sum(weights[:, i] * seen for i, (_, seen) in enumerate(lit)))
        inside = bool(sky and sky.contains(start))
        if inside:
            positions = sky.expand(positions)
        key = (material.index, inside, *(np.floor((start + end) / 2 / CELL).astype(int).tolist()[:2] if not inside else (0, 0)))
        group = groups.setdefault(key, {'rows': [], 'size': 0, 'material': material})
        group['rows'].append((positions, normals, uvs, shade, indices + group['size']))
        group['size'] += len(positions)
        count += 1
    for (_, inside, *_), group in groups.items():
        positions, normals, uvs, shade, indices = (np.concatenate(column) for column in zip(*group['rows']))
        custom = {'_BAKEDLIGHT': (shade, True)} if group['material'].lit else None
        glb.node('skybox3d_ropes' if inside else 'prop_ropes', mesh=glb.mesh('ropes', [glb.primitive(
            to_scene(positions), indices, axes(normals), uvs, group['material'].index, custom=custom)]))
    return count
