/**
 * The pose a frame is drawn from, for everything that draws one: live play, the editor's review, still frames, the
 * thumbnail and check pictures, and video export. A pose has two halves, and each is filled in one place:
 *
 *   the moment     what the game or the take holds at that time: createLivePose for the running game (from the same copy
 *                  the recorder stores, live-sample.mjs), sampleReplay for a take (replay.mjs)
 *   the settings   how the player wants it drawn: finishFramePose, with the few differences between the kinds of frame
 *                  in FRAME_KINDS
 *
 * A new visual setting is added to finishFramePose and is then in every picture. Something a take should record is added
 * to live-sample.mjs and replay.mjs.
 */
import { TICK } from './movement.mjs';
import { createSampleStore } from './live-sample.mjs';

const NONE = Object.freeze([]);
const MAX_BOTS = 9;
const BOT_COLUMNS = 6;
const FLASH_SECONDS = 0.065;
const MOVED = [0, 1, 2, 4]; // the plain numbers of a bot row that move: x, y, z and pitch
const STEPPED = ['x', 'y', 'z', 'vx', 'vz', 'eyeY', 'stanceBlend'];

const kind = fields => Object.freeze({ playback: true, review: false, live: false, picture: false, ...fields });
/**
 * What each kind of frame does differently.
 *   playback  a take, or a picture of a map: drawn complete (no occlusion culling, whose answers lag a frame or two; full
 *             view distance), with the editor's own choices for boxes through walls and the hidden viewmodel
 *   live      the running game: the reduced view distance, the route being planned
 *   review    the editor's preview: draws the camera path, and redraws a moving sun's shadow only a few times a second
 *   picture   a map without a player in it: no weapon and nothing carried over from another frame
 */
export const FRAME_KINDS = Object.freeze({
  live: kind({ playback: false, live: true }),
  review: kind({ review: true }),
  export: kind(),
  still: kind(),
  thumbnail: kind({ picture: true }),
});

/**
 * Adds the settings to the moment in `pose` and returns it.
 *
 * `settings`: agentCode, viewmodelFov, viewmodelOffset, viewmodelMotion, viewmodelResponse (or null: Counter-Strike maps
 * only), leftHand, takeViewmodel (the take's own viewmodel and ragdoll, or null), botEsp, reviewBotEsp, reducedDistance,
 * hideViewmodel, motionBlur, routePreview, cameraPathPreview (or null) and utility: the grenades' smoke, fire and flashes
 * (utility-fx.mjs), which are drawn from what is on their timeline at `time`.
 * `staged` is the film's scene (staged-scene.mjs) or null: its actors and cues are put on a playback frame here.
 * `time` is the take time of a playback frame and `cameraTime` its film second, when a film runs on another clock than its take:
 * the camera's blur and the film grain go on through a freeze. In play it is the real clock the frame began at. `cut` says the frame does not follow the last one drawn, so motion blur
 * starts afresh.
 */
export function finishFramePose(pose, frameKind, settings, { time, cameraTime, cut = false } = {}) {
  const { playback, review, live, picture } = FRAME_KINDS[frameKind];
  pose.agentCode ??= settings.agentCode;
  if (settings.viewmodelResponse) Object.assign(pose, settings.viewmodelResponse);
  pose.viewmodelFov = settings.viewmodelFov;
  pose.viewmodelOffset = settings.viewmodelOffset;
  pose.viewmodelMotion = settings.viewmodelMotion;
  pose.leftHand = settings.leftHand;
  if (playback && settings.takeViewmodel) Object.assign(pose, settings.takeViewmodel);
  pose.playback = playback;
  pose.botEsp = !picture && Boolean(playback ? settings.reviewBotEsp : settings.botEsp);
  pose.reducedDistance = live && settings.reducedDistance;
  pose.throttleSunShadow = review;
  pose.hideViewmodel = picture || (playback && settings.hideViewmodel);
  pose.motionBlur = picture ? 0 : settings.motionBlur;
  pose.motionBlurReset = picture || cut;
  pose.routePreview = (live && settings.routePreview) || undefined;
  pose.cameraPathPreview = (review && settings.cameraPathPreview) || undefined;
  pose.utility = (!picture && settings.utility) || undefined;
  pose.utilityTime = time ?? 0;
  // How bright a CS:GO map is for the camera drawn through (eye-exposure.mjs); setFrameCamera asks once it is known.
  pose.eyes = (playback && !picture && settings.eyes) || undefined;
  if (picture) {
    pose.health = 100;
    pose.weapon = 0;
  } else if (live) {
    // The real clock: the game's own time stands still or jumps on a frame that took long, while the mouse turned on.
    if (cameraTime !== undefined) pose.cameraTime = cameraTime;
  } else if (playback) {
    pose.replayTime = time;
    // What the look's effects go by: the take and its kills (look-cues.mjs), and the editor's focus overlay.
    pose.takeFx = settings.takeFx ?? undefined;
    if (review && settings.focusAid) pose.focusAid = settings.focusAid;
    if (cameraTime !== undefined) pose.cameraTime = cameraTime;
    // A take that recorded no map props shows them as the map has them, not as the running game left them.
    pose.mapProps ??= NONE;
    // The film's actors and what goes off in it (staged-scene.mjs).
    settings.staged?.frame(pose, time);
  }
  return pose;
}

/** Points the pose through the editor's camera for its time (replayEditor.cameraFor) and returns the camera mode to draw. */
export function setFrameCamera(pose, choice) {
  const { mode, override } = choice;
  pose.cameraOverride = override;
  if (pose.eyes) pose.eyeExposure = pose.eyes.exposure(pose, choice);
  return mode;
}

/**
 * Builds the moment of the running game a frame shows. The game steps 128 times a second and frames fall between steps,
 * so the pose is `alpha` of the way from the state `remember` kept before the last step to the state now.
 */
export function createLivePose() {
  const store = createSampleStore(1);
  const before = { x: 0, y: 0, z: 0, vx: 0, vz: 0, eyeY: 0, stanceBlend: 0, csBobSpeed: 0, csBobTime: 0, bobBlend: 0, lowerBlend: 0,
    bobPhase: 0, airY: 0, swayX: 0, swayY: 0, botCount: 0, bots: new Float64Array(MAX_BOTS * BOT_COLUMNS) };
  const velocities = [], pairs = Array.from({ length: MAX_BOTS }, () => [0, 0]);
  const swayMix = [0, 0];

  /**
   * Keeps the state a step starts from and returns it: the `previous` of the next build. Bots are only needed for the
   * last step before a frame. It is the same object every time.
   */
  function remember({ player, crouchView, loadout, sway }, viewmodel, withBots) {
    before.x = player.x + (crouchView.wallCorrectionX ?? 0);
    before.y = player.y;
    before.z = player.z + (crouchView.wallCorrectionZ ?? 0);
    before.vx = player.vx;
    before.vz = player.vz;
    before.eyeY = crouchView.eyeY;
    before.stanceBlend = crouchView.stanceBlend;
    before.csBobSpeed = viewmodel.csBobSpeed;
    before.csBobTime = viewmodel.csBobTime;
    before.bobBlend = viewmodel.bobBlend;
    before.lowerBlend = viewmodel.lowerBlend;
    before.bobPhase = viewmodel.bobPhase;
    before.airY = viewmodel.airY;
    before.swayX = sway[0];
    before.swayY = sway[1];
    before.botCount = withBots ? Math.min(loadout.bots.length, MAX_BOTS) : 0;
    for (let i = 0; i < before.botCount; i++) {
      const bot = loadout.bots[i], at = i * BOT_COLUMNS;
      before.bots[at] = bot.x; before.bots[at + 1] = bot.y; before.bots[at + 2] = bot.z;
      before.bots[at + 3] = bot.yaw; before.bots[at + 4] = bot.pitch; before.bots[at + 5] = bot.health;
    }
    return before;
  }

  /** Moves the bot rows back between the two steps, after taking their exact velocities from the whole step. */
  function moveBots(pose, previous, alpha) {
    const rows = pose.bots, was = previous.bots;
    // World metres per second for the view's live gait, null for a dead bot.
    velocities.length = rows.length;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i], at = i * BOT_COLUMNS;
      const lived = i < previous.botCount && was[at + 5] > 0 && row[5] > 0;
      velocities[i] = lived ? pairs[i] : null;
      if (!lived) continue;
      pairs[i][0] = (row[0] - was[at]) / TICK;
      pairs[i][1] = (row[2] - was[at + 2]) / TICK;
      if (alpha >= 1) continue;
      for (const column of MOVED) row[column] = was[at + column] + (row[column] - was[at + column]) * alpha;
      const turn = row[3] - was[at + 3];
      row[3] = was[at + 3] + Math.atan2(Math.sin(turn), Math.cos(turn)) * alpha;
    }
    pose.botVelocities = velocities;
  }

  /**
   * Fills `pose`, a new copy of the player with the camera's recoil on it, with the rest of the moment and returns it.
   * `live` is the game's state as live-sample.mjs lists it. `moment`: previous (what `remember` returned, or null after a
   * cut), alpha, running, renderTime (seconds), the times shotAt, reloadAt, equipAt, inspectAt and deathAt,
   * secondaryShot, viewmodel (its motion state), cooking, cookAge, anim, tracers and impacts (their `seconds` become an
   * `age`, in place) and shots (a shot-log.mjs list).
   */
  function build(pose, live, moment) {
    const { previous, renderTime, viewmodel, running } = moment;
    const { crouchView, sway } = live;
    const between = previous && moment.alpha < 1;
    const alpha = between ? moment.alpha : 1;
    const mix = (from, to) => between ? from + (to - from) * alpha : to;
    pose.x += crouchView.wallCorrectionX ?? 0;
    pose.z += crouchView.wallCorrectionZ ?? 0;
    if (between) {
      for (const key of STEPPED) pose[key] = mix(previous[key], pose[key]);
    }
    const { combat } = store.take(live);
    for (const key in combat) if (combat[key] !== undefined) pose[key] = combat[key];

    pose.fireAge = renderTime - moment.shotAt;
    pose.shot = pose.fireAge <= FLASH_SECONDS;
    pose.secondaryShot = moment.secondaryShot;
    pose.reloadAge = renderTime - moment.reloadAt;
    pose.equipAge = renderTime - moment.equipAt;
    pose.inspectAge = renderTime - moment.inspectAt;
    pose.deathAge = renderTime - moment.deathAt;
    if (Number.isFinite(moment.deathAt)) pose.deathCrouched = Boolean(live.player.crouched);
    // While a paused overlay freezes simulation time the view's weapon-switch transition cannot advance, so a newly
    // equipped armory weapon would stay hidden behind the buy menu. Finish the transition instead of leaving the
    // incoming rig parked in its lowered (invisible) phase.
    pose.equipInterrupted = !running;
    pose.cooking = moment.cooking;
    if (moment.cooking) pose.cookAge = moment.cookAge;
    if (moment.anim) pose.anim = moment.anim;
    pose.tracers = aged(moment.tracers, renderTime);
    pose.impacts = aged(moment.impacts, renderTime);
    pose.shots = moment.shots?.view(renderTime);

    pose.csTurn = live.csTurn ?? undefined;
    pose.csBobSpeed = mix(previous?.csBobSpeed, viewmodel.csBobSpeed);
    pose.csBobTime = mix(previous?.csBobTime, viewmodel.csBobTime);
    pose.bobBlend = mix(previous?.bobBlend, viewmodel.bobBlend);
    pose.lowerBlend = mix(previous?.lowerBlend, viewmodel.lowerBlend);
    // Counter-Strike has no jump or landing motion on the viewmodel.
    pose.airY = live.csTurn ? 0 : mix(previous?.airY, viewmodel.airY);
    pose.bobPhase = between
      ? previous.bobPhase + ((viewmodel.bobPhase - previous.bobPhase + Math.PI * 3) % (Math.PI * 2) - Math.PI) * alpha
      : viewmodel.bobPhase;
    if (between) {
      swayMix[0] = mix(previous.swayX, sway[0]);
      swayMix[1] = mix(previous.swayY, sway[1]);
    }
    pose.sway = between ? swayMix : sway;
    if (previous?.botCount && pose.bots) moveBots(pose, previous, running ? alpha : 1);
    return pose;
  }

  return { remember, build };
}

// Live tracers and impacts are drawn as they are kept, aged in place, instead of copying up to MAX_IMPACTS of them every frame.
function aged(entries, renderTime) {
  if (!entries.length) return NONE;
  for (const entry of entries) entry.age = renderTime - entry.seconds;
  return entries;
}
