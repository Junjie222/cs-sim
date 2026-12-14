// Automated map walkthrough benchmark: walks the local player along a real navigable tour
// across the map's spawn, bomb sites, and opposing spawn while 5 live bots roam, measuring
// average FPS, 1% low FPS, P95/worst frame time, CPU time, and per-zone draw calls.

const WALK_SPEED = 6.2; // ~244 Source u/s realistic running pace
const WARMUP_SECONDS = 0.75;
const EYE_OFFSET = 1.6256;
const MAX_TOUR_METERS = 150; // ~24 seconds at 6.2 m/s so every map tour stays brisk and thorough

function horizontalDist(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function nearestNavNode(nav, point, mainComp = -1) {
  const pool = mainComp !== -1 && nav.components?.get(mainComp)?.length
    ? nav.components.get(mainComp)
    : nav.nodes ?? [];
  let best = null;
  let bestDist = Infinity;
  for (let i = 0; i < pool.length; i += 1) {
    const n = pool[i];
    const d = horizontalDist(n, point) + Math.abs(n.y - point.y) * 1.5;
    if (d < bestDist) {
      bestDist = d;
      best = n;
    }
  }
  return best;
}

/** A* shortest walkable path on `match.nav` between two nav nodes. */
export function findNavPath(nav, start, goal, maxExpansions = nav.nodes.length) {
  if (!start || !goal) return [];
  if (start === goal) return [start];
  const gScore = new Map([[start.index, 0]]);
  const cameFrom = new Map();
  const closed = new Set();
  const open = [{ node: start, f: horizontalDist(start, goal) }];

  let expansions = 0;
  while (open.length && expansions < maxExpansions) {
    let bestIdx = 0;
    for (let i = 1; i < open.length; i += 1) {
      if (open[i].f < open[bestIdx].f) bestIdx = i;
    }
    const { node: cur } = open[bestIdx];
    open[bestIdx] = open[open.length - 1];
    open.pop();
    if (closed.has(cur.index)) continue;
    closed.add(cur.index);
    expansions += 1;

    if (cur === goal) {
      const path = [cur];
      let step = cur;
      while (cameFrom.has(step.index)) {
        step = cameFrom.get(step.index);
        path.push(step);
      }
      path.reverse();
      return path;
    }

    const curG = gScore.get(cur.index);
    const edges = cur.edges ?? [];
    for (let e = 0; e < edges.length; e += 1) {
      const next = edges[e];
      if (closed.has(next.index)) continue;
      const stepCost = Math.hypot(next.x - cur.x, (next.y - cur.y) * 1.4, next.z - cur.z);
      const nextG = curG + stepCost;
      if (nextG < (gScore.get(next.index) ?? Infinity)) {
        gScore.set(next.index, nextG);
        cameFrom.set(next.index, cur);
        open.push({ node: next, f: nextG + Math.hypot(next.x - goal.x, next.z - goal.z, 1.4 * (next.y - goal.y)) });
      }
    }
  }
  return [];
}

/**
 * Builds a smooth navigable walkthrough tour for a live match:
 * Spawn -> Site A -> Site B (-> Site C) -> Enemy Spawn -> back toward Spawn.
 * Returns `{ points: [{ x, y, z, dist, zone }], totalLength, zones }`.
 */
export function buildBenchmarkTour(match, startPose = null) {
  const map = match?.map;
  const nav = match?.nav;
  if (!map || !nav?.nodes?.length) return null;

  const mainComp = match.mainComp ?? -1;
  const startPoint = startPose ?? map.spawn;
  const startNode = nearestNavNode(nav, startPoint, mainComp);
  if (!startNode) return null;

  const landmarks = [{ name: 'Spawn', node: startNode }];
  for (const site of match.sites ?? []) {
    const node = nearestNavNode(nav, site, mainComp);
    if (node && horizontalDist(node, landmarks.at(-1).node) > 6) {
      landmarks.push({ name: site.name ?? 'Site', node });
    }
  }
  const enemySpawn = map.matchSpawns?.[1]?.[0];
  if (enemySpawn) {
    const node = nearestNavNode(nav, enemySpawn, mainComp);
    if (node && horizontalDist(node, landmarks.at(-1).node) > 8) {
      landmarks.push({ name: 'Enemy Spawn', node });
    }
  }
  // Close the loop back toward spawn if there's budget.
  if (landmarks.length >= 2) {
    landmarks.push({ name: 'Return', node: startNode });
  } else {
    // Fallback for tiny/simple arenas: walk to the farthest connected nav node and back.
    const pool = mainComp !== -1 ? (nav.components?.get(mainComp) ?? nav.nodes) : nav.nodes;
    let farthest = startNode;
    let maxD = 0;
    for (let i = 0; i < pool.length; i += 1) {
      const d = horizontalDist(pool[i], startNode);
      if (d > maxD) { maxD = d; farthest = pool[i]; }
    }
    if (farthest !== startNode) {
      landmarks.push({ name: 'Far End', node: farthest });
      landmarks.push({ name: 'Return', node: startNode });
    }
  }

  const rawPoints = [];
  let from = landmarks[0];
  for (let i = 0; i < landmarks.length - 1; i += 1) {
    const to = landmarks[i + 1];
    const seg = findNavPath(nav, from.node, to.node);
    if (seg.length < 2) continue;
    const zone = `${from.name} → ${to.name}`;
    from = to;
    for (let k = (rawPoints.length ? 1 : 0); k < seg.length; k += 1) {
      rawPoints.push({ x: seg[k].x, y: seg[k].y, z: seg[k].z, zone });
    }
  }
  if (rawPoints.length < 2) return null;

  // Lightly smooth corners (Chaikin-style 1-pass XZ smoothing while keeping floor heights faithful).
  const smoothed = [rawPoints[0]];
  for (let i = 1; i < rawPoints.length - 1; i += 1) {
    const prev = rawPoints[i - 1];
    const cur = rawPoints[i];
    const next = rawPoints[i + 1];
    const candidate = {
      x: prev.x * 0.2 + cur.x * 0.6 + next.x * 0.2,
      y: cur.y,
      z: prev.z * 0.2 + cur.z * 0.6 + next.z * 0.2,
      zone: cur.zone,
    };
    // Never round a corner through a wall or over a gap.
    smoothed.push(!nav.travel || (nav.travel(smoothed.at(-1), candidate) && nav.travel(candidate, next))
      ? candidate : cur);
  }
  smoothed.push(rawPoints.at(-1));

  const points = [{ ...smoothed[0], dist: 0 }];
  let totalLength = 0;
  for (let i = 1; i < smoothed.length; i += 1) {
    const prev = points.at(-1);
    const cur = smoothed[i];
    const segLen = Math.hypot(cur.x - prev.x, cur.y - prev.y, cur.z - prev.z);
    if (segLen < 0.05) continue;
    const remaining = MAX_TOUR_METERS - totalLength;
    if (segLen > remaining) {
      const t = remaining / segLen;
      totalLength = MAX_TOUR_METERS;
      points.push({ x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t,
        z: prev.z + (cur.z - prev.z) * t, zone: cur.zone, dist: totalLength });
      break;
    }
    totalLength += segLen;
    points.push({ ...cur, dist: totalLength });
    if (totalLength >= MAX_TOUR_METERS) break;
  }
  if (points.length < 2 || totalLength < 2) return null;
  const zones = [...new Set(points.map(p => p.zone))];
  return { points, totalLength, zones };
}

function sampleTourAt(tour, distance) {
  const pts = tour.points;
  const d = Math.max(0, Math.min(tour.totalLength, distance));
  let lo = 0;
  let hi = pts.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid].dist <= d) lo = mid;
    else hi = mid;
  }
  const a = pts[lo];
  const b = pts[hi];
  const span = Math.max(1e-5, b.dist - a.dist);
  const t = Math.max(0, Math.min(1, (d - a.dist) / span));
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    zone: b.zone,
  };
}

function wrapAngle(rad) {
  return Math.atan2(Math.sin(rad), Math.cos(rad));
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1))];
}

/** Summarizes recorded benchmark frames into overall + per-zone performance stats. */
export function summarizeBenchmark(frames, mapName = '') {
  if (!frames.length) {
    return {
      map: mapName, samples: 0, avgFps: 0, low1Fps: 0, p95FrameMs: 0, worstFrameMs: 0,
      meanRenderCpuMs: 0, meanSimCpuMs: 0, meanDrawCalls: 0, meanTriangles: 0,
      minZoneFps: 0, zones: [],
    };
  }
  const aggregate = list => {
    const frameTimes = list.map(f => f.frameMs).sort((a, b) => a - b);
    const totalMs = list.reduce((s, f) => s + f.frameMs, 0);
    const p95 = percentile(frameTimes, 0.95);
    const lowCount = Math.ceil(list.length / 100);
    const slowestMs = frameTimes.slice(-lowCount).reduce((sum, ms) => sum + ms, 0) / lowCount;
    const worst = frameTimes.at(-1);
    const n = list.length;
    return {
      samples: n,
      avgFps: +(n * 1000 / Math.max(1, totalMs)).toFixed(1),
      low1Fps: +(1000 / Math.max(0.1, slowestMs)).toFixed(1),
      p95FrameMs: +p95.toFixed(1),
      worstFrameMs: +worst.toFixed(1),
      meanRenderCpuMs: +(list.reduce((s, f) => s + f.renderMs, 0) / n).toFixed(2),
      meanSimCpuMs: +(list.reduce((s, f) => s + f.simulationMs, 0) / n).toFixed(2),
      meanDrawCalls: +(list.reduce((s, f) => s + f.draws, 0) / n).toFixed(1),
      meanTriangles: Math.round(list.reduce((s, f) => s + f.triangles, 0) / n),
    };
  };

  const overall = aggregate(frames);
  const byZone = new Map();
  for (let i = 0; i < frames.length; i += 1) {
    const f = frames[i];
    let list = byZone.get(f.zone);
    if (!list) byZone.set(f.zone, list = []);
    list.push(f);
  }
  const zones = [];
  for (const [zone, list] of byZone) {
    if (list.length < 5) continue;
    zones.push({ zone, ...aggregate(list) });
  }
  const minZoneFps = zones.length ? Math.min(...zones.map(z => z.avgFps)) : overall.avgFps;
  return { map: mapName, ...overall, minZoneFps, zones };
}

/**
 * Stateful walkthrough benchmark controller driven once per simulation tick and once per render frame.
 */
export function createBenchmarkRunner(tour, { mapName = '', speed = WALK_SPEED, warmupSeconds = WARMUP_SECONDS } = {}) {
  const frames = [];
  let elapsed = 0;
  let distance = 0;
  let currentYaw = null;
  let currentPitch = -0.04;
  let currentZone = tour.points[0].zone;
  let finished = false;

  const initial = sampleTourAt(tour, 0);
  const ahead0 = sampleTourAt(tour, Math.min(tour.totalLength, 4));
  currentYaw = Math.atan2(-(ahead0.x - initial.x), -(ahead0.z - initial.z));

  function step(dt, player) {
    if (finished) return true;
    elapsed += dt;
    if (elapsed > warmupSeconds) {
      distance = Math.min(tour.totalLength, distance + speed * dt);
    }
    const pos = sampleTourAt(tour, distance);
    const lookPos = sampleTourAt(tour, Math.min(tour.totalLength, distance + 4.5));
    currentZone = pos.zone;

    const dx = lookPos.x - pos.x;
    const dz = lookPos.z - pos.z;
    const baseYaw = Math.hypot(dx, dz) > 0.05 ? Math.atan2(-dx, -dz) : currentYaw;
    // Gentle look-around sweep (~18 deg) so sites and side angles are inspected naturally.
    const sweepYaw = Math.sin(distance * 0.14) * 0.32;
    const targetYaw = baseYaw + sweepYaw;
    const turnAlpha = 1 - Math.exp(-dt * 5.5);
    currentYaw = currentYaw + wrapAngle(targetYaw - currentYaw) * turnAlpha;

    const targetPitch = -0.04 + Math.sin(distance * 0.09) * 0.05;
    currentPitch = currentPitch + (targetPitch - currentPitch) * turnAlpha;

    const prevX = player.x;
    const prevZ = player.z;
    player.x = pos.x;
    player.y = pos.y;
    player.z = pos.z;
    player.vx = dt > 1e-4 ? (pos.x - prevX) / dt : 0;
    player.vy = 0;
    player.vz = dt > 1e-4 ? (pos.z - prevZ) / dt : 0;
    player.yaw = currentYaw;
    player.pitch = currentPitch;
    player.grounded = true;
    player.crouched = false;
    player.stanceBlend = 0;
    player.eyeY = pos.y + EYE_OFFSET;

    if (distance >= tour.totalLength && elapsed > warmupSeconds + 0.5) {
      finished = true;
    }
    return finished;
  }

  function recordFrame({ frameMs, renderMs, simulationMs, draws, triangles }) {
    if (finished || elapsed <= warmupSeconds || !Number.isFinite(frameMs) || frameMs <= 0) return;
    frames.push({ zone: currentZone, frameMs, renderMs, simulationMs, draws, triangles });
  }

  function progress() {
    return tour.totalLength > 0 ? Math.min(1, distance / tour.totalLength) : 1;
  }

  return {
    step,
    recordFrame,
    progress,
    zone: () => currentZone,
    isFinished: () => finished,
    summary: () => summarizeBenchmark(frames, mapName),
  };
}
