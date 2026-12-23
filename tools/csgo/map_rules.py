"""Arithmetic shared by the tools that prepare maps. Lengths are the map's own units, z is up."""

import numpy as np

# Above this share of "up" a surface counts as floor or ceiling: steeper than 45 degrees is a wall.
FLAT = 0.70710678


def lamp_fall(lamp, far, square, along, surface, point, spot):
    """How much of a lamp's light arrives at places `far` away.

    `square` is `far` squared, `along` the cosine between the lamp's direction and the way to the place (None will do for a
    point lamp). `surface`, `point` and `spot` are the numbers the lamp's `type` can have.
    """
    kind = lamp['type']
    if kind == surface:
        light = 1.0 / square
    else:
        thinning = lamp['constant'] + lamp['linear'] * far + lamp['quadratic'] * square
        light = np.where(thinning > 0, 1.0 / np.maximum(thinning, 1e-12), 0.0)

    if lamp['radius'] > 0:
        light = np.where(far > lamp['radius'], 0.0, light)

    if kind == surface:
        return light * np.maximum(along, 0.0)
    if kind == spot:
        return _in_cone(lamp, light, along)
    return light


def _in_cone(lamp, light, along):
    """The light of a spot: full in the inner cone, fading to nothing at the edge of the outer one."""
    inner = float(lamp['stopdot'])
    outer = float(lamp['stopdot2'])
    cone = np.clip((along - outer) / max(inner - outer, 1e-6), 0.0, 1.0)
    # 0 stands for "no exponent given", so it must not turn the whole cone into 1.
    if lamp['exponent'] not in (0, 1):
        cone = cone ** lamp['exponent']
    return np.where(along <= outer, 0.0, light * (along * cone))


def sample_weights(square):
    """The weights by which the light samples around a place are averaged, from their squared distances."""
    return 1.0 / (square + 1.0)


def hang(start, end, length, segments=8):
    """The points of a rope of `length` between two places; only the two ends if it is all but taut."""
    first = np.asarray(start, dtype=np.float64)
    last = np.asarray(end, dtype=np.float64)
    if length <= np.linalg.norm(last - first) + 0.5:
        return np.stack([start, end])

    share = np.arange(segments + 1) / segments
    straight = first * (1.0 - share)[:, None] + last * share[:, None]
    dip = 4.0 * share * (1.0 - share)

    def lowered(sag):
        points = straight.copy()
        points[:, 2] -= sag * dip
        return points

    # The way down to the middle and up again is at least twice the sag, so a sag as large as the rope is long is always
    # enough. On a steep rope a small sag adds nothing at all; halving the range does not mind, a slope method would.
    low, high = 0.0, float(length)
    for _ in range(24):
        middle = 0.5 * (low + high)
        if np.linalg.norm(np.diff(lowered(middle), axis=0), axis=1).sum() < length:
            low = middle
        else:
            high = middle
    return lowered(middle)


def decal_axes(normal):
    """Which way a picture lies on a surface: `(right, down)`, both of length 1."""
    normal = np.asarray(normal, dtype=np.float64)
    if abs(normal[2]) > FLAT:
        down = np.cross((1.0, 0.0, 0.0), normal)
        right = np.cross(normal, down)
    else:
        right = np.cross(normal, (0.0, 0.0, -1.0))
        down = np.cross(right, normal)
    # Only now: the second one is worked out from the first as it came, not from its shortened form.
    return right / np.linalg.norm(right), down / np.linalg.norm(down)


def displacement_triangles(side):
    """The triangles of a grid of side x side points numbered row by row, as int64 rows of three points."""
    grid = np.arange(side * side, dtype=np.int64).reshape(side, side)
    a = grid[:-1, :-1].ravel()
    b = a + side
    # The diagonal changes direction with the number of the square's first point.
    odd = a % 2 == 1
    corners = (
        a, b, np.where(odd, a + 1, b + 1),
        np.where(odd, a + 1, a), np.where(odd, b, b + 1), np.where(odd, b + 1, a + 1),
    )
    return np.stack(corners, axis=1).reshape(-1, 3)


def linear(value):
    """One number of a tint as light. A number above 1 is light already."""
    return value if value > 1 else max(value, 0.0) ** 2.2
