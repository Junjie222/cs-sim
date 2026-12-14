import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBenchmarkTour, createBenchmarkRunner, findNavPath, summarizeBenchmark } from '../src/benchmark.mjs';

function makeGridNav(cols = 6, rows = 6, step = 5) {
  const nodes = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      nodes.push({ index: r * cols + c, x: c * step, y: 0, z: r * step, edges: [], component: 0 });
    }
  }
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const n = nodes[r * cols + c];
      if (c > 0) n.edges.push(nodes[r * cols + c - 1]);
      if (c + 1 < cols) n.edges.push(nodes[r * cols + c + 1]);
      if (r > 0) n.edges.push(nodes[(r - 1) * cols + c]);
      if (r + 1 < rows) n.edges.push(nodes[(r + 1) * cols + c]);
    }
  }
  return { nodes, components: new Map([[0, nodes]]) };
}

test('findNavPath finds the shortest walkable path across the nav graph', () => {
  const nav = makeGridNav(5, 5, 4);
  const path = findNavPath(nav, nav.nodes[0], nav.nodes[24]);
  assert.equal(path[0], nav.nodes[0]);
  assert.equal(path.at(-1), nav.nodes[24]);
  assert.equal(path.length, 9, '4 right + 4 down = 9 nodes on a 5x5 grid');
});

test('buildBenchmarkTour connects Spawn, sites, and Enemy Spawn and runner walks and summarizes FPS', () => {
  const nav = makeGridNav(8, 8, 5);
  const match = {
    map: {
      name: 'TestMap',
      spawn: { x: 0, y: 0, z: 0 },
      matchSpawns: [[{ x: 0, y: 0, z: 0 }], [{ x: 35, y: 0, z: 35 }]],
    },
    nav,
    mainComp: 0,
    sites: [
      { id: 'a', name: 'A Site', x: 30, y: 0, z: 5 },
      { id: 'b', name: 'B Site', x: 5, y: 0, z: 30 },
    ],
  };

  const tour = buildBenchmarkTour(match);
  assert.ok(tour && tour.points.length > 10);
  assert.ok(tour.totalLength > 40);
  assert.ok(tour.zones.some(z => z.includes('A Site')));
  assert.ok(tour.zones.some(z => z.includes('B Site')));
  assert.ok(tour.points.every((point, index, points) => index === 0 || point.dist - points[index - 1].dist <= 5.001),
    'site transitions follow the same connected path');

  const runner = createBenchmarkRunner(tour, { mapName: 'TestMap', speed: 20, warmupSeconds: 0.2 });
  const player = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false, stanceBlend: 0, eyeY: 1.6 };
  let ticks = 0;
  while (!runner.isFinished() && ticks < 2000) {
    runner.step(0.05, player);
    runner.recordFrame({ frameMs: 7.5, renderMs: 4.5, simulationMs: 0.5, draws: 110, triangles: 250000 });
    ticks += 1;
  }
  assert.equal(runner.isFinished(), true);
  assert.equal(runner.progress(), 1);
  const summary = runner.summary();
  assert.equal(summary.map, 'TestMap');
  assert.ok(summary.samples > 20);
  assert.ok(Math.abs(summary.avgFps - 133.3) < 1);
  assert.ok(Math.abs(summary.low1Fps - 133.3) < 1);
  assert.ok(summary.zones.length >= 2);
});

test('summarizeBenchmark computes avg, 1% low, p95, and minZoneFps accurately', () => {
  const frames = [
    ...Array.from({ length: 10 }, () => ({ zone: 'A', frameMs: 5, renderMs: 3, simulationMs: 0.5, draws: 80, triangles: 100000 })),
    ...Array.from({ length: 9 }, () => ({ zone: 'B', frameMs: 8, renderMs: 5, simulationMs: 0.5, draws: 140, triangles: 200000 })),
    { zone: 'B', frameMs: 20, renderMs: 14, simulationMs: 0.5, draws: 140, triangles: 200000 },
  ];
  const s = summarizeBenchmark(frames, 'Nuke');
  assert.equal(s.samples, 20);
  assert.equal(s.worstFrameMs, 20);
  assert.equal(s.low1Fps, 50);
  assert.equal(s.zones.length, 2);
  assert.equal(s.minZoneFps, s.zones[1].avgFps);
});

test('a one-way exit cannot splice an unreachable landmark into the walk', () => {
  const nav = makeGridNav(5, 2, 5);
  const isolated = nav.nodes[3];
  for (const node of nav.nodes) node.edges = node.edges.filter(edge => edge !== isolated);
  nav.travel = () => false;
  const tour = buildBenchmarkTour({
    map: { spawn: nav.nodes[0] }, nav, mainComp: 0,
    sites: [{ ...isolated, name: 'Blocked' }, { ...nav.nodes[9], name: 'Open' }],
  });
  assert.ok(tour.zones.every(zone => !zone.includes('Blocked')));
  assert.ok(tour.points.every(p => p.x % 5 === 0 && p.z % 5 === 0), 'respect blocked shortcuts');
  assert.equal(tour.totalLength, 50);
});

test('1% low uses the mean of the slowest frame times and excludes warmup', () => {
  const tour = { totalLength: 20, points: [
    { x: 0, y: 0, z: 0, dist: 0, zone: 'A' },
    { x: 20, y: 0, z: 0, dist: 20, zone: 'A' },
  ] };
  const runner = createBenchmarkRunner(tour, { warmupSeconds: 1 });
  const player = { x: 0, z: 0 };
  const frame = frameMs => runner.recordFrame({ frameMs, renderMs: 1, simulationMs: 1, draws: 10, triangles: 10 });
  runner.step(1, player);
  frame(900);
  runner.step(0.01, player);
  frame(Infinity);
  for (let i = 0; i < 198; i++) frame(5);
  frame(10);
  frame(30);
  assert.equal(runner.summary().samples, 200);
  assert.equal(runner.summary().low1Fps, 50);
  assert.equal(runner.summary().worstFrameMs, 30);
});

test('the route ends at its distance limit even in the middle of a navigation edge', () => {
  const nav = makeGridNav(25, 1, 7);
  const tour = buildBenchmarkTour({ map: { spawn: nav.nodes[0] }, nav, sites: [nav.nodes.at(-1)] });
  assert.equal(tour.totalLength, 150);
  assert.equal(tour.points.at(-1).x, 150);
});
