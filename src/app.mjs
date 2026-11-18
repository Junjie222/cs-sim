import { createLocalWorld, createLocalWorldFromModel, loadEmbeddedGlb, loadHavenSky, loadHavenSourceColors, loadHavenTerrainTexture, MAX_LOCAL_SCENE_GLB_BYTES, MAX_LOCAL_SCENE_TEXT_BYTES, parseLocalScene } from './local-scene.mjs';
import { openLocalLibrary } from './local-library.mjs';
import { loadLocalWeapon } from './local-weapon.mjs';
import { resolveHavenPack } from './haven-pack.mjs';
import { deriveMeshCollision } from './mesh-collision.mjs';
import { loadDirectorWeapon, resolveDirectorWeaponFiles } from './director-weapons.mjs';
import { STAND_HEIGHT, TICK, TICK_RATE, createPlayer, stepPlayer, toggleNoclip } from './movement.mjs';
import { loadMovementBindings, mouseButtonInput, movementActionForInput, movementKeyLabel, movementKeyPressed, rebindMovementKey, wheelInput } from './movement-bindings.mjs';
import { createMatch, createPracticeLoadout, equipWeapon, FIREFLY_SLOT, matchSnapshot, resetRound, shotAim, stepMatch, stepPracticeLoadout, tracePracticeShot, WEAPONS } from './match.mjs';
import { createRecorder, replayDuration, sampleReplay, TRACER_SECONDS } from './replay.mjs';
import { aimWithRecoil, createRecoil, stepRecoil } from './recoil.mjs';
import { createFrameLog } from './frame-log.mjs';
import { createMouseLook, lockMouse } from './mouse-look.mjs';
import { createCrouchView, stepCrouchView } from './crouch-view.mjs';
import { createRenderer, createView, findWeaponClip } from './view.mjs';
import { renderVideo } from './video.mjs';
import { buildDirectorProject, describeDirectorProject } from './director.mjs';

const $ = id => document.getElementById(id);
const elements = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const stage = elements.stage;
const inputKeys = new Set();
const inputPulses = new Set();
const capturedMouseButtons = new Set();
const scenes = new Map();
const HAVEN_ID = 'local-haven';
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
const viewmodelControls = ['x', 'y', 'z'].map(axis => $(`viewmodel-${axis}`));
const viewmodelOffset = viewmodelControls.map((control, axis) => {
  const value = stored.viewmodelOffset?.[axis];
  control.value = Number.isFinite(value) ? value : 0;
  return control.valueAsNumber;
});

let map = null;
let checkpoint = null;
let player = null;
let crouchView = null;
let match = null;
let mode = 'practice';
let atMenu = true;
let overlay = null;
let practiceLoadout = null;
let replay = null;
let recorder = null;
let recordedTicks = 0;
let reviewing = false;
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
let queuedEquipAttack;
let inspectAt = -Infinity;
let inspectQueuedUntil = -Infinity;
let recoil = createRecoil();
let directorBase = null;
let resized = true;
let needsDraw = true;

function tell(message = '') {
  for (const id of ['status', 'live-status']) $(id).textContent = message;
}
function spawnPlayer(point) {
  const state = createPlayer(point);
  state.grounded = true;
  return state;
}
function gameplayPose() {
  return { ...aimWithRecoil(player, recoil), eyeY: crouchView.eyeY, stanceBlend: crouchView.stanceBlend };
}
function clock(seconds) {
  const cs = Math.floor(Math.max(seconds, 0) * 100 + 1e-6);
  return `${String(Math.floor(cs / 6000)).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}
function saveSettings() {
  try {
    localStorage.setItem('settings', JSON.stringify({
      ...bindings, autoHop: $('auto-hop').checked, sensitivity: elements.sensitivity.value, renderScale: $('render-scale').value,
      mouseSmoothing: $('mouse-smoothing').checked, rawMouse: $('raw-mouse').checked, pixelSurfMode: $('pixel-surf-mode').value,
      viewmodelFov: Number($('viewmodel-fov').value), viewmodelOffset, showFps: $('show-fps').checked,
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
      const { course, scene } = await prepareHaven(entry.manifest, entry.model, entry);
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

async function prepareHaven(manifest, model, { terrainBase: terrainImage, sourceColors, skyModel, skyTexture }) {
  if (model.size > MAX_LOCAL_SCENE_GLB_BYTES) throw new Error('The Haven GLB must fit within 256 MiB.');
  const terrainBase = terrainImage ? await loadHavenTerrainTexture(terrainImage).catch(() => undefined) : undefined;
  const multiDraw = renderer.extensions.has('WEBGL_multi_draw');
  const sky = await loadHavenSky(skyModel, skyTexture).catch(() => undefined);
  const options = { terrainBase, sourceColors, multiDraw, sky };
  if (manifest) {
    const course = parseLocalScene(manifest);
    if (course.id !== HAVEN_ID) throw new Error('Set the Haven manifest ID to “haven”.');
    return { course, scene: await createLocalWorld(course, await model.arrayBuffer(), options) };
  }
  const { scene: geometry } = await loadEmbeddedGlb(await model.arrayBuffer());
  const course = { id: HAVEN_ID, name: 'Haven', palette: { sky: '#96afc5' }, ...deriveMeshCollision(geometry) };
  return { course, scene: createLocalWorldFromModel(course, geometry, { ...options, castShadows: false }) };
}

async function loadWeaponRecord(entry) {
  const asset = entry.kind === 'director' ? await loadDirectorWeapon(entry) : await loadLocalWeapon(await entry.model.arrayBuffer());
  const animations = asset.firstPerson?.animations ?? asset.animations;
  asset.clipTimings = Object.fromEntries(['equip', 'reload'].map(name =>
    [name, findWeaponClip(animations, name)?.duration]));
  if (entry.slot === FIREFLY_SLOT && entry.kind === 'director') asset.displayName = entry.filename;
  return asset;
}

const weaponName = slot => localWeapons.get(slot)?.displayName ?? WEAPONS[slot].name;

function resetInputs() {
  inputKeys.clear();
  inputPulses.clear();
  mouseLook.reset();
  noclipPulse = jumpPulse = fire = firePulse = secondaryAttack = attackBeforeSwitch = reload = inspectRequested = false;
  weapon = undefined;
  queuedEquipAttack = undefined;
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

function selectMap(course, waypoint = course.checkpoints[0]) {
  map = course;
  checkpoint = waypoint;
  if (!map.matchSpawns && mode === 'match') mode = 'practice';
  player = spawnPlayer(mode === 'match' ? map.spawn : checkpoint);
  crouchView = createCrouchView(player);
  practiceLoadout = mode === 'practice' ? createPracticeLoadout() : null;
  match = mode === 'match' ? createMatch(map) : null;
  shotAt = reloadAt = -Infinity;
  secondaryShot = false;
  recentTracers.length = 0;
  equipAt = simulated;
  queuedEquipAttack = undefined;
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
  document.body.className = atMenu ? 'screen-menu' : reviewing ? 'screen-review' : 'screen-live';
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
  for (const id of ['seek', 'play', 'camera', 'rate', 'mark-in', 'mark-out', 'live', 'save', 'director', 'video']) $(id).disabled = !available;
  $('review-menu').disabled = $('return-menu').disabled = busy;
  const missing = missingHavenAssets();
  $('play-haven').disabled = busy || restoringLibrary || missing.length > 0;
  $('haven-status').textContent = restoringLibrary ? 'Loading Haven…' : startupError;
  $('haven-status').hidden = !restoringLibrary && !startupError;
  $('save-fps-log').disabled = busy || !frameLog.latest();
  elements.practice.disabled = busy || reviewing || Boolean(recorder);
  elements.match.disabled = elements.practice.disabled || !map?.matchSpawns;
  elements.practice.setAttribute('aria-pressed', String(mode === 'practice'));
  elements.match.setAttribute('aria-pressed', String(mode === 'match'));
  elements.reset.disabled = busy || reviewing || Boolean(recorder);
  elements.reset.textContent = mode === 'match' ? 'Restart round' : 'Reset position';
  elements.routes.hidden = mode === 'match';
  elements.checkpoints.disabled = busy || reviewing || Boolean(recorder);
  elements['settings-buy'].disabled = !map || Boolean(match && (match.health <= 0 || match.phase !== 'playing'));
  if (overlay === 'buy') {
    const loadout = match ?? practiceLoadout;
    elements['buy-round'].textContent = match ? `${map.name} · Round ${match.round}` : `${map.name} · Practice`;
    $('buy-done').textContent = match ? 'Play round' : 'Resume';
    elements.weapons.replaceChildren(...[...localWeapons.keys()].sort((a, b) => a - b).map(index => {
      const item = WEAPONS[index];
      const button = document.createElement('button');
      const category = document.createElement('small');
      button.type = 'button';
      category.textContent = localWeapons.has(index) ? `${item.category} · Local model` : item.category;
      button.append(document.createTextNode(weaponName(index)), category);
      button.setAttribute('aria-pressed', String(index === loadout.weapon));
      button.onclick = () => {
        const priorWeapon = loadout.weapon;
        if (equipWeapon(loadout, index)) {
          if (loadout.weapon !== priorWeapon) {
            shotAt = reloadAt = -Infinity;
            secondaryShot = false;
            equipAt = simulated;
            queuedEquipAttack = undefined;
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
  unlock();
  playing = false;
  trimIn = time = 0;
  trimOut = replayDuration(take);
  if (trimOut <= 0) throw new Error('The take needs at least two frames.');
  map = maps.get(take.mapId);
  checkpoint = map.checkpoints.find(point => point.id === take.checkpointId) ?? map.checkpoints[0];
  elements.seek.max = String(trimOut);
  elements.markers.replaceChildren(...markerLimit(replay.events).map(event => {
    const mark = document.createElement('i');
    mark.className = `marker ${event.type}`;
    mark.style.left = `${100 * event.tick / replay.tickRate / trimOut}%`;
    mark.title = eventNames[event.type];
    return mark;
  }));
  refresh();
}

function combatSnapshot(equip = false, inspect = false, tracer) {
  const loadout = match ?? practiceLoadout;
  return {
    ...(match && { bots: matchSnapshot(match) }), health: match?.health ?? 100,
    weapon: loadout.weapon, shot: Boolean(loadout.shot), reloading: loadout.reloading,
    ...(equip && { equip }), ...(inspect && { inspect }),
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
    tell('Take ready. Choose a camera or mark an export range.');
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
  else { practiceLoadout = createPracticeLoadout(); player = spawnPlayer(checkpoint); }
  shotAt = reloadAt = -Infinity;
  secondaryShot = false;
  recentTracers.length = 0;
  equipAt = simulated;
  queuedEquipAttack = undefined;
  inspectAt = -Infinity;
  inspectQueuedUntil = -Infinity;
  recoil = createRecoil();
  crouchView = createCrouchView(player);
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
  const canMove = !match || (match.health > 0 && match.phase === 'playing');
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

  const loadout = match ?? practiceLoadout;
  const priorWeapon = loadout.weapon;
  // Give a click that arrived before a swap this tick to the outgoing weapon.
  const deferSwitch = attackBeforeSwitch && weapon !== undefined && weapon !== priorWeapon;
  const requestedWeapon = deferSwitch ? undefined : weapon;
  const target = requestedWeapon ?? priorWeapon;
  const timings = localWeapons.get(target)?.clipTimings;
  const equipDuration = timings?.equip ?? 0;
  const reloadDuration = timings?.reload;
  const supportsInspect = localWeapons.has(target);
  const ready = target === priorWeapon;
  const drawn = ready && simulated - equipAt >= equipDuration;
  if (queuedEquipAttack?.slot !== target) queuedEquipAttack = undefined;
  if (!ready && (firePulse || secondaryAttack)) {
    queuedEquipAttack = { slot: target, fire: firePulse, secondaryAttack };
  }
  const input = { fire: ready && (fire || firePulse || queuedEquipAttack?.fire),
    firePressed: ready && (firePulse || queuedEquipAttack?.fire),
    secondaryAttack: ready && (secondaryAttack || queuedEquipAttack?.secondaryAttack),
    reload: drawn && reload, weapon: requestedWeapon, canAttack: ready, reloadSeconds: reloadDuration };
  if (ready) queuedEquipAttack = undefined;
  const aim = gameplayPose();
  if (match) stepMatch(match, aim, input);
  else stepPracticeLoadout(practiceLoadout, input);
  const equipped = loadout.weapon !== priorWeapon;
  if (equipped) {
    shotAt = reloadAt = -Infinity;
    secondaryShot = false;
    equipAt = simulated + TICK;
  }
  let tracer;
  if (loadout.shot) {
    shotAt = simulated + TICK;
    equipAt = -Infinity;
    secondaryShot = Boolean(loadout.shotSecondary);
    const usedWeapon = WEAPONS[loadout.weapon];
    if (!usedWeapon.melee) {
      tracer = shotTracer(match ? match.shot : tracePracticeShot(map, shotAim(aim, loadout), usedWeapon.range), aim.yaw);
      recentTracers.push({ tracer, seconds: shotAt });
    }
  }
  stepRecoil(recoil, loadout.weapon, Boolean(loadout.shot));
  if (equipped || loadout.shot || input.reload) inspectQueuedUntil = -Infinity;
  if (inspectRequested && !loadout.shot && !input.reload) inspectQueuedUntil = simulated + 0.35;
  const interruptInspect = equipped || loadout.reloading || loadout.shot;
  const inspected = !interruptInspect && ready && supportsInspect && simulated <= inspectQueuedUntil;
  if (interruptInspect) inspectAt = -Infinity;
  if (inspected) {
    inspectAt = simulated + TICK;
    equipAt = -Infinity;
    inspectQueuedUntil = -Infinity;
  }
  if (!loadout.reloading) reloadAt = -Infinity;
  else if (!Number.isFinite(reloadAt)) reloadAt = simulated + TICK;
  noclipPulse = jumpPulse = firePulse = secondaryAttack = attackBeforeSwitch = reload = inspectRequested = false;
  inputPulses.clear();
  if (!deferSwitch) weapon = undefined;
  simulated += TICK;
  while (recentTracers.length && simulated - recentTracers[0].seconds >= TRACER_SECONDS) recentTracers.shift();
  if (events.some(event => event !== 'jump')) {
    elements['move-event'].textContent = events.filter(event => event !== 'jump').map(event => eventNames[event]).join(' · ');
    lastEventUntil = simulated + 1.25;
  }
  if (!player.noclipOrigin && player.y < map.spawn.y - 45) {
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
$('buy-done').onclick = lock;
$('settings-buy').onclick = openBuy;
$('return-menu').onclick = goMenu;
$('review-menu').onclick = goMenu;
elements.record.onclick = record;
elements.practice.onclick = () => switchMode('practice');
elements.match.onclick = () => switchMode('match');
elements.reset.onclick = resetPosition;
elements.checkpoints.onchange = () => selectMap(map, map.checkpoints.find(point => point.id === elements.checkpoints.value));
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
$('show-fps').onchange = saveSettings;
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
  if (active()) mouseLook.add(event.movementX, event.movementY);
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
  if (event.code === 'Digit1') weapon = 0;
  if (event.code === 'Digit2') weapon = 1;
  if (event.code === 'Digit3' && localWeapons.has(FIREFLY_SLOT)) weapon = FIREFLY_SLOT;
  if (event.code === 'KeyB') openBuy();
  if (event.code === 'Enter' && match?.phase === 'ended') { resetPosition(); openBuy(); }
}, true);

elements.live.onclick = () => {
  reviewing = playing = false;
  overlay = 'settings';
  replay = null;
  elements.markers.replaceChildren();
  time = 0;
  selectMap(map, checkpoint);
  tell();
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
elements.save.onclick = async () => {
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
        const pose = { ...sampleReplay(replay, trimIn + seconds), viewmodelFov: Number($('viewmodel-fov').value), viewmodelOffset };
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

elements.director.onclick = () => elements['director-file'].click();
$('director-file').onchange = async () => {
  const input = $('director-file');
  const file = input.files[0];
  input.value = '';
  if (!file || !replay || busy) return;
  try {
    if (file.size > 4 * 1024 ** 2) throw new Error('The Director project exceeds 4 MiB.');
    const basePath = window.studio.pathForFile(file);
    const text = await file.text();
    const info = describeDirectorProject(text);
    if (!info.actors.length) throw new Error('Add a world-attached actor in Director, save the project, and choose the saved file.');
    directorBase = { text, basePath };
    $('director-actor').replaceChildren(...info.actors.map(actor => new Option(actor.name, actor.id)));
    $('director-start').value = info.playheadMs / 1000;
    $('director-dialog').showModal();
  } catch (error) { tell(error.message); }
};
$('director-cancel').onclick = () => $('director-dialog').close();
$('director-form').onsubmit = async event => {
  event.preventDefault();
  $('director-dialog').close();
  busy = true;
  refresh();
  try {
    const text = buildDirectorProject({ ...directorBase, replay, actorId: $('director-actor').value, startMs: Math.round(Number($('director-start').value) * 1000), inSeconds: trimIn, outSeconds: trimOut });
    await saveFile('mvmcine', text, 'director', directorBase.basePath);
  } catch (error) { tell(error.message); }
  finally { busy = false; refresh(); }
};

$('play-haven').onclick = () => {
  if (missingHavenAssets().length || busy || restoringLibrary) return;
  startSession(maps.get(HAVEN_ID));
  lock();
};

async function prepareDirectorAssets(library) {
  const selected = await window.studio.readDirectorPack();
  const files = selected.map(({ relativePath, bytes }) => {
    const file = new File([bytes], relativePath.split('/').at(-1));
    return Object.defineProperty(file, 'webkitRelativePath', { value: relativePath });
  });
  const found = resolveHavenPack(files);
  if (!found.scene || found.ambiguous.length) throw new Error('The prepared Haven scene could not be identified.');
  if (found.manifest?.size > MAX_LOCAL_SCENE_TEXT_BYTES) throw new Error('The Haven manifest exceeds 1 MiB.');
  const manifest = found.manifest ? await found.manifest.text() : '';
  const terrainBase = files.find(file => file.webkitRelativePath === 'source-materials/Haven-RoughStoneTiles.png');
  const sourceColors = await loadHavenSourceColors(files).catch(() => undefined);
  const skyPrefix = found.scene.webkitRelativePath.replace(/scene\.glb$/, 'sky/');
  const skyModel = files.find(file => file.webkitRelativePath === `${skyPrefix}triad-sky-main.glb`);
  const skyTexture = files.find(file => file.webkitRelativePath === `${skyPrefix}Skybox_M3_DF.png`);
  const mapLayers = { terrainBase, sourceColors, skyModel, skyTexture };
  const records = await resolveDirectorWeaponFiles(files);
  const weaponRecords = records.filter(entry => requiredSlots.includes(entry.slot));
  const [{ course, scene }, ...models] = await Promise.all([
    prepareHaven(manifest, found.scene, mapLayers), ...weaponRecords.map(loadWeaponRecord),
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
      scene: { id: HAVEN_ID, name: course.name, manifest, model: found.scene, terrainBase, skyModel, skyTexture }, weapons: weaponRecords,
    }).catch(() => {});
  }
}

async function bootstrapAssets() {
  const library = await openLocalLibrary().catch(() => null);
  try {
    await prepareDirectorAssets(library);
  } catch (error) {
    await restoreLocalLibrary(library);
    if (missingHavenAssets().length) startupError = error.message;
  } finally {
    if (!missingHavenAssets().length) {
      const course = maps.get(HAVEN_ID);
      const spawn = spawnPlayer(course.checkpoints[0]);
      // Upload the first view and bake static shadows before the player can enter.
      // This uses the same renderer, map and camera direction as the live scene.
      try {
        const scale = Math.min(1, 640 / window.innerWidth);
        renderer.setSize(Math.max(1, Math.round(window.innerWidth * scale)), Math.max(1, Math.round(window.innerHeight * scale)), false);
        for (const weapon of localWeapons.keys()) {
          viewFor(course).draw(renderer, { ...spawn, weapon, health: 100 }, 'pov', 0);
        }
      } catch (error) {
        console.warn('Haven graphics warm-up failed.', error);
      }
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
  if (videoJob || atMenu) {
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
    mouseLook.apply(player, elements.sensitivity.valueAsNumber, elapsed, $('mouse-smoothing').checked);
    accumulator += elapsed;
    while (accumulator >= TICK && active()) {
      accumulator -= TICK;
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
  const viewTime = reviewing ? time : simulated;
  const redraw = needsDraw || running || viewTime !== lastViewTime || camera !== lastCamera;
  const updateHud = needsDraw || now - lastHudUpdate >= 50;
  if (!redraw && !updateHud) return;
  const fireAge = simulated - shotAt;
  const sampled = reviewing ? sampleReplay(replay, time) : {
    ...gameplayPose(), ...combatSnapshot(), shot: fireAge <= 0.065, fireAge,
    secondaryShot, tracers: recentTracers.map(({ tracer, seconds }) => ({ ...tracer, age: simulated - seconds })),
    reloadAge: simulated - reloadAt, equipAge: simulated - equipAt, inspectAge: simulated - inspectAt,
  };
  const pose = { ...sampled, viewmodelFov: Number($('viewmodel-fov').value), viewmodelOffset };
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
  elements.crosshair.hidden = reviewing || !active();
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
    $('match-hud').textContent = item.melee ? name : `${name} · ${ammunition}`;
  }
}
refresh();
void bootstrapAssets();
requestAnimationFrame(frame);
