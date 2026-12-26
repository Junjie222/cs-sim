/**
 * One tick of the running game, copied out of it. The game changes its state in place, so nothing outside a tick may hold
 * on to it: the recorder, the F10 rolling clip and the drawn frame all read the copy made here, from the same fields. A
 * new field that a take should carry is added to `write` and `read` below and to checkedCombat in replay.mjs.
 *
 * The numbers live in typed arrays, so keeping the last 15 seconds makes no garbage. Only things the game never changes
 * once made are kept by reference: skin keys, the shot's tracer, the point a bullet killed someone at and the HUD.
 *
 * `live` is the game's own state, read at once and not kept:
 *   player, crouchView, recoil, ladderYaw (undefined off a ladder)
 *   loadout        the match or practice range: bots, health, weapon, shot, reloading
 *   practiceBots   whether those bots are practice targets
 *   skin           the held weapon's skin key, or null
 *   csTurn, sway   the viewmodel lag: csTurn on a Counter-Strike map (null elsewhere), else sway
 *   scopeLevel, keys, grenades, boost (the runboost teammate's pose, or null)
 *   zoomFov        a CS2 scope's FOV (its zoom, against the game's 90) while it is up, else 0; the gun's error is then kept too
 *   equip, inspect, tracer   what this one tick did; false and null for a drawn frame
 *   hud            what the HUD shows beside all that, or null (hud-log.mjs): never changed once made
 */
import { BOT_FALL_SECONDS, WEAPONS } from './match.mjs';
import { cameraRecoilPitch, cameraRecoilScale } from './recoil.mjs';
import { RECORDED_RECOIL_PITCH, RECORDED_RECOIL_YAW } from './replay.mjs';

const MAX_BOTS = 9;
export const MAX_GRENADES = 12;
const NONE = Object.freeze([]);
// The shot that emptied the magazine, for the take's list of kills. A knife and a grenade have none to empty.
const emptied = ({ shot, ammo, weapon }) => shot === true && ammo === 0 && WEAPONS[weapon]?.magazine > 1 && !WEAPONS[weapon].melee && WEAPONS[weapon].category !== 'Grenade';
const ZONES = [null, 'head', 'body', 'leg'];

let column = 0;
const X = column++, Y = column++, Z = column++, VX = column++, VY = column++, VZ = column++, YAW = column++, PITCH = column++;
const EYE = column++, STANCE = column++, LADDER_YAW = column++, HEALTH = column++, WEAPON = column++, BOT_WEAPON = column++;
const KEYS = column++, RECOIL_PITCH = column++, RECOIL_YAW = column++, LAG_X = column++, LAG_Y = column++;
const BOTS = column++, GRENADES = column++, DEATH_ZONE = column++, DEATH_YAW = column++, DEATH_PITCH = column++;
const BOOST_X = column++, BOOST_Y = column++, BOOST_Z = column++, BOOST_YAW = column++, BOOST_SPEED = column++;
const ZOOM_FOV = column++, INACCURACY = column++;
const COLUMNS = column;

const GROUNDED = 1, CROUCHED = 2, TELEPORT = 4, LADDER = 8, SHOT = 16, RELOADING = 32, EQUIP = 64, INSPECT = 128, SCOPED = 256,
  SCOPED_TWICE = 512, SECONDARY = 1024, PRACTICE = 2048, CS_TURN = 4096, SWAY = 8192, BOOST = 16384, BOOST_CROUCHED = 32768,
  UNSILENCED = 65536, LAST_ROUND = 131072;

const BOT_COLUMNS = 11;
const BOT_AGE = 6, BOT_ELAPSED = 7, BOT_ZONE = 8, BOT_YAW = 9, BOT_PITCH = 10;
const BOT_SHOT = 1, BOT_ALIVE = 2, BOT_CROUCHED = 4, BOT_DEATH_CROUCHED = 8, BOT_WALL = 16;
const GRENADE_COLUMNS = 7;

const known = value => Number.isFinite(value) ? value : NaN;
const known0 = value => Number.isNaN(value) ? undefined : value;
const orNull = value => Number.isNaN(value) ? null : value;
const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

/** Room for `capacity` ticks. Bots and grenades take theirs when the first one appears. */
export function createSampleStore(capacity) {
  const numbers = new Float64Array(capacity * COLUMNS);
  const flags = new Uint32Array(capacity);
  const skins = new Array(capacity).fill(null);
  const tracers = new Array(capacity).fill(null);
  const deathPoints = new Array(capacity).fill(null);
  const huds = new Array(capacity).fill(null);
  let botNumbers = null, botFlags = null, botPoints = null;
  let grenadeNumbers = null;

  function writeBots(index, bots) {
    const count = Math.min(bots.length, MAX_BOTS);
    numbers[index * COLUMNS + BOTS] = count;
    if (!count) return;
    if (!botNumbers) {
      botNumbers = new Float64Array(capacity * MAX_BOTS * BOT_COLUMNS);
      botFlags = new Uint8Array(capacity * MAX_BOTS);
      botPoints = new Array(capacity * MAX_BOTS).fill(null);
    }
    for (let i = 0; i < count; i++) {
      const bot = bots[i], slot = index * MAX_BOTS + i, at = slot * BOT_COLUMNS;
      botNumbers[at] = bot.x; botNumbers[at + 1] = bot.y; botNumbers[at + 2] = bot.z;
      botNumbers[at + 3] = bot.yaw; botNumbers[at + 4] = bot.pitch; botNumbers[at + 5] = bot.health;
      botFlags[slot] = (bot.shot ? BOT_SHOT : 0) | (bot.alive ? BOT_ALIVE : 0) | (bot.crouched ? BOT_CROUCHED : 0) |
        (bot.deathCrouched ? BOT_DEATH_CROUCHED : 0) | (bot.deathWallbang ? BOT_WALL : 0);
      if (bot.alive) { botPoints[slot] = null; continue; }
      botNumbers[at + BOT_AGE] = known(bot.deathAge);
      botNumbers[at + BOT_ELAPSED] = known(bot.deathElapsed);
      botNumbers[at + BOT_ZONE] = Math.max(0, ZONES.indexOf(bot.deathZone));
      botNumbers[at + BOT_YAW] = known(bot.deathYaw);
      botNumbers[at + BOT_PITCH] = known(bot.deathPitch);
      botPoints[slot] = bot.deathPoint ?? null;
    }
  }

  function writeGrenades(index, grenades) {
    const count = Math.min(grenades.length, MAX_GRENADES);
    numbers[index * COLUMNS + GRENADES] = count;
    if (!count) return;
    grenadeNumbers ??= new Float64Array(capacity * MAX_GRENADES * GRENADE_COLUMNS);
    for (let i = 0; i < count; i++) {
      const grenade = grenades[i], at = (index * MAX_GRENADES + i) * GRENADE_COLUMNS;
      grenadeNumbers[at] = grenade.id; grenadeNumbers[at + 1] = grenade.slot;
      grenadeNumbers[at + 2] = grenade.x; grenadeNumbers[at + 3] = grenade.y; grenadeNumbers[at + 4] = grenade.z;
      grenadeNumbers[at + 5] = grenade.age; grenadeNumbers[at + 6] = known(grenade.restedAt);
    }
  }

  function write(index, live) {
    const { player, crouchView, recoil, loadout, boost } = live;
    const at = index * COLUMNS;
    // The camera a take stores is the one that was seen: the aim with the recoil on it (cameraWithRecoil).
    const recoilYaw = recoil.cs2 ? recoil.cameraYaw : recoil.yaw * cameraRecoilScale(recoil.weapon).yaw;
    numbers[at + X] = player.x; numbers[at + Y] = player.y; numbers[at + Z] = player.z;
    numbers[at + VX] = player.vx; numbers[at + VY] = player.vy; numbers[at + VZ] = player.vz;
    numbers[at + YAW] = wrap(player.yaw + recoilYaw);
    numbers[at + PITCH] = Math.max(-1.53, Math.min(1.53, player.pitch + cameraRecoilPitch(recoil)));
    numbers[at + EYE] = crouchView.eyeY; numbers[at + STANCE] = crouchView.stanceBlend;
    numbers[at + LADDER_YAW] = known(live.ladderYaw);
    numbers[at + HEALTH] = loadout.health; numbers[at + WEAPON] = loadout.weapon;
    numbers[at + BOT_WEAPON] = loadout.pistolRound && Number.isInteger(loadout.botWeaponSlot) ? loadout.botWeaponSlot : -1;
    numbers[at + KEYS] = live.keys;
    // A take stores recoil within the replay limits, as playback clamps it; an unclamped MAG-7 punch failed the tick.
    numbers[at + RECOIL_PITCH] = Math.max(0, Math.min(RECORDED_RECOIL_PITCH, recoil.pitch));
    numbers[at + RECOIL_YAW] = Math.max(-RECORDED_RECOIL_YAW, Math.min(RECORDED_RECOIL_YAW, recoil.yaw));
    const lag = live.csTurn ?? live.sway;
    numbers[at + LAG_X] = lag[0]; numbers[at + LAG_Y] = lag[1];
    const dead = loadout.health <= 0;
    numbers[at + DEATH_ZONE] = dead ? Math.max(0, ZONES.indexOf(loadout.playerDeathZone)) : 0;
    numbers[at + DEATH_YAW] = dead ? known(loadout.playerDeathYaw) : NaN;
    numbers[at + DEATH_PITCH] = dead ? known(loadout.playerDeathPitch) : NaN;
    deathPoints[index] = dead ? loadout.playerDeathPoint ?? null : null;
    if (boost) {
      numbers[at + BOOST_X] = boost.x; numbers[at + BOOST_Y] = boost.y; numbers[at + BOOST_Z] = boost.z;
      numbers[at + BOOST_YAW] = boost.yaw; numbers[at + BOOST_SPEED] = boost.speed;
    }
    const zoomFov = live.scopeLevel > 0 ? live.zoomFov || 0 : 0;
    numbers[at + ZOOM_FOV] = zoomFov;
    numbers[at + INACCURACY] = zoomFov ? loadout.accuracy?.value ?? 0 : 0;
    skins[index] = live.skin;
    tracers[index] = live.tracer ?? null;
    huds[index] = live.hud ?? null;
    flags[index] = (player.grounded ? GROUNDED : 0) | (player.crouched ? CROUCHED : 0) | (player.teleport ? TELEPORT : 0) |
      (player.ladder ? LADDER : 0) | (loadout.shot || loadout.grenadeThrown ? SHOT : 0) | (loadout.reloading ? RELOADING : 0) |
      (live.equip ? EQUIP : 0) | (live.inspect ? INSPECT : 0) | (live.scopeLevel > 0 ? SCOPED : 0) |
      (live.scopeLevel === 2 ? SCOPED_TWICE : 0) | (loadout.shotSecondary ? SECONDARY : 0) | (live.practiceBots ? PRACTICE : 0) |
      (live.csTurn ? CS_TURN : lag[0] || lag[1] ? SWAY : 0) | (boost ? BOOST | (boost.crouched ? BOOST_CROUCHED : 0) : 0) |
      (loadout.unsilenced ? UNSILENCED : 0) | (emptied(loadout) ? LAST_ROUND : 0);
    writeBots(index, loadout.bots);
    writeGrenades(index, live.grenades);
  }

  // What `read` hands out, filled again by the next read. A field that does not apply is undefined.
  const pose = {}, combat = {};
  const sample = { pose, combat };
  const lag = [0, 0], boost = {};
  const rows = [], grenadeRows = Array.from({ length: MAX_GRENADES }, () => ({}));
  const deaths = { ages: [], elapsed: [], zones: [], walls: [], crouched: [], yaws: [], pitches: [], points: [] };

  function readBots(index, count) {
    combat.bots = count ? rows : undefined;
    combat.botCrouch = combat.botDeathAges = combat.botDeathElapsed = combat.botDeathZones = combat.botDeathWall = undefined;
    combat.botDeathCrouched = combat.botDeathYaws = combat.botDeathPitches = combat.botDeathPoints = undefined;
    if (!count) return;
    rows.length = count;
    let crouch = 0, anyDead = false, anyWall = false;
    for (let i = 0; i < count; i++) {
      const slot = index * MAX_BOTS + i, at = slot * BOT_COLUMNS, state = botFlags[slot];
      const shot = (state & BOT_SHOT) !== 0;
      // The view tells one shot from the next by the row it came in (shotRow), so a row that fired is never a reused one.
      const row = rows[i] = shot || !rows[i] || rows[i][6] ? [0, 0, 0, 0, 0, 0, false] : rows[i];
      for (let axis = 0; axis < 6; axis++) row[axis] = botNumbers[at + axis];
      row[6] = shot;
      const alive = (state & BOT_ALIVE) !== 0;
      if (state & (alive ? BOT_CROUCHED : BOT_DEATH_CROUCHED)) crouch |= 1 << i;
      if (!alive) { anyDead = true; if (state & BOT_WALL) anyWall = true; }
    }
    if (crouch) combat.botCrouch = crouch;
    if (!anyDead) return;
    for (const key in deaths) deaths[key].length = count;
    for (let i = 0; i < count; i++) {
      const slot = index * MAX_BOTS + i, at = slot * BOT_COLUMNS, state = botFlags[slot];
      const alive = (state & BOT_ALIVE) !== 0;
      deaths.ages[i] = alive ? null : orNull(botNumbers[at + BOT_AGE]);
      deaths.elapsed[i] = alive ? null : Number.isNaN(botNumbers[at + BOT_ELAPSED]) ? BOT_FALL_SECONDS : botNumbers[at + BOT_ELAPSED];
      deaths.zones[i] = alive ? null : ZONES[botNumbers[at + BOT_ZONE]] ?? 'body';
      deaths.walls[i] = !alive && (state & BOT_WALL) !== 0;
      deaths.crouched[i] = alive ? null : (state & BOT_DEATH_CROUCHED) !== 0;
      deaths.yaws[i] = alive ? null : orNull(botNumbers[at + BOT_YAW]);
      deaths.pitches[i] = alive ? null : orNull(botNumbers[at + BOT_PITCH]);
      deaths.points[i] = alive ? null : botPoints[slot];
    }
    combat.botDeathAges = deaths.ages;
    combat.botDeathElapsed = deaths.elapsed;
    combat.botDeathZones = deaths.zones;
    if (anyWall) combat.botDeathWall = deaths.walls;
    combat.botDeathCrouched = deaths.crouched;
    combat.botDeathYaws = deaths.yaws;
    combat.botDeathPitches = deaths.pitches;
    combat.botDeathPoints = deaths.points;
  }

  const grenadeList = [];
  function readGrenades(index, count) {
    combat.thrownGrenades = count ? grenadeList : undefined;
    grenadeList.length = count;
    for (let i = 0; i < count; i++) {
      const row = grenadeList[i] = grenadeRows[i], at = (index * MAX_GRENADES + i) * GRENADE_COLUMNS;
      row.id = grenadeNumbers[at]; row.slot = grenadeNumbers[at + 1];
      row.x = grenadeNumbers[at + 2]; row.y = grenadeNumbers[at + 3]; row.z = grenadeNumbers[at + 4];
      row.age = grenadeNumbers[at + 5]; row.restedAt = known0(grenadeNumbers[at + 6]);
    }
  }

  function read(index) {
    const at = index * COLUMNS, state = flags[index];
    pose.x = numbers[at + X]; pose.y = numbers[at + Y]; pose.z = numbers[at + Z];
    pose.vx = numbers[at + VX]; pose.vy = numbers[at + VY]; pose.vz = numbers[at + VZ];
    pose.yaw = numbers[at + YAW]; pose.pitch = numbers[at + PITCH];
    pose.grounded = (state & GROUNDED) !== 0;
    pose.crouched = (state & CROUCHED) !== 0;
    pose.teleport = (state & TELEPORT) !== 0;
    pose.ladder = (state & LADDER) !== 0;
    pose.ladderYaw = known0(numbers[at + LADDER_YAW]);
    pose.eyeY = numbers[at + EYE]; pose.stanceBlend = numbers[at + STANCE];

    combat.weapon = numbers[at + WEAPON];
    combat.skin = skins[index];
    combat.health = numbers[at + HEALTH];
    combat.botWeapon = numbers[at + BOT_WEAPON] >= 0 ? numbers[at + BOT_WEAPON] : undefined;
    combat.keys = numbers[at + KEYS] || undefined;
    combat.shot = (state & SHOT) !== 0;
    combat.reloading = (state & RELOADING) !== 0;
    combat.equip = state & EQUIP ? true : undefined;
    combat.inspect = state & INSPECT ? true : undefined;
    combat.scoped = state & SCOPED ? true : undefined;
    combat.scopeLevel = state & SCOPED_TWICE ? 2 : undefined;
    combat.zoomFov = numbers[at + ZOOM_FOV] || undefined;
    combat.inaccuracy = numbers[at + ZOOM_FOV] ? numbers[at + INACCURACY] : undefined;
    combat.unsilenced = state & UNSILENCED ? true : undefined;
    combat.lastRound = state & LAST_ROUND ? true : undefined;
    combat.secondaryShot = state & SECONDARY ? true : undefined;
    combat.practiceBots = state & PRACTICE ? true : undefined;
    combat.recoilPitch = numbers[at + RECOIL_PITCH] || undefined;
    combat.recoilYaw = numbers[at + RECOIL_YAW] || undefined;
    lag[0] = numbers[at + LAG_X]; lag[1] = numbers[at + LAG_Y];
    combat.csTurn = state & CS_TURN ? lag : undefined;
    combat.sway = state & SWAY ? lag : undefined;
    combat.tracer = tracers[index] ?? undefined;
    combat.hud = huds[index] ?? undefined;
    combat.deathZone = ZONES[numbers[at + DEATH_ZONE]] ?? undefined;
    combat.deathYaw = known0(numbers[at + DEATH_YAW]);
    combat.deathPitch = known0(numbers[at + DEATH_PITCH]);
    combat.deathPoint = deathPoints[index] ?? undefined;
    combat.boostTeammate = undefined;
    if (state & BOOST) {
      boost.x = numbers[at + BOOST_X]; boost.y = numbers[at + BOOST_Y]; boost.z = numbers[at + BOOST_Z];
      boost.yaw = numbers[at + BOOST_YAW]; boost.speed = numbers[at + BOOST_SPEED];
      boost.crouched = (state & BOOST_CROUCHED) !== 0;
      combat.boostTeammate = boost;
    }
    readBots(index, numbers[at + BOTS]);
    readGrenades(index, numbers[at + GRENADES]);
    return sample;
  }

  return {
    write,
    /** The tick in slot `index` as `{ pose, combat }` for recorder.capture. Both are reused by the next read. */
    read,
    /** Copies the live game and reads it back: one consistent moment, for a store of one. */
    take(live) { write(0, live); return read(0); },
    /** Lets go of everything kept by reference. */
    forget() {
      skins.fill(null); tracers.fill(null); huds.fill(null); deathPoints.fill(null); botPoints?.fill(null);
    },
  };
}

/**
 * The last `seconds` of play, always being recorded over (F10). `push` one tick at a time; a tick that does not follow the
 * last one starts the clip afresh, so what was not recorded is never skipped over. The room is taken on the first push
 * and given back by `release`.
 */
export function createRollingClip({ seconds = 15, tickRate }) {
  const capacity = Math.max(16, Math.round(seconds * tickRate));
  let store = null, markers = null, world = null, props = null, eyes = null;
  let next = 0, count = 0, lastTick = NaN, shownProps = null;
  function clear() {
    // The references are dropped too, or a cleared clip would hold on to the last map's skins and props.
    if (count) { store.forget(); markers.fill(NONE); world.fill(NONE); props.fill(null); }
    next = count = 0;
    lastTick = NaN;
    shownProps = null;
  }
  return {
    get length() { return count; },
    /** The number of the oldest tick kept, as `push` was given it. */
    get firstTick() { return lastTick - count + 1; },
    clear,
    release() { clear(); store = markers = world = props = eyes = null; },
    push(tick, live, tickMarkers, tickEvents, mapProps, eyeExposure) {
      if (tick !== lastTick + 1) clear();
      if (!store) {
        store = createSampleStore(capacity);
        markers = new Array(capacity).fill(NONE);
        world = new Array(capacity).fill(NONE);
        props = new Array(capacity).fill(null);
        eyes = new Float32Array(capacity);
      }
      lastTick = tick;
      store.write(next, live);
      markers[next] = tickMarkers?.length ? tickMarkers.slice() : NONE;
      world[next] = tickEvents?.length ? tickEvents : NONE;
      props[next] = mapProps ?? null;
      eyes[next] = eyeExposure ?? 0;
      next = (next + 1) % capacity;
      if (count < capacity) count++;
    },
    /** For the recorder a clip is copied into: the map props of the tick being copied. */
    readMapProps: () => shownProps ?? NONE,
    /** The exposure the oldest tick was drawn at, for the take it starts (eye-exposure.mjs). */
    readEyeExposure: () => count ? eyes[(next - count + capacity) % capacity] : 0,
    /** Hands every kept tick to `recorder`, oldest first. A tick it refuses is left out. `opening` are more events for the first. */
    copyTo(recorder, opening = NONE) {
      for (let i = 0; i < count; i++) {
        const index = (next - count + i + capacity) % capacity;
        const { pose, combat } = store.read(index);
        shownProps = props[index];
        const events = i === 0 && opening.length ? [...opening, ...world[index]] : world[index];
        try { recorder.capture(pose, markers[index], combat, events); } catch { /* a malformed tick */ }
      }
      shownProps = null;
    },
  };
}
