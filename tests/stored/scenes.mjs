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

/** Throws in a small yard, what goes off where, the push of the ground, fires, decoys and what a smoke hides. */
export function grenadeResults({ movement, utility }) {
  const next = numbers(8), between = (low, high) => low + next() * (high - low);
  const out = { flights: [], ahead: [], blasts: [], flashes: [], white: [], fires: [], decoys: [], shake: [], smoke: [], walks: [] };
  const yard = (panes = 0) => {
    const pane = { x: 0, y: 1.5, z: -4, w: 6, h: 3, d: 0.03, propId: 'pane' }, thick = { x: -5, y: 1.5, z: 0, w: 0.03, h: 3, d: 5, propId: 'thick' };
    const props = new Map([[pane, { def: { id: 'pane' }, solid: pane, health: 1 }], [thick, { def: { id: 'thick' }, solid: thick, health: 500 }]]);
    // A row of panes close together, more of them than a grenade can go through in one go.
    for (let i = 0; i < panes; i++) {
      const solid = { x: 0, y: 2, z: 2 - i * 0.05, w: 12, h: 4, d: 0.01, propId: `row ${i}` };
      props.set(solid, { def: { id: `row ${i}` }, solid, health: 1 });
    }
    const map = { solids: [{ x: 0, y: -0.5, z: 0, w: 40, h: 1, d: 40 }, { x: 0, y: 3, z: -12.5, w: 40, h: 8, d: 1 }, { x: 8, y: 3, z: 0, w: 1, h: 8, d: 30 },
      { x: 3, y: 0.6, z: -7, w: 2, h: 1.2, d: 2 }, { x: -2, y: 2.9, z: -8, w: 4, h: 0.2, d: 4 }, ...props.keys()] };
    map.mapProps = { owner: solid => props.get(solid), breaksAt: (prop, amount) => amount >= prop.health,
      strike(prop, amount) { if ((prop.health -= amount) > 0) return false; map.solids = map.solids.filter(solid => solid !== prop.solid); return true; } };
    return map;
  };
  const place = grenade => [grenade.x, grenade.y, grenade.z, grenade.vx, grenade.vy, grenade.vz];

  for (let i = 0; i < 48; i++) {
    const map = yard(i % 6 === 5 ? 12 : 0), player = { x: between(-3, 3), y: between(0, 1), z: between(0, 5), vx: between(-6, 6), vy: between(-3, 7), vz: between(-6, 6) };
    const grenade = movement.throwGrenade(map, i, 37 + i % 6, player, player.y + 1.62, { yaw: between(-1.2, 1.2), pitch: between(-0.6, 0.9) }, [1, 0.5, 0][i % 3]);
    // Two of them are faster than a grenade may be.
    if (i === 20 || i === 41) grenade.vx = 200;
    out.flights.push(...place(grenade));
    const end = utility.predictFlight(map, grenade);
    out.ahead.push(...numbersIn(end.end), end.seconds, end.points.length, ...numbersIn(end.bounces.slice(0, 4)));
    let off = -1;
    for (let tick = 0; tick < 900; tick++) {
      movement.stepThrownGrenade(grenade, map, { breaks: true });
      if (off < 0 && utility.grenadeGoesOff(grenade)) off = tick;
      if (tick % 45 === 0) out.flights.push(...place(grenade));
    }
    out.flights.push(off, map.solids.length);
  }

  for (let i = 0; i < 200; i++) {
    const from = [between(-6, 6), between(0, 2), between(-6, 6)], actor = { x: between(-6, 6), y: between(0, 1), z: between(-6, 6), yaw: between(-4, 4), crouched: i % 3 === 0, armor: i % 2 ? between(0, 100) : 0 };
    if (i % 4 === 1) actor.eyeY = actor.y + 1.3;
    const open = (a, b) => (a[0] + b[2]) * 31 % 1 < 0.6, roll = between(0, 1);
    out.blasts.push(...numbersIn(utility.blastHit(from, actor, open, roll)), utility.blastDamage(between(0, 12)));
    const flash = utility.flashHit(from, [between(-30, 30), 1.6, between(-30, 30)], between(-4, 4), between(-1, 1), open);
    out.flashes.push(...numbersIn(flash));
    if (flash) for (const age of [0, 0.5, 2, 4]) out.white.push(utility.blindSeconds(flash), utility.whiteSeconds(flash), utility.whiteness(flash, age));
  }

  for (let seed = 1; seed < 13; seed++) {
    out.fires.push(...numbersIn(utility.spreadFire(yard(), { x: between(-4, 4), y: 0.02, z: between(-6, 4), seed })));
    out.decoys.push(...numbersIn(utility.decoyShots(seed, { category: ['Rifle', 'Pistol', 'Sniper'][seed % 3], interval: 0.1 })));
  }

  const map = yard(), timeline = utility.createTimeline();
  utility.addToTimeline(timeline, { type: 'detonate', pos: [0, 0.05, 0], data: { id: 1, slot: 39, seed: 5 } }, 0);
  utility.addToTimeline(timeline, { type: 'detonate', pos: [2, 0.05, 1], data: { id: 2, slot: 37, seed: 6 } }, 4);
  for (let i = 0; i < 400; i++) {
    const at = i % 25, from = [between(-7, 7), between(0.2, 2.5), between(-3, 7)], to = [between(-7, 7), between(0.2, 2.5), between(-3, 7)];
    out.smoke.push(Number(utility.smokeBlocks(map, timeline, from, to, at)));
    out.shake.push(...numbersIn(utility.cameraShake(timeline, ...from, 4 + at / 20)));
  }

  // Running, letting go, turning in the air, walking and crouching.
  for (const rules of [{}, { competitive: true }, movement.mirageMovement(9), movement.mirageMovement(1)]) {
    const player = movement.createPlayer({ x: 0, y: 0, z: 8, yaw: 0 }), { solids } = yard();
    for (let tick = 0; tick < 900; tick++) {
      const part = Math.floor(tick / 150), input = [{ forward: 1 }, {}, { strafe: 1, jump: tick % 150 < 20 }, { forward: 1, walk: true }, { forward: 0.5, strafe: -1, crouch: true }, { strafe: -1, tagged: 0.5 }][part];
      player.yaw += part === 2 ? 0.01 : 0;
      movement.stepPlayer(player, input, solids, rules);
      if (tick % 30 === 0) out.walks.push(player.x, player.y, player.z, player.vx, player.vy, player.vz);
    }
  }
  return out;
}

/** Every number in a result, in the order of the keys. Yes and no count as 1 and 0, and nothing at all as -1. */
function numbersIn(value) {
  if (typeof value === 'number') return [value];
  if (typeof value === 'boolean') return [Number(value)];
  if (value === null || value === undefined) return [-1];
  if (typeof value !== 'object') return [];
  return (Array.isArray(value) ? value : Object.keys(value).sort().map(key => value[key])).flatMap(numbersIn);
}

/** The gun in the hands, barrel smoke, blood and the legs on a ladder. */
export function bodyResults({ hands, shots, blood, legs }) {
  const next = numbers(17), between = (low, high) => low + next() * (high - low);
  const out = { hands: [], smoke: [], blood: [], ladder: [] };
  const guns = [{ category: 'Rifle', reload: 2.5 }, { category: 'Sniper', reload: 3 }, { category: 'Pistol', reload: 2 }, { category: 'Melee', melee: true }];
  for (let run = 0; run < 24; run++) {
    const state = hands.createViewmodelState(), speed = between(0, 6);
    for (let tick = 0; tick < 480; tick++) {
      const part = Math.floor(tick / 120), player = { vx: part === 0 ? 0 : speed, vz: part === 2 ? speed / 2 : 0, vy: part === 3 ? 3 - (tick - 360) / 20 : 0, grounded: part !== 3, ladder: run % 8 === 7 && part === 2 };
      hands.stepViewmodelState(state, player, Math.sin(tick / 40 + run) * 0.03, Math.cos(tick / 25) * 0.01, TICK, 0.98, true);
      if (tick % 24) continue;
      const pose = { ...player, ...state, pitch: between(-1.5, 1.5), weapon: [9, 40, 1, 0][run % 4], scoped: run % 4 === 1 && run > 12, crouched: run % 5 === 0, viewmodelMotion: run % 3 ? [0.4, 0.25, 0.98, 1, 21] : [0.1, 0.1, 0.98, 1, 5],
        viewmodelShiftLeftAmt: 0.5, viewmodelShiftRightAmt: 0.25, reloadAge: run % 7 === 0 ? 1 : -1 };
      out.hands.push(...numbersIn(hands.viewmodelMotion(pose, tick * TICK, run % 6 !== 5, guns[run % 4])));
    }
  }

  const heat = shots.createGunHeat();
  for (let i = 0, seconds = 0; i < 400; i++) out.smoke.push(Number(heat.shot({ seconds: seconds += i % 9 ? 0.1 : between(0, 3), weapon: 9 + Math.floor(i / 50) % 2, shooter: i % 11 === 0 ? 3 : undefined })));

  const cast = (from, direction, reach) => {
    const axis = [1, 0, 2].find(k => Math.abs(direction[k]) > 0.4 && ((k === 1 ? 0 : Math.sign(direction[k]) * 3) - from[k]) / direction[k] > 0);
    if (axis === undefined) return null;
    const distance = ((axis === 1 ? 0 : Math.sign(direction[axis]) * 3) - from[axis]) / direction[axis], normal = [0, 0, 0];
    normal[axis] = -Math.sign(direction[axis]);
    return distance <= reach ? { distance, normal } : null;
  };
  for (let i = 0; i < 150; i++) {
    const turn = between(-3, 3), tilt = between(-0.6, 0.2), vector = [Math.cos(tilt) * Math.sin(turn), Math.sin(tilt), Math.cos(tilt) * Math.cos(turn)];
    out.blood.push(...numbersIn(blood.bloodImpacts({ hit: [between(-1, 1), between(0.5, 1.7), between(-1, 1)], vector, damage: between(1, 60), zone: ['head', 'chest', 'leg'][i % 3], cast })));
  }

  const tracker = legs.createGaitTracker();
  for (let tick = 0, y = 0; tick < 900; tick++) {
    const vy = [0, 1, 4, -3.2, 0.2, 5][Math.floor(tick / 150)];
    y += vy * TICK;
    const pose = tracker.step({ y, vy, vx: 0, vz: 0, yaw: 0.2, ladder: true, ladderYaw: 0, grounded: false }, TICK);
    if (tick % 15 === 0) out.ladder.push(pose.ladderPhase, pose.ladderWeight);
  }
  return out;
}

/** The eye's exposure, fog, lamps and crosshair codes. */
export function lightResults({ eye, fog, lamps, crosshair }) {
  const next = numbers(23), between = (low, high) => low + next() * (high - low);
  const out = { eye: [], fog: [], lamps: [], crosshairs: [] };
  for (const rate of [0.1, 0.2, 1, 4]) {
    let exposure = 1;
    for (let tick = 0; tick < 1500; tick++) {
      exposure = eye.stepExposure(exposure, [1.3, 0.6, 2.4][Math.floor(tick / 500)], rate, TICK);
      if (tick % 50 === 0) out.eye.push(exposure);
    }
  }
  for (let i = 0; i < 40; i++) out.fog.push(...fog.source1Fog({ color: [100, 120, 140], start: between(-10, 40), end: between(41, 300), maxDensity: between(0.1, 1.2) }, between(0.3, 2)));
  for (let i = 0; i < 300; i++) {
    const facing = between(-3, 3), lamp = [0, 0, 0, 1, 1, 1, i % 4 ? 0 : 1, i % 3 ? 0 : 0.01, i % 5 ? 0.001 : 0, i % 7 ? 0 : 300, Math.sin(facing), 0, Math.cos(facing), 0.8, 0.8 - between(0, 0.7), [0, 1, 2, 5][Math.floor(i / 3) % 4]].slice(0, [10, 13, 16][i % 3]);
    out.lamps.push(lamps.lampFalloff(lamp, Math.sin(facing + 0.4), 0, Math.cos(facing + 0.4), between(1, 500)));
  }
  for (let i = 0; i < 60; i++) {
    const code = crosshair.crosshairToCode({ color: '#32fa32', length: i % 23, thickness: 1 + i % 7, gap: i / 4 - 7, dot: i % 2 === 0 }, { game: 'csgo', stageHeight: [720, 1080, 1440][i % 3] });
    const { length, thickness, gap } = crosshair.crosshairFromCode(code);
    out.crosshairs.push(length, thickness, gap);
  }
  return out;
}
