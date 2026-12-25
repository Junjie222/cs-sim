// Which sounds the world makes, and when. Live play, review and export all read the take-event channel (take-events.mjs)
// here, so the three sound the same. A cue says what happened and where; how it sounds from the camera is decided when
// it plays (world-sound.mjs).
//
// A cue is { t, world: true, what, pos, actor, index, ... }. `t` is seconds into the take, `actor` a row in frame.bots or
// -1 for the recorded player, `index` counts the cues of one bank so variations repeat the same way on every render.
// What they are, with their extra fields:
//   gun    a shot by a bot               slot (WEAPONS index or undefined), to
//   step   a bot's step/landing/rung     kind, surface, gain
//   event  a CS2 sound event             name, inHead (only the player himself hears it), thrown (the slot of a grenade
//                                        the player threw)
//   hit    a bullet in a player          zone, armored, killed, by (the shooter)
//   loop   a sound that lasts            name, until, id, end (the event played when it stops)
// A cue may lie ahead of the event it came from: a decoy's shots, the end of a fire. `cut.at`, when it has one, is when
// something put an end to it.
import { impactSurface, surfaceOfImpact } from './impact-surfaces.mjs';
import { decoyShots, FIRE_RADIUS, fireSeconds } from './utility.mjs';

const STEPS = new Set(['step', 'land', 'jump', 'ladder']);
const NONE = Object.freeze([]);

/** The sound events of each grenade. `start` is the detonation, `loop` what goes on after it. */
export const GRENADE_SOUNDS = Object.freeze({
  he: { event: 'HEGrenade', start: 'BaseGrenade.Explode' },
  flash: { event: 'Flashbang', start: 'Flashbang.Explode' },
  smoke: { event: 'SmokeGrenade', start: 'BaseSmokeEffect.Sound' },
  decoy: { event: 'Decoy' },
  fire: { event: 'IncGrenade', start: 'IncGrenade.Start', failed: 'IncGrenade.StartFailed' },
  molotov: { event: 'Molotov', start: 'Molotov.Start', failed: 'Molotov.StartFailed' },
});
/** Which of them a weapon is by its name, or null. */
export function grenadeSoundKind(name) {
  const text = String(name ?? '');
  if (/molotov/i.test(text)) return 'molotov';
  if (/incendiary/i.test(text)) return 'fire';
  if (/^he\b|frag/i.test(text)) return 'he';
  if (/flash/i.test(text)) return 'flash';
  if (/smoke/i.test(text)) return 'smoke';
  return /decoy/i.test(text) ? 'decoy' : null;
}
/** The sound event of a grenade action: draw, pin, throw, bounce, detonate or failed (a fire that finds no floor). */
export function grenadeSound(kind, action) {
  const row = GRENADE_SOUNDS[kind];
  if (!row) return null;
  if (action === 'detonate') return row.start ?? null;
  if (action === 'failed') return row.failed ?? null;
  // The Molotov has no pin and the decoy no bounce of its own in the game's table.
  if (action === 'pin') return kind === 'molotov' ? null : `${row.event}.PullPin_Grenade_Start`;
  if (action === 'bounce') return kind === 'decoy' ? 'HEGrenade.Bounce' : `${row.event}.Bounce`;
  if (action === 'throw') return `${row.event}.Throw`;
  return action === 'draw' ? `${row.event}.Draw` : null;
}

const BOMB_SOUNDS = Object.freeze({
  press: 'c4.keypressquiet', start: 'c4.initiate', plant: 'c4.plant', beep: 'C4.PlantSound', beepfast: 'C4.PlantSound_10sec',
  defuse: 'c4.disarmstart', defused: 'c4.disarmfinish', warning: 'C4.ExplodeWarning', trip: 'C4.ExplodeTriggerTrip',
  explode: 'c4.explode', shockwave: 'c4.shockwave.boom', pickup: 'Player.PickupC4',
});
/** Everything a `bomb` take event may say (its `action`). */
export const BOMB_ACTIONS = Object.freeze(Object.keys(BOMB_SOUNDS));

// Of the place in whole millimetres, which is how a take keeps it.
const mm = value => Math.round(value * 1000) / 1000;
const hash = (x, y, z) => {
  const value = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return value - Math.floor(value);
};
const METALS = new Set(['SolidMetal.BulletImpact', 'MetalVehicle.BulletImpact', 'MetalBarrel.BulletImpact', 'MetalGrate.BulletImpact']);
const STONE = new Set(['Concrete.BulletImpact', 'Tile.BulletImpact']);

/**
 * Whether a bullet sings off the surface, and always the same for the same hole: metal often, stone when the bullet came
 * in shallow. The game rolls dice for this; the odds here are ours, its samples and levels are not.
 */
export function ricochets(sound, pos, normal, from) {
  const metal = METALS.has(sound);
  if (!metal && !STONE.has(sound)) return false;
  let slant = 1;
  if (normal && from) {
    const x = pos[0] - from[0], y = pos[1] - from[1], z = pos[2] - from[2];
    slant = Math.abs(x * normal[0] + y * normal[1] + z * normal[2]) / (Math.hypot(x, y, z) || 1);
  }
  return hash(mm(pos[0]), mm(pos[1]), mm(pos[2])) < (slant < 0.4 ? metal ? 0.7 : 0.45 : metal ? 0.25 : 0);
}

const LATE_START = 0.2;          // an effect that was this far along when the recording began has made its noise
const SMOKE_SECONDS = 18;
const EXTINGUISH = 0.6;          // seconds a smoke takes to put a fire out
const RING = Object.freeze([[3, 'Flashbang.Ring.Long'], [1.5, 'Flashbang.Ring.Medium'], [0.3, 'Flashbang.Ring.Short']]);

/**
 * Reads events into cues, one tick's rows at a time. `weapon(slot)` is a WEAPONS row and `walls()` the map's wall surface
 * index, for impacts that do not say what they hit. `live` leaves out the player's own stabs, which sfx.mjs plays the
 * moment they land.
 */
export function createWorldCueReader({ weapon = () => null, walls = () => null, live = false } = {}) {
  const counts = new Map();
  const count = bank => { const index = counts.get(bank) ?? 0; counts.set(bank, index + 1); return index; };
  // Where each actor's last bullet came from (-1 is the recorded player), to tell how shallow it hit.
  const shotFrom = new Map();
  let fires = [], smokes = [], cuts = [];
  let out = [];

  const event = (t, name, pos, actor, bank = name) => {
    if (name) out.push({ t, world: true, what: 'event', name, pos, actor, index: count(bank) });
  };
  function impact(t, hit, actor, heard) {
    if (hit.kind !== 'wall' && hit.kind !== 'exit') return;
    const { sound } = impactSurface(surfaceOfImpact(hit, walls()));
    // Pellets that land together on one surface are one sound.
    if (heard.has(sound)) return;
    heard.add(sound);
    event(t, sound, hit.pos, actor);
    if (ricochets(sound, hit.pos, hit.normal, shotFrom.get(actor))) event(t, 'FX_RicochetSound.Ricochet_Legacy', hit.pos, actor);
  }
  function hitRow(t, pos, data) {
    const victim = data.actor ?? -1, by = data.shooter ?? (data.by === 'player' ? -1 : null);
    if (weapon(data.weapon)?.melee) {
      if (live && by === -1) return;
      event(t, data.heavy ? 'Weapon_Knife.Hit.Heavy.Flesh' : 'Weapon_Knife.Hit.Light.Flesh', pos, by ?? victim);
      return;
    }
    const bank = `${data.zone}:${Boolean(data.armored)}:${Boolean(data.killed)}`;
    out.push({ t, world: true, what: 'hit', zone: data.zone === 'head' ? 'head' : 'body', armored: Boolean(data.armored),
      killed: Boolean(data.killed), by, actor: victim, pos, index: count(bank) });
  }
  const near = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]) < FIRE_RADIUS && Math.abs(a[1] - b[1]) < 3;
  // A grenade goes off. Only one with a `seed` has an effect; before those a thrown grenade just disappeared.
  function goesOff(t, pos, data) {
    const kind = grenadeSoundKind(weapon(data.slot)?.name);
    if (!kind || data.seed === undefined) return;
    const since = data.age ?? 0, actor = data.actor ?? -1;
    if (since < LATE_START) event(t, grenadeSound(kind, data.air ? 'failed' : 'detonate'), pos, actor);
    if (kind === 'smoke') {
      smokes.push({ pos, until: t - since + SMOKE_SECONDS });
      for (const fire of fires) {
        if (fire.until <= t || !near(fire.pos, pos)) continue;
        fire.until = Math.min(fire.until, t + EXTINGUISH);
        event(t, 'Molotov.Extinguish', fire.pos, -1);
      }
    } else if ((kind === 'fire' || kind === 'molotov') && !data.air) {
      const smothered = smokes.some(smoke => smoke.until > t && near(smoke.pos, pos));
      const fire = { t, world: true, what: 'loop', name: 'Inferno.Loop', id: data.id, pos, actor: -1, index: 0,
        until: t + (smothered ? EXTINGUISH : fireSeconds(data.slot) - since), end: 'Inferno.FadeOut' };
      fires.push(fire);
      out.push(fire);
      if (smothered) event(t, 'Molotov.Extinguish', pos, -1);
      else event(t, 'Inferno.Fire.Ignite', pos, -1);
    } else if (kind === 'decoy') {
      const cut = { at: Infinity };
      cuts.push(cut);
      for (const shot of decoyShots(data.seed, weapon(data.weapon))) {
        if (shot >= since) out.push({ t: t - since + shot, world: true, what: 'gun', slot: data.weapon, pos, actor, index: count(`gun:${data.weapon}`), cut });
      }
    }
  }
  // A new round: whatever still goes on stops.
  function clear(t) {
    for (const fire of fires) fire.until = Math.min(fire.until, t);
    for (const cut of cuts) cut.at = Math.min(cut.at, t);
    fires = []; smokes = []; cuts = [];
  }

  return {
    /**
     * The cues of `rows`, which all happened at `t`. The array is new when it holds anything. Rows of the recorded
     * player's own feet are left to step-sounds.mjs. With `derive` a death without a `hit` row is also the bullet that did
     * it: true for takes from before those rows, otherwise it was a grenade.
     */
    read(rows, t, derive = !live) {
      if (!rows.length) return NONE;
      out = [];
      let heard = null;
      for (const { type, pos, data = {} } of rows) {
        const actor = data.actor ?? -1;
        if (STEPS.has(type)) {
          if (data.actor !== undefined) out.push({ t, world: true, what: 'step', kind: type, surface: data.surface ?? 'concrete', gain: data.gain ?? 0.8, actor, pos,
            index: count(`step:${type}:${data.surface}`) });
        } else if (type === 'shot') {
          shotFrom.set(actor, pos);
          out.push({ t, world: true, what: 'gun', slot: data.weapon, pos, actor, index: count(`gun:${data.weapon}`), ...(data.to && { to: data.to }) });
        } else if (type === 'impact') {
          impact(t, { ...data, pos }, actor, heard ??= new Set());
        } else if (type === 'hit') {
          hitRow(t, pos, data);
        } else if (type === 'death') {
          // A bullet in the head ends the scream, as in CS.
          const known = !derive || rows.some(row => row.type === 'hit' && row.data?.killed && (row.data.actor ?? -1) === actor);
          if (!known && data.zone) hitRow(t, pos && [pos[0], pos[1] + (data.zone === 'head' ? 1.65 : 1.4), pos[2]], { ...data, killed: true, armored: false, ...(data.weapon === undefined && { weapon: null }) });
          if (data.zone !== 'head') event(t, 'Player.Death', pos && [pos[0], pos[1] + 1.4, pos[2]], actor);
        } else if (type === 'melee') {
          event(t, 'Weapon_Knife.HitWall', pos, actor);
        } else if (type === 'pin' || type === 'throw' || type === 'bounce') {
          const name = grenadeSound(grenadeSoundKind(weapon(data.slot)?.name), type);
          event(t, name, pos, actor);
          if (name && type === 'throw' && actor === -1) out[out.length - 1].thrown = data.slot;
        } else if (type === 'detonate') {
          goesOff(t, pos, data);
        } else if (type === 'blind') {
          const ring = data.actor === undefined && !(data.age > LATE_START) && RING.find(([seconds]) => data.hold + data.fade >= seconds);
          if (ring) { event(t, ring[1], pos, -1); out[out.length - 1].inHead = true; }
        } else if (type === 'clear') {
          clear(t);
        } else if (type === 'break') {
          event(t, data.sound, pos, -1);
        } else if (type === 'sound') {
          // A sound a film asks for by its name (film-cues.mjs).
          event(t, data.name, pos, actor);
        } else if (type === 'bomb') {
          event(t, BOMB_SOUNDS[data.action], pos, actor);
        }
      }
      return out.length ? out : NONE;
    },
    /** Another map: what went on in the last one is over. */
    reset() { fires = []; smokes = []; cuts = []; shotFrom.clear(); },
    /** The impacts and wounds of a shot the recorded player fired: `tracer` as in a frame, `derive` for takes without `hit` rows. */
    readShot(tracer, t, derive = false) {
      out = [];
      shotFrom.set(-1, tracer.start);
      const heard = new Set();
      for (const hit of tracer.impacts ?? NONE) impact(t, hit, -1, heard);
      if (derive && tracer.hit) {
        const wound = tracer.impacts?.find(({ kind }) => kind === 'flesh' || kind === 'headshot');
        hitRow(t, wound?.pos ?? tracer.end, { actor: -2, by: 'player', zone: tracer.headshot ? 'head' : 'body', weapon: null });
      }
      return out.length ? out : NONE;
    },
  };
}

/** The world cues of a whole take, in time order. `rows` are its events (takeEventRows). */
export function worldTakeCues(take, rows, options) {
  const reader = createWorldCueReader(options);
  const { frames, tickRate } = take;
  const cues = [];
  // Takes from before `hit` rows say what the player's bullets did only in the frames.
  const derive = !rows.some(({ type }) => type === 'hit');
  const kills = new Set();
  if (derive) for (const { type, tick, data } of rows) if (type === 'death' && data?.actor !== undefined) kills.add(Math.floor(tick)).add(Math.ceil(tick));
  let next = 0;
  const readTo = tick => {
    while (next < rows.length && rows[next].tick <= tick) {
      let end = next + 1;
      while (end < rows.length && rows[end].tick === rows[next].tick) end++;
      const read = reader.read(rows.slice(next, end), rows[next].tick / tickRate, derive);
      if (read.length) cues.push(...read);
      next = end;
    }
  };
  for (let tick = 0; tick < frames.length; tick++) {
    readTo(tick);
    const { tracer } = frames[tick];
    // A kill's wound comes with the victim's death.
    if (tracer) cues.push(...reader.readShot(tracer, tick / tickRate, derive && !kills.has(tick) && !kills.has(tick + 1)));
  }
  readTo(Infinity);
  // A fire that went out makes one last sound, which live play adds by itself.
  const ends = cues.filter(cue => cue.what === 'loop' && cue.end)
    .map(({ until, end, pos }, index) => ({ t: until, world: true, what: 'event', name: end, pos, actor: -1, index }));
  return cues.filter(cue => !cue.cut || cue.t < cue.cut.at).concat(ends).sort((a, b) => a.t - b.t);
}
