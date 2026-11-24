import assert from 'node:assert/strict';
import test from 'node:test';
import { BoxGeometry, BufferGeometry, Float32BufferAttribute, Mesh, MeshBasicMaterial, Scene } from 'three';
import { deriveMeshCollision } from '../src/mesh-collision.mjs';
import { createPlayer, stepPlayer } from '../src/movement.mjs';

function box(scene, name, position, size) {
  const mesh = new Mesh(new BoxGeometry(...size), new MeshBasicMaterial());
  mesh.name = name;
  mesh.position.fromArray(position);
  scene.add(mesh);
}

test('derived collision places the player on a walkable spawn and sustains bunny hops', () => {
  const scene = new Scene();
  box(scene, 'Floor_AttackerSpawn', [20, 1.5, 10], [18, 1, 30]);
  box(scene, 'Scenery_Atk_Spawn', [62, 2.5, 52], [44, 1, 40]);
  box(scene, 'Skybox', [20, 40, 10], [160, 1, 160]);
  const { spawn, checkpoints, nearbySolids } = deriveMeshCollision(scene);
  assert.equal(spawn.y, 2);
  assert.ok(Math.hypot(spawn.x - 20, spawn.z - 10) < 6);
  assert.equal(checkpoints[0].id, 'spawn');
  const player = createPlayer(spawn);
  const events = [];
  for (let tick = 0; tick < 290; tick++) {
    events.push(...stepPlayer(player, { forward: 1, jump: tick > 48 }, nearbySolids(player.x, player.z, 1), { autoHop: true }));
  }
  assert.ok(events.includes('bhop'));
  assert.ok(Math.hypot(player.x - spawn.x, player.z - spawn.z) > 10);
  assert.ok(player.y >= 2);
});

test('nearby collision keeps floors and walls within range and excludes distant geometry', () => {
  const scene = new Scene();
  box(scene, 'Ground', [0, -0.2, 0], [18, 0.4, 18]);
  box(scene, 'Wall', [3, 2, 0], [0.2, 4, 14]);
  const { solids, nearbySolids } = deriveMeshCollision(scene);
  assert.ok(nearbySolids(2.5, 0, 1).length < solids.length / 5);
  assert.equal(nearbySolids(55, 2, 1).length, 0);
  const player = createPlayer({ x: 0, y: 0, z: 0 });
  for (let tick = 0; tick < 200; tick++) {
    stepPlayer(player, { strafe: 1 }, nearbySolids(player.x, player.z, 1));
  }
  assert.ok(player.x > 2 && player.x < 3);
});

test('a mesh without sufficient standing clearance produces an actionable setup error', () => {
  const scene = new Scene();
  assert.throws(() => deriveMeshCollision(scene), /walkable|collision/i);
});

test('steep roof shapes do not fill their full height into every collision column', () => {
  const scene = new Scene();
  box(scene, 'Ground', [0, -0.2, 0], [18, 0.4, 18]);
  box(scene, 'InvisibleWall', [-2.5, 7.5, 0], [1, 3, 1]);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([-3, 1, 0, 3, 10, 0, 3, 10, 1.5], 3));
  const roof = new Mesh(geometry, new MeshBasicMaterial());
  roof.name = 'SteepRoof';
  scene.add(roof);
  const { nearbySolids } = deriveMeshCollision(scene);
  assert.equal(nearbySolids(-2.5, 0, 0.08, 6, 9).length, 0);
  assert.ok(nearbySolids(-2.5, 0, 0.15, 1, 3).length > 0);
  assert.ok(nearbySolids(2.7, 0.3, 0.15, 8.5, 10).length > 0);
});

test('deriveMeshCollision never places ally or enemy match spawns inside hollow wall cavities', () => {
  const scene = new Scene();
  // Continuous main arena floor spanning x in [-10, 10], z in [-28, 28].
  box(scene, 'Floor_AttackerSpawn', [0, -0.5, 0], [20, 1, 56]);
  // Solid wall sealing off a hollow interior cavity at x in [4.5, 9.5], z in [-26, -14]
  // (mirrors Haven enemy spawn where a hollow architectural wall sits 1.6m beside enemy anchor).
  box(scene, 'Wall_Front', [4.5, 2.5, -20], [0.5, 5, 12]);
  box(scene, 'Wall_Back', [9.5, 2.5, -20], [0.5, 5, 12]);
  box(scene, 'Wall_North', [7.0, 2.5, -26], [5.5, 5, 0.5]);
  box(scene, 'Wall_South', [7.0, 2.5, -14], [5.5, 5, 0.5]);

  const derived = deriveMeshCollision(scene);
  assert.ok(derived.matchSpawns, 'Expected derived matchSpawns');
  const [allies, enemies] = derived.matchSpawns;
  assert.equal(allies.length, 4);
  assert.equal(enemies.length, 5);
  for (const botSpawn of [...allies, ...enemies]) {
    const insideCavity = botSpawn.x > 4.2 && botSpawn.x < 9.8 && botSpawn.z > -26.3 && botSpawn.z < -13.7;
    assert.equal(insideCavity, false,
      `Bot spawn (${botSpawn.x.toFixed(2)}, ${botSpawn.y.toFixed(2)}, ${botSpawn.z.toFixed(2)}) landed inside sealed hollow wall cavity`);
  }
});
