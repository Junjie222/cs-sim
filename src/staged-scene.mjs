// The scene of a film at a moment: the recorded take with the film's actors (film-actors.mjs) and cues (film-cues.mjs) in it. There are
// two things to ask it, and both follow from the film, the take, the map and the time alone, so preview, stills, exports and the
// camera monitor have the same scene:
//
//   frame(pose, time)   puts what is staged on a sampled pose (frame-pose.mjs calls it for every picture of a take):
//                         pose.staged       { list: the people to draw, flashes: gunshots nobody holds }
//                         pose.hidePlayer, pose.hiddenBots (a bit for each)   recorded people whose place is taken
//                         and where the player's stand-in is, so first person looks out of him
//                         and their tracers, marks, casings and grenades among the take's own
//   take(replay)        the take as it is heard and as its grenades burn: the same object when nothing changes that, else a light copy
//                       of it with the rows of the staged people and cues in its event channel. It is one object until the film changes
//
// Somebody in `list` is a sampleReplay pose with `index` (what tracers call him), `id` (the actor), `team`, `agent`, `finish` and `swing`,
// the clock of his idle motion. Nothing here moves a limb: every pose comes out of a recording or a route on the game's own clips.
import { localVelocity } from './anim-gait.mjs';
import { alliedBotCount } from './match.mjs';
import { replayDuration, sampleReplay, TRACER_SECONDS } from './replay.mjs';
import { createGunHeat, IMPACT_SECONDS, MAX_IMPACTS, SHOT_LOG_SECONDS, takeShots } from './shot-log.mjs';
import { takeEventRows } from './take-event-sources.mjs';
import { actorBlocks, ACTOR_SUBJECT, blockAt, blockEnd, blockPerformance, movedPoint, NO_MOVE, PLAYER_ENTRY, standOf } from './film-actors.mjs';
import { cueEvents, cueShots, rowsUntil } from './film-cues.mjs';
import { standingPerformance } from './actor-performance.mjs';

const NONE = Object.freeze([]);
const SMOOTH = Object.freeze({ smooth: true });
const NOBODY = 99;
const WHERE = ['x', 'y', 'z', 'eyeY', 'yaw', 'pitch', 'vx', 'vz', 'weapon'];
const WHAT = ['vy', 'crouched', 'stanceBlend', 'grounded', 'health', 'shot', 'fireAge', 'reloadAge', 'equipAge', 'inspectAge', 'deathAge', 'anim', 'scopeLevel', 'scoped', 'zoomFov'];
/** The most people a scene has: MAX_ACTORS and a stand-in for everybody recorded. */
export const MAX_STAGED = 26;
const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const point = ([x, y, z]) => ({ x, y, z });
const eyeOf = place => place.eyeY ?? place.y + 1.62 - 0.44 * (place.stanceBlend ?? Number(Boolean(place.crouched)));

/** The number tracers and sounds know an actor by: a recorded person keeps his, the player's stand-in has PLAYER_ENTRY. */
export const entryIndex = actor => actor.of === 'player' ? PLAYER_ENTRY : actor.of ?? ACTOR_SUBJECT + actor.id;
/** Whether a stand-in does anything else than the one he stands for, besides his looks. */
const acts = ({ blocks, hidden, away, move, aim, weapon }) => Boolean(blocks || hidden || away || move || aim || weapon !== undefined);

/**
 * `replay()` and `film()` are the ones on screen, `trace(from, yaw, pitch)` a bullet through the map ({ to, impact, impacts }),
 * `floor(x, y, z)` the ground under a point for routes, `scene()` something that changes when the map does. `alone` is for playing along
 * with a take (layer-session.mjs): the pose is somebody else's and everybody in the take is put on it.
 */
export function createStagedScene({ replay, film, trace = null, floor = null, scene = () => null, alone = false }) {
  let built = null;

  const active = () => Boolean(film()?.actors || film()?.cues);

  // ── One person at a moment ──
  function sampled(actor, t) {
    const take = replay(), { actorTakes } = film();
    const blocks = actorBlocks(actor, replayDuration(take));
    if (!blocks) return { sample: sampleReplay(standOf(actor), 0, SMOOTH), swing: t };
    const { block, seconds, still } = blockAt(blocks, t);
    if (still && actor.away) return null;
    const performance = blockPerformance(block, { replay: take, takes: actorTakes, floor });
    if (!performance) return null;
    let sample = sampleReplay(performance, seconds, SMOOTH);
    if (sample.gone) return null;
    let swing = t;
    // Drawn when he picked it up, not because the stretch begins there.
    if (!performance.opens && sample.equipAge >= seconds - 1e-6) sample.equipAge = Infinity;
    if (block.hold) swing = block.t;
    else if (still) {
      if (sample.health === 0) sample.deathAge += Math.max(0, t - blockEnd(block));
      else {
        if (sample.grounded) {
          const { x, y, z, yaw, pitch, eyeY, crouched, weapon } = sample;
          sample = { ...sample, ...sampleReplay(standingPerformance({ x, y, z, yaw, crouch: crouched }), 0, SMOOTH), pitch, eyeY, weapon };
        }
        sample.fireAge = sample.reloadAge = sample.inspectAge = sample.equipAge = Infinity;
      }
    }
    return { sample, swing, block, seconds };
  }
  function moveSample(sample, move) {
    if (!move) return;
    const { y, turn } = move;
    Object.assign(sample, movedPoint(move, sample));
    if (sample.eyeY !== undefined) sample.eyeY += y;
    const cos = Math.cos(turn), sin = Math.sin(turn), { vx, vz } = sample;
    sample.vx = vx * cos + vz * sin;
    sample.vz = vz * cos - vx * sin;
    sample.yaw = wrap(sample.yaw + turn);
    if (sample.ladderYaw !== undefined) sample.ladderYaw = wrap(sample.ladderYaw + turn);
    if (Number.isFinite(sample.deathYaw)) sample.deathYaw = wrap(sample.deathYaw + turn);
    if (sample.deathPoint) { const at = movedPoint(move, point(sample.deathPoint)); sample.deathPoint = [at.x, at.y, at.z]; }
  }
  // Where somebody is, for others to look at and cameras to follow; without his own aim, so two can look at each other.
  function standing(who, t) {
    const actor = film().actors?.find(other => entryIndex(other) === (who === 'player' ? PLAYER_ENTRY : who));
    if (!actor) {
      if (who === 'player') return sampleReplay(replay(), t, SMOOTH);
      const pose = sampleReplay(replay(), t, SMOOTH), row = pose.bots?.[who];
      return row ? { x: row[0], y: row[1], z: row[2], yaw: row[3], pitch: row[4], health: row[5], crouched: Boolean((pose.botCrouch ?? 0) >> who & 1) } : null;
    }
    const found = sampled(actor, t);
    if (!found) return null;
    moveSample(found.sample, actor.move);
    return found.sample;
  }
  function aimSample(sample, { aim, ...actor }, t) {
    if (!aim || sample.health === 0) return;
    const own = entryIndex(actor);
    const target = aim.who === undefined ? aim : aim.who === own || (aim.who === 'player' && own === PLAYER_ENTRY) ? null : standing(aim.who, t);
    if (!target) return;
    const dx = target.x - sample.x, dz = target.z - sample.z, flat = Math.hypot(dx, dz);
    if (flat < 0.05) return;
    const height = aim.who === undefined ? target.y : eyeOf(target) - 0.12;
    sample.yaw = Math.atan2(-dx, -dz);
    sample.pitch = Math.max(-1.5, Math.min(1.5, Math.atan2(height - eyeOf(sample), flat)));
    // The feet go where they went; only which way that is from where he looks is new.
    if (sample.anim) {
      const { fwd, left } = localVelocity(sample.vx, sample.vz, sample.yaw), was = sample.anim.speed;
      const now = Math.hypot(fwd, left), scale = now > 1e-6 ? was / now : 0;
      sample.anim = { ...sample.anim, fwd: fwd * scale, left: left * scale };
    }
  }
  /** Somebody of the film as he is drawn at take second `t`, or null when he is not there. */
  function personAt(actor, t) {
    if (actor.hidden) return null;
    const found = sampled(actor, t);
    if (!found) return null;
    const { sample } = found;
    moveSample(sample, actor.move);
    aimSample(sample, actor, t);
    if (actor.weapon !== undefined) sample.weapon = actor.weapon;
    return Object.assign(sample, { index: entryIndex(actor), id: actor.id, swing: found.swing, finish: actor.finish, agent: actor.agent, armed: actor.weapon !== undefined,
      team: actor.team ?? teamOf(actor, t), block: found.block, seconds: found.seconds });
  }
  function teamOf({ of }, t) {
    const take = replay(), own = take.team === 'ct' ? 'ct' : 't', other = own === 'ct' ? 't' : 'ct';
    if (of === undefined || of === 'player') return own;
    const frame = take.frames[Math.max(0, Math.min(take.frames.length - 1, Math.round(t * take.tickRate)))];
    return of < alliedBotCount(frame) ? own : other;
  }

  // ── What they all did, once for a film ──
  const context = () => ({ replay: replay(), takes: film().actorTakes, floor });
  /** The stretches somebody plays: { performance, block, at(seconds of the source) => take seconds or null }. */
  function stretches(actor) {
    const end = replayDuration(replay());
    return (actorBlocks(actor, end) ?? []).flatMap((block, order) => {
      const performance = blockPerformance(block, context());
      if (!performance || block.hold) return [];
      const speed = block.speed ?? 1;
      const at = seconds => {
        const run = block.reverse ? block.in + block.len - seconds : seconds - block.in;
        const t = block.t + run / speed;
        return run < -1e-6 || run > block.len + 1e-6 || t > end + 1e-6 ? null : t;
      };
      return [{ performance, block, order, at }];
    });
  }
  const movedArray = (move, pos) => { const { x, y, z } = movedPoint(move, point(pos)); return [x, y, z]; };
  function turned(move, vector) { const { x, y, z } = movedPoint({ x: 0, y: 0, z: 0, turn: move.turn }, point(vector)); return [x, y, z]; }
  function shotsOf(actor) {
    const move = actor.move ?? NO_MOVE, index = entryIndex(actor), rows = [];
    // Somewhere else, or looking elsewhere, his bullets meet other walls.
    const anew = Boolean((actor.move || actor.aim) && trace);
    for (const { performance, at } of stretches(actor)) {
      for (const [tick, frame] of performance.frames.entries()) {
        if (!frame.tracer) continue;
        const t = at(tick / performance.tickRate);
        if (t === null) continue;
        const { start, end, impact, impacts } = frame.tracer;
        const row = { t, shooter: index, weapon: actor.weapon ?? frame.weapon, start: movedArray(move, start), ...(frame.unsilenced && { unsilenced: true }), ...(frame.secondaryShot && { second: true }) };
        if (anew) {
          const from = point(row.start), to = point(movedArray(move, end));
          const aimed = actor.aim ? personAt(actor, t) : null;
          const yaw = aimed ? aimed.yaw : Math.atan2(from.x - to.x, from.z - to.z);
          const pitch = aimed ? aimed.pitch : Math.atan2(to.y - from.y, Math.hypot(to.x - from.x, to.z - from.z));
          const found = trace(from, yaw, pitch);
          Object.assign(row, { end: found.to, impact: found.impact, impacts: found.impacts });
        } else Object.assign(row, { end: movedArray(move, end), impact, impacts: impacts?.map(hit => ({ ...hit, pos: movedArray(move, hit.pos), ...(hit.normal && { normal: turned(move, hit.normal) }) })) });
        rows.push(row);
      }
    }
    return rows;
  }
  // His steps, falls and grenades, where and when he makes them now. Backwards nothing is heard, and no grenade comes out of its smoke.
  function eventsOf(actor, hits) {
    const move = actor.move ?? NO_MOVE, index = entryIndex(actor), rows = [];
    for (const { performance, block, order, at } of stretches(actor)) {
      if (block.reverse) continue;
      const shift = grenadeShift(index, order);
      for (const { tick, type, pos, data } of performance.takeEvents.rows) {
        const t = at(tick / performance.tickRate);
        if (t === null || type === 'blind' || type === 'clear' || (type === 'hit' && !hits)) continue;
        const own = { ...data, actor: index };
        if (type === 'hit') Object.assign(own, { actor: NOBODY, shooter: index });
        if (type === 'carve') delete own.actor;
        if (own.id !== undefined) own.id += shift;
        if (own.vel) own.vel = turned(move, own.vel);
        if (own.to) own.to = movedArray(move, own.to);
        if (Number.isFinite(own.yaw)) own.yaw = wrap(own.yaw + move.turn);
        rows.push({ t, type, pos: pos && movedArray(move, pos), data: own });
      }
    }
    return rows;
  }
  const grenadeShift = (index, order) => 1e6 * (index * 64 + order + 1);

  function build() {
    const take = replay(), now = film(), place = scene();
    const { actors, actorTakes, cues } = now;
    if (built && built.take === take && built.actors === actors && built.actorTakes === actorTakes && built.cues === cues && built.scene === place) return built;
    // While only the cues or only the people change, the other half stays: a drag asks for this on every move.
    const same = built && built.take === take && built.actorTakes === actorTakes && built.scene === place;
    const people = same && built.actors === actors ? built.people : new Map((actors ?? []).map(actor => {
      const known = same && built.people.get(actor.id);
      const alike = known && known.actor === actor && !(actor.aim?.who !== undefined);
      return [actor.id, alike ? known : { actor, shots: null, events: null }];
    }));
    const changed = new Set((actors ?? []).filter(actor => actor.of !== undefined && acts(actor)).map(actor => actor.of));
    built = { take, actors, actorTakes, cues, scene: place, people, changed, shots: null, marks: null, heard: null, cueShots: null };
    return built;
  }
  const moving = actor => !actor.hidden && (actor.of === undefined || alone || acts(actor));
  function shotCues(b) {
    return b.cueShots ??= b.cues?.some(({ kind }) => kind === 'shot') ? cueShots(b.cues, { trace: trace ?? ((from, yaw, pitch) => {
      const flat = Math.cos(pitch) * 40;
      return { to: [from.x - Math.sin(yaw) * flat, from.y + Math.sin(pitch) * 40, from.z - Math.cos(yaw) * flat], impact: false, impacts: NONE };
    }), personAt: shooterAt, mapId: b.take?.mapId }) : NONE;
  }
  function shooterAt(who, t) {
    const index = who === 'player' ? PLAYER_ENTRY : who;
    const actor = film().actors?.find(other => entryIndex(other) === index);
    const person = actor ? personAt(actor, t) : who === 'player' || who < ACTOR_SUBJECT ? standing(who, t) : null;
    if (!person || person.health === 0) return null;
    return { x: person.x, y: eyeOf(person), z: person.z, yaw: person.yaw, pitch: person.pitch ?? 0, index: actor || who !== 'player' ? index : -1 };
  }
  /** Every shot of the film's people and cues, in order of time. */
  function stagedShots(b) {
    if (b.staged) return b.staged;
    const rows = [...shotCues(b)];
    for (const person of b.people.values()) if (moving(person.actor)) rows.push(...(person.shots ??= shotsOf(person.actor)));
    return b.staged = rows.sort((one, two) => one.t - two.t);
  }
  /** All shots there are, for casings and hot barrels (shot-log.mjs), and all marks, without those of people whose place is taken. */
  function shotRows(b) {
    if (b.shots) return b.shots;
    const { take, changed } = b;
    const world = takeEventRows(take).filter(({ type, data }) => type === 'shot' && data?.to)
      .map(({ tick, pos, data }) => ({ tick, tracer: { start: pos, end: data.to, impact: data.impact, shooter: data.actor, weapon: data.weapon } }));
    const own = alone ? NONE : takeShots(take, world.length ? world : null);
    const rows = [...own.filter(({ shooter }) => !changed.has(shooter ?? 'player')).map(({ smokes, ...row }) => row),
      ...stagedShots(b).map(({ t, shooter, ...row }) => ({ ...row, seconds: t, ...(shooter !== -1 && { shooter }) }))].sort((one, two) => one.seconds - two.seconds);
    const heat = createGunHeat();
    for (const row of rows) row.smokes = heat.shot(row);
    return b.shots = rows;
  }
  function markRows(b) {
    if (b.marks) return b.marks;
    const { take, changed } = b, rows = [];
    // The take's own marks are on the sampled pose already, unless some of them have to go.
    if (changed.size && !alone) {
      if (!changed.has('player')) take.frames.forEach(({ tracer }, tick) => { for (const hit of tracer?.impacts ?? NONE) rows.push({ t: tick / take.tickRate, hit }); });
      for (const { tick, type, pos, data } of takeEventRows(take)) {
        if (type !== 'impact' || changed.has(data.actor ?? 'player')) continue;
        const { actor, ...hit } = data;
        if ((hit.kind === 'blood' || hit.kind === 'bloodfloor') && (hit.tile === undefined || !(hit.size > 0) || hit.spin === undefined || !hit.normal)) continue;
        if (hit.kind === 'bloodfloor' && (hit.delay === undefined || !(hit.life > 0))) continue;
        rows.push({ t: tick / take.tickRate, hit: { pos, ...hit } });
      }
    }
    for (const { t, impacts } of stagedShots(b)) for (const hit of impacts ?? NONE) rows.push({ t, hit });
    b.cuts = take.frames.flatMap((frame, tick) => frame.teleport ? [{ t: tick / take.tickRate }] : []);
    return b.marks = rows.sort((one, two) => one.t - two.t);
  }

  // ── A frame ──
  /** First person and the numbers on the screen are his who stands in for the player: where he is now, and with clips what he does. */
  function becomes(pose, person, { blocks, move, aim, weapon }) {
    if (!blocks && !move && !aim && weapon === undefined) return;
    if (person.weapon !== pose.weapon) pose.weaponAsset = undefined;
    for (const name of WHERE) if (person[name] !== undefined) pose[name] = person[name];
    if (blocks) for (const name of WHAT) pose[name] = person[name];
  }
  function addShots(b, pose, time) {
    const staged = stagedShots(b);
    const { changed } = b, replaced = changed.size && !alone;
    if (replaced && pose.tracers) pose.tracers = pose.tracers.filter(({ shooter }) => !changed.has(shooter ?? 'player'));
    if (staged.length) {
      const tracers = [];
      for (let i = rowsUntil(staged, time) - 1; i >= 0 && time - staged[i].t < TRACER_SECONDS; i--) {
        const { t, start, end, impact, weapon, shooter, unsilenced } = staged[i];
        tracers.push({ start, end, impact, weapon, age: time - t, ...(shooter !== -1 && { shooter }), ...(unsilenced && { unsilenced }) });
      }
      if (tracers.length) pose.tracers = [...(pose.tracers ?? NONE), ...tracers];
    }
    if (!staged.length && !replaced) return;
    if (!alone) {
      const rows = shotRows(b);
      if (rows.length) {
        pose.shots = { rows, until: untilSeconds(rows, time), at: time, since: cutBefore(b, time) };
      } else delete pose.shots;
    }
    const marks = markRows(b), since = Math.max(time - IMPACT_SECONDS, alone ? -Infinity : cutBefore(b, time));
    const own = [];
    for (let i = rowsUntil(marks, time) - 1; i >= 0 && marks[i].t >= since && own.length < MAX_IMPACTS; i--) own.push({ ...marks[i].hit, age: time - marks[i].t });
    if (replaced) pose.impacts = own;
    else if (own.length) {
      const all = [...(pose.impacts ?? NONE), ...own];
      pose.impacts = all.length > MAX_IMPACTS ? all.sort((one, two) => one.age - two.age).slice(0, MAX_IMPACTS) : all;
    }
  }
  function cutBefore(b, time) {
    markRows(b);
    const at = rowsUntil(b.cuts, time);
    return at ? b.cuts[at - 1].t : -Infinity;
  }
  function untilSeconds(rows, time) {
    let low = 0, high = rows.length;
    while (low < high) { const middle = (low + high) >> 1; if (rows[middle].seconds <= time) low = middle + 1; else high = middle; }
    return low;
  }

  function frame(pose, time) {
    if (!active() || !replay()) return;
    const b = build(), { actors, cues } = film();
    const list = [], flashes = [];
    addShots(b, pose, time);
    let hidden = 0;
    for (const actor of actors ?? NONE) {
      if (actor.of === 'player') pose.hidePlayer = true;
      else if (actor.of !== undefined) hidden |= 1 << actor.of;
      const person = personAt(actor, time);
      if (!person) continue;
      if (actor.of === 'player' && !alone) becomes(pose, person, actor);
      const { thrownGrenades, block } = person;
      if (thrownGrenades?.length && (moving(actor)) && !(block?.reverse)) {
        const order = block ? Math.max(0, actorBlocks(actor, replayDuration(replay())).indexOf(block)) : 0;
        const shift = grenadeShift(person.index, order), move = actor.move ?? NO_MOVE;
        pose.thrownGrenades = [...(pose.thrownGrenades ?? NONE), ...thrownGrenades.map(grenade => ({ ...grenade, ...movedPoint(move, grenade), id: grenade.id + shift }))];
      }
      list.push(person);
    }
    if (hidden && !alone) pose.hiddenBots = hidden;
    if (alone) delete pose.hidePlayer;
    // Grenades the ones whose place is taken threw in the take fly from their stand-ins now.
    if (b.changed.size && !alone && pose.thrownGrenades?.length) {
      const throwers = throwersOf(b);
      pose.thrownGrenades = pose.thrownGrenades.filter(({ id }) => id >= 1e6 || !b.changed.has(throwers.get(id) ?? 'player'));
    }
    if (cues) {
      const shots = shotCues(b);
      for (let i = rowsUntil(shots, time) - 1; i >= 0 && time - shots[i].t < SHOT_LOG_SECONDS; i--) {
        const { t, shooter, start, yaw, pitch, weapon } = shots[i], age = time - t;
        if (age > 2.5) break;
        const person = list.find(({ index }) => index === shooter);
        if (person) person.fireAge = Math.min(person.fireAge ?? Infinity, age);
        else if (shooter === -1) pose.fireAge = Math.min(pose.fireAge ?? Infinity, age);
        else if (shooter >= 100 && age < 0.1) flashes.push({ x: start[0], y: start[1], z: start[2], yaw, pitch, age, weapon, seed: t });
      }
    }
    if (list.length || flashes.length) pose.staged = { list, flashes };
  }
  function throwersOf(b) {
    return b.throwers ??= new Map(takeEventRows(b.take).filter(({ type }) => type === 'throw').map(({ data }) => [data.id, data.actor ?? 'player']));
  }

  // ── What is heard, and burns ──
  function heardTake(b) {
    if (b.heard) return b.heard;
    const { take, changed } = b, { tickRate, frames } = take;
    const rows = takeEventRows(take);
    const player = film().actors?.find(({ of }) => of === 'player');
    // The player's own gun and feet go on as they are, from where he is now: a camera in his head hears them as recorded. When he
    // does something else, or is not there, they are his stand-in's.
    const silent = alone || (changed.has('player') && Boolean(player.blocks || player.hidden || player.away));
    const shifted = !silent && changed.has('player') && player;
    const hits = !rows.some(({ type }) => type === 'death') || rows.some(({ type }) => type === 'hit');
    const kept = alone ? [] : rows.filter(({ type, data }) => {
      const who = type === 'hit' ? data?.shooter ?? (data?.by === 'player' ? 'player' : undefined) : ['clear', 'break', 'carve', 'fire', 'decoy'].includes(type) ? undefined : data?.actor ?? 'player';
      return who === undefined || !changed.has(who) || (who === 'player' && Boolean(shifted) && !['throw', 'bounce', 'detonate'].includes(type));
    }).map(row => shifted && player.move && row.pos && row.data?.actor === undefined && !['clear', 'break', 'carve', 'fire', 'decoy', 'hit'].includes(row.type) ? { ...row, pos: movedArray(player.move, row.pos) } : row);
    const added = [];
    for (const person of b.people.values()) {
      const { actor } = person;
      if (!moving(actor)) continue;
      const own = (person.events ??= eventsOf(actor, hits));
      if (actor === shifted) { added.push(...own.filter(({ type }) => ['throw', 'bounce', 'detonate', 'carve'].includes(type))); continue; }
      added.push(...own);
      for (const shot of person.shots ??= shotsOf(actor)) {
        added.push({ t: shot.t, type: 'shot', pos: shot.start, data: { actor: shot.shooter, to: shot.end, impact: Boolean(shot.impact), weapon: shot.weapon } });
        for (const { pos, ...hit } of shot.impacts ?? NONE) if (hit.kind === 'wall' || hit.kind === 'exit') added.push({ t: shot.t, type: 'impact', pos, data: { ...hit, actor: shot.shooter } });
      }
    }
    added.push(...cueEvents(film().cues, shotCues(b).map(shot => shot.shooter === -1 ? { ...shot, shooter: undefined } : shot)));
    const all = [...kept, ...added.map(({ t, ...row }) => ({ ...row, tick: t * tickRate }))].sort((one, two) => one.tick - two.tick);
    // Asked for when something is heard: the grenades on every step of a drag want the rows alone, and a long take has many frames.
    let own = null;
    const ownFrames = () => {
      if (silent) return frames.map(({ x, y, z, eyeY, crouched }) => ({ x, y, z, eyeY, crouched }));
      if (!shifted) return frames;
      const shots = new Map(player.move || player.aim ? (b.people.get(player.id).shots ??= shotsOf(player)).map(shot => [Math.round(shot.t * tickRate), shot]) : []);
      return frames.map((frame, tick) => {
        const shot = frame.tracer && shots.get(tick);
        return { ...frame, ...(player.move && movedPoint(player.move, frame)), ...(player.move && frame.eyeY !== undefined && { eyeY: frame.eyeY + player.move.y }),
          ...(player.weapon !== undefined && { weapon: player.weapon }), ...(shot && { tracer: { start: shot.start, end: shot.end, impact: shot.impact, impacts: shot.impacts } }) };
      });
    };
    return b.heard = { ...take, get frames() { return own ??= ownFrames(); }, takeEvents: { version: 1, rows: all } };
  }
  /** Whether what is staged changes what is heard: nobody and nothing does with only looks changed. */
  const loud = b => b.changed.size > 0 || Boolean(film().cues) || alone || (film().actors ?? NONE).some(({ of, blocks }) => of === undefined && blocks);

  return {
    active, frame, film,
    take(given) {
      // Asked in every frame of a take: with nobody staged, what was worked out for another film, take and map is let go.
      if (!active()) { built = null; return given; }
      if (!given || given !== replay()) return given;
      const b = build();
      return loud(b) ? heardTake(b) : given;
    },
    /** The film's `actor` as he is at `t`, for the tools and the cameras: a list row of `frame`, or null. */
    personAt: (actor, t) => replay() ? personAt(actor, t) : null,
    /** The same by the number a camera knows him by (undefined: the player); undefined when nobody is staged in that place. */
    subjectAt(subject, t) {
      const index = subject === undefined ? PLAYER_ENTRY : subject;
      const actor = film()?.actors?.find(other => entryIndex(other) === index);
      return actor ? personAt({ ...actor, hidden: false }, t) : undefined;
    },
    /** The guns the scene needs besides the take's own, with the finish somebody holds: [{ slot, finish }]. */
    guns() {
      const found = new Map();
      const add = (slot, finish) => { if (Number.isInteger(slot)) found.set(`${slot}|${finish ?? ''}`, { slot, finish }); };
      for (const actor of film()?.actors ?? NONE) {
        if (actor.weapon !== undefined) { add(actor.weapon, actor.finish); continue; }
        for (const block of actorBlocks(actor, 1) ?? NONE) {
          const performance = blockPerformance(block, context());
          if (performance) for (const slot of performance.slots ??= new Set(performance.frames.map(({ weapon }) => weapon))) add(slot, actor.finish);
        }
      }
      for (const cue of film()?.cues ?? NONE) if (cue.kind === 'shot') add(cue.weapon);
      return [...found.values()];
    },
  };
}
