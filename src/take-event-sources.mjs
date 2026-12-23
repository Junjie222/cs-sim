/**
 * Where take events (take-events.mjs) come from: the live game, watched once a tick while something records it, and for
 * takes from before the channel the movement and combat samples in their frames.
 */
import { KEY_WALK } from './anim-gait.mjs';
import { TICK } from './movement.mjs';
import { createFootsteps } from './step-sounds.mjs';

const NONE = Object.freeze([]);
const MAX_BOTS = 9;
const MAX_GRENADES = 12;
const JUMPS = new Set(['jump', 'bhop', 'jumpbug', 'edgejump']);
// Before grenades had effects a thrown one was kept for 2.2 s. One that goes sooner was cleared by a new round or a newer
// throw, not set off. Now utility-live.mjs says itself when one goes off.
const GRENADE_FUSE = 2.1;
// A bot this far from where it was a tick ago was placed there.
const BOT_JUMP_LIMIT = 0.5;
// Metres a second that no movement reaches: a player who came this far in a tick was put there (a fall out of the map used to
// put him back at the start without saying so in the take).
const PLACED_SPEED = 200;
const STAND_EYE = 1.62;
const CROUCH_EYE = 1.18;

const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

/** Every bot's stride: one step tracker each, fed with positions because a bot's own velocity is not in a take. */
function createBotSteps() {
  const steps = Array.from({ length: MAX_BOTS }, createFootsteps);
  const actors = Array.from({ length: MAX_BOTS }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, grounded: true }));
  const known = new Uint8Array(MAX_BOTS);
  const input = { dt: TICK, player: null, climbing: false, surface: undefined, surfaces: null, walking: false, crouched: false,
    active: true, jumped: false, teleport: false };
  return {
    reset() { known.fill(0); },
    lost(index) { known[index] = 0; },
    step(index, x, y, z, crouched, dt, surfaces) {
      const actor = actors[index];
      const dx = x - actor.x, dz = z - actor.z;
      const placed = !known[index] || Math.abs(dx) > BOT_JUMP_LIMIT || Math.abs(dz) > BOT_JUMP_LIMIT;
      known[index] = 1;
      actor.x = x; actor.y = y; actor.z = z;
      actor.vx = placed ? 0 : dx / dt;
      actor.vz = placed ? 0 : dz / dt;
      input.dt = dt;
      input.player = actor;
      input.surfaces = surfaces;
      input.crouched = crouched;
      input.teleport = placed;
      return steps[index].update(input);
    },
  };
}

/**
 * Watches the live game. Each tick: `begin(tick, on)`, then `steps` with what the player's step tracker returned, `kill`
 * for every kill the player made, and `watch` once the tick is over; `events` then holds the tick's events, ready for a
 * recorder. While `on` is false nothing is looked at. A gap in the ticks starts it afresh, so nothing that happened
 * while it was off is reported late. What `emit` is told between two ticks (a new round, started with a key, clears the
 * grenades) comes first in the next one.
 */
export function createTakeEventTap() {
  let on = false;
  let lastTick = NaN;
  // A new array on every tick that has events, because the rolling clip keeps it; otherwise one shared empty one.
  let events = NONE;
  // Events told between two ticks, for the next one.
  let waiting = NONE;
  let ticking = false;
  const kills = [];
  const botSteps = createBotSteps();
  const botAlive = new Uint8Array(MAX_BOTS);
  let botCount = -1;
  let playerAlive = false;
  const grenades = Array.from({ length: MAX_GRENADES }, () => ({ id: -1, slot: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0,
    rested: false, seen: false }));

  function emit(type, pos, data) {
    if (!on) return;
    const event = data ? { type, pos, data } : { type, pos };
    if (!ticking) { if (waiting === NONE) waiting = [event]; else waiting.push(event); return; }
    if (events === NONE) events = [event]; else events.push(event);
    if (type === 'detonate') for (const grenade of grenades) if (grenade.id === data?.id) grenade.id = -1;
  }
  function reset() {
    botCount = -1;
    playerAlive = false; // until he is seen alive: one who is dead when it starts died before
    botSteps.reset();
    for (const grenade of grenades) grenade.id = -1;
  }

  function watchBots(bots, surfaces) {
    const known = botCount === bots.length;
    botCount = bots.length;
    const count = Math.min(bots.length, MAX_BOTS);
    for (let index = 0; index < count; index++) {
      const bot = bots[index];
      const alive = bot.health > 0;
      if (alive) {
        for (const { kind, surface, gain, foot } of botSteps.step(index, bot.x, bot.y, bot.z, Boolean(bot.crouched), TICK, surfaces)) {
          emit(kind, [bot.x, bot.y, bot.z], { actor: index, surface, gain, foot });
        }
      } else {
        botSteps.lost(index);
        if (known && botAlive[index]) {
          const kill = kills.find(row => row.victimId === bot.id);
          emit('death', [bot.x, bot.y, bot.z], { actor: index, zone: bot.deathZone ?? 'body',
            ...(bot.deathWallbang && { wallbang: true }),
            ...(Number.isFinite(bot.deathYaw) && { yaw: wrap(bot.deathYaw) }),
            ...(Number.isFinite(bot.deathPitch) && { pitch: bot.deathPitch }),
            ...(kill && { by: 'player', weapon: kill.weapon }) });
        }
      }
      botAlive[index] = alive ? 1 : 0;
    }
  }

  function watchShots(tracers, bots, weapon) {
    if (!tracers) return;
    for (const { from, to, impact, impacts, hits, shooter } of tracers) {
      const actor = bots[shooter]?.id === shooter ? shooter : bots.findIndex(bot => bot.id === shooter);
      const who = actor >= 0 ? { actor } : {};
      emit('shot', from, { ...who, to, ...(impact !== undefined && { impact: Boolean(impact) }), ...(Number.isInteger(weapon) && { weapon }) });
      if (impacts) for (const { pos, ...hit } of impacts) emit('impact', pos, { ...who, ...hit });
      if (hits?.length) reportHits(hits, bots, { ...(actor >= 0 && { shooter: actor }), ...(Number.isInteger(weapon) && { weapon }) });
    }
  }

  // The people a shot or a stab hit (`hits` in match.mjs), by a bot ({ shooter }) or the player ({ by: 'player' }).
  function reportHits(hits, bots, by) {
    for (const { victimId, hitZone, killed, armored, player, at } of hits) {
      const actor = player ? -1 : bots.findIndex(bot => bot.id === victimId);
      if (!at || (actor < 0 && !player)) continue;
      emit('hit', at, { ...(actor >= 0 && { actor }), ...by, zone: hitZone ?? 'body', ...(armored && { armored: true }), ...(killed && { killed: true }) });
    }
  }

  function watchGrenades(live) {
    for (const last of grenades) last.seen = false;
    for (const grenade of live) {
      let last = grenades.find(row => row.id === grenade.id);
      if (!last) {
        // More than the pool holds at once does not happen: the game itself keeps twelve.
        last = grenades.find(row => row.id < 0) ?? grenades.find(row => !live.some(other => other.id === row.id));
        if (!last) continue;
        last.id = grenade.id;
        last.slot = grenade.slot;
        // One already in the air when it starts was thrown before.
        if (grenade.age < TICK * 1.5) {
          emit('throw', [grenade.x, grenade.y, grenade.z], { id: grenade.id, slot: grenade.slot, vel: [grenade.vx, grenade.vy, grenade.vz],
            ...(grenade.actor !== undefined && { actor: grenade.actor }) });
        }
      } else if (!last.rested && (grenade.vx !== last.vx || grenade.vz !== last.vz || grenade.vy > last.vy)) {
        // Only gravity, which pulls down, changes a grenade in the air: anything else is a surface it touched.
        emit('bounce', [grenade.x, grenade.y, grenade.z], { id: grenade.id, slot: grenade.slot,
          speed: Math.hypot(grenade.vx, grenade.vy, grenade.vz), ...(grenade.actor !== undefined && { actor: grenade.actor }) });
      }
      last.x = grenade.x; last.y = grenade.y; last.z = grenade.z;
      last.vx = grenade.vx; last.vy = grenade.vy; last.vz = grenade.vz;
      last.age = grenade.age;
      last.rested = grenade.restedAt !== undefined;
      last.seen = true;
    }
    for (const last of grenades) {
      if (last.seen || last.id < 0) continue;
      if (last.age > GRENADE_FUSE) emit('detonate', [last.x, last.y, last.z], { id: last.id, slot: last.slot });
      last.id = -1;
    }
  }

  return {
    get events() { return events; },
    reset,
    begin(tick, active) {
      const follows = tick === lastTick + 1;
      events = active && follows ? waiting : NONE;
      waiting = NONE;
      ticking = true;
      kills.length = 0;
      if (active && !follows) reset();
      on = active;
      lastTick = active ? tick : NaN;
    },
    emit,
    /** What the player's own step tracker returned for this tick (step-sounds.mjs). */
    steps(list, player) {
      if (!on) return;
      for (const { kind, surface, gain, foot } of list) emit(kind, [player.x, player.y, player.z], { surface, gain, ...(foot && { foot }) });
    },
    kill(kill) { if (on) kills.push(kill); },
    /** Whom the player's own shot or stab hit. */
    hits(hits, bots, by) { if (on && hits?.length) reportHits(hits, bots, by); },
    watch(loadout, player, thrown, surfaces) {
      if (!on) return;
      watchBots(loadout.bots, surfaces);
      watchShots(loadout.botTracers, loadout.bots, loadout.pistolRound ? loadout.botWeaponSlot : undefined);
      watchGrenades(thrown);
      const alive = loadout.health > 0;
      if (!alive && playerAlive) {
        emit('death', [player.x, player.y, player.z], { zone: loadout.playerDeathZone ?? 'body',
          ...(Number.isFinite(loadout.playerDeathYaw) && { yaw: wrap(loadout.playerDeathYaw) }),
          ...(Number.isFinite(loadout.playerDeathPitch) && { pitch: loadout.playerDeathPitch }) });
      }
      playerAlive = alive;
      ticking = false;
    },
  };
}

const derived = new WeakMap();

/**
 * The events of a take, in tick order: its own channel, or for a take without one what its frames imply. `surfaces` is
 * the map's surface index (step-sounds.mjs); without it every step is on concrete. A caller that has no use for the
 * surfaces leaves it out and gets the rows that were worked out already, whatever they were worked out with.
 */
export function takeEventRows(take, surfaces = null) {
  if (take?.takeEvents) return take.takeEvents.rows;
  if (!Array.isArray(take?.frames)) return NONE;
  const cached = derived.get(take);
  if (cached && (!surfaces || cached.surfaces === surfaces)) return cached.rows;
  const rows = deriveTakeEvents(take, surfaces);
  derived.set(take, { surfaces, rows });
  return rows;
}

/**
 * What the frames of a take tell about its world: the player's steps, landings, jumps and rungs, the bots' steps, shots
 * and deaths, and grenades thrown and gone. It runs the same trackers as live play over the recorded samples. Where a
 * bot's bullet went and where a grenade bounced is not in the frames, so those are left out.
 */
export function deriveTakeEvents(take, surfaces = null) {
  const { frames, tickRate } = take;
  const dt = 1 / tickRate;
  const rows = [];
  const add = (tick, type, pos, data) => rows.push({ tick, type, pos, data });
  const jumped = new Set((take.events ?? []).filter(event => JUMPS.has(event.type)).map(event => event.tick));
  const steps = createFootsteps();
  const input = { dt, player: null, climbing: false, surfaces, walking: false, crouched: false, active: true, jumped: false, teleport: false };
  const botSteps = createBotSteps();
  for (let tick = 0; tick < frames.length; tick++) {
    const frame = frames[tick], before = frames[tick - 1];
    input.player = frame;
    input.climbing = Boolean(frame.ladder);
    input.walking = ((frame.keys ?? 0) & KEY_WALK) !== 0;
    input.crouched = Boolean(frame.crouched);
    input.active = frame.health !== 0;
    input.jumped = jumped.has(tick);
    input.teleport = tick === 0 || Boolean(frame.teleport) ||
      Math.hypot(frame.x - before.x, frame.y - before.y, frame.z - before.z) > PLACED_SPEED * dt;
    for (const { kind, surface, gain, foot } of steps.update(input)) {
      add(tick, kind, [frame.x, frame.y, frame.z], { surface, gain, ...(foot && { foot }) });
    }
    if (frame.health === 0 && before?.health > 0) {
      add(tick, 'death', [frame.x, frame.y, frame.z], { zone: frame.deathZone ?? 'body', ...(Number.isFinite(frame.deathYaw) && { yaw: frame.deathYaw }) });
    }

    const bots = frame.bots ?? NONE;
    for (let actor = 0; actor < bots.length; actor++) {
      const [x, y, z, yaw, pitch, health, shot] = bots[actor];
      const crouched = Boolean((frame.botCrouch ?? 0) >> actor & 1);
      if (health > 0) {
        for (const { kind, surface, gain, foot } of botSteps.step(actor, x, y, z, crouched, dt, surfaces)) add(tick, kind, [x, y, z], { actor, surface, gain, foot });
        if (shot) add(tick, 'shot', [x, y + (crouched ? CROUCH_EYE : STAND_EYE), z], { actor, yaw, pitch });
      } else {
        botSteps.lost(actor);
        if (before?.bots?.[actor]?.[5] > 0) {
          add(tick, 'death', [x, y, z], { actor, zone: frame.botDeathZones?.[actor] ?? 'body', ...(frame.botDeathWall?.[actor] && { wallbang: true }),
            ...(Number.isFinite(frame.botDeathYaws?.[actor]) && { yaw: frame.botDeathYaws[actor] }) });
        }
      }
    }

    const grenades = frame.thrownGrenades ?? NONE, earlier = before?.thrownGrenades ?? NONE;
    for (const { id, slot, x, y, z } of grenades) {
      if (tick === 0 || earlier.some(row => row.id === id)) continue;
      const next = frames[tick + 1]?.thrownGrenades?.find(row => row.id === id);
      add(tick, 'throw', [x, y, z], { id, slot, ...(next && { vel: [(next.x - x) * tickRate, (next.y - y) * tickRate, (next.z - z) * tickRate] }) });
    }
    for (const { id, slot, x, y, z, age } of earlier) {
      if (age > GRENADE_FUSE && !grenades.some(row => row.id === id)) add(tick, 'detonate', [x, y, z], { id, slot });
    }
  }
  return rows;
}
