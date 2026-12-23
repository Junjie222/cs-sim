// Small helpers for grenades: seeded numbers, the boxes of a map around a place, floors and walls. Points are [x, y, z].

/** 0 to 1 from a seed and up to three whole numbers, the same every time. */
export function seeded(seed, a = 0, b = 0, c = 0) {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(a + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) ^ Math.imul(b + 7, 0x297a2d39);
  h = Math.imul(h ^ (h >>> 12), 0x9e3779b1) ^ Math.imul(c + 13, 0x165667b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** The map's collision boxes around a place, between two heights: from its grid, or from the plain list of a small map. */
export function solidsIn(map, x, z, radius, low, high) {
  if (map.nearbySolids) return map.nearbySolids(x, z, radius, low, high);
  return (map.solids ?? []).filter(solid => Math.abs(solid.x - x) <= radius + solid.w / 2 && Math.abs(solid.z - z) <= radius + solid.d / 2 &&
    solid.y + solid.h / 2 >= low && solid.y - solid.h / 2 <= high);
}

/** Where a segment is inside a box: [enter, leave] as shares of it, or null. */
export function segmentInBox(from, to, low, high) {
  let enter = 0, leave = 1;
  for (let axis = 0; axis < 3; axis++) {
    const start = from[axis], move = to[axis] - start;
    if (Math.abs(move) < 1e-9) {
      if (start < low[axis] || start > high[axis]) return null;
      continue;
    }
    const a = (low[axis] - start) / move, b = (high[axis] - start) / move;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
    if (enter >= leave) return null;
  }
  return [enter, leave];
}

/** The floor under a point, no more than `up` above and `down` below it, or null. `solids` are the boxes around it. */
export function floorUnder(solids, x, y, z, up, down) {
  let best = null;
  for (const solid of solids) {
    if (Math.abs(x - solid.x) > solid.w / 2 || Math.abs(z - solid.z) > solid.d / 2) continue;
    const top = solid.y + solid.h / 2;
    if (top <= y + up && top >= y - down && (best === null || top > best)) best = top;
  }
  return best;
}

/** Whether a box stands in a level line between two points. */
export function wallBetween(solids, from, to) {
  const middleX = (from[0] + to[0]) / 2, middleZ = (from[2] + to[2]) / 2, alongX = Math.abs(to[0] - from[0]), alongZ = Math.abs(to[2] - from[2]);
  for (const solid of solids) {
    // The line is level. Most of the boxes around it are not on it.
    if (Math.abs(solid.y - from[1]) > solid.h / 2) continue;
    if (Math.abs(solid.x - middleX) * 2 > solid.w + alongX || Math.abs(solid.z - middleZ) * 2 > solid.d + alongZ) continue;
    if (segmentInBox(from, to, [solid.x - solid.w / 2, solid.y - solid.h / 2, solid.z - solid.d / 2],
      [solid.x + solid.w / 2, solid.y + solid.h / 2, solid.z + solid.d / 2])) return true;
  }
  return false;
}
