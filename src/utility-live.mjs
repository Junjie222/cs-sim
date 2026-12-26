/**
 * Grenades in the running game: they fly, go off, hurt and blind, and the bots react to them. What a grenade leaves behind goes
 * onto the timeline (utility.mjs) as the same events a take records, so live play and a recording of it cannot differ.
 */
import { alertBotsToSound, botWeaponSlotOf, grenadeDamage, sightClear, weaponFor } from './match.mjs';
import { SOURCE_UNITS_PER_METER as U, TICK, TICK_RATE, stepThrownGrenade, throwGrenade } from './movement.mjs';
import { addToTimeline, blastDamage, blastHit, blindSeconds, burnDamage, burnsAt, carryOver, createTimeline, decoyShots, effectsAt, fireEnds, fireFlames,
  fireSeconds, flameBurns, flashHit, floorUnder, followStrength, forgetBefore, grenadeGoesOff, insideSmoke, predictFlight, seeded, smokeBlocks, smokeInWay,
  throwStrength, timelineActive, BULLET_CARVE, DECOY, FIRE_RADIUS, FIRE_TICK, FLASH, HE, HE_CARVE, HE_RADIUS, INCENDIARY, LOST_AFTER, MOLOTOV,
  SMOKE } from './utility.mjs';
import { smokeFilling, solidsIn } from './utility-smoke.mjs';

/** Grenades in the air at once. A thirteenth takes the place of the oldest. */
export const MAX_THROWN = 12;
// Effects are kept this long after they are over: the F10 clip looks back 15 seconds.
const KEEP_SECONDS = 20;
const MAX_MARKS = 12;
const NO_KILLS = Object.freeze([]);
const millimetre = value => Math.round(value * 1000) / 1000 || 0;

/**
 * The smokes, fires and decoys of a timeline as the radar draws them at `seconds`: { x, z, y, kind, radius, team, firing }. `teamOf` is the
 * team of a bot that threw one, `shotsOf` when a decoy fires; `active` is a list to work in.
 */
export function utilityOnRadar(map, timeline, seconds, { teamOf, shotsOf, active = [] }) {
  const list = [];
  for (const effect of effectsAt(timeline, seconds, undefined, active)) {
    const { kind, x, y, z } = effect, age = seconds - effect.at;
    if (kind === 'smoke' && age < 18) list.push({ kind, x, y, z, radius: 144 / U });
    else if (kind === 'fire' && age < fireEnds(map, effect, timeline)) list.push({ kind, x, y, z, radius: FIRE_RADIUS * 0.8 });
    else if (kind === 'decoy') {
      const team = effect.actor === undefined ? 0 : teamOf(effect.actor);
      list.push({ kind, x, y, z, team, firing: shotsOf(effect).some(shot => shot <= age && age - shot < 0.35) });
    }
  }
  return list;
}

/**
 * The two buttons while a grenade is held. The strength follows them at 1.3 a second, so letting go of one a moment before the
 * other still throws at half strength.
 */
export function createThrowHold() {
  let held = false, strength = 1;
  return {
    get strength() { return strength; },
    step(left, right, dt) {
      if (left || right) {
        const wanted = throwStrength(left, right);
        strength = held ? followStrength(strength, wanted, dt) : wanted;
      }
      held = left || right;
      return strength;
    },
  };
}

/** `record(type, pos, data)` gets every event too, for the take. */
export function createLiveUtility({ record = () => {} } = {}) {
  const timeline = createTimeline();
  const active = [], kills = [];
  let map = null, loadout = null, now = 0, nextId = 0, throws = 0;
  let last = null; // the player's last throw, for throwing it again
  const marks = []; // where the player's grenades went off
  // A smoke's cloud is worked out while the grenade still flies: see planSmokes.
  let plans = [];

  function emit(type, pos, data) {
    const at = pos && pos.map(millimetre);
    addToTimeline(timeline, { type, pos: at, data }, now);
    record(type, at, data);
  }
  // Walls only: an explosion reaches through smoke.
  const clearOf = () => {
    const world = { map, world: loadout.worldIndex ?? loadout.world };
    return (from, to) => sightClear(world, from, to);
  };
  const seedOf = grenade => Math.floor(seeded(grenade.id + 1, Math.round(grenade.x * 100), Math.round(grenade.z * 100), throws) * 0xffffffff);

  function hurt(victim, amount, grenade, from) {
    const kill = grenadeDamage(loadout, victim, { ...amount, thrower: grenade.thrower, slot: grenade.slot, from });
    if (kill) kills.push(kill);
  }
  // Nobody hurts their own team, but everybody can hurt themselves.
  const canHurt = (thrower, victim) => victim.alive && victim.health > 0 &&
    (thrower?.id === victim.id || (thrower ? thrower.team : 0) !== victim.team);

  function goOff(grenade) {
    const { slot, id, actor } = grenade;
    const data = { id, slot, seed: seedOf(grenade), ...(actor !== undefined && { actor }) };
    let { x, y, z } = grenade;
    if (slot === MOLOTOV || slot === INCENDIARY) {
      const floor = floorUnder(solidsIn(map, x, z, 0.01, y - 128 / U, y + 10 / U), x, y, z, 10 / U, 128 / U);
      if (floor === null) data.air = true;
      else y = floor;
    } else if (slot === SMOKE || slot === DECOY) data.spin = grenade.restedAt ?? grenade.age;
    if (slot === DECOY) data.weapon = grenade.gun ?? botWeaponSlotOf(loadout);
    emit('detonate', [x, y, z], data);
    if (grenade.byPlayer) {
      marks.push({ slot, x, y, z });
      if (marks.length > MAX_MARKS) marks.shift();
    }
    // The sound of the fire (world-sound-cues.mjs) needs to know how long it burns.
    if (!data.air && (slot === MOLOTOV || slot === INCENDIARY)) record('fire', [x, y, z].map(millimetre), { id, life: fireSeconds(slot) });
    if (slot === HE) blast(grenade, [x, y + 0.07, z]);
    else if (slot === FLASH) flash(grenade, [x, y + 0.05, z]);
    alertBotsToSound(loadout, { x, y, z }, slot === HE ? 45 : slot === FLASH ? 35 : 22);
  }

  function blast(grenade, from) {
    const clear = clearOf();
    for (const bot of loadout.bots) {
      if (!canHurt(grenade.thrower, bot) || Math.hypot(bot.x - from[0], bot.y + 1 - from[1], bot.z - from[2]) > HE_RADIUS + 1) continue;
      const hit = blastHit(from, bot, clear, seeded(grenade.id, bot.id, loadout.tick));
      if (hit.health > 0) hurt(bot, hit, grenade, from);
    }
    // What stands in the open is hit once, by its nearest side; what it hides behind it is safe, as in the game.
    const props = map.mapProps, near = [];
    props?.within?.(from, HE_RADIUS, (row, pos, distance) => near.push({ row, pos, distance }));
    const reached = near.filter(({ pos, distance }) => distance < 0.05 || clear(from, pos.map((value, axis) => value + (from[axis] - value) * 0.03 / distance)));
    for (const { row, distance } of reached) props.strike(row, blastDamage(distance), 'blast');
    if (smokeInWay(map, timeline, from, from, now, HE_CARVE.radius)) emit('carve', from, { ...HE_CARVE });
  }

  function flash(grenade, from) {
    const clear = clearOf();
    const { id } = grenade;
    const { player } = loadout;
    if (loadout.health > 0) {
      const eye = [player.x, player.eyeY ?? player.y + 1.62, player.z];
      const hit = flashHit(from, eye, player.yaw, player.pitch, clear);
      if (hit) emit('blind', eye, { id, ...hit, yaw: Math.atan2(Math.sin(player.yaw), Math.cos(player.yaw)), pitch: player.pitch });
    }
    for (const [index, bot] of loadout.bots.entries()) {
      if (!bot.alive) continue;
      const eye = [bot.x, bot.y + (bot.crouched ? 1.18 : 1.62), bot.z];
      // A bot knows when one of its own side throws, and looks away.
      const turned = grenade.thrower && grenade.thrower.team === bot.team ? Math.atan2(from[0] - bot.x, from[2] - bot.z) : bot.yaw;
      const hit = flashHit(from, eye, turned, bot.pitch, clear);
      if (!hit) continue;
      emit('blind', eye, { id, actor: index, ...hit });
      const until = loadout.tick + Math.round(blindSeconds(hit) * TICK_RATE);
      if (until > (bot.blindUntil ?? 0)) {
        if (loadout.tick >= (bot.blindUntil ?? 0)) bot.blindFrom = loadout.tick;
        bot.blindUntil = until;
      }
    }
  }

  // A smoke that touches the floor beside a fire it would cover goes off at once.
  function popsInFire(grenade) {
    if (grenade.slot !== SMOKE || !grenade.touchedFloor) return false;
    for (const fire of effectsAt(timeline, now, 'fire', active)) {
      const age = now - fire.at;
      if (Math.hypot(fire.x - grenade.x, fire.z - grenade.z) > 2 * FIRE_RADIUS) continue;
      if (fireFlames(map, fire, timeline).some(flame => flameBurns(fire, flame, age) &&
          Math.hypot(flame.x - grenade.x, flame.z - grenade.z) < FIRE_RADIUS && grenade.y - flame.y > -1.6 && grenade.y - flame.y < 3)) return true;
    }
    return false;
  }

  function burn() {
    for (const fire of effectsAt(timeline, now, 'fire', active)) {
      const age = now - fire.at;
      if (!fire.air && !fire.over && age < fireSeconds(fire.slot) && age >= fireEnds(map, fire, timeline)) {
        fire.over = true;
        record('fire', [fire.x, fire.y, fire.z], { id: fire.id, state: 'end' });
      }
      if (age > fireSeconds(fire.slot) || Math.floor(age / FIRE_TICK) === Math.floor((age - TICK) / FIRE_TICK)) continue;
      const thrower = fire.actor === undefined ? undefined : loadout.bots[fire.actor];
      for (const bot of loadout.bots) {
        if (!canHurt(thrower, bot) || !burnsAt(map, fire, timeline, bot.x, bot.y, bot.z, now)) continue;
        // Whole points only, with the rest kept for the next burn.
        bot.burnt = (bot.burnt ?? 0) + burnDamage(age);
        const health = Math.floor(bot.burnt);
        bot.burnt -= health;
        if (health > 0) hurt(bot, { health, armor: 0 }, { slot: fire.slot, thrower }, [fire.x, fire.y, fire.z]);
      }
    }
  }

  const shotsOf = decoy => decoy.shots ??= decoyShots(decoy.seed, weaponFor(loadout, decoy.weapon));
  // Bots go and look at a decoy like at a real gun. Its shots are events of their own, for the sound.
  function decoys() {
    for (const decoy of effectsAt(timeline, now, 'decoy', active)) {
      const age = now - decoy.at;
      if (!shotsOf(decoy).some(shot => shot <= age && shot > age - TICK)) continue;
      record('decoy', [decoy.x, decoy.y, decoy.z], { id: decoy.id, weapon: decoy.weapon });
      alertBotsToSound(loadout, decoy, 40);
    }
  }

  /**
   * The cloud of a smoke takes a few milliseconds to work out, too much for the tick it pops on. A thrown grenade always flies
   * the same way, so a copy of it flies ahead, a few steps a tick, and the cloud is ready before the grenade is there.
   */
  function planSmokes(grenades) {
    if (!plans.length) return;
    plans = plans.filter(plan => grenades.includes(plan.grenade));
    for (const plan of plans) {
      if (plan.fill) continue;
      if (plan.over) {
        plan.filling ??= smokeFilling(map, { x: millimetre(plan.ahead.x), y: millimetre(plan.ahead.y), z: millimetre(plan.ahead.z) });
        const { done, value } = plan.filling.next();
        if (done) plan.fill = value;
        break;
      }
      for (let n = 0; n < 6 && !plan.over; n++) {
        stepThrownGrenade(plan.ahead, map);
        plan.over = grenadeGoesOff(plan.ahead) || plan.ahead.age > LOST_AFTER;
      }
    }
  }

  function step({ grenades, seconds, botsThrow = false }) {
    now = seconds;
    kills.length = 0;
    if (!grenades.length && !timeline.effects.length && !botsThrow) return NO_KILLS;
    planSmokes(grenades);
    for (let index = grenades.length - 1; index >= 0; index--) {
      const grenade = grenades[index];
      if (grenadeGoesOff(grenade) || popsInFire(grenade)) {
        grenades.splice(index, 1);
        goOff(grenade);
        const plan = plans.find(row => row.grenade === grenade);
        const effect = plan?.fill && timeline.effects.find(row => row.id === grenade.id);
        // The copy may have missed something that changed on the way, such as a door.
        if (effect && Math.hypot(effect.x - plan.ahead.x, effect.y - plan.ahead.y, effect.z - plan.ahead.z) < 0.002) effect.fill = plan.fill;
      } else if (grenade.age > LOST_AFTER) grenades.splice(index, 1);
    }
    if (timeline.effects.length) {
      burn();
      decoys();
      forgetBefore(timeline, now - KEEP_SECONDS);
    }
    if (botsThrow) throwForBots(grenades);
    return kills;
  }

  // --- Bots -------------------------------------------------------------------------------------------------------

  const away = { x: 0, z: 0 };
  /** Where a bot has to go to get out of a fire or away from an HE beside it: a direction, or null. */
  function escape(bot, grenades) {
    for (const fire of effectsAt(timeline, now, 'fire', active)) {
      if (!burnsAt(map, fire, timeline, bot.x, bot.y, bot.z, now, 0.3)) continue;
      const dx = bot.x - fire.x, dz = bot.z - fire.z, length = Math.hypot(dx, dz);
      away.x = length > 0.2 ? dx / length : Math.sin(bot.yaw);
      away.z = length > 0.2 ? dz / length : Math.cos(bot.yaw);
      return away;
    }
    for (const grenade of grenades) {
      if (grenade.slot !== HE || grenade.age < 0.4) continue;
      const dx = bot.x - grenade.x, dz = bot.z - grenade.z, length = Math.hypot(dx, dz);
      if (length > 5 || Math.abs(bot.y - grenade.y) > 2 || length < 1e-3) continue;
      away.x = dx / length;
      away.z = dz / length;
      return away;
    }
    return null;
  }

  // What a bot carries this round, by its place in the squad.
  const pocket = bot => [[FLASH, SMOKE], [HE, FLASH], [MOLOTOV, HE], [SMOKE, HE], [FLASH, MOLOTOV]][bot.id % 5].slice();

  /**
   * A bot that does not see the player, but knows where he was a moment ago, may throw something there. One throw is tried out
   * a tick, so finding the right one costs next to nothing.
   */
  function throwForBots(grenades) {
    const { tick, bots } = loadout;
    for (const bot of bots) {
      if (bot.team !== 1 || !bot.alive || tick < (bot.blindUntil ?? 0)) { bot.throwPlan = null; continue; }
      const plan = bot.throwPlan;
      if (plan) {
        if (bot.visibleEnemy) { bot.throwPlan = null; continue; }
        const aim = { yaw: plan.yaw, pitch: plan.pitches[plan.at].pitch }, { strength } = plan.pitches[plan.at];
        const eye = bot.y + 1.62, still = { x: bot.x, y: bot.y, z: bot.z, vx: 0, vy: 0, vz: 0 };
        if (plan.chosen) {
          if (Math.abs(Math.atan2(Math.sin(plan.yaw - bot.yaw), Math.cos(plan.yaw - bot.yaw))) > 0.12) {
            bot.yaw += Math.max(-0.06, Math.min(0.06, Math.atan2(Math.sin(plan.yaw - bot.yaw), Math.cos(plan.yaw - bot.yaw))));
            continue;
          }
          bot.throwPlan = null;
          bot.pockets.splice(bot.pockets.indexOf(plan.slot), 1);
          bot.fireAt = Math.max(bot.fireAt, tick + TICK_RATE);
          add(grenades, throwGrenade(map, nextId++, plan.slot, still, eye, plan.chosen, plan.chosen.strength), { actor: bots.indexOf(bot), thrower: bot });
          continue;
        }
        const { end } = predictFlight(map, throwGrenade(map, -1, plan.slot, still, eye, aim, strength), { every: 1000 });
        const miss = Math.hypot(end.x - plan.target.x, (end.y - plan.target.y) * 1.5, end.z - plan.target.z);
        if (miss < plan.best.miss) plan.best = { miss, ...aim, strength };
        if (++plan.at >= plan.pitches.length) {
          if (plan.best.miss < (plan.slot === FLASH ? 5 : 3)) { plan.at = 0; plan.chosen = plan.best; }
          else bot.throwPlan = null;
        }
        continue;
      }
      if ((tick + bot.id * 13) % 64 || bot.visibleEnemy || !bot.lastSeenPos || tick < (bot.nextThrowAt ?? 0)) continue;
      const { x, y, z } = bot.lastSeenPos;
      const distance = Math.hypot(x - bot.x, z - bot.z);
      if (tick - bot.lastSeenTick > 5 * TICK_RATE || distance < 7 || distance > 28) continue;
      bot.pockets ??= pocket(bot);
      const slot = bot.pockets[0];
      // Not at a friend's feet.
      const friendNear = slot !== SMOKE && bots.some(mate => mate !== bot && mate.team === bot.team && mate.alive && Math.hypot(mate.x - x, mate.z - z) < 6);
      if (slot === undefined || friendNear) continue;
      bot.nextThrowAt = tick + Math.round((seeded(tick, bot.id, 3) < 0.5 ? 2 : 9 + 8 * seeded(tick, bot.id)) * TICK_RATE);
      if (bot.nextThrowAt - tick < 3 * TICK_RATE) continue;
      const yaw = Math.atan2(bot.x - x, bot.z - z);
      bot.throwPlan = { slot, target: { x, y, z }, yaw, at: 0, chosen: null, best: { miss: Infinity },
        pitches: [[-0.05, 1], [0.12, 1], [0.3, 1], [0.5, 1], [0.75, 1], [0.1, 0.5], [0.4, 0.5]].map(([pitch, strength]) => ({ pitch, strength })) };
      break;
    }
  }

  // --- Throwing ---------------------------------------------------------------------------------------------------

  function add(grenades, grenade, from) {
    Object.assign(grenade, from);
    throws += 1;
    if (grenades.length >= MAX_THROWN) grenades.shift();
    grenades.push(grenade);
    if (grenade.slot === SMOKE) plans.push({ grenade, ahead: { ...grenade }, over: false, fill: null });
    return grenade;
  }

  // Which gun a decoy of the player plays: the rifle if there is one, or the pistol.
  const playersGun = () => {
    const slot = loadout.primaryWeapon ?? loadout.sidearmWeapon;
    return Number.isInteger(slot) ? slot : 0;
  };
  const throwOf = (slot, thrown) => throwGrenade(map, nextId++, slot, thrown.player, thrown.eyeY, thrown.aim, thrown.strength);

  return {
    timeline,
    marks,
    /** The world grenades are in from now on. Sight blocked by smoke and the bots' reactions hang on the loadout. */
    enter(nextMap, nextLoadout, seconds, grenades) {
      map = nextMap;
      now = seconds;
      if (loadout === nextLoadout) return;
      loadout = nextLoadout;
      loadout.utility = {
        hides: (from, to) => timeline.effects.length > 0 && smokeBlocks(map, timeline, from, to, now),
        escape: bot => timeline.effects.length || grenades.length ? escape(bot, grenades) : null,
        burning: (x, y, z, extra) => timeline.effects.length > 0 &&
          effectsAt(timeline, now, 'fire', active).some(fire => burnsAt(map, fire, timeline, x, y, z, now, extra)),
      };
    },
    /** One game tick, after the grenades moved: what goes off, burns and is thrown by bots. Returns the kills (see grenadeDamage). */
    step,
    /** The player throws: `thrown` is { player: { x, y, z, vx, vy, vz }, eyeY, aim: { yaw, pitch }, strength }. */
    throw(grenades, slot, { player, eyeY, aim, strength }) {
      const { x, y, z, vx, vy, vz } = player;
      last = { slot, player: { x, y, z, vx, vy, vz }, eyeY, aim: { yaw: aim.yaw, pitch: aim.pitch }, strength };
      return add(grenades, throwOf(slot, last), { byPlayer: true, gun: playersGun() });
    },
    get lastThrow() { return last; },
    /** Throws the player's last grenade again, from where it was thrown. Returns whether there was one. */
    rethrow(grenades) {
      if (!last || !map || !loadout) return false;
      add(grenades, throwOf(last.slot, last), { byPlayer: true, gun: playersGun() });
      return true;
    },
    /** Where a throw would go: see predictFlight. Null before the first tick on a map. */
    preview: (slot, { player, eyeY, aim, strength }) => map && predictFlight(map, throwGrenade(map, -1, slot, player, eyeY, aim, strength), { every: 4 }),
    /** A bullet that crossed a smoke leaves a tunnel in it for a moment. */
    shot(from, to, seconds) {
      if (!timeline.effects.length) return;
      now = seconds;
      if (map && smokeInWay(map, timeline, from, to, now)) emit('carve', from, { to: to.map(millimetre), ...BULLET_CARVE });
    },
    /** The rows a take that starts at `seconds` needs first (see carryOver). */
    rowsAt(seconds, past) {
      const rows = carryOver(timeline, seconds, past);
      for (const fire of effectsAt(timeline, seconds, 'fire', active)) {
        const life = fire.at === seconds && past ? 0 : fire.at + fireEnds(map, fire, timeline) - seconds;
        if (life > 0) rows.push({ type: 'fire', pos: [fire.x, fire.y, fire.z], data: { id: fire.id, life } });
      }
      return rows;
    },
    active: seconds => timelineActive(timeline, seconds),
    inSmoke: (x, y, z, seconds) => insideSmoke(map, timeline, x, y, z, seconds),
    /** For the radar: { x, z, y, kind, radius, firing }, kind 'smoke', 'fire' or 'decoy'. */
    radar(seconds) {
      if (!timeline.effects.length) return NO_KILLS;
      return utilityOnRadar(map, timeline, seconds, { shotsOf, teamOf: actor => loadout?.bots[actor]?.team ?? 1, active });
    },
    /** A new round, a restart or another map: everything is gone. */
    clear(seconds, { marks: alsoMarks = false } = {}) {
      now = seconds;
      if (timeline.effects.length || timeline.blinds.length) {
        record('clear');
        timeline.effects.length = timeline.carves.length = timeline.blinds.length = 0;
        timeline.version += 1;
      }
      plans = [];
      if (alsoMarks) { marks.length = 0; last = null; }
    },
  };
}
