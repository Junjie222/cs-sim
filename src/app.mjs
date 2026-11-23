import { createLocalWorld, createLocalWorldFromModel, loadEmbeddedGlb, loadHavenEmissive, loadHavenFog, loadHavenSky, loadHavenSourceColors, loadHavenSun, loadHavenTerrainTexture, MAX_LOCAL_SCENE_GLB_BYTES, MAX_LOCAL_SCENE_TEXT_BYTES, parseLocalScene } from './local-scene.mjs';
import { openLocalLibrary } from './local-library.mjs';
import { loadLocalWeapon } from './local-weapon.mjs';
import { resolveHavenPack } from './haven-pack.mjs';
import { deriveMeshCollision } from './mesh-collision.mjs';
import { loadDirectorWeapon, resolveDirectorWeaponFiles } from './director-weapons.mjs';
import { STAND_HEIGHT, TICK, TICK_RATE, createPlayer, standingPosition, stepPlayer, toggleNoclip } from './movement.mjs';
import { loadMovementBindings, mouseButtonInput, movementActionForInput, movementKeyLabel, movementKeyPressed, rebindMovementKey, wheelInput } from './movement-bindings.mjs';
import { createMatch, createPracticeRange, equipWeapon, FIREFLY_SLOT, KESTREL_SLOT, MAX_PRACTICE_BOTS, matchSnapshot, OPERATOR_SLOT, placePracticeBot, resetRound, shotAim, stepMatch, stepPracticeRange, tracePracticeShot, usesScope, WEAPONS, weaponReadySeconds } from './match.mjs';
import { createRecorder, replayDuration, sampleReplay, TRACER_SECONDS } from './replay.mjs';
import { aimWithRecoil, createRecoil, stepRecoil } from './recoil.mjs';
import { createFrameLog } from './frame-log.mjs';
import { createMouseLook, lockMouse } from './mouse-look.mjs';
import { createCrouchView, stepCrouchView } from './crouch-view.mjs';
import { createRenderer, createView, findWeaponClip } from './view.mjs';
import { renderVideo } from './video.mjs';
import { buildDirectorProject, describeDirectorProject } from './director.mjs';
import { createViewmodelState, DEFAULT_VIEWMODEL_MOTION, resetViewmodelState, stepViewmodelState } from './viewmodel-motion.mjs';
import prepared from './prepared-catalog.cjs';

const $ = id => document.getElementById(id);
const elements = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const stage = elements.stage;
const inputKeys = new Set();
const inputPulses = new Set();
const capturedMouseButtons = new Set();
const scenes = new Map();
const [haven] = prepared.maps;
const HAVEN_ID = haven.id;
const availableMapIds = new Set([HAVEN_ID]);
let localLibrary;
const maps = new Map();
const localWeapons = new Map();
const requiredSlots = [0, 1];
const frameLog = createFrameLog();
const mouseLook = createMouseLook();
const eventNames = { jump: 'Jump', bhop: 'Bunny hop', jumpbug: 'Jumpbug', edgebug: 'Edgebug' };

let stored = {};
try { stored = JSON.parse(localStorage.getItem('settings') ?? '{}') ?? {}; } catch { /* Restore defaults. */ }
let bindings = loadMovementBindings(stored);
$('auto-hop').checked = stored.autoHop ?? true;
elements.sensitivity.value = stored.sensitivity ?? '1';
$('mouse-smoothing').checked = stored.mouseSmoothing !== false;
$('raw-mouse').checked = stored.rawMouse !== false;
$('pixel-surf-mode').value = stored.pixelSurfMode === 'creative' ? 'creative' : 'realistic';
$('render-scale').value = ['0.5', '0.65', '0.85', '1'].includes(stored.renderScale) ? stored.renderScale : '0.85';
$('viewmodel-fov').value = Number.isFinite(stored.viewmodelFov) ? stored.viewmodelFov : 54;
$('show-fps').checked = stored.showFps !== false;
$('reduced-distance').checked = stored.reducedDistance === true;
const viewmodelControls = ['x', 'y', 'z'].map(axis => $(`viewmodel-${axis}`));
const viewmodelOffset = viewmodelControls.map((control, axis) => {
  const value = stored.viewmodelOffset?.[axis];
  control.value = Number.isFinite(value) ? value : 0;
  return control.valueAsNumber;
});
const motionControls = ['cl_bobamt_lat', 'cl_bobamt_vert', 'cl_bobcycle', 'cl_wpn_sway_scale'].map($);
const viewmodelMotion = motionControls.map((control, index) => {
  const value = stored.viewmodelMotion?.[index];
  control.value = Number.isFinite(value) ? value : DEFAULT_VIEWMODEL_MOTION[index];
  return control.valueAsNumber;
});
const viewmodelState = createViewmodelState();
const sway = viewmodelState.sway;
let previousPose = null;
const weaponAvailable = slot => slot === KESTREL_SLOT || localWeapons.has(slot);
$('live-bot-fire').checked = stored.liveBotFire === true;

let map = null;
let checkpoint = null;
let player = null;
let crouchView = null;
let match = null;
let mode = 'practice';
let atMenu = true;
let overlay = null;
let practiceLoadout = null;
const savedSlot = (slot, fallback) => Number.isInteger(slot) && WEAPONS[slot] ? slot : fallback;
let practiceWeapon = savedSlot(stored.practiceWeapon, 0);
let practicePrimary = savedSlot(stored.practicePrimary, 0);
let practiceSidearm = savedSlot(stored.practiceSidearm, 1);
let replay = null;
let recorder = null;
let recordedTicks = 0;
let reviewing = false;
let reviewDetails = false;
let playing = false;
let time = 0;
let trimIn = 0;
let trimOut = 0;
let accumulator = 0;
let simulated = 0;
let jumpPulse = false;
let noclipPulse = false;
let fire = false;
let firePulse = false;
let secondaryAttack = false;
let scopeRequested = false;
let scopeLevel = 0;
let attackBeforeSwitch = false;
let reload = false;
let inspectRequested = false;
let weapon;
let binding = null;
let videoJob = null;
let busy = false;
let restoringLibrary = true;
let startupError = '';
let lastEventUntil = 0;
let shotAt = -Infinity;
let secondaryShot = false;
const recentTracers = [];
let reloadAt = -Infinity;
let equipAt = 0;
let weaponReadyAt = 0;
let deathAt = Infinity;
let inspectAt = -Infinity;
let inspectQueuedUntil = -Infinity;
let recoil = createRecoil();
let directorBase = null;
let resized = true;
let needsDraw = true;

function tell(message = '') {
  for (const id of ['status', 'live-status', 'take-status']) $(id).textContent = message;
}
function spawnPlayer(point) {
  const state = createPlayer(point);
  state.grounded = true;
  return state;
}
function gameplayPose() {
  return { ...aimWithRecoil(player, recoil), eyeY: crouchView.eyeY, stanceBlend: crouchView.stanceBlend, scopeLevel };
}
const zoomSensitivity = () => 1 / (WEAPONS[(match ?? practiceLoadout).weapon].zoom?.[scopeLevel - 1] ?? 1);
function clock(seconds) {
  const cs = Math.floor(Math.max(seconds, 0) * 100 + 1e-6);
  return `${String(Math.floor(cs / 6000)).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}
function saveSettings() {
  try {
    localStorage.setItem('settings', JSON.stringify({
      ...bindings, autoHop: $('auto-hop').checked, sensitivity: elements.sensitivity.value, renderScale: $('render-scale').value,
      mouseSmoothing: $('mouse-smoothing').checked, rawMouse: $('raw-mouse').checked, pixelSurfMode: $('pixel-surf-mode').value,
      viewmodelFov: Number($('viewmodel-fov').value), viewmodelOffset, viewmodelMotion, liveBotFire: $('live-bot-fire').checked, showFps: $('show-fps').checked,
      reducedDistance: $('reduced-distance').checked, practiceWeapon, practicePrimary, practiceSidearm,
    }));
  } catch { /* Settings work for this session. */ }
}

let renderer;
let graphicsRenderer = 'unreported';
try {
  renderer = createRenderer(elements.arena);
  renderer.info.autoReset = false;
  const gl = renderer.getContext();
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  if (debug) graphicsRenderer = `WebGL: ${gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)}`;
}
catch (error) {
  tell(`WebGL 2 could not start. ${error.message}`);
  elements.engage.disabled = true;
  throw error;
}

function viewFor(course) {
  return scenes.get(course.id);
}

function missingHavenAssets() {
  const missing = maps.has(HAVEN_ID) ? [] : ['Haven scene'];
  for (const slot of requiredSlots) if (!localWeapons.has(slot)) missing.push(`${WEAPONS[slot].name} model`);
  return missing;
}

async function restoreLocalLibrary(library) {
  if (!library) return;
  try {
    const entry = await library.getScene(HAVEN_ID);
    if (entry) {
      const { course, scene } = await prepareMap(haven, entry.manifest, entry.model, entry);
      installLocalScene(course, scene);
    }
  } catch { /* A stale cached map cannot prevent loading the weapons. */ }
  const weapons = await library.listWeapons().catch(() => []);
  for (const entry of weapons) {
    try { localWeapons.set(entry.slot, await loadWeaponRecord(entry)); }
    catch { /* An unreadable cached weapon must not replace a usable model. */ }
  }
}

function installLocalScene(course, scene) {
  scenes.set(course.id, createView(scene, course, { localWeapons }));
  maps.set(course.id, course);
}

async function prepareMap(definition, manifest, model, { terrainBase: terrainImage, sourceColors, skyModel, skyTexture, fogFile, emissiveManifest, emissiveMasks, sunFile }) {
  if (model.size > MAX_LOCAL_SCENE_GLB_BYTES) throw new Error('The map GLB must fit within 256 MiB.');
  const terrainBase = terrainImage ? await loadHavenTerrainTexture(terrainImage).catch(() => undefined) : undefined;
  const multiDraw = renderer.extensions.has('WEBGL_multi_draw');
  const sky = await loadHavenSky(skyModel, skyTexture).catch(() => undefined);
  const fog = await loadHavenFog(fogFile, definition.code).catch(() => undefined);
  const emissive = await loadHavenEmissive(emissiveManifest, emissiveMasks).catch(() => undefined);
  const sun = await loadHavenSun(sunFile, definition.code).catch(() => undefined);
  const options = { terrainBase, sourceColors, multiDraw, sky, fog, emissive, sun };
  if (manifest) {
    const course = parseLocalScene(manifest);
    if (course.id !== definition.id) throw new Error('The scene metadata belongs to a different map.');
    return { course, scene: await createLocalWorld(course, await model.arrayBuffer(), options) };
  }
  const { scene: geometry } = await loadEmbeddedGlb(await model.arrayBuffer());
  const course = { id: definition.id, name: definition.name, palette: { sky: '#96afc5' }, ...deriveMeshCollision(geometry) };
  return { course, scene: createLocalWorldFromModel(course, geometry, { ...options, castShadows: false }) };
}

async function loadWeaponRecord(entry) {
  const asset = entry.kind === 'director' ? await loadDirectorWeapon(entry) : await loadLocalWeapon(await entry.model.arrayBuffer());
  const animations = asset.firstPerson?.animations ?? asset.animations;
  asset.reloadSeconds = findWeaponClip(animations, 'reload')?.duration;
  if (entry.slot === FIREFLY_SLOT && entry.kind === 'director') asset.displayName = entry.filename;
  return asset;
}

const weaponName = slot => localWeapons.get(slot)?.displayName ?? WEAPONS[slot].name;

function resetInputs() {
  inputKeys.clear();
  inputPulses.clear();
  mouseLook.reset();
  resetViewmodelState(viewmodelState, player?.grounded ?? true);
  previousPose = null;
  scopeLevel = 0;
  scopeRequested = noclipPulse = jumpPulse = fire = firePulse = secondaryAttack = attackBeforeSwitch = reload = inspectRequested = false;
  weapon = undefined;
  accumulator = 0;
  inspectQueuedUntil = -Infinity;
}

function lock() {
  overlay = null;
  refresh();
  lockMouse(elements.arena, $('raw-mouse').checked).catch(() => {
    if (atMenu || reviewing) return;
    overlay = 'settings';
    tell('Mouse capture is unavailable. Click Resume to try again.');
    refresh();
  });
}
function unlock() { if (document.pointerLockElement) document.exitPointerLock(); resetInputs(); }
function active() { return document.pointerLockElement === elements.arena && !atMenu && !reviewing && !overlay; }

function startSession(course) {
  atMenu = false;
  reviewing = playing = false;
  mode = 'practice';
  overlay = 'settings';
  simulated = lastEventUntil = 0;
  tell();
  selectMap(course);
}

function goMenu() {
  if (busy) return;
  if (recorder) { record(); return; }
  atMenu = true;
  reviewing = playing = false;
  replay = null;
  overlay = null;
  unlock();
  tell();
  refresh();
}

function openBuy() {
  if (match && (match.health <= 0 || match.phase !== 'playing')) return;
  overlay = 'buy';
  unlock();
  refresh();
}

function restorePracticeLoadout(placed = []) {
  const loadout = createPracticeRange(map);
  if (weaponAvailable(practicePrimary) && WEAPONS[practicePrimary].category !== 'Pistol' && !WEAPONS[practicePrimary].melee) {
    equipWeapon(loadout, practicePrimary);
  }
  if (localWeapons.has(practiceSidearm) && WEAPONS[practiceSidearm].category === 'Pistol') equipWeapon(loadout, practiceSidearm);
  equipWeapon(loadout, weaponAvailable(practiceWeapon) ? practiceWeapon : loadout.primaryWeapon);
  for (const { x, y, z, yaw } of placed) placePracticeBot(loadout, { x, y, z, yaw });
  return loadout;
}

function rememberPracticeWeapon(slot) {
  if (mode !== 'practice' || slot === practiceWeapon) return;
  if (WEAPONS[slot].category === 'Pistol') practiceSidearm = slot;
  else if (!WEAPONS[slot].melee) practicePrimary = slot;
  practiceWeapon = slot;
  saveSettings();
}

function selectMap(course, waypoint = course.checkpoints[0], placed) {
  map = course;
  checkpoint = waypoint;
  if (!map.matchSpawns && mode === 'match') mode = 'practice';
  player = spawnPlayer(mode === 'match' ? map.spawn : checkpoint);
  crouchView = createCrouchView(player);
  resetViewmodelState(viewmodelState, player.grounded);
  previousPose = null;
  practiceLoadout = mode === 'practice' ? restorePracticeLoadout(placed) : null;
  match = mode === 'match' ? createMatch(map) : null;
  shotAt = reloadAt = -Infinity;
  secondaryShot = false;
  scopeLevel = 0;
  deathAt = Infinity;
  recentTracers.length = 0;
  equipAt = simulated;
  weaponReadyAt = simulated + weaponReadySeconds((match ?? practiceLoadout).weapon);
  inspectAt = -Infinity;
  inspectQueuedUntil = -Infinity;
  recoil = createRecoil();
  refresh();
}

function markerLimit(events) {
  const byPosition = new Map();
  const duration = replayDuration(replay);
  for (const event of events) {
    const bucket = Math.round(600 * event.tick / replay.tickRate / duration);
    if (!byPosition.has(bucket) || event.type !== 'jump') byPosition.set(bucket, event);
  }
  return [...byPosition.values()];
}

function updateTimeline() {
  const duration = replay ? replayDuration(replay) : 0;
  elements.clock.textContent = `${clock(time)} / ${clock(duration)}`;
  elements.seek.value = Math.min(time, duration);
  elements.play.textContent = playing ? 'Ⅱ Pause' : '▶ Play';
  $('trim-label').textContent = reviewing ? `Export range ${clock(trimIn)} to ${clock(trimOut)}` : 'Record or open a take to scrub and export it.';
}

function refresh() {
  needsDraw = true;
  const available = reviewing && Boolean(replay) && !busy;
  const settingsOpen = !atMenu && !reviewing && overlay === 'settings';
  if (!settingsOpen && binding) {
    binding = null;
    $('binding-status').textContent = 'Select a binding to change it.';
  }
  document.body.className = atMenu ? 'screen-menu' : reviewing ? (reviewDetails ? 'screen-review' : 'screen-handoff') : 'screen-live';
  elements['take-ready'].hidden = !reviewing || reviewDetails;
  elements['stage-map'].textContent = map?.name ?? 'Haven';
  elements['stage-mode'].textContent = reviewing ? 'Replay view' : mode === 'match' ? '5v5 elimination' : 'Practice view';
  $('pause-heading').textContent = `Settings · ${map?.name ?? 'Haven'}`;
  elements.pause.hidden = !settingsOpen;
  elements.buy.hidden = atMenu || reviewing || overlay !== 'buy';
  elements.engage.disabled = busy || reviewing;
  elements['rec-live'].hidden = !recorder;
  elements.record.disabled = busy || reviewing || atMenu;
  elements.record.replaceChildren(document.createElement('i'), document.createTextNode(recorder ? ' Stop take ' : ' Record take '), document.createElement('kbd'));
  elements.record.firstElementChild.className = 'rec-dot';
  elements.record.lastElementChild.textContent = 'F9';
  for (const id of ['seek', 'play', 'camera', 'rate', 'mark-in', 'mark-out', 'live', 'save', 'director',
    'video', 'review-save', 'review-director', 'review-take', 'resume-take']) $(id).disabled = !available;
  $('review-menu').disabled = $('return-menu').disabled = busy;
  const missing = missingHavenAssets();
  $('play-haven').disabled = busy || restoringLibrary || missing.length > 0;
  $('map-choice').disabled = busy || restoringLibrary;
  $('haven-status').textContent = restoringLibrary ? 'Loading practice maps…' : startupError;
  $('haven-status').hidden = !restoringLibrary && !startupError;
  $('save-fps-log').disabled = busy || !frameLog.latest();
  elements.practice.disabled = busy || reviewing || Boolean(recorder);
  elements.match.disabled = elements.practice.disabled || !map?.matchSpawns;
  elements.practice.setAttribute('aria-pressed', String(mode === 'practice'));
  elements.match.setAttribute('aria-pressed', String(mode === 'match'));
  elements.reset.disabled = busy || reviewing || Boolean(recorder);
  elements.reset.textContent = mode === 'match' ? 'Restart round' : 'Reset position';
  elements.routes.hidden = mode === 'match';
  $('practice-bots').hidden = mode !== 'practice';
  const botCount = practiceLoadout?.bots.length ?? 0;
  $('bot-count').textContent = `${botCount} / ${MAX_PRACTICE_BOTS}`;
  $('place-bot').disabled = !practiceLoadout || practiceLoadout.health <= 0 || Boolean(recorder) || botCount >= MAX_PRACTICE_BOTS;
  $('clear-bots').disabled = !botCount || Boolean(recorder);
  elements.checkpoints.disabled = busy || reviewing || Boolean(recorder);
  elements['settings-buy'].disabled = !map || Boolean(match && (match.health <= 0 || match.phase !== 'playing'));
  if (overlay === 'buy') {
    const loadout = match ?? practiceLoadout;
    elements['buy-round'].textContent = match ? `${map.name} · Round ${match.round}` : `${map.name} · Practice`;
    $('buy-done').textContent = match ? 'Play round' : 'Resume';
    elements.weapons.replaceChildren(...[...localWeapons.keys(), KESTREL_SLOT].sort((a, b) => a - b).map(index => {
      const item = WEAPONS[index];
      const button = document.createElement('button');
      const category = document.createElement('small');
      button.type = 'button';
      category.textContent = index === KESTREL_SLOT ? 'Sniper · Bolt-action' : `${item.category} · Local model`;
      button.append(document.createTextNode(weaponName(index)), category);
      button.setAttribute('aria-pressed', String(index === loadout.weapon));
      button.onclick = () => {
        const priorWeapon = loadout.weapon;
        if (equipWeapon(loadout, index)) {
          if (loadout.weapon !== priorWeapon) {
            rememberPracticeWeapon(loadout.weapon);
            shotAt = reloadAt = -Infinity;
            secondaryShot = false;
            equipAt = simulated;
            weaponReadyAt = simulated + weaponReadySeconds(loadout.weapon);
            inspectAt = -Infinity;
            recoil = createRecoil(loadout.weapon);
          }
          refresh();
        }
      };
      return button;
    }));
  }
  elements.checkpoints.replaceChildren(...(map?.checkpoints ?? []).map(point => new Option(point.name, point.id)));
  elements.checkpoints.value = checkpoint?.id ?? '';
  elements['route-info'].textContent = checkpoint?.description ?? '';
  elements['sensitivity-value'].textContent = Number(elements.sensitivity.value).toFixed(2);
  for (const [action, code] of Object.entries(bindings)) {
    const button = $(`${action}-bind`);
    button.textContent = binding === action ? 'Waiting…' : movementKeyLabel(code);
    button.setAttribute('aria-pressed', String(binding === action));
  }
  updateTimeline();
}

function openReplay(take) {
  atMenu = false;
  overlay = null;
  replay = take;
  reviewing = true;
  reviewDetails = false;
  unlock();
  playing = false;
  trimIn = time = 0;
  trimOut = replayDuration(take);
  if (trimOut <= 0) throw new Error('The take needs at least two frames.');
  map = maps.get(take.mapId);
  checkpoint = map.checkpoints.find(point => point.id === take.checkpointId) ?? map.checkpoints[0];
  elements['take-summary'].textContent = `${map.name} · ${clock(trimOut)}`;
  elements.seek.max = String(trimOut);
  elements.markers.replaceChildren(...markerLimit(replay.events).map(event => {
    const mark = document.createElement('i');
    mark.className = `marker ${event.type}`;
    mark.style.left = `${100 * event.tick / replay.tickRate / trimOut}%`;
    mark.title = eventNames[event.type];
    return mark;
  }));
  refresh();
  elements.director.focus();
}

function combatSnapshot(equip = false, inspect = false, tracer) {
  const loadout = match ?? practiceLoadout;
  return {
    ...(loadout.bots.length > 0 && { bots: matchSnapshot(loadout) }),
    ...(practiceLoadout?.bots.length > 0 && { practiceBots: true }),
    ...(sway.some(Boolean) && { sway }), health: loadout.health,
    weapon: loadout.weapon, shot: Boolean(loadout.shot), reloading: loadout.reloading,
    ...(equip && { equip }), ...(inspect && { inspect }), ...(scopeLevel > 0 && { scoped: true }),
    ...(scopeLevel === 2 && { scopeLevel }),
    ...(loadout.shotSecondary && { secondaryShot: true }), ...(tracer && { tracer }),
  };
}

function shotTracer({ from, to, impact }, yaw) {
  const distance = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  const forward = distance > 0 ? Math.min(0.55 / distance, 0.5) : 0;
  const offset = Math.min(1, distance / 1.5);
  return {
    start: [from[0] + (to[0] - from[0]) * forward + Math.cos(yaw) * 0.18 * offset,
      from[1] + (to[1] - from[1]) * forward - 0.14 * offset,
      from[2] + (to[2] - from[2]) * forward - Math.sin(yaw) * 0.18 * offset],
    end: to, impact,
  };
}

function record() {
  if (atMenu || reviewing || busy) return;
  if (recorder) {
    const take = recorder.finish();
    recorder = null;
    if (!take || replayDuration(take) <= 0) { tell('Enter the sandbox and move before stopping the take.'); refresh(); return; }
    tell();
    openReplay(take);
    return;
  }
  recorder = createRecorder({ mapId: map.id, checkpointId: checkpoint.id, tickRate: TICK_RATE });
  recordedTicks = 0;
  elements['rec-time'].textContent = clock(0);
  recorder.capture(gameplayPose(), [], combatSnapshot());
  tell();
  refresh();
  if (!active()) lock();
}

function resetPosition() {
  if (match) { resetRound(match); player = spawnPlayer(map.spawn); }
  else { practiceLoadout = restorePracticeLoadout(practiceLoadout.bots); player = spawnPlayer(checkpoint); }
  shotAt = reloadAt = -Infinity;
  secondaryShot = false;
  scopeLevel = 0;
  deathAt = Infinity;
  recentTracers.length = 0;
  equipAt = simulated;
  weaponReadyAt = simulated + weaponReadySeconds((match ?? practiceLoadout).weapon);
  inspectAt = -Infinity;
  inspectQueuedUntil = -Infinity;
  recoil = createRecoil();
  crouchView = createCrouchView(player);
  resetViewmodelState(viewmodelState, player.grounded);
  previousPose = null;
  needsDraw = true;
}

function advance() {
  const pressed = action => movementKeyPressed(inputKeys, bindings[action], inputPulses);
  const axis = (positive, negative) => Number(pressed(positive)) - Number(pressed(negative));
  const edgebugAssist = pressed('edgebug');
  const travel = Math.hypot(player.vx, player.vz) * TICK;
  const verticalTravel = Math.abs(player.vy) * TICK;
  const solids = map.nearbySolids?.(player.x, player.z, 0.8 + travel,
    player.y - 2.5 - verticalTravel, player.y + STAND_HEIGHT + 1.3 + verticalTravel) ?? map.solids;
  const loadout = match ?? practiceLoadout;
  const canMove = loadout.health > 0 && (!match || match.phase === 'playing');
  if (noclipPulse && canMove) {
    toggleNoclip(player, solids);
    crouchView = createCrouchView(player);
  }
  const events = canMove ? stepPlayer(player, {
    forward: axis('forward', 'backward'), strafe: axis('right', 'left'), yaw: player.yaw, pitch: player.pitch,
    jump: jumpPulse || pressed('jump'), crouch: pressed('crouch'),
    jumpbugAssist: pressed('jumpbug'), edgebugAssist, pixelSurf: pressed('pixelSurf'),
    pixelSurfMode: $('pixel-surf-mode').value,
  }, solids, { autoHop: $('auto-hop').checked }) : [];
  stepCrouchView(crouchView, player, solids);

  const priorWeapon = loadout.weapon;
  // Give a click that arrived before a swap this tick to the outgoing weapon.
  const deferSwitch = attackBeforeSwitch && weapon !== undefined && weapon !== priorWeapon;
  const requestedWeapon = deferSwitch ? undefined : weapon;
  const target = requestedWeapon ?? priorWeapon;
  const reloadDuration = localWeapons.get(target)?.reloadSeconds;
  const supportsInspect = weaponAvailable(target);
  const ready = target === priorWeapon;
  const drawn = ready && simulated >= weaponReadyAt;
  if (drawn && canMove && usesScope(target) && scopeRequested && !loadout.reloading) {
    scopeLevel = (scopeLevel + 1) % (WEAPONS[target].zoom.length + 1);
  }
  const input = { fire: drawn && (fire || firePulse), firePressed: drawn && firePulse, secondaryAttack: drawn && secondaryAttack,
    reload: drawn && reload, weapon: requestedWeapon, canAttack: drawn, reloadSeconds: reloadDuration };
  const aim = gameplayPose();
  if (input.firePressed) mouseLook.preview(aim, elements.sensitivity.valueAsNumber * zoomSensitivity(), false);
  if (match) stepMatch(match, aim, input);
  else stepPracticeRange(practiceLoadout, aim, input, Boolean(recorder) || $('live-bot-fire').checked);
  if (canMove && loadout.health <= 0) {
    deathAt = simulated + TICK;
    player.vx = player.vy = player.vz = 0;
    mouseLook.reset();
  }
  const equipped = loadout.weapon !== priorWeapon;
  if (equipped) {
    rememberPracticeWeapon(loadout.weapon);
    shotAt = reloadAt = -Infinity;
    secondaryShot = false;
    scopeLevel = 0;
    equipAt = simulated + TICK;
    weaponReadyAt = equipAt + weaponReadySeconds(loadout.weapon);
  }
  let tracer;
  if (loadout.shot) {
    shotAt = simulated + TICK;
    equipAt = -Infinity;
    secondaryShot = Boolean(loadout.shotSecondary);
    const usedWeapon = WEAPONS[loadout.weapon];
    if (!usedWeapon.melee) {
      const shot = match?.shot ?? practiceLoadout?.shotTrace ?? tracePracticeShot(map, shotAim(aim, loadout), usedWeapon.range);
      tracer = shotTracer(shot, aim.yaw);
      recentTracers.push({ tracer, seconds: shotAt });
    }
  }
  if ((loadout.shot && WEAPONS[loadout.weapon].unzoomOnShot) || loadout.reloading || !canMove || loadout.health <= 0) scopeLevel = 0;
  if (scopeLevel) {
    inspectAt = -Infinity;
    equipAt = -Infinity;
  }
  stepRecoil(recoil, loadout.weapon, Boolean(loadout.shot));
  if (equipped || loadout.shot || input.reload) inspectQueuedUntil = -Infinity;
  if (inspectRequested && !loadout.shot && !input.reload) inspectQueuedUntil = simulated + 0.35;
  const interruptInspect = equipped || loadout.reloading || loadout.shot;
  const inspected = !scopeLevel && !interruptInspect && ready && supportsInspect && simulated <= inspectQueuedUntil;
  if (interruptInspect) inspectAt = -Infinity;
  if (inspected) {
    inspectAt = simulated + TICK;
    equipAt = -Infinity;
    inspectQueuedUntil = -Infinity;
  }
  if (!loadout.reloading) reloadAt = -Infinity;
  else if (!Number.isFinite(reloadAt)) reloadAt = simulated + TICK;
  scopeRequested = noclipPulse = jumpPulse = firePulse = secondaryAttack = attackBeforeSwitch = reload = inspectRequested = false;
  inputPulses.clear();
  if (!deferSwitch) weapon = undefined;
  simulated += TICK;
  while (recentTracers.length && simulated - recentTracers[0].seconds >= TRACER_SECONDS) recentTracers.shift();
  if (events.some(event => event !== 'jump')) {
    elements['move-event'].textContent = events.filter(event => event !== 'jump').map(event => eventNames[event]).join(' · ');
    lastEventUntil = simulated + 1.25;
  }
  if (loadout.health > 0 && !player.noclipOrigin && player.y < map.spawn.y - 45) {
    player = spawnPlayer(mode === 'match' ? map.spawn : checkpoint);
    crouchView = createCrouchView(player);
  }
  if (recorder) {
    recorder.capture(gameplayPose(), events, combatSnapshot(equipped, inspected, tracer));
    recordedTicks += 1;
    if (recorder.full) record();
  }
}

function switchMode(next) {
  if (mode === next || recorder || reviewing) return;
  unlock();
  mode = next;
  overlay = next === 'match' ? 'buy' : 'settings';
  selectMap(map);
  tell(next === 'match' ? 'Fire with mouse · R reloads · 1 and 2 switch weapons. Press Enter for the next round.' : '');
}

elements.engage.onclick = lock;
$('live-bot-fire').onchange = saveSettings;
$('clear-bots').onclick = () => {
  if (!practiceLoadout || recorder) return;
  practiceLoadout.bots.length = 0;
  tell();
  refresh();
};
$('place-bot').onclick = () => {
  if (!practiceLoadout || recorder || practiceLoadout.health <= 0) return;
  const aim = gameplayPose();
  const hit = tracePracticeShot(map, aim, 28);
  const [x, y, z] = hit.to;
  const yaw = Math.atan2(x - player.x, z - player.z);
  const solids = map.nearbySolids?.(x, z, 0.7, y - 0.1, y + STAND_HEIGHT + 0.1) ?? map.solids;
  const point = hit.impact && Math.hypot(x - player.x, z - player.z) >= 2
    ? standingPosition({ x, y, z, yaw }, solids) : null;
  if (!point) tell('Aim at a clear floor at least two metres away, then pause again.');
  else if (!placePracticeBot(practiceLoadout, point)) tell('That spot is too close to another enemy.');
  else tell('Enemy placed. Start recording to enable enemy fire.');
  refresh();
};
$('buy-done').onclick = lock;
$('settings-buy').onclick = openBuy;
$('return-menu').onclick = goMenu;
$('review-menu').onclick = goMenu;
elements.record.onclick = record;
elements.practice.onclick = () => switchMode('practice');
elements.match.onclick = () => switchMode('match');
elements.reset.onclick = resetPosition;
elements.checkpoints.onchange = () => selectMap(map, map.checkpoints.find(point => point.id === elements.checkpoints.value), practiceLoadout?.bots);
elements.sensitivity.oninput = () => { $('sensitivity-value').textContent = Number(elements.sensitivity.value).toFixed(2); saveSettings(); };
$('auto-hop').onchange = saveSettings;
$('pixel-surf-mode').onchange = saveSettings;
$('mouse-smoothing').onchange = saveSettings;
$('raw-mouse').onchange = saveSettings;
const settingsPages = [...document.querySelectorAll('[data-settings-page]')];
const settingsPanels = [...document.querySelectorAll('[data-settings-panel]')];
for (const button of settingsPages) {
  button.onclick = () => {
    for (const page of settingsPages) page.setAttribute('aria-pressed', String(page === button));
    for (const panel of settingsPanels) panel.hidden = panel.dataset.settingsPanel !== button.dataset.settingsPage;
  };
}
$('render-scale').onchange = () => { resized = true; saveSettings(); };
function refreshViewmodelFov() { $('viewmodel-fov-value').textContent = `${$('viewmodel-fov').value}°`; }
refreshViewmodelFov();
$('viewmodel-fov').oninput = () => { refreshViewmodelFov(); needsDraw = true; saveSettings(); };
for (const [axis, control] of viewmodelControls.entries()) {
  const update = () => {
    viewmodelOffset[axis] = control.valueAsNumber;
    control.nextElementSibling.value = control.valueAsNumber.toFixed(2);
  };
  update();
  control.oninput = () => { update(); needsDraw = true; saveSettings(); };
}
for (const [index, control] of motionControls.entries()) {
  control.oninput = () => {
    viewmodelMotion[index] = control.valueAsNumber;
    control.nextElementSibling.textContent = viewmodelMotion[index].toFixed(2);
    saveSettings();
    needsDraw = true;
  };
  control.nextElementSibling.textContent = viewmodelMotion[index].toFixed(2);
}
$('show-fps').onchange = saveSettings;
$('reduced-distance').onchange = () => { needsDraw = true; saveSettings(); };
$('save-fps-log').onclick = async () => {
  busy = true;
  refresh();
  try { await saveFile('csv', frameLog.csv(), 'fps'); }
  catch (error) { tell(error.message); }
  finally { busy = false; refresh(); }
};

for (const action of Object.keys(bindings)) {
  $(`${action}-bind`).onclick = () => {
    binding = binding === action ? null : action;
    $('binding-status').textContent = binding ? 'Press a key, click a mouse button, or scroll. Esc cancels.' : 'Select a binding to change it.';
    refresh();
  };
}
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement) {
    resetInputs();
    if (!atMenu && !reviewing && !overlay) overlay = 'settings';
  }
  refresh();
});
window.addEventListener('blur', () => {
  resetInputs();
  if (binding) {
    binding = null;
    $('binding-status').textContent = 'Binding canceled.';
    refresh();
  }
});
document.addEventListener('mousemove', event => {
  if (active() && (match ?? practiceLoadout).health > 0) mouseLook.add(event.movementX, event.movementY, event.timeStamp);
});

function captureBinding(code) {
  const status = $('binding-status');
  if (code === 'Escape') {
    status.textContent = 'Binding canceled.';
  } else {
    const update = rebindMovementKey(bindings, binding, code);
    if (!update) {
      status.textContent = 'That input is reserved. Choose another input, or press Esc.';
      return;
    }
    const label = $(`${binding}-bind-label`).textContent;
    bindings = update.bindings;
    saveSettings();
    const assigned = `${label} uses ${movementKeyLabel(code)}.`;
    status.textContent = update.exchanged
      ? `${assigned} ${$(`${update.exchanged}-bind-label`).textContent} uses ${movementKeyLabel(bindings[update.exchanged])}.`
      : assigned;
  }
  binding = null;
  refresh();
}

function pulseBinding(action, code) {
  if (action === 'jump') jumpPulse = true;
  if (action === 'inspect') inspectRequested = true;
  if (action === 'noclip') noclipPulse = true;
  if (action && action !== 'edgebug') inputPulses.add(code);
}

function consumeInput(event) {
  event.preventDefault();
  event.stopPropagation();
}

document.addEventListener('wheel', event => {
  const code = wheelInput(event.deltaY);
  if (!code) return;
  if (binding) {
    consumeInput(event);
    captureBinding(code);
    return;
  }
  if (!active()) return;
  consumeInput(event);
  const action = movementActionForInput(bindings, code);
  if (action) {
    inputPulses.add(code);
    pulseBinding(action, code);
  } else jumpPulse = true;
}, { capture: true, passive: false });

document.addEventListener('mousedown', event => {
  const code = mouseButtonInput(event.button);
  if (!code) return;
  capturedMouseButtons.delete(code);
  if (binding) {
    consumeInput(event);
    capturedMouseButtons.add(code);
    captureBinding(code);
    return;
  }
  if (!active()) return;
  consumeInput(event);
  const action = movementActionForInput(bindings, code);
  if (action) {
    if (inputKeys.has(code)) return;
    inputKeys.add(code);
    pulseBinding(action, code);
  } else if (event.button === 2 && usesScope(weapon ?? (match ?? practiceLoadout).weapon)) {
    scopeRequested = true;
  } else if (event.button === 0 || (event.button === 2 && WEAPONS[weapon ?? (match ?? practiceLoadout).weapon].melee)) {
    if (weapon === undefined) attackBeforeSwitch = true;
    if (event.button === 0) fire = firePulse = true;
    else secondaryAttack = true;
  }
}, true);

document.addEventListener('mouseup', event => {
  const code = mouseButtonInput(event.button);
  if (!code) return;
  inputKeys.delete(code);
  if (event.button === 0) fire = false;
  if (active() || capturedMouseButtons.has(code)) consumeInput(event);
}, true);
document.addEventListener('click', event => {
  if (event.detail > 0 && capturedMouseButtons.has(mouseButtonInput(event.button))) consumeInput(event);
}, true);
document.addEventListener('auxclick', event => {
  if (active() || capturedMouseButtons.has(mouseButtonInput(event.button))) consumeInput(event);
}, true);
document.addEventListener('contextmenu', event => {
  if (active() || binding || (event.button === 2 && capturedMouseButtons.has('MouseRight'))) consumeInput(event);
}, true);
document.addEventListener('keyup', event => inputKeys.delete(event.code));
document.addEventListener('keydown', event => {
  if (binding) {
    consumeInput(event);
    if (!event.repeat) captureBinding(event.code);
    return;
  }
  if (event.code === 'F9' && !event.repeat && !document.querySelector('dialog[open]')) { event.preventDefault(); record(); }
  if (!active() && event.code === 'Escape' && overlay === 'buy') { overlay = 'settings'; refresh(); return; }
  if (!active()) return;
  if (event.code !== 'Escape') event.preventDefault();
  inputKeys.add(event.code);
  if (event.repeat) return;
  pulseBinding(movementActionForInput(bindings, event.code), event.code);
  if (event.code === 'KeyR') reload = true;
  if (event.code === 'Digit1') weapon = (match ?? practiceLoadout).primaryWeapon;
  if (event.code === 'Digit2') weapon = (match ?? practiceLoadout).sidearmWeapon;
  if (event.code === 'Digit3' && localWeapons.has(FIREFLY_SLOT)) weapon = FIREFLY_SLOT;
  if (event.code === 'KeyB') openBuy();
  if (event.code === 'Enter' && match?.phase === 'ended') { resetPosition(); openBuy(); }
  else if (event.code === 'Enter' && practiceLoadout?.health <= 0 && !recorder) resetPosition();
}, true);

elements.live.onclick = elements['resume-take'].onclick = () => {
  reviewing = playing = false;
  overlay = 'settings';
  replay = null;
  elements.markers.replaceChildren();
  time = 0;
  selectMap(map, checkpoint, practiceLoadout?.bots);
  tell();
};
elements['review-take'].onclick = () => {
  reviewDetails = true;
  resized = true;
  refresh();
  elements.play.focus();
};
elements.play.onclick = () => {
  if (!playing && (time >= trimOut || time < trimIn)) time = trimIn;
  playing = !playing;
  updateTimeline();
};
elements.seek.oninput = () => { playing = false; time = Number(elements.seek.value); updateTimeline(); };
$('mark-in').onclick = () => { trimIn = Math.min(time, trimOut - 1 / replay.tickRate); updateTimeline(); };
$('mark-out').onclick = () => { trimOut = Math.max(time, trimIn + 1 / replay.tickRate); updateTimeline(); };

function takeName(suffix) { return `${map.id}-${suffix}-${Date.now()}`; }
async function saveFile(extension, data, suffix, basePath) {
  const saved = await window.studio.save({ extension, data, name: takeName(suffix), basePath });
  tell(saved ? `Saved ${saved}.` : 'Save canceled.');
}
elements.save.onclick = elements['review-save'].onclick = async () => {
  busy = true;
  refresh();
  try { await saveFile('json', JSON.stringify(replay), 'take'); }
  catch (error) { tell(error.message); }
  finally { busy = false; refresh(); }
};
elements.video.onclick = async () => {
  const fps = Number($('video-fps').value);
  playing = false;
  busy = true;
  videoJob = new AbortController();
  const { signal } = videoJob;
  $('progress-box').hidden = false;
  elements.progress.value = 0;
  elements.cancel.disabled = false;
  tell(`Rendering 1080p at ${fps} fps.`);
  refresh();
  let encoderView;
  try {
    const canvas = document.createElement('canvas');
    encoderView = createRenderer(canvas);
    encoderView.setSize(1920, 1080, false);
    const view = viewFor(map);
    const result = await renderVideo({
      canvas, duration: trimOut - trimIn, fps, signal,
      draw(seconds) {
        const pose = { ...sampleReplay(replay, trimIn + seconds), viewmodelFov: Number($('viewmodel-fov').value), viewmodelOffset, viewmodelMotion };
        view.draw(encoderView, pose, elements.camera.value, trimIn + seconds);
      },
      onProgress(fraction) { elements.progress.value = fraction; },
    });
    elements.cancel.disabled = true;
    await saveFile(result.extension, result.bytes, 'video');
  } catch (error) { tell(signal.aborted ? 'Render canceled.' : error.message); }
  finally {
    encoderView?.dispose();
    encoderView?.forceContextLoss();
    videoJob = null;
    $('progress-box').hidden = true;
    busy = false;
    refresh();
  }
};
elements.cancel.onclick = () => videoJob?.abort();

const directorDialog = $('director-dialog');
const directorProject = $('director-project');
const directorStatus = $('director-status');
let directorSelection = 0;
let browsedProject;
function setDirectorProject(base, request) {
  if (request !== directorSelection || !directorDialog.open) return;
  try {
    const info = describeDirectorProject(base.text);
    if (!info.actors.length) throw new Error('Save the project with a world-attached actor in Director first.');
    directorBase = base;
    $('director-actor').replaceChildren(...info.actors.map(actor => new Option(actor.name, actor.id)));
    $('director-start').value = info.playheadMs / 1000;
    $('director-placement').hidden = false;
    $('director-submit').disabled = false;
    directorStatus.textContent = '';
  } catch (error) { directorStatus.textContent = error.message; }
}
function clearDirectorProject() {
  directorBase = null;
  $('director-placement').hidden = true;
  $('director-submit').disabled = true;
  directorStatus.textContent = '';
  return ++directorSelection;
}
elements.director.onclick = elements['review-director'].onclick = async () => {
  playing = false;
  updateTimeline();
  const request = clearDirectorProject();
  browsedProject = undefined;
  directorProject.replaceChildren(new Option('Choose a project', ''));
  directorProject.disabled = true;
  directorStatus.textContent = 'Looking for local projects…';
  $('director-map-help').textContent = `Choose a ${map.name} project to place your clip.`;
  directorDialog.showModal();
  try {
    const projects = await window.studio.listDirectorProjects();
    if (request !== directorSelection || !directorDialog.open) return;
    directorProject.append(...projects.map(({ id, name }) => new Option(name, id)));
    directorProject.disabled = projects.length === 0;
    directorStatus.textContent = projects.length ? '' : 'Use Browse to choose your saved Haven project.';
  } catch {
    if (request === directorSelection) directorStatus.textContent = 'Use Browse to choose your saved Haven project.';
  }
};
$('director-browse').onclick = () => elements['director-file'].click();
directorProject.onchange = async () => {
  const request = clearDirectorProject();
  if (!directorProject.value) return;
  if (directorProject.value === 'browsed') {
    setDirectorProject(browsedProject, request);
    return;
  }
  try { setDirectorProject(await window.studio.readDirectorProject(Number(directorProject.value)), request); }
  catch (error) { if (request === directorSelection) directorStatus.textContent = error.message; }
};
$('director-file').onchange = async () => {
  const input = $('director-file');
  const file = input.files[0];
  input.value = '';
  if (!file || !replay || busy) return;
  directorProject.value = '';
  const request = clearDirectorProject();
  try {
    if (file.size > 4 * 1024 ** 2) throw new Error('The Director project exceeds 4 MiB.');
    const basePath = window.studio.pathForFile(file);
    const base = { text: await file.text(), basePath };
    setDirectorProject(base, request);
    if (directorBase && request === directorSelection) {
      browsedProject = base;
      directorProject.querySelector('option[value=browsed]')?.remove();
      directorProject.append(new Option(file.name, 'browsed', true, true));
      directorProject.disabled = false;
    }
  } catch (error) { if (request === directorSelection) directorStatus.textContent = error.message; }
};
$('director-cancel').onclick = () => directorDialog.close();
$('director-form').onsubmit = async event => {
  event.preventDefault();
  if (!directorBase || busy) return;
  directorDialog.close();
  busy = true;
  refresh();
  try {
    const text = buildDirectorProject({ ...directorBase, replay, actorId: $('director-actor').value, startMs: Math.round(Number($('director-start').value) * 1000), inSeconds: trimIn, outSeconds: trimOut });
    const result = await window.studio.save({
      extension: 'mvmcine', data: text, name: takeName('director'), basePath: directorBase.basePath, openDirector: true,
    });
    if (!result) tell('Save canceled.');
    else if (result.launchError) tell(`Saved ${result.filename}. ${result.launchError}`);
    else tell(`Opened ${result.filename} in Director.`);
  } catch (error) { tell(error.message); }
  finally { busy = false; refresh(); }
};

async function ensureMenuMap(definition) {
  startupError = '';
  if (maps.has(definition.id)) { refresh(); return true; }
  busy = true;
  startupError = `Loading ${definition.name}…`;
  refresh();
  try {
    await loadAdditionalMap(definition);
    await prepareMapGraphics(maps.get(definition.id));
    startupError = '';
    return true;
  } catch (error) {
    startupError = error.message;
    return false;
  } finally {
    busy = false;
    refresh();
  }
}
const chosenMap = () => prepared.maps.find(row => row.id === $('map-choice').value) ?? haven;
$('map-choice').onchange = () => { void ensureMenuMap(chosenMap()); };
$('play-haven').onclick = async () => {
  if (missingHavenAssets().length || busy || restoringLibrary) return;
  const definition = chosenMap();
  if (!maps.has(definition.id) && !await ensureMenuMap(definition)) return;
  startSession(maps.get(definition.id));
  lock();
};

function localFiles(selected) {
  return selected.map(({ relativePath, bytes }) => {
    const file = new File([bytes], relativePath.split('/').at(-1));
    return Object.defineProperty(file, 'webkitRelativePath', { value: relativePath });
  });
}

async function preparedLayers(files, model) {
  const terrainBase = files.find(file => file.webkitRelativePath === 'source-materials/Haven-RoughStoneTiles.png');
  const sourceColors = await loadHavenSourceColors(files).catch(() => undefined);
  const prefix = model.webkitRelativePath.replace(/scene\.glb$/, '');
  const layer = (directory, extension) => files.find(file =>
    file.webkitRelativePath.startsWith(`${prefix}${directory}/`) && file.name.endsWith(extension));
  const skyModel = layer('sky', '.glb');
  const skyTexture = layer('sky', '.png');
  const fogFile = layer('source-fog', '.json');
  const emissivePrefix = `${prefix}source-emissive/`;
  const emissiveManifest = files.find(file => file.webkitRelativePath === `${emissivePrefix}emissive.json`);
  const emissiveMasks = files.filter(file => file.webkitRelativePath.startsWith(emissivePrefix) && file.name.endsWith('-emissive-mask.png'));
  const sunFile = layer('source-lighting', '.json');
  return { terrainBase, sourceColors, skyModel, skyTexture, fogFile, emissiveManifest, emissiveMasks, sunFile };
}

async function loadAdditionalMap(definition) {
  const cached = await localLibrary?.getScene(definition.id).catch(() => null);
  if (cached) {
    const prepared = await prepareMap(definition, cached.manifest, cached.model, cached).catch(() => null);
    if (prepared) {
      installLocalScene(prepared.course, prepared.scene);
      return;
    }
  }
  const files = localFiles(await window.studio.readDirectorMap(definition.id));
  const model = files.find(file => file.webkitRelativePath === `${definition.directory}/scene.glb`);
  if (!model) throw new Error(`The prepared ${definition.name} scene could not be found.`);
  const entry = { id: definition.id, name: definition.name, model, manifest: '', ...await preparedLayers(files, model) };
  const { course, scene } = await prepareMap(definition, entry.manifest, entry.model, entry);
  installLocalScene(course, scene);
  await localLibrary?.putScene(entry).catch(() => {});
}

async function prepareDirectorAssets(library) {
  const files = localFiles(await window.studio.readDirectorPack());
  const found = resolveHavenPack(files);
  if (!found.scene || found.ambiguous.length) throw new Error('The prepared Haven scene could not be identified.');
  if (found.manifest?.size > MAX_LOCAL_SCENE_TEXT_BYTES) throw new Error('The Haven manifest exceeds 1 MiB.');
  const manifest = found.manifest ? await found.manifest.text() : '';
  const mapLayers = await preparedLayers(files, found.scene);
  const records = await resolveDirectorWeaponFiles(files);
  const weaponRecords = records.filter(entry => requiredSlots.includes(entry.slot));
  const [{ course, scene }, ...models] = await Promise.all([
    prepareMap(haven, manifest, found.scene, mapLayers), ...weaponRecords.map(loadWeaponRecord),
  ]);
  installLocalScene(course, scene);
  for (const [index, entry] of weaponRecords.entries()) localWeapons.set(entry.slot, models[index]);

  for (const entry of records.filter(record => record.slot > FIREFLY_SLOT)) {
    try {
      localWeapons.set(entry.slot, await loadWeaponRecord(entry));
      weaponRecords.push(entry);
    } catch { /* A malformed optional weapon must not block playing. */ }
  }

  const firefly = files.find(file => file.webkitRelativePath === 'source-pov/weapons/RGX-11z-Pro-Firefly.glb');
  const meleeOptions = [firefly && { slot: FIREFLY_SLOT, filename: firefly.name, model: firefly },
    records.find(entry => entry.slot === FIREFLY_SLOT)].filter(Boolean);
  for (const entry of meleeOptions) {
    try {
      localWeapons.set(entry.slot, await loadWeaponRecord(entry));
      weaponRecords.push(entry);
      break;
    } catch {
      // A malformed optional cosmetic must not block the playable map or guns.
    }
  }
  if (library) {
    await library.putHavenPack({
      scene: { id: HAVEN_ID, name: course.name, manifest, model: found.scene,
        ...mapLayers }, weapons: weaponRecords,
    }).catch(() => {});
  }
}

async function prepareMapGraphics(course, lanes = [], warmArmory = false) {
  try {
    const spawn = spawnPlayer(course.checkpoints[0]);
    const scale = Math.min(1, 640 / window.innerWidth);
    renderer.setSize(Math.max(1, Math.round(window.innerWidth * scale)), Math.max(1, Math.round(window.innerHeight * scale)), false);
    const view = viewFor(course);
    for (const [x, y, z] of [[spawn.x, spawn.y, spawn.z], ...lanes]) {
      for (let angle = 0; angle < 8; angle++) {
        view.draw(renderer, { ...spawn, x, y, z, yaw: angle * Math.PI / 4, health: 0 }, 'pov', 0);
      }
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    if (warmArmory) {
      const warmTracer = { start: [spawn.x, spawn.y + 1.5, spawn.z], end: [spawn.x + 5, spawn.y + 1.5, spawn.z], age: 0, impact: true };
      for (const weapon of [...localWeapons.keys(), KESTREL_SLOT]) {
        const firearm = !WEAPONS[weapon].melee;
        view.draw(renderer, { ...spawn, weapon, health: 100, ...(firearm && { fireAge: 0, tracers: [warmTracer] }) }, 'pov', 0);
      }
      if (localWeapons.has(OPERATOR_SLOT)) view.draw(renderer, { ...spawn, weapon: OPERATOR_SLOT, health: 100, scoped: true }, 'pov', 0);
    }
  } catch (error) {
    console.warn(`${course.name} graphics warm-up failed.`, error);
  } finally {
    resized = true;
  }
}

async function bootstrapAssets() {
  const library = await openLocalLibrary().catch(() => null);
  localLibrary = library;
  const additionalMaps = window.studio.listDirectorMaps().catch(() => []);
  try {
    await prepareDirectorAssets(library);
  } catch (error) {
    await restoreLocalLibrary(library);
    if (missingHavenAssets().length) startupError = error.message;
  } finally {
    for (const id of await additionalMaps) availableMapIds.add(id);
    const cachedMaps = await library?.listScenes().catch(() => []) ?? [];
    for (const entry of cachedMaps) availableMapIds.add(entry.id);
    $('map-choice').replaceChildren(...prepared.maps.filter(row => availableMapIds.has(row.id)).map(row => new Option(row.name, row.id)));
    if (!missingHavenAssets().length) {
      const course = maps.get(HAVEN_ID);
      $('haven-status').textContent = 'Preparing Haven graphics…';
      const lanes = course.nearbySolids ? [[10, 3, -93], [3.9, 1, -77.5], [-9, 1.5, -82.8], [-22, 7, -32]] : [];
      await prepareMapGraphics(course, lanes, true);
    }
    restoringLibrary = false;
    refresh();
  }
}

let previous = performance.now();
let lastHudUpdate = -Infinity;
let lastCamera;
let lastViewTime;
let fpsWasRunning = false;
new ResizeObserver(() => { resized = true; }).observe(stage);
function frame(now) {
  requestAnimationFrame(frame);
  const frameMs = Math.max(0, now - previous);
  const elapsed = Math.min(0.1, frameMs / 1000);
  previous = now;
  if (videoJob || atMenu || (reviewing && !reviewDetails)) {
    if (fpsWasRunning) frameLog.pause();
    fpsWasRunning = false;
    return;
  }
  if (resized && stage.clientWidth && stage.clientHeight) {
    const scale = Number($('render-scale').value);
    renderer.setSize(Math.max(1, Math.round(stage.clientWidth * scale)), Math.max(1, Math.round(stage.clientHeight * scale)), false);
    resized = false;
    needsDraw = true;
  }
  const running = active();
  const consecutiveFrame = fpsWasRunning && running;
  if (fpsWasRunning && !running) frameLog.pause();
  fpsWasRunning = running;
  const simulationStart = performance.now();
  let ticks = 0;
  if (running) {
    const sensitivity = elements.sensitivity.valueAsNumber;
    const smoothMouse = $('mouse-smoothing').checked;
    accumulator += elapsed;
    while (accumulator >= TICK && active()) {
      accumulator -= TICK;
      previousPose = { x: player.x, y: player.y, z: player.z, vx: player.vx, vz: player.vz,
        eyeY: crouchView.eyeY, stanceBlend: crouchView.stanceBlend,
        bobBlend: viewmodelState.bobBlend, bobPhase: viewmodelState.bobPhase, airY: viewmodelState.airY,
        swayX: sway[0], swayY: sway[1], recoilPitch: recoil.pitch, recoilYaw: recoil.yaw };
      const { yaw, pitch } = player;
      mouseLook.apply(player, sensitivity * zoomSensitivity(), TICK, smoothMouse && !firePulse,
        now - accumulator * 1000);
      stepViewmodelState(viewmodelState, player, player.yaw - yaw, player.pitch - pitch, TICK, viewmodelMotion[2]);
      advance();
      ticks += 1;
    }
  }
  const simulationMs = performance.now() - simulationStart;
  if (reviewing && playing) {
    time = Math.min(trimOut, time + elapsed * Number(elements.rate.value));
    if (time >= trimOut) playing = false;
    if (!playing || now - lastHudUpdate >= 50) updateTimeline();
  }
  const camera = reviewing ? elements.camera.value : 'pov';
  const renderTime = running ? simulated + accumulator : simulated;
  const viewTime = reviewing ? time : renderTime;
  const redraw = needsDraw || running || viewTime !== lastViewTime || camera !== lastCamera;
  const updateHud = needsDraw || now - lastHudUpdate >= 50;
  if (!redraw && !updateHud) return;
  const alpha = running && previousPose ? Math.max(0, Math.min(1, accumulator / TICK)) : 1;
  const lerp = (from, to) => from + (to - from) * alpha;
  const fireAge = renderTime - shotAt;
  const livePose = gameplayPose();
  if (alpha < 1 && previousPose) {
    livePose.x = lerp(previousPose.x, livePose.x);
    livePose.y = lerp(previousPose.y, livePose.y);
    livePose.z = lerp(previousPose.z, livePose.z);
    livePose.vx = lerp(previousPose.vx, livePose.vx);
    livePose.vz = lerp(previousPose.vz, livePose.vz);
    livePose.eyeY = lerp(previousPose.eyeY, livePose.eyeY);
    livePose.stanceBlend = lerp(previousPose.stanceBlend, livePose.stanceBlend);
  }
  const sampled = reviewing ? sampleReplay(replay, time) : {
    ...livePose, ...combatSnapshot(), shot: fireAge <= 0.065, fireAge,
    deathAge: renderTime - deathAt,
    secondaryShot, tracers: recentTracers.map(({ tracer, seconds }) => ({ ...tracer, age: renderTime - seconds })),
    reloadAge: renderTime - reloadAt, equipAge: renderTime - equipAt, inspectAge: renderTime - inspectAt,
    sway: previousPose && alpha < 1 ? [lerp(previousPose.swayX, sway[0]), lerp(previousPose.swayY, sway[1])] : sway,
    bobBlend: previousPose && alpha < 1 ? lerp(previousPose.bobBlend, viewmodelState.bobBlend) : viewmodelState.bobBlend,
    bobPhase: previousPose && alpha < 1 ? previousPose.bobPhase + ((viewmodelState.bobPhase - previousPose.bobPhase + Math.PI * 3) % (Math.PI * 2) - Math.PI) * alpha : viewmodelState.bobPhase,
    airY: previousPose && alpha < 1 ? lerp(previousPose.airY, viewmodelState.airY) : viewmodelState.airY,
    recoilPitch: previousPose && alpha < 1 ? lerp(previousPose.recoilPitch, recoil.pitch) : recoil.pitch,
    recoilYaw: previousPose && alpha < 1 ? lerp(previousPose.recoilYaw, recoil.yaw) : recoil.yaw,
  };
  if (running) mouseLook.preview(sampled, elements.sensitivity.valueAsNumber * zoomSensitivity(), $('mouse-smoothing').checked);
  const pose = { ...sampled, viewmodelFov: Number($('viewmodel-fov').value), viewmodelOffset, viewmodelMotion,
    reducedDistance: $('reduced-distance').checked };
  if (redraw) {
    const renderStart = performance.now();
    renderer.info.reset();
    viewFor(map).draw(renderer, pose, camera, viewTime);
    if (consecutiveFrame) {
      const { calls, triangles } = renderer.info.render;
      frameLog.addFrame({ nowMs: now, frameMs, simulationMs, renderMs: performance.now() - renderStart, ticks,
        draws: calls, triangles, width: renderer.domElement.width, height: renderer.domElement.height,
        scale: Number($('render-scale').value), mode, graphics: graphicsRenderer });
    }
    lastCamera = camera;
    lastViewTime = viewTime;
    needsDraw = false;
  }
  if (!updateHud) return;
  lastHudUpdate = now;
  const fps = frameLog.latest();
  $('save-fps-log').disabled = busy || !fps;
  $('fps-readout').hidden = reviewing || !running || !$('show-fps').checked;
  $('fps-readout').textContent = fps ? `${Math.round(fps.fps)} FPS · ${fps.p95FrameMs.toFixed(1)} ms P95` : 'Measuring FPS…';
  elements.crosshair.hidden = reviewing || !active() || Boolean(pose.scopeLevel) || pose.health <= 0;
  $('practice-hud').hidden = reviewing;
  $('game-keys').hidden = reviewing || Boolean(overlay);
  elements.surface.textContent = pose.noclipOrigin ? 'Noclip' : pose.pixelSurfing ? 'Surfing' : pose.edgebugSkid ? 'Sliding' : pose.grounded ? 'Grounded' : 'Airborne';
  elements.velocity.textContent = Math.hypot(pose.vx, pose.vz).toFixed(1);
  $('move-event').hidden = reviewing || simulated >= lastEventUntil;
  elements['rec-time'].textContent = clock(recordedTicks * TICK);
  $('match-hud').hidden = reviewing;
  if (!reviewing && match) {
    const item = WEAPONS[match.weapon];
    const ammo = item.melee ? '' : ` · ${match.reloading ? 'Reloading' : `${match.ammo} / ${match.reserve}`}`;
    const round = match.phase === 'ended' ? `${match.winner === 0 ? 'Allies' : 'Opponents'} win · Enter to continue` : match.health <= 0 ? 'Eliminated · Watching the round' : `${Math.ceil(match.health)} HP · ${weaponName(match.weapon)}${ammo}`;
    $('match-hud').textContent = `${match.score[0]} – ${match.score[1]}   ·   Round ${match.round}\n${round}`;
  } else if (!reviewing) {
    const item = WEAPONS[practiceLoadout.weapon];
    const ammunition = practiceLoadout.reloading ? 'Reloading' : `${practiceLoadout.ammo} / ${practiceLoadout.reserve}`;
    const name = weaponName(practiceLoadout.weapon);
    const weaponHud = item.melee ? name : `${name} · ${ammunition}`;
    $('match-hud').textContent = practiceLoadout.health <= 0
      ? (recorder ? 'Eliminated · F9 to finish recording' : 'Eliminated · Enter to reset')
      : practiceLoadout.bots.length ? `${practiceLoadout.health} HP · ${weaponHud}` : weaponHud;
  }
}
refresh();
void bootstrapAssets();
requestAnimationFrame(frame);
