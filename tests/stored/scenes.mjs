// Fixed scenes whose results are kept in tests/stored/*.json. A rule may be written differently, but these must not change.

/** Numbers from 0 to 1, the same ones every time. */
function numbers(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** One number that changes with every bit of a list of single precision numbers. */
function fingerprint(list) {
  let hash = 0x811c9dc5;
  for (const byte of new Uint8Array(Float32Array.from(list).buffer)) hash = Math.imul(hash ^ byte, 0x01000193);
  return hash >>> 0;
}

const TICK = 1 / 128;
const METRES = 0.0254;

/** Every weapon's kicks, a held trigger, accuracy while playing, where bullets go, and what they do. */
export function shootingResults({ recoil, accuracy, damage, weapons }) {
  const names = Object.keys(weapons), guns = names.filter(name => recoil.hasCs2Recoil(name));
  const out = { kicks: {}, sprays: {}, accuracy: {}, edge: {}, bullets: {}, armour: [], plain: [], knife: [], slowed: [], walls: [], flights: [] };

  for (const name of guns) out.kicks[name] = [0, 1].map(mode => fingerprint(recoil.cs2RecoilTable(name, mode).flat()));

  for (const name of guns) {
    const state = recoil.createCs2Recoil(name), interval = weapons[name].cycle[0] * 128, rows = [];
    let next = 0, shots = 0;
    for (let tick = 0; shots < weapons[name].magazine || tick < next + 90; tick++) {
      const fired = shots < weapons[name].magazine && tick >= next;
      if (fired) { next += interval; shots += 1; }
      recoil.stepCs2Recoil(state, fired, TICK);
      if (!fired && tick % 32) continue;
      const aim = recoil.cs2AimOffset(state), camera = recoil.cs2CameraOffset(state);
      rows.push(aim.pitch, aim.yaw, camera.pitch, camera.yaw, state.index);
    }
    out.sprays[name] = rows;
  }

  // Standing, walking, running, a jump and its landing, crouching, a ladder and a reload, with short bursts in between.
  for (const name of names) for (const mode of [0, 1]) {
    const state = accuracy.createAccuracy(), rows = [], top = weapons[name].speed[mode] * METRES;
    for (let tick = 0; tick < 960; tick++) {
      const part = Math.floor(tick / 120), inPart = tick % 120, air = part === 3 && inPart < 95;
      const pose = { vx: [0, top * 0.5, top * 0.8, top, top * 0.3, top * 0.6, 0, top * 0.34][part] * 0.6, vz: [0, top * 0.5, top * 0.8, top, top * 0.3, top * 0.6, 0, 0][part] * 0.8,
        vy: air ? 7.67 - inPart * 0.1588 : 0, grounded: !air && part !== 6, crouched: part === 4, ladder: part === 6, walking: part === 1 };
      const value = accuracy.stepAccuracy(state, name, mode, pose, TICK, { reloading: tick === 700 });
      if (tick % 40 === 20) rows.push(value, state.penalty, state.index);
      if (inPart > 50 && inPart % Math.ceil(weapons[name].cycle[0] * 128) === 0) accuracy.accuracyShot(state);
    }
    out.accuracy[`${name} ${mode}`] = rows;
    out.bullets[`${name} ${mode}`] = [0, 1, 2, 3, Infinity].flatMap(index => accuracy.shotOffsets(name, mode, 0.02, accuracy.shotRandom(77, 5), index).flat());
  }

  // The speed at which moving starts to cost something, which is the speed of a crouched player, straight ahead and turned.
  for (const name of names) for (const mode of [0, 1]) {
    const speed = weapons[name].speed[mode] * METRES * 0.34, rows = [];
    for (const turn of [0, 0.3, 0.7, 1.1]) for (const walking of [false, true]) {
      rows.push(accuracy.movementInaccuracy(weapons[name], mode, { vx: speed * Math.cos(turn), vz: speed * Math.sin(turn), grounded: true, crouched: true, walking }));
    }
    out.edge[`${name} ${mode}`] = rows;
  }

  const next = numbers(31), between = (low, high) => low + next() * (high - low);
  for (let i = 0; i < 300; i++) {
    const hit = Math.round(between(1, 460)), ratio = between(0.6, 2), armor = Math.round(between(0, i % 3 ? 100 : 8)), zone = ['head', 'chest', 'leg', 'arm'][i % 4];
    const whole = damage.hitDamage(hit, zone, ratio, { armor, helmet: i % 5 > 1 }), split = damage.throughArmor(hit, ratio, armor);
    if (armor > 0) {
      const plain = damage.plainHitDamage(hit, ratio, armor);
      out.plain.push(plain.health, plain.loss);
    }
    out.armour.push(whole.health, whole.loss, split.health, split.loss, damage.rangeFalloff(between(0.7, 1), between(0, 90)));
  }

  for (let i = 0; i < 60; i++) {
    const target = { x: between(-60, 60), y: between(-5, 5), z: between(-60, 60), yaw: between(-4, 4), crouched: i % 2 === 1 };
    const attacker = { x: target.x + between(-1, 1), z: target.z + between(-1, 1) };
    out.knife.push(Number(damage.isBackstab(attacker, target)), ...damage.knifeBounds(target, i % 3 === 0).flat());
  }

  for (const name of [...names, 'none']) {
    let tag = {};
    for (const speed of [250, 215, 100]) for (const wait of [2, 13, 60]) {
      tag = damage.applyTagging(tag, name, speed);
      out.slowed.push(tag.velocity, tag.stack);
      for (let tick = 0; tick < wait; tick++) tag = damage.recoverTagging(tag, TICK);
      out.slowed.push(tag.velocity, tag.stack);
    }
  }

  const surfaces = Object.keys(damage.SURFACE_PENETRATION);
  for (const entry of surfaces) for (const exit of [entry, 'concrete']) for (const thickness of [0.02, 0.15, 0.6, 2.2, 2.4]) {
    out.walls.push(damage.damageThroughSurface(90, 2, thickness, entry, exit));
  }

  // A door, a player, a wall inside a thicker one, the same wall asked twice, and one more player.
  for (const name of guns) for (const [range, slack] of [[weapons[name].range * METRES, 0], [9, 0.2]]) {
    const flight = damage.bulletFlight(name, weapons[name].damage, range, at => (at > 11 ? null : { surface: at < 5 ? 'wood' : 'plaster', thickness: at < 5 ? 0.05 : undefined }), slack);
    const door = { enter: 3, exit: 3.4 }, thick = { enter: 8, exit: 9.5 }, inner = { enter: 8.4, exit: 8.6 };
    out.flights.push(flight.at(2), Number(flight.wall(door)), flight.at(5), Number(flight.body(6)), flight.at(7), Number(flight.wall(thick)), Number(flight.wall(inner)),
      flight.at(9), Number(flight.wall(door)), flight.at(12), Number(flight.body(13)), flight.at(20));
  }
  return out;
}
