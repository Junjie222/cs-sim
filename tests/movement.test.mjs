import prepared from '../src/prepared-catalog.cjs';
import { routeSolids } from '../src/calculated-route.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createPlayer, stepPlayer, stepThrownGrenade, throwGrenade, toggleNoclip, TICK, TICK_RATE, MOVEMENT,
  PLAYER_RADIUS, STAND_HEIGHT, CROUCH_HEIGHT, AIR_DUCK_LIFT, MOVEMENT_PRESETS, SOURCE_UNITS_PER_METER, mirageMovement,
} from '../src/movement.mjs';

const floor = { x: 0, y: -0.5, z: 0, w: 160, h: 1, d: 160 };
const speed = (player) => Math.hypot(player.vx, player.vz);

test('a practice grenade bounces from solid geometry', () => {
  const wall = { x: 0, y: 1.5, z: -0.2, w: 3, h: 3, d: 0.1 };
  const grenade = { x: 0, y: 1.5, z: 0, vx: 0, vy: 0, vz: -12, age: 0 };
  for (let i = 0; i < 4; i++) stepThrownGrenade(grenade, { solids: [floor, wall] });
  assert.ok(grenade.vz > 0 && grenade.z > wall.z + wall.d / 2);
});

test('a CS2 throw uses the hull offset, throw pitch, inherited speed and 64 Hz projectile gravity', () => {
  const map = { solids: [] };
  const player = { x: 0, y: 0, z: 0, vx: 2, vy: 1, vz: 0 };
  const aim = { pitch: 0, yaw: 0 };
  const grenade = throwGrenade(map, 0, 37, player, 1.6, aim);
  const pitch = Math.PI / 18;
  assert.ok(Math.abs(grenade.z + 16 * 0.0254 * Math.cos(pitch)) < 1e-9);
  assert.ok(Math.abs(grenade.vy - (675 * 0.0254 * Math.sin(pitch) + 1.25)) < 1e-9);
  assert.equal(grenade.vx, 2.5);
  const obstruction = { x: 0, y: 1.5, z: -0.35, w: 3, h: 3, d: 0.1 };
  const blocked = throwGrenade({ solids: [obstruction] }, 1, 37, player, 1.6, aim);
  assert.ok(blocked.z > grenade.z);
  grenade.age = 0;
  const { vy, y } = grenade;
  stepThrownGrenade(grenade, map);
  assert.equal(grenade.y, y);
  stepThrownGrenade(grenade, map);
  assert.ok(Math.abs(grenade.vy - (vy - 320 * 0.0254 / 64)) < 1e-9);
  assert.ok(Math.abs(grenade.y - (y + (vy + grenade.vy) / 128)) < 1e-9);

  const dropping = { x: 0, y: 0.001, z: 0, vx: 0, vy: -0.1, vz: 0, age: 0 };
  for (let i = 0; i < 64; i++) stepThrownGrenade(dropping, { solids: [floor] });
  assert.ok(dropping.restedAt < 0.05);
  assert.ok(Math.abs(dropping.y) < 1e-9);
  assert.equal(dropping.vy, 0);
});

function tick(player, commands = {}, solids = [floor], options) {
  return stepPlayer(player, commands, solids, options);
}

test('a scoped AWP moves at CS:GO\'s 100 units/s, and 34 crouched', () => {
  const slot = prepared.awpSlot;
  const walk = (options, commands) => {
    const player = createPlayer({ x: 0, y: 0, z: 0 });
    for (let i = 0; i < TICK_RATE * 2; i++) tick(player, { forward: 1, ...commands }, [floor], options);
    return speed(player) * SOURCE_UNITS_PER_METER;
  };
  assert.ok(Math.abs(walk(mirageMovement(slot), {}) - 200) < 0.5, 'unscoped runs at 200');
  assert.ok(Math.abs(walk(mirageMovement(slot, false, null, true), {}) - 100) < 0.5, 'scoped runs at 100');
  assert.ok(Math.abs(walk(mirageMovement(slot, false, null, true), { crouch: true }) - 34) < 0.5, 'scoped and crouched walks at 34');
  assert.ok(Math.abs(walk(mirageMovement(0, false, null, true), {}) - 215) < 0.5, 'a weapon with no scope speed is unchanged');
});

test('Mirage uses weapon-limited run and walk speeds and 12 air acceleration', () => {
  const ak = mirageMovement(0);
  const pistol = mirageMovement(1);
  const knife = mirageMovement(12);
  for (const [options, units] of [[ak, 215], [pistol, 240], [knife, 250]]) {
    const player = createPlayer({ x: 0, y: 0, z: 0 });
    for (let i = 0; i < TICK_RATE; i++) tick(player, { forward: 1 }, [floor], options);
    assert.ok(Math.abs(speed(player) * SOURCE_UNITS_PER_METER - units) < 0.01);
    for (let i = 0; i < TICK_RATE; i++) tick(player, { forward: 1, walk: true }, [floor], options);
    assert.ok(Math.abs(speed(player) * SOURCE_UNITS_PER_METER - units * 0.52) < 0.01);
  }
  // Air acceleration takes one 64 Hz step: 12 x 215 / 64 is past the 30-unit air wish-speed cap.
  const airborne = createPlayer({ x: 0, y: 8, z: 0 });
  tick(airborne, { strafe: 1 }, [], ak);
  assert.ok(Math.abs(airborne.vx * SOURCE_UNITS_PER_METER - 30) < 1e-9);
});

test('a bullet that slowed the runner takes that share of the run speed, and nothing without one', () => {
  const run = tagged => {
    const player = createPlayer({ x: 0, y: 0, z: 0 });
    for (let i = 0; i < TICK_RATE; i++) tick(player, { forward: 1, tagged }, [floor], mirageMovement(0));
    return speed(player) * SOURCE_UNITS_PER_METER;
  };
  assert.ok(Math.abs(run(undefined) - 215) < 0.01);
  assert.equal(run(1), run(undefined));
  assert.ok(Math.abs(run(0.4) - 86) < 0.01);
});

test('competitive air strafes gain speed at the 64 Hz rate of CS2', () => {
  const U = SOURCE_UNITS_PER_METER;
  const strafeFor = options => {
    const player = createPlayer({ x: 0, y: 400, z: 0 });
    player.vz = -250 / U;
    // Half a second of strafing with the wish direction held square to the velocity.
    for (let i = 0; i < TICK_RATE / 2; i++) {
      tick(player, { yaw: Math.atan2(-player.vx, -player.vz), strafe: 1 }, [], options);
    }
    return speed(player) * U;
  };
  // 32 pushes of the 30-unit cap: the most a 64 Hz server allows in half a second.
  assert.ok(Math.abs(strafeFor(mirageMovement(12)) - Math.hypot(250, Math.sqrt(32) * 30)) < 0.01);
  // The same physics stepped at 128 Hz, as KZ servers run it, gains more.
  const uncapped = { physics: mirageMovement(12).physics };
  assert.ok(strafeFor(uncapped) > strafeFor(mirageMovement(12)) + 4);
});

test('jumping against a low riser follows the same vertical arc as open ground', () => {
  const riser = { x: 0, y: 0.2, z: -1 - PLAYER_RADIUS, w: 4, h: 0.4, d: 2 };
  const open = createPlayer({ x: 0, y: 0, z: 0 });
  open.vz = -6;
  const blocked = { ...open };
  for (let i = 0; i < 55; i++) {
    const input = { forward: 1, jump: i === 0 };
    tick(open, input, [floor]);
    tick(blocked, input, [floor, riser]);
    assert.ok(Math.abs(open.y - blocked.y) < 1e-6, `tick ${i}: ${open.y} vs ${blocked.y}`);
    if (blocked.y < riser.h) assert.ok(blocked.z >= -1e-6);
  }
  assert.ok(blocked.z < -1 && speed(blocked) >= 5.9);
});

test('jumpbug, crouch, slide and jump on a pixel surf never lift the player suddenly', () => {
  const wall = { x: 1 + PLAYER_RADIUS, y: 20, z: 0, w: 2, h: 40, d: 400 };
  const bits = ['jumpbugAssist', 'crouch', 'jump', 'edgebugAssist'];
  for (const pixelSurfMode of ['creative', 'realistic']) {
    for (let mask = 0; mask < 16; mask++) for (const pulse of [0, 1, 7]) {
      const surf = { pixelSurf: true, pixelSurfMode, allowSurfJump: true, surfHeadTap: true };
      const player = createPlayer({ x: 0, y: 20, z: 0 });
      Object.assign(player, { vz: -4, vy: -1 });
      tick(player, surf, [wall]);
      assert.ok(player.pixelSurfing);
      for (let i = 0; i < 2 * TICK_RATE; i++) {
        const down = !pulse || i % (2 * pulse) < pulse;
        const before = player.y;
        tick(player, { ...surf, ...Object.fromEntries(bits.map((key, bit) => [key, down && Boolean(mask & 1 << bit)])) }, [wall]);
        // A jump's first tick is 2.4 units; ducking in the air lifts the feet 9.
        const rise = (player.y - before) * SOURCE_UNITS_PER_METER;
        assert.ok(rise < 12, `${pixelSurfMode} ${mask} pulse ${pulse} tick ${i}: ${rise}`);
      }
      assert.ok(Math.abs(player.vz) < 4.01);
    }
  }
});

test('Jumpbug held on a pixel surf leaves its normal jump alone', () => {
  const wall = { x: 1 + PLAYER_RADIUS, y: 20, z: 0, w: 2, h: 40, d: 400 };
  const surf = { pixelSurf: true, pixelSurfMode: 'creative', allowSurfJump: true };
  const peak = extra => {
    const player = createPlayer({ x: 0, y: 20, z: 0 });
    Object.assign(player, { vz: -4, vy: -1 });
    tick(player, surf, [wall]);
    const start = player.y;
    let top = start;
    assert.deepEqual(tick(player, { ...surf, ...extra, jump: true }, [wall]), ['jump']);
    for (let i = 0; i < 60; i++) {
      tick(player, { ...surf, ...extra, jump: true }, [wall]);
      top = Math.max(top, player.y);
    }
    return top - start;
  };
  assert.ok(Math.abs(peak({}) * SOURCE_UNITS_PER_METER - 57) < 0.5);
  assert.equal(peak({ jumpbugAssist: true }), peak({}));
});

test('creative pixel surf keeps the extra riser lift on a Space jump', () => {
  const wall = { x: 1 + PLAYER_RADIUS, y: 2, z: 0, w: 2, h: 6, d: 10 };
  const riser = { x: 0, y: 0.2, z: -1 - PLAYER_RADIUS, w: 4, h: 0.4, d: 2 };
  const p = createPlayer({ x: 0, y: 0.1, z: 0.04 });
  Object.assign(p, { vz: -4, vy: -1 });
  const surf = { pixelSurf: true, pixelSurfMode: 'creative', allowSurfJump: true };
  const solids = [wall, floor, riser];
  tick(p, surf, solids);
  assert.ok(p.pixelSurfing);
  assert.deepEqual(tick(p, { ...surf, jump: true }, solids), ['jump']);
  assert.ok(Math.abs(p.y - 0.4) < 1e-6 && p.vy > 7);
  for (let i = 0; i < 55; i++) tick(p, { ...surf, jump: true }, solids);
  assert.ok(p.y > 1.65 && !p.surfBoost);
});

test('a rising jump is not lifted onto a ledge taller than the jump', () => {
  const U = SOURCE_UNITS_PER_METER;
  const options = mirageMovement(12);
  const jumpAt = height => {
    const player = createPlayer({ x: 0, y: 0, z: 0 });
    for (let i = 0; i < TICK_RATE; i++) tick(player, { forward: 1 }, [floor], options);
    player.z = 0;
    // The face is 100 units ahead, where a running jump arrives near its 57-unit apex, still rising.
    const ledge = { x: 0, y: height / U / 2, z: -160 / U, w: 8, h: height / U, d: 120 / U };
    let slowest = Infinity;
    for (let i = 0; i < TICK_RATE && (i < 4 || !player.grounded); i++) {
      tick(player, { forward: 1, jump: i === 0 }, [floor, ledge], options);
      slowest = Math.min(slowest, speed(player) * U);
    }
    return { feet: player.y * U, slowest };
  };
  const reachable = jumpAt(56);
  assert.ok(Math.abs(reachable.feet - 56) < 0.01 && reachable.slowest > 249);
  const tooTall = jumpAt(60);
  assert.ok(Math.abs(tooTall.feet) < 0.01 && tooTall.slowest < 1);
});

test('a bhop that comes down onto a stair riser lands on the tread and keeps its speed', () => {
  const U = SOURCE_UNITS_PER_METER;
  const options = mirageMovement(12, true);
  // Forty 8-unit risers, each tread a solid block down to the floor. Map collision stores stairs
  // in 0.3 m columns as tall as the highest tread inside, which merges some risers into 16 units.
  const staircase = (start, run, column = run) => Array.from({ length: Math.ceil(40 * run / column) }, (_, index) => {
    const top = Math.min(40, Math.ceil((index + 1) * column / run)) * 8;
    return { x: 0, y: top / U / 2, z: -(start + (index + 0.5) * column) / U, w: 8, h: top / U, d: column / U };
  });
  for (const [start, run, column] of [[300, 12], [306, 12], [313, 12], [322, 12], [300, 10, 0.3 * U], [307, 10, 0.3 * U]]) {
    const player = createPlayer({ x: 0, y: 0, z: 0 });
    player.vz = -250 / U;
    const solids = [floor, ...staircase(start, run, column)];
    let slowest = Infinity;
    let highest = 0;
    for (let i = 0; i < 4 * TICK_RATE; i++) {
      tick(player, { forward: 1, jump: true }, solids, options);
      slowest = Math.min(slowest, speed(player) * U);
      highest = Math.max(highest, player.y * U);
    }
    assert.ok(slowest > 249 && highest > 320, `start ${start}: slowest ${slowest}, highest ${highest}`);
  }
});

test('a falling player is lifted onto a low lip only from stair-like ground', () => {
  const U = SOURCE_UNITS_PER_METER;
  const options = mirageMovement(12);
  // A 60-unit ledge whose face is 4 units ahead of a player falling past its lip.
  const ledge = { x: 0, y: 30 / U, z: -100 / U, w: 8, h: 60 / U, d: 120 / U };
  const tread = { x: 0, y: 25 / U, z: 0, w: 8, h: 50 / U, d: 80 / U };
  const fallInto = solids => {
    const player = createPlayer({ x: 0, y: 58 / U, z: -(40 - 4) / U + PLAYER_RADIUS });
    player.grounded = false;
    player.vz = -250 / U;
    player.vy = -100 / U;
    for (let i = 0; i < 8; i++) tick(player, {}, solids, options);
    return { feet: player.y * U, speed: speed(player) * U };
  };
  // Over a tread one step below the lip, as on a staircase, the player lands on the ledge.
  const stairs = fallInto([floor, tread, ledge]);
  assert.ok(Math.abs(stairs.feet - 60) < 0.01 && stairs.speed > 200, JSON.stringify(stairs));
  // Over open ground the same lip is a wall.
  const wall = fallInto([floor, ledge]);
  assert.ok(wall.feet < 56 && wall.speed < 1, JSON.stringify(wall));
});

const hopHeights = (options, { late = 0, drop = 0, seconds = 4 } = {}) => {
  const player = createPlayer({ x: 0, y: drop / SOURCE_UNITS_PER_METER, z: 0 });
  if (!drop) tick(player, {}, [floor], options);
  const heights = [];
  let ground = 0;
  for (let i = 0; i < seconds * TICK_RATE; i++) {
    ground = player.grounded ? ground + 1 : 0;
    const events = tick(player, { forward: 1, jump: options.autoHop || ground > late }, [floor], options);
    if (events.some(event => event === 'jump' || event === 'bhop')) heights.push(0);
    if (heights.length) heights[heights.length - 1] = Math.max(heights.at(-1), player.y * SOURCE_UNITS_PER_METER);
  }
  return heights.slice(0, -1);
};

test('every bunny hop reaches the full jump height in every preset but CS:GO Comp', () => {
  const U = SOURCE_UNITS_PER_METER;
  for (const { physics } of Object.values(MOVEMENT_PRESETS)) {
    const full = (physics.jumpSpeed * U) ** 2 / (2 * physics.gravity * U);
    const heights = hopHeights({ physics, autoHop: true });
    assert.ok(heights.length >= 4);
    for (const height of heights) assert.ok(Math.abs(height - full) < 0.05, `${height} of ${full}`);
  }
});

test('in CS:GO Comp a hop off a landing rises 50 units, the same after every hop and every drop', () => {
  const [first, ...hops] = hopHeights(mirageMovement(12, true));
  assert.ok(Math.abs(first - 57) < 0.05, `from standing ${first}`);
  assert.ok(hops.length >= 4);
  for (const height of [...hops, ...[64, 128, 200, 400].flatMap(drop => hopHeights(mirageMovement(12, true), { drop }))]) {
    assert.ok(Math.abs(height - 50) < 0.7, `${height}`);
  }
  // A small step down costs less, and a moment on the ground gives the whole jump back.
  const [step] = hopHeights(mirageMovement(12, true), { drop: 8 });
  assert.ok(step > 52 && step < 56, `after 8 units ${step}`);
  for (const height of hopHeights(mirageMovement(12), { late: 26 })) assert.ok(Math.abs(height - 57) < 0.05, `late ${height}`);
});

test('in CS:GO Comp a crouched hop off a ledge gets over a wall 47 units above it', () => {
  // The player lands on the ledge from 28 units above, already crouched, and hops at once: no crouch in the air helps any more.
  const U = SOURCE_UNITS_PER_METER, options = mirageMovement(12, true), wall = { x: 0, y: 23.5 / U, z: -3, w: 10, h: 47 / U, d: 0.2 };
  const player = createPlayer({ x: 0, y: 28 / U, z: -2.5 });
  for (let i = 0; i < 8; i++) tick(player, { crouch: true }, [], { ...options, physics: { ...options.physics, gravity: 1e-9 } });
  Object.assign(player, { y: 28 / U, vy: 0 });
  let top = 0;
  for (let i = 0; i < TICK_RATE; i++) {
    tick(player, { crouch: true, jump: true, forward: 1, yaw: 0 }, [floor, wall], options);
    if (player.vy > 0) top = Math.max(top, player.y * U);
  }
  assert.ok(top > 49, `${top}`);
  assert.ok(player.z < -2.7, `held up by the wall at ${player.z}`);
});

test('a jumpbug and an edgejump in CS:GO Comp keep their height right after a landing', () => {
  const options = mirageMovement(12);
  const landed = () => {
    const player = createPlayer({ x: 0, y: 1, z: 0 });
    while (!player.grounded) tick(player, {}, [floor], options);
    return player;
  };
  const edge = landed();
  edge.x = 60 + PLAYER_RADIUS - 0.001;
  const strip = { ...floor, x: 0, w: 120 };
  let events = [];
  for (let i = 0; i < 12 && !events.length; i++) events = tick(edge, { forward: 1, yaw: -Math.PI / 2, edgejump: true }, [strip], options);
  assert.deepEqual(events, ['edgejump']);
  assert.ok(Math.abs(edge.vy - options.physics.jumpSpeed) < 1e-9);
  const bug = createPlayer({ x: 0, y: 2, z: 0 });
  events = [];
  for (let i = 0; i < TICK_RATE && !events.length; i++) events = tick(bug, { jumpbugAssist: true, jump: true }, [floor], options);
  assert.deepEqual(events, ['jumpbug']);
  assert.ok(bug.vy > options.physics.jumpSpeed * options.physics.jumpbugBoost - 2 * options.physics.gravity * TICK);
});

test('a competitive landing keeps the run speed', () => {
  const player = createPlayer({ x: 0, y: 0, z: 0 });
  const options = mirageMovement(12);
  for (let i = 0; i < TICK_RATE; i++) tick(player, { forward: 1 }, [floor], options);
  tick(player, { forward: 1, jump: true }, [floor], options);
  while (!player.grounded) tick(player, { forward: 1 }, [floor], options);
  for (let i = 0; i < 8; i++) tick(player, { forward: 1 }, [floor], options);
  assert.ok(Math.abs(speed(player) * SOURCE_UNITS_PER_METER - 250) < 0.01);
});

test('Mirage limits takeoff momentum and treats held jump as a single press', () => {
  const player = createPlayer({ x: 0, y: 0, z: 0 });
  player.vx = 8;
  const options = mirageMovement(0);
  const events = Array.from({ length: 2 * TICK_RATE }, () => tick(player, { jump: true }, [floor], options)).flat();
  assert.deepEqual(events, ['jump']);
  assert.equal(player.grounded, true);
  player.vx = 8;
  tick(player, {}, [floor], options);
  tick(player, { jump: true }, [floor], options);
  assert.ok(Math.abs(speed(player) * SOURCE_UNITS_PER_METER - 215 * 1.1) < 0.01);
});

test('Mirage preserves competitive settings with auto bhop enabled', () => {
  const player = createPlayer({ x: 0, y: 0, z: 0 });
  player.vx = 8;
  const options = mirageMovement(0, true);
  tick(player, { jump: true }, [floor], options);
  assert.ok(Math.abs(speed(player) * SOURCE_UNITS_PER_METER - 215 * 1.1) < 0.01);
  const events = Array.from({ length: 2 * TICK_RATE }, () => tick(player, { jump: true }, [floor], options)).flat();
  assert.ok(events.some(event => event === 'jump' || event === 'bhop'));
  assert.equal(options.physics.airAcceleration, 12);
});

test('competitive movement preset still allows jumpbug, edgebug, pixel surf, and custom overrides', () => {
  const options = mirageMovement(12, true, { airAcceleration: 100 });
  assert.equal(options.physics.airAcceleration, 100);
  // Jumpbug assist works in competitive mode
  const jb = createPlayer({ x: 0, y: 4, z: 0 });
  jb.vz = 7;
  const jbEvents = [];
  for (let i = 0; i < 150 && !jbEvents.includes('jumpbug'); i++) {
    jbEvents.push(...tick(jb, { jumpbugAssist: true }, [floor], options));
  }
  assert.deepEqual(jbEvents, ['jumpbug']);
  // Edgebug assist works in competitive mode
  const ledge = { x: 0, y: 3, z: 0, w: 4, h: 2, d: 6 };
  const eb = createPlayer({ x: 0, y: 4.04, z: 0 });
  eb.vx = 7;
  eb.vy = -8;
  tick(eb, { edgebugAssist: true }, [ledge], options);
  assert.equal(eb.edgebugSkid, true);
  // Pixel surf works in competitive mode
  const wall = { x: 1.5, y: 4, z: 0, w: 1, h: 8, d: 8 };
  const ps = createPlayer({ x: 1 - PLAYER_RADIUS, y: 5, z: 0 });
  ps.vz = -4;
  ps.vy = -5;
  tick(ps, { pixelSurf: true }, [wall], options);
  assert.equal(ps.pixelSurfing, true);
});

test('walking uses the player yaw, caps diagonal input, and slows on release', () => {
  assert.equal(TICK, 1 / TICK_RATE);
  const player = createPlayer({ x: 1, y: 0, z: 2, yaw: Math.PI / 2 });
  for (let frame = 0; frame < TICK_RATE; frame++) tick(player, { forward: 1, strafe: 1 });

  assert.ok(player.x < 1 && player.z < 2);
  assert.ok(Math.abs(speed(player) - MOVEMENT.runSpeed) < 0.001);
  assert.ok(player.grounded);
  for (let frame = 0; frame < TICK_RATE; frame++) tick(player);
  assert.equal(speed(player), 0);
});

test('air strafing accelerates sideways above the projection cap but forward input does not', () => {
  const player = createPlayer({ x: 0, y: 8, z: 0, yaw: 0 });
  player.vz = -6.25;
  tick(player, { forward: 1 });
  assert.equal(player.vz, -6.25);

  tick(player, { strafe: 1 });
  assert.ok(player.vx > 0);
  assert.ok(speed(player) > 6.25);
  assert.equal(player.grounded, false);
});

test('KZTimer air acceleration uses uncapped wish speed and a 30 unit projection cap', () => {
  const player = createPlayer({ x: 0, y: 8, z: 0 });
  player.vx = -6;

  tick(player, { strafe: 1 }, []);
  assert.equal(player.vx, -6 + 100 * (250 / SOURCE_UNITS_PER_METER) / 128);

  tick(player, { strafe: 1 }, []);
  assert.equal(player.vx, 30 / SOURCE_UNITS_PER_METER);

  player.vx = -3;
  tick(player, { strafe: 0.5 }, []);
  assert.equal(player.vx, -3 + 100 * (125 / SOURCE_UNITS_PER_METER) / 128);
});

test('the hard cap limits diagonal travel without changing heading or vertical speed', () => {
  const player = createPlayer({ x: 0, y: 8, z: 0 });
  Object.assign(player, { vx: 12, vz: -16, vy: 11 });
  assert.ok(Math.abs(MOVEMENT.maxHorizontalSpeed * SOURCE_UNITS_PER_METER - 300) < 1e-9);

  tick(player, {}, []);

  const cap = MOVEMENT.maxHorizontalSpeed;
  assert.ok(Math.abs(player.vx - cap * 0.6) < 1e-12);
  assert.ok(Math.abs(player.vz + cap * 0.8) < 1e-12);
  assert.equal(player.x, player.vx * TICK);
  assert.equal(player.z, player.vz * TICK);
  assert.ok(Math.abs(player.vy - (11 - MOVEMENT.gravity * TICK)) < 1e-12);
});

test('continuous air strafing reaches the speed cap and cannot exceed it', () => {
  const player = createPlayer({ x: 0, y: 8, z: 0 });
  player.vz = -MOVEMENT.runSpeed;
  const cap = MOVEMENT.maxHorizontalSpeed;
  let reached = false;

  for (let frame = 0; frame < 160; frame++) {
    const yaw = Math.atan2(-player.vx, -player.vz);
    tick(player, { strafe: 1, yaw }, []);
    reached ||= Math.abs(speed(player) - cap) < 1e-10;
    assert.ok(speed(player) <= cap + 1e-10);
  }
  assert.ok(reached);
});

test('manual jumping respects button edges and an immediate second jump preserves speed', () => {
  const player = createPlayer({ x: 0, y: 0, z: 0, yaw: 0 });
  for (let frame = 0; frame < 80; frame++) tick(player, { forward: 1 });
  const runningSpeed = speed(player);
  assert.deepEqual(tick(player, { jump: true }), ['jump']);
  for (let frame = 0; frame < 120 && !player.grounded; frame++) {
    assert.deepEqual(tick(player, { jump: true }), []);
  }
  assert.ok(player.grounded);
  tick(player);
  assert.deepEqual(tick(player, { jump: true }), ['bhop']);
  assert.ok(speed(player) > runningSpeed * 0.94);
});

test('auto-hop repeats while jump is held', () => {
  const player = createPlayer({ x: 0, y: 0, z: 0 });
  player.vz = -7;
  const events = [];
  for (let frame = 0; frame < 250; frame++) {
    events.push(...tick(player, { jump: true }, [floor], { autoHop: true }));
  }

  assert.equal(events[0], 'jump');
  assert.ok(events.filter((event) => event === 'bhop').length >= 2);
  assert.equal(speed(player), 7);
});

test('swept hull does not tunnel through a thin wall and slides along it', () => {
  const wall = { x: 0, y: 3, z: 0, w: 0.04, h: 6, d: 8 };
  const player = createPlayer({ x: -PLAYER_RADIUS - wall.w / 2 - 0.02, y: 2, z: 0 });
  player.vx = 6;
  player.vz = 4;
  tick(player, {}, [wall]);

  assert.ok(Math.abs(player.x - (-PLAYER_RADIUS - wall.w / 2)) < 1e-6);
  assert.equal(player.vx, 0);
  assert.equal(player.z, 4 * TICK);
  assert.equal(player.vz, 4);
});

test('a walkable stair raises the grounded hull while a higher wall blocks it', () => {
  const stair = { x: 0, y: 0.15, z: -2, w: 3, h: 0.3, d: 2 };
  const wall = { x: 0, y: 0.7, z: -3, w: 3, h: 1.4, d: 0.1 };
  const player = createPlayer({ x: 0, y: 0, z: 0 });
  for (let frame = 0; frame < 105; frame++) tick(player, { forward: 1 }, [floor, stair, wall]);

  assert.ok(Math.abs(player.y - 0.3) < 1e-6);
  assert.ok(Math.abs(player.z - (wall.z + wall.d / 2 + PLAYER_RADIUS)) < 1e-6);
  assert.ok(player.grounded);
});

test('crouching fits a low clearance and a stand attempt remains crouched until clear', () => {
  const roof = { x: 0, y: 1.6, z: -2, w: 3, h: 0.2, d: 2 };
  const player = createPlayer({ x: 0, y: 0, z: 0 });
  assert.ok(CROUCH_HEIGHT < 1.5 && STAND_HEIGHT > 1.5);
  for (let frame = 0; frame < 140; frame++) tick(player, { crouch: true, forward: 1 }, [floor, roof]);
  assert.ok(player.z < -1 && player.z > -3);
  tick(player, {}, [floor, roof]);
  assert.ok(player.crouched);
  for (let frame = 0; frame < 200; frame++) tick(player, { forward: 1 }, [floor, roof]);
  assert.ok(player.z < -3);
  assert.equal(player.crouched, false);
});

test('jumpbug requires a descending crouch release and jump at reachable ground', () => {
  const player = createPlayer({ x: 0, y: 4, z: 0 });
  player.vz = 7;
  for (let frame = 0; frame < 150 && player.y > AIR_DUCK_LIFT; frame++) {
    tick(player, { crouch: true });
  }
  assert.ok(player.y > 0 && player.vy < -4);
  const early = { ...player, y: 1 };
  assert.deepEqual(tick(early, { jump: true }), []);
  const held = { ...player };
  assert.deepEqual(tick(held, { jump: true, crouch: true }), []);
  const noJump = { ...player };
  assert.deepEqual(tick(noJump), []);
  assert.ok(noJump.grounded);

  const boosted = { ...player };
  assert.deepEqual(tick(player, { jump: true }), ['jumpbug']);
  assert.deepEqual(tick(boosted, { jump: true }, [floor], { physics: { jumpbugBoost: 1.2 } }), ['jumpbug']);
  assert.ok(Math.abs(player.vy - (MOVEMENT.jumpSpeed * MOVEMENT.jumpbugBoost - MOVEMENT.gravity * TICK)) < 1e-12);
  assert.ok(player.vy < MOVEMENT.jumpSpeed && player.vz === 7);
  assert.ok(boosted.vy > MOVEMENT.jumpSpeed && boosted.vz === 7);
  assert.equal(player.grounded, false);
  assert.equal(player.crouched, false);
});

test('edgebug clips a fall only when the hull clears the ledge in its impact tick', () => {
  const ledge = { x: 0, y: 3, z: 0, w: 2, h: 2, d: 6 };
  const edge = ledge.w / 2 + PLAYER_RADIUS;
  const player = createPlayer({ x: edge - 0.04, y: 4.02, z: 0 });
  player.vx = MOVEMENT.maxHorizontalSpeed;
  player.vy = -8;
  const ordinaryLanding = { ...player, x: 0 };
  const cleanMiss = { ...player, x: edge + 0.04 };

  assert.deepEqual(tick(ordinaryLanding, {}, [ledge]), []);
  assert.ok(ordinaryLanding.grounded);
  assert.deepEqual(tick(cleanMiss, {}, [ledge]), []);
  assert.ok(cleanMiss.vy < -8);

  assert.deepEqual(tick(player, {}, [ledge]), ['edgebug']);
  assert.ok(player.x > edge);
  assert.equal(player.vx, MOVEMENT.maxHorizontalSpeed);
  assert.equal(player.vy, 0);
  assert.equal(player.grounded, false);
  tick(player, {}, [ledge]);
  assert.ok(player.y < 4 && player.vy < 0);
});

test('jumpbug assist handles crouch timing while held and respects overhead clearance', () => {
  const player = createPlayer({ x: 0, y: 4, z: 0 });
  player.vz = 7;
  let observedCrouch = false;
  const events = [];
  for (let frame = 0; frame < 150 && !events.includes('jumpbug'); frame++) {
    events.push(...tick(player, { jumpbugAssist: true }));
    observedCrouch ||= player.crouched;
  }
  assert.ok(observedCrouch);
  assert.deepEqual(events, ['jumpbug']);
  assert.ok(player.vy > 0 && player.vz === 7 && !player.crouched);

  const roof = { x: 0, y: 1.43, z: 0, w: 3, h: 0.2, d: 3 };
  const obstructed = createPlayer({ x: 0, y: 0.1, z: 0 });
  obstructed.crouched = true;
  obstructed.vy = -5;
  for (let frame = 0; frame < 15; frame++) {
    assert.deepEqual(tick(obstructed, { jumpbugAssist: true }, [floor, roof]), []);
  }
  assert.ok(obstructed.crouched && obstructed.grounded);
});

test('the automatic jumpbug tuck retains normal sideways air acceleration', () => {
  const assisted = createPlayer({ x: 0, y: 0.08, z: 0 });
  assisted.vy = -7;
  assisted.vz = -6;
  const reference = { ...assisted };
  tick(assisted, { strafe: 1, jumpbugAssist: true });
  tick(reference, { strafe: 1 });
  assert.ok(assisted.crouched);
  assert.equal(assisted.vx, reference.vx);
  assert.equal(assisted.vz, reference.vz);
});

test('jumpbug catches a diagonal landing beyond the starting hull footprint', () => {
  const ledge = { x: 1.5, y: 3, z: 0, w: 2, h: 2, d: 5 };
  const player = createPlayer({ x: 0.15, y: 4.04, z: 0 });
  player.vx = 7;
  player.vy = -8;
  assert.deepEqual(tick(player, { jumpbugAssist: true }, [ledge]), ['jumpbug']);
  assert.equal(player.vx, 7);
  assert.ok(player.vy > 0);
});

test('manual crouch brakes sprint momentum promptly on level ground', () => {
  const player = createPlayer({ x: 0, y: 0, z: 0 });
  player.vz = -7.5;
  for (let i = 0; i < 14; i++) tick(player, { crouch: true, forward: 1 });
  assert.equal(player.crouched, true);
  assert.ok(speed(player) <= MOVEMENT.crouchSpeed + 1e-9);
});

test('a held crouch brakes an ordinary landing but keeps momentum when hopping', () => {
  const options = MOVEMENT_PRESETS['csgo-standard'];
  const land = (jump) => {
    const player = createPlayer({ x: 0, y: 0.015, z: 0 });
    Object.assign(player, { crouched: true, previousCrouch: true, vz: -6, vy: -5 });
    tick(player, { crouch: true, jump }, [floor], options);
    return player;
  };
  const grounded = land(false);
  assert.ok(grounded.grounded && grounded.crouched);
  assert.ok(Math.abs(speed(grounded) - MOVEMENT.crouchSpeed) < 1e-9);
  const hopped = land(true);
  assert.ok(!hopped.grounded && speed(hopped) > MOVEMENT.crouchSpeed);
});

test('pixel surf clips only downward speed while falling nearly flush with a wall', () => {
  const wall = { x: 1.5, y: 4, z: 0, w: 1, h: 8, d: 8 };
  const near = createPlayer({ x: 1 - PLAYER_RADIUS, y: 5, z: 0 });
  near.vz = -4;
  near.vy = -5;
  const far = { ...near, x: near.x - 0.12 };
  tick(near, { pixelSurf: true }, [wall]);
  tick(far, { pixelSurf: true }, [wall]);
  assert.ok(near.pixelSurfing && near.vy >= -0.5 && near.vy < 0);
  assert.equal(near.vz, -4);
  assert.equal(near.vx, 0);
  assert.ok(!far.pixelSurfing && far.vy < -5);
  tick(near, {}, [wall]);
  assert.ok(!near.pixelSurfing && near.vy < -0.5);
});

test('Overpass creative surf follows raised trim and returns to the wall without bypassing a corner', () => {
  function run(depth, roughSurf = true, pixelSurfMode = 'creative') {
    const wall = { x: 1.5, y: 4, z: 0, w: 1, h: 8, d: 20 };
    const trim = { x: 1 - depth / 2, y: 4, z: 0, w: depth, h: 8, d: 1 };
    const player = createPlayer({ x: 1 - PLAYER_RADIUS, y: 5, z: 1.5 });
    player.vz = -6;
    player.vy = -1;
    for (let i = 0; i < Math.ceil(0.5 / TICK); i++) {
      tick(player, { pixelSurf: true, pixelSurfMode, roughSurf }, [wall, trim]);
      assert.ok(player.z >= 0.5 + PLAYER_RADIUS - 0.001 || player.z <= -0.5 - PLAYER_RADIUS + 0.001 ||
        player.x <= 1 - depth - PLAYER_RADIUS + 0.001, 'never inside trim');
    }
    return player;
  }
  const glide = run(0.25);
  assert.ok(glide.pixelSurfing && glide.z < -1 && glide.vz === -6);
  assert.ok(Math.abs(glide.x - (1 - PLAYER_RADIUS)) < 0.001);
  assert.ok(run(0.5).z > 0);
  assert.ok(run(0.25, false).z > 0);
  assert.ok(run(0.25, true, 'realistic').z > 0);
});

test('creative wall surf stays flush and level until the bind is released', () => {
  const wall = { x: 1.5, y: 4, z: 0, w: 1, h: 8, d: 20 };
  const player = createPlayer({ x: 0.663, y: 5, z: 0 });
  player.vz = -4;
  player.vy = -5;
  const creative = { pixelSurf: true, pixelSurfMode: 'creative' };
  tick(player, creative, [wall]);
  const contact = { ...player };
  assert.ok(contact.pixelSurfing && contact.vy === 0);
  const jumping = { ...contact };
  assert.deepEqual(tick(jumping, { ...creative, jump: true, allowSurfJump: true }, [wall]), ['jump']);
  assert.ok(Math.abs(jumping.vy - (MOVEMENT.jumpSpeed - MOVEMENT.gravity * TICK)) < 1e-8);
  assert.equal(jumping.pixelSurfing, false);
  assert.deepEqual(tick({ ...contact }, { ...creative, jump: true }, [wall]), []);
  assert.deepEqual(tick({ ...contact, previousJump: true }, { ...creative, jump: true, allowSurfJump: true }, [wall]), []);
  for (let i = 0; i < 100; i++) tick(player, { ...creative, strafe: -1 }, [wall]);
  assert.equal(player.x, 1 - PLAYER_RADIUS);
  assert.equal(player.y, contact.y);
  assert.ok(player.z < contact.z - 3);
  tick(player, {}, [wall]);
  assert.ok(!player.pixelSurfing && player.y < contact.y);
});

test('crouched pixel-surf head tap bumps up and down without losing wall-parallel speed', () => {
  const wall = { x: 1.5, y: 4, z: 0, w: 1, h: 8, d: 20 };
  const player = createPlayer({ x: 1 - PLAYER_RADIUS, y: 5, z: 0 });
  Object.assign(player, { crouched: true, previousCrouch: true, vz: -4, vy: -2 });
  const surf = { pixelSurf: true, pixelSurfMode: 'creative', crouch: true, surfHeadTap: true };
  tick(player, surf, [wall]);
  assert.equal(player.pixelSurfing, true);
  const start = player.y;
  assert.deepEqual(tick(player, { ...surf, jump: true }, [wall]), ['jump']);
  assert.ok(player.y > start && player.y < start + 0.065);
  assert.ok(player.vy < 0);
  assert.equal(player.vz, -4);
  const crest = player.y;
  for (let i = 0; i < 8; i++) assert.deepEqual(tick(player, { ...surf, jump: true }, [wall]), []);
  assert.equal(player.pixelSurfing, true);
  assert.ok(player.y < crest - 0.02 && player.y > start - 0.05);
});

test('the held Edgebug bind keeps landing momentum and clips the next fall when the hull clears the edge', () => {
  const ledge = { x: 0, y: 3, z: 0, w: 4, h: 2, d: 6 };
  const player = createPlayer({ x: 0, y: 4.04, z: 0 });
  player.vx = 7;
  player.vy = -8;
  assert.deepEqual(tick(player, { edgebugAssist: true }, [ledge]), []);
  assert.ok(!player.grounded && player.edgebugSkid);
  assert.equal(player.vx, 7);

  const released = { ...player };
  tick(released, {}, [ledge]);
  assert.ok(released.grounded && released.vx < 7 && !released.edgebugSkid);

  const events = [];
  for (let frame = 0; frame < 70 && !events.includes('edgebug'); frame++) {
    events.push(...tick(player, { edgebugAssist: true }, [ledge]));
  }
  assert.deepEqual(events, ['edgebug']);
  assert.ok(player.x > ledge.w / 2 + PLAYER_RADIUS);
  assert.equal(player.vx, 7);
  assert.equal(player.vy, 0);
  assert.ok(!player.grounded && !player.edgebugSkid);
});

test('edgebug assist caps a fast slide in KZ and preserves the edge exit', () => {
  const ledge = { x: 0, y: 3, z: 0, w: 4, h: 2, d: 6 };
  const options = { physics: MOVEMENT_PRESETS['csgo-kz'].physics };
  const player = createPlayer({ x: 0, y: 4.04, z: 0 });
  player.vx = 11;
  player.vy = -8;
  const unassisted = { ...player };
  tick(unassisted, {}, [ledge], options);
  assert.equal(unassisted.vx, 11);

  tick(player, { edgebugAssist: true }, [ledge], options);
  assert.ok(player.edgebugSkid);
  assert.ok(Math.abs(player.vx - MOVEMENT.maxHorizontalSpeed) < 1e-9);
  const events = [];
  for (let frame = 0; frame < 60 && !events.includes('edgebug'); frame++) {
    events.push(...tick(player, { edgebugAssist: true }, [ledge], options));
  }
  assert.deepEqual(events, ['edgebug']);
  assert.equal(player.vy, 0);
});

test('holding Edgebug never pulls a stationary player toward a nearby ledge', () => {
  const ledge = { x: 0, y: 3, z: 0, w: 3, h: 2, d: 6 };
  const player = createPlayer({ x: 1.3, y: 4.02, z: 0, yaw: -Math.PI / 2 });
  player.vy = -6;
  for (let frame = 0; frame < 100; frame++) {
    assert.deepEqual(tick(player, { edgebugAssist: true }, [ledge]), []);
  }
  assert.equal(player.x, 1.3);
  assert.equal(player.z, 0);
  assert.equal(player.y, 4);
  assert.equal(speed(player), 0);
  assert.ok(!player.grounded && !player.edgebugSkid);
});

test('slides across tiled collision seams without inventing horizontal acceleration', () => {
  const tiles = Array.from({ length: 5 }, (_, column) => ({
    x: column * 0.45, y: 1.95, z: 0, w: 0.45, h: 0.1, d: 8,
  }));
  const player = createPlayer({ x: 0.9, y: 2, z: 0 });
  player.vx = 5;
  const events = [];
  for (let frame = 0; frame < 60 && !events.includes('edgebug'); frame++) {
    events.push(...tick(player, { edgebugAssist: true }, [...tiles, floor]));
  }
  assert.deepEqual(events, ['edgebug']);
  assert.ok(player.x > tiles.at(-1).x + tiles.at(-1).w / 2 + PLAYER_RADIUS);
  assert.equal(player.y, 2);
  assert.equal(player.vy, 0);
  assert.equal(player.vx, 5);
  assert.equal(player.vz, 0);
});

test('the held bind keeps walls solid and restores held auto-hop when released', () => {
  const wall = { x: 1.8, y: 1.5, z: 0, w: 0.2, h: 3, d: 12 };
  const player = createPlayer({ x: 0, y: 0, z: 0 });
  player.vx = 6;
  const options = { autoHop: true };
  for (let frame = 0; frame < 60; frame++) {
    assert.deepEqual(tick(player, { jump: true, edgebugAssist: true }, [floor, wall], options), []);
  }
  assert.ok(player.x <= wall.x - wall.w / 2 - PLAYER_RADIUS + 1e-9);
  assert.equal(player.y, 0);
  assert.ok(!player.grounded);
  assert.deepEqual(tick(player, { jump: true }, [floor, wall], options), ['jump']);
  assert.ok(player.vy > 0);
});

test('Edgebug gives A/D normal air steering without redirecting existing momentum', () => {
  const player = createPlayer({ x: 0, y: 0, z: 0 });
  player.vz = -5;
  for (let i = 0; i < 8; i++) tick(player, { edgebugAssist: true, strafe: 1 });
  assert.ok(player.vx > 0 && player.vx <= MOVEMENT.airSpeedCap + 1e-9);
  for (let i = 0; i < 8; i++) tick(player, { edgebugAssist: true, strafe: -1 });
  assert.ok(player.vx < 0 && player.vx >= -MOVEMENT.airSpeedCap - 1e-9);
  assert.equal(player.vz, -5);
});

test('steps up a real tread under a low overhang without slowing to a stop', () => {
  const tread = { x: 1.6, y: 0.09, z: 0, w: 1.4, h: 0.18, d: 4 };
  const ceiling = { x: 0.5, y: 2.18, z: 0, w: 4, h: 0.26, d: 4 };
  const player = createPlayer({ x: 0.56, y: 0, z: 0 });
  player.vx = 4;
  tick(player, { strafe: 1 }, [floor, tread, ceiling]);
  assert.ok(Math.abs(player.y - 0.18) < 1e-9 && player.grounded);
  assert.ok(Math.abs(player.stepOffset - 0.18) < 1e-9 && player.vx >= 4);
});

test('noclip flies through geometry and restores the start when disabled inside a wall', () => {
  const wall = { x: 0, y: 1.5, z: -1.5, w: 5, h: 3, d: 1 };
  const player = createPlayer({ x: 0, y: 0, z: 0 });
  toggleNoclip(player, [floor, wall]);
  for (let i = 0; i < 22; i++) tick(player, { forward: 1, edgebugAssist: true }, [floor, wall]);
  assert.ok(player.z < -1 && player.z > -2);
  toggleNoclip(player, [floor, wall]);
  assert.equal(player.z, 0);
  assert.ok(player.grounded && !player.noclipOrigin);
  toggleNoclip(player, [floor, wall]);
  for (let i = 0; i < 55; i++) tick(player, { forward: 1, jump: true }, [floor, wall]);
  assert.ok(player.z < -1.5 && player.y > 1.5);
  const exit = { ...player };
  toggleNoclip(player, [floor, wall]);
  assert.equal(player.z, exit.z);
  assert.equal(player.y, exit.y);
  tick(player, {}, [floor, wall]);
  assert.ok(player.y < exit.y, 'gravity resumes when exiting in open air');
});

test('wall corner-glide prevents dead-stop snagging on small wall seams while keeping flat walls solid', () => {
  // Wall running along -Z with a 2 cm seam lip sticking out at z = -2
  const wallA = { x: 1.5, y: 1.5, z: 0, w: 1, h: 3, d: 4 };
  const wallB = { x: 1.48, y: 1.5, z: -4, w: 1, h: 3, d: 4 };
  const player = createPlayer({ x: 1.0 - PLAYER_RADIUS - 0.002, y: 0, z: -1.9 });
  player.vz = -6.25;
  for (let i = 0; i < 20; i++) tick(player, { forward: 1 }, [floor, wallA, wallB]);
  assert.ok(player.z < -2.3, 'player must smoothly glide past the 2 cm wall seam without snagging');
  assert.ok(Math.abs(player.vz) > 5.5, 'forward velocity must be preserved past the seam');
});

test('a grounded wall slide carries speed across a shallow change in the wall face', () => {
  const wall = { x: 1.5, y: 1.5, z: 0, w: 1, h: 3, d: 4 };
  const lip = { ...wall, x: 1.375, z: -4 };
  const perpendicular = { x: 0, y: 1.5, z: -4.5, w: 5, h: 3, d: 0.2 };
  const solids = [floor, wall, lip, perpendicular];
  const player = createPlayer({ x: 1 - PLAYER_RADIUS, y: 0, z: -1.45 });
  player.vz = -6.25;
  for (let i = 0; i < 22; i++) tick(player, { forward: 1, strafe: 0.25 }, solids);
  assert.ok(player.z < -2.42 && player.vz < -5.9);
  assert.ok(player.x <= 0.875 - PLAYER_RADIUS + 1e-7);
  for (let i = 0; i < 64; i++) tick(player, { forward: 1, strafe: 0.25 }, solids);
  assert.ok(player.z >= -4.4 + PLAYER_RADIUS - 1e-7);
  assert.equal(player.vz, 0);
});

test('holding W and A into a wall continues across a thin lip', () => {
  const wall = { x: -1.5, y: 1.5, z: 0, w: 1, h: 3, d: 4 };
  const lip = { ...wall, x: -1.375, z: -4 };
  const end = { x: 0, y: 1.5, z: -4.5, w: 5, h: 3, d: 0.2 };
  const options = mirageMovement(1, true);
  const player = createPlayer({ x: -1 + PLAYER_RADIUS, y: 0, z: -0.8, yaw: 35 * Math.PI / 180 });
  player.vz = -options.physics.runSpeed;
  const solids = [floor, wall, lip, end];
  for (let i = 0; i < 80; i++) tick(player, { forward: 1, strafe: -1 }, solids, options);
  assert.ok(player.z < -2, 'keeps moving past the protrusion');
  assert.ok(player.x >= -0.875 + PLAYER_RADIUS - 1e-7, 'stays clear of the face');
  for (let i = 0; i < 280; i++) tick(player, { forward: 1, strafe: -1 }, solids, options);
  assert.ok(player.z >= -4.4 + PLAYER_RADIUS - 1e-7, 'perpendicular wall still blocks');
});

test('grounded straight walking does not slide sideways off a wall lip', () => {
  const wall = { x: 1.5, y: 1.5, z: 0, w: 1, h: 3, d: 4 };
  const lip = { ...wall, x: 1.32, z: -4 };
  const end = { x: 0, y: 1.5, z: -2.13, w: 5, h: 3, d: 0.2 };
  const start = { x: 1 - PLAYER_RADIUS, y: 0, z: -1.668 };
  const player = createPlayer(start);
  player.grounded = true;
  player.vz = -MOVEMENT.runSpeed;
  tick(player, { forward: 1 }, [floor, wall, lip, end]);
  assert.ok(Math.abs(player.x - start.x) < 1e-7);
  assert.equal(player.vz, 0);

  const airborne = createPlayer({ ...start, y: 0.4 });
  airborne.vz = -MOVEMENT.runSpeed;
  tick(airborne, { forward: 1 }, [floor, wall, lip]);
  assert.equal(airborne.x, start.x);
  assert.equal(airborne.vz, 0);
});

test('a step at the entrance of an overhang preserves speed with just enough lift for the tread', () => {
  const stair = { x: 1, y: 0.10, z: 0, w: 2, h: 0.20, d: 4 };
  const ceiling = { x: 1, y: 2.665, z: 0, w: 2, h: 1.20, d: 4 };
  const player = createPlayer({ x: -0.35, y: 0, z: 0, yaw: -Math.PI / 2 });
  player.vx = MOVEMENT.runSpeed;
  tick(player, { forward: 1 }, [floor, stair, ceiling]);
  assert.ok(player.grounded && Math.abs(player.y - 0.20) < 1e-7);
  assert.ok(player.vx > 6 && player.x > -PLAYER_RADIUS);
});

test('touching a walkable riser at the end of a tick keeps momentum for the next step', () => {
  const stair = { x: 1, y: 0.10, z: 0, w: 2, h: 0.20, d: 4 };
  const player = createPlayer({ x: -PLAYER_RADIUS - MOVEMENT.runSpeed * TICK, y: 0, z: 0, yaw: -Math.PI / 2 });
  player.vx = MOVEMENT.runSpeed;
  const solids = [floor, stair];
  tick(player, { forward: 1 }, solids);
  assert.ok(player.vx > 6);
  tick(player, { forward: 1 }, solids);
  assert.ok(player.x > -PLAYER_RADIUS && Math.abs(player.y - .2) < 1e-7 && player.vx > 6);
});

test('pixel surfing carries tangential speed over a small wall lip and stops at a perpendicular wall', () => {
  const wallA = { x: 1.5, y: 4, z: 0, w: 1, h: 8, d: 4 };
  const wallB = { x: 1.48, y: 4, z: -4, w: 1, h: 8, d: 4 };
  const blocker = { x: 0, y: 4, z: -4.5, w: 8, h: 8, d: 0.2 };
  for (const pixelSurfMode of ['realistic', 'creative']) {
    const player = createPlayer({ x: 1 - PLAYER_RADIUS, y: 4, z: -1.3 });
    player.vz = -6;
    player.vy = -2;
    const solids = [wallA, wallB, blocker];
    for (let i = 0; i < 26; i++) tick(player, { pixelSurf: true, pixelSurfMode }, solids);
    assert.ok(player.pixelSurfing && player.vz < -5.9, pixelSurfMode);
    assert.ok(player.z < -2.45, pixelSurfMode);
    for (let i = 0; i < 60; i++) tick(player, { pixelSurf: true, pixelSurfMode }, solids);
    assert.ok(player.z >= blocker.z + blocker.d / 2 + PLAYER_RADIUS - 1e-6, pixelSurfMode);
    assert.equal(player.vz, 0);
  }
});

test('pixel surfing keeps speed across a 12 cm wall bump', () => {
  const wall = { x: 1.5, y: 4, z: 0, w: 1, h: 8, d: 4 };
  const bump = { ...wall, x: 1.38, z: -4 };
  for (const pixelSurfMode of ['realistic', 'creative']) {
    const player = createPlayer({ x: 1 - PLAYER_RADIUS, y: 4, z: -1.3 });
    player.vz = -6;
    player.vy = -2;
    for (let i = 0; i < 26; i++) tick(player, { pixelSurf: true, pixelSurfMode }, [wall, bump]);
    assert.ok(player.pixelSurfing && player.vz < -5.9, pixelSurfMode);
    assert.ok(player.z < -2.45, pixelSurfMode);
  }
});

test('an established pixel surf follows a shallow wall recess and releases at the actual end', () => {
  const wall = { x: 1.5, y: 4, z: 0, w: 1, h: 8, d: 4 };
  const recessed = { ...wall, x: 1.565, z: -4 };
  for (const pixelSurfMode of ['realistic', 'creative']) {
    const player = createPlayer({ x: 1 - PLAYER_RADIUS, y: 4, z: -1.5 });
    player.vz = -6;
    player.vy = -2;
    const inputs = { pixelSurf: true, pixelSurfMode };
    const solids = [wall, recessed];
    tick(player, inputs, solids);
    assert.equal(player.pixelSurfing, true);
    for (let i = 0; i < 36; i++) {
      tick(player, inputs, solids);
      assert.equal(player.pixelSurfing, true, `${pixelSurfMode} released at tick ${i}`);
    }
    const unlatched = { ...player, x: 1 - PLAYER_RADIUS, pixelSurfing: false, vy: -2 };
    tick(unlatched, inputs, solids);
    assert.equal(unlatched.pixelSurfing, false);
    for (let i = 0; i < 94; i++) tick(player, inputs, solids);
    assert.equal(player.pixelSurfing, false);
    assert.ok(player.z < -6.32 && player.vy < -0.5);
  }
});

test('a hull at wall contact cannot cross the wall due to floating-point overlap', () => {
  const wall = { x: 1.5, y: 1.5, z: 0, w: 1, h: 3, d: 40 };
  const x = 1 - PLAYER_RADIUS + 5e-8;
  const player = createPlayer({ x, y: 0, z: 0 });
  tick(player, { strafe: 1 }, [floor, wall]);
  assert.ok(player.x <= x + 1e-10);
  assert.equal(player.vx, 0);
  tick(player, { strafe: -1 }, [floor, wall]);
  assert.ok(player.x < x);
});

test('tiny inward velocity does not accumulate into wall penetration during an air slide', () => {
  const wall = { x: 1.5, y: 4, z: 0, w: 1, h: 8, d: 40 };
  const x = 1 - PLAYER_RADIUS;
  const player = createPlayer({ x, y: 4, z: 0 });
  player.vx = 1e-5;
  player.vz = -5;
  for (let i = 0; i < 30; i++) tick(player, {}, [floor, wall]);
  assert.ok(player.x <= x + 1e-10);
  assert.ok(player.z < -1);
});

test('holding Edgebug does not turn small stairs into walls', () => {
  const stair = { x: 0, y: 0.09, z: -1.5, w: 3, h: 0.18, d: 2 };
  const player = createPlayer({ x: 0, y: 0, z: 0, yaw: 0 });
  player.vz = -MOVEMENT.runSpeed;
  for (let i = 0; i < 80; i++) tick(player, { forward: 1, edgebugAssist: true }, [floor, stair]);
  assert.ok(player.z < -2.5);
  assert.ok(Math.abs(player.vz) > 6);
});

test('edgejump triggers a tick-perfect jump on the exact tick the hull steps off a ledge', () => {
  const block = { x: 0, y: 0.5, z: 0, w: 4, h: 1, d: 4 };
  const player = createPlayer({ x: 0, y: 1, z: -1.8 });
  player.vz = -6.25;
  const events = [];
  for (let i = 0; i < 30 && !events.includes('edgejump'); i++) {
    events.push(...tick(player, { forward: 1, edgejump: true, edgejumpCrouch: true }, [floor, block]));
  }
  assert.deepEqual(events, ['edgejump']);
  assert.equal(player.grounded, false);
  assert.equal(player.crouched, true, 'edgejumpCrouch should duck-jump for max longjump clearance');
  assert.ok(player.vy > 6.5, 'edgejump must launch with full upward jump impulse');
  assert.ok(Math.abs(player.vz) >= 6.2, 'edgejump must preserve full takeoff horizontal speed');
});

test('edgejump ignores stair treads and low ramps while jumping on stairs preserves full speed', () => {
  // 4-step staircase going up along -Z (each tread 20 cm high, 50 cm deep)
  const stairs = [
    floor,
    { x: 0, y: 0.10, z: -1.0, w: 4, h: 0.20, d: 0.5 },
    { x: 0, y: 0.20, z: -1.5, w: 4, h: 0.40, d: 0.5 },
    { x: 0, y: 0.30, z: -2.0, w: 4, h: 0.60, d: 0.5 },
    { x: 0, y: 0.40, z: -2.5, w: 4, h: 0.80, d: 0.5 },
  ];

  // Walking DOWN stairs while holding edgejump must NOT fire false edgejumps on each step
  const down = createPlayer({ x: 0, y: 0.80, z: -2.5, yaw: Math.PI });
  down.vz = 5.0;
  const downEvents = [];
  for (let i = 0; i < 90; i++) {
    downEvents.push(...tick(down, { forward: 1, yaw: Math.PI, edgejump: true }, stairs));
  }
  assert.deepEqual(downEvents, [], 'stairs treads (20 cm) must not falsely trigger edgejump');
  assert.ok(down.grounded && Math.abs(down.y) < 0.01, 'player should descend stairs smoothly onto floor');

  // Jumping while running UP stairs must launch cleanly without slamming into the next riser
  const up = createPlayer({ x: 0, y: 0.20, z: -1.24, yaw: 0 });
  up.vz = -6.25;
  up.grounded = true;
  const upEvents = tick(up, { forward: 1, jump: true }, stairs);
  assert.ok(upEvents.includes('jump') || upEvents.includes('bhop'), 'jump on stairs must fire');
  for (let i = 0; i < 8; i++) tick(up, { forward: 1 }, stairs);
  assert.ok(Math.abs(up.vz) >= 6.0, `jumping up stairs must keep horizontal speed (got ${Math.abs(up.vz)})`);
  assert.ok(up.y > 0.5, `jumping up stairs must clear upcoming risers smoothly (got y=${up.y})`);
});

test('smooth 180-degree air-strafe gains speed both standing and crouched', () => {
  for (const crouched of [false, true]) {
    const player = createPlayer({ x: 0, y: 12, z: 0, yaw: 0 });
    player.vz = -MOVEMENT.runSpeed;
    const startSpeed = speed(player);
    // Smooth 180° left air-strafe over 50 ticks (~0.39s, ~3.6°/tick)
    const ticks = 50;
    for (let i = 1; i <= ticks; i++) {
      const yaw = (Math.PI * i) / ticks;
      tick(player, { strafe: -1, crouch: crouched, yaw }, []);
    }
    const endSpeed = speed(player);
    assert.ok(endSpeed > startSpeed + 0.5,
      `smooth 180° air-strafe (crouched=${crouched}) must gain speed (start=${startSpeed.toFixed(2)}, end=${endSpeed.toFixed(2)})`);
  }
});

// Reference values: CS:GO hull 32x32x72 standing / 54 crouched (VDC CS:GO Mapper's Reference),
// 128-tick reachable blocks: 55 standing, 64 jump-then-crouch; GOKZ KZTimer and Vanilla mode cvars.
const U = SOURCE_UNITS_PER_METER;
const kz = { physics: MOVEMENT_PRESETS['csgo-kz'].physics };

function apexUnits(script, options = kz) {
  const player = createPlayer({ x: 0, y: 0, z: 0 });
  let apex = 0;
  for (let t = 0; t < 300; t++) {
    tick(player, script(t), [floor], options);
    apex = Math.max(apex, player.y);
  }
  return apex * U;
}

test('player hull matches CS:GO: 72 units standing, 54 crouched, 9-unit mid-air duck lift', () => {
  assert.ok(Math.abs(STAND_HEIGHT * U - 72) < 1e-9);
  assert.ok(Math.abs(CROUCH_HEIGHT * U - 54) < 1e-9);
  assert.ok(Math.abs(AIR_DUCK_LIFT * U - 9) < 1e-9);
});

test('jump heights match CS:GO 128 tick: 57-unit apex, +9 units for jump-then-crouch', () => {
  const standing = apexUnits(t => ({ jump: t === 5 }));
  const jumpCrouch = apexUnits(t => ({ jump: t === 5, crouch: t > 5 }));
  const crouchedJump = apexUnits(t => ({ crouch: true, jump: t === 60 }));
  assert.ok(Math.abs(standing - 57) < 0.5, `standing apex ${standing}`);
  assert.ok(Math.abs(jumpCrouch - 66) < 0.5, `jump-then-crouch apex ${jumpCrouch}`);
  assert.ok(Math.abs(crouchedJump - 57) < 0.5, `crouched jump apex ${crouchedJump}`);
});

test('a mid-air unduck lowers the feet by the duck lift and keeps the head clear', () => {
  const player = createPlayer({ x: 0, y: 3, z: 0 });
  tick(player, { crouch: true }, []);
  const ducked = player.y;
  tick(player, {}, []);
  assert.equal(player.crouched, false);
  assert.ok(Math.abs(ducked - player.y - AIR_DUCK_LIFT + player.vy * TICK) < 0.02);
});

test('KZTimer and CS:GO share stop speed 80 and step height 18 units', () => {
  for (const id of ['csgo-kz', 'csgo-standard']) {
    const physics = MOVEMENT_PRESETS[id].physics;
    assert.ok(Math.abs(physics.stopSpeed * U - 80) < 1e-9, id);
    assert.ok(Math.abs(physics.stepHeight * U - 18) < 1e-9, id);
  }
  assert.equal(MOVEMENT_PRESETS['csgo-kz'].physics.friction, 5);
  assert.equal(MOVEMENT_PRESETS['csgo-kz'].physics.groundAcceleration, 6.5);
  assert.equal(MOVEMENT_PRESETS['csgo-standard'].physics.friction, 5.2);
});

test('KZTimer prestrafe builds toward 276 u/s only while turning into the strafe', () => {
  const run = (turn) => {
    const player = createPlayer({ x: 0, y: 0, z: 0 });
    let yaw = 0;
    for (let i = 0; i < 128; i++) tick(player, { forward: 1, yaw }, [floor], kz);
    for (let i = 0; i < 90; i++) {
      yaw += turn;
      tick(player, { forward: 1, strafe: -1, yaw }, [floor], kz);
    }
    return speed(player) * U;
  };
  // About 33 degrees per second of turn, a typical prestrafe.
  const turned = run(0.0045);
  const straight = run(0);
  assert.ok(turned > 270 && turned < 280, `prestrafe ${turned}`);
  assert.ok(Math.abs(straight - 250) < 0.5, `no-turn ${straight}`);
  // Turning against the strafe key does not build speed.
  assert.ok(run(-0.0045) < 252);
});

test('KZTimer caps perfect-bhop takeoff at 380 u/s and leaves air speed uncapped', () => {
  const player = createPlayer({ x: 0, y: 0.02, z: 0 });
  player.vx = 500 / U;
  player.vy = -1;
  let jumped = false;
  for (let i = 0; i < 4 && !jumped; i++) jumped = tick(player, { jump: true }, [floor], { ...kz, autoHop: true }).length > 0;
  assert.ok(jumped);
  assert.ok(Math.abs(speed(player) * U - 380) < 0.01, `takeoff ${speed(player) * U}`);

  const flying = createPlayer({ x: 0, y: 20, z: 0 });
  flying.vx = 520 / U;
  tick(flying, {}, [], kz);
  assert.ok(speed(flying) * U > 519, 'air speed above the old 450 cap is preserved');
});

test('Competitive ladders climb at 0.78 scale (sv_ladder_scale_speed)', () => {
  assert.equal(MOVEMENT_PRESETS['csgo-standard'].physics.ladderScale, 0.78);
  assert.equal(MOVEMENT_PRESETS['csgo-kz'].physics.ladderScale, 1);
});

test('crouching and walking accelerate cleanly to cap with rifles and snipers in CS:GO Competitive', () => {
  for (const weaponSlot of [0, 7]) { // AK-47 (215 u/s) and AWP (200 u/s)
    const opts = mirageMovement(weaponSlot);
    const crouched = createPlayer({ x: 0, y: 0, z: 0 });
    for (let i = 0; i < 64; i++) tick(crouched, { crouch: true, forward: 1 }, [floor], opts);
    assert.equal(crouched.crouched, true);
    assert.ok(crouched.z < -0.5, `crouched player should move forward for weapon slot ${weaponSlot}, z=${crouched.z}`);
    assert.ok(speed(crouched) >= opts.physics.crouchSpeed * 0.95, `crouched speed ${speed(crouched)} vs cap ${opts.physics.crouchSpeed}`);
    assert.ok(speed(crouched) <= opts.physics.crouchSpeed + 1e-6);

    const walking = createPlayer({ x: 0, y: 0, z: 0 });
    for (let i = 0; i < 64; i++) tick(walking, { walk: true, forward: 1 }, [floor], opts);
    const walkCap = opts.physics.runSpeed * 0.52;
    assert.ok(speed(walking) >= walkCap * 0.95, `walking speed ${speed(walking)} vs cap ${walkCap}`);
    assert.ok(speed(walking) <= walkCap + 1e-6);
  }
});

test('Overpass diagonal clip steps do not kick the player sideways every tile', () => {
  const tiles = Array.from({ length: 10 }, (_, i) => ({
    x: i * 0.405, y: 3, z: i * 0.202 - 1, w: 0.405, h: 6, d: 2,
  }));
  const p = createPlayer({ x: -0.4, y: 2, z: PLAYER_RADIUS });
  p.vx = 1.67;
  p.vy = -1;
  for (let i = 0; i < 240; i++) {
    const before = p.z;
    tick(p, { pixelSurf: true, pixelSurfMode: 'creative', roughSurf: true }, tiles);
    assert.ok(p.pixelSurfing && p.vx === 1.67);
    assert.ok(Math.abs(p.z - before) < 0.035);
  }
  assert.ok(p.z > 1.6);
});
