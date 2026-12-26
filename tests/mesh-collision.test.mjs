import assert from 'node:assert/strict';
import test from 'node:test';
import { BoxGeometry, BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, PlaneGeometry, Scene } from 'three';
import { deriveMeshCollision, markContainedBoxes, restoreMeshCollision, sortIndices } from '../src/mesh-collision.mjs';
import { createPlayer, stepPlayer } from '../src/movement.mjs';

function box(scene, name, position, size) {
  const mesh = new Mesh(new BoxGeometry(...size), new MeshBasicMaterial());
  mesh.name = name;
  mesh.position.fromArray(position);
  scene.add(mesh);
}

test('exported CS fence panels stop movement while gaps, loose wires and overlays remain open', () => {
  for (const [map, material, blend] of [
    ['dust2', 'dust_chainlink_fence_wire_001', false],
    ['train', 'chainlink_fence_wire_001', false],
    ['vertigo', 'chainlink_fence_wire_001', false],
    ['overpass', 'chainlink_fence_wire_002', false],
    ['nuke', 'chainlink_fence_001_card', true],
    ['mirage', 'metalfence004a', true],
  ]) {
    const scene = new Scene();
    box(scene, 'Ground', [0, -0.5, 0], [20, 1, 20]);
    const panel = (x, name, surface) => {
      const mesh = new Mesh(new PlaneGeometry(2, 3), new MeshBasicMaterial({
        name: surface, transparent: blend, alphaTest: blend ? 0 : 0.5,
      }));
      mesh.name = name;
      mesh.position.set(x, 1.5, -1.5);
      scene.add(mesh);
    };
    panel(-3, 'n0_lr0_agg_merge_' + material + '_0_fragment1', material);
    panel(3, 'n0_lr0_agg_merge_wire_001', 'loose_wire');
    panel(0, 'n0_lr0_c0_s_mesh_overlay0', material);
    const { nearbySolids } = deriveMeshCollision(scene, [], [], 'local-' + map);
    for (const x of [-3, 0, 3]) {
      const player = createPlayer({ x, y: 0.05, z: 0 });
      for (let i = 0; i < 96; i++) stepPlayer(player, { forward: 1 }, nearbySolids(x, player.z, 1));
      assert.ok(x === -3 ? player.z > -1.2 && player.z < -1 : player.z < -2, map + ' lane ' + x + ' z=' + player.z);
    }
  }
});

test('CS ground and walls named after a grass or debris blend are solid, plants and litter of the same name are not', () => {
  const build = (name, ShaderName, alphaTest = 0) => {
    const scene = new Scene();
    box(scene, 'Ground', [0, -0.2, 0], [14, 0.4, 14]);
    box(scene, name, [0, 1, 0], [2, 0.4, 2]);
    Object.assign(scene.children.at(-1).material, { name: ShaderName ? name.replace(/^n0_lr0_agg_merge_|_0_fragment1$/g, '') : '', alphaTest, userData: ShaderName ? { vmat: { ShaderName } } : {} });
    return deriveMeshCollision(scene, [], [], 'local-cache').nearbySolids(0, 0, 0.5, 0.9, 1.6).length > 0;
  };
  assert.ok(build('n0_lr0_agg_merge_ch2_blend_asphalt_gravel_grass_001_0_fragment1', 'csgo_environment_blend.vfx'));
  assert.ok(build('n0_lr0_agg_merge_hr_grass_dirt_blend_001_0_fragment1', 'csgo_lightmappedgeneric.vfx'));
  assert.ok(build('n0_lr0_agg_merge_inferno_stone_wall_09_debris_0_fragment1', 'csgo_environment.vfx'));
  assert.ok(build('n0_lr0_agg_merge_eldorado_blend_wall_stone_05_mural_02_0_fragment1'));
  assert.ok(!build('n0_lr0_agg_merge_zebra_grass_01_0_fragment1', 'csgo_foliage.vfx', 0.5));
  assert.ok(!build('n0_lr0_agg_merge_composite_debris2_0_fragment1', 'csgo_vertexlitgeneric.vfx'));
  assert.ok(!build('n0_lr0_agg_merge_flower_magnolia_leaves_1_0_fragment1', 'csgo_environment.vfx', 0.5));
  assert.ok(!build('n0_lr0_agg_merge_cable_kit_01_clean_0_fragment1', 'csgo_environment.vfx'));
});

test('decorative lights and fixtures never become player collision', () => {
  const scene = new Scene();
  box(scene, 'Ground', [0, -0.2, 0], [14, 0.4, 14]);
  box(scene, 'StaticMeshActor_12', [0, 1.2, 0], [1.2, 0.3, 1.2]);
  scene.children.at(-1).material.name = 'ceiling_light_fixture';
  box(scene, 'Ceiling Light', [2, 1.2, 0], [0.6, 0.25, 0.6]);
  const { nearbySolids } = deriveMeshCollision(scene, [], [], 'local-mirage');
  assert.deepEqual(nearbySolids(0, 0, 1, 0.9, 1.6), []);
  assert.deepEqual(nearbySolids(2, 0, 1, 0.9, 1.6), []);
});

test('scaffolding, trunks and poles stop the player on Mirage, leaves and the fittings up on a pole do not', () => {
  const stopsAt = (name, material = name, alphaTest = 0) => {
    const scene = new Scene();
    box(scene, 'Ground', [0, -0.2, 0], [14, 0.4, 14]);
    box(scene, `n0_lr0_agg_merge_${name}_0_fragment1`, [1, 1, 0], [0.2, 2, 0.4]);
    Object.assign(scene.children.at(-1).material, { name: material, alphaTest });
    box(scene, 'CatwalkWall', [3, 1, 0], [0.2, 2, 1.5]);
    const player = createPlayer({ x: 0, y: 0, z: 0, yaw: -Math.PI / 2 });
    const { nearbySolids } = deriveMeshCollision(scene, [], [], 'local-mirage');
    for (let i = 0; i < 140; i++) stepPlayer(player, { forward: 1 }, nearbySolids(player.x, player.z, 1));
    assert.ok(player.grounded);
    return player.x;
  };
  for (const solid of ['aztec_scaffolding_system', 'urban_trees_barks01_still', 'mall_trees_barks01', 'urban_palm_trunkdust_animated', 'telephone_pole001']) {
    const x = stopsAt(solid);
    assert.ok(x > 0.5 && x < 0.6, `${solid} stopped at ${x}`);
  }
  for (const [open, alphaTest] of [['urban_trees_branches03', 0.5], ['mall_trees_branches01', 0.5], ['telephone_pole_addons001', 0]]) {
    const x = stopsAt(open, open, alphaTest);
    assert.ok(x > 2.5 && x < 2.6, `${open} stopped at ${x}`);
  }
});

test('CS props that are solid in the game stay solid when their name also names a light, water or a decal', () => {
  const solid = (name, map = 'local-dust2', alphaTest = 0) => {
    const scene = new Scene();
    box(scene, 'Ground', [0, -0.2, 0], [14, 0.4, 14]);
    box(scene, `n0_lr0_agg_merge_${name}_0_fragment1`, [0, 1, 0], [1, 2, 1]);
    Object.assign(scene.children.at(-1).material, { name, alphaTest });
    return deriveMeshCollision(scene, [], [], map).nearbySolids(0, 0, 0.6, 0.5, 1.5).length > 0;
  };
  for (const name of ['dust_shipping_crate_02_wood_decals', 'dust_shipping_crate_01_painted_decals', 'inferno_crate_wood_light_02', 'dust_light_pole_color',
    'dust_light_pole_02_color', 'nuke_light_fixture_pole_color', 'light_floodlight', 'overpass_lamp', 'overpass_water_dispenser', 'cable_spool', 'cable_bundle_1b_tintable',
    'hpe_plaster_trim_light', 'inferno_stone_trim_block_01_light', 'dust_trash_bag_02_color', 'debris_rock_pile_1', 'coop_inflatable_boat_water', 'lamps_off']) {
    assert.ok(solid(name), name);
  }
  assert.ok(solid('flower_barrel', 'local-mirage', 0.5));
  for (const name of ['inferno_wood_crate_decals_01', 'ceiling_light', 'wall_lamp_bulb', 'light_shop_off', 'wall_wires1', 'cable_kit_01_clean', 'flower_a',
    'anubis_water_coast', 'composite_debris2', 'nuke_ceiling_light_color', 'recessed_lighting_fixture_color', 'dust_wires_01']) {
    assert.ok(!solid(name), name);
  }
});

test('Mirage keeps the broken plaster out of the way in the holes behind both vents', () => {
  const scene = new Scene();
  box(scene, 'Ground', [-18, -5, -31], [24, 0.4, 24]);
  const plaster = (position, size) => {
    box(scene, 'n0_lr0_agg_merge_wall_hole_diffuse_0_fragment1', position, size);
    scene.children.at(-1).material.name = 'wall_hole_diffuse';
  };
  plaster([-11, -1.3, -29.7], [0.2, 0.3, 1]);
  plaster([-24.7, -4.2, -33.9], [0.8, 0.2, 0.2]);
  plaster([-25.9, -3.2, -33.9], [0.2, 1.6, 0.2]);
  plaster([-24.7, -2.4, -33.9], [0.8, 0.2, 0.2]);
  const { nearbySolids } = deriveMeshCollision(scene, [], [], 'local-mirage');
  assert.equal(nearbySolids(-11, -29.7, 0.3, -1.4, -1.2).length, 0, 'the edge of the ladder room hole');
  assert.equal(nearbySolids(-24.7, -33.9, 0.3, -4.25, -4.15).length, 0, 'the rubble on the sill of the window room hole');
  assert.ok(nearbySolids(-25.9, -33.9, 0.05, -3.4, -3).length > 0, 'its side');
  assert.ok(nearbySolids(-24.7, -33.9, 0.3, -2.45, -2.35).length > 0, 'its top');
});

test('CS climbing ladder models do not block the player walking up to the wall behind them', () => {
  const scene = new Scene();
  box(scene, 'Ground', [0, -0.2, 0], [14, 0.4, 14]);
  box(scene, 'n0_lr0_agg_prop_metal_ladder_001_0_fragment3', [1, 2, 0], [0.1, 4, 0.7]);
  box(scene, 'Wall', [1.3, 2, 0], [0.2, 4, 3]);
  const player = createPlayer({ x: 0, y: 0, z: 0, yaw: -Math.PI / 2 });
  const { nearbySolids } = deriveMeshCollision(scene, [], [], 'local-nuke');
  for (let i = 0; i < 140; i++) stepPlayer(player, { forward: 1 }, nearbySolids(player.x, player.z, 1));
  assert.ok(player.x > 0.8 && player.x < 0.9, `stopped at ${player.x}`);
});

test('the CS map grid keeps a 19-unit stair climbable and a 20-unit riser solid', () => {
  const unit = 0.0254;
  for (const mapId of ['local-mirage', 'local-nuke']) {
    for (const units of [19, 20]) {
      const scene = new Scene();
      const groundY = 0.008;
      box(scene, 'Ground', [0, groundY - 0.5, 0], [8, 1, 8]);
      box(scene, 'Stair', [0, groundY + units * unit / 2, -2.5], [3, units * unit, 2]);
      const { nearbySolids } = deriveMeshCollision(scene, [], [], mapId);
      const player = createPlayer({ x: 0, y: groundY + 0.1, z: 0 });
      for (let i = 0; i < 32; i++) stepPlayer(player, {}, nearbySolids(player.x, player.z, 1));
      for (let i = 0; i < 64; i++) stepPlayer(player, { forward: 1 }, nearbySolids(player.x, player.z, 1));
      if (units === 19) assert.ok(player.z < -1.8 && player.y > groundY + 0.4, `${mapId} climb at ${player.z}, ${player.y}`);
      else assert.ok(player.z >= -1.5 + 0.31 && player.y < groundY + 0.02, `${mapId} blocked at ${player.z}, ${player.y}`);
    }
  }
});

test('collision intervals retain high and low floors when their encoded bounds exceed 32 bits', () => {
  const scene = new Scene();
  box(scene, 'Attacker Spawn Ground', [0, -0.2, 0], [8, 0.4, 8]);
  box(scene, 'Upper Floor', [0, 600, 0], [8, 0.4, 8]);
  const { nearbySolids } = deriveMeshCollision(scene, [], [], 'local-nuke');
  const low = nearbySolids(0, 0, 0.4, -0.1, 0.1);
  const high = nearbySolids(0, 0, 0.4, 600.1, 600.3);
  assert.ok(low.length > 0 && low.every(box => Math.abs(box.y) < 0.1));
  assert.ok(high.length > 0 && high.every(box => Math.abs(box.y - 600.2) < 0.1));
});

test('Mirage clears the Catwalk sign and pole while keeping the parapet solid', () => {
  const scene = new Scene();
  box(scene, 'Ground', [-12, -4.6, -22], [14, 0.4, 14]);
  box(scene, 'Catwalk parapet', [-13.1, -3.8, -22], [0.4, 1, 4]);
  box(scene, 'B sign panel', [-12.4, -3.3, -22.1], [0.05, 1.8, 1]);
  scene.children.at(-1).material.name = 'metal_corrugated03a';
  box(scene, 'Unrelated corrugated wall', [-12.4, -3.3, -24], [0.05, 1.8, 1]);
  scene.children.at(-1).material.name = 'metal_corrugated03a';
  box(scene, 'Catwalk pole', [-13.15, -2.8, -20.22], [0.08, 3, 0.08]);
  scene.children.at(-1).material.name = 'fence001';
  box(scene, 'Unrelated railing', [-13.15, -2.8, -23.45], [0.08, 2, 0.08]);
  scene.children.at(-1).material.name = 'fence001';

  const mirageGrid = deriveMeshCollision(scene, [], [], 'local-mirage');
  const mirage = restoreMeshCollision(structuredClone(mirageGrid.cacheData)).nearbySolids;
  const otherMap = deriveMeshCollision(scene).nearbySolids;
  assert.ok(mirage(-12.4, -22, 0.1, -4.1, -2.35).every(solid => solid.landingEdges));
  assert.ok(otherMap(-12.4, -22, 0.1, -4.1, -2.35).length > 0);
  assert.ok(mirage(-13.1, -22, 0.1, -4.1, -2.35).length > 0);
  assert.ok(mirage(-12.4, -24, 0.1, -4.1, -2.35).length > 0);
  assert.equal(mirage(-13.15, -20.22, 0.1, -2.7, -1.4).length, 0);
  assert.ok(otherMap(-13.15, -20.22, 0.1, -2.7, -1.4).length > 0);
  assert.ok(mirage(-13.15, -23.45, 0.1, -2.7, -1.4).length > 0);

  const sign = { x: -12.4, z: -22.1 };
  const landing = createPlayer({ ...sign, y: -2 });
  const below = createPlayer({ ...sign, y: -3.5 });
  below.vy = 6;
  for (let tick = 0; tick < 18; tick++) {
    stepPlayer(below, {}, mirage(below.x, below.z, 1));
  }
  assert.ok(below.y > -2.9 && below.vy > 0, 'can rise through the underside of the sign');
  for (let tick = 0; tick < 64; tick++) {
    stepPlayer(landing, {}, mirage(landing.x, landing.z, 1));
  }
  assert.ok(landing.grounded && Math.abs(landing.y + 2.4) < 1e-5, 'lands on the sign top');
});

test('vertically overlapping faces in one cell do not pull an overhead edge down to player height', () => {
  const scene = new Scene();
  box(scene, 'Ground', [0, -0.2, 0], [12, 0.4, 12]);
  box(scene, 'Tall Wall', [0.25, 1.25, 0.75], [0.02, 2.5, 0.2]);
  box(scene, 'Overhang', [0.06, 2.75, 0.75], [0.02, 0.9, 0.2]);
  const { nearbySolids } = deriveMeshCollision(scene);
  const player = createPlayer({ x: -0.16, y: 0, z: 0, yaw: Math.PI });
  for (let i = 0; i < 52; i++) stepPlayer(player, { forward: 1 }, nearbySolids(player.x, player.z, 1));
  assert.ok(player.z > 1.5, `The path beside the lower wall must stay open, stopped at ${player.z}`);
});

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

test('competitive practice spots stay on reachable ground even when scenery has a larger floor', () => {
  const scene = new Scene();
  box(scene, 'Ground', [0, -0.5, 0], [44, 1, 20]);
  box(scene, 'Ground', [90, -0.5, 0], [80, 1, 80]);
  const start = [{ id: 'spawn', name: 'Start', x: 0, y: 0, z: 0 }];
  const { checkpoints } = deriveMeshCollision(scene, [], start, 'local-nuke');
  assert.ok(checkpoints.some(point => point.id === 'mid'));
  assert.ok(checkpoints.every(point => Math.abs(point.x) < 22));
  assert.ok(!checkpoints.some(point => point.id.startsWith('site-')));
});

test('site practice checkpoints land on their authored floor and omit unreachable sites', () => {
  const scene = new Scene();
  box(scene, 'Floor_AttackerSpawn', [0, -0.5, 0], [20, 1, 15]);
  box(scene, 'Floor_A', [38, 4.5, -18], [12, 1, 14]);
  box(scene, 'Floor_B', [-49, -2.5, 22], [12, 1, 14]);
  const sites = [{ id: 'a', name: 'A Site', x: 38, y: 6, z: -18 },
    { id: 'b', name: 'B Site', x: -49, y: -1.4, z: 22 },
    { id: 'c', name: 'C Site', x: 200, y: 0, z: -42 }];
  const { checkpoints } = deriveMeshCollision(scene, sites);
  for (const [index, floor] of [5, -2].entries()) {
    const raw = sites[index];
    const point = checkpoints.find(entry => entry.id === `site-${raw.id}`);
    assert.equal(point.name, raw.name);
    assert.ok(Math.hypot(point.x - raw.x, point.z - raw.z) <= 3.01);
    assert.ok(Math.abs(point.y - floor) < 0.01);
  }
  assert.ok(!checkpoints.some(point => point.name === 'C Site'));
  assert.ok(!deriveMeshCollision(scene).checkpoints.some(point => /site/i.test(point.name)));
});

test('a multi-material attacker spawn ground in its native map level takes priority over a larger courtyard', () => {
  const scene = new Scene(), placement = new Group();
  scene.add(placement);
  box(placement, 'mapkit_variant_0766ee11df49ae5d', [45, 2.5, 0], [14, 1, 14]);
  box(scene, 'PlazaFloor', [0, -0.5, 0], [35, 1, 35]);
  for (const [level, owner] of [['Pitt/Pitt_Art_AtkSpawn', 'Shell_0_AtkGroundB_1'], ['Ascent/Ascent_Art_Atk', 'AtkGround_7']]) {
    placement.userData = { mvmSourceMap: `ShooterGame/Content/Maps/${level}.umap`, mvmSourceOwner: owner };
    const { spawn } = deriveMeshCollision(scene);
    assert.ok(Math.abs(spawn.x - 45) <= 7 && Math.abs(spawn.z) <= 7);
    assert.equal(spawn.y, 3);
  }
});

test('a training session starts in the authored lobby and reaches its disconnected practice areas', () => {
  const scene = new Scene();
  box(scene, 'Floor_AttackerSpawn', [0, -1, 0], [30, 2, 30]);
  box(scene, 'AirlockFloor', [507, 9.5, 163], [14, 1, 14]);
  box(scene, 'RangeFloor', [591, 12.5, -57], [14, 1, 14]);
  const areas = [{ id: 'spawn', name: 'Airlock', x: 507.44, y: 11.12, z: 163.21 },
    { id: 'range', name: 'Range', x: 590.84, y: 13.54, z: -56.71 }];
  const { spawn, checkpoints } = deriveMeshCollision(scene, [], areas);
  assert.ok(Math.hypot(spawn.x - areas[0].x, spawn.z - areas[0].z) <= 3.01);
  assert.equal(checkpoints[0].name, 'Airlock');
  const range = checkpoints.find(point => point.id === 'range');
  assert.equal(range.name, 'Range');
  assert.ok(Math.abs(range.y - 13) < 0.01);
});

test('long movement routes have collision beyond the starting sector and at other elevations', () => {
  const scene = new Scene();
  box(scene, 'Floor_AttackerSpawn', [0, -0.5, 0], [16, 1, 12]);
  box(scene, 'Floor_Catwalk', [170, -0.5, 0], [324, 1, 6]);
  box(scene, 'Platform_Upper', [140, 44.5, 0], [12, 1, 8]);
  // GLTFLoader places the primitives below the native placement when it has multiple materials.
  const vista = new Group();
  vista.userData.mvmSourceMap = 'ShooterGame/Content/Maps/Test/Test_Art_AtkVista.umap';
  scene.add(vista);
  box(vista, 'StaticMeshActor_22', [200, 5, 0], [20, 1, 12]);
  const { spawn, nearbySolids } = deriveMeshCollision(scene);
  assert.ok(Math.abs(spawn.x) < 8);
  const p = createPlayer({ x: 108, y: 0, z: 0, yaw: 0, pitch: 0 });
  for (let i = 0; i < 260; i++) stepPlayer(p, { strafe: 1 }, nearbySolids(p.x, p.z, 1));
  assert.ok(p.x > 115 && p.grounded && Math.abs(p.y) < 0.01);
  const upper = createPlayer({ x: 140, y: 45.3, z: 0, yaw: 0, pitch: 0 });
  for (let i = 0; i < 64; i++) stepPlayer(upper, {}, nearbySolids(upper.x, upper.z, 1));
  assert.ok(upper.grounded && Math.abs(upper.y - 45) < 0.01);
  assert.ok(nearbySolids(325, 0, 1, -0.1, 0.1).length > 0);
  assert.deepEqual(nearbySolids(200, 0, 1, 4, 7), []);
});

test('long diagonal surfaces consume collision work in proportion to their occupied cells', () => {
  const scene = new Scene();
  box(scene, 'Floor_AttackerSpawn', [0, -0.5, 0], [12, 1, 12]);
  const vertices = [];
  for (let i = 0; i < 225; i++) {
    const y = 3 + i * 0.001;
    vertices.push(-84, y, -84, 84, y, 84, 84, y, 85);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  scene.add(new Mesh(geometry, new MeshBasicMaterial()));
  const { nearbySolids } = deriveMeshCollision(scene);
  assert.ok(nearbySolids(45, 45.2, 0.2, 2.8, 3.3).length > 0);
  assert.deepEqual(nearbySolids(45, -45, 1), []);
});

test('a mesh without sufficient standing clearance produces an actionable setup error', () => {
  const scene = new Scene();
  assert.throws(() => deriveMeshCollision(scene), /walkable|collision/i);
});

test('limited radar queries return the same first 180 height-filtered boxes', () => {
  const scene = new Scene();
  box(scene, 'Ground', [0, -0.2, 0], [18, 0.4, 18]);
  box(scene, 'Platform', [0, 4, 0], [12, 0.4, 12]);
  const { nearbySolids } = deriveMeshCollision(scene);
  const upperFloor = [0, 0, 34, 3, 5];
  const all = nearbySolids(...upperFloor);
  assert.ok(all.length > 180);
  const limited = nearbySolids(...upperFloor, 180);
  assert.equal(limited.length, 180);
  assert.deepEqual(limited, all.slice(0, 180));
  assert.deepEqual(nearbySolids(...upperFloor, 0), []);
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

test('restoreMeshCollision reproduces identical spawn, checkpoints, matchSpawns, solids, and queries from cached grid', () => {
  const scene = new Scene();
  box(scene, 'Floor_AttackerSpawn', [0, -0.5, 0], [20, 1, 24]);
  box(scene, 'Wall', [4, 1.5, 0], [0.5, 3, 10]);
  const derived = deriveMeshCollision(scene);
  const restored = restoreMeshCollision(derived.cacheData);
  assert.ok(restored);
  assert.deepEqual(restored.spawn, derived.spawn);
  assert.deepEqual(restored.checkpoints, derived.checkpoints);
  assert.deepEqual(restored.matchSpawns, derived.matchSpawns);
  assert.deepEqual(restored.nearbySolids(3.5, 0, 1.5, -1, 4), derived.nearbySolids(3.5, 0, 1.5, -1, 4));
  assert.deepEqual(restored.solids, derived.solids);
  assert.equal(restoreMeshCollision({ version: 999 }), null);
});

test('box edges clip accurately within cells without invisible air overhangs', () => {
  const scene = new Scene();
  box(scene, 'Floor_AttackerSpawn', [0, -0.5, 0], [20, 1, 20]);
  // Place a crate whose left face is at x = 1.21 (just 1 cm past the 1.20 cell boundary at CELL = 0.30).
  box(scene, 'Crate_A', [2.21, 0.75, 0], [2.0, 1.5, 2.0]);
  const { nearbySolids } = deriveMeshCollision(scene);

  // Walking toward the crate from x = 0 must reach right up to x = 1.21 - PLAYER_RADIUS (0.89),
  // never stopping 25-44 cm early at an inflated cell boundary!
  const walker = createPlayer({ x: 0, y: 0, z: 0 });
  for (let tick = 0; tick < 128; tick++) {
    stepPlayer(walker, { strafe: 1 }, nearbySolids(walker.x, walker.z, 1));
  }
  assert.ok(walker.x > 0.86 && walker.x < 0.91, `Expected player to stop right against crate at ~0.89, got ${walker.x}`);

  // Dropping from above just 5 cm outside the crate edge (x = 1.21 - PLAYER_RADIUS - 0.05 = 0.84)
  // must fall cleanly to y = 0 instead of landing on an invisible air ledge!
  const dropper = createPlayer({ x: 0.84, y: 2.0, z: 0 });
  for (let tick = 0; tick < 128; tick++) {
    stepPlayer(dropper, {}, nearbySolids(dropper.x, dropper.z, 1));
  }
  assert.ok(dropper.grounded && Math.abs(dropper.y) < 0.05, `Expected dropper outside crate to land on floor y=0, got y=${dropper.y}`);
});

test('non-solid floaters, decals, and foliage cutouts are excluded while solid glass and fences stay collidable', () => {
  const scene = new Scene();
  box(scene, 'Floor_AttackerSpawn', [0, -0.5, 0], [20, 1, 20]);
  const floater = new Mesh(new BoxGeometry(1, 2, 1), Object.assign(new MeshBasicMaterial({ transparent: true, opacity: 1 }), { name: 'Floater_17_M0_KingdomTechSmall_MI' }));
  floater.position.set(2, 1, 0);
  const foliage = new Mesh(new BoxGeometry(1, 2, 1), Object.assign(new MeshBasicMaterial({ alphaTest: 0.33 }), { name: 'Foliage_9_M0_Ivy_MI' }));
  foliage.position.set(4, 1, 0);
  const glass = new Mesh(new BoxGeometry(0.2, 2, 2), Object.assign(new MeshBasicMaterial({ transparent: true, opacity: 1 }), { name: 'Glass_M0B_MI' }));
  glass.position.set(6, 1, 0);
  const fence = new Mesh(new BoxGeometry(0.2, 2, 2), Object.assign(new MeshBasicMaterial({ alphaTest: 0.33 }), { name: 'Construction_M0_WalkwayFenceVent_MI' }));
  fence.position.set(-4, 1, 0);
  scene.add(floater, foliage, glass, fence);

  const { nearbySolids } = deriveMeshCollision(scene);
  assert.equal(nearbySolids(2, 0, 0.2, 0.4, 1.8).length, 0, 'Transparent floater should not collide');
  assert.equal(nearbySolids(4, 0, 0.2, 0.4, 1.8).length, 0, 'Masked foliage cutout should not collide');
  assert.ok(nearbySolids(6, 0, 0.2, 0.4, 1.8).length > 0, 'Transparent solid glass must still collide');
  assert.ok(nearbySolids(-4, 0, 0.2, 0.4, 1.8).length > 0, 'Masked solid fence must still collide');
});

test('identified CS decorations stay pass-through while adjacent crates stay solid', () => {
  for (const [map, names] of [
    ['local-mirage', ['garbage_metalcan001a', 'metalbucket01a', 'magixx_sauce_bottle_breakable_01a']],
    ['local-nuke', ['n0_lr0_agg_prop_nuke_clipboard_holder_color_0_fragment1', 'n0_lr0_agg_prop_nuke_fire_extinguisher_color_0_fragment6', 'nuke_office_desk_mug']],
  ]) {
    const scene = new Scene();
    box(scene, 'Floor_AttackerSpawn', [0, -0.5, 0], [20, 1, 20]);
    for (const [index, name] of names.entries()) box(scene, name, [(index + 1) * 2, 0.4, 0], [0.5, 0.8, 0.5]);
    box(scene, 'Boost_Crate', [-3, 0.5, 0], [0.8, 1, 0.8]);
    const { nearbySolids } = deriveMeshCollision(scene, [], [], map);
    for (let i = 1; i <= names.length; i++) assert.equal(nearbySolids(i * 2, 0, 0.2, 0.3, 0.7).length, 0, names[i - 1]);
    assert.ok(nearbySolids(-3, 0, 0.6, 0.3, 0.7).length > 0);
  }
});

test('sortIndices orders indices by value with ties by index for 32-bit and 53-bit keys', () => {
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  for (const [count, range] of [[0, 1], [1, 1], [2, 3], [40, 50], [40, 2 ** 32], [3000, 2 ** 32], [70000, 2 ** 32]]) {
    const values = new Float64Array(count);
    for (let i = 0; i < count; i++) values[i] = Math.floor(random() * range);
    const order = new Int32Array(count);
    sortIndices(values, 1, count, order);
    const expected = Array.from({ length: count }, (_, i) => i).sort((a, b) => values[a] - values[b] || a - b);
    assert.deepEqual([...order], expected, `count ${count}, range ${range}`);
  }
  const spans = Int32Array.from([5, 6, 2, 9, 5, 7, 0, 1]);
  const order = new Int32Array(4);
  sortIndices(spans, 2, 4, order);
  assert.deepEqual([...order], [3, 1, 0, 2]);
});

test('markContainedBoxes drops exactly the boxes another box of the list contains', () => {
  let seed = 11;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const pick = limit => Math.floor(random() * limit);
  for (const count of [2, 5, 23, 24, 60, 400]) {
    for (let round = 0; round < 6; round++) {
      const spans = new Int32Array(count * 2);
      const footprints = new Uint32Array(count);
      const seen = new Set();
      for (let i = 0; i < count;) {
        const bottom = pick(40), top = bottom + 1 + pick(round % 2 ? 30 : 3);
        const x0 = pick(8) * 30, x1 = Math.min(255, x0 + 1 + pick(5) * 30);
        const z0 = pick(8) * 30, z1 = Math.min(255, z0 + 1 + pick(5) * 30);
        const footprint = (x0 | (x1 << 8) | (z0 << 16) | (z1 << 24)) >>> 0;
        if (seen.has(`${bottom},${top},${footprint}`)) continue;
        seen.add(`${bottom},${top},${footprint}`);
        spans[i * 2] = bottom;
        spans[i * 2 + 1] = top;
        footprints[i++] = footprint;
      }
      const contained = new Uint8Array(count).fill(9);
      markContainedBoxes(spans, footprints, count, contained);
      const inside = (outer, inner) => (outer & 0xff) <= (inner & 0xff) && ((outer >>> 8) & 0xff) >= ((inner >>> 8) & 0xff) &&
        ((outer >>> 16) & 0xff) <= ((inner >>> 16) & 0xff) && (outer >>> 24) >= (inner >>> 24);
      for (let i = 0; i < count; i++) {
        let expected = 0;
        for (let j = 0; j < count && !expected; j++) {
          if (j !== i && spans[j * 2] <= spans[i * 2] && spans[j * 2 + 1] >= spans[i * 2 + 1] &&
              inside(footprints[j], footprints[i])) expected = 1;
        }
        assert.equal(contained[i], expected, `count ${count}, round ${round}, box ${i}`);
      }
    }
  }
});

test('a mesh indexing part of a shared vertex buffer collides like the same mesh on its own buffer', () => {
  const solids = shared => {
    const scene = new Scene();
    box(scene, 'Floor_AttackerSpawn', [0, -0.5, 0], [12, 1, 12]);
    const crate = new BoxGeometry(1.1, 0.9, 0.7);
    if (shared) {
      // Prepared CS maps index a small slice of one big buffer: unused vertices sit on both sides of it.
      const own = crate.attributes.position.array;
      const before = 11, after = 7;
      const positions = new Float32Array(own.length + (before + after) * 3);
      for (let i = 0; i < before + after; i++) positions.set(own.subarray(0, 3), (i < before ? i : own.length / 3 + i) * 3);
      positions.set(own, before * 3);
      const index = Array.from(crate.index.array, value => value + before);
      crate.setAttribute('position', new Float32BufferAttribute(positions, 3));
      crate.setIndex(index);
    }
    const mesh = new Mesh(crate, new MeshBasicMaterial());
    mesh.name = 'Crate';
    mesh.position.set(1.37, 0.45, -0.81);
    mesh.rotation.y = 0.6;
    scene.add(mesh);
    const { nearbySolids } = deriveMeshCollision(scene);
    return nearbySolids(1.37, -0.81, 1.2, 0.05, 2);
  };
  const own = solids(false);
  assert.ok(own.length > 0);
  assert.deepEqual(solids(true), own);
});
