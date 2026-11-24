import { createLocalWorld, createLocalWorldFromModel, loadEmbeddedGlb, loadHavenEmissive, loadHavenFog, loadHavenSky, loadHavenSourceColors, loadHavenSun, loadHavenTerrainTexture, MAX_LOCAL_SCENE_GLB_BYTES, MAX_LOCAL_SCENE_TEXT_BYTES, parseLocalScene } from './local-scene.mjs';
import { openLocalLibrary } from './local-library.mjs';
import { loadLocalWeapon } from './local-weapon.mjs';
import { resolveHavenPack } from './haven-pack.mjs';
import { deriveMeshCollision } from './mesh-collision.mjs';
import { loadDirectorCosmeticWeapon, loadDirectorWeapon, resolveDirectorWeaponFiles } from './director-weapons.mjs';
import { selectDirectorClipSlices } from './director-clips.mjs';
import { MOVEMENT, MOVEMENT_PRESETS, SOURCE_UNITS_PER_METER, STAND_HEIGHT, TICK, TICK_RATE, createPlayer, standingPosition, stepPlayer, toggleNoclip } from './movement.mjs';
import { loadMovementBindings, mouseButtonInput, movementActionForInput, movementKeyLabel, movementKeyPressed, rebindMovementKey, wheelInput } from './movement-bindings.mjs';
import { createMatch, createPracticeRange, equipWeapon, FIREFLY_SLOT, KESTREL_SLOT, MAX_PRACTICE_BOTS, matchSnapshot, OPERATOR_SLOT, placePracticeBot, resetRound, shotAim, stepMatch, stepPracticeRange, tracePracticeShot, usesScope, WEAPONS, weaponReadySeconds } from './match.mjs';
import { createRecorder, parseReplay, replayDuration, sampleReplay, TRACER_SECONDS } from './replay.mjs';
import { aimWithRecoil, createRecoil, stepRecoil } from './recoil.mjs';
import { createFrameLog } from './frame-log.mjs';
import { createMouseLook, lockMouse } from './mouse-look.mjs';
import { createCrouchView, stepCrouchView } from './crouch-view.mjs';
import { createRenderer, createView, findWeaponClip } from './view.mjs';
import { renderVideo } from './video.mjs';
import { buildDirectorProject, inspectDirectorProject } from './director.mjs';
import { createViewmodelState, DEFAULT_VIEWMODEL_MOTION, resetViewmodelState, stepViewmodelState, VIEWMODEL_PRESETS } from './viewmodel-motion.mjs';
import { clearCheckpoints, createCheckpointStack, createGhostState, createStrafeTracker, CROSSHAIR_PRESETS, currentCheckpoint, loadGhostReplay, resetStrafeTracker, resolveCrosshairTeleport, saveCheckpoint, stepCheckpoint, stepGhost, stepStrafeTracker, teleportToCheckpoint, undoLastTeleport } from './kz-tools.mjs';
import { createSoundEngine } from './sfx.mjs';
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
const stockWeapons = new Map();
const stockWeaponRecords = new Map();
const selectedSkinBySlot = new Map();
const activeSkinNames = new Map();
const requiredSlots = [0, 1];
const frameLog = createFrameLog();
const mouseLook = createMouseLook();
const sfx = createSoundEngine();
const strafeTracker = createStrafeTracker();
const ghost = createGhostState();
const checkpointsByMap = new Map();
const eventNames = { jump: 'Jump', bhop: 'Bunny Hop', jumpbug: 'Jumpbug', edgebug: 'Edgebug' };
const HUD_STYLES = ['valorant', 'hybrid', 'kz', 'minimal'];
const WEAPON_SLOT_CODES = Object.fromEntries(Object.entries(prepared.weaponCodeToSlot).map(([code, slot]) => [slot, code]));

// Director cosmetic/armory state
let povManifestData = null;
let povAnimationsBlob = null;
let cosmeticCatalog = { skins: [], agents: [] };
let activeAgentHands = null;
let selectedAgentCode = 'AggroBot';
let armoryCategory = 'all';
let armoryFocusedSlot = 0;

// Settings persistence
let stored = {};
try { stored = JSON.parse(localStorage.getItem('settings') ?? '{}') ?? {}; } catch { /* Restore defaults. */ }
let storedCheckpoints = {};
try { storedCheckpoints = JSON.parse(localStorage.getItem('kz-checkpoints') ?? '{}') ?? {}; } catch { /* Defaults */ }

let bindings = loadMovementBindings(stored);
let physicsPreset = MOVEMENT_PRESETS[stored.physicsPreset] ? stored.physicsPreset : 'csgo-kz';
const customPhysics = { ...MOVEMENT_PRESETS[physicsPreset].physics, ...(stored.customPhysics ?? {}) };
let hudStyle = HUD_STYLES.includes(stored.hudStyle) ? stored.hudStyle : 'hybrid';
let lobbyMode = ['practice', 'clip', 'match'].includes(stored.lobbyMode) ? stored.lobbyMode : 'practice';
let crosshairConfig = { ...CROSSHAIR_PRESETS['val-pro'], ...(stored.crosshair ?? {}) };
selectedAgentCode = typeof stored.agentCode === 'string' ? stored.agentCode : 'AggroBot';

$('auto-hop').checked = stored.autoHop ?? true;
elements.sensitivity.value = stored.sensitivity ?? '1';
$('mouse-smoothing').checked = stored.mouseSmoothing !== false;
$('raw-mouse').checked = stored.rawMouse !== false;
$('pixel-surf-mode').value = stored.pixelSurfMode === 'creative' ? 'creative' : 'realistic';
$('render-scale').value = ['0.5', '0.65', '0.85', '1'].includes(stored.renderScale) ? stored.renderScale : '0.85';
$('viewmodel-fov').value = Number.isFinite(stored.viewmodelFov) ? stored.viewmodelFov : 54;
$('show-fps').checked = stored.showFps === true;
$('reduced-distance').checked = stored.reducedDistance === true;
$('live-bot-fire').checked = stored.liveBotFire === true;
$('left-hand').checked = stored.leftHand === true;
$('strafe-tilt').value = Number.isFinite(stored.strafeTilt) ? stored.strafeTilt : 0.35;
$('motion-blur').value = Number.isFinite(stored.motionBlur) ? stored.motionBlur : 0.65;
$('lobby-blur').value = ['0', '0.35', '0.65', '1.05'].includes(String(stored.motionBlur)) ? String(stored.motionBlur) : '0.65';
$('sfx-enabled').checked = stored.sfxEnabled !== false;
$('sfx-volume').value = Number.isFinite(stored.sfxVolume) ? stored.sfxVolume : 0.55;
$('fake-score-ally').value = Number.isFinite(stored.fakeScoreAlly) ? stored.fakeScoreAlly : 8;
$('fake-score-enemy').value = Number.isFinite(stored.fakeScoreEnemy) ? stored.fakeScoreEnemy : 6;
$('fake-armor').value = ['0', '25', '50'].includes(String(stored.fakeArmor)) ? String(stored.fakeArmor) : '50';
$('fake-player-name').value = typeof stored.fakePlayerName === 'string' && stored.fakePlayerName.trim() ? stored.fakePlayerName : 'Player';
$('fake-enemy-name').value = typeof stored.fakeEnemyName === 'string' && stored.fakeEnemyName.trim() ? stored.fakeEnemyName : 'aspas';
$('show-radar').checked = stored.showRadar !== false;
$('show-kz-keys').checked = stored.showKzKeys !== false;
$('speed-in-units').checked = stored.speedInUnits !== false;
$('clean-rec-hud').checked = stored.cleanRecHud !== false;
$('cp-keep-vel').checked = stored.cpKeepVel === true;
$('hud-style').value = hudStyle;
$('lobby-hud-style').value = hudStyle;
$('lobby-physics').value = physicsPreset;
$('air-accel').value = customPhysics.airAcceleration;
$('max-speed').value = Math.round(customPhysics.maxHorizontalSpeed * SOURCE_UNITS_PER_METER);
$('gravity-scale').value = customPhysics.gravity;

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

sfx.setConfig({ enabled: $('sfx-enabled').checked, volume: $('sfx-volume').valueAsNumber });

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
let lastWeaponSlot = 1;
let replay = null;
let recorder = null;
let moveRecorder = null;
let recordedTicks = 0;
let moveRecordedTicks = 0;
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
let toastUntil = 0;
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
let motionBlurReset = false;
let currentStrafeRoll = 0;
let footstepDistance = 0;
let wasGroundedSfx = true;
let preLandVy = 0;
let fakeRoundClock = 96;
let fakeKillStreak = 0;
let killBannerUntil = 0;
const killfeedEntries = [];

function getCpStack(mapId = map?.id) {
  if (!mapId) return createCheckpointStack();
  if (!checkpointsByMap.has(mapId)) {
    checkpointsByMap.set(mapId, createCheckpointStack(storedCheckpoints[mapId] ?? []));
  }
  return checkpointsByMap.get(mapId);
}

function persistCheckpoints() {
  try {
    const out = {};
    for (const [id, stack] of checkpointsByMap) out[id] = stack.entries;
    localStorage.setItem('kz-checkpoints', JSON.stringify(out));
  } catch { /* Session-only fallback */ }
}

function toast(message, seconds = 1.8) {
  $('toast-msg').textContent = message;
  toastUntil = simulated + seconds;
  $('toast-msg').hidden = false;
}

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
function roundClockLabel(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function saveSettings() {
  try {
    localStorage.setItem('settings', JSON.stringify({
      ...bindings,
      autoHop: $('auto-hop').checked,
      sensitivity: elements.sensitivity.value,
      renderScale: $('render-scale').value,
      mouseSmoothing: $('mouse-smoothing').checked,
      rawMouse: $('raw-mouse').checked,
      pixelSurfMode: $('pixel-surf-mode').value,
      viewmodelFov: Number($('viewmodel-fov').value),
      viewmodelOffset,
      viewmodelMotion,
      liveBotFire: $('live-bot-fire').checked,
      showFps: $('show-fps').checked,
      reducedDistance: $('reduced-distance').checked,
      practiceWeapon,
      practicePrimary,
      practiceSidearm,
      physicsPreset,
      customPhysics,
      hudStyle,
      lobbyMode,
      crosshair: crosshairConfig,
      agentCode: selectedAgentCode,
      leftHand: $('left-hand').checked,
      strafeTilt: Number($('strafe-tilt').value),
      motionBlur: Number($('motion-blur').value),
      sfxEnabled: $('sfx-enabled').checked,
      sfxVolume: Number($('sfx-volume').value),
      fakeScoreAlly: Number($('fake-score-ally').value),
      fakeScoreEnemy: Number($('fake-score-enemy').value),
      fakeArmor: Number($('fake-armor').value),
      fakePlayerName: $('fake-player-name').value,
      fakeEnemyName: $('fake-enemy-name').value,
      showRadar: $('show-radar').checked,
      showKzKeys: $('show-kz-keys').checked,
      speedInUnits: $('speed-in-units').checked,
      cleanRecHud: $('clean-rec-hud').checked,
      cpKeepVel: $('cp-keep-vel').checked,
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
} catch (error) {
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

function applyCrosshairStyle(target, cfg, spreadPx = 0) {
  const hidden = cfg.length === 0 && !cfg.dot;
  target.style.setProperty('--ch-color', cfg.color);
  target.style.setProperty('--ch-len', `${cfg.length}px`);
  target.style.setProperty('--ch-thick', `${cfg.thickness}px`);
  target.style.setProperty('--ch-gap', `${Math.round(cfg.gap + spreadPx)}px`);
  target.style.setProperty('--ch-outline', cfg.outline ? '1px' : '0px');
  for (const arm of target.querySelectorAll('.ch-top,.ch-bottom,.ch-left,.ch-right')) {
    arm.hidden = hidden || cfg.length <= 0;
  }
  const dot = target.querySelector('.ch-dot');
  if (dot) dot.hidden = !cfg.dot;
}

function syncCrosshairControls() {
  $('ch-color').value = crosshairConfig.color;
  $('ch-length').value = crosshairConfig.length;
  $('ch-length-val').textContent = String(crosshairConfig.length);
  $('ch-thickness').value = crosshairConfig.thickness;
  $('ch-thickness-val').textContent = String(crosshairConfig.thickness);
  $('ch-gap').value = crosshairConfig.gap;
  $('ch-gap-val').textContent = String(crosshairConfig.gap);
  $('ch-outline').checked = Boolean(crosshairConfig.outline);
  $('ch-dot').checked = Boolean(crosshairConfig.dot);
  $('ch-dynamic').checked = Boolean(crosshairConfig.dynamic);
  applyCrosshairStyle(elements.crosshair, crosshairConfig, 0);
  applyCrosshairStyle($('ch-preview'), crosshairConfig, 0);
}

function pushKillfeed({ killer, victim, weaponLabel, headshot = true }) {
  killfeedEntries.unshift({ killer, victim, weaponLabel, headshot, until: simulated + 5.5 });
  if (killfeedEntries.length > 5) killfeedEntries.pop();
  fakeKillStreak = Math.min(5, fakeKillStreak + 1);
  killBannerUntil = simulated + 2.4;
  sfx.kill(fakeKillStreak);
  renderKillfeed();
}

function renderKillfeed() {
  const activeEntries = killfeedEntries.filter(entry => simulated < entry.until);
  killfeedEntries.length = 0;
  killfeedEntries.push(...activeEntries);
  const feed = $('val-killfeed');
  feed.replaceChildren(...killfeedEntries.map(entry => {
    const row = document.createElement('div');
    row.className = 'kf-row';
    const k = document.createElement('span');
    k.textContent = entry.killer;
    const w = document.createElement('span');
    w.className = 'kf-weapon';
    w.textContent = entry.weaponLabel.toUpperCase();
    const hs = document.createElement('span');
    hs.className = 'kf-hs';
    hs.textContent = entry.headshot ? '⌖' : '▸';
    const v = document.createElement('span');
    v.textContent = entry.victim;
    row.append(k, w, hs, v);
    return row;
  }));
  const banner = $('val-kill-banner');
  banner.hidden = simulated >= killBannerUntil;
  if (!banner.hidden) {
    const labels = ['ELIMINATED', 'DOUBLE KILL', 'TRIPLE KILL', 'QUADRA KILL', 'ACE'];
    $('val-kill-banner-text').textContent = labels[Math.min(fakeKillStreak - 1, 4)];
  }
}

function drawMinimap(pose) {
  if (!$('show-radar').checked || !map) return;
  const canvas = $('val-radar');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const scale = 3.2; // pixels per meter
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(13, 22, 31, 0.84)';
  ctx.fillRect(0, 0, w, h);

  // Subtle tactical radar rings
  ctx.strokeStyle = 'rgba(236, 232, 225, 0.08)';
  ctx.lineWidth = 1;
  for (const r of [28, 56, 82]) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Rotate map relative to player facing
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(pose.yaw);

  // Draw nearby structural solids around eye height
  const solids = map.nearbySolids?.(pose.x, pose.z, 26, pose.y + 0.4, pose.y + 2.8)
    ?? map.solids.filter(s => Math.abs(s.x - pose.x) < 28 && Math.abs(s.z - pose.z) < 28 && s.y + s.h / 2 > pose.y + 0.45 && s.y - s.h / 2 < pose.y + 2.4);
  ctx.fillStyle = 'rgba(168, 190, 210, 0.28)';
  for (const solid of solids) {
    const rx = (solid.x - pose.x) * scale;
    const rz = (solid.z - pose.z) * scale;
    const rw = Math.max(2, solid.w * scale);
    const rd = Math.max(2, solid.d * scale);
    ctx.fillRect(rx - rw / 2, rz - rd / 2, rw, rd);
  }

  // Draw ghost runner if active
  if (pose.ghostPose) {
    ctx.fillStyle = '#2ee6c5';
    ctx.beginPath();
    ctx.arc((pose.ghostPose.x - pose.x) * scale, (pose.ghostPose.z - pose.z) * scale, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Draw bots
  const loadout = match ?? practiceLoadout;
  for (const bot of loadout?.bots ?? []) {
    if (!bot.alive && bot.health <= 0) continue;
    ctx.fillStyle = bot.team === 0 ? '#2ee6c5' : '#ff4655';
    ctx.beginPath();
    ctx.arc((bot.x - pose.x) * scale, (bot.z - pose.z) * scale, 4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Player vision cone & center chevron
  ctx.fillStyle = 'rgba(236, 232, 225, 0.14)';
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, 42, -Math.PI * 0.72, -Math.PI * 0.28);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#ece8e1';
  ctx.beginPath();
  ctx.moveTo(cx, cy - 6);
  ctx.lineTo(cx + 4.5, cy + 5);
  ctx.lineTo(cx, cy + 2.5);
  ctx.lineTo(cx - 4.5, cy + 5);
  ctx.closePath();
  ctx.fill();

  $('val-radar-callout').textContent = `${map.name.toUpperCase()} · ${checkpoint?.name?.toUpperCase() ?? 'ARENA'}`;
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
    try {
      const loaded = await loadWeaponRecord(entry);
      localWeapons.set(entry.slot, loaded);
      stockWeapons.set(entry.slot, loaded);
      stockWeaponRecords.set(entry.slot, entry);
    } catch { /* Skip corrupted cached entries */ }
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
  const payload = activeAgentHands
    ? { ...entry, handsModel: activeAgentHands.model, handsMaterials: activeAgentHands.materials }
    : entry;
  const asset = entry.kind === 'director' ? await loadDirectorWeapon(payload) : await loadLocalWeapon(await entry.model.arrayBuffer());
  const animations = asset.firstPerson?.animations ?? asset.animations;
  asset.reloadSeconds = findWeaponClip(animations, 'reload')?.duration;
  if (entry.slot === FIREFLY_SLOT && entry.kind === 'director') asset.displayName = entry.filename;
  return asset;
}

const weaponName = slot => localWeapons.get(slot)?.displayName ?? WEAPONS[slot].name;
const weaponBaseName = slot => WEAPONS[slot]?.name ?? 'Weapon';

async function applyCosmeticSkin(slot, skinKey) {
  const statusEl = $('skin-status');
  if (!skinKey || skinKey === 'stock') {
    selectedSkinBySlot.delete(slot);
    activeSkinNames.delete(slot);
    const stock = stockWeapons.get(slot);
    if (stock) localWeapons.set(slot, stock);
    if (statusEl) statusEl.textContent = `Equipped standard ${weaponBaseName(slot)}.`;
    refresh();
    return true;
  }
  if (statusEl) statusEl.textContent = 'Loading skin model & animations…';
  try {
    const data = await window.studio.readDirectorCosmetic(skinKey);
    const model = new Blob([data.model]);
    const materials = data.materials.map(m => ({ name: m.name, texture: new Blob([m.bytes], { type: 'image/png' }) }));
    const attachments = data.attachments.map(att => ({
      socket: att.socket,
      rootBone: att.rootBone,
      model: new Blob([att.bytes]),
      materials: att.materials.map(m => ({ name: m.name, texture: new Blob([m.bytes], { type: 'image/png' }) })),
    }));
    const directorClips = povManifestData && povAnimationsBlob
      ? await selectDirectorClipSlices(povManifestData, povAnimationsBlob, data.weaponCode, data.route).catch(() => undefined)
      : undefined;
    const baseRec = stockWeaponRecords.get(slot);
    const handsModel = activeAgentHands?.model ?? baseRec?.handsModel;
    const handsTexture = activeAgentHands ? undefined : baseRec?.handsTexture;
    const handsMaterials = activeAgentHands?.materials;
    const asset = await loadDirectorCosmeticWeapon({
      slot,
      name: data.name,
      weaponCode: data.weaponCode,
      model,
      materials,
      attachments,
      directorClips,
      handsModel,
      handsTexture,
      handsMaterials,
    });
    const animations = asset.firstPerson?.animations ?? asset.animations;
    asset.reloadSeconds = findWeaponClip(animations, 'reload')?.duration;
    localWeapons.set(slot, asset);
    selectedSkinBySlot.set(slot, skinKey);
    activeSkinNames.set(slot, data.name);
    if (statusEl) statusEl.textContent = `Equipped ${data.name}.`;
    needsDraw = true;
    refresh();
    return true;
  } catch (error) {
    if (statusEl) statusEl.textContent = error.message;
    return false;
  }
}

async function switchAgentHands(code) {
  selectedAgentCode = code;
  $('agent-hands').value = code;
  $('buy-agent-hands').value = code;
  $('lobby-agent').value = code;
  saveSettings();
  try {
    const data = await window.studio.readDirectorAgentHands(code);
    activeAgentHands = {
      code: data.code,
      model: new Blob([data.model]),
      materials: data.materials.map(m => ({ name: m.name, texture: new Blob([m.bytes], { type: 'image/png' }) })),
    };
    // Refresh currently held slot immediately so the user sees the new gloves right away!
    const activeSlot = (match ?? practiceLoadout)?.weapon;
    const slotsToRefresh = new Set([activeSlot, 0, 1, FIREFLY_SLOT].filter(s => Number.isInteger(s)));
    for (const slot of slotsToRefresh) {
      const skinKey = selectedSkinBySlot.get(slot);
      if (skinKey) {
        await applyCosmeticSkin(slot, skinKey);
      } else if (stockWeaponRecords.has(slot)) {
        const refreshed = await loadWeaponRecord(stockWeaponRecords.get(slot)).catch(() => null);
        if (refreshed) {
          stockWeapons.set(slot, refreshed);
          localWeapons.set(slot, refreshed);
        }
      }
    }
    needsDraw = true;
    const label = prepared.agentCatalog.find(a => a.code === code)?.name ?? code;
    toast(`1P Gloves: ${label}`);
  } catch { /* Keep previous gloves if unavailable */ }
}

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

function applyHudStyle(next) {
  if (!HUD_STYLES.includes(next)) return;
  hudStyle = next;
  $('hud-style').value = next;
  $('lobby-hud-style').value = next;
  saveSettings();
  refresh();
}

function applyPhysicsPreset(presetId) {
  const preset = MOVEMENT_PRESETS[presetId];
  if (!preset) return;
  physicsPreset = presetId;
  Object.assign(customPhysics, preset.physics);
  $('auto-hop').checked = preset.autoHop;
  $('air-accel').value = customPhysics.airAcceleration;
  $('max-speed').value = Math.round(customPhysics.maxHorizontalSpeed * SOURCE_UNITS_PER_METER);
  $('gravity-scale').value = customPhysics.gravity;
  $('lobby-physics').value = presetId;
  syncPhysicsReadouts();
  saveSettings();
}

function syncPhysicsReadouts() {
  $('air-accel-val').textContent = String(Math.round(customPhysics.airAcceleration));
  $('max-speed-val').textContent = String(Math.round(customPhysics.maxHorizontalSpeed * SOURCE_UNITS_PER_METER));
  $('gravity-scale-val').textContent = Number(customPhysics.gravity).toFixed(1);
  for (const btn of document.querySelectorAll('[data-physics-preset]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.physicsPreset === physicsPreset));
  }
}

function startSession(course, requestedMode = lobbyMode) {
  atMenu = false;
  reviewing = playing = false;
  if (requestedMode === 'clip') {
    mode = 'practice';
    applyHudStyle('valorant');
  } else if (requestedMode === 'match') {
    mode = course.matchSpawns ? 'match' : 'practice';
  } else {
    mode = 'practice';
  }
  overlay = 'settings';
  simulated = lastEventUntil = 0;
  fakeRoundClock = 96;
  fakeKillStreak = 0;
  killfeedEntries.length = 0;
  tell();
  selectMap(course);
}

function goMenu() {
  if (busy) return;
  if (recorder) { record(); return; }
  if (moveRecorder) stopMoveRecorder(false);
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
  armoryFocusedSlot = (match ?? practiceLoadout)?.weapon ?? 0;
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

function applyTeleportPose(pose) {
  player.x = pose.x;
  player.y = pose.y;
  player.z = pose.z;
  player.yaw = pose.yaw;
  player.pitch = pose.pitch ?? 0;
  player.crouched = Boolean(pose.crouched);
  player.vx = pose.vx ?? 0;
  player.vy = pose.vy ?? 0;
  player.vz = pose.vz ?? 0;
  player.noclipOrigin = null;
  player.grounded = Math.abs(player.vy) < 1e-4;
  player.edgebugSkid = false;
  player.pixelSurfing = false;
  crouchView = createCrouchView(player);
  resetViewmodelState(viewmodelState, player.grounded);
  resetStrafeTracker(strafeTracker);
  previousPose = null;
  motionBlurReset = true;
  needsDraw = true;
}

function selectMap(course, waypoint = course.checkpoints[0], placed) {
  map = course;
  checkpoint = waypoint;
  if (!map.matchSpawns && mode === 'match') mode = 'practice';
  player = spawnPlayer(mode === 'match' ? map.spawn : checkpoint);
  crouchView = createCrouchView(player);
  resetViewmodelState(viewmodelState, player.grounded);
  resetStrafeTracker(strafeTracker);
  previousPose = null;
  motionBlurReset = true;
  if (ghost.replay && ghost.replay.mapId !== map.id) {
    loadGhostReplay(ghost, null);
    ghost.ridePov = false;
  }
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
  fakeRoundClock = 96;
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

function renderMapCards() {
  const selectedId = $('map-choice').value;
  const available = prepared.maps.filter(row => availableMapIds.has(row.id));
  $('stat-maps').textContent = String(available.length);
  $('map-cards').replaceChildren(...available.map(row => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'map-card';
    btn.style.setProperty('--map-accent', row.accent ?? '#ff4655');
    btn.setAttribute('aria-pressed', String(row.id === selectedId));
    const loaded = maps.has(row.id);
    const top = document.createElement('div');
    top.className = 'map-card-top';
    const code = document.createElement('span');
    code.textContent = row.code.toUpperCase();
    const state = document.createElement('span');
    state.className = 'map-card-state';
    state.textContent = loaded ? 'READY' : 'AVAILABLE';
    top.append(code, state);
    const title = document.createElement('strong');
    title.textContent = row.name.toUpperCase();
    const meta = document.createElement('small');
    meta.textContent = `${row.region ?? ''} · ${row.sites ?? ''}`;
    btn.append(top, title, meta);
    btn.disabled = busy || restoringLibrary;
    btn.onclick = () => {
      $('map-choice').value = row.id;
      void ensureMenuMap(row);
    };
    return btn;
  }));
}

function renderArmory() {
  const loadout = match ?? practiceLoadout;
  if (!loadout) return;
  elements['buy-round'].textContent = match ? `${map.name} · Round ${match.round}` : `${map.name} · Practice & Skins`;
  $('buy-done').textContent = match ? 'PLAY ROUND' : 'RESUME';

  const slots = [...localWeapons.keys(), KESTREL_SLOT].sort((a, b) => a - b);
  const filtered = slots.filter(index => {
    const cat = WEAPONS[index]?.category;
    if (armoryCategory === 'all') return true;
    if (armoryCategory === 'Shotgun') return cat === 'Shotgun' || cat === 'Heavy';
    return cat === armoryCategory;
  });
  elements.weapons.replaceChildren(...filtered.map(index => {
    const item = WEAPONS[index];
    const button = document.createElement('button');
    button.type = 'button';
    const title = document.createElement('strong');
    title.textContent = item.name;
    const category = document.createElement('small');
    const skinCount = cosmeticCatalog.skins.filter(s => s.slot === index).length;
    category.textContent = index === KESTREL_SLOT ? 'Sniper · Bolt-action' : `${item.category}${skinCount ? ` · ${skinCount} skins` : ''}`;
    button.append(title, category);
    const activeSkin = activeSkinNames.get(index);
    if (activeSkin) {
      const badge = document.createElement('span');
      badge.className = 'skin-pill';
      badge.textContent = activeSkin;
      button.append(badge);
    }
    button.setAttribute('aria-pressed', String(index === loadout.weapon));
    button.onclick = () => {
      armoryFocusedSlot = index;
      const priorWeapon = loadout.weapon;
      if (equipWeapon(loadout, index)) {
        if (loadout.weapon !== priorWeapon) {
          lastWeaponSlot = priorWeapon;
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

  // Render Skin Drawer for focused slot
  const focused = WEAPONS[armoryFocusedSlot] ? armoryFocusedSlot : loadout.weapon;
  $('skin-weapon-title').textContent = weaponBaseName(focused).toUpperCase();
  const skins = cosmeticCatalog.skins.filter(s => s.slot === focused);
  const activeKey = selectedSkinBySlot.get(focused) ?? 'stock';
  const skinButtons = [];

  const stockBtn = document.createElement('button');
  stockBtn.type = 'button';
  stockBtn.setAttribute('aria-pressed', String(activeKey === 'stock'));
  const stName = document.createElement('span');
  stName.textContent = focused === FIREFLY_SLOT ? 'Default Prepared Melee' : `Standard ${weaponBaseName(focused)}`;
  const stTag = document.createElement('small');
  stTag.textContent = 'STOCK';
  stockBtn.append(stName, stTag);
  stockBtn.onclick = () => { void applyCosmeticSkin(focused, 'stock'); };
  skinButtons.push(stockBtn);

  for (const skin of skins) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('aria-pressed', String(activeKey === skin.key));
    const nm = document.createElement('span');
    nm.textContent = skin.name;
    const tag = document.createElement('small');
    tag.textContent = skin.hasRoute ? 'NATIVE ANIMS' : 'SKIN';
    btn.append(nm, tag);
    btn.onclick = () => {
      equipWeapon(loadout, focused);
      rememberPracticeWeapon(focused);
      void applyCosmeticSkin(focused, skin.key);
    };
    skinButtons.push(btn);
  }
  $('skin-list').replaceChildren(...skinButtons);
}

function refreshCheckpointsUi() {
  const stack = getCpStack();
  const list = $('cp-list');
  if (stack.entries.length === 0) {
    list.replaceChildren(new Option('No saved checkpoints yet (Press C)', ''));
    list.disabled = true;
  } else {
    list.replaceChildren(...stack.entries.map((entry, idx) => new Option(`${idx + 1}. ${entry.name}`, String(idx))));
    list.value = String(Math.max(0, stack.index));
    list.disabled = false;
  }
  $('cp-load').disabled = stack.entries.length === 0;
  $('cp-prev').disabled = stack.entries.length < 2;
  $('cp-next').disabled = stack.entries.length < 2;
  $('cp-undo').disabled = !stack.undo;
  $('cp-clear').disabled = stack.entries.length === 0;
  $('kz-cp-badge').textContent = stack.entries.length ? `CP ${stack.index + 1}/${stack.entries.length}` : 'CP 0/0';
}

function refreshGhostUi() {
  const hasGhost = Boolean(ghost.replay);
  $('ghost-play-toggle').disabled = !hasGhost;
  $('ghost-ride-toggle').disabled = !hasGhost;
  $('settings-ghost-to-director').disabled = !hasGhost || busy || Boolean(recorder);
  $('move-rec-toggle').textContent = moveRecorder ? '■ Stop Move Rec (F6)' : '● Record Run (F6)';
  $('ghost-play-toggle').textContent = ghost.playing ? 'Ⅱ Pause Ghost (F7)' : '▶ Ghost (F7)';
  $('ghost-ride-toggle').setAttribute('aria-pressed', String(ghost.ridePov));
  $('ghost-status').textContent = moveRecorder
    ? `Recording movement run (${clock(moveRecordedTicks * TICK)})… press F6 to finish.`
    : hasGhost
      ? `Ghost loaded (${clock(replayDuration(ghost.replay))}) · ${ghost.playing ? 'Playing' : 'Paused'}${ghost.ridePov ? ' · Riding POV' : ''}`
      : 'Press F6 in-game to record a movement line, then F7 to race your ghost or send it to Director.';
  const ghostBadge = $('kz-ghost-badge');
  ghostBadge.hidden = !moveRecorder && !hasGhost;
  ghostBadge.textContent = moveRecorder
    ? `MOVE REC ${clock(moveRecordedTicks * TICK)}`
    : ghost.ridePov ? 'RIDING GHOST POV' : ghost.playing ? `GHOST ${clock(ghost.time)}` : 'GHOST READY';
}

function refresh() {
  needsDraw = true;
  const available = reviewing && Boolean(replay) && !busy;
  const settingsOpen = !atMenu && !reviewing && overlay === 'settings';
  if (!settingsOpen && binding) {
    binding = null;
    $('binding-status').textContent = 'Select a binding to change it.';
  }
  const screenClass = atMenu ? 'screen-menu' : reviewing ? (reviewDetails ? 'screen-review' : 'screen-handoff') : 'screen-live';
  document.body.className = `${screenClass} hud-${hudStyle}`;
  elements['take-ready'].hidden = !reviewing || reviewDetails;
  elements['stage-map'].textContent = map?.name ?? 'Haven';
  elements['stage-mode'].textContent = reviewing ? 'Replay studio' : mode === 'match' ? '5v5 tactical bots' : hudStyle === 'valorant' ? 'Clip studio' : 'CS:GO KZ sandbox';
  $('pause-heading').textContent = `${map?.name?.toUpperCase() ?? 'HAVEN'} // CONFIG`;
  elements.pause.hidden = !settingsOpen;
  elements.buy.hidden = atMenu || reviewing || overlay !== 'buy';
  elements.engage.disabled = busy || reviewing;
  const hideRec = hudStyle === 'valorant' && $('clean-rec-hud').checked;
  elements['rec-live'].hidden = (!recorder && !moveRecorder) || (hideRec && Boolean(recorder) && !moveRecorder);
  $('rec-label').textContent = recorder ? 'CLIP REC' : 'MOVE REC';
  elements.record.disabled = busy || reviewing || atMenu;
  elements.record.replaceChildren(document.createElement('i'), document.createTextNode(recorder ? ' Stop take ' : ' Record take '), document.createElement('kbd'));
  elements.record.firstElementChild.className = 'rec-dot';
  elements.record.lastElementChild.textContent = 'F9';
  for (const id of ['seek', 'play', 'camera', 'rate', 'mark-in', 'mark-out', 'live', 'save', 'director',
    'video', 'review-save', 'review-director', 'review-take', 'resume-take']) $(id).disabled = !available;
  $('review-menu').disabled = $('return-menu').disabled = busy;
  const missing = missingHavenAssets();
  $('play-haven').disabled = busy || restoringLibrary || missing.length > 0;
  $('play-sub').textContent = restoringLibrary ? 'LOADING PACK…' : busy ? 'PREPARING MAP…' : `${chosenMap().name.toUpperCase()} · ${lobbyMode === 'clip' ? 'CLIP STUDIO' : lobbyMode === 'match' ? '5V5 BOTS' : 'CS:GO KZ'}`;
  $('map-choice').disabled = busy || restoringLibrary;
  $('haven-status').textContent = restoringLibrary ? 'Loading prepared maps & armory…' : startupError;
  $('haven-status').hidden = !restoringLibrary && !startupError;
  $('save-fps-log').disabled = busy || !frameLog.latest();
  elements.practice.disabled = busy || reviewing || Boolean(recorder);
  $('clip-mode').disabled = elements.practice.disabled;
  elements.match.disabled = elements.practice.disabled || !map?.matchSpawns;
  elements.practice.setAttribute('aria-pressed', String(mode === 'practice' && hudStyle !== 'valorant'));
  $('clip-mode').setAttribute('aria-pressed', String(mode === 'practice' && hudStyle === 'valorant'));
  elements.match.setAttribute('aria-pressed', String(mode === 'match'));
  for (const btn of document.querySelectorAll('[data-lobby-mode]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.lobbyMode === lobbyMode));
  }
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
  if (overlay === 'buy') renderArmory();
  elements.checkpoints.replaceChildren(...(map?.checkpoints ?? []).map(point => new Option(point.name, point.id)));
  elements.checkpoints.value = checkpoint?.id ?? '';
  elements['route-info'].textContent = checkpoint?.description ?? '';
  const mapOptions = prepared.maps.filter(row => availableMapIds.has(row.id)).map(row => new Option(row.name, row.id));
  $('live-map-switch').replaceChildren(...mapOptions);
  if (map) $('live-map-switch').value = map.id;
  elements['sensitivity-value'].textContent = Number(elements.sensitivity.value).toFixed(2);
  $('strafe-tilt-val').textContent = Number($('strafe-tilt').value).toFixed(2);
  $('motion-blur-val').textContent = Number($('motion-blur').value).toFixed(2);
  $('sfx-volume-val').textContent = `${Math.round($('sfx-volume').valueAsNumber * 100)}%`;
  for (const btn of document.querySelectorAll('[data-blur-preset]')) {
    btn.setAttribute('aria-pressed', String(Math.abs(Number(btn.dataset.blurPreset) - Number($('motion-blur').value)) < 0.03));
  }
  for (const [action, code] of Object.entries(bindings)) {
    const button = $(`${action}-bind`);
    button.textContent = binding === action ? 'Waiting…' : movementKeyLabel(code);
    button.setAttribute('aria-pressed', String(binding === action));
  }
  syncPhysicsReadouts();
  syncCrosshairControls();
  refreshCheckpointsUi();
  refreshGhostUi();
  renderMapCards();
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
  const targetMap = maps.get(take.mapId);
  if (!targetMap) throw new Error(`Load map "${take.mapId}" before opening this take.`);
  map = targetMap;
  checkpoint = map.checkpoints.find(point => point.id === take.checkpointId) ?? map.checkpoints[0];
  const bhopCount = replay.events.filter(e => e.type === 'bhop').length;
  const jbCount = replay.events.filter(e => e.type === 'jumpbug').length;
  const ebCount = replay.events.filter(e => e.type === 'edgebug').length;
  const statBits = [map.name.toUpperCase(), clock(trimOut)];
  if (bhopCount) statBits.push(`${bhopCount} BHOP`);
  if (jbCount) statBits.push(`${jbCount} JB`);
  if (ebCount) statBits.push(`${ebCount} EB`);
  elements['take-summary'].textContent = statBits.join('  ·  ');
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
  recorder = createRecorder({ mapId: map.id, checkpointId: checkpoint.id, tickRate: TICK_RATE, quickEquip: true });
  recordedTicks = 0;
  elements['rec-time'].textContent = clock(0);
  recorder.capture(gameplayPose(), [], combatSnapshot());
  tell();
  refresh();
  if (!active()) lock();
}

function toggleMoveRecorder() {
  if (atMenu || reviewing || busy) return;
  if (moveRecorder) {
    stopMoveRecorder(true);
    return;
  }
  moveRecorder = createRecorder({ mapId: map.id, checkpointId: checkpoint.id, tickRate: TICK_RATE, quickEquip: true });
  moveRecordedTicks = 0;
  moveRecorder.capture(gameplayPose(), [], combatSnapshot());
  toast('Movement recorder started (F6 to stop)');
  refresh();
}

function stopMoveRecorder(loadIntoGhost = true) {
  if (!moveRecorder) return;
  const take = moveRecorder.finish();
  moveRecorder = null;
  if (loadIntoGhost && take && replayDuration(take) > 0) {
    loadGhostReplay(ghost, take);
    ghost.loop = $('ghost-loop').checked;
    ghost.showTrail = $('ghost-trail').checked;
    toast(`Movement run saved (${clock(replayDuration(take))}) · Ghost playing!`);
  } else {
    toast('Movement recording cleared');
  }
  refresh();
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
  resetStrafeTracker(strafeTracker);
  previousPose = null;
  motionBlurReset = true;
  fakeRoundClock = 96;
  needsDraw = true;
}

function advance(yawDelta = 0) {
  const pressed = action => movementKeyPressed(inputKeys, bindings[action], inputPulses);
  const axis = (positive, negative) => Number(pressed(positive)) - Number(pressed(negative));
  const strafeInput = axis('right', 'left');
  const forwardInput = axis('forward', 'backward');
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
    toast(player.noclipOrigin ? 'Noclip ON' : 'Noclip OFF', 1.0);
  }
  preLandVy = player.vy;
  const events = canMove ? stepPlayer(player, {
    forward: forwardInput, strafe: strafeInput, yaw: player.yaw, pitch: player.pitch,
    jump: jumpPulse || pressed('jump'), crouch: pressed('crouch'),
    jumpbugAssist: pressed('jumpbug'), edgebugAssist, pixelSurf: pressed('pixelSurf'),
    pixelSurfMode: $('pixel-surf-mode').value,
  }, solids, { autoHop: $('auto-hop').checked, physics: customPhysics }) : [];
  stepCrouchView(crouchView, player, solids);
  stepStrafeTracker(strafeTracker, player, { forward: forwardInput, strafe: strafeInput }, yawDelta, events);

  // Smooth CS:GO air-strafe roll
  const tiltScale = $('strafe-tilt').valueAsNumber;
  const targetRoll = (!player.grounded && !player.noclipOrigin ? -strafeInput * 0.022 * tiltScale : -strafeInput * 0.006 * tiltScale);
  currentStrafeRoll += (targetRoll - currentStrafeRoll) * (1 - Math.exp(-TICK / 0.075));

  // Procedural movement audio
  for (const ev of events) sfx.jump(ev);
  if (!wasGroundedSfx && player.grounded && !events.length) sfx.land(preLandVy < -7.5);
  wasGroundedSfx = player.grounded;
  if (player.grounded && !player.noclipOrigin && canMove) {
    const hSpeed = Math.hypot(player.vx, player.vz);
    if (hSpeed > 1.8) {
      footstepDistance += hSpeed * TICK;
      const stride = player.crouched ? 1.55 : 2.15;
      if (footstepDistance >= stride) {
        footstepDistance = 0;
        sfx.step(player.crouched);
      }
    } else footstepDistance = 1.4;
  }

  const priorWeapon = loadout.weapon;
  const priorKills = loadout.playerKills ?? 0;
  const deferSwitch = attackBeforeSwitch && weapon !== undefined && weapon !== priorWeapon;
  const requestedWeapon = deferSwitch ? undefined : weapon;
  const target = requestedWeapon ?? priorWeapon;
  const reloadDuration = localWeapons.get(target)?.reloadSeconds;
  const supportsInspect = weaponAvailable(target);
  const ready = target === priorWeapon;
  const drawn = ready && simulated >= weaponReadyAt;
  if (drawn && canMove && usesScope(target) && scopeRequested && !loadout.reloading) {
    scopeLevel = (scopeLevel + 1) % (WEAPONS[target].zoom.length + 1);
    sfx.scope(scopeLevel);
  }
  const input = { fire: drawn && (fire || firePulse), firePressed: drawn && firePulse, secondaryAttack: drawn && secondaryAttack,
    reload: drawn && reload, weapon: requestedWeapon, canAttack: drawn, reloadSeconds: reloadDuration };
  const aim = gameplayPose();
  if (input.firePressed) mouseLook.preview(aim, elements.sensitivity.valueAsNumber * zoomSensitivity(), false);
  const wasReloading = loadout.reloading;
  if (match) stepMatch(match, aim, input);
  else stepPracticeRange(practiceLoadout, aim, input, Boolean(recorder) || $('live-bot-fire').checked);
  if (!wasReloading && loadout.reloading) sfx.reload();

  if ((loadout.playerKills ?? 0) > priorKills) {
    pushKillfeed({
      killer: $('fake-player-name').value.trim() || 'Player',
      victim: $('fake-enemy-name').value.trim() || 'Opponent',
      weaponLabel: weaponBaseName(loadout.weapon),
      headshot: true,
    });
  }

  if (canMove && loadout.health <= 0) {
    deathAt = simulated + TICK;
    player.vx = player.vy = player.vz = 0;
    mouseLook.reset();
  }
  const equipped = loadout.weapon !== priorWeapon;
  if (equipped) {
    lastWeaponSlot = priorWeapon;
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
    sfx.shot(usedWeapon, secondaryShot);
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
  fakeRoundClock = fakeRoundClock > 0.2 ? fakeRoundClock - TICK : 100;
  while (recentTracers.length && simulated - recentTracers[0].seconds >= TRACER_SECONDS) recentTracers.shift();
  if (events.some(event => event !== 'jump')) {
    elements['move-event'].textContent = events.filter(event => event !== 'jump').map(event => eventNames[event]).join(' · ');
    lastEventUntil = simulated + 1.25;
  }
  if (loadout.health > 0 && !player.noclipOrigin && player.y < map.spawn.y - 45) {
    player = spawnPlayer(mode === 'match' ? map.spawn : checkpoint);
    crouchView = createCrouchView(player);
    motionBlurReset = true;
  }
  const snap = combatSnapshot(equipped, inspected, tracer);
  if (recorder) {
    recorder.capture(gameplayPose(), events, snap);
    recordedTicks += 1;
    if (recorder.full) record();
  }
  if (moveRecorder) {
    moveRecorder.capture(gameplayPose(), events, snap);
    moveRecordedTicks += 1;
    if (moveRecorder.full) stopMoveRecorder(true);
  }
}

function switchMode(next) {
  if (recorder || reviewing) return;
  unlock();
  if (next === 'clip') {
    mode = 'practice';
    applyHudStyle('valorant');
    overlay = 'settings';
    selectMap(map);
    tell('Clip Studio active · HUD enabled. Press K to stage a killfeed, F9 to record.');
    return;
  }
  if (mode === next) {
    if (next === 'practice' && hudStyle === 'valorant') applyHudStyle('hybrid');
    refresh();
    return;
  }
  mode = next;
  if (next === 'practice' && hudStyle === 'valorant') applyHudStyle('hybrid');
  overlay = next === 'match' ? 'buy' : 'settings';
  selectMap(map);
  tell(next === 'match' ? '5v5 Tactical Bots · 1/2/3 weapons · R reloads · Enter starts next round.' : '');
}

// ── KZ Checkpoint & Teleport Actions ──
function handleSaveCp() {
  if (!map || !player || mode === 'match') return;
  const entry = saveCheckpoint(getCpStack(), player, { keepVelocity: $('cp-keep-vel').checked });
  persistCheckpoints();
  sfx.checkpoint('save');
  toast(`Saved ${entry.name}`);
  refreshCheckpointsUi();
}
function handleLoadCp(targetIndex) {
  if (!map || !player || mode === 'match') return;
  const stack = getCpStack();
  const pose = teleportToCheckpoint(stack, player, targetIndex ?? stack.index, { restoreVelocity: $('cp-keep-vel').checked });
  if (!pose) { toast('No checkpoint saved (Press C first)'); return; }
  applyTeleportPose(pose);
  sfx.checkpoint('load');
  toast(`Teleported to ${pose.name}`);
  refreshCheckpointsUi();
}
function handleUndoTp() {
  if (!map || !player || mode === 'match') return;
  const pose = undoLastTeleport(getCpStack(), player);
  if (!pose) { toast('Nothing to undo'); return; }
  applyTeleportPose(pose);
  sfx.checkpoint('load');
  toast('Undid last teleport');
  refreshCheckpointsUi();
}
function handleStepCp(delta) {
  if (!map || !player || mode === 'match') return;
  const entry = stepCheckpoint(getCpStack(), delta);
  if (!entry) return;
  handleLoadCp(getCpStack().index);
}
function handleAimTeleport() {
  if (!map || !player || mode === 'match') return;
  const spot = resolveCrosshairTeleport(map, gameplayPose(), 46);
  if (!spot) { toast('Aim at a valid floor or ledge to teleport'); return; }
  getCpStack().undo = { x: player.x, y: player.y, z: player.z, yaw: player.yaw, pitch: player.pitch, crouched: player.crouched, vx: player.vx, vy: player.vy, vz: player.vz };
  applyTeleportPose(spot);
  sfx.checkpoint('load');
  toast('Teleported to crosshair');
  refreshCheckpointsUi();
}

// ── Wire UI Event Handlers ──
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
  else tell('Target placed. Shoot to test killfeed or start recording.');
  refresh();
};
$('buy-done').onclick = lock;
$('settings-buy').onclick = openBuy;
$('return-menu').onclick = goMenu;
$('review-menu').onclick = goMenu;
elements.record.onclick = record;
elements.practice.onclick = () => switchMode('practice');
$('clip-mode').onclick = () => switchMode('clip');
elements.match.onclick = () => switchMode('match');
elements.reset.onclick = resetPosition;
elements.checkpoints.onchange = () => selectMap(map, map.checkpoints.find(point => point.id === elements.checkpoints.value), practiceLoadout?.bots);
elements.sensitivity.oninput = () => { $('sensitivity-value').textContent = Number(elements.sensitivity.value).toFixed(2); saveSettings(); };
$('auto-hop').onchange = saveSettings;
$('pixel-surf-mode').onchange = saveSettings;
$('mouse-smoothing').onchange = saveSettings;
$('raw-mouse').onchange = saveSettings;
$('left-hand').onchange = () => { needsDraw = true; saveSettings(); };
$('strafe-tilt').oninput = () => { $('strafe-tilt-val').textContent = Number($('strafe-tilt').value).toFixed(2); saveSettings(); };
$('motion-blur').oninput = () => {
  $('motion-blur-val').textContent = Number($('motion-blur').value).toFixed(2);
  needsDraw = true;
  saveSettings();
  refresh();
};
$('lobby-blur').onchange = () => {
  $('motion-blur').value = $('lobby-blur').value;
  $('motion-blur-val').textContent = Number($('motion-blur').value).toFixed(2);
  saveSettings();
};
for (const btn of document.querySelectorAll('[data-blur-preset]')) {
  btn.onclick = () => {
    $('motion-blur').value = btn.dataset.blurPreset;
    $('lobby-blur').value = btn.dataset.blurPreset;
    saveSettings();
    refresh();
  };
}
$('sfx-enabled').onchange = () => { sfx.setConfig({ enabled: $('sfx-enabled').checked }); saveSettings(); };
$('sfx-volume').oninput = () => {
  sfx.setConfig({ volume: $('sfx-volume').valueAsNumber });
  $('sfx-volume-val').textContent = `${Math.round($('sfx-volume').valueAsNumber * 100)}%`;
  saveSettings();
};
$('hud-style').onchange = () => applyHudStyle($('hud-style').value);
$('lobby-hud-style').onchange = () => applyHudStyle($('lobby-hud-style').value);
$('lobby-physics').onchange = () => applyPhysicsPreset($('lobby-physics').value);
for (const btn of document.querySelectorAll('[data-lobby-mode]')) {
  btn.onclick = () => {
    lobbyMode = btn.dataset.lobbyMode;
    if (lobbyMode === 'clip') applyHudStyle('valorant');
    else if (lobbyMode === 'practice' && hudStyle === 'valorant') applyHudStyle('hybrid');
    saveSettings();
    refresh();
  };
}
for (const btn of document.querySelectorAll('[data-physics-preset]')) {
  btn.onclick = () => applyPhysicsPreset(btn.dataset.physicsPreset);
}
$('air-accel').oninput = () => { customPhysics.airAcceleration = $('air-accel').valueAsNumber; syncPhysicsReadouts(); saveSettings(); };
$('max-speed').oninput = () => { customPhysics.maxHorizontalSpeed = $('max-speed').valueAsNumber / SOURCE_UNITS_PER_METER; syncPhysicsReadouts(); saveSettings(); };
$('gravity-scale').oninput = () => { customPhysics.gravity = $('gravity-scale').valueAsNumber; syncPhysicsReadouts(); saveSettings(); };

// Checkpoints & Movement Recorder UI buttons
$('cp-save').onclick = handleSaveCp;
$('cp-load').onclick = () => handleLoadCp(Number($('cp-list').value));
$('cp-undo').onclick = handleUndoTp;
$('cp-prev').onclick = () => handleStepCp(-1);
$('cp-next').onclick = () => handleStepCp(1);
$('cp-aim-tp').onclick = handleAimTeleport;
$('cp-list').onchange = () => { getCpStack().index = Number($('cp-list').value); refreshCheckpointsUi(); };
$('cp-clear').onclick = () => { clearCheckpoints(getCpStack()); persistCheckpoints(); refreshCheckpointsUi(); };
$('cp-keep-vel').onchange = saveSettings;
$('move-rec-toggle').onclick = toggleMoveRecorder;
$('ghost-play-toggle').onclick = () => {
  if (!ghost.replay) return;
  ghost.playing = !ghost.playing;
  refreshGhostUi();
};
$('ghost-ride-toggle').onclick = () => {
  if (!ghost.replay) return;
  ghost.ridePov = !ghost.ridePov;
  if (ghost.ridePov) ghost.playing = true;
  refreshGhostUi();
};
$('ghost-loop').onchange = () => { ghost.loop = $('ghost-loop').checked; };
$('ghost-trail').onchange = () => { ghost.showTrail = $('ghost-trail').checked; needsDraw = true; };
$('settings-ghost-to-director').onclick = () => {
  if (!ghost.replay || busy || recorder) return;
  openReplay(ghost.replay);
};

// Fake Clip HUD controls
for (const id of ['fake-score-ally', 'fake-score-enemy', 'fake-armor', 'fake-player-name', 'fake-enemy-name',
  'show-radar', 'show-kz-keys', 'speed-in-units', 'clean-rec-hud']) {
  $(id).onchange = () => { saveSettings(); refresh(); };
}
$('trigger-fake-kill').onclick = () => {
  const loadout = match ?? practiceLoadout;
  pushKillfeed({
    killer: $('fake-player-name').value.trim() || 'Player',
    victim: $('fake-enemy-name').value.trim() || 'aspas',
    weaponLabel: weaponBaseName(loadout?.weapon ?? 0),
    headshot: true,
  });
};

// Crosshair controls
for (const btn of document.querySelectorAll('[data-ch-preset]')) {
  btn.onclick = () => {
    const preset = CROSSHAIR_PRESETS[btn.dataset.chPreset];
    if (!preset) return;
    crosshairConfig = { ...preset };
    syncCrosshairControls();
    saveSettings();
  };
}
$('ch-color').onchange = () => { crosshairConfig.color = $('ch-color').value; syncCrosshairControls(); saveSettings(); };
$('ch-length').oninput = () => { crosshairConfig.length = $('ch-length').valueAsNumber; syncCrosshairControls(); saveSettings(); };
$('ch-thickness').oninput = () => { crosshairConfig.thickness = $('ch-thickness').valueAsNumber; syncCrosshairControls(); saveSettings(); };
$('ch-gap').oninput = () => { crosshairConfig.gap = $('ch-gap').valueAsNumber; syncCrosshairControls(); saveSettings(); };
$('ch-outline').onchange = () => { crosshairConfig.outline = $('ch-outline').checked; syncCrosshairControls(); saveSettings(); };
$('ch-dot').onchange = () => { crosshairConfig.dot = $('ch-dot').checked; syncCrosshairControls(); saveSettings(); };
$('ch-dynamic').onchange = () => { crosshairConfig.dynamic = $('ch-dynamic').checked; syncCrosshairControls(); saveSettings(); };

// Viewmodel presets & Agent Gloves
for (const btn of document.querySelectorAll('[data-vm-preset]')) {
  btn.onclick = () => {
    const p = VIEWMODEL_PRESETS[btn.dataset.vmPreset];
    if (!p) return;
    $('viewmodel-fov').value = p.fov;
    refreshViewmodelFov();
    viewmodelControls.forEach((ctrl, i) => {
      ctrl.value = p.offset[i];
      viewmodelOffset[i] = p.offset[i];
      ctrl.nextElementSibling.value = p.offset[i].toFixed(2);
    });
    motionControls.forEach((ctrl, i) => {
      ctrl.value = p.motion[i];
      viewmodelMotion[i] = p.motion[i];
      ctrl.nextElementSibling.textContent = p.motion[i].toFixed(2);
    });
    $('left-hand').checked = p.leftHand;
    $('strafe-tilt').value = p.strafeTilt;
    $('strafe-tilt-val').textContent = p.strafeTilt.toFixed(2);
    needsDraw = true;
    saveSettings();
  };
}
for (const id of ['agent-hands', 'buy-agent-hands', 'lobby-agent']) {
  $(id).onchange = () => { void switchAgentHands($(id).value); };
}

// Armory category tabs
for (const btn of document.querySelectorAll('[data-weapon-cat]')) {
  btn.onclick = () => {
    armoryCategory = btn.dataset.weaponCat;
    for (const tab of document.querySelectorAll('[data-weapon-cat]')) tab.setAttribute('aria-pressed', String(tab === btn));
    renderArmory();
  };
}

// Live map switcher inside Settings
$('live-map-switch').onchange = async () => {
  const def = prepared.maps.find(row => row.id === $('live-map-switch').value);
  if (!def || def.id === map?.id || busy || recorder) return;
  if (!maps.has(def.id)) {
    tell(`Loading ${def.name}…`);
    const ok = await ensureMenuMap(def);
    if (!ok) { tell(startupError || `Failed to load ${def.name}.`); return; }
  }
  tell();
  selectMap(maps.get(def.id));
};

// Settings tab navigation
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
  const boundAction = movementActionForInput(bindings, event.code);
  pulseBinding(boundAction, event.code);
  if (boundAction) return;

  if (event.code === 'KeyR') reload = true;
  else if (event.code === 'Digit1') weapon = (match ?? practiceLoadout).primaryWeapon;
  else if (event.code === 'Digit2') weapon = (match ?? practiceLoadout).sidearmWeapon;
  else if (event.code === 'Digit3' && localWeapons.has(FIREFLY_SLOT)) weapon = FIREFLY_SLOT;
  else if (event.code === 'KeyE' && weaponAvailable(lastWeaponSlot)) weapon = lastWeaponSlot;
  else if (event.code === 'KeyB') openBuy();
  else if (event.code === 'KeyC') handleSaveCp();
  else if (event.code === 'KeyT') handleLoadCp();
  else if (event.code === 'KeyU') handleUndoTp();
  else if (event.code === 'BracketLeft') handleStepCp(-1);
  else if (event.code === 'BracketRight') handleStepCp(1);
  else if (event.code === 'KeyG') handleAimTeleport();
  else if (event.code === 'F6') toggleMoveRecorder();
  else if (event.code === 'F7' && ghost.replay) { ghost.playing = !ghost.playing; toast(ghost.playing ? 'Ghost playing' : 'Ghost paused', 1.0); refreshGhostUi(); }
  else if (event.code === 'F8' && ghost.replay) { ghost.ridePov = !ghost.ridePov; if (ghost.ridePov) ghost.playing = true; toast(ghost.ridePov ? 'Riding ghost POV' : 'Back to player POV', 1.2); refreshGhostUi(); }
  else if (event.code === 'KeyH') {
    const next = HUD_STYLES[(HUD_STYLES.indexOf(hudStyle) + 1) % HUD_STYLES.length];
    applyHudStyle(next);
    toast(`HUD: ${next.toUpperCase()}`, 1.2);
  }
  else if (event.code === 'KeyK') {
    const loadout = match ?? practiceLoadout;
    pushKillfeed({
      killer: $('fake-player-name').value.trim() || 'Player',
      victim: $('fake-enemy-name').value.trim() || 'aspas',
      weaponLabel: weaponBaseName(loadout?.weapon ?? 0),
      headshot: true,
    });
  }
  else if (event.code === 'Enter' && match?.phase === 'ended') { resetPosition(); openBuy(); }
  else if (event.code === 'Enter' && practiceLoadout?.health <= 0 && !recorder) resetPosition();
}, true);

// ── Take Loading (.json) ──
for (const id of ['lobby-open-take', 'review-open-take', 'settings-open-take']) {
  $(id).onclick = () => $('take-file').click();
}
$('take-file').onchange = async () => {
  const input = $('take-file');
  const file = input.files[0];
  input.value = '';
  if (!file || busy) return;
  try {
    const text = await file.text();
    const parsed = parseReplay(text, [...availableMapIds]);
    const def = prepared.maps.find(row => row.id === parsed.mapId);
    if (def && !maps.has(def.id)) {
      const ok = await ensureMenuMap(def);
      if (!ok) throw new Error(startupError || `Could not load ${def.name}.`);
    }
    openReplay(parsed);
  } catch (error) {
    tell(error.message);
    startupError = error.message;
    refresh();
  }
};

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
  const subframes = Math.max(1, Number($('video-subframe-blur').value) || 1);
  const blurStrength = $('motion-blur').valueAsNumber;
  playing = false;
  busy = true;
  videoJob = new AbortController();
  const { signal } = videoJob;
  $('progress-box').hidden = false;
  elements.progress.value = 0;
  elements.cancel.disabled = false;
  tell(`Rendering 1080p at ${fps} fps${subframes > 1 && blurStrength > 0 ? ` (${subframes}× subframe motion blur)` : ''}…`);
  refresh();
  let encoderView;
  try {
    const glCanvas = document.createElement('canvas');
    encoderView = createRenderer(glCanvas);
    encoderView.setSize(1920, 1080, false);
    const useAccum = subframes > 1 && blurStrength > 0.01;
    const outCanvas = useAccum ? document.createElement('canvas') : glCanvas;
    let outCtx = null;
    if (useAccum) {
      outCanvas.width = 1920;
      outCanvas.height = 1080;
      outCtx = outCanvas.getContext('2d', { alpha: false });
    }
    const view = viewFor(map);
    const shutter = (1 / fps) * Math.min(1.0, Math.max(0.25, blurStrength * 0.75));
    const leftHand = $('left-hand').checked;
    const viewmodelFov = Number($('viewmodel-fov').value);
    const result = await renderVideo({
      canvas: outCanvas, duration: trimOut - trimIn, fps, signal,
      draw(seconds) {
        if (!useAccum) {
          const pose = {
            ...sampleReplay(replay, trimIn + seconds),
            viewmodelFov, viewmodelOffset, viewmodelMotion, leftHand,
            motionBlur: blurStrength,
            motionBlurReset: seconds === 0,
          };
          view.draw(encoderView, pose, elements.camera.value, trimIn + seconds);
          return;
        }
        outCtx.globalAlpha = 1;
        outCtx.fillStyle = '#000';
        outCtx.fillRect(0, 0, 1920, 1080);
        for (let i = 0; i < subframes; i++) {
          const frac = subframes === 1 ? 0 : (i / (subframes - 1)) - 0.5;
          const t = Math.max(trimIn, Math.min(trimOut, trimIn + seconds + frac * shutter));
          const pose = {
            ...sampleReplay(replay, t),
            viewmodelFov, viewmodelOffset, viewmodelMotion, leftHand,
            motionBlur: 0,
          };
          view.draw(encoderView, pose, elements.camera.value, t);
          outCtx.globalAlpha = 1 / (i + 1);
          outCtx.drawImage(glCanvas, 0, 0);
        }
        outCtx.globalAlpha = 1;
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

// ── Director Bridge Dialog ──
const directorDialog = $('director-dialog');
const directorProject = $('director-project');
const directorStatus = $('director-status');
let directorSelection = 0;
let browsedProject;
function setDirectorProject(base, request) {
  if (request !== directorSelection || !directorDialog.open) return;
  try {
    const info = inspectDirectorProject(base.text);
    directorBase = base;
    const actorSelect = $('director-actor');
    const options = [
      ...info.actors.map(actor => new Option(actor.name, actor.id)),
      new Option('+ Create new movement actor (auto-anchored)', '__new__'),
    ];
    actorSelect.replaceChildren(...options);
    actorSelect.value = info.actors.length ? info.actors[0].id : '__new__';
    $('director-start').value = info.playheadMs / 1000;
    $('director-placement').hidden = false;
    $('director-submit').disabled = false;
    directorStatus.textContent = info.actors.length
      ? `${info.name} · ${info.actors.length} actor(s), ${info.shots} shot(s) ready.`
      : `${info.name} has no actors yet — a fresh world-attached actor will be added automatically.`;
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
  directorProject.replaceChildren(new Option('Choose a Director project', ''));
  directorProject.disabled = true;
  directorStatus.textContent = 'Looking for Director projects…';
  $('director-map-help').textContent = `Place your ${map.name} movement take into a Director .mvmcine project.`;
  directorDialog.showModal();
  try {
    const projects = await window.studio.listDirectorProjects();
    if (request !== directorSelection || !directorDialog.open) return;
    directorProject.append(...projects.map(({ id, name }) => new Option(name, id)));
    directorProject.disabled = projects.length === 0;
    if (projects.length === 1) {
      directorProject.value = String(projects[0].id);
      setDirectorProject(await window.studio.readDirectorProject(Number(projects[0].id)), request);
    } else {
      directorStatus.textContent = projects.length ? `Found ${projects.length} Director projects.` : 'Use Browse to choose a saved .mvmcine project.';
    }
  } catch {
    if (request === directorSelection) directorStatus.textContent = 'Use Browse to choose a saved .mvmcine project.';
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
    const actorValue = $('director-actor').value;
    const heldSlot = replay?.frames?.[0]?.weapon ?? 0;
    const text = buildDirectorProject({
      ...directorBase,
      replay,
      actorId: actorValue,
      createActor: actorValue === '__new__',
      actorName: `${map.name} Movement Runner`,
      agentCode: selectedAgentCode,
      weaponCode: WEAPON_SLOT_CODES[heldSlot] ?? 'AK',
      exportCamera: $('director-export-camera').checked,
      cameraName: `${map.name} POV Take`,
      startMs: Math.round(Number($('director-start').value) * 1000),
      inSeconds: trimIn,
      outSeconds: trimOut,
    });
    const result = await window.studio.save({
      extension: 'mvmcine', data: text, name: takeName('director'), basePath: directorBase.basePath, openDirector: true,
    });
    if (!result) tell('Save canceled.');
    else if (result.launchError) tell(`Saved ${result.filename}. ${result.launchError}`);
    else tell(`Opened ${result.filename} in Director.`);
  } catch (error) { tell(error.message); }
  finally { busy = false; refresh(); }
};

// ── Map & Asset Bootstrapping ──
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
  startSession(maps.get(definition.id), lobbyMode);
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
  // Always prefer fresh prepared Director files so colour/material layers stay complete and up to date.
  try {
    const files = localFiles(await window.studio.readDirectorMap(definition.id));
    const model = files.find(file => file.webkitRelativePath === `${definition.directory}/scene.glb`);
    if (!model) throw new Error(`The prepared ${definition.name} scene could not be found.`);
    const entry = { id: definition.id, name: definition.name, model, manifest: '', ...await preparedLayers(files, model) };
    const { course, scene } = await prepareMap(definition, entry.manifest, entry.model, entry);
    installLocalScene(course, scene);
    await localLibrary?.putScene(entry).catch(() => {});
    return;
  } catch (freshError) {
    const cached = await localLibrary?.getScene(definition.id).catch(() => null);
    if (cached) {
      const preparedScene = await prepareMap(definition, cached.manifest, cached.model, cached).catch(() => null);
      if (preparedScene) {
        installLocalScene(preparedScene.course, preparedScene.scene);
        return;
      }
    }
    throw freshError;
  }
}

async function prepareDirectorAssets(library) {
  const files = localFiles(await window.studio.readDirectorPack());
  const povManifestFile = files.find(file => file.webkitRelativePath === 'source-pov/pov-manifest.json');
  if (povManifestFile) {
    try { povManifestData = JSON.parse((await povManifestFile.text()).replace(/^\uFEFF/, '')); } catch { /* Optional */ }
  }
  povAnimationsBlob = files.find(file => file.webkitRelativePath === 'source-pov/pov-animations.bin') ?? null;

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
  for (const [index, entry] of weaponRecords.entries()) {
    localWeapons.set(entry.slot, models[index]);
    stockWeapons.set(entry.slot, models[index]);
    stockWeaponRecords.set(entry.slot, entry);
  }

  for (const entry of records.filter(record => record.slot > FIREFLY_SLOT)) {
    try {
      const loaded = await loadWeaponRecord(entry);
      localWeapons.set(entry.slot, loaded);
      stockWeapons.set(entry.slot, loaded);
      stockWeaponRecords.set(entry.slot, entry);
      weaponRecords.push(entry);
    } catch { /* A malformed optional weapon must not block playing. */ }
  }

  const firefly = files.find(file => file.webkitRelativePath === 'source-pov/weapons/RGX-11z-Pro-Firefly.glb');
  const meleeOptions = [firefly && { slot: FIREFLY_SLOT, filename: firefly.name, model: firefly },
    records.find(entry => entry.slot === FIREFLY_SLOT)].filter(Boolean);
  for (const entry of meleeOptions) {
    try {
      const loaded = await loadWeaponRecord(entry);
      localWeapons.set(entry.slot, loaded);
      stockWeapons.set(entry.slot, loaded);
      stockWeaponRecords.set(entry.slot, entry);
      weaponRecords.push(entry);
      break;
    } catch { /* Skip malformed melee */ }
  }
  if (library) {
    await library.putHavenPack({
      scene: { id: HAVEN_ID, name: course.name, manifest, model: found.scene, ...mapLayers },
      weapons: weaponRecords,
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

function populateAgentSelectors(agents) {
  const list = agents.length ? agents : [prepared.agentCatalog[0]];
  for (const id of ['agent-hands', 'buy-agent-hands', 'lobby-agent']) {
    $(id).replaceChildren(...list.map(a => new Option(`${a.name} (${a.role})`, a.code)));
    if (list.some(a => a.code === selectedAgentCode)) $(id).value = selectedAgentCode;
  }
}

async function bootstrapAssets() {
  const library = await openLocalLibrary().catch(() => null);
  localLibrary = library;
  const additionalMapsPromise = window.studio.listDirectorMaps().catch(() => []);
  const cosmeticsPromise = window.studio.listDirectorCosmetics?.().catch(() => ({ skins: [], agents: [] })) ?? Promise.resolve({ skins: [], agents: [] });
  const directorStatusPromise = window.studio.directorStatus?.().catch(() => ({ installed: false, projectCount: 0 })) ?? Promise.resolve({ installed: false, projectCount: 0 });

  try {
    await prepareDirectorAssets(library);
  } catch (error) {
    await restoreLocalLibrary(library);
    if (missingHavenAssets().length) startupError = error.message;
  } finally {
    for (const id of await additionalMapsPromise) availableMapIds.add(id);
    const cachedMaps = await library?.listScenes().catch(() => []) ?? [];
    for (const entry of cachedMaps) availableMapIds.add(entry.id);
    $('map-choice').replaceChildren(...prepared.maps.filter(row => availableMapIds.has(row.id)).map(row => new Option(row.name, row.id)));

    cosmeticCatalog = await cosmeticsPromise;
    $('stat-skins').textContent = String(cosmeticCatalog.skins.filter(s => !s.melee).length);
    $('stat-knives').textContent = String(cosmeticCatalog.skins.filter(s => s.melee).length + (localWeapons.has(FIREFLY_SLOT) ? 1 : 0));
    populateAgentSelectors(cosmeticCatalog.agents);
    if (selectedAgentCode !== 'AggroBot' && cosmeticCatalog.agents.some(a => a.code === selectedAgentCode)) {
      await switchAgentHands(selectedAgentCode);
    }

    const dirStatus = await directorStatusPromise;
    const pill = $('director-pill');
    pill.classList.toggle('linked', dirStatus.installed);
    $('director-pill-text').textContent = dirStatus.installed
      ? `DIRECTOR LINKED · ${dirStatus.projectCount} PROJECT${dirStatus.projectCount === 1 ? '' : 'S'}`
      : 'DIRECTOR READY · BROWSE .MVMCINE';

    if (!missingHavenAssets().length) {
      const course = maps.get(HAVEN_ID);
      $('haven-status').textContent = 'Preparing Haven shaders & viewmodels…';
      const lanes = course.nearbySolids ? [[10, 3, -93], [3.9, 1, -77.5], [-9, 1.5, -82.8], [-22, 7, -32]] : [];
      await prepareMapGraphics(course, lanes, true);
    }
    restoringLibrary = false;
    refresh();
  }
}

// ── Main Simulation & Render Loop ──
let previous = performance.now();
let lastHudUpdate = -Infinity;
let lastRadarUpdate = -Infinity;
let lastCamera;
let lastViewTime;
let fpsWasRunning = false;
new ResizeObserver(() => { resized = true; }).observe(stage);

function renderValorantHud(pose, loadout) {
  const showVal = !reviewing && (hudStyle === 'valorant' || hudStyle === 'hybrid');
  $('val-hud').hidden = !showVal;
  if (!showVal) return;

  const isMatch = Boolean(match);
  const allyScore = isMatch ? match.score[0] : Number($('fake-score-ally').value) || 0;
  const enemyScore = isMatch ? match.score[1] : Number($('fake-score-enemy').value) || 0;
  const roundNum = isMatch ? match.round : allyScore + enemyScore + 1;
  const timerSec = isMatch ? Math.max(0, 150 - match.tick * TICK) : fakeRoundClock;

  $('val-score-ally').textContent = String(allyScore);
  $('val-score-enemy').textContent = String(enemyScore);
  $('val-round-label').textContent = `ROUND ${roundNum}`;
  const clockEl = $('val-round-timer');
  clockEl.textContent = roundClockLabel(timerSec);
  clockEl.classList.toggle('low', timerSec <= 20);

  // 5v5 agent pip status
  const allyAlive = isMatch ? Number(match.health > 0) + match.bots.slice(0, 4).filter(b => b.alive).length : 5;
  const enemyAlive = isMatch ? match.bots.slice(4).filter(b => b.alive).length : Math.max(1, 5 - (practiceLoadout?.bots?.filter(b => !b.alive)?.length ?? 0));
  const allyCodes = ['J', 'R', 'S', 'O', 'K'];
  const enemyCodes = ['J', 'C', 'S', 'V', 'I'];
  const buildPips = (container, codes, alive) => {
    if (container.childElementCount !== 5) {
      container.replaceChildren(...codes.map(ch => {
        const el = document.createElement('span');
        el.className = 'val-pip';
        el.textContent = ch;
        return el;
      }));
    }
    [...container.children].forEach((el, idx) => el.classList.toggle('dead', idx >= alive));
  };
  buildPips($('val-ally-pips'), allyCodes, allyAlive);
  buildPips($('val-enemy-pips'), enemyCodes, enemyAlive);

  // Vitals & Weapon
  $('val-hp').textContent = String(Math.ceil(Math.max(0, loadout.health)));
  $('val-armor').textContent = String(loadout.health > 0 ? Number($('fake-armor').value) : 0);
  const item = WEAPONS[loadout.weapon];
  $('val-ammo-mag').textContent = item.melee ? '∞' : loadout.reloading ? 'RLD' : String(loadout.ammo);
  $('val-ammo-res').textContent = item.melee ? '' : `/ ${loadout.reserve}`;
  $('val-weapon-name').textContent = item.name.toUpperCase();
  $('val-weapon-skin').textContent = (activeSkinNames.get(loadout.weapon) ?? (loadout.weapon === FIREFLY_SLOT ? weaponName(loadout.weapon) : 'STANDARD')).toUpperCase();

  // Slot strip
  $('val-slot-1').textContent = WEAPONS[loadout.primaryWeapon]?.name?.toUpperCase() ?? 'VANDAL';
  $('val-slot-2').textContent = WEAPONS[loadout.sidearmWeapon]?.name?.toUpperCase() ?? 'SHERIFF';
  $('val-slot-3').textContent = 'MELEE';
  for (const pill of document.querySelectorAll('[data-slot-pill]')) {
    const slotNum = pill.dataset.slotPill;
    const isActive = (slotNum === '1' && loadout.weapon === loadout.primaryWeapon) ||
      (slotNum === '2' && loadout.weapon === loadout.sidearmWeapon) ||
      (slotNum === '3' && loadout.weapon === FIREFLY_SLOT);
    pill.classList.toggle('active', isActive);
  }

  $('val-radar-wrap').hidden = !$('show-radar').checked;
  renderKillfeed();
}

function renderKzHud(pose) {
  const showKz = !reviewing && (hudStyle === 'kz' || hudStyle === 'hybrid');
  $('kz-hud').hidden = !showKz;
  $('kz-status-bar').hidden = !showKz || Boolean(overlay);
  if (!showKz) return;

  const speedMs = Math.hypot(pose.vx, pose.vz);
  const inUnits = $('speed-in-units').checked;
  elements.velocity.textContent = inUnits ? String(Math.round(speedMs * SOURCE_UNITS_PER_METER)) : speedMs.toFixed(1);
  $('speed-unit').textContent = inUnits ? 'u/s' : 'm/s';
  const row = $('kz-speed-row');
  row.classList.toggle('gain', strafeTracker.trend > 0);
  row.classList.toggle('loss', strafeTracker.trend < 0);

  elements.surface.textContent = pose.noclipOrigin ? 'NOCLIP' : pose.pixelSurfing ? 'SURF' : pose.edgebugSkid ? 'SLIDE' : pose.grounded ? 'GROUND' : 'AIR';
  const liveSync = strafeTracker.airborne && strafeTracker.airTicks > 3
    ? Math.round(100 * strafeTracker.syncTicks / strafeTracker.airTicks)
    : (strafeTracker.lastJump?.syncPct ?? 0);
  $('kz-sync').textContent = `SYNC ${liveSync}%`;

  const lj = $('kz-last-jump');
  if (strafeTracker.lastJump) {
    const j = strafeTracker.lastJump;
    lj.hidden = false;
    lj.textContent = `${j.kind} ${j.distanceUnits}u · PRE ${j.preSpeed} · MAX ${j.peakSpeed} · ${j.strafes}s`;
  } else {
    lj.hidden = true;
  }

  const keysEl = $('kz-keys');
  keysEl.hidden = !$('show-kz-keys').checked;
  if (!keysEl.hidden) {
    const keyMap = {
      W: movementKeyPressed(inputKeys, bindings.forward),
      A: movementKeyPressed(inputKeys, bindings.left),
      S: movementKeyPressed(inputKeys, bindings.backward),
      D: movementKeyPressed(inputKeys, bindings.right),
      CTRL: movementKeyPressed(inputKeys, bindings.crouch),
      JUMP: movementKeyPressed(inputKeys, bindings.jump),
    };
    for (const keyNode of keysEl.querySelectorAll('[data-key]')) {
      keyNode.classList.toggle('on', Boolean(keyMap[keyNode.dataset.key]));
    }
  }
}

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
      const yawDelta = Math.atan2(Math.sin(player.yaw - yaw), Math.cos(player.yaw - yaw));
      stepViewmodelState(viewmodelState, player, yawDelta, player.pitch - pitch, TICK, viewmodelMotion[2]);
      advance(yawDelta);
      ticks += 1;
    }
  }
  const simulationMs = performance.now() - simulationStart;

  // Step ghost playback in live sandbox
  let ghostPose = null;
  if (!reviewing && ghost.replay) {
    ghostPose = stepGhost(ghost, running ? elapsed : 0);
  }

  if (reviewing && playing) {
    time = Math.min(trimOut, time + elapsed * Number(elements.rate.value));
    if (time >= trimOut) playing = false;
    if (!playing || now - lastHudUpdate >= 50) updateTimeline();
  }
  const camera = reviewing ? elements.camera.value : 'pov';
  const renderTime = running ? simulated + accumulator : simulated;
  const viewTime = reviewing ? time : renderTime;
  const redraw = needsDraw || running || ghost.playing || viewTime !== lastViewTime || camera !== lastCamera;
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
  const sampled = reviewing ? sampleReplay(replay, time)
    : (ghost.ridePov && ghostPose ? { ...ghostPose, health: 100 } : {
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
      strafeTilt: currentStrafeRoll,
      ghostPose: ghost.ridePov ? null : ghostPose,
      ghostTrail: ghost.showTrail && ghost.trail.length ? ghost.trail : null,
    });
  if (running && !ghost.ridePov) mouseLook.preview(sampled, elements.sensitivity.valueAsNumber * zoomSensitivity(), $('mouse-smoothing').checked);
  const pose = {
    ...sampled,
    viewmodelFov: Number($('viewmodel-fov').value),
    viewmodelOffset,
    viewmodelMotion,
    leftHand: $('left-hand').checked,
    motionBlur: $('motion-blur').valueAsNumber,
    motionBlurReset,
    reducedDistance: $('reduced-distance').checked,
  };
  motionBlurReset = false;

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

  // Crosshair visibility + optional CS dynamic movement spread
  const chHidden = reviewing || !active() || Boolean(pose.scopeLevel) || pose.health <= 0 || (crosshairConfig.length === 0 && !crosshairConfig.dot);
  elements.crosshair.hidden = chHidden;
  if (!chHidden && crosshairConfig.dynamic) {
    const moveSpread = Math.min(10, Math.hypot(pose.vx ?? 0, pose.vz ?? 0) * 0.9 + (pose.grounded ? 0 : 4));
    applyCrosshairStyle(elements.crosshair, crosshairConfig, moveSpread);
  }

  const loadout = match ?? practiceLoadout;
  renderValorantHud(pose, loadout);
  renderKzHud(pose);
  if (!reviewing && (hudStyle === 'valorant' || hudStyle === 'hybrid') && now - lastRadarUpdate >= 80) {
    lastRadarUpdate = now;
    drawMinimap(pose);
  }

  const cleanClipMode = hudStyle === 'valorant' && $('clean-rec-hud').checked;
  $('game-keys').hidden = reviewing || Boolean(overlay) || cleanClipMode || hudStyle === 'minimal';
  $('move-event').hidden = reviewing || simulated >= lastEventUntil || hudStyle === 'valorant' || hudStyle === 'minimal';
  $('toast-msg').hidden = reviewing || simulated >= toastUntil;
  elements['rec-time'].textContent = clock((recorder ? recordedTicks : moveRecordedTicks) * TICK);
  if (ghost.playing) refreshGhostUi();

  // Fallback compact match banner ONLY when the match HUD is off and in 5v5 or eliminated
  const showFallbackMatch = !reviewing && hudStyle !== 'valorant' && hudStyle !== 'hybrid' && (Boolean(match) || loadout.health <= 0);
  $('match-hud').hidden = !showFallbackMatch;
  if (showFallbackMatch && match) {
    const round = match.phase === 'ended' ? `${match.winner === 0 ? 'Allies' : 'Opponents'} win · Enter to continue` : match.health <= 0 ? 'Eliminated · Watching round' : `${match.score[0]} – ${match.score[1]} · Round ${match.round} · ${Math.ceil(match.health)} HP`;
    $('match-hud').textContent = round;
  } else if (showFallbackMatch) {
    $('match-hud').textContent = recorder ? 'Eliminated · F9 to finish recording' : 'Eliminated · Enter to reset';
  }
}

refresh();
void bootstrapAssets();
requestAnimationFrame(frame);
