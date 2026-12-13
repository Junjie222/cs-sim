import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion } from 'three';
import { createRagdoll, RAGDOLL_BONES, RAGDOLL_PARENTS, ragdollParticles, ragdollSettled, REST_SECONDS, sampleRagdoll, simulateRagdoll, STEP } from '../src/ragdoll.mjs';
import { REST_POSES } from './cs2-fixture.mjs';

// The corpse ragdoll is pure maths: these tests drive it with the real CS2 rig's rest poses (tests/ragdoll-rest.json: the 23 driven
// bones in world space, feet on y = 0) and check what the user sees: the same pose for the same inputs however it is reached, no
// stretching, no popping, no sinking, a body that comes to rest, and a fall that depends on where and how it was hit.

const near = (actual, expected, epsilon = 1e-6) => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} !~ ${expected}`);
const slab = (top, thickness) => ({ x: 0, y: top - thickness / 2, z: 0, w: 100, h: thickness, d: 100 });
const flatWorld = { solids: () => [slab(0, 1)] };
const thinWorld = { solids: () => [slab(0, 0.01)] }; // the map's floors are paper-thin shells
const SHOT_NEG_Z = [0, -1]; // the bullet travels along -z (the standing rig faces -z, so this is a shot from behind)
const shotFromFront = [0, 1];

function input(pose, extra = {}) {
  return { rest: REST_POSES[pose], velocity: [0, 0, 0], zone: 'body', shot: shotFromFront, index: 0, floorY: 0, ...extra };
}
const everyBone = (sim, rest, step) => ragdollParticles(sim, rest, step).bones;
const lowest = bones => Math.min(...Object.values(bones).map(p => p[1]));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const angleBetween = (a, b) => Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b)))));
const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

const SCENARIOS = [
  ['idle', { zone: 'head' }], ['idle', { zone: 'body', index: 1 }], ['idle', { zone: 'leg' }], ['crouch', { zone: 'body' }],
  ['run', { zone: 'body', velocity: [0, 0, -5.7] }], ['runE', { zone: 'leg', velocity: [5.7, 0, 0] }], ['air', { zone: 'head', velocity: [0, -3, -4] }],
];

test('the fall starts exactly in the pose of the animation the player was in', () => {
  for (const pose of Object.keys(REST_POSES)) {
    const sim = createRagdoll(input(pose), flatWorld);
    const out = sampleRagdoll(sim, 0);
    RAGDOLL_BONES.forEach((name, b) => {
      const rest = REST_POSES[pose][name], size = Math.hypot(...rest.slice(3)); // (the fixture is rounded to 4 decimals)
      const dot = Math.abs(rest[3] * out.quats[b * 4] + rest[4] * out.quats[b * 4 + 1] + rest[5] * out.quats[b * 4 + 2] + rest[6] * out.quats[b * 4 + 3]) / size;
      assert.ok(dot > 0.999999, `${pose} ${name} starts ${Math.acos(Math.min(1, dot)) * 360 / Math.PI} degrees off`);
    });
    for (let k = 0; k < 3; k += 1) near(out.pelvis[k], REST_POSES[pose].pelvis[k], 2e-3);
    // and a frame later nothing has jumped
    const next = sampleRagdoll(sim, STEP);
    assert.ok(dist(out.pelvis, next.pelvis) < 0.03, 'the pelvis does not pop in the first step');
  }
});

test('the pose is a pure function of the inputs and the time: simulating twice, in chunks, scrubbing backwards and sub-frames all agree', () => {
  const run = (...chunks) => {
    const sim = createRagdoll(input('run', { zone: 'head', velocity: [0, 0, -4], index: 3 }), flatWorld);
    for (const chunk of chunks) sim.advance(chunk);
    return sim;
  };
  const whole = simulateRagdoll(input('run', { zone: 'head', velocity: [0, 0, -4], index: 3 }), flatWorld);
  const chunked = run(7, 40, 41, 100, 360);
  chunked.advance(Infinity);
  assert.equal(whole.restStep, chunked.restStep);
  assert.deepEqual(whole.pelvis, chunked.pelvis);
  assert.deepEqual(whole.quats, chunked.quats);
  // lazy: only simulated as far as it is sampled, with the same numbers
  const lazy = run();
  const times = [0.5, 0.0123, 0.5, 1.7, 0.25, 2.5, 0.0123, 9];
  const first = times.map(t => JSON.stringify([...sampleRagdoll(lazy, t).pelvis, ...sampleRagdoll(lazy, t).quats]));
  const reference = times.map(t => JSON.stringify([...sampleRagdoll(whole, t).pelvis, ...sampleRagdoll(whole, t).quats]));
  assert.deepEqual(first, reference);
  assert.equal(first[0], first[2], 'the same time gives the same pose however it was reached');
  assert.equal(first[1], first[6]);
  // sub-frame times interpolate the stored steps (no state, no drift)
  const a = sampleRagdoll(whole, 10 * STEP).pelvis, b = sampleRagdoll(whole, 11 * STEP).pelvis, mid = sampleRagdoll(whole, 10.5 * STEP).pelvis;
  for (let k = 0; k < 3; k += 1) near(mid[k], (a[k] + b[k]) / 2, 1e-6);
});

test('bones never stretch and the orientations stay unit quaternions', () => {
  for (const [pose, extra] of SCENARIOS) {
    const rest = REST_POSES[pose];
    const sim = simulateRagdoll(input(pose, extra), flatWorld);
    for (const step of [0, 1, 20, 40, 75, 120, sim.restStep]) {
      const { bones, quats } = ragdollParticles(sim, rest, Math.min(step, sim.restStep));
      for (const [name, parent] of Object.entries(RAGDOLL_PARENTS)) {
        near(dist(bones[name], bones[parent]), dist(rest[name], rest[parent]), 1e-5);
      }
      for (const q of quats) near(Math.hypot(...q), 1, 1e-5);
    }
  }
});

test('no popping: no bone turns, and the pelvis does not move, further than a fast tumble in one step', () => {
  for (const [pose, extra] of SCENARIOS) {
    const sim = simulateRagdoll(input(pose, extra), flatWorld);
    let worstTurn = 0, worstMove = 0, earlyMove = 0;
    for (let step = 1; step < sim.recorded; step += 1) {
      for (let b = 0; b < RAGDOLL_BONES.length; b += 1) {
        const o1 = ((step - 1) * RAGDOLL_BONES.length + b) * 4, o2 = (step * RAGDOLL_BONES.length + b) * 4;
        let d = 0;
        for (let k = 0; k < 4; k += 1) d += sim.quats[o1 + k] * sim.quats[o2 + k];
        worstTurn = Math.max(worstTurn, 2 * Math.acos(Math.min(1, Math.abs(d))));
      }
      const moved = dist([sim.pelvis[step * 3], sim.pelvis[step * 3 + 1], sim.pelvis[step * 3 + 2]], [sim.pelvis[step * 3 - 3], sim.pelvis[step * 3 - 2], sim.pelvis[step * 3 - 1]]);
      worstMove = Math.max(worstMove, moved);
      if (step * STEP < 0.4) earlyMove = Math.max(earlyMove, moved);
    }
    assert.ok(worstTurn < 32 * Math.PI / 180, `${pose}/${extra.zone}: a bone turned ${(worstTurn * 180 / Math.PI).toFixed(1)} degrees in one step`);
    // The initial throw stays smooth; the later landing may stop the body hard.
    assert.ok(earlyMove < 0.07, `${pose}/${extra.zone}: the pelvis popped ${earlyMove} m during the throw`);
    assert.ok(worstMove < 0.14, `${pose}/${extra.zone}: the pelvis moved ${worstMove} m in one step`);
  }
});

test('nothing sinks below the floor, on a thick floor, on the map\'s paper-thin shells and on a bare plane', () => {
  for (const world of [flatWorld, thinWorld, null]) {
    for (const [pose, extra] of SCENARIOS) {
      const rest = REST_POSES[pose];
      const floorY = extra.velocity?.[1] < 0 ? -0.9 : 0; // the airborne victim starts a metre above a lower floor
      const sim = simulateRagdoll(input(pose, { ...extra, floorY }), world && (floorY ? { solids: () => [slab(floorY, 1)] } : world));
      for (let step = 0; step < sim.recorded; step += 4) {
        const low = lowest(everyBone(sim, rest, step));
        assert.ok(low > floorY - 0.04, `${pose}/${extra.zone}: a bone is ${(floorY - low).toFixed(3)} m below the floor at ${(step * STEP).toFixed(2)} s`);
      }
      assert.ok(lowest(everyBone(sim, rest, sim.restStep)) > floorY - 0.005, `${pose}: the settled corpse is on the floor`);
    }
  }
});

test('with the skin of the mesh the body does not sink either (small collision spheres on the rigid parts, capsules on the limbs)', () => {
  const rest = REST_POSES.idle;
  // a synthetic skin: a few points around every bone, 6 cm away
  const points = [], owner = [];
  RAGDOLL_BONES.forEach((name, b) => {
    for (const [dx, dy, dz] of [[0.06, 0, 0], [-0.06, 0, 0], [0, 0.06, 0], [0, -0.06, 0], [0, 0, 0.06], [0, 0, -0.06], [0.05, 0.05, 0.05], [-0.05, -0.05, -0.05]]) {
      points.push([rest[name][0] + dx, rest[name][1] + dy, rest[name][2] + dz]);
      owner.push(b);
    }
  });
  const sim = simulateRagdoll({ ...input('idle', { zone: 'head' }), skin: { points, owner } }, thinWorld);
  const bones = everyBone(sim, rest, sim.restStep);
  assert.ok(lowest(bones) > 0.005, `the settled skeleton is above the floor: ${lowest(bones)}`);
  for (const p of Object.values(bones)) assert.ok(p.every(Number.isFinite));
});

test('the corpse comes to rest and is then exactly static, within the practice range\'s hold time', () => {
  for (const [pose, extra] of SCENARIOS) {
    const sim = simulateRagdoll(input(pose, extra), flatWorld);
    assert.ok(sim.done && sim.restStep * STEP <= REST_SECONDS + 1e-9, `${pose}: rest at ${sim.restStep * STEP}`);
    const atRest = JSON.stringify([...sampleRagdoll(sim, sim.restStep * STEP).quats, ...sampleRagdoll(sim, sim.restStep * STEP).pelvis]);
    for (const later of [REST_SECONDS, 7, 1e6]) assert.equal(JSON.stringify([...sampleRagdoll(sim, later).quats, ...sampleRagdoll(sim, later).pelvis]), atRest);
    assert.equal(ragdollSettled(sim, sim.restStep * STEP), true);
    assert.equal(ragdollSettled(sim, 0.5), false);
    // it has nearly stopped before the end: no creeping or jitter in the last tenth of a second
    let creep = 0;
    for (let step = Math.max(1, sim.restStep - 12); step <= sim.restStep; step += 1) {
      creep = Math.max(creep, dist([sim.pelvis[step * 3], sim.pelvis[step * 3 + 1], sim.pelvis[step * 3 + 2]], [sim.pelvis[step * 3 - 3], sim.pelvis[step * 3 - 2], sim.pelvis[step * 3 - 1]]));
    }
    assert.ok(creep < 0.002, `${pose}/${extra.zone}: still moving ${creep} m per step at the end`);
  }
});

test('the zone decides how the body is hit: head shots snap the head back, body shots push the trunk, leg shots buckle the hit leg', () => {
  const rest = REST_POSES.idle;
  const at = Math.round(0.15 / STEP);
  const shotOf = zone => simulateRagdoll(input('idle', { zone, shot: SHOT_NEG_Z }), flatWorld);
  const head = shotOf('head'), body = shotOf('body'), leg = shotOf('leg');
  const along = (sim, name) => -(ragdollParticles(sim, rest, at).bones[name][2] - rest[name][2]); // along the bullet (-z)
  const lift = (sim, name) => ragdollParticles(sim, rest, at).bones[name][1] - rest[name][1];
  // A head shot whips the head ahead of the pelvis more than a body or leg shot does.
  const headLead = along(head, 'head_0') - along(head, 'pelvis');
  const bodyLead = along(body, 'head_0') - along(body, 'pelvis');
  assert.ok(headLead > bodyLead + 0.03, 'head snaps back');
  // A body shot carries the trunk further than a leg shot.
  assert.ok(along(body, 'pelvis') > along(leg, 'pelvis') + 0.08, 'a body shot moves the trunk more');
  assert.ok(along(body, 'spine_3') > along(leg, 'spine_3') + 0.08, 'a body shot moves the chest more');
  // A leg shot sweeps the hit leg (bot 0: the right one) off the floor; the other one keeps its support.
  assert.ok(lift(leg, 'ankle_R') > 0.05 && lift(leg, 'ankle_R') > lift(leg, 'ankle_L') + 0.03, 'the right leg buckles');
  const odd = simulateRagdoll(input('idle', { zone: 'leg', shot: SHOT_NEG_Z, index: 1 }), flatWorld);
  assert.ok(lift(odd, 'ankle_L') > 0.05 && lift(odd, 'ankle_L') > lift(odd, 'ankle_R') + 0.03, 'odd bots are hit in the left leg');
  const left = simulateRagdoll(input('idle', { zone: 'leg', shot: SHOT_NEG_Z, hitPoint: rest.leg_lower_L.slice(0, 3) }), flatWorld);
  assert.ok(lift(left, 'ankle_L') > lift(left, 'ankle_R') + 0.03, 'recorded knee contact overrides bot index');
  // the whole body travels the way the bullet went
  for (const sim of [head, body, leg]) {
    const final = ragdollParticles(sim, rest, sim.restStep).bones;
    assert.ok(rest.pelvis[2] - final.pelvis[2] > 0.3, 'the corpse ends up further along the shot');
  }
});

test('grounded head impacts tip the chest past the hips before the pelvis lands', () => {
  for (const pose of ['idle', 'run']) {
    for (const shot of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const sim = createRagdoll(input(pose, { zone: 'head', shot }), flatWorld);
      const { pelvis, spine_3: chest } = everyBone(sim, REST_POSES[pose], Math.round(0.35 / STEP));
      const [dx, dy, dz] = minus(chest, pelvis);
      const tilt = Math.atan2(dx * shot[0] + dz * shot[1], dy) * 180 / Math.PI;
      assert.ok(pelvis[1] > 0.5, 'measure the lean before landing');
      assert.ok(tilt > 35 && tilt < 85, `${pose} ${shot} tilted ${tilt} degrees`);
    }
  }
});

test('the hands separate and fall away from the chest during the initial reaction', () => {
  for (const zone of ['head', 'body', 'leg']) {
    const sim = createRagdoll(input('idle', { zone }), flatWorld);
    sim.advance(36);
    const pose = everyBone(sim, REST_POSES.idle, 36);
    assert.ok((pose.hand_L[1] + pose.hand_R[1]) / 2 < pose.spine_3[1] - 0.18, zone);
    assert.ok(dist(pose.hand_L, pose.hand_R) > 0.39, zone);
  }
});

test('both wrists flex independently of the forearms without flipping on contact', () => {
  const sim = simulateRagdoll(input('idle'));
  for (const side of ['L', 'R']) {
    const wrist = step => {
      const q = name => new Quaternion().fromArray(sim.quats,
        4 * (step * RAGDOLL_BONES.length + RAGDOLL_BONES.indexOf(name + side))).normalize();
      return q('arm_lower_').invert().multiply(q('hand_'));
    };
    const start = wrist(0);
    let peak = 0;
    for (let step = 1; step < sim.recorded; step++) peak = Math.max(peak, start.angleTo(wrist(step)));
    assert.ok(peak > Math.PI / 12 && peak < Math.PI / 3, side);
  }
});

test('airborne impacts fall immediately and do not pivot around a distant floor', () => {
  const fall = floorY => {
    const sim = createRagdoll(input('air', { airborne: true, floorY }));
    sim.advance(15);
    return everyBone(sim, REST_POSES.air, 15);
  };
  const pose = fall(-4);
  assert.deepEqual(pose, fall(-10));
  assert.ok(pose.pelvis[1] < REST_POSES.air.pelvis[1] - 0.06);
});

test('the upper body travels with the impact through landing from all four directions', () => {
  const rest = REST_POSES.idle;
  for (const zone of ['head', 'body', 'leg']) {
    for (const shot of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const sim = createRagdoll(input('idle', { zone, shot }), flatWorld).advance(120);
      for (const step of [36, 60, 120]) {
        const bones = everyBone(sim, rest, step);
        for (const name of ['pelvis', 'spine_3', 'head_0']) {
          const [dx, , dz] = minus(bones[name], rest[name]);
          assert.ok(dx * shot[0] + dz * shot[1] > (name === 'head_0' && zone === 'leg' ? 0.15 : 0.35),
            `${zone} ${shot} step ${step} ${name}`);
        }
      }
    }
  }
});

test('vertical impact changes the trajectory without launching a body', () => {
  const height = shotPitch => createRagdoll(input('idle', { shotPitch }), flatWorld).advance(15).pelvis[46];
  const up = height(0.5), down = height(-0.5);
  assert.ok(up > height(0) + 0.03 && down < height(0) - 0.03 && up - down > 0.05);
  assert.ok(up < REST_POSES.idle.pelvis[1] + 0.1, 'the body is not launched');
});

test('a pathological push cannot turn a corpse into a projectile', () => {
  const rest = REST_POSES.idle;
  const sim = simulateRagdoll(input('idle', { zone: 'head', shot: [1, 0], velocity: [40, 0, 0] }), flatWorld);
  const final = ragdollParticles(sim, rest, sim.restStep).bones;
  const travel = Math.hypot(final.pelvis[0] - rest.pelvis[0], final.pelvis[2] - rest.pelvis[2]);
  assert.ok(travel <= 1.81, `the body slid ${travel.toFixed(2)} m from the death spot`);
  assert.ok(final.pelvis[1] <= rest.pelvis[1] + 0.71, 'the body did not launch upward');
});

test('the shot direction, the victim\'s own speed and the stance shape the fall', () => {
  const rest = REST_POSES.idle;
  const final = (extra, pose = 'idle') => {
    const sim = simulateRagdoll(input(pose, extra), flatWorld);
    return ragdollParticles(sim, REST_POSES[pose], sim.restStep).bones;
  };
  const shift = (bones, pose = 'idle') => [bones.pelvis[0] - REST_POSES[pose].pelvis[0], bones.pelvis[2] - REST_POSES[pose].pelvis[2]];
  // shot along +x: the corpse ends up on +x
  assert.ok(shift(final({ shot: [1, 0] }))[0] > 0.3);
  assert.ok(shift(final({ shot: [-1, 0] }))[0] < -0.3);
  // no recorded shot: the body falls away from where it looks (the standing rig faces -z, so it falls onto +z)
  assert.ok(shift(final({ shot: null, facing: [0, -1] }))[1] > 0.3);
  // a running victim keeps part of its speed
  const travel = vz => createRagdoll(input('run', { velocity: [0, 0, vz] }), flatWorld).advance(30).pelvis[92] - REST_POSES.run.pelvis[2];
  assert.ok(travel(-5.7) > 0.3 && travel(-5.7) < travel(0) - 0.07, 'opposing speed reduces travel before contact');
  // a crouching victim starts lower
  assert.ok(simulateRagdoll(input('crouch'), flatWorld).pelvis[1] < simulateRagdoll(input('idle'), flatWorld).pelvis[1] - 0.2);
  void rest;
});

test('a sprint into or across a hit cannot overpower the initial knockback', () => {
  const rest = REST_POSES.run;
  for (const zone of ['head', 'body', 'leg']) {
    for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.6, -0.8]]) {
      for (const velocity of [[-5.7 * x, 0, -5.7 * z], [-5.7 * z, 0, 5.7 * x]]) {
        const sim = createRagdoll(input('run', { zone, shot: [x, z], velocity }), flatWorld).advance(18);
        const [dx, , dz] = minus(everyBone(sim, rest, 18).pelvis, rest.pelvis);
        const along = dx * x + dz * z, across = dz * x - dx * z;
        assert.ok(along > 0.09 && along > Math.abs(across), `${zone}: along ${along}, across ${across}`);
        if (velocity[0] * x + velocity[2] * z === 0) assert.ok(across > 0.03, 'retain some strafe motion');
      }
    }
  }
});

test('the corpse stops at walls and does not fall through ledges', () => {
  const rest = REST_POSES.idle;
  const wall = { x: 0.9, y: 1, z: 0, w: 0.3, h: 2, d: 10 }; // a wall 0.75 m to the right of the victim
  const sim = simulateRagdoll(input('idle', { zone: 'body', shot: [1, 0], velocity: [3, 0, 0] }), { solids: () => [slab(0, 1), wall] });
  const torsoBones = ['pelvis', 'spine_1', 'spine_3', 'neck_0', 'head_0'];
  for (let step = 0; step < sim.recorded; step += 3) {
    const bones = everyBone(sim, rest, step);
    const torso = Math.max(...torsoBones.map(name => bones[name][0]));
    assert.ok(torso < 0.76 + 0.03, `the torso goes through the wall at ${(step * STEP).toFixed(2)} s`);
    // A hand or shin may brush the wall, but no limb may pass through it.
    assert.ok(Math.max(...Object.values(bones).map(p => p[0])) < 0.76 + 0.15, `a limb goes through the wall at ${(step * STEP).toFixed(2)} s`);
  }
  // a ledge: the floor ends a little ahead, the next level is 0.4 m lower; the body must not end up under the upper floor
  const ledge = { solids: () => [{ x: -5, y: -0.5, z: 0, w: 10, h: 1, d: 100 }, { x: 5.5, y: -1.0, z: 0, w: 10, h: 1, d: 100 }] };
  const dropped = simulateRagdoll(input('idle', { zone: 'body', shot: [1, 0], velocity: [4, 0, 0] }), ledge);
  const final = ragdollParticles(dropped, rest, dropped.restStep).bones;
  assert.ok(lowest(final) > -1.05 && final.pelvis[1] > -1.01, 'rests on one of the two floors');
});

test('a sideways fall keeps both knees inside the room and the head settles after landing', () => {
  for (const gap of [0.35, 0.55, 0.75, 1.1]) {
    const wall = { x: gap + 0.15, y: 1, z: 0, w: 0.3, h: 2, d: 10 };
    const sim = simulateRagdoll(input('idle', { shot: [1, 0], velocity: [3, 0, 0] }),
      { solids: () => [slab(0, 1), wall] });
    const head = [];
    for (let step = 0; step < sim.recorded; step++) {
      const bones = everyBone(sim, REST_POSES.idle, step);
      assert.ok(Math.max(bones.leg_lower_L[0], bones.leg_lower_R[0]) < gap, `knee crossed wall at ${gap} m, step ${step}`);
      if (step * STEP >= 1.2) head.push(bones.head_0[0]);
    }
    assert.ok(Math.max(...head) - Math.min(...head) < 0.12, `head rebounded at ${gap} m`);
  }
});

test('a fall alongside a wall queries the next floor even with almost no horizontal travel', () => {
  const wall = { x: 0.39, y: 0.9, z: 0, w: 0.6, h: 1.8, d: 8 };
  const lower = slab(-2.6, 1);
  let foundLower = false;
  const sim = simulateRagdoll(input('idle', { shot: [1, 0] }), {
    solids(x, z, radius, low) {
      if (low > -2.6) return [wall];
      foundLower = true;
      return [wall, lower];
    },
  });
  assert.ok(foundLower);
  const settled = everyBone(sim, REST_POSES.idle, sim.restStep);
  assert.ok(lowest(settled) >= -2.605 && lowest(settled) < -2.5);
});

test('initial wall overlap resolves without a visible launch or a one-frame jump', () => {
  const wall = { x: 0.39, y: 0.9, z: 0, w: 0.6, h: 1.8, d: 8 };
  const sim = simulateRagdoll(input('idle', { shot: [1, 0] }), { solids: () => [slab(0, 1), wall] });
  for (let step = 1; step < sim.recorded; step++) {
    const offset = step * 3;
    const pelvis = sim.pelvis.subarray(offset, offset + 3);
    assert.ok(dist(pelvis, sim.pelvis.subarray(offset - 3, offset)) < 0.055);
    assert.ok(pelvis[1] < sim.pelvis[1] + 0.06);
    assert.ok(Math.hypot(pelvis[0] - sim.pelvis[0], pelvis[2] - sim.pelvis[2]) < 0.5);
  }
});

test('limbs and the spine stay inside human joint ranges and the knees and elbows only bend one way', () => {
  for (const [pose, extra] of SCENARIOS) {
    const rest = REST_POSES[pose];
    const sim = simulateRagdoll(input(pose, extra), flatWorld);
    for (let step = 0; step < sim.recorded; step += 5) {
      const p = everyBone(sim, rest, step);
      // knee / elbow never folded flat onto themselves
      for (const [a, b, c] of [['leg_upper_L', 'leg_lower_L', 'ankle_L'], ['leg_upper_R', 'leg_lower_R', 'ankle_R'], ['arm_upper_L', 'arm_lower_L', 'hand_L'], ['arm_upper_R', 'arm_lower_R', 'hand_R']]) {
        const inside = angleBetween(minus(p[a], p[b]), minus(p[c], p[b]));
        assert.ok(inside > 20 * Math.PI / 180, `${pose}: ${b} folded to ${(inside * 180 / Math.PI).toFixed(0)} degrees`);
      }
      // the spine bends at most about 55 degrees and the neck about 60
      const bend = (pts, a, b, c, d) => angleBetween(minus(pts[b], pts[a]), minus(pts[d], pts[c]));
      const spine = bend(p, 'pelvis', 'spine_1', 'spine_1', 'spine_3'), spineRest = bend(rest, 'pelvis', 'spine_1', 'spine_1', 'spine_3');
      const neck = bend(p, 'spine_1', 'spine_3', 'neck_0', 'head_0'), neckRest = bend(rest, 'spine_1', 'spine_3', 'neck_0', 'head_0');
      const deg = Math.PI / 180;
      assert.ok(spine < spineRest + 62 * deg, `${pose}: the spine bent ${(spine / deg).toFixed(0)} degrees at ${(step * STEP).toFixed(2)} s`);
      assert.ok(neck < neckRest + 70 * deg, `${pose}: the head bent ${(neck / deg).toFixed(0)} degrees from the chest`);
    }
  }
});
