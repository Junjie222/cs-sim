import { createBlockEncoder } from './block-encoder.mjs';
import { BAKED_LIGHTING_FILE, CS_SUN_SHADOW_TAP_SHIFT, MAX_LOCAL_SCENE_TEXT_BYTES, SKY_PANORAMA_FILE } from './local-scene.mjs';
import {
  CS_BAKED_LIGHTING_DIR, CS_BAKED_LIGHTING_FILE, CS_ENVIRONMENT_FILE, CS_IRRADIANCE_RGBM_FILE, CS_STATIONARY_COOKIES_FILE,
  CS_STATIONARY_FILE, CS_STATIONARY_SHADOWS_FILE, CS_SUN_SHADOW_FILE,
} from './cs-environment.mjs';
import { openLocalLibrary } from './local-library.mjs';
import { createNativeWeaponLighting, disposeLocalWeapon, loadLocalWeapon } from './local-weapon.mjs';
import { prepareLocalMap } from './map-load.mjs';
import { portalArrival, stepAscender, stepLadder, toggleAscender } from './map-traversal.mjs';
import { loadDirectorCosmeticWeapon, loadDirectorWeapon, preparedKnifeKey, resolveDirectorWeaponFiles } from './director-weapons.mjs';
import { selectDirectorClipSlices } from './director-clips.mjs';
import { loadDirectorPlayerModel } from './director-players.mjs';
import { MOVEMENT_PRESETS, SOURCE_UNITS_PER_METER, STAND_HEIGHT, TICK, TICK_RATE, createPlayer, mirageMovement, resolvePhysics, standingPosition, stepPlayer, stepThrownGrenade, throwGrenade, toggleNoclip } from './movement.mjs';
import { bindingKeys, loadMovementBindings, mouseButtonInput, movementActionsForInput, movementKeyLabel, movementKeyPressed, rebindMovementKey, wheelInput } from './movement-bindings.mjs';
import { pistolRoundAllows, AIM_ASSIST_PRESETS, botAgentCodeForSlot, grenadeBotKills, botAnimationSnapshot, createMatch, createPracticeLoadout, createPracticeRange, cycleGrenade, ENEMY_ARMOR_MODES, equipWeapon, findAimAssistTarget, FIREFLY_SLOT, KESTREL_SLOT, MAX_PRACTICE_BOTS, P250_SLOT, USP_SLOT, infiniteAmmoEnabled, setInfiniteAmmo, matchSnapshot, placePracticeBot, refreshEnemyArmor, resetRound, respawnAllPracticeTargets, respawnPracticeTarget, respawnPracticeTargets, selectCourseTeam, setEnemyArmor, setMatchSite, shotAim, stepMatch, stepPracticeRange, traceBulletSurface, tracePracticeShot, usesScope, visibleAgentCodes, weaponFor, WEAPONS, weaponReadySeconds, weaponSupportsAimAssist } from './match.mjs';
import { createRecorder, MAX_REPLAY_TEXT_LENGTH, parseReplay, RECORDED_RECOIL_PITCH, RECORDED_RECOIL_YAW, replayDuration, sampleReplay, takeRecordedFramesJson, TRACER_SECONDS } from './replay.mjs';
import { createGaitTracker, groundBelow } from './anim-gait.mjs';
import { GLOVE_STYLES, gloveStyleId } from './gloves.mjs';
import { GLOVE_SKINS } from './glove-skins.mjs';
import { createGlovePicker } from './glove-picker.mjs';
import { applyWeaponLoadout, readPracticeSpawns, readSessionLoadouts, sessionKey, snapshotPracticeSpawns, snapshotWeaponLoadout } from './session-loadout.mjs';
import { aimWithRecoil, cameraRecoilPitch, cameraWithRecoil, createRecoil, stepRecoil } from './recoil.mjs';
import { createFlickFollow, humanFlickAngles } from './aim-humanize.mjs';
import { createFrameLog } from './frame-log.mjs';
import { buildBenchmarkTour, createBenchmarkRunner } from './benchmark.mjs';
import { createMouseLook, equivalentSourceSensitivity, lockMouse, mouseTickWindow, sourceLookSensitivity } from './mouse-look.mjs';
import { createCrouchView, stepCrouchView } from './crouch-view.mjs';
import { createRenderer, createView, findWeaponClip } from './view.mjs';
import { renderVideo, sizedVideoBitrate, videoSize, VIDEO_SIZE_TARGETS, VIDEO_SPEEDS } from './video.mjs';
import { blendOffsets, createFrameBlender, fadeAudio, fadeLevel, FADE_CHOICES, normalizeBlend } from './export-effects.mjs';
import { EXPORT_PRESET_FIELDS, EXPORT_PRESETS, matchExportPreset } from './export-presets.mjs';
import { clipTimeMap, cuesBetween, exportCueTimes, mixTakeAudio, takeSoundCues } from './take-audio.mjs';
import { captionAlpha, drawClipHud, keyBits, preloadNoticeIcons } from './clip-hud.mjs';
import { killClips, killFeedAt, killWindow, takeKills } from './kill-feed.mjs';
import { createKillFeedView } from './kill-feed-view.mjs';
import { createBuyMenu } from './buy-menu.mjs';
import { decodeFinish, loadFinishLibrary, releaseFinishTextures } from './finish-library.mjs';
import { applyWeaponFinish } from './weapon-finish.mjs';
import { createNameBook, noticeIconUrl, takeNameBook, weaponIconId } from './kill-notice.mjs';
import { isTypingTarget, keymap } from './editor-keys.mjs';
import { createEditorSettings } from './editor-settings.mjs';
import { createReplayEditor } from './replay-editor.mjs';
import { placeTrimMark } from './take-edit.mjs';
import { createEditorShell } from './editor-shell.mjs';
import { autosaveName, createAutosaver, createTakeTextCache, parseAutosaveName } from './take-autosave.mjs';
import { createFrameLimiter, createGpuQueue, IDLE_AFTER_MS, IDLE_FRAME_MS, validFrameRateLimit, validGpuQueue } from './frame-pacing.mjs';
import { createTakeManager } from './take-manager.mjs';
import { DEFAULT_LOOK, lookForMotionBlur, normalizeLook } from './editor-look.mjs';
import { normalizeUserLooks } from './look-preset.mjs';
import { createReplayKnifeCache } from './replay-knife.mjs';
import { takeViewmodelPose } from './editor-viewmodel.mjs';
import { createViewmodelState, CS2_VIEWMODEL_FOV, CS2_VIEWMODEL_X, csgoOffsetToMeters, DEFAULT_VIEWMODEL_MOTION, isCounterStrikeMap, metersToCsgoOffset, readCustomViewmodel, resetViewmodelState, stepViewmodelState, VIEWMODEL_PRESETS } from './viewmodel-motion.mjs';
import {
  clearCheckpoints, createCheckpointStack, createRoutePlayback, createRouteStore, createStrafeTracker,
  CROSSHAIR_PRESETS, deleteMovementRoute, exportMovementRoute, importMovementRoute, resetStrafeTracker,
  resolveCrosshairTeleport, routesForMap, saveCheckpoint, saveMovementRoute, selectedMovementRoute,
  startRoutePlayback, stepCheckpoint, stepRoutePlayback, stepStrafeTracker, stopRoutePlayback,
  teleportToCheckpoint, undoLastTeleport,
} from './kz-tools.mjs';
import { createSoundEngine } from './sfx.mjs';
import { calculateRoute, routeSolids } from './calculated-route.mjs';
import { cueRunboost, isOnRunboostTeammate, placeRunboostUnderPlayer, resetRunboostTeammate, runboostTeammatePose, stepRunboost } from './runboost.mjs';
import prepared from './prepared-catalog.cjs';
import { createFramePipeline, normalizeFrameSettings } from './frame-pipeline.mjs';

const $ = id => document.getElementById(id);
const elements = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
setInfiniteAmmo(true);
const stage = elements.stage;
const inputKeys = new Set();
const inputPulses = new Set();
const capturedMouseButtons = new Set();
const scenes = new Map();
const [haven] = prepared.maps;
const HAVEN_ID = haven.id;
const availableMapIds = new Set();
const { standardMaps } = prepared;
const mapsByCode = new Map(standardMaps.map(map => [map.code, map]));
let renderedUpcomingMaps;
let localLibrary;
const maps = new Map();
const localWeapons = new Map();
const localPlayers = new Map();
const stockWeapons = new Map();
const stockWeaponRecords = new Map();
const selectedSkinBySlot = new Map();
const skinRequests = new Map();
const skinLoads = new Map();
const activeSkinNames = new Map();
let replayHands;
const replayKnives = createReplayKnifeCache(async (key, code) => {
  let hands = activeAgentHands;
  if (code && hands?.code !== code) {
    if (replayHands?.code !== code) replayHands = { code, ready: readAgentHands(code) };
    hands = await replayHands.ready;
  }
  return loadCosmeticAsset(FIREFLY_SLOT, key, () => true, hands);
}, entry => {
  needsDraw = true;
  if (entry.error) tell(`Recorded knife could not load: ${entry.error.message}`);
});
const requiredSlots = [0, 1];
const frameLog = createFrameLog();
let lastFpsRowSeconds = -1;
const recentWorstFrames = [];
const mouseLook = createMouseLook();
const flickFollow = createFlickFollow();
const sfx = createSoundEngine();
const thrownGrenades = [];
let nextGrenadeId = 0;
const strafeTracker = createStrafeTracker();
const checkpointsByMap = new Map();
const routePlayback = createRoutePlayback();
const eventNames = { jump: 'Jump', bhop: 'Bunny Hop', jumpbug: 'Jumpbug', edgebug: 'Edgebug', edgejump: 'Edgejump' };
const HUD_STYLES = ['csgo', 'indicators', 'valorant', 'clean'];
const MAX_TICKS_PER_FRAME = 4;
const PHYSICS_REVISION = 2;
const HUD_REVISION = 1;
const MAX_SIM_MS_PER_FRAME = 10;

// The settings a new profile starts with
const USER_DEFAULT_SETTINGS = Object.freeze({
  forward: 'KeyW',
  backward: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  jump: 'Space',
  crouch: 'ControlLeft',
  walk: 'ShiftLeft',
  jumpbug: 'MouseMiddle',
  edgebug: 'Mouse5',
  edgejump: 'AltLeft',
  ejCrouch: true,
  inspect: 'KeyF',
  noclip: 'KeyZ',
  pixelSurf: 'Mouse4',
  autoHop: true,
  sensitivity: '0.25',
  renderScale: '1',
  upscaler: 'off',
  upscaleSharpness: 0.35,
  motionBlur: 0,
  reviewMotionBlur: 0,
  mirageContrast: 1,
  mirageSaturation: 1.10,
  mouseSmoothing: true,
  rawMouse: true,
  pixelSurfMode: 'creative',
  viewmodelFov: 68,
  viewmodelOffset: csgoOffsetToMeters(2.5, 0, -1.5),
  viewmodelMotion: [...DEFAULT_VIEWMODEL_MOTION],
  liveBotFire: false,
  autoRespawnTargets: false,
  botEsp: false,
  showFps: true,
  reducedDistance: true,
  practiceWeapon: 0,
  practicePrimary: 0,
  practiceSidearm: 1,
  physicsPreset: 'csgo-kz',
  hudStyle: 'csgo',
  lobbyMode: 'match',
  botSite: 'auto',
  agentCode: 'Wushu',
  leftHand: false,
  sfxEnabled: true,
  sfxVolume: 0.55,
  fakeScoreAlly: 8,
  fakeScoreEnemy: 6,
  fakeArmor: 50,
  fakeMoney: 800,
  fakePlayerName: 'Player',
  cleanRecHud: true,
  cpKeepVel: false,
  indShowTech: true,
  indShowSpeed: true,
  indShowTakeoff: true,
  indFont: 'Verdana',
  valShowMinimap: true,
  aimAssist: true,
  aimAssistStrength: 0.65,
  aimAssistFov: 12,
  aimAssistTarget: 'auto',
  aimAssistMagnet: true,
  aimAssistWallbang: false,
  enemyArmor: 'off',
  gloveCt: 'default',
  gloveT: 'default',
  gloveSkin: '',
});

// Director cosmetic/armory state
let povManifestData = null;
let povAnimationsBlob = null;
let cosmeticCatalog = { skins: [], agents: [] };
const skinsBySlot = new Map();
const skinsByKey = new Map();
const skinOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
let activeAgentHands = null;
let selectedAgentCode = USER_DEFAULT_SETTINGS.agentCode;
// CS:GO-style buy-menu categories. The wheel's six sectors, the 1-6 shortcuts and the
// category tabs all resolve through this one table, so a slot's kind never drifts.
// `weaponCategories` are the existing WEAPONS categories each sector owns; snipers are
// rifles and shotguns/LMGs share Heavy, matching the Counter-Strike buy menu.
const ARMORY_CATEGORIES = Object.freeze([
  Object.freeze({ id: 'pistol', label: 'Pistols', key: '1', weaponCategories: Object.freeze(['Pistol']) }),
  Object.freeze({ id: 'heavy', label: 'Heavy', key: '2', weaponCategories: Object.freeze(['Shotgun', 'Heavy']) }),
  Object.freeze({ id: 'smg', label: 'SMGs', key: '3', weaponCategories: Object.freeze(['SMG']) }),
  Object.freeze({ id: 'rifle', label: 'Rifles', key: '4', weaponCategories: Object.freeze(['Rifle', 'Sniper']) }),
  Object.freeze({ id: 'equipment', label: 'Knives', key: '5', weaponCategories: Object.freeze(['Melee']) }),
  Object.freeze({ id: 'grenade', label: 'Grenades', key: '6', weaponCategories: Object.freeze(['Grenade']) }),
]);
const ARMORY_CATEGORY_IDS = new Set(ARMORY_CATEGORIES.map(category => category.id));
const ARMORY_CATEGORY_BY_ID = new Map(ARMORY_CATEGORIES.map(category => [category.id, category]));
const ARMORY_CATEGORY_BY_KEY = new Map(ARMORY_CATEGORIES.map(category => [`Digit${category.key}`, category.id]));
const ARMORY_TAB_BY_CATEGORY = new Map([
  ['pistol', 'Pistol'], ['heavy', 'Shotgun'], ['smg', 'SMG'],
  ['rifle', 'Rifle'], ['equipment', 'Melee'], ['grenade', 'Grenade'],
]);
let armoryCategory = 'all';
let armoryFocusedSlot = 0;
let armoryMenu = null;
let armoryLoadingSlot = null;
let armorySkinPickToken = 0;
let armorySkinCache = null;
let armoryFinishLibrary = null;
let armoryFinishLibraryPromise = null;
// The buy overlay is a side panel and does not manage focus like a <dialog>, so the app moves
// focus into it, hands focus back to the control that opened it, and keeps a card selected in
// the armory through the list's re-renders. `focusOverlayState` is the last overlay value
// refresh() saw; comparing it makes open/close detection independent of which caller changed it.
let buyFocusReturn = null;
let focusOverlayState = null;
const weaponFinishes = new Map();
const weaponFinishHandles = new Map();
const weaponFinishIds = new Map();

let playerModelQueue = Promise.resolve();
let sharedPlayerData;

// Settings: what was saved, else USER_DEFAULT_SETTINGS
let stored = {};
try { stored = JSON.parse(localStorage.getItem('settings') ?? '{}') ?? {}; } catch { /* Restore defaults. */ }
if (!stored || typeof stored !== 'object' || Array.isArray(stored)) stored = {};
let settingsError = '';
if (window.studio?.loadSettings) {
  try {
    const profile = window.studio.loadSettings(stored);
    if (!profile.values) throw new Error(profile.error);
    stored = profile.values;
  } catch (error) { settingsError = 'Could not load settings. ' + error.message; }
}
const savedSettingsJson = new Map();
const sessionLoadouts = readSessionLoadouts(stored.sessionLoadouts);
const practiceSpawns = readPracticeSpawns(stored.practiceSpawns);
$('lobby-team').value = stored.lobbyTeam === 'ct' ? 'ct' : 't';
let customViewmodelPreset = readCustomViewmodel(stored.customViewmodelPreset);
if (customViewmodelPreset) savedSettingsJson.set('customViewmodelPreset', JSON.stringify(customViewmodelPreset));
let storedCheckpoints = {};
try { storedCheckpoints = JSON.parse(localStorage.getItem('kz-checkpoints') ?? '{}') ?? {}; } catch { /* Defaults */ }
let storedRoutes = [];
try { storedRoutes = JSON.parse(localStorage.getItem('movement-routes') ?? '[]') ?? []; } catch { /* Defaults */ }
const routeStore = createRouteStore(storedRoutes);
let runboostTeammate = null;
let routeDraft = { waypoints: [] };
let routeJob;
let calculatedRun;
let playedRoutePose;

let bindings = loadMovementBindings(stored, loadMovementBindings(USER_DEFAULT_SETTINGS));
let physicsPreset = MOVEMENT_PRESETS[stored.physicsPreset] ? stored.physicsPreset : USER_DEFAULT_SETTINGS.physicsPreset;
const customPhysics = { ...MOVEMENT_PRESETS[physicsPreset].physics, ...(stored.customPhysics ?? {}) };
// Revision 2 (0.29.17) corrected stop speed, step height and the KZTimer speed rules against
// CS:GO and GOKZ; refresh those fields once while keeping the player's own slider choices.
if ((stored.physicsRevision ?? 1) < PHYSICS_REVISION) {
  const preset = MOVEMENT_PRESETS[physicsPreset].physics;
  for (const key of ['stopSpeed', 'stepHeight', 'perfSpeedCap', 'prestrafe', 'ladderScale']) customPhysics[key] = preset[key];
  if (physicsPreset === 'csgo-kz') customPhysics.maxHorizontalSpeed = preset.maxHorizontalSpeed;
}
customPhysics.jumpbugBoost = resolvePhysics(customPhysics).jumpbugBoost;
const migrateHudStyle = value => {
  if (HUD_STYLES.includes(value)) return value;
  if (value === 'valorant') return 'valorant';
  if (value === 'minimal') return 'clean';
  return USER_DEFAULT_SETTINGS.hudStyle;
};
let hudStyle = stored.hudStyle ? migrateHudStyle(stored.hudStyle) : USER_DEFAULT_SETTINGS.hudStyle;
if ((stored.hudRevision ?? 0) < HUD_REVISION) {
  hudStyle = 'csgo';
  if (window.studio?.saveSettings) {
    window.studio.saveSettings({ hudStyle, hudRevision: HUD_REVISION });
    savedSettingsJson.set('hudStyle', JSON.stringify(hudStyle));
    savedSettingsJson.set('hudRevision', JSON.stringify(HUD_REVISION));
  }
}
let lobbyMode = ['practice', 'match'].includes(stored.lobbyMode) ? stored.lobbyMode : USER_DEFAULT_SETTINGS.lobbyMode;
let pistolRound = stored.pistolRound === true;
let botSite = ['auto', 'a', 'b', 'c', 'roam'].includes(stored.botSite) ? stored.botSite : USER_DEFAULT_SETTINGS.botSite;
let crosshairConfig = { ...CROSSHAIR_PRESETS['val-pro'], ...(stored.crosshair ?? {}) };
// Old profiles stored a fixed head/chest bone. Move them to the new automatic choice once; after this revision a
// deliberate Head or Chest selection is kept.
const AIM_ASSIST_TARGET_REVISION = 1;
const aimAssistTargetRevision = (stored.aimAssistTargetRevision ?? 0) >= AIM_ASSIST_TARGET_REVISION
  ? stored.aimAssistTargetRevision : AIM_ASSIST_TARGET_REVISION;
const storedAimTarget = (stored.aimAssistTargetRevision ?? 0) >= AIM_ASSIST_TARGET_REVISION
  ? stored.aimAssistTarget : 'auto';
const aimAssistConfig = {
  enabled: stored.aimAssist ?? USER_DEFAULT_SETTINGS.aimAssist,
  strength: Number.isFinite(stored.aimAssistStrength) ? Math.max(0, Math.min(1, stored.aimAssistStrength)) : USER_DEFAULT_SETTINGS.aimAssistStrength,
  fov: Number.isFinite(stored.aimAssistFov) ? Math.max(2, Math.min(90, stored.aimAssistFov)) : USER_DEFAULT_SETTINGS.aimAssistFov,
  target: ['auto', 'head', 'chest'].includes(storedAimTarget) ? storedAimTarget : USER_DEFAULT_SETTINGS.aimAssistTarget,
  magnet: stored.aimAssistMagnet ?? USER_DEFAULT_SETTINGS.aimAssistMagnet,
  wallbang: Boolean(stored.aimAssistWallbang ?? USER_DEFAULT_SETTINGS.aimAssistWallbang),
};
let enemyArmor = ENEMY_ARMOR_MODES.includes(stored.enemyArmor) ? stored.enemyArmor : USER_DEFAULT_SETTINGS.enemyArmor;
setEnemyArmor(enemyArmor);
// Older builds defaulted both sides to a skin texture painted onto gloves.
let gloveCt = stored.teamHandsV2 ? gloveStyleId(stored.gloveCt) : 'default';
let gloveT = stored.teamHandsV2 ? gloveStyleId(stored.gloveT) : 'default';
// The glove picker chooses a GLOVE_SKINS id and groups the inventory by the exported
// first-person layer (`glove`), not by the CS2 model the kit was authored for. The
// legacy gloveCt/gloveT selects above keep their bare/default/hardknuckle values.
const GLOVE_SKIN_IDS = new Set(GLOVE_SKINS.map(skin => skin.id));
let gloveSkin = typeof stored.gloveSkin === 'string' && GLOVE_SKIN_IDS.has(stored.gloveSkin) ? stored.gloveSkin : '';
let csAimAssist = stored.csAimAssist === true;
selectedAgentCode = typeof stored.agentCode === 'string' ? stored.agentCode : USER_DEFAULT_SETTINGS.agentCode;
const savedSkins = new Map(Object.entries(stored.weaponSkins ?? {})
  .filter(([slot, key]) => WEAPONS[slot] && typeof key === 'string')
  .map(([slot, key]) => [Number(slot), key]));
// The CS2 paint kit last chosen for each armory slot; it comes back when that weapon is next equipped.
const savedFinishes = new Map(Object.entries(stored.weaponFinishes ?? {})
  .filter(([slot, id]) => /^\d{1,3}$/.test(slot) && typeof id === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(id))
  .map(([slot, id]) => [Number(slot), id]));
if (!stored.weaponSkins && typeof stored.selectedKnifeSkin === 'string' && !stored.selectedKnifeSkin.startsWith('csgo:')) {
  savedSkins.set(FIREFLY_SLOT, stored.selectedKnifeSkin);
}
const csKnifeSlot = Number.isInteger(stored.csKnifeSlot) && WEAPONS[stored.csKnifeSlot]?.melee ? stored.csKnifeSlot : null;
let preferredMapId = standardMaps.some(row => row.id === stored.mapId) ? stored.mapId : HAVEN_ID;
const preferredCheckpoints = { ...stored.checkpointByMap };
const ALLOWED_IND_FONTS = ['Verdana', 'Tahoma', 'Segoe UI', 'Consolas'];
const IND_FONT_STACKS = {
  Verdana: "Verdana, Tahoma, 'Segoe UI', sans-serif",
  Tahoma: "Tahoma, Verdana, 'Segoe UI', sans-serif",
  'Segoe UI': "'Segoe UI', Tahoma, Verdana, sans-serif",
  Consolas: "Consolas, 'Cascadia Mono', monospace",
};
function applyIndicatorFont(name) {
  const safe = ALLOWED_IND_FONTS.includes(name) ? name : USER_DEFAULT_SETTINGS.indFont;
  $('ind-font').value = safe;
  document.documentElement.style.setProperty('--font-ind', IND_FONT_STACKS[safe]);
}

$('auto-hop').checked = stored.autoHop ?? USER_DEFAULT_SETTINGS.autoHop;
elements.sensitivity.value = stored.sensitivity ?? USER_DEFAULT_SETTINGS.sensitivity;
const sourceSensitivityControl = $('cs-sensitivity');
const validSourceSensitivity = value => Number.isFinite(value) && value >= 0.0001 && value <= 100;
let sourceSensitivity = validSourceSensitivity(stored.csSensitivity) ? stored.csSensitivity :
  equivalentSourceSensitivity(elements.sensitivity.valueAsNumber);
sourceSensitivityControl.value = sourceSensitivity.toFixed(4);
$('mouse-smoothing').checked = stored.mouseSmoothing ?? USER_DEFAULT_SETTINGS.mouseSmoothing;
$('cs-mouse-smoothing').checked = stored.csMouseSmoothing === true;
$('raw-mouse').checked = stored.rawMouse ?? USER_DEFAULT_SETTINGS.rawMouse;
$('allow-surf-jump').checked = stored.allowSurfJump === true;
$('surf-head-tap').checked = stored.surfHeadTap === true;
$('ej-crouch').checked = stored.ejCrouch ?? USER_DEFAULT_SETTINGS.ejCrouch;
$('pixel-surf-mode').value = stored.pixelSurfMode === 'realistic' ? 'realistic' : USER_DEFAULT_SETTINGS.pixelSurfMode;
$('render-scale').value = [...$('render-scale').options].some(option => option.value === stored.renderScale) ? stored.renderScale : USER_DEFAULT_SETTINGS.renderScale;
$('upscaler').value = ['off', 'fsr1', 'temporal'].includes(stored.upscaler) ? stored.upscaler : USER_DEFAULT_SETTINGS.upscaler;
$('upscale-sharpness').value = Number.isFinite(stored.upscaleSharpness) ? stored.upscaleSharpness : USER_DEFAULT_SETTINGS.upscaleSharpness;
const motionBlurControl = $('motion-blur');
motionBlurControl.value = Number.isFinite(stored.motionBlur) ? stored.motionBlur : USER_DEFAULT_SETTINGS.motionBlur;
const reviewMotionBlurControl = $('review-motion-blur');
reviewMotionBlurControl.value = motionBlurControl.valueAsNumber;
const reviewBotEspControl = $('review-bot-esp');
reviewBotEspControl.checked = stored.reviewBotEsp === true;
const mirageContrastControl = $('mirage-contrast');
const mirageSaturationControl = $('mirage-saturation');
const mirageGradeControls = [
  [mirageContrastControl, 'mirageContrast'],
  [mirageSaturationControl, 'mirageSaturation'],
];
for (const [control, key] of mirageGradeControls) {
  const value = Number.isFinite(stored[key]) ? stored[key] : USER_DEFAULT_SETTINGS[key];
  control.valueAsNumber = Math.max(0, Math.min(Number(control.max), value * 100));
}
$('show-fps').checked = stored.showFps ?? USER_DEFAULT_SETTINGS.showFps;
$('fps-limit').value = String(validFrameRateLimit(stored.fpsLimit));
$('latency-mode').value = String(validGpuQueue(stored.latencyMode));
$('reduced-distance').checked = stored.reducedDistance ?? USER_DEFAULT_SETTINGS.reducedDistance;
$('live-bot-fire').checked = stored.liveBotFire ?? USER_DEFAULT_SETTINGS.liveBotFire;
$('auto-respawn-targets').checked = stored.autoRespawnTargets ?? USER_DEFAULT_SETTINGS.autoRespawnTargets;
$('bot-esp').checked = stored.botEsp ?? USER_DEFAULT_SETTINGS.botEsp;
$('left-hand').checked = stored.leftHand ?? USER_DEFAULT_SETTINGS.leftHand;
$('sfx-enabled').checked = stored.sfxEnabled ?? USER_DEFAULT_SETTINGS.sfxEnabled;
$('sfx-volume').value = Number.isFinite(stored.sfxVolume) ? stored.sfxVolume : USER_DEFAULT_SETTINGS.sfxVolume;
$('fake-score-ally').value = Number.isFinite(stored.fakeScoreAlly) ? stored.fakeScoreAlly : USER_DEFAULT_SETTINGS.fakeScoreAlly;
$('fake-score-enemy').value = Number.isFinite(stored.fakeScoreEnemy) ? stored.fakeScoreEnemy : USER_DEFAULT_SETTINGS.fakeScoreEnemy;
$('fake-armor').value = ['0', '25', '50'].includes(String(stored.fakeArmor)) ? String(stored.fakeArmor) : String(USER_DEFAULT_SETTINGS.fakeArmor);
$('enemy-armor').value = enemyArmor;
for (const id of ['glove-ct', 'glove-t']) {
  $(id).replaceChildren(...GLOVE_STYLES.map(style => new Option(style.id === 'default' ? (id === 'glove-ct' ? 'CT · Hardknuckle' : 'T · Fingerless') : style.name, style.id)));
}
$('glove-ct').value = gloveCt;
$('glove-t').value = gloveT;

// A picked inventory skin reaches view.mjs/gloves.mjs through the same team style slots the
// legacy selects feed; with no skin picked the two selects keep their own team values.
function gloveStylesForView() {
  return { ct: gloveSkin || gloveCt, t: gloveSkin || gloveT };
}

function mountGlovePicker() {
  const host = $('glove-picker');
  if (!host || typeof createGlovePicker !== 'function') return;
  // Omit styles so the picker uses GLOVE_PICKER_FAMILIES: every exported glove layer,
  // grouped by its first-person layer, with authored kits first.
  const picker = createGlovePicker({
    selected: gloveSkin,
    onSelect: skinId => {
      gloveSkin = GLOVE_SKIN_IDS.has(skinId) ? skinId : '';
      applyGloveSettings();
      saveSettings();
    },
  });
  // The picker keeps its own <style data-glove-picker>; index.html's style-src
  // lists that block's sha256, so Electron applies it without a CSP violation.
  host.replaceChildren(picker);
}
mountGlovePicker();
$('fake-money').value = Number.isFinite(stored.fakeMoney) ? stored.fakeMoney : USER_DEFAULT_SETTINGS.fakeMoney;
$('fake-player-name').value = typeof stored.fakePlayerName === 'string' && stored.fakePlayerName.trim() ? stored.fakePlayerName : USER_DEFAULT_SETTINGS.fakePlayerName;
$('clean-rec-hud').checked = stored.cleanRecHud ?? USER_DEFAULT_SETTINGS.cleanRecHud;
$('cp-keep-vel').checked = stored.cpKeepVel ?? USER_DEFAULT_SETTINGS.cpKeepVel;
$('ind-show-tech').checked = stored.indShowTech ?? USER_DEFAULT_SETTINGS.indShowTech;
$('ind-show-speed').checked = stored.indShowSpeed ?? USER_DEFAULT_SETTINGS.indShowSpeed;
$('ind-show-takeoff').checked = stored.indShowTakeoff ?? USER_DEFAULT_SETTINGS.indShowTakeoff;
applyIndicatorFont(stored.indFont ?? USER_DEFAULT_SETTINGS.indFont);
$('val-show-minimap').checked = stored.valShowMinimap ?? USER_DEFAULT_SETTINGS.valShowMinimap;
for (const [id, value] of [['video-fps', stored.videoFps],
  ['camera', stored.reviewCamera], ['rate', stored.reviewRate], ['video-resolution', stored.videoResolution],
  ['video-aspect', stored.videoAspect], ['video-quality', stored.videoQuality], ['video-speed', stored.videoSpeed],
  ['video-blend', stored.videoBlend], ['video-shutter', stored.videoShutter], ['video-fade-in', stored.videoFadeIn],
  ['video-fade-out', stored.videoFadeOut], ['video-supersample', stored.videoSupersample]]) {
  if ([...$(id).options].some(option => option.value === value)) $(id).value = value;
}
if ($('camera').value === 'path') $('camera').value = 'pov';
$('video-speedo').checked = stored.videoSpeedo === true;
$('video-keys').checked = stored.videoKeys === true;
$('video-crosshair').checked = stored.videoCrosshair === true;
$('video-killfeed').checked = stored.videoKillFeed === true;
$('video-quick-save').checked = stored.videoQuickSave === true;
$('video-audio').checked = stored.videoAudio !== false;
$('video-hide-viewmodel').checked = stored.videoHideViewmodel === true;
let editorLook = normalizeLook(stored.editorLook ?? DEFAULT_LOOK);
// Looks saved by name in the editor (look-preset.mjs).
let userLooks = normalizeUserLooks(stored.userLooks);
let replayEditor;
let editorShell;
// Movement keys held this tick, recorded into takes for the key overlay.
let tickKeys = 0;
const appliedLooks = new WeakMap();
// Puts the editor's look on a view. Depth of field takes over the view's world pass and would switch the camera motion blur
// off without a word, so while blur is on the look goes without it (see lookForMotionBlur). With effect keyframes the look is the
// one keyed for `time`; `sync` puts the playhead's look on the editor's sliders as well.
function applyLook(view, blur, time, sync = false) {
  const edited = reviewing && reviewDetails ? (Number.isFinite(time) ? replayEditor.lookAt(time, { sync }) : replayEditor.look) : DEFAULT_LOOK;
  const look = lookForMotionBlur(edited, blur);
  if (appliedLooks.get(view) === look) return;
  view.setLook(look);
  appliedLooks.set(view, look);
}
// The engine's frame pipeline (frame-pipeline.mjs): upscaling (FSR 1 or temporal), temporal anti-aliasing, supersampled
// exports and the World page's screen-space atmosphere. One pipeline serves every map's view.
let framePipeline;
// Frames to keep drawing after a change while the temporal upscaler is on, so a paused frame settles to its clean image.
const TEMPORAL_SETTLE_FRAMES = 12;
let frameSettle = 0;
const upscalerMode = () => $('upscaler').value;
/** Puts the frame settings on a view: the live upscaler, or an export's supersampling (`supersample` > 1). */
function applyFrame(view, supersample = 0) {
  framePipeline ??= createFramePipeline();
  const settings = supersample > 0
    // Exports render at their exact size; supersampling draws larger and filters down. No temporal history between frames.
    ? { mode: 'off', scale: supersample, sharpness: 0 }
    : { mode: upscalerMode(), scale: upscalerMode() === 'off' ? 1 : Number($('render-scale').value),
      sharpness: $('upscale-sharpness').valueAsNumber };
  view.setFrame?.(framePipeline, normalizeFrameSettings(settings));
}
const takeCues = new WeakMap();
// Weapon sound cues a take implies, computed once per take.
function soundCuesFor(take) {
  let cues = takeCues.get(take);
  if (!cues) takeCues.set(take, cues = takeSoundCues(take));
  return cues;
}
const cueWeapon = slot => weaponFor(map, slot);
$('hud-style').value = hudStyle;
$('lobby-hud-style').value = hudStyle;
$('lobby-mode').value = lobbyMode;
$('lobby-round').value = pistolRound ? 'pistol' : 'full';
$('runboost-dynamic').checked = stored.runboostDynamic === true;
$('lobby-physics').value = physicsPreset;
$('air-accel').value = customPhysics.airAcceleration;
$('max-speed').value = Math.round(customPhysics.maxHorizontalSpeed * SOURCE_UNITS_PER_METER);
$('gravity-scale').value = customPhysics.gravity;
$('jumpbug-boost').value = customPhysics.jumpbugBoost;

const viewmodelControls = ['x', 'y', 'z'].map(axis => $(`viewmodel-${axis}`));
const viewmodelFovControl = $('viewmodel-fov');
let cs2ViewmodelControls = false;
let viewmodelFov = USER_DEFAULT_SETTINGS.viewmodelFov;
const viewmodelOffset = [0, 1, 2].map(axis => {
  const value = stored.viewmodelOffset?.[axis];
  return Number.isFinite(value) ? value : USER_DEFAULT_SETTINGS.viewmodelOffset[axis];
});
function setViewmodelFov(value) {
  viewmodelFov = Math.round(Math.max(46, Math.min(CS2_VIEWMODEL_FOV.max, value)));
  viewmodelFovControl.min = cs2ViewmodelControls ? CS2_VIEWMODEL_FOV.min : Math.min(CS2_VIEWMODEL_FOV.min, viewmodelFov);
  viewmodelFovControl.value = viewmodelFov;
}
setViewmodelFov(Number.isFinite(stored.viewmodelFov) ? stored.viewmodelFov : USER_DEFAULT_SETTINGS.viewmodelFov);
function syncViewmodelOffsetControls() {
  const csgo = metersToCsgoOffset(viewmodelOffset);
  const { min, max } = CS2_VIEWMODEL_X;
  viewmodelControls[0].min = cs2ViewmodelControls ? min : Math.min(min, csgo[0]);
  viewmodelControls[0].max = cs2ViewmodelControls ? max : Math.max(max, csgo[0]);
  viewmodelControls.forEach((control, index) => {
    control.value = csgo[index];
    control.nextElementSibling.value = control.valueAsNumber.toFixed(1);
  });
}
syncViewmodelOffsetControls();
const motionControls = ['cl_bobamt_lat', 'cl_bobamt_vert', 'cl_bobcycle', 'viewmodel-sway', 'cl_bob_lower_amt'].map($);
const formatMotionValue = (index, val) => (index === 4 ? String(Math.round(val)) : val.toFixed(2));
const viewmodelMotion = motionControls.map((control, index) => {
  const value = stored.viewmodelMotion?.[index];
  control.value = Number.isFinite(value) ? value : USER_DEFAULT_SETTINGS.viewmodelMotion[index] ?? DEFAULT_VIEWMODEL_MOTION[index];
  return control.valueAsNumber;
});
const viewmodelState = createViewmodelState();
const sway = viewmodelState.sway;
let previousPose = null;
let motionBlurCut = true;
let lastReviewDrawTime = null;
const mapExclusiveArmory = (course = map) => Boolean(course?.weapons?.size);
const weaponAvailable = (slot, course = map) => mapExclusiveArmory(course)
  ? course.weapons.has(slot)
  : (slot === KESTREL_SLOT || localWeapons.has(slot));

sfx.setConfig({ enabled: $('sfx-enabled').checked, volume: $('sfx-volume').valueAsNumber });
window.__strafeAudio = () => sfx.getLoadedAudioStats();
// Read-only perf hook for automated FPS work: the live renderer, scene and rolling frame log.
window.__strafePerf = () => {
  const view = map && viewFor(map);
  const assets = map && {
    weapons: [...(map.weapons?.keys() ?? [])], teamModels: [...(map.teamModels?.keys() ?? [])],
    sleeves: [...(map.teamModels?.values() ?? [])].map(model => model.sleeves?.children.length ?? 0),
    gloveLayers: [...(map.gloveLayers?.keys() ?? [])], ctHands: Boolean(map.ctHands),
  };
  // Bot navigation state, for checks that bots leave spawn and reach their site.
  const bots = match?.bots.map(bot => ({ id: bot.id, team: bot.team, alive: bot.alive, role: bot.role,
    x: +bot.x.toFixed(2), y: +bot.y.toFixed(2), z: +bot.z.toFixed(2), stuck: bot.stuckTicks, path: bot.path?.length ?? 0,
    spot: bot.siteSpot && [+bot.siteSpot.x.toFixed(1), +bot.siteSpot.z.toFixed(1)], arrived: bot.siteArrived, fails: bot.replanFailCount,
    next: bot.path?.[0] && [+bot.path[0].x.toFixed(2), +bot.path[0].z.toFixed(2)], last: bot.path?.length ? [+bot.path.at(-1).x.toFixed(1), +bot.path.at(-1).z.toFixed(1)] : null,
    patrol: bot.patrolGoal && [+bot.patrolGoal.x.toFixed(1), +bot.patrolGoal.z.toFixed(1)], planAt: bot.planAt }));
  return { renderer, scene: view?.scene, camera: view?.camera, frustum: view?.frustum, raycast: view?.raycast?.bind(view), scenes: view?.debugScenes?.(), frameLog, map: map?.name, assets,
    bots, site: match?.activeSite?.id ?? match?.targetSite, tick: match?.tick,
    // Dev: open and close the buy menu without the keyboard (armory timing checks).
    openBuy: () => openBuy(), closeBuy: () => { overlay = null; refresh(); },
    // Dev: block compress RGBA pixels with the map texture encoder (encoder checks).
    encodeBlocks: async (pixels, width, height) => {
      const encoder = mapBlockEncoder();
      if (!encoder) return null;
      const bitmap = await createImageBitmap(new ImageData(new Uint8ClampedArray(pixels), width, height),
        { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      const { alpha, levels } = await encoder.encode(bitmap);
      bitmap.close();
      return { alpha, levels: levels.map(level => ({ width: level.width, height: level.height, data: Array.from(level.data) })) };
    },
    // Dev: megabytes of binary data (typed arrays, array buffers) under each part of the map, match and scene, counting
    // a shared buffer once under the first part that reaches it (memory checks).
    memoryCensus: () => {
      const seen = new Set();
      const bytesUnder = root => {
        let bytes = 0;
        const stack = [root];
        while (stack.length) {
          const value = stack.pop();
          if (!value || typeof value !== 'object' || seen.has(value)) continue;
          seen.add(value);
          if (ArrayBuffer.isView(value)) {
            if (!seen.has(value.buffer)) { seen.add(value.buffer); bytes += value.buffer.byteLength; }
            continue;
          }
          if (value instanceof ArrayBuffer) { bytes += value.byteLength; continue; }
          if (value instanceof Node || value instanceof Window || typeof value.getContext === 'function') continue;
          if (value instanceof Map || value instanceof Set) { for (const entry of value) stack.push(entry); continue; }
          for (const key in value) { try { stack.push(value[key]); } catch { /* getter */ } }
        }
        return Math.round(bytes / 1048576);
      };
      const out = {};
      const roots = [['match', match], ['map', map], ['scenes', scenes], ['maps', maps], ['localWeapons', localWeapons],
        ['localPlayers', localPlayers], ['stockWeapons', stockWeapons], ['skinLoads', skinLoads], ['weaponFinishes', weaponFinishes],
        ['checkpoints', checkpointsByMap], ['sharedPlayerData', sharedPlayerData], ['replayHands', replayHands]];
      for (const [name, root] of roots) {
        if (!root || typeof root !== 'object') continue;
        const entries = root instanceof Map ? [...root.entries()].map(([key, value]) => [String(key).slice(0, 40), value]) : Object.entries(root);
        for (const [key, value] of entries) {
          if (root instanceof Map && value && typeof value === 'object' && !ArrayBuffer.isView(value)) {
            for (const [inner, part] of Object.entries(value)) {
              const mb = bytesUnder(part);
              if (mb >= 4) out[`${name}[${key}].${inner}`] = mb;
            }
          }
          const mb = bytesUnder(value);
          if (mb >= 4) out[`${name}${root instanceof Map ? `[${key}]` : `.${key}`}`] = mb;
        }
      }
      return out;
    },
    // Dev: step the live match's bots without input (bot route checks); the player stands still and takes no damage.
    simulateBots: (seconds, sampleEvery = 0.5) => {
      if (!match) return [];
      const samples = [];
      const ticks = Math.round(seconds * TICK_RATE), every = Math.max(1, Math.round(sampleEvery * TICK_RATE));
      for (let i = 0; i < ticks; i++) {
        stepMatch(match, basePose(), {}, { playerInvulnerable: true });
        if (i % every === 0) samples.push({ tick: match.tick, bots: match.bots.map(bot => ({ id: bot.id, role: bot.role, alive: bot.alive,
          x: +bot.x.toFixed(2), z: +bot.z.toFixed(2), y: +bot.y.toFixed(2), spot: bot.siteSpot && [+bot.siteSpot.x.toFixed(1), +bot.siteSpot.z.toFixed(1)],
          arrived: bot.siteArrived, next: bot.path?.[0] && [+bot.path[0].x.toFixed(2), +bot.path[0].z.toFixed(2)], blocked: bot.blockedPoints?.length ?? 0,
          enemy: bot.visibleEnemy ? (bot.visibleEnemy === match.player ? 'player' : `bot${bot.visibleEnemy.id}`) : null,
          seen: bot.lastSeenPos && [+bot.lastSeenPos.x.toFixed(1), +bot.lastSeenPos.z.toFixed(1), match.tick - bot.lastSeenTick] })),
          player: [+match.player.x.toFixed(1), +match.player.y.toFixed(1), +match.player.z.toFixed(1)] });
      }
      return samples;
    },
    // Dev: where bots can stand along a line (nav checks).
    navProbe: (x0, z0, x1, z1, y, samples = 40) => match?.nav && Array.from({ length: samples + 1 }, (_, i) => {
      const x = x0 + (x1 - x0) * i / samples, z = z0 + (z1 - z0) * i / samples;
      const floor = match.nav.canStand(x, z, y);
      return [+x.toFixed(3), +z.toFixed(3), floor === null ? null : +floor.toFixed(3)];
    }),
    navTravel: (a, b) => match?.nav?.travel(a, b),
    // Dev: stand a bot in front of the player (bot fire and muzzle flash checks).
    placeBot: (id, distance = 6) => {
      const bot = match?.bots.find(entry => entry.id === id);
      if (!bot || !player) return null;
      Object.assign(bot, { x: player.x - Math.sin(player.yaw) * distance, y: player.y, z: player.z - Math.cos(player.yaw) * distance,
        path: [], vx: 0, vz: 0 });
      return [bot.x, bot.y, bot.z];
    },
    // Dev: turn the player toward a point (actor checks that need a bot in view).
    face: (x, z) => { if (player) { player.yaw = Math.atan2(player.x - x, player.z - z); player.pitch = 0; needsDraw = true; } },
    // Dev: play without pointer lock (off-screen render checks); input still comes from dispatched events.
    playWithoutLock: on => { devActive = on !== false; overlay = null; refresh(); return devActive; },
    // Dev: tilt the view (aim checks).
    pitch: value => { if (player) { player.pitch = value; needsDraw = true; } },
    // Dev preview of an editor look (sky checks); the next applyLook puts the session's own look back.
    previewLook: values => { view?.setLook?.(normalizeLook({ ...DEFAULT_LOOK, ...values })); if (view) appliedLooks.delete(view); } };
};
// CS map debug render modes (cs-look.mjs): 'lightmap-shadow', 'irradiance', 'roughness', 'metalness', 'normals' or 'off'.
// Moves the baked-shadow B-spline taps (texels of the sun-shadow layer; VRF's CS2 value is -1) for checks against CS2.
window.strafeCsShadowTapShift = shift => {
  if (!Number.isFinite(shift)) return CS_SUN_SHADOW_TAP_SHIFT.value;
  CS_SUN_SHADOW_TAP_SHIFT.value = shift;
  needsDraw = true;
  return shift;
};
window.strafeCsDebugView = mode => {
  const view = map && viewFor(map);
  view?.setCsDebugView?.(mode);
  needsDraw = true;
  return Boolean(view?.setCsDebugView);
};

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
const practiceWeapon = savedSlot(stored.practiceWeapon, USER_DEFAULT_SETTINGS.practiceWeapon);
const practicePrimary = savedSlot(stored.practicePrimary, USER_DEFAULT_SETTINGS.practicePrimary);
const practiceSidearm = savedSlot(stored.practiceSidearm, USER_DEFAULT_SETTINGS.practiceSidearm);
const matchWeapon = savedSlot(stored.matchWeapon, 0);
const matchPrimary = savedSlot(stored.matchPrimary, 0);
const matchSidearm = savedSlot(stored.matchSidearm, 1);
let lastWeaponSlot = 1;
let replay = null;
let pendingTake = null;
// Recent takes: the take under review is kept on disk with its edit whenever either changes (take-autosave.mjs).
const takeAutosave = createAutosaver(async (name, text) => {
  if (!window.studio?.autosaveTake) return;
  await window.studio.autosaveTake(name, text);
  void refreshTakeLibrary();
}, { onError: error => tell(`Could not keep a copy of this take: ${error?.message ?? error}`) });
const takeText = createTakeTextCache({ framesJson: takeRecordedFramesJson });
let takeAutosaveName = null;
let takeEditRevision = 0;
let takeAutosaveQuick = '';
let takeAutosaveSignature = '';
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
let fireBufferUntil = -Infinity;
let firePressedAt = 0;
let secondaryAttack = false;
let secondaryAttackHeld = false;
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
let toastUntil = 0;
let shotAt = -Infinity;
let secondaryShot = false;
const recentTracers = [];
const recentImpacts = [];
let pendingResetTeleport = false;
let reloadAt = -Infinity;
let equipAt = 0;
let weaponReadyAt = 0;
let deathAt = Infinity;
// Live third-person gait of the runner, stepped once per simulation tick with the same tracker the replay precompute
// runs over recorded frames, so live play and a replay feed the view the same `anim`.
const gaitTracker = createGaitTracker();
const JUMP_EVENT_TYPES = new Set(['jump', 'bhop', 'jumpbug', 'edgejump']);
let gaitPlayer = null;
let runnerAnim = null;
let inspectAt = -Infinity;
let inspectQueuedUntil = -Infinity;
let recoil = createRecoil();
let liveReturnSnapshot = null;
let resized = true;
let needsDraw = true;
let fakeKillStreak = 0;
let hitmarkerUntil = -Infinity;
let hitmarkerHeadshot = false;
let killBannerUntil = -Infinity;
let killBannerPopUntil = -Infinity;
let killBannerHeadshot = false;
let killBannerStreak = 0;
let lastEbHitAt = -Infinity;
let lastJbHitAt = -Infinity;
let lastEjHitAt = -Infinity;
let lastPxHitAt = -Infinity;
let takeoffSpeed = 0;
let takeoffAt = -Infinity;
let wasGroundedInd = true;
let activeSettingsPage = 'session';
const killFeedView = createKillFeedView($('val-killfeed'));
preloadNoticeIcons();

function getCpStack(mapId = map?.id) {
  if (!mapId) return createCheckpointStack();
  if (!checkpointsByMap.has(mapId)) {
    checkpointsByMap.set(mapId, createCheckpointStack(storedCheckpoints[mapId] ?? []));
  }
  return checkpointsByMap.get(mapId);
}

function persistCheckpoints() {
  try {
    const out = { ...storedCheckpoints };
    for (const [id, stack] of checkpointsByMap) out[id] = stack.entries;
    localStorage.setItem('kz-checkpoints', JSON.stringify(out));
  } catch { /* Session-only fallback */ }
}

// False when the routes could only be kept for this session (localStorage is full).
function persistRoutes() {
  try {
    localStorage.setItem('movement-routes', JSON.stringify(routeStore.routes));
    return true;
  } catch {
    // If routes grow near quota, trim oldest route and retry once.
    if (routeStore.routes.length > 1) {
      routeStore.routes.pop();
      try { localStorage.setItem('movement-routes', JSON.stringify(routeStore.routes)); return true; } catch { /* Session-only */ }
    }
    return false;
  }
}

function toast(message, seconds = 1.8) {
  $('toast-msg').textContent = message;
  toastUntil = simulated + seconds;
  $('toast-msg').hidden = false;
}

// A message over the picture that goes by itself: the clock that hides the game's toasts does not run while reviewing.
let editorToastTimer = 0;
function editorToast(message) {
  toast(message);
  clearTimeout(editorToastTimer);
  editorToastTimer = setTimeout(() => { $('toast-msg').hidden = true; }, 2400);
}

function tell(message = '') {
  for (const id of ['status', 'live-status', 'take-status']) $(id).textContent = message;
}
function spawnPlayer(point) {
  const state = createPlayer(point);
  state.grounded = true;
  return state;
}
// The yaw that faces INTO the ladder the player is on (the ladder normal points out of its face).
function ladderYawOf(climber) {
  const normal = climber.ladder?.ladder?.normal;
  return normal ? Math.atan2(normal[0], normal[1]) : undefined;
}
function stepRunnerGait(events) {
  const airborne = !player.grounded && !player.ladder;
  const floor = airborne ? groundBelow(map.nearbySolids?.(player.x, player.z, 0.5, player.y - 40, player.y + 0.2) ?? map.solids, player.x, player.y, player.z) : null;
  runnerAnim = gaitTracker.step({
    // The recorded frame carries the camera yaw (with recoil), so the live gait is measured against the same yaw.
    vx: player.vx, vy: player.vy, vz: player.vz, yaw: gameplayPose().yaw, y: player.y, grounded: player.grounded,
    crouch: crouchView.stanceBlend, keys: tickKeys, jump: events.some(type => JUMP_EVENT_TYPES.has(type)),
    ladder: Boolean(player.ladder), ladderYaw: ladderYawOf(player), groundY: floor ?? undefined,
    teleport: Boolean(player.teleport) || player !== gaitPlayer,
  }, TICK);
  gaitPlayer = player;
}
function basePose() {
  const ladderYaw = ladderYawOf(player);
  return { ...player, ladder: Boolean(player.ladder), ...(ladderYaw !== undefined && { ladderYaw }), eyeY: crouchView.eyeY, stanceBlend: crouchView.stanceBlend, scopeLevel, team: map?.team };
}
function gameplayPose() {
  return cameraWithRecoil(basePose(), recoil);
}
const zoomSensitivity = () => 1 / (WEAPONS[(match ?? practiceLoadout).weapon].zoom?.[scopeLevel - 1] ?? 1);
const lookSensitivity = counterStrike => counterStrike ? sourceLookSensitivity(sourceSensitivity) : elements.sensitivity.valueAsNumber;
const smoothLook = counterStrike => $(counterStrike ? 'cs-mouse-smoothing' : 'mouse-smoothing').checked;
function clock(seconds) {
  const cs = Math.floor(Math.max(seconds, 0) * 100 + 1e-6);
  return `${String(Math.floor(cs / 6000)).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}
function settingsSnapshot() {
  return {
    uiVersion: 3,
    ...bindings,
    autoHop: $('auto-hop').checked,
    sensitivity: elements.sensitivity.value,
    csSensitivity: sourceSensitivity,
    renderScale: $('render-scale').value,
    upscaler: $('upscaler').value,
    upscaleSharpness: $('upscale-sharpness').valueAsNumber,
    motionBlur: motionBlurControl.valueAsNumber,
    reviewMotionBlur: motionBlurControl.valueAsNumber,
    reviewBotEsp: reviewBotEspControl.checked,
    mirageContrast: mirageContrastControl.valueAsNumber / 100,
    mirageSaturation: mirageSaturationControl.valueAsNumber / 100,
    mouseSmoothing: $('mouse-smoothing').checked,
    csMouseSmoothing: $('cs-mouse-smoothing').checked,
    rawMouse: $('raw-mouse').checked,
    allowSurfJump: $('allow-surf-jump').checked,
    surfHeadTap: $('surf-head-tap').checked,
    ejCrouch: $('ej-crouch').checked,
    pixelSurfMode: $('pixel-surf-mode').value,
    viewmodelFov,
    viewmodelOffset,
    viewmodelMotion,
    ...(customViewmodelPreset && { customViewmodelPreset }),
    liveBotFire: $('live-bot-fire').checked,
    autoRespawnTargets: $('auto-respawn-targets').checked,
    botEsp: $('bot-esp').checked,
    showFps: $('show-fps').checked,
    fpsLimit: validFrameRateLimit($('fps-limit').value),
    latencyMode: validGpuQueue($('latency-mode').value),
    reducedDistance: $('reduced-distance').checked,
    practiceWeapon,
    practicePrimary,
    practiceSidearm,
    physicsPreset,
    physicsRevision: PHYSICS_REVISION,
    customPhysics,
    hudStyle,
    hudRevision: HUD_REVISION,
    lobbyMode,
    lobbyTeam: $('lobby-team').value,
    practiceSpawns,
    ...(!window.studio?.saveSessionLoadouts && { sessionLoadouts }),
    botSite,
    pistolRound,
    runboostDynamic: $('runboost-dynamic').checked,
    crosshair: crosshairConfig,
    agentCode: selectedAgentCode,
    selectedKnifeSkin: savedSkins.get(FIREFLY_SLOT) ?? null,
    weaponSkins: Object.fromEntries(savedSkins),
    weaponFinishes: Object.fromEntries(savedFinishes),
    csKnifeSlot,
    mapId: preferredMapId,
    checkpointByMap: preferredCheckpoints,
    matchWeapon, matchPrimary, matchSidearm,
    videoFps: $('video-fps').value,
    videoResolution: $('video-resolution').value,
    videoAspect: $('video-aspect').value,
    videoQuality: $('video-quality').value,
    videoSpeed: $('video-speed').value,
    videoBlend: $('video-blend').value,
    videoShutter: $('video-shutter').value,
    videoSupersample: $('video-supersample').value,
    videoFadeIn: $('video-fade-in').value,
    videoFadeOut: $('video-fade-out').value,
    videoSpeedo: $('video-speedo').checked,
    videoKeys: $('video-keys').checked,
    videoCrosshair: $('video-crosshair').checked,
    videoKillFeed: $('video-killfeed').checked,
    videoQuickSave: $('video-quick-save').checked,
    videoAudio: $('video-audio').checked,
    videoHideViewmodel: $('video-hide-viewmodel').checked,
    editorLook,
    userLooks,
    reviewCamera: elements.camera.value,
    reviewRate: elements.rate.value,
    leftHand: $('left-hand').checked,
    sfxEnabled: $('sfx-enabled').checked,
    sfxVolume: Number($('sfx-volume').value),
    fakeScoreAlly: Number($('fake-score-ally').value),
    fakeScoreEnemy: Number($('fake-score-enemy').value),
    fakeArmor: Number($('fake-armor').value),
    fakeMoney: Number($('fake-money').value),
    fakePlayerName: $('fake-player-name').value,
    cleanRecHud: $('clean-rec-hud').checked,
    cpKeepVel: $('cp-keep-vel').checked,
    indShowTech: $('ind-show-tech').checked,
    indShowSpeed: $('ind-show-speed').checked,
    indShowTakeoff: $('ind-show-takeoff').checked,
    indFont: $('ind-font').value,
    valShowMinimap: $('val-show-minimap').checked,
    aimAssist: aimAssistConfig.enabled,
    csAimAssist,
    aimAssistStrength: aimAssistConfig.strength,
    aimAssistFov: aimAssistConfig.fov,
    aimAssistTarget: aimAssistConfig.target,
    aimAssistTargetRevision,
    aimAssistMagnet: aimAssistConfig.magnet,
    aimAssistWallbang: Boolean(aimAssistConfig.wallbang),
    enemyArmor,
    teamHandsV2: true,
    gloveCt,
    gloveT,
    gloveSkin,
  };
}

function saveSettings() {
  try {
    const snapshot = settingsSnapshot();
    const changes = Object.entries(snapshot).filter(([name, value]) => JSON.stringify(value) !== savedSettingsJson.get(name));
    if (!changes.length) return true;
    if (window.studio?.saveSettingsAsync) {
      const sent = Object.fromEntries(changes);
      window.studio.saveSettingsAsync(sent).then(() => { if (settingsError.startsWith('Could not save settings.')) settingsError = ''; }, error => {
        // Forget what failed so the next save sends it again.
        for (const name of Object.keys(sent)) if (savedSettingsJson.get(name) === JSON.stringify(sent[name])) savedSettingsJson.delete(name);
        settingsError = 'Could not save settings. ' + error.message;
        tell(settingsError);
      });
    } else if (window.studio?.saveSettings) {
      const result = window.studio.saveSettings(Object.fromEntries(changes));
      if (!result.saved) throw new Error(result.error);
    } else {
      localStorage.setItem('settings', JSON.stringify(snapshot));
    }
    for (const [name, value] of changes) savedSettingsJson.set(name, JSON.stringify(value));
    settingsError = '';
    return true;
  } catch (error) {
    settingsError = 'Could not save settings. ' + error.message;
    tell(settingsError);
    return false;
  }
}

let renderer;
let graphicsRenderer = 'unreported';
try {
  renderer = createRenderer(elements.arena, Math.min(2, window.devicePixelRatio || 1), { antialias: true });
  renderer.info.autoReset = false;
  // Map bitmaps are closed after upload, so a restored context has nothing to re-upload them from.
  // Reload the window so the map decodes again instead of drawing black surfaces.
  // A GPU reset (a driver timeout, often with another game on the GPU) loses the context. When the restore will need a
  // reload, the recording in progress and the editor's latest edit are kept under Recent takes first.
  const restoreNeedsReload = () => [...scenes.values()].some(view => view.textureSourcesReleased?.());
  let workKept = Promise.resolve();
  elements.arena.addEventListener('webglcontextlost', () => {
    tell('The graphics device was reset. Recovering…');
    if (restoreNeedsReload()) workKept = keepWorkBeforeReload();
  });
  elements.arena.addEventListener('webglcontextrestored', () => {
    if (restoreNeedsReload()) void workKept.finally(() => window.studio?.reload?.());
    else tell();
  });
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

function applyGloveSettings() {
  if (!map) return;
  const view = viewFor(map);
  view?.setGloveStyles?.(gloveStylesForView());
  // New gloves bring their own arm textures and programs: prepare them now, not on the next frame of play.
  if (map.nativeArmory) void view?.warmHotbar(renderer, [...map.weapons.keys()], map.team);
  needsDraw = true;
}

function missingStartupAssets() {
  const missing = standardMaps.some(row => availableMapIds.has(row.id)) ? [] : ['prepared map'];
  if (standardMaps.some(row => row.external && row.id === $('map-choice').value && availableMapIds.has(row.id))) return missing;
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

const AIM_ASSIST_PRESET_LABELS = Object.freeze({
  off: 'Off',
  subtle: 'Subtle',
  cinematic: 'Cinematic',
  lock: 'Lock-On',
});

function aimAssistForMap() {
  if (!isCounterStrikeMap(map) || csAimAssist === aimAssistConfig.enabled) return aimAssistConfig;
  return csAimAssist ? { ...aimAssistConfig, enabled: true } : AIM_ASSIST_PRESETS.off;
}

function setAimAssistEnabled(enabled) {
  if (enabled && aimAssistConfig.strength <= 0 && !aimAssistConfig.magnet) {
    const { strength, fov, target, magnet } = AIM_ASSIST_PRESETS.cinematic;
    Object.assign(aimAssistConfig, { strength, fov, target, magnet });
  }
  if (isCounterStrikeMap(map)) csAimAssist = enabled;
  else aimAssistConfig.enabled = enabled;
}

function matchingAimAssistPreset(cfg = aimAssistForMap()) {
  if (!cfg.enabled) return 'off';
  for (const [key, preset] of Object.entries(AIM_ASSIST_PRESETS)) {
    if (key === 'off') continue;
    if (preset.enabled === cfg.enabled &&
      Math.abs(preset.strength - cfg.strength) < 0.01 &&
      Math.abs(preset.fov - cfg.fov) < 0.5 &&
      preset.target === cfg.target &&
      preset.magnet === cfg.magnet) {
      return key;
    }
  }
  return 'custom';
}

function syncAimAssistControls() {
  const current = aimAssistForMap();
  $('aim-assist').checked = Boolean(current.enabled);
  $('aim-assist-strength').value = String(aimAssistConfig.strength);
  $('aim-assist-strength-val').textContent = `${Math.round(aimAssistConfig.strength * 100)}%`;
  $('aim-assist-fov').value = String(aimAssistConfig.fov);
  $('aim-assist-fov-val').textContent = aimAssistConfig.fov >= 90 ? 'Full (90°)' : `${Math.round(aimAssistConfig.fov)}°`;
  $('aim-assist-target').value = aimAssistConfig.target;
  $('aim-assist-magnet').checked = Boolean(aimAssistConfig.magnet);
  $('aim-assist-wallbang').checked = Boolean(aimAssistConfig.wallbang);
  const activePreset = matchingAimAssistPreset(current);
  for (const btn of document.querySelectorAll('[data-aim-preset]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.aimPreset === activePreset));
  }
}

function applyAimAssistPreset(name) {
  const preset = AIM_ASSIST_PRESETS[name];
  if (!preset) return;
  const { enabled, ...settings } = preset;
  if (enabled || !isCounterStrikeMap(map)) Object.assign(aimAssistConfig, settings);
  setAimAssistEnabled(enabled);
  syncAimAssistControls();
  saveSettings();
}

function toggleAimAssist() {
  if (aimAssistForMap().enabled) {
    setAimAssistEnabled(false);
    syncAimAssistControls();
    saveSettings();
    toast('Aim Assist: OFF', 1.3);
    return;
  }
  setAimAssistEnabled(true);
  syncAimAssistControls();
  saveSettings();
  const preset = matchingAimAssistPreset();
  const label = AIM_ASSIST_PRESET_LABELS[preset] ?? 'Custom';
  toast(`Aim Assist: ON (${label} · ${Math.round(aimAssistConfig.strength * 100)}% / ${Math.round(aimAssistConfig.fov)}°)`, 1.5);
}

function activeAimAssistWorld() {
  const loadout = match ?? practiceLoadout;
  if (!loadout || loadout.health <= 0) return null;
  if (match && match.phase !== 'playing') return null;
  if (!weaponSupportsAimAssist(loadout.weapon) || loadout.reloading) return null;
  return loadout;
}

// Kill feed names: the player is themselves; everyone else is a random handle that stays the same for a bot all session
// (live) or all take (replay), and is never the player's own name.
const liveNames = { seed: Math.random().toString(36).slice(2), own: null, book: null };
const ownPlayerName = () => $('fake-player-name').value.trim() || 'Player';
function liveVictimName(botId) {
  const own = ownPlayerName();
  if (liveNames.own !== own) { liveNames.book = createNameBook(liveNames.seed, [own]); liveNames.own = own; }
  return liveNames.book(Number.isInteger(botId) && botId >= 0 ? botId : 0);
}
const replayVictimName = bot => takeNameBook(replay, ownPlayerName())(bot);
const killFeedTeam = () => (map?.team === 'ct' || map?.team === 't' ? map.team : $('lobby-team').value === 'ct' ? 'ct' : 't');
const replayKillFeedTeam = () => (replay?.team === 'ct' || replay?.team === 't' ? replay.team : killFeedTeam());
const weaponIcon = slot => weaponIconId({ name: weaponBaseName(slot), category: WEAPONS[slot]?.category });
let testKillCount = 0;

function triggerHitmarker(headshot = false) {
  hitmarkerUntil = simulated + (headshot ? 0.19 : 0.13);
  hitmarkerHeadshot = Boolean(headshot);
}

// A death notice for the live HUD. `local` is 'killer' when the player made the kill, 'victim' when they died.
function pushKillfeed({ killerName, killerTeam, victimName, victimTeam, weapon, local = 'killer', headshot = false,
  penetrate = false, noscope = false, inAir = false }) {
  killFeedView.push({ killer: { name: killerName, team: killerTeam }, victim: { name: victimName, team: victimTeam },
    weapon, headshot, penetrate, noscope, inAir, local }, simulated);
  if (local !== 'killer') return;
  fakeKillStreak = Math.min(5, fakeKillStreak + 1);
  killBannerUntil = simulated + 1.7;
  killBannerPopUntil = simulated + 0.16;
  killBannerHeadshot = Boolean(headshot);
  killBannerStreak = fakeKillStreak;
}

function renderKillfeed() {
  killFeedView.update(simulated, Math.max(0.4, (stageHeight || 1080) / 1080));
}

// The Test killfeed button and K: a headshot kill by the player on the next random handle.
function pushTestKill() {
  const loadout = match ?? practiceLoadout;
  const team = killFeedTeam();
  const slot = loadout?.weapon ?? 0;
  pushKillfeed({ killerName: ownPlayerName(), killerTeam: team, victimName: liveVictimName(testKillCount),
    victimTeam: team === 'ct' ? 't' : 'ct', weapon: weaponIcon(slot), headshot: true, noscope: usesScope(slot) && !loadout?.scoped });
  testKillCount += 1;
}

async function restoreLocalLibrary(library) {
  if (!library) return;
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
  scenes.get(course.id)?.dispose();
  const view = createView(scene, course, { localWeapons, localPlayers, gloveStyles: gloveStylesForView() });
  if (course.id === 'local-mirage') applyMirageVideoGrade(view);
  scenes.set(course.id, view);
  maps.set(course.id, course);
}

function evictMap(id) {
  const view = scenes.get(id);
  if (!view) return false;
  view.dispose();
  sfx.releaseMapWeaponAudio(maps.get(id)?.weaponAudio);
  scenes.delete(id);
  maps.delete(id);
  return true;
}

// The CS map just played stays loaded while the lobby still has it selected, so Play again starts the session instead
// of reloading the map (5-10 s). Choosing another map, LOBBY_MAP_KEEP_MS in the lobby or performance mode releases it:
// a loaded CS map holds about 1-2 GB of textures, meshes and decoded audio that other programs may want back.
const LOBBY_MAP_KEEP_MS = 3 * 60_000;
let lobbyKeptMapId = null;
let lobbyKeptTimer = null;
function keepLobbyMap(id) {
  clearTimeout(lobbyKeptTimer);
  lobbyKeptTimer = null;
  lobbyKeptMapId = id;
  if (!lobbyKeptMapId) return;
  lobbyKeptTimer = setTimeout(() => {
    lobbyKeptTimer = null;
    lobbyKeptMapId = null;
    if (atMenu && !busy) releaseUnusedMaps();
  }, LOBBY_MAP_KEEP_MS);
}

function releaseUnusedMaps(loadingId) {
  const menuMap = atMenu ? chosenMap() : null;
  // Loading another map from the menu (a take of Train while Mirage is still kept) ends the lobby keep first, so two
  // CS maps are never resident at once.
  if (lobbyKeptMapId && loadingId !== undefined && loadingId !== lobbyKeptMapId) {
    clearTimeout(lobbyKeptTimer);
    lobbyKeptTimer = null;
    lobbyKeptMapId = null;
  }
  const menuKeep = menuMap && (!menuMap.external || menuMap.id === lobbyKeptMapId) ? menuMap.id : undefined;
  const keep = new Set([loadingId, menuMap ? menuKeep : map?.id,
    liveReturnSnapshot?.map.id, pendingTake?.mapId]);
  let released = false;
  for (const id of scenes.keys()) {
    if (keep.has(id)) continue;
    if (evictMap(id)) released = true;
  }
  if (released) renderer.renderLists.dispose();
}

const cachedSceneHashes = new Map();
let fullArmoryLoaded = false;
let fullArmoryLoading = null;
const warmedMapCourses = new WeakSet();
let pendingGraphicsWarmup = null;

function cancelGraphicsWarmup() {
  graphicsWarmupRun++;
  if (pendingGraphicsWarmup !== null) {
    clearTimeout(pendingGraphicsWarmup);
    pendingGraphicsWarmup = null;
  }
}

let graphicsWarmupRun = 0;

function scheduleMapGraphicsWarmup(course) {
  cancelGraphicsWarmup();
  if (!course || warmedMapCourses.has(course)) return;
  const run = ++graphicsWarmupRun;
  const current = () => run === graphicsWarmupRun && atMenu && maps.get(chosenMap().id) === course && !warmedMapCourses.has(course);
  pendingGraphicsWarmup = setTimeout(async () => {
    pendingGraphicsWarmup = null;
    if (!current()) return;
    // Compile shaders and pre-upload decoded map textures in the lobby so turning in-game never hitches.
    const view = viewFor(course);
    const ready = await view?.prewarm?.(renderer, { uploadTextures: true, budgetMs: 8, cancelled: () => !current() }).catch(() => true);
    if (ready !== false && current()) {
      prepareMapGraphics(course);
      releaseMapTextureSources(viewFor(course));
    }
  }, 16);
}

// Compresses map colour textures on the GPU (block-encoder.mjs); one per renderer, null where the GPU cannot.
let blockEncoder = null;
let blockEncoderRenderer = null;
function mapBlockEncoder() {
  // Dev: window.__strafeUncompressedMaps = true loads maps with plain RGBA textures (memory A/B checks).
  if (window.__strafeUncompressedMaps === true) return null;
  if (blockEncoderRenderer !== renderer) {
    blockEncoder?.dispose();
    blockEncoderRenderer = renderer;
    try { blockEncoder = createBlockEncoder(renderer); } catch (error) { console.warn('Block texture encoder unavailable:', error); blockEncoder = null; }
  }
  return blockEncoder;
}

function prepareMap(definition, { manifest, model, ...layers }) {
  const collisionCache = localLibrary?.getCollision && localLibrary?.putCollision
    ? { get: id => localLibrary.getCollision(id), put: record => localLibrary.putCollision(record) }
    : undefined;
  return prepareLocalMap(definition, manifest, model, layers, renderer.extensions.has('WEBGL_multi_draw'), { collisionCache, blockEncoder: mapBlockEncoder() });
}

function weaponReloadSeconds(asset) {
  const animations = asset.firstPerson?.animations ?? asset.animations ?? [];
  return findWeaponClip(animations, 'reload')?.duration;
}

async function loadWeaponRecord(entry) {
  const hands = activeAgentHands;
  const payload = hands
    ? { ...entry, handsModel: hands.model, handsMaterials: hands.materials }
    : entry;
  const asset = entry.kind === 'director' ? await loadDirectorWeapon(payload) : await loadLocalWeapon(await entry.model.arrayBuffer());
  if (entry.kind === 'director') asset.agentCode = hands?.code ?? 'AggroBot';
  asset.reloadSeconds = weaponReloadSeconds(asset);
  if (entry.slot === FIREFLY_SLOT) asset.displayName = entry.kind === 'director' ? entry.filename : WEAPONS[FIREFLY_SLOT].name;
  return asset;
}

const weaponName = slot => map?.weapons?.get(slot)?.displayName ?? map?.nativeArmory?.entries.get(slot) ??
  localWeapons.get(slot)?.displayName ?? WEAPONS[slot].name;
const weaponBaseName = slot => map?.weapons?.get(slot)?.displayName ?? WEAPONS[slot]?.name ?? 'Weapon';

const materialBlob = ({ bytes, ...binding }) => ({
  ...binding, ...(bytes && { texture: new Blob([bytes], { type: 'image/png' }) }),
});

async function readAgentHands(code) {
  const data = await window.studio.readDirectorAgentHands(code);
  return { code: data.code, model: new Blob([data.model]), materials: data.materials.map(materialBlob) };
}

async function loadCosmeticAsset(slot, skinKey, current = () => true, hands = activeAgentHands) {
  const skin = skinsByKey.get(skinKey);
  const canonical = skin?.key ?? skinKey;
  const data = await window.studio.readDirectorCosmetic(canonical);
  if (!current()) return null;
  if (data.slot !== slot) throw new Error('The skin belongs to another weapon.');
  const images = new Map();
  const models = new Map();
  function modelBlob(bytes) {
    if (!models.has(bytes)) models.set(bytes, new Blob([bytes]));
    return models.get(bytes);
  }
  function imageBlob(bytes) {
    if (!bytes) return undefined;
    if (!images.has(bytes)) images.set(bytes, new Blob([bytes], { type: 'image/png' }));
    return images.get(bytes);
  }
  const binding = ({ bytes, maskBytes, ...material }) => ({
    ...material, texture: imageBlob(bytes), emissiveMask: imageBlob(maskBytes),
  });
  const cosmeticView = source => ({
    model: modelBlob(source.model), materials: source.materials.map(binding), primaryComponent: source.primaryComponent,
    primaryMount: source.primaryMount, attachments: source.attachments.map(({ bytes, materials, ...mount }) => ({
      ...mount, model: modelBlob(bytes), materials: materials.map(binding),
    })),
  });
  let directorClips;
  if (Array.isArray(data.clipSlices) && data.clipSlices.length) {
    directorClips = data.clipSlices.map(({ bytes, ...meta }) => ({ ...meta, data: new Blob([bytes]) }));
  } else {
    const manifest = data.animationManifest ?? povManifestData;
    const bank = data.animationBytes ? new Blob([data.animationBytes]) : povAnimationsBlob;
    const selection = manifest && bank && selectDirectorClipSlices(manifest, bank, data.weaponCode, data.route);
    directorClips = (data.animationBytes ? await selection : await selection?.catch(() => undefined))
      ?? stockWeaponRecords.get(slot)?.directorClips;
  }
  const baseRec = stockWeaponRecords.get(slot) ?? stockWeaponRecords.get(0);
  if (!hands && !baseRec?.handsModel && window.studio.readDirectorAgentHands) {
    hands = await readAgentHands(selectedAgentCode || 'AggroBot').catch(() => null);
    if (hands && hands.code === selectedAgentCode) activeAgentHands ??= hands;
  }
  const handsModel = hands?.model ?? baseRec?.handsModel;
  const handsTexture = hands ? undefined : baseRec?.handsTexture;
  const handsMaterials = hands?.materials;
  const asset = await loadDirectorCosmeticWeapon({
    slot,
    name: data.name,
    weaponCode: data.weaponCode,
    ...cosmeticView(data),
    ...(data.thirdPerson && { thirdPerson: cosmeticView(data.thirdPerson) }),
    directorClips,
    handsModel,
    handsTexture,
    handsMaterials,
  });
  if (slot === FIREFLY_SLOT && handsModel && data.route && !asset.firstPerson) {
    asset.dispose();
    throw new Error(`Could not bind ${data.name} to its prepared first-person animations.`);
  }
  asset.agentCode = hands?.code ?? 'AggroBot';
  asset.skinKey = canonical;
  asset.catalogRevision = skin?.revision;
  asset.reloadSeconds = weaponReloadSeconds(asset);
  return asset;
}

async function applyCosmeticSkin(slot, skinKey) {
  const request = Symbol();
  skinRequests.set(slot, request);
  const statusEl = $('skin-status');
  if (!skinKey || skinKey === 'stock') {
    let stock = stockWeapons.get(slot);
    const record = stockWeaponRecords.get(slot);
    if ((!stock && record) || (activeAgentHands && (stock?.skinKey || record?.kind === 'director') && stock?.agentCode !== activeAgentHands.code)) {
      try {
        const refreshed = stock?.skinKey ? await loadCosmeticAsset(slot, stock.skinKey) : await loadWeaponRecord(record);
        if (skinRequests.get(slot) !== request) { refreshed.dispose?.(); return false; }
        stock?.dispose?.();
        stockWeapons.set(slot, refreshed);
        stock = refreshed;
      } catch (error) {
        if (statusEl && skinRequests.get(slot) === request) statusEl.textContent = error.message;
        return false;
      }
    }
    if (selectedSkinBySlot.has(slot)) localWeapons.get(slot)?.dispose?.();
    selectedSkinBySlot.delete(slot);
    activeSkinNames.delete(slot);
    if (savedSkins.delete(slot)) saveSettings();
    if (stock) localWeapons.set(slot, stock);
    else localWeapons.delete(slot);
    if (statusEl) statusEl.textContent = `Equipped ${stock?.displayName ?? weaponBaseName(slot)}.`;
    needsDraw = true;
    refresh();
    return true;
  }

  if (statusEl) statusEl.textContent = 'Loading skin model & animations…';
  try {
    const current = () => skinRequests.get(slot) === request;
    const prior = skinLoads.get(slot);
    const loading = Promise.resolve(prior).catch(() => {}).then(() => current() ? loadCosmeticAsset(slot, skinKey, current) : null);
    skinLoads.set(slot, loading);
    let asset;
    try { asset = await loading; }
    finally { if (skinLoads.get(slot) === loading) skinLoads.delete(slot); }
    if (!current()) { asset?.dispose(); return false; }
    if (selectedSkinBySlot.has(slot)) localWeapons.get(slot)?.dispose?.();
    localWeapons.set(slot, asset);
    selectedSkinBySlot.set(slot, skinKey);
    activeSkinNames.set(slot, asset.displayName);
    if (savedSkins.get(slot) !== skinKey) { savedSkins.set(slot, skinKey); saveSettings(); }
    if (statusEl) statusEl.textContent = `Equipped ${asset.displayName}.`;
    needsDraw = true;
    refresh();
    return true;
  } catch (error) {
    if (statusEl && skinRequests.get(slot) === request) statusEl.textContent = error.message;
    return false;
  }
}

// A finish is a pair of three.js textures supplied by the skin menu. The app owns which finish
// each slot has selected; the replaceable material lives in weapon-finish.mjs. The handle is
// cached per slot so a refresh does not rebuild materials, and a newly equipped or reloaded
// asset is patched on the next sync.
function armoryAssetForSlot(slot) {
  // Native CS maps draw their own armory asset; local maps draw the selected Director or stock
  // asset from localWeapons. Prefer whichever one the view actually uses for the slot.
  if (map?.nativeArmory) return map.weapons?.get(slot) ?? localWeapons.get(slot) ?? null;
  return localWeapons.get(slot) ?? map?.weapons?.get(slot) ?? null;
}

function refreshWeaponFinishView(asset) {
  // The view clones a loaded weapon rig. After materials change, drop that clone so the next
  // frame rebuilds it from the patched (or restored) asset instead of drawing the old materials.
  if (asset && map) viewFor(map)?.releaseWeaponAsset?.(asset);
}

function restoreWeaponFinish(slot) {
  const entry = weaponFinishHandles.get(slot);
  if (!entry) return 0;
  weaponFinishHandles.delete(slot);
  try {
    const restored = entry.handle.restore();
    refreshWeaponFinishView(entry.asset);
    return restored;
  } catch { return 0; }
}

// ── Take finishes (editor Weapon page) ──
// While a take is reviewed, the finishes its edit names replace the player's for those slots (null = stock).
const takeFinishTextures = new Map();
let takeFinishRequest = 0;
const takeSlotCache = new WeakMap();
function takeWeaponSlots(take = replay) {
  if (!take?.frames) return [];
  if (!takeSlotCache.has(take)) {
    const slots = new Set();
    for (const frame of take.frames) if (Number.isInteger(frame.weapon) && WEAPONS[frame.weapon]) slots.add(frame.weapon);
    takeSlotCache.set(take, [...slots].sort((a, b) => a - b));
  }
  return takeSlotCache.get(take);
}
const restoringFinishes = new Set();
/** Brings back the paint kit chosen for `slot` in an earlier session, the first time that weapon is drawn. */
function restoreSavedFinish(slot) {
  const id = savedFinishes.get(slot);
  if (id === undefined || restoringFinishes.has(slot) || weaponFinishIds.has(slot)) return;
  restoringFinishes.add(slot);
  const course = map;
  void (async () => {
    try {
      if (!await loadArmoryFinishLibrary() || map !== course || weaponFinishIds.has(slot)) return;
      if (!armoryFinishRecords(slot).some(finish => String(finish.id) === id)) return;
      const textures = await decodeFinish(slot, id);
      if (map !== course || weaponFinishIds.has(slot) || savedFinishes.get(slot) !== id) return;
      weaponFinishIds.set(slot, id);
      setWeaponFinish({ slot, finish: textures });
      refresh();
    } catch (error) {
      console.warn(`Could not bring back the saved finish for slot ${slot}.`, error);
    } finally {
      restoringFinishes.delete(slot);
    }
  })();
}
function desiredWeaponFinish(slot) {
  if (reviewing && replay && takeFinishTextures.has(slot)) return takeFinishTextures.get(slot);
  const live = weaponFinishes.get(slot);
  if (!live && !reviewing && map?.nativeArmory) restoreSavedFinish(slot);
  return live ?? null;
}
/** The take's weapons for the editor's Skins list; null when the map has no finish library. */
function takeFinishWeapons() {
  if (!map?.nativeArmory) return null;
  if (!armoryFinishLibrary) void loadArmoryFinishLibrary().then(library => { if (library) replayEditor?.refreshFinishes(); });
  return takeWeaponSlots().filter(slot => !armoryFinishLibrary || armoryFinishRecords(slot).length).map(slot => ({
    slot, name: weaponBaseName(slot),
    finishes: armoryFinishLibrary ? armoryFinishRecords(slot).map(({ id, name }) => ({ id, name })) : null,
  }));
}
async function syncTakeFinishTextures() {
  const request = ++takeFinishRequest;
  // The kits the runner wore when the take was recorded, then the ones the editor's Skins list sets over them.
  const wanted = Object.entries({ ...(reviewing ? replay?.weaponFinishes : undefined), ...replayEditor?.finishes });
  const next = new Map();
  if (wanted.length && await loadArmoryFinishLibrary()) {
    for (const [key, id] of wanted) {
      const slot = Number(key);
      if (id === 'stock') { next.set(slot, null); continue; }
      try { next.set(slot, await decodeFinish(slot, id)); }
      catch (error) { console.warn(`Take finish ${id} for slot ${slot} could not load.`, error); }
      if (request !== takeFinishRequest) return;
    }
  }
  if (request !== takeFinishRequest) return;
  takeFinishTextures.clear();
  for (const [slot, finish] of next) takeFinishTextures.set(slot, finish);
  syncEquippedWeaponFinish();
  releaseSpareFinishTextures();
  needsDraw = true;
}

function syncWeaponFinish(slot) {
  if (!Number.isInteger(slot)) return false;
  const finish = desiredWeaponFinish(slot);
  const asset = armoryAssetForSlot(slot);
  const current = weaponFinishHandles.get(slot);
  if (!finish || !asset) {
    if (current) restoreWeaponFinish(slot);
    return false;
  }
  if (current?.asset === asset && current.finish === finish) return true;
  if (current) restoreWeaponFinish(slot);
  try {
    const handle = applyWeaponFinish(asset, finish);
    weaponFinishHandles.set(slot, { asset, finish, handle });
    if (handle.applied) refreshWeaponFinishView(asset);
    return handle.applied;
  } catch (error) {
    console.warn(`Could not apply the finish to armory slot ${slot}.`, error);
    return false;
  }
}

function syncEquippedWeaponFinish() {
  if (reviewing && replay) {
    // A take draws any of its weapons as it plays: each keeps its finish (the take's, else the player's) while reviewed.
    const slots = new Set(takeWeaponSlots());
    for (const slot of [...weaponFinishHandles.keys()]) if (!slots.has(slot)) restoreWeaponFinish(slot);
    for (const slot of slots) syncWeaponFinish(slot);
    return;
  }
  const loadout = match ?? practiceLoadout;
  if (!loadout) return;
  // A finish belongs to the drawn weapon, not to every asset that shares its slot. Restoring
  // the old slot keeps switching weapons from carrying a paint kit onto the previous model;
  // the remembered pair is reapplied when that slot is equipped again.
  for (const slot of [...weaponFinishHandles.keys()]) {
    if (slot !== loadout.weapon) restoreWeaponFinish(slot);
  }
  syncWeaponFinish(loadout.weapon);
}

/**
 * The finish hook the skin menu calls: `setWeaponFinish({ slot, finish })`.
 *
 * `finish` is `{ colorTexture, normalTexture? }`, the shape `applyWeaponFinish` takes, or null to
 * restore the authored materials. The selection is remembered for the slot even when its model is
 * not loaded yet; `syncEquippedWeaponFinish()` patches it as soon as the asset is equipped.
 */
function setWeaponFinish({ slot, finish } = {}) {
  const index = typeof slot === 'string' && /^\d+$/.test(slot.trim()) ? Number(slot) : slot;
  if (!Number.isInteger(index) || index < 0) return false;
  if (finish == null) {
    weaponFinishes.delete(index);
    weaponFinishIds.delete(index);
    if (savedFinishes.delete(index)) saveSettings();
    restoreWeaponFinish(index);
    releaseSpareFinishTextures();
    needsDraw = true;
    return true;
  }
  if (typeof finish !== 'object' || !finish.colorTexture?.isTexture) {
    console.warn('setWeaponFinish needs { colorTexture, normalTexture } textures.');
    return false;
  }
  weaponFinishes.set(index, finish);
  const equipped = (match ?? practiceLoadout)?.weapon === index;
  if (equipped) syncWeaponFinish(index);
  releaseSpareFinishTextures();
  needsDraw = true;
  return true;
}

// Frees the GPU copies of paint kits no weapon wears or has chosen (live, reviewed take or applied), keeping a few
// recent ones. Callers restore materials first, so only textures no material samples are released.
function releaseSpareFinishTextures() {
  const finishes = [...weaponFinishes.values(), ...takeFinishTextures.values(), ...[...weaponFinishHandles.values()].map(entry => entry.finish)];
  releaseFinishTextures(finishes.filter(Boolean).flatMap(finish => [finish.colorTexture, finish.normalTexture]));
}

window.strafeSetWeaponFinish = setWeaponFinish;
window.strafeApplyWeaponFinish = setWeaponFinish;
window.__strafeArmory = Object.freeze({ setWeaponFinish, applyWeaponFinish: setWeaponFinish });

// The buy menu keeps the existing Director skin catalogue and adds the decoded CS2 finish
// library when the shell can serve it. Both kinds are listed beside the weapons;
// picking one clears the other so a cosmetic skin and a paint kit never stack on one model.
function ensureArmoryMenu() {
  if (armoryMenu) return armoryMenu;
  armoryMenu = createBuyMenu({
    onCategory: id => selectArmoryCategory(id),
    onEquip: slot => { void equipArmorySlot(slot); },
    onFinish: finish => { void pickArmorySkin(armoryFocusedSlot, finish); },
  });
  $('buy-menu')?.replaceChildren(armoryMenu.element);
  return armoryMenu;
}

function loadArmoryFinishLibrary() {
  if (!map?.nativeArmory) return Promise.resolve(null);
  if (armoryFinishLibrary) return Promise.resolve(armoryFinishLibrary);
  armoryFinishLibraryPromise ??= (async () => {
    // Packaged builds carry the swatches under assets/finishes; an unpackaged checkout can
    // serve the generated build/finishes workspace. Either can provide kits.json/manifest.json.
    for (const relative of ['assets/finishes/', 'build/finishes/']) {
      try {
        const library = await loadFinishLibrary({ weaponsDir: new URL(relative, document.baseURI).href });
        if (library?.finishCount) {
          armoryFinishLibrary = library;
          return library;
        }
      } catch { /* The sandbox route may not serve the finish workspace yet. */ }
    }
    return null;
  })();
  return armoryFinishLibraryPromise;
}

function armorySwatchUrl(value) {
  if (typeof value !== 'string' || !value) return null;
  const path = value.replace(/\\/g, '/');
  // The extractor stores absolute file paths; the renderer's CSP allows its own origin, not file:.
  for (const prefix of ['/assets/finishes/', '/build/finishes/']) {
    const index = path.indexOf(prefix);
    if (index >= 0) return path.slice(index + 1);
  }
  return value;
}

function armoryFinishRecords(slot) {
  const source = armoryFinishLibrary?.get?.(slot) ?? armoryFinishLibrary?.[slot] ?? [];
  return source.map(finish => ({
    id: String(finish.id),
    name: finish.name,
    swatchUrl: armorySwatchUrl(finish.swatchUrl ?? finish.previewUrl ?? finish.colorUrl),
    previewUrl: armorySwatchUrl(finish.previewUrl ?? finish.swatchUrl ?? finish.colorUrl),
    colorUrl: finish.colorUrl ?? null,
    normalUrl: finish.normalUrl ?? null,
    kind: 'finish',
  }));
}

function armoryStockSkinName(slot) {
  return map?.weapons?.get(slot)?.displayName ?? stockWeapons.get(slot)?.displayName ??
    `Standard ${weaponBaseName(slot)}`;
}

function armorySkinFinishes(slot) {
  const melee = slot === FIREFLY_SLOT;
  const stockSkin = melee && stockWeapons.has(slot) ? skinsByKey.get(stockKnifeKey()) : null;
  const finishes = [];
  if (!melee || stockWeapons.has(slot) || map?.weapons?.has(slot)) {
    const iconUrl = map?.nativeArmory && Number.isInteger(Number(slot))
      ? `assets/weapon-icons/${slot}.svg`
      : undefined;
    finishes.push({ id: 'stock', name: armoryStockSkinName(slot), kind: 'stock', iconUrl });
  }
  // A CS2 map owns its viewmodels. The Director catalogue is a Valorant skin set and used to
  // be hidden behind `exclusive`; keep that rule, and let only paint finishes reach those maps.
  if (!mapExclusiveArmory()) {
    for (const skin of skinsBySlot.get(slot) ?? []) {
      if (skin.key === stockSkin?.key) continue;
      finishes.push({
        id: skin.key,
        name: skin.name,
        swatchUrl: skin.swatchUrl ?? skin.previewUrl ?? null,
        kind: 'director',
      });
    }
  }
  if (map?.nativeArmory) finishes.push(...armoryFinishRecords(slot));
  return finishes;
}

function armorySelectedSkinId(slot) {
  const finish = weaponFinishIds.get(slot);
  if (finish) return finish;
  if (mapExclusiveArmory()) return 'stock';
  const selected = selectedSkinBySlot.get(slot);
  const selectedKey = skinsByKey.get(selected)?.key ?? selected;
  const stockSkin = slot === FIREFLY_SLOT && stockWeapons.has(slot) ? skinsByKey.get(stockKnifeKey()) : null;
  return selectedKey === stockSkin?.key ? 'stock' : selectedKey ?? 'stock';
}

async function pickArmorySkin(slot, entry) {
  const loadout = match ?? practiceLoadout;
  if (!Number.isInteger(slot) || !entry || !loadout) return;
  const token = ++armorySkinPickToken;

  if (entry.kind === 'finish') {
    if (!armoryFinishLibrary) {
      toast('Finish textures are not loaded in this build.', 2.2);
      return;
    }
    try {
      // A paint kit replaces the paint surface of the stock model. Reload the stock asset first
      // when a Director skin is bound, so a finish never stacks on a cosmetic skin.
      setWeaponFinish({ slot, finish: null });
      if (selectedSkinBySlot.has(slot)) {
        if (!await applyCosmeticSkin(slot, 'stock')) return;
        if (token !== armorySkinPickToken || overlay !== 'buy') return;
      }
      const textures = await decodeFinish(slot, entry.id);
      if (token !== armorySkinPickToken || overlay !== 'buy') return;
      weaponFinishIds.set(slot, String(entry.id));
      if (!setWeaponFinish({ slot, finish: textures })) {
        weaponFinishIds.delete(slot);
        toast('That finish could not be applied to the model.', 2.2);
        return;
      }
      savedFinishes.set(slot, String(entry.id));
      saveSettings();
      if (loadout.weapon === slot) refresh();
      else renderArmory();
    } catch (error) {
      toast(`Could not load that finish: ${error.message}`, 2.6);
    }
    return;
  }

  // Stock and Director skins take the existing cosmetic path; the finish handle is restored
  // first so the reloaded asset starts from its authored materials.
  setWeaponFinish({ slot, finish: null });
  if (token !== armorySkinPickToken || overlay !== 'buy') return;
  const id = entry.kind === 'stock' ? 'stock' : String(entry.id);
  const equipped = selectedSkinBySlot.get(slot);
  const sameSkin = (skinsByKey.get(equipped)?.key ?? equipped ?? 'stock') === id;
  if (sameSkin && !skinLoads.has(slot) && loadout.weapon === slot) return;
  if ((!sameSkin || skinLoads.has(slot)) && !await applyCosmeticSkin(slot, id)) return;
  if (loadout !== (match ?? practiceLoadout) || armoryFocusedSlot !== slot || overlay !== 'buy') return;
  const previous = loadout.weapon;
  equipWeapon(loadout, slot);
  rememberWeapon();
  if (slot !== previous) lastWeaponSlot = previous;
  if (slot === FIREFLY_SLOT || slot !== previous) {
    shotAt = reloadAt = inspectAt = -Infinity;
    fireBufferUntil = -Infinity;
    secondaryShot = false;
    scopeLevel = 0;
    recoil = createRecoil(slot);
  }
  equipAt = slot === FIREFLY_SLOT ? simulated : -Infinity;
  weaponReadyAt = slot === FIREFLY_SLOT ? simulated + weaponReadySeconds(slot) : simulated;
  refresh();
}

async function switchAgentHands(code, quiet = false) {
  selectedAgentCode = code;
  if (!atMenu && elements.camera.value !== 'pov') void ensureDirectorPlayerModels();
  $('agent-hands').value = code;
  $('buy-agent-hands').value = code;
  $('lobby-agent').value = code;
  if (!quiet) saveSettings();
  try {
    const hands = await readAgentHands(code);
    if (selectedAgentCode !== code) return;
    activeAgentHands = hands;
    const activeSlot = (match ?? practiceLoadout)?.weapon;
    const loadedSlots = new Set([activeSlot, 0, 1, FIREFLY_SLOT, ...localWeapons.keys()].filter(s => Number.isInteger(s)));
    for (const [slot, asset] of [...stockWeapons]) {
      if (!loadedSlots.has(slot)) {
        asset.dispose?.();
        stockWeapons.delete(slot);
      }
    }
    for (const slot of loadedSlots) {
      if (activeAgentHands !== hands) return;
      const skinKey = selectedSkinBySlot.get(slot);
      if (skinKey) {
        await applyCosmeticSkin(slot, skinKey);
      } else if (stockWeaponRecords.has(slot)) {
        const refreshed = await loadWeaponRecord(stockWeaponRecords.get(slot)).catch(() => null);
        if (refreshed && activeAgentHands === hands && !selectedSkinBySlot.has(slot)) {
          stockWeapons.get(slot)?.dispose?.();
          stockWeapons.set(slot, refreshed);
          localWeapons.set(slot, refreshed);
        } else refreshed?.dispose?.();
      }
    }
    needsDraw = true;
    if (!quiet) {
      const label = prepared.agentCatalog.find(a => a.code === code)?.name ?? code;
      toast(`1P Gloves: ${label}`);
    }
  } catch { /* Keep previous gloves if unavailable */ }
}

function resetInputs() {
  inputKeys.clear();
  inputPulses.clear();
  mouseLook.reset();
  flickFollow.cancel();
  resetViewmodelState(viewmodelState, player?.grounded ?? true);
  previousPose = null;
  scopeLevel = 0;
  scopeRequested = noclipPulse = jumpPulse = fire = firePulse = secondaryAttack = secondaryAttackHeld = attackBeforeSwitch = reload = inspectRequested = false;
  weapon = undefined;
  accumulator = 0;
  inspectQueuedUntil = -Infinity;
  fireBufferUntil = -Infinity;
}

let pointerRequest = null;
let mouseWasCaptured = false;
let resumeAfterFocusLoss = false;
let mouseCaptureDroppedAt = -Infinity;
const mouseCaptureFailed = 'Mouse capture failed. Click Resume to try again.';
const mouseFocusLost = 'Game window lost focus.';
function lock() {
  if (pointerRequest || atMenu || reviewing) return;
  resumeAfterFocusLoss = false;
  overlay = null;
  refresh();
  if (document.pointerLockElement === elements.arena) return;
  pointerRequest = lockMouse(elements.arena, $('raw-mouse').checked).catch(() => {
    if (!atMenu && !reviewing && !overlay && !benchmarkRunner) {
      overlay = 'settings';
      resetInputs();
      tell(mouseCaptureFailed);
      refresh();
    }
  }).finally(() => {
    pointerRequest = null;
  });
}
function unlock() {
  mouseWasCaptured = false;
  resumeAfterFocusLoss = false;
  mouseCaptureDroppedAt = -Infinity;
  window.studio?.setCursorCaptured?.(false);
  if (document.pointerLockElement) document.exitPointerLock();
  resetInputs();
}
let benchmarkRunner = null;
let lastBenchmarkSummary = null;
let benchmarkSession = null;
const benchmarkLayouts = new WeakMap();

function canBenchmark() {
  return !atMenu && !reviewing && !busy && !recorder && !moveRecorder && !calculatedRun &&
    !routePlayback.active && !benchmarkRunner && map?.matchSpawns?.[1]?.length === 5;
}

function formatBenchmarkSummary(summary) {
  const slowest = summary.zones.find(zone => zone.avgFps === summary.minZoneFps);
  return `${summary.map} · Avg ${summary.avgFps} FPS · 1% low ${summary.low1Fps} FPS · P95 ${summary.p95FrameMs} ms` +
    (slowest ? ` · Slowest ${slowest.zone} (${slowest.avgFps} FPS)` : '');
}

function stopBenchmark({ showSummary = false } = {}) {
  if (!benchmarkRunner) return null;
  const complete = benchmarkRunner.isFinished();
  const summary = complete ? benchmarkRunner.summary() : null;
  frameLog.pause();
  benchmarkRunner = null;
  ({ player, crouchView, mode, match, practiceLoadout, simulated, recoil, runboostTeammate,
    shotAt, reloadAt, equipAt, inspectAt, deathAt, tickKeys, runnerAnim } = benchmarkSession);
  for (const [array, saved] of benchmarkSession.effects) array.splice(0, array.length, ...saved);
  benchmarkSession = null;
  resetInputs();
  motionBlurCut = needsDraw = true;
  if (showSummary) {
    if (summary?.samples) lastBenchmarkSummary = summary;
    const el = $('benchmark-summary');
    el.textContent = summary?.samples ? formatBenchmarkSummary(summary) : 'Benchmark stopped.';
    el.hidden = false;
    overlay = 'settings';
    refresh();
  }
  return summary;
}

function startBenchmark() {
  if (!canBenchmark()) return false;
  // Keep the live round, placed targets and saved settings intact. Always start at spawn.
  const el = $('benchmark-summary');
  let arena, tour;
  try {
    arena = createMatch(map, { includeAllies: false, targetSite: 'roam', meleeWeapon: csKnifeSlot,
      navigationSource: match ?? benchmarkLayouts.get(map) });
    const { world, worldIndex, nav } = arena;
    benchmarkLayouts.set(map, { map, world, worldIndex, nav });
    tour = buildBenchmarkTour(arena);
  } catch (error) {
    console.warn('Benchmark setup failed', error);
  }
  if (!tour) {
    el.textContent = 'No walkable benchmark path found on this map.';
    el.hidden = false;
    return false;
  }
  benchmarkSession = { player, crouchView, mode, match, practiceLoadout, simulated, recoil, runboostTeammate,
    shotAt, reloadAt, equipAt, inspectAt, deathAt, tickKeys, runnerAnim,
    effects: [recentTracers, recentImpacts, thrownGrenades].map(array => [array, array.splice(0)]) };
  match = arena;
  practiceLoadout = runboostTeammate = runnerAnim = null;
  mode = 'match';
  player = spawnPlayer(map.spawn);
  crouchView = createCrouchView(player);
  recoil = createRecoil();
  simulated = tickKeys = 0;
  shotAt = reloadAt = equipAt = inspectAt = -Infinity;
  deathAt = Infinity;
  benchmarkRunner = createBenchmarkRunner(tour, { mapName: map.name });
  lastBenchmarkSummary = null;
  el.hidden = true;
  frameLog.pause();
  fpsWasRunning = false;
  motionBlurCut = true;
  overlay = null;
  resetInputs();
  refresh();
  return true;
}

window.__strafeBenchmark = {
  active: () => Boolean(benchmarkRunner),
  progress: () => benchmarkRunner?.progress() ?? (lastBenchmarkSummary ? 1 : 0),
  summary: () => lastBenchmarkSummary,
};

// Dev: off-screen checks play a live match without pointer lock (it is refused in an unfocusable window).
let devActive = false;
function active() {
  if ((benchmarkRunner || devActive) && !atMenu && !reviewing && !overlay) return true;
  return !atMenu && !reviewing && !overlay &&
    document.pointerLockElement === elements.arena && document.hasFocus();
}
function canResumeFromEscape() {
  return overlay === 'settings' && !document.pointerLockElement && !atMenu && !reviewing && !busy &&
    !binding && !document.querySelector('dialog[open]');
}

window.addEventListener('studio-resume-from-escape', () => {
  if (canResumeFromEscape()) lock();
});

window.addEventListener('studio-window-focused', () => {
  if (!resumeAfterFocusLoss) return;
  requestAnimationFrame(() => {
    if (resumeAfterFocusLoss && document.hasFocus() && canResumeFromEscape()) lock();
  });
});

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
  $('jumpbug-boost').value = customPhysics.jumpbugBoost;
  $('lobby-physics').value = presetId;
  syncPhysicsReadouts();
  saveSettings();
}

function syncPhysicsReadouts() {
  $('lobby-physics').disabled = false;
  $('mirage-physics-option').hidden = false;
  $('lobby-physics').value = physicsPreset;
  $('mirage-physics-note').hidden = physicsPreset !== 'csgo-standard';
  $('movement-tuning').hidden = false;
  $('air-accel-val').textContent = String(Math.round(customPhysics.airAcceleration));
  $('max-speed-val').textContent = String(Math.round(customPhysics.maxHorizontalSpeed * SOURCE_UNITS_PER_METER));
  $('gravity-scale-val').textContent = Number(customPhysics.gravity).toFixed(1);
  $('jumpbug-boost-val').textContent = `${customPhysics.jumpbugBoost.toFixed(2)}x`;
  for (const btn of document.querySelectorAll('[data-physics-preset]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.physicsPreset === physicsPreset));
  }
}

function startSession(course, requestedMode = lobbyMode) {
  course = selectCourseTeam(course, $('lobby-team').value);
  resetRouteDraft();
  runboostTeammate = null;
  course.mapProps?.reset();
  atMenu = false;
  reviewing = playing = false;
  pendingTake = null;
  mode = requestedMode === 'match' && course.matchSpawns ? 'match' : 'practice';
  overlay = 'settings';
  simulated = 0;
  lastEbHitAt = lastJbHitAt = lastEjHitAt = lastPxHitAt = takeoffAt = -Infinity;
  wasGroundedInd = true;
  fakeKillStreak = 0;
  killFeedView.clear();
  stopRoutePlayback(routePlayback);
  tell();
  selectMap(course);
}

function goMenu() {
  if (busy) return;
  stopBenchmark();
  if (recorder) {
    const take = recorder.finish();
    recorder = null;
    stopRoutePlayback(routePlayback);
    if (take && replayDuration(take) > 0) { openReplay(take); return; }
  }
  void closeTakeAutosave();
  if (moveRecorder) stopMoveRecorder(false);
  stopRoutePlayback(routePlayback);
  resetRouteDraft();
  runboostTeammate = null;
  keepLobbyMap(standardMaps.find(row => row.id === map?.id)?.external ? map.id : null);
  if (map) {
    const def = standardMaps.find(row => row.id === map.id);
    if (def) {
      lobbyGame = def.external ? 'cs2' : 'valorant';
      lastMapByGame[lobbyGame] = def.id;
      // Back on the map just left (also after a take opened from a file), so the tab, title and Play agree.
      if (availableStandardMaps().some(row => row.id === def.id)) $('map-choice').value = def.id;
    }
  }
  atMenu = true;
  reviewing = playing = false;
  replayKnives.clear();
  replayHands = undefined;
  replay = null;
  pendingTake = null;
  liveReturnSnapshot = null;
  map = null;
  player = null;
  checkpoint = null;
  match = null;
  practiceLoadout = null;
  // A map that stays loaded keeps its decoded weapon audio for the next Play; evictMap drops it with the map.
  releaseUnusedMaps();
  overlay = null;
  unlock();
  tell();
  refresh();
  void refreshMenuMapChoices();
}

// The armory's first layout (its fonts, icons and the wheel's SVG) costs ~200 ms, which landed
// on the first B press. Lay it out once, invisibly, when a map session starts instead.
let armoryPrimedFor = null;
function primeArmory() {
  const buy = elements.buy;
  if (armoryPrimedFor === map || !buy?.hidden || !(match ?? practiceLoadout)) return;
  armoryPrimedFor = map;
  // Shown and hidden again inside one task, so nothing is ever painted.
  buy.hidden = false;
  try {
    renderArmory();
    void buy.offsetHeight;
  } catch (error) {
    console.warn('Could not prepare the armory.', error);
  } finally {
    buy.hidden = true;
  }
}

function openBuy() {
  if (match && match.health <= 0) return;
  rememberBuyFocus();
  overlay = 'buy';
  const loadout = match ?? practiceLoadout;
  armoryFocusedSlot = loadout?.weapon ?? 0;
  if (loadout && (!ARMORY_CATEGORY_IDS.has(armoryCategory) ||
      !armorySlots().some(index => armoryCategoryMatches(loadout, index, armoryCategory)))) {
    armoryCategory = armoryCategoryForSlot(loadout, armoryFocusedSlot);
  }
  unlock();
  refresh();
  void loadArmoryFinishLibrary().then(library => {
    if (library && overlay === 'buy') renderArmory();
  });
  if (!mapExclusiveArmory()) {
    void refreshArmoryCatalog();
    void ensureFullArmory(true);
  }
}

let refreshingArmory;
function refreshArmoryCatalog() {
  if (!window.studio.listDirectorCosmetics) return;
  refreshingArmory ??= window.studio.listDirectorCosmetics(cosmeticCatalog.signature).then(catalog => {
    if (!catalog) return;
    indexCosmetics(catalog);
    if (overlay === 'buy') renderArmory();
    const previous = selectedSkinBySlot.get(FIREFLY_SLOT) ?? savedSkins.get(FIREFLY_SLOT);
    const skin = skinsByKey.get(previous), held = localWeapons.get(FIREFLY_SLOT);
    if (skin && !recorder && !skinLoads.has(FIREFLY_SLOT) && (held?.skinKey !== skin.key || held.catalogRevision !== skin.revision)) {
      void applyCosmeticSkin(FIREFLY_SLOT, previous);
    }
  }).catch(() => {}).finally(() => { refreshingArmory = undefined; });
  return refreshingArmory;
}

function indexCosmetics(catalog) {
  cosmeticCatalog = catalog;
  skinsBySlot.clear();
  skinsByKey.clear();
  for (const skin of catalog.skins) {
    if (skin.melee) skin.searchText = knifeSearchText(skin.name, skin.meleeType);
    if (!skinsBySlot.has(skin.slot)) skinsBySlot.set(skin.slot, []);
    skinsBySlot.get(skin.slot).push(skin);
    skinsByKey.set(skin.key, skin);
    for (const alias of skin.aliases ?? []) skinsByKey.set(alias, skin);
  }
  for (const skins of skinsBySlot.values()) skins.sort((a, b) => skinOrder.compare(a.name, b.name));
}

const normalizeKnifeSearch = text => text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '');

function knifeSearchText(name, type = '') {
  const words = normalizeKnifeSearch(`${name} ${type}`);
  const aliases = /balisong|butterfly|rgx.*firefly/u.test(words) ? ' butterfly balisong' : '';
  return (words + aliases).replace(/[^\p{L}\p{N}]/gu, '');
}

function defaultSidearm(fallback) {
  if (map.team === 'ct' && map.weapons?.has(USP_SLOT)) return USP_SLOT;
  return map.weapons?.has(1) ? 1 : fallback;
}

function restorePracticeLoadout(placed = practiceSpawns[sessionKey(map, 'practice')] ?? []) {
  const loadout = createPracticeRange(map, createPracticeLoadout(map, csKnifeSlot));
  const saved = sessionLoadouts[sessionKey(map, 'practice')];
  const primary = map.weapons?.has(0) ? 0 : practicePrimary;
  applyWeaponLoadout(loadout, saved ?? {
    primaryWeapon: primary, sidearmWeapon: defaultSidearm(practiceSidearm),
    weapon: map.weapons?.size ? primary : practiceWeapon,
  }, weaponAvailable);
  for (const { x, y, z, yaw, scanBaseYaw } of placed) placePracticeBot(loadout, { x, y, z, yaw: scanBaseYaw ?? yaw });
  return loadout;
}

function restoreMatchWeapons() {
  const saved = sessionLoadouts[sessionKey(map, 'match')];
  applyWeaponLoadout(match, saved ?? {
    primaryWeapon: map.weapons?.has(0) ? 0 : matchPrimary,
    sidearmWeapon: defaultSidearm(matchSidearm),
    weapon: map.weapons?.has(0) ? 0 : matchWeapon,
  }, weaponAvailable);
}

function rememberWeapon() {
  // A pistol round's loadout is not the player's saved match loadout.
  if (match?.pistolRound) return;
  const key = sessionKey(map, mode);
  const saved = snapshotWeaponLoadout(match ?? practiceLoadout);
  if (Object.keys(saved).every(field => sessionLoadouts[key]?.[field] === saved[field])) return;
  sessionLoadouts[key] = saved;
  if (window.studio?.saveSessionLoadouts) {
    void window.studio.saveSessionLoadouts(sessionLoadouts).catch(error => tell('Could not save weapon loadout. ' + error.message));
  } else saveSettings();
}

function applyTeleportPose(pose) {
  motionBlurCut = true;
  player.ascender = null;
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
  needsDraw = true;
}

function selectMap(course, waypoint = course.checkpoints.find(point => point.id === preferredCheckpoints[course.id]) ?? course.checkpoints[0], placed) {
  motionBlurCut = true;
  if (course !== map || mode !== 'practice') {
    resetRouteDraft();
    runboostTeammate = null;
  }
  map = course;
  releaseUnusedMaps();
  checkpoint = waypoint;
  if (!map.matchSpawns && mode === 'match') mode = 'practice';
  player = spawnPlayer(mode === 'match' ? map.spawn : checkpoint);
  crouchView = createCrouchView(player);
  resetViewmodelState(viewmodelState, player.grounded);
  resetStrafeTracker(strafeTracker);
  previousPose = null;
  stopRoutePlayback(routePlayback);
  practiceLoadout = mode === 'practice' ? restorePracticeLoadout(placed) : null;
  match = mode === 'match' ? createMatch(map, { includeAllies: false, targetSite: botSite, meleeWeapon: csKnifeSlot, pistolRound,
    seed: (Math.random() * 4294967296) >>> 0 }) : null;
  if (match && !match.pistolRound) restoreMatchWeapons();
  const activeLoadout = match ?? practiceLoadout;
  prepareNativeHotbar(activeLoadout);
  primeArmory();
  void sfx.setMapWeaponAudio(map.weaponAudio ?? []);
  if (!map.weaponAudio?.length) {
    for (const slot of new Set([activeLoadout.weapon, activeLoadout.primaryWeapon, activeLoadout.sidearmWeapon, FIREFLY_SLOT])) {
      void sfx.preloadWeapon(weaponFor(activeLoadout, slot));
    }
  }
  void ensureDirectorPlayerModels();
  shotAt = reloadAt = -Infinity;
  secondaryShot = false;
  scopeLevel = 0;
  deathAt = Infinity;
  recentTracers.length = 0;
  recentImpacts.length = 0;
  thrownGrenades.length = 0;
  equipAt = simulated;
  weaponReadyAt = simulated + weaponReadySeconds((match ?? practiceLoadout).weapon);
  inspectAt = -Infinity;
  inspectQueuedUntil = -Infinity;
  fireBufferUntil = -Infinity;
  recoil = createRecoil();
  refresh();
  if (match && !atMenu) {
    toast(match.activeSite
      ? `Round ${match.round} · Enemies setting up on ${match.activeSite.name}`
      : `Round ${match.round} · Enemies roaming full map`, 2.4);
  }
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

function updatePlayhead() {
  elements.clock.firstElementChild.textContent = clock(time);
  elements.seek.value = time;
  editorShell?.movePlayhead(time);
}

function updateTimeline() {
  noteTakeEdit();
  const duration = replay ? replayDuration(replay) : 0;
  // The timecode: the playhead in one well, the take's length in the other.
  const [clockNow, , clockTotal] = elements.clock.children;
  if (clockNow && clockTotal) {
    clockNow.textContent = clock(time);
    clockTotal.textContent = clock(duration);
  } else elements.clock.textContent = `${clock(time)} / ${clock(duration)}`;
  elements.seek.value = Math.min(time, duration);
  elements.play.classList.toggle('is-playing', playing);
  elements.play.setAttribute('aria-pressed', String(playing));
  elements.play.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  const hasTake = reviewing && duration > 0;
  const inPct = hasTake ? Math.max(0, Math.min(100, (trimIn / duration) * 100)) : 0;
  const outPct = hasTake ? Math.max(inPct, Math.min(100, (trimOut / duration) * 100)) : 100;
  const trimmed = hasTake && (trimIn > 1e-4 || trimOut < duration - 1e-4);
  const narrow = outPct - inPct < 10;
  $('trim-track').classList.toggle('has-take', hasTake);
  $('trim-track').classList.toggle('is-trimmed', trimmed);
  $('trim-track').classList.toggle('is-narrow', narrow);
  $('trim-cut-in').style.width = `${inPct}%`;
  $('trim-range').style.left = `${inPct}%`;
  $('trim-range').style.width = `${Math.max(0, outPct - inPct)}%`;
  $('trim-cut-out').style.left = `${outPct}%`;
  $('trim-cut-out').style.width = `${Math.max(0, 100 - outPct)}%`;
  const inHandle = $('trim-in-handle');
  const outHandle = $('trim-out-handle');
  inHandle.style.left = `${inPct}%`;
  outHandle.style.left = `${outPct}%`;
  inHandle.disabled = !hasTake || busy;
  outHandle.disabled = !hasTake || busy;
  inHandle.title = hasTake ? `Mark In: ${clock(trimIn)} (drag to adjust)` : 'Mark In';
  outHandle.title = hasTake ? `Mark Out: ${clock(trimOut)} (drag to adjust)` : 'Mark Out';
  $('trim-reset').disabled = !trimmed || busy;
  refreshVideoSummary();
  const trimLabel = hasTake ? `In ${clock(trimIn)} → Out ${clock(trimOut)}` : 'Record or open a take to scrub and export it.';
  const trimSelected = hasTake ? ` (${clock(Math.max(0, trimOut - trimIn))} selected)` : '';
  if ($('trim-label').textContent !== trimLabel + trimSelected) {
    $('trim-label').replaceChildren(trimLabel, ...(trimSelected
      ? [Object.assign(document.createElement('span'), { className: 'ed-selected', textContent: trimSelected })] : []));
  }
  editorShell?.update({ time, duration, trimIn, trimOut, playing, hasTake });
}

let lobbyGame = standardMaps.find(row => row.id === preferredMapId)?.external ? 'cs2' : 'valorant';
const lastMapByGame = {
  valorant: standardMaps.find(row => !row.external && row.id === preferredMapId)?.id ?? HAVEN_ID,
  cs2: standardMaps.find(row => row.external && row.id === preferredMapId)?.id ?? 'local-mirage',
};

function availableStandardMaps(game = null) {
  return standardMaps.filter(row => availableMapIds.has(row.id) &&
    (game === null || (game === 'cs2' ? Boolean(row.external) : !row.external)));
}

function syncLobbyGameTabs() {
  for (const tab of document.querySelectorAll('[data-lobby-game]')) {
    const isActive = tab.dataset.lobbyGame === lobbyGame;
    tab.classList.toggle('active', isActive);
    if (isActive) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
}

function selectLobbyGame(nextGame) {
  if (nextGame !== 'valorant' && nextGame !== 'cs2') return;
  lobbyGame = nextGame;
  syncLobbyGameTabs();
  const gameMaps = availableStandardMaps(lobbyGame);
  const preferred = lastMapByGame[lobbyGame];
  const target = gameMaps.find(row => row.id === preferred) ?? gameMaps[0];
  if (target && $('map-choice').value !== target.id) {
    $('map-choice').value = target.id;
    $('map-choice').dispatchEvent(new Event('change'));
  } else {
    renderMapCards();
    refresh();
  }
  if (nextGame === 'valorant' && !restoringLibrary) void ensureStartupDirectorArmory();
}

function renderMapCards() {
  syncLobbyGameTabs();
  const selectedId = $('map-choice').value;
  const gameMaps = availableStandardMaps(lobbyGame);
  $('map-cards').replaceChildren(...gameMaps.map(row => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'map-tab';
    btn.setAttribute('aria-pressed', String(row.id === selectedId));
    btn.textContent = row.name;
    btn.disabled = busy || restoringLibrary;
    btn.onclick = () => {
      $('map-choice').value = row.id;
      $('map-choice').dispatchEvent(new Event('change'));
    };
    return btn;
  }));

  const upcoming = $('upcoming-maps');
  const queued = lobbyGame === 'cs2'
    ? []
    : prepared.mapPreparationOrder.map(code => mapsByCode.get(code))
      .filter(row => !availableMapIds.has(row.id));
  upcoming.hidden = restoringLibrary || queued.length === 0;
  const signature = queued.map(row => row.id).join(',');
  if (upcoming.hidden || renderedUpcomingMaps === signature) return;
  renderedUpcomingMaps = signature;
  $('upcoming-maps-label').textContent = `Upcoming maps (${queued.length})`;
  $('upcoming-map-list').replaceChildren(...queued.map(row => {
    const item = document.createElement('li');
    item.textContent = row.name;
    return item;
  }));
}

function armoryCategoryForSlot(loadout, slot) {
  const kind = loadout ? weaponFor(loadout, slot)?.category : '';
  return ARMORY_CATEGORIES.find(category => category.weaponCategories.includes(kind))?.id ?? 'rifle';
}

function armoryCategoryMatches(loadout, index, category) {
  if (category === 'all' || category == null) return true;
  const kind = weaponFor(loadout, index)?.category;
  const sector = ARMORY_CATEGORY_BY_ID.get(category);
  if (sector) return sector.weaponCategories.includes(kind);
  // The old tab values stay valid so legacy markup and tests keep selecting the same guns.
  if (category === 'Shotgun' || category === 'Heavy') return kind === 'Shotgun' || kind === 'Heavy';
  if (category === 'Rifle') return kind === 'Rifle' || kind === 'Sniper';
  return kind === category;
}

function armorySlots() {
  const slots = armorySlotList();
  const loadout = match;
  return loadout?.pistolRound ? slots.filter(index => pistolRoundAllows(weaponFor(loadout, index))) : slots;
}

function armorySlotList() {
  return mapExclusiveArmory()
    ? [...new Set([...map.weapons.keys(), ...(map.nativeArmory?.entries.keys() ?? [])])].sort((a, b) => a - b)
    : [...localWeapons.keys(), KESTREL_SLOT].sort((a, b) => a - b);
}

function armoryWeaponTitle(loadout, index, exclusive) {
  if (exclusive) return weaponName(index);
  return index === FIREFLY_SLOT ? 'Melee' : weaponFor(loadout, index)?.name ?? weaponName(index);
}

function armoryWeaponEntry(loadout, index, exclusive) {
  const item = weaponFor(loadout, index);
  const equippedKnife = Boolean(item?.melee) && index === loadout.meleeWeapon;
  return {
    slot: index,
    name: armoryWeaponTitle(loadout, index, exclusive),
    // CS maps ship one rendered silhouette per armory slot under assets/weapon-icons. Non-CS maps
    // keep the kill-notice data-URL icon fallback so their weapon names still map correctly.
    icon: exclusive && map?.nativeArmory
      ? `assets/weapon-icons/${index}.svg`
      : noticeIconUrl(weaponIcon(index)) ?? undefined,
    equipped: index === loadout.weapon || equippedKnife,
    selected: index === armoryFocusedSlot,
    loading: armoryLoadingSlot === index,
    tag: exclusive ? '' : activeSkinNames.get(index) ?? '',
  };
}

function armoryCategoryCounts(loadout, slots) {
  return ARMORY_CATEGORIES.map(category => ({
    id: category.id,
    label: category.label,
    key: category.key,
    count: slots.filter(index => armoryCategoryMatches(loadout, index, category.id)).length,
    // A category with nothing to pick (grenades in practice, everything but pistols in a pistol round) has no tab.
    hidden: !slots.some(index => armoryCategoryMatches(loadout, index, category.id)),
  }));
}

function selectArmoryCategory(category) {
  const id = String(category ?? '').trim();
  if (!ARMORY_CATEGORY_IDS.has(id) || id === armoryCategory) return;
  armoryCategory = id;
  const loadout = match ?? practiceLoadout;
  if (loadout) {
    const inCategory = armorySlots().filter(index => armoryCategoryMatches(loadout, index, id));
    const first = inCategory.includes(loadout.weapon) ? loadout.weapon
      : inCategory.includes(loadout.meleeWeapon) ? loadout.meleeWeapon : inCategory[0];
    if (first !== undefined) armoryFocusedSlot = first;
  }
  renderArmory();
}

// The finish list of a weapon is rebuilt only when the weapon, the catalogue or the library changes.
function armoryFinishList(slot) {
  const key = [slot, map?.id, Boolean(armoryFinishLibrary), cosmeticCatalog.signature, armoryStockSkinName(slot)].join('|');
  if (armorySkinCache?.key !== key) armorySkinCache = { key, finishes: armorySkinFinishes(slot) };
  return armorySkinCache.finishes;
}

async function equipArmorySlot(index, { button, setStatus } = {}) {
  const loadout = match ?? practiceLoadout;
  const course = map;
  if (!loadout || !course || !Number.isInteger(index)) return false;
  const exclusive = mapExclusiveArmory(course);
  const focusChanged = armoryFocusedSlot !== index;
  armoryFocusedSlot = index;
  if (focusChanged && overlay === 'buy') renderArmory();
  if (exclusive && !course.weapons.has(index)) {
    if (course.nativeArmory?.pending.has(index)) return false;
    armoryLoadingSlot = index;
    if (button) button.disabled = true;
    if (setStatus) setStatus('Loading…');
    if (overlay === 'buy') renderArmory();
    const loaded = await ensureNativeMapWeapon(course, index).catch(() => false);
    armoryLoadingSlot = null;
    // A purchase made before the armory closed still lands, as it does in CS.
    if (map !== course || loadout !== (match ?? practiceLoadout)) {
      if (map === course) trimNativeMapWeapons();
      return false;
    }
    if (!loaded) {
      if (button) button.disabled = false;
      if (setStatus) setStatus('Model unavailable');
        toast(`${weaponName(index)} model unavailable`, 1.8);
      if (overlay === 'buy') renderArmory();
      return false;
    }
    if (armoryFocusedSlot !== index) { trimNativeMapWeapons(); refresh(); return false; }
  }
  if (exclusive && course.weapons.has(index)) {
    // Compile and upload the viewmodel before it is drawn, so equipping never stalls a frame.
    await viewFor(course)?.warmHotbar(renderer, [index], course.team);
    if (map !== course || loadout !== (match ?? practiceLoadout) || armoryFocusedSlot !== index) return false;
  }
  const item = weaponFor(loadout, index);
  const priorWeapon = loadout.weapon;
  if (!equipWeapon(loadout, index)) return false;
  rememberWeapon();
  if (loadout.weapon !== priorWeapon) {
    lastWeaponSlot = priorWeapon;
    shotAt = reloadAt = -Infinity;
    fireBufferUntil = -Infinity;
    secondaryShot = false;
    const animateEquip = item?.melee || item?.category === 'Grenade';
    equipAt = animateEquip ? simulated : -Infinity;
    weaponReadyAt = animateEquip ? simulated + weaponReadySeconds(index) : simulated;
    inspectAt = -Infinity;
    scopeLevel = 0;
    recoil = createRecoil(loadout.weapon);
    sfx.equip(weaponFor(loadout, loadout.weapon), loadout.weapon);
  }
  if (exclusive) {
    prepareNativeHotbar(loadout);
    trimNativeMapWeapons();
  }
  syncEquippedWeaponFinish();
  refresh();
  tell(`Equipped ${weaponName(index)}.`);
  return true;
}

// The buy overlay is a side panel rather than a modal <dialog>, so focus has to be moved into
// it and handed back deliberately. `focusControl` reports a miss when the browser refuses the
// target (a hidden drawer or a closed overlay), letting callers fall back instead of leaving
// focus on an element that just disappeared.
const focusOptions = { preventScroll: true };
function focusControl(node) {
  if (!node || typeof node.focus !== 'function' || node.isConnected === false) return false;
  try {
    node.focus(focusOptions);
  } catch {
    try { node.focus(); } catch { return false; }
  }
  return document.activeElement === node;
}

function focusVisibleControl(node) {
  if (!node || node.isConnected === false || node.closest?.('[hidden]')) return false;
  return focusControl(node);
}

function rememberBuyFocus() {
  if (buyFocusReturn) return;
  const active = document.activeElement;
  if (!active || active === document.body || active === document.documentElement) return;
  if ($('buy')?.contains(active)) return;
  buyFocusReturn = active;
}

function focusBuyOverlay() {
  const buy = $('buy');
  if (!buy || buy.hidden) return false;
  const target = armoryMenu?.focusTarget() ?? $('buy-done');
  if (!target || !focusControl(target)) return false;
  target.scrollIntoView?.({ block: 'nearest' });
  return true;
}

function restoreBuyFocus() {
  const target = buyFocusReturn;
  buyFocusReturn = null;
  if (target && focusVisibleControl(target)) return true;
  // The opener may live in the settings drawer, which is visible again after Escape but not
  // after Resume. Opening buy from a mode button can leave that button on another settings tab.
  if (overlay === 'settings' && focusVisibleControl($('settings-buy'))) return true;
  // Returning to play has no focusable viewport control; drop focus off the hidden card rather
  // than leave keyboard and screen-reader position on an invisible element.
  const active = document.activeElement;
  if (active && active !== document.body && $('buy')?.contains(active) && typeof active.blur === 'function') {
    active.blur();
  }
  return false;
}

function syncBuyFocus() {
  if (overlay === focusOverlayState) return;
  const previous = focusOverlayState;
  focusOverlayState = overlay;
  if (overlay === 'buy') {
    rememberBuyFocus();
    focusBuyOverlay();
  } else if (previous === 'buy') {
    restoreBuyFocus();
  }
}

function renderArmory() {
  const loadout = match ?? practiceLoadout;
  if (!loadout) return;
  const buyRoot = $('buy');
  const hadFocus = Boolean(buyRoot?.contains(document.activeElement));
  syncEquippedWeaponFinish();
  const exclusive = mapExclusiveArmory();
  const team = map?.team ?? $('lobby-team').value;
  if (team) elements.buy.dataset.team = team;
  else delete elements.buy.dataset.team;
  elements['buy-round'].textContent = match
    ? `${map.name} · Round ${match.round}`
    : `${map.name} · ${exclusive ? 'Armory' : 'Practice and skins'}`;
  $('buy-done').textContent = match ? 'Play round' : 'Resume';

  if (!ARMORY_CATEGORY_IDS.has(armoryCategory)) armoryCategory = armoryCategoryForSlot(loadout, loadout.weapon);
  const slots = armorySlots();
  const filtered = slots.filter(index => armoryCategoryMatches(loadout, index, armoryCategory));
  if (!filtered.includes(armoryFocusedSlot)) {
    armoryFocusedSlot = filtered.includes(loadout.weapon) ? loadout.weapon : filtered[0] ?? armoryFocusedSlot;
  }

  let skins = null;
  if (filtered.includes(armoryFocusedSlot)) {
    const finishes = armoryFinishList(armoryFocusedSlot);
    const busy = Boolean(map?.nativeArmory) && !armoryFinishLibrary;
    if (finishes.length > 1 || busy) {
      skins = {
        key: String(armoryFocusedSlot),
        title: `${armoryFocusedSlot === FIREFLY_SLOT ? 'Knife' : weaponBaseName(armoryFocusedSlot)} finishes`,
        token: weaponBaseName(armoryFocusedSlot),
        finishes,
        selectedId: armorySelectedSkinId(armoryFocusedSlot),
        busy,
      };
    }
  }
  ensureArmoryMenu().update({
    categories: armoryCategoryCounts(loadout, slots),
    category: armoryCategory,
    entries: filtered.map(index => armoryWeaponEntry(loadout, index, exclusive)),
    skins,
  });
  if (hadFocus && (!document.activeElement || document.activeElement === document.body)) focusBuyOverlay();
}

function refreshCheckpointsUi() {
  const stack = getCpStack();
  const list = $('cp-list');
  if (stack.entries.length === 0) {
    list.replaceChildren(new Option('No checkpoints (C)', ''));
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
}

function refreshRoutesUi() {
  const mapRoutes = map ? routesForMap(routeStore, map.id) : [];
  const selected = map ? selectedMovementRoute(routeStore, map.id) : null;
  if (selected && routeStore.selectedId !== selected.id) routeStore.selectedId = selected.id;
  const list = $('route-list');
  if (mapRoutes.length === 0) {
    list.replaceChildren(new Option('No saved routes for this map (F6)', ''));
    list.disabled = true;
  } else {
    list.replaceChildren(...mapRoutes.map(r => new Option(`${r.name} (${clock(r.duration)})`, r.id)));
    list.value = selected.id;
    list.disabled = false;
  }
  const hasRoute = Boolean(selected);
  $('move-rec-toggle').textContent = moveRecorder ? 'Stop and save (F6)' : 'Record route (F6)';
  $('route-play-toggle').disabled = !hasRoute || Boolean(moveRecorder);
  $('route-play-toggle').textContent = routePlayback.active ? 'Stop route (F7)' : 'Play route (F7)';
  $('route-delete').disabled = !hasRoute || routePlayback.active;
  $('route-record-replay').disabled = !hasRoute || busy || Boolean(moveRecorder) || Boolean(recorder);
  $('route-open-replay').disabled = !hasRoute || busy || Boolean(recorder);
  $('route-export').disabled = !hasRoute || busy;
  $('route-status').textContent = moveRecorder
    ? `Recording route (${clock(moveRecordedTicks * TICK)})… Press F6 to save.`
    : routePlayback.active
      ? `Playing "${routePlayback.route.name}"${routePlayback.recordToTake ? ' (recording a take)' : ''}… F7 stops.`
      : hasRoute
        ? `${mapRoutes.length} ${mapRoutes.length === 1 ? 'route' : 'routes'} saved on ${map.name}. F7 plays the selected one live, and "Record route to replay" captures it as a take.`
        : 'Press F6 in-game to record a movement route, then F7 to play it back.';
}

function refresh() {
  needsDraw = true;
  syncEquippedWeaponFinish();
  const available = reviewing && Boolean(replay) && !busy;
  const settingsOpen = !atMenu && !reviewing && overlay === 'settings';
  if (!settingsOpen && binding) {
    binding = null;
    $('binding-status').textContent = 'Select a binding to change it.';
  }
  const screenClass = atMenu ? 'screen-menu' : reviewing ? (reviewDetails ? 'screen-review' : 'screen-handoff') : 'screen-live';
  const inEditor = reviewing && reviewDetails;
  document.body.className = `${screenClass} hud-${hudStyle}`;
  const dockRight = $('left-hand').checked;
  elements.pause.classList.toggle('dock-right', dockRight);
  elements.buy.classList.toggle('dock-right', dockRight);
  elements['take-ready'].hidden = !reviewing || reviewDetails;
  const hideRec = hudStyle === 'valorant' && $('clean-rec-hud').checked;
  $('val-hud').hidden = atMenu || reviewing || (Boolean(map?.team) && hudStyle !== 'csgo') || (!['valorant', 'csgo'].includes(hudStyle) && !match);
  elements['stage-map'].textContent = map?.name ?? 'Haven';
  elements['stage-mode'].textContent = reviewing
    ? 'Replay'
    : mode === 'match'
      ? (map?.team ? `1v5 vs ${map.team === 't' ? 'CT' : 'T'}` : match?.activeSite ? `1v5 bots · ${match.activeSite.name}` : '1v5 bots')
      : 'Practice';
  $('pause-heading').textContent = map?.name ?? 'Haven';
  elements.pause.hidden = !settingsOpen;
  elements.buy.hidden = atMenu || reviewing || overlay !== 'buy';
  elements.engage.disabled = busy || reviewing;
  elements['rec-live'].hidden = (!recorder && !moveRecorder) || (hideRec && Boolean(recorder) && !moveRecorder);
  $('rec-label').textContent = recorder ? 'REC' : 'ROUTE';
  const showTakePopup = Boolean(pendingTake) && !recorder && !moveRecorder && !reviewing && !atMenu;
  const takePopup = $('take-popup');
  takePopup.hidden = !showTakePopup;
  takePopup.classList.toggle('interactive', showTakePopup && !active());
  if (showTakePopup) {
    $('take-popup-duration').textContent = clock(replayDuration(pendingTake));
    $('take-popup-open').disabled = busy;
    $('take-popup-discard').disabled = busy;
  }
  elements.record.disabled = busy || reviewing || atMenu || Boolean(recorder);
  elements.record.textContent = recorder ? 'Recording…' : 'Record (F9)';
  $('discard-rec').hidden = !recorder || reviewing || atMenu;
  $('discard-rec').disabled = busy;
  $('return-menu').textContent = recorder ? 'End game (save rec)' : 'End game';
  for (const id of ['seek', 'play', 'camera', 'rate', 'mark-in', 'mark-out', 'live', 'save', 'video-still',
    'ed-to-in', 'ed-to-out', 'ed-step-back', 'ed-step-fwd',
    'video', 'review-save', 'review-take', 'resume-take', 'review-motion-blur', 'review-bot-esp']) $(id).disabled = !available;
  $('trim-kills').disabled = !available || !takeKills(replay).length;
  $('trim-cine').disabled = !available;
  replayEditor?.refreshEnabled();
  refreshVideoSummary();
  $('review-menu').disabled = $('return-menu').disabled = busy;
  const missing = missingStartupAssets();
  $('play-haven').disabled = busy || restoringLibrary || missing.length > 0;
  $('play-sub').textContent = restoringLibrary ? 'Loading…' : busy ? 'Preparing…' : 'Play ' + chosenMap().name;
  $('lobby-map-title').textContent = chosenMap().name;
  $('lobby-team-row').hidden = !(chosenMap().external || maps.get(chosenMap().id)?.teamSpawns);
  $('lobby-agent').closest('.lobby-row').hidden = Boolean(chosenMap().external);
  const usesMapGloves = atMenu ? chosenMap().external : map?.teamModels;
  $('agent-hands-row').hidden = $('buy-agent-hands').hidden = Boolean(usesMapGloves);
  $('mirage-video-grade').hidden = (atMenu ? chosenMap().id : map?.id) !== 'local-mirage';
  const usesCs2Viewmodel = isCounterStrikeMap(atMenu ? chosenMap() : map);
  $('cs-gloves-group').hidden = !usesCs2Viewmodel;
  if (cs2ViewmodelControls !== usesCs2Viewmodel) {
    cs2ViewmodelControls = usesCs2Viewmodel;
    $('viewmodel-cycle-controls').hidden = usesCs2Viewmodel;
    setViewmodelFov(viewmodelFov);
    refreshViewmodelFov();
    syncViewmodelOffsetControls();
  }
  $('lobby-team').disabled = busy || restoringLibrary;
  $('map-choice').disabled = busy || restoringLibrary;
  $('lobby-open-take').disabled = busy || restoringLibrary;
  $('lobby-takes').disabled = busy || restoringLibrary;
  $('haven-status').textContent = restoringLibrary ? 'Loading prepared assets…' : (settingsError || startupError);
  $('haven-status').hidden = !restoringLibrary && !settingsError && !startupError;
  $('run-benchmark').disabled = !canBenchmark();
  $('save-fps-log').disabled = busy || !frameLog.latest();
  elements.practice.disabled = busy || reviewing || Boolean(recorder);
  elements.match.disabled = elements.practice.disabled || !map?.matchSpawns;
  elements.practice.setAttribute('aria-pressed', String(mode === 'practice'));
  elements.match.setAttribute('aria-pressed', String(mode === 'match'));
  $('lobby-mode').value = lobbyMode;
  elements.reset.disabled = busy || reviewing;
  elements.reset.textContent = mode === 'match' ? 'Restart round (Enter)' : 'Reset';
  elements.routes.hidden = mode === 'match';
  $('practice-bots').hidden = mode !== 'practice';
  const botCount = practiceLoadout?.bots.length ?? 0;
  $('bot-count').textContent = `${botCount} / ${MAX_PRACTICE_BOTS}`;
  $('place-bot').disabled = !practiceLoadout || practiceLoadout.health <= 0 || Boolean(recorder) || botCount >= MAX_PRACTICE_BOTS;
  $('clear-bots').disabled = !botCount || Boolean(recorder);
  $('respawn-targets').disabled = !practiceLoadout?.bots.some(bot => !bot.alive);
  elements.checkpoints.disabled = busy || reviewing || Boolean(recorder);
  refreshBotList();
  elements['settings-buy'].disabled = !map || Boolean(match && match.health <= 0);
  if (overlay === 'buy') renderArmory();
  elements.checkpoints.replaceChildren(...(map?.checkpoints ?? []).map(point => new Option(point.name, point.id)));
  elements.checkpoints.value = checkpoint?.id ?? '';
  elements['route-info'].textContent = checkpoint?.description ?? '';
  const activeGame = map ? (isCounterStrikeMap(map) ? 'cs2' : 'valorant') : lobbyGame;
  const mapOptions = availableStandardMaps(activeGame).map(row => new Option(row.name, row.id));
  $('live-map-switch').replaceChildren(...mapOptions);
  $('live-map-switch').disabled = busy || reviewing || Boolean(recorder);
  if (map) $('live-map-switch').value = map.id;
  elements['sensitivity-value'].textContent = Number(elements.sensitivity.value).toFixed(2);
  const counterStrike = isCounterStrikeMap(map);
  $('sensitivity-row').hidden = $('mouse-smoothing-row').hidden = counterStrike;
  $('cs-sensitivity-row').hidden = $('cs-mouse-smoothing-row').hidden = !counterStrike;
  $('sfx-volume-val').textContent = `${Math.round($('sfx-volume').valueAsNumber * 100)}%`;
  for (const [action, bound] of Object.entries(bindings)) {
    const keys = bindingKeys(bound);
    const primaryBtn = $(`${action}-bind`);
    const capturingPrimary = binding?.action === action && binding?.slot === 0;
    primaryBtn.textContent = capturingPrimary ? '…' : movementKeyLabel(keys[0]);
    primaryBtn.setAttribute('aria-pressed', String(capturingPrimary));
    const altBtn = $(`${action}-bind-alt`);
    if (altBtn) {
      const capturingAlt = binding?.action === action && binding?.slot === 1;
      altBtn.textContent = capturingAlt ? '…' : (keys[1] ? movementKeyLabel(keys[1]) : '+');
      altBtn.classList.toggle('has-alt', Boolean(keys[1]));
      altBtn.setAttribute('aria-pressed', String(capturingAlt));
      altBtn.title = keys[1] ? 'Click to change alternate key (Right-click or Backspace to clear)' : 'Add a second key for this action';
    }
  }
  syncPhysicsReadouts();
  syncCrosshairControls();
  syncAimAssistControls();
  syncBotSiteControls();
  refreshCheckpointsUi();
  refreshRoutesUi();
  refreshRouteCalculator();
  renderMapCards();
  updateTimeline();
  syncBuyFocus();
}

function openReplay(take, { saved = false } = {}) {
  void closeTakeAutosave();
  replayKnives.clear();
  replayHands = undefined;
  if (!reviewing && !atMenu && map && player) {
    liveReturnSnapshot = {
      map,
      checkpoint,
      mode,
      player: { ...player },
      crouchView: crouchView ? { ...crouchView } : null,
      practiceLoadout,
      match,
    };
  }
  atMenu = false;
  overlay = null;
  pendingTake = null;
  replay = take;
  reviewing = true;
  reviewDetails = false;
  stopRoutePlayback(routePlayback);
  routeJob?.abort();
  calculatedRun = null;
  unlock();
  playing = false;
  trimIn = time = 0;
  trimOut = replayDuration(take);
  if (trimOut <= 0) throw new Error('The take needs at least two frames.');
  const edit = replayEditor.loadTake(take.edit, editorLook);
  void syncTakeFinishTextures();
  if (edit?.trimOut !== undefined && edit.trimOut <= trimOut) trimOut = edit.trimOut;
  if (edit?.trimIn !== undefined && edit.trimIn < trimOut) time = trimIn = edit.trimIn;
  const targetMap = maps.get(take.mapId);
  if (!targetMap) throw new Error(`Load map "${take.mapId}" before opening this take.`);
  map = take.team ? selectCourseTeam(targetMap, take.team) : targetMap;
  if (targetMap.nativeArmory) {
    const takeWeapons = new Set();
    for (const frame of take.frames) {
      takeWeapons.add(frame.weapon);
      for (const grenade of frame.thrownGrenades ?? []) takeWeapons.add(grenade.slot);
    }
    const missingWeapons = [...takeWeapons]
      .filter(slot => targetMap.nativeArmory.entries.has(slot) && !targetMap.weapons.has(slot));
    if (missingWeapons.length) {
      busy = true;
      void Promise.allSettled(missingWeapons.map(slot => ensureNativeMapWeapon(targetMap, slot))).then(() => {
        busy = false;
        refresh();
      });
    }
  } else void ensureFullArmory(true);
  void ensureDirectorPlayerModels(take);
  void sfx.setMapWeaponAudio(targetMap.weaponAudio ?? []);
  void sfx.loadCueClips(soundCuesFor(take), cueWeapon);
  releaseUnusedMaps();
  checkpoint = map.checkpoints.find(point => point.id === take.checkpointId) ?? map.checkpoints[0];
  const bhopCount = replay.events.filter(e => e.type === 'bhop').length;
  const jbCount = replay.events.filter(e => e.type === 'jumpbug').length;
  const ebCount = replay.events.filter(e => e.type === 'edgebug').length;
  const counted = (count, word) => `${count} ${count === 1 ? word : `${word}s`}`;
  const kills = takeKills(replay);
  const stats = [map.name, clock(trimOut)];
  if (kills.length) stats.push(counted(kills.length, 'kill'));
  if (bhopCount) stats.push(counted(bhopCount, 'bhop'));
  if (jbCount) stats.push(counted(jbCount, 'jumpbug'));
  if (ebCount) stats.push(counted(ebCount, 'edgebug'));
  elements['take-summary'].replaceChildren(...stats.map(text =>
    Object.assign(document.createElement('span'), { textContent: text })));
  // The seek bar and markers span the whole take, like the trim track, even when the edit saved an out mark.
  const takeLength = replayDuration(take);
  elements.seek.max = String(takeLength);
  const counterStrike = isCounterStrikeMap(map);
  elements.markers.replaceChildren(...markerLimit(replay.events).map(event => {
    const mark = document.createElement('i');
    mark.className = `marker ${event.type}`;
    mark.style.left = `${100 * event.tick / replay.tickRate / takeLength}%`;
    mark.title = eventNames[event.type];
    return mark;
  }), ...kills.map(kill => {
    // Kills stand out from the movement highlights: white, or red for a headshot.
    const mark = document.createElement('i');
    mark.className = `marker kill${kill.headshot ? ' headshot' : ''}`;
    mark.style.left = `${100 * kill.t / takeLength}%`;
    mark.title = `${replayVictimName(kill.bot)} · ${weaponBaseName(kill.weapon)}` +
      (kill.headshot ? ' · headshot' : '');
    return mark;
  }));
  // The outliner lists the same highlights and kills, in time order.
  editorShell?.setHighlights([
    ...markerLimit(replay.events).filter(event => event.type !== 'jump').map(event =>
      ({ t: event.tick / replay.tickRate, type: event.type, label: eventNames[event.type] })),
    ...kills.map(kill => ({ t: kill.t, type: kill.headshot ? 'kill headshot' : 'kill',
      label: `${replayVictimName(kill.bot)} · ${weaponBaseName(kill.weapon)}` })),
  ].sort((a, b) => a.t - b.t));
  replayEditor.refreshKeys();
  replayEditor.refreshLookKeys();
  takeAutosaveName = autosaveName(take, takeLength);
  takeAutosaveQuick = `${takeEditRevision}|${trimIn}|${trimOut}`;
  takeAutosaveSignature = JSON.stringify(replayEditor.snapshot(currentTrim()));
  // A new recording is kept at once; a take opened from a file only once it is edited.
  if (!saved) scheduleTakeAutosave();
  refresh();
  elements['review-take'].focus();
}

// The marks as the saved edit stores them: only those moved off the take's ends.
function currentTrim() {
  const duration = replayDuration(replay);
  return { ...(trimIn > 1e-4 && { trimIn }), ...(trimOut < duration - 1e-4 && { trimOut }) };
}

function scheduleTakeAutosave() {
  const take = replay;
  // Writes the frames' text in short slices while the save waits, so the save itself only adds the edit. A long take
  // can need longer than the wait: the save then waits for the last slice rather than writing the rest at once.
  takeText.prepare(take);
  takeAutosave.schedule(takeAutosaveName, () => replay === take ? takeTextWithCurrentEdit() : null,
    { ready: () => replay !== take || takeText.prepare(take) });
}

// Runs with every timeline refresh; autosaves only when the edit or the marks really changed.
function noteTakeEdit() {
  if (!reviewing || !replay || !takeAutosaveName) return;
  const quick = `${takeEditRevision}|${trimIn}|${trimOut}`;
  if (quick === takeAutosaveQuick) return;
  takeAutosaveQuick = quick;
  const signature = JSON.stringify(replayEditor.snapshot(currentTrim()));
  if (signature === takeAutosaveSignature) return;
  takeAutosaveSignature = signature;
  scheduleTakeAutosave();
}

// Writes the take's autosave now, including a change made since the last timeline refresh.
function flushTakeAutosave() {
  noteTakeEdit();
  return takeAutosave.flush();
}
// Leaving a take writes its pending autosave first, while `replay` is still that take.
function closeTakeAutosave() {
  const kept = flushTakeAutosave();
  takeAutosaveName = null;
  return kept;
}
window.addEventListener('beforeunload', () => { void flushTakeAutosave(); });

function scrapActiveRecording() {
  if (!recorder || busy) return;
  recorder = null;
  calculatedRun = null;
  recordedTicks = 0;
  stopRoutePlayback(routePlayback);
  toast('Recording scrapped — stayed in place', 1.4);
  tell('Recording scrapped.');
  refresh();
}

function returnToSandbox() {
  void closeTakeAutosave();
  replayKnives.clear();
  replayHands = undefined;
  reviewing = playing = false;
  overlay = 'settings';
  replay = null;
  elements.markers.replaceChildren();
  editorShell?.setHighlights([]);
  time = 0;
  if (liveReturnSnapshot?.map && liveReturnSnapshot.player) {
    const saved = liveReturnSnapshot;
    liveReturnSnapshot = null;
    map = saved.map;
    releaseUnusedMaps();
    checkpoint = saved.checkpoint;
    mode = saved.mode;
    player = { ...saved.player };
    crouchView = saved.crouchView ? { ...saved.crouchView } : createCrouchView(player);
    practiceLoadout = saved.practiceLoadout;
    match = saved.match;
    trimNativeMapWeapons();
    recoil = createRecoil((match ?? practiceLoadout)?.weapon ?? 0);
    resetViewmodelState(viewmodelState, player.grounded);
    previousPose = null;
    needsDraw = true;
    resized = true;
    tell();
    refresh();
    return;
  }
  selectMap(map, checkpoint, practiceLoadout?.bots);
  tell();
}

function stockKnifeKey() {
  return stockWeapons.get(FIREFLY_SLOT)?.skinKey ?? preparedKnifeKey(stockWeaponRecords.get(FIREFLY_SLOT));
}

function equippedSkin(slot) {
  const key = selectedSkinBySlot.get(slot) ?? (slot === FIREFLY_SLOT ? stockKnifeKey() : null);
  return skinsByKey.get(key)?.key ?? key;
}

// Recorded assets override only the rendered pose. Reviewing or exporting a take
// never changes the player's equipped skin or saved preferences.
function knifeForPlayback(pose) {
  if (pose.weapon !== FIREFLY_SLOT || pose.skin === undefined) return null;
  const originalStock = stockKnifeKey();
  const stockKey = skinsByKey.get(originalStock)?.key ?? originalStock;
  const key = skinsByKey.get(pose.skin)?.key ?? pose.skin ?? stockKey;
  const sameHands = !pose.agentCode || pose.agentCode === (localWeapons.get(FIREFLY_SLOT)?.agentCode ?? selectedAgentCode);
  if (sameHands && key === equippedSkin(FIREFLY_SLOT)) return { asset: localWeapons.get(FIREFLY_SLOT) };
  const stock = stockWeapons.get(FIREFLY_SLOT);
  if (!key || (key === stockKey && (!pose.agentCode || pose.agentCode === stock?.agentCode || !skinsByKey.has(key)))) {
    return { asset: stock };
  }
  return replayKnives.request(key, pose.agentCode);
}

function combatSnapshot(equip = false, inspect = false, tracer, routePose = routePlayback.active ? playedRoutePose : undefined) {
  const loadout = match ?? practiceLoadout;
  const anyDead = loadout.bots.some(bot => !bot.alive);
  const boostTeammate = routePose ? routePose.boostTeammate : runboostTeammatePose(runboostTeammate);
  return {
    ...(boostTeammate && { boostTeammate }),
    ...(loadout.bots.length > 0 && { bots: matchSnapshot(loadout) }),
    ...(anyDead && { botDeathAges: loadout.bots.map(bot => bot.deathAge ?? null) }),
    ...(anyDead && { botDeathZones: loadout.bots.map(bot => bot.alive ? null : (bot.deathZone ?? 'body')) }),
    ...(anyDead && loadout.bots.some(bot => !bot.alive && bot.deathWallbang) && { botDeathWall: loadout.bots.map(bot => !bot.alive && Boolean(bot.deathWallbang)) }),
    ...botAnimationSnapshot(loadout),
    ...(practiceLoadout?.bots.length > 0 && { practiceBots: true }),
    ...(loadout.pistolRound && Number.isInteger(loadout.botWeaponSlot) && { botWeapon: loadout.botWeaponSlot }),
    ...(sway.some(Boolean) && { sway }), health: loadout.health,
    // A take stores recoil within the replay limits, as playback clamps it; an unclamped MAG-7 punch failed the tick.
    ...(recoil.pitch > 0 && { recoilPitch: Math.min(RECORDED_RECOIL_PITCH, recoil.pitch) }),
    ...(recoil.yaw && { recoilYaw: Math.max(-RECORDED_RECOIL_YAW, Math.min(RECORDED_RECOIL_YAW, recoil.yaw)) }),
    weapon: loadout.weapon, skin: equippedSkin(loadout.weapon), shot: Boolean(loadout.shot || loadout.grenadeThrown), reloading: loadout.reloading,
    ...(equip && { equip }), ...(inspect && { inspect }), ...(scopeLevel > 0 && { scoped: true }), ...(tickKeys && { keys: tickKeys }),
    ...(scopeLevel === 2 && { scopeLevel }),
    ...(thrownGrenades.length > 0 && { thrownGrenades }),
    ...(loadout.shotSecondary && { secondaryShot: true }), ...(tracer && { tracer }),
  };
}

function pushSurfaceImpacts(impacts, atSeconds) {
  if (!impacts?.length) return;
  // Each entry is also what the view draws; the frame sets its age in place (withAges).
  for (const ev of impacts) {
    recentImpacts.push({ ...ev, seconds: atSeconds, age: 0 });
  }
  while (recentImpacts.length > 128) recentImpacts.shift();
}

function shotTracer({ from, to, impact, impacts }, yaw) {
  const distance = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  const forward = distance > 0 ? Math.min(0.55 / distance, 0.5) : 0;
  const offset = Math.min(1, distance / 1.5);
  return {
    start: [from[0] + (to[0] - from[0]) * forward + Math.cos(yaw) * 0.18 * offset,
      from[1] + (to[1] - from[1]) * forward - 0.14 * offset,
      from[2] + (to[2] - from[2]) * forward - Math.sin(yaw) * 0.18 * offset],
    end: to, impact,
    ...(impacts?.length ? { impacts } : {}),
  };
}

// A take must stay small enough to reopen: under MAX_REPLAY_TEXT_LENGTH (about 25 min with 9 bots) and an hour. The
// frames, events and map props get this much of it; the rest is room for the header and an edit.
const TAKE_TEXT_LIMIT = MAX_REPLAY_TEXT_LENGTH - 16 * 1024 * 1024;
// F6 routes are kept in localStorage, which holds a few MB: five minutes is already more than it can keep with bots.
const ROUTE_RECORDING_SECONDS = 300;

function startTakeRecorder({ route = false } = {}) {
  return createRecorder({ mapId: map.id, sceneSha256: map.sceneSha256, checkpointId: checkpoint.id, tickRate: TICK_RATE,
    ...(route ? { maxSeconds: ROUTE_RECORDING_SECONDS } : { keepText: true, maxTextLength: TAKE_TEXT_LIMIT }),
    readMapProps: map.mapProps?.snapshot,
    ...(map.nativeArmory && weaponFinishIds.size && { weaponFinishes: Object.fromEntries(weaponFinishIds) }),
    ...(map.teamModels ? { team: map.team } : {
      agentCode: selectedAgentCode, weaponSkins: { ...Object.fromEntries(selectedSkinBySlot),
        ...(equippedSkin(FIREFLY_SLOT) && { [FIREFLY_SLOT]: equippedSkin(FIREFLY_SLOT) }) },
    }) });
}

// A frame that fails the replay checks is left out of the take rather than thrown out of the tick, which would skip
// the rest of the frame's ticks and its draw. Reported once per recorder.
const captureFailures = new WeakSet();
function captureTick(target, events, snap) {
  try {
    return target.capture(gameplayPose(), events, snap);
  } catch (error) {
    if (!captureFailures.has(target)) {
      captureFailures.add(target);
      console.warn('A recorded tick was left out of the take.', error);
    }
    return false;
  }
}

// A recording that reaches the take limit is kept under Recent takes as it stands and carries on in a new take, so
// a long match is never lost. Without the desktop app's take folder it stops and waits in the take popup instead.
function finishFullRecording() {
  const take = recorder.finish();
  recorder = null;
  recordedTicks = 0;
  if (!take) return;
  if (!window.studio?.autosaveTake) {
    pendingTake = take;
    stopRoutePlayback(routePlayback);
    toast('Recording reached its length limit and stopped', 2.4);
    refresh();
    return;
  }
  const continuation = startTakeRecorder();
  recorder = continuation;
  const seconds = replayDuration(take);
  window.studio.autosaveTake(autosaveName(take, seconds), takeText.text(take, undefined)).then(() => {
    toast(`Recording kept (${clock(seconds)}) under Recent takes · a new take continues`, 2.4);
    void refreshTakeLibrary();
  }, error => {
    // The full take is not on disk, so it waits in the take popup (Open, then Save) instead of being dropped. A
    // recording still going stops for that, losing only what it caught while the write failed; the next full take
    // would most likely fail the same way.
    const reason = error?.message ?? error;
    if (recorder === continuation) {
      recorder = null;
      recordedTicks = 0;
      stopRoutePlayback(routePlayback);
      pendingTake = take;
      toast('Recording stopped: its full take could not be kept', 2.4);
      tell(`Could not keep the full recording (${clock(seconds)}) under Recent takes: ${reason}. Open it from the take popup to save it.`);
    } else {
      pendingTake ??= take;
      tell(`Could not keep the full recording (${clock(seconds)}) under Recent takes: ${reason}.${pendingTake === take ? ' It waits in the take popup.' : ''}`);
    }
    refresh();
  });
}

// Before a reload the page cannot avoid (a GPU reset): a recording in progress ends into Recent takes, an F6 route is
// saved and the editor's pending autosave is written.
function keepWorkBeforeReload() {
  const saves = [flushTakeAutosave()];
  if (recorder) {
    const take = recorder.finish();
    recorder = null;
    if (take && replayDuration(take) > 0 && window.studio?.autosaveTake) {
      saves.push(window.studio.autosaveTake(autosaveName(take, replayDuration(take)), takeText.text(take, undefined)));
    }
  }
  if (moveRecorder) stopMoveRecorder(true);
  return Promise.allSettled(saves);
}

function hasActiveInspect() {
  const asset = localWeapons.get((match ?? practiceLoadout)?.weapon);
  const clip = findWeaponClip(asset?.firstPerson?.animations ?? asset?.animations ?? [], 'inspect');
  return simulated >= inspectAt && (simulated - inspectAt) < (clip?.duration ?? 0);
}

function openPendingTake() {
  if (!pendingTake || atMenu || reviewing || busy) return;
  const take = pendingTake;
  pendingTake = null;
  tell();
  openReplay(take);
}

function discardPendingTake() {
  if (!pendingTake || busy) return;
  pendingTake = null;
  toast('Recording discarded', 1.4);
  tell('Recording discarded.');
  refresh();
}

function record() {
  if (atMenu || reviewing || busy) return;
  if (recorder) {
    // Recording stays continuous until End game is pressed.
    toast('Recording stays active until End game', 1.8);
    tell('Recording continues across rounds until you press End game.');
    return;
  }
  pendingTake = null;
  recorder = startTakeRecorder();
  recordedTicks = 0;
  elements['rec-time'].textContent = clock(0);
  recorder.capture(gameplayPose(), [], combatSnapshot(false, hasActiveInspect()));
  toast('Recording started · Press End game to finish', 1.8);
  tell();
  refresh();
  if (!active()) lock();
}

function toggleMoveRecorder() {
  if (atMenu || reviewing || busy || calculatedRun) return;
  if (moveRecorder) {
    stopMoveRecorder(true);
    return;
  }
  stopRoutePlayback(routePlayback);
  moveRecorder = startTakeRecorder({ route: true });
  moveRecordedTicks = 0;
  moveRecorder.capture(gameplayPose(), [], combatSnapshot(false, hasActiveInspect()));
  toast('Recording movement route… (F6 to save)');
  refresh();
}

function stopMoveRecorder(save = true) {
  if (!moveRecorder) return;
  const take = moveRecorder.finish();
  moveRecorder = null;
  if (save && take && replayDuration(take) > 0) {
    const entry = saveMovementRoute(routeStore, take, { mapName: map?.name });
    if (entry) {
      toast(persistRoutes() ? `Saved "${entry.name}" (${clock(entry.duration)}) · F7 to play!`
        : `"${entry.name}" is too large to keep after closing; it plays this session · F7`, 2.4);
    }
  } else {
    toast('Route recording discarded');
  }
  refresh();
}

function toggleRoutePlayback({ recordToTake = false } = {}) {
  if (atMenu || reviewing || busy || calculatedRun || !map) return;
  if (routePlayback.active && !recordToTake) {
    stopRoutePlayback(routePlayback);
    toast('Route playback stopped', 1.1);
    refresh();
    return;
  }
  const route = selectedMovementRoute(routeStore, map.id);
  if (!route) { toast('No saved route on this map (Press F6 to record one)'); return; }
  if (moveRecorder) stopMoveRecorder(false);
  const first = route.replay.frames[0];
  playedRoutePose = first;
  applyTeleportPose(first);
  startRoutePlayback(routePlayback, route, { recordToTake });
  if (recordToTake && !recorder) {
    recorder = startTakeRecorder();
    recordedTicks = 0;
    elements['rec-time'].textContent = clock(0);
    recorder.capture(gameplayPose(), [], combatSnapshot(false, hasActiveInspect()));
  }
  toast(recordToTake ? `Recording "${route.name}" to Replay…` : `Playing "${route.name}" (F7 stops)`, 1.6);
  refresh();
  if (!active()) lock();
}

function resetPosition() {
  motionBlurCut = true;
  calculatedRun = null;
  map.mapProps?.reset();
  stopRoutePlayback(routePlayback);
  if (match) {
    resetRound(match);
    if (!match.pistolRound) restoreMatchWeapons();
    player = spawnPlayer(map.spawn);
  }
  else { practiceLoadout = restorePracticeLoadout(practiceLoadout.bots); player = spawnPlayer(checkpoint); }
  if (runboostTeammate && !resetRunboostTeammate(runboostTeammate, player)) runboostTeammate = null;
  shotAt = reloadAt = -Infinity;
  secondaryShot = false;
  scopeLevel = 0;
  deathAt = Infinity;
  recentTracers.length = 0;
  recentImpacts.length = 0;
  thrownGrenades.length = 0;
  pendingResetTeleport = true;
  equipAt = simulated;
  weaponReadyAt = simulated + weaponReadySeconds((match ?? practiceLoadout).weapon);
  inspectAt = -Infinity;
  inspectQueuedUntil = -Infinity;
  fireBufferUntil = -Infinity;
  recoil = createRecoil();
  crouchView = createCrouchView(player);
  resetViewmodelState(viewmodelState, player.grounded);
  resetStrafeTracker(strafeTracker);
  previousPose = null;
  needsDraw = true;
  refreshRouteCalculator();
  if (match) {
    refresh();
    toast(match.activeSite
      ? `Round ${match.round} · Enemies setting up on ${match.activeSite.name}`
      : `Round ${match.round} · Enemies roaming full map`, 2.2);
  }
}

function advance(yawDelta = 0) {
  const loadout = match ?? practiceLoadout;
  // Never freeze the player after a round ends so bhopping, knife spins, and clip endings stay smooth!
  const canMove = loadout.health > 0;
  if (!benchmarkRunner) map.mapProps?.step(TICK, player);
  let events = [];
  let routeFinished = false;
  let routeBlocked = false;
  let playedPose;
  player.teleport = !benchmarkRunner && pendingResetTeleport;
  if (!benchmarkRunner) pendingResetTeleport = false;
  tickKeys = 0;

  if (benchmarkRunner) {
    const done = benchmarkRunner.step(TICK, player);
    crouchView.eyeY = player.eyeY;
    crouchView.stanceBlend = 0;
    crouchView.wallCorrectionX = crouchView.wallCorrectionZ = 0;
    if (done) stopBenchmark({ showSummary: true });
    else {
      stepMatch(match, basePose(), {}, { playerInvulnerable: true });
      simulated += TICK;
    }
    return;
  } else if (routePlayback.active && canMove) {
    const step = stepRoutePlayback(routePlayback, TICK);
    if (step?.pose) {
      const p = playedRoutePose = playedPose = step.pose;
      tickKeys = p.keys ?? 0;
      player.x = p.x;
      player.y = p.y;
      player.z = p.z;
      player.teleport = Boolean(p.teleport);
      if (player.teleport) {
        previousPose = null;
        motionBlurCut = true;
      }
      player.vx = p.vx ?? 0;
      player.vy = p.vy ?? 0;
      player.vz = p.vz ?? 0;
      player.yaw = p.yaw;
      player.pitch = p.pitch;
      player.crouched = Boolean(p.crouched);
      player.grounded = Boolean(p.grounded);
      if (player.teleport) resetViewmodelState(viewmodelState, player.grounded);
      crouchView.eyeY = p.eyeY ?? (p.y + (p.crouched ? 1.02 : 1.52));
      crouchView.stanceBlend = p.stanceBlend ?? Number(Boolean(p.crouched));
      crouchView.wallCorrectionX = crouchView.wallCorrectionZ = 0;
    }
    if (step?.finished) {
      stopRoutePlayback(routePlayback);
      toast(recorder ? 'Route finished · Recording continues until End game' : 'Route finished', 1.6);
      refresh();
    }
  } else {
    const pressed = action => movementKeyPressed(inputKeys, bindings[action], inputPulses);
    const axis = (positive, negative) => Number(pressed(positive)) - Number(pressed(negative));
    const planned = calculatedRun?.route.inputs[calculatedRun.tick];
    const strafeInput = planned?.strafe ?? axis('right', 'left');
    const forwardInput = planned?.forward ?? axis('forward', 'backward');
    let solids = map.nearbySolids ? routeSolids(player, map.nearbySolids) : map.solids;
    if (!planned && noclipPulse && canMove) {
      toggleNoclip(player, solids);
      crouchView = createCrouchView(player);
      toast(player.noclipOrigin ? 'Noclip ON' : 'Noclip OFF', 1.0);
    }
    const preJumpSpeed = Math.hypot(player.vx, player.vz);
    const portals = map.traversal?.portals;
    const beforePortal = portals?.length && canMove ? { x: player.x, y: player.y, z: player.z } : null;
    const jump = planned?.jump ?? (jumpPulse || pressed('jump'));
    const movement = calculatedRun?.movement ?? practiceMovement();
    const climbing = canMove && !planned && (player.ascender
      ? stepAscender(player, forwardInput, jump, map.nearbySolids)
      : stepLadder(player, { forward: forwardInput, strafe: strafeInput, jump, walk: pressed('walk'), crouch: pressed('crouch'),
        ladderScale: resolvePhysics(movement.physics).ladderScale }, map.traversal?.ladders, map.nearbySolids));
    const moveInput = planned ?? {
      forward: forwardInput, strafe: strafeInput, yaw: player.yaw, pitch: player.pitch,
      jump, crouch: pressed('crouch'), walk: pressed('walk'),
      jumpbugAssist: pressed('jumpbug'), edgebugAssist: pressed('edgebug'),
      edgejump: pressed('edgejump'), edgejumpCrouch: $('ej-crouch').checked,
      pixelSurf: pressed('pixelSurf'),
      allowSurfJump: $('allow-surf-jump').checked,
      surfHeadTap: $('surf-head-tap').checked,
      pixelSurfMode: $('pixel-surf-mode').value,
    };
    tickKeys = keyBits(moveInput);
    let boostTakeoffSpeed;
    if (canMove && !climbing) {
      if (runboostTeammate && !player.noclipOrigin) {
        const result = stepRunboost(runboostTeammate, player, moveInput, solids, movement, map);
        ({ events, solids, takeoffSpeed: boostTakeoffSpeed } = result);
      } else events = stepPlayer(player, moveInput, solids, movement);
    }
    if (events.includes('edgebug')) lastEbHitAt = simulated;
    if (events.includes('jumpbug')) lastJbHitAt = simulated;
    if (events.includes('edgejump')) lastEjHitAt = simulated;
    if (player.pixelSurfing) lastPxHitAt = simulated;
    if (events.includes('jump') || events.includes('bhop') || events.includes('jumpbug') || events.includes('edgejump')) {
      takeoffSpeed = Math.round((boostTakeoffSpeed ?? preJumpSpeed) * SOURCE_UNITS_PER_METER);
      takeoffAt = simulated;
    } else if (!player.grounded && wasGroundedInd && player.vy > 0) {
      takeoffSpeed = Math.round(Math.hypot(player.vx, player.vz) * SOURCE_UNITS_PER_METER);
      takeoffAt = simulated;
    }
    wasGroundedInd = player.grounded;
    const arrival = beforePortal && portalArrival(portals, beforePortal, player, map.nearbySolids);
    if (arrival) {
      Object.assign(player, arrival);
      player.teleport = true;
      previousPose = null;
      motionBlurCut = true;
      crouchView = createCrouchView(player);
      resetViewmodelState(viewmodelState, player.grounded);
    } else {
      stepCrouchView(crouchView, player, solids, canMove && !climbing);
    }
    stepStrafeTracker(strafeTracker, player, { forward: forwardInput, strafe: strafeInput }, yawDelta, events);
    if (planned) {
      const expected = calculatedRun.route.poses[++calculatedRun.tick];
      routeFinished = calculatedRun.tick === calculatedRun.route.inputs.length;
      routeBlocked = !canMove || !expected || (routeFinished && !player.grounded) ||
        Math.hypot(player.x - expected.x, player.y - expected.y, player.z - expected.z) > 0.09;
    }
  }

  const priorWeapon = loadout.weapon;
  const priorKills = loadout.playerKills ?? 0;
  const deferSwitch = attackBeforeSwitch && weapon !== undefined && weapon !== priorWeapon;
  const requestedWeapon = deferSwitch ? undefined : weapon;
  const target = requestedWeapon ?? priorWeapon;
  const reloadDuration = map?.weapons?.get(target)?.reloadSeconds ?? (mapExclusiveArmory() ? undefined : localWeapons.get(target)?.reloadSeconds);
  const supportsInspect = weaponAvailable(target);
  const ready = target === priorWeapon;
  const drawn = ready && simulated >= weaponReadyAt;
  if (drawn && canMove && usesScope(target) && scopeRequested && !loadout.reloading) {
    const previousScope = scopeLevel;
    scopeLevel = (scopeLevel + 1) % (WEAPONS[target].zoom.length + 1);
    if (scopeLevel !== previousScope) sfx.zoom(target, scopeLevel > previousScope);
  }
  const bufferedPress = firePulse || simulated <= fireBufferUntil;
  const input = { fire: drawn && (fire || bufferedPress), firePressed: drawn && bufferedPress,
    secondaryAttack: drawn && (secondaryAttack || secondaryAttackHeld),
    reload: drawn && reload, weapon: requestedWeapon, canAttack: drawn, reloadSeconds: reloadDuration };
  const aimSettings = aimAssistForMap();
  // The last flick's follow-through: a little past the target, then most of the way back.
  const follow = flickFollow.step(TICK);
  if (follow) {
    player.yaw = Math.atan2(Math.sin(player.yaw + follow.yaw), Math.cos(player.yaw + follow.yaw));
    player.pitch = Math.max(-1.53, Math.min(1.53, player.pitch + follow.pitch));
  }
  if (firePulse && !loadout.reloading && aimSettings.enabled && aimSettings.magnet &&
      weaponSupportsAimAssist(loadout.weapon)) {
    // Fire-time flick only: do not pull the camera while merely tracking.
    const assistWorld = activeAimAssistWorld();
    const target = assistWorld && findAimAssistTarget(assistWorld, basePose(),
      { ...aimSettings, fov: Math.max(aimSettings.fov, 35) },
      { maxRange: weaponFor(loadout, loadout.weapon).range });
    if (target) {
      // Land somewhere on the head or chest rather than its exact centre; the assisted bullet still goes to the
      // bone (shootWeapon), so only the camera looks human.
      const landing = humanFlickAngles(target);
      flickFollow.start(landing.yaw - player.yaw, landing.pitch - player.pitch);
      player.yaw = landing.yaw;
      player.pitch = landing.pitch;
    }
  }
  const rawAim = basePose();
  const aim = gameplayPose();
  const shotPose = aimWithRecoil(rawAim, recoil);
  const wasReloading = loadout.reloading;
  // CS2 team rigs fall as ragdolls that need a few seconds to settle, so auto-respawned practice targets stay down until they have.
  const respawnTargets = $('auto-respawn-targets').checked;
  const corpseClips = respawnTargets && Boolean(map?.teamModels?.size) && [...map.teamModels.values()].every(rig => rig.animations?.death_chest_a);
  const stepOptions = { playerInvulnerable: true, aimAssist: aimSettings, respawnTargets, corpseClips };
  if (match) stepMatch(match, shotPose, input, stepOptions);
  else stepPracticeRange(practiceLoadout, shotPose, input, Boolean(recorder) || $('live-bot-fire').checked, stepOptions);
  if (!wasReloading && loadout.reloading) sfx.reload(weaponFor(loadout, loadout.weapon), loadout.weapon);

  // Render bot muzzle tracers and surface impacts during 5v5 & practice combat
  if (loadout.botTracers?.length) {
    for (const bt of loadout.botTracers) {
      recentTracers.push({ start: bt.from, end: bt.to, impact: bt.impact, shooter: bt.shooter, seconds: simulated + TICK, age: 0 });
      if (bt.impacts?.length) pushSurfaceImpacts(bt.impacts, simulated + TICK);
    }
  }

  if ((loadout.playerKills ?? 0) > priorKills) {
    const kills = loadout.lastKills?.length ? loadout.lastKills : (loadout.lastKill ? [loadout.lastKill] : []);
    const team = killFeedTeam();
    for (const kill of kills) {
      pushKillfeed({
        killerName: ownPlayerName(), killerTeam: team,
        victimName: liveVictimName(kill?.victimId), victimTeam: team === 'ct' ? 't' : 'ct',
        weapon: weaponIcon(kill?.weapon ?? loadout.weapon),
        headshot: Boolean(kill?.headshot), penetrate: Boolean(kill?.wallbang),
        noscope: Boolean(kill?.noscope), inAir: Boolean(kill?.inAir),
      });
    }
  }

  if (canMove && loadout.health <= 0) {
    deathAt = simulated + TICK;
    player.vx = player.vy = player.vz = 0;
    mouseLook.reset();
    flickFollow.cancel();
  }
  const equipped = loadout.weapon !== priorWeapon;
  if (equipped) {
    lastWeaponSlot = priorWeapon;
    rememberWeapon();
    syncWeaponFinish(loadout.weapon);
    shotAt = reloadAt = -Infinity;
    fireBufferUntil = -Infinity;
    secondaryShot = false;
    if (scopeLevel) sfx.zoom(priorWeapon, false);
    scopeLevel = 0;
    equipAt = simulated + TICK;
    weaponReadyAt = equipAt + weaponReadySeconds(loadout.weapon);
    sfx.equip(weaponFor(loadout, loadout.weapon), loadout.weapon);
  }
  let tracer;
  if (loadout.shot || loadout.grenadeThrown) {
    shotAt = simulated + TICK;
    fireBufferUntil = -Infinity;
    equipAt = -Infinity;
    secondaryShot = Boolean(loadout.shotSecondary);
    const usedWeapon = weaponFor(loadout, loadout.weapon);
    sfx.shot(usedWeapon, secondaryShot, loadout.weapon);
    if (usedWeapon.category === 'Grenade') {
      if (thrownGrenades.length >= 6) thrownGrenades.shift();
      thrownGrenades.push(throwGrenade(map, nextGrenadeId++, loadout.weapon, player, crouchView.eyeY, shotPose));
    } else {
      const shotResult = match?.shot ?? practiceLoadout?.shotTrace ?? null;
      if (shotResult?.hit) {
        if (usedWeapon.melee) sfx.meleeHit(loadout.weapon);
        triggerHitmarker(Boolean(shotResult.headshot || shotResult.killed));
      }
      const attack = secondaryShot && usedWeapon.secondary ? usedWeapon.secondary : usedWeapon;
      const shot = shotResult ?? traceBulletSurface(map, shotAim(shotPose, loadout, aimSettings), attack.range);
      map.mapProps?.damage(shot, attack.damage);
      if (!usedWeapon.melee) {
        tracer = shotTracer(shot, aim.yaw);
        if (shot.headshot) tracer.headshot = true;
        if (shot.hit) tracer.hit = true;
        recentTracers.push({ ...tracer, seconds: shotAt, age: 0 });
        if (shot.impacts?.length) pushSurfaceImpacts(shot.impacts, shotAt);
      }
    }
  }
  for (let i = thrownGrenades.length - 1; i >= 0; i--) {
    const grenade = thrownGrenades[i];
    grenade.prev = { x: grenade.x, y: grenade.y, z: grenade.z };
    stepThrownGrenade(grenade, map);
    // A smoke grenade thrown into an enemy kills it outright.
    if (/smoke/i.test(WEAPONS[grenade.slot]?.name ?? '') && loadout.health > 0) {
      const team = killFeedTeam();
      for (const kill of grenadeBotKills(loadout, grenade)) {
        triggerHitmarker(true);
        pushKillfeed({ killerName: ownPlayerName(), killerTeam: team, victimName: liveVictimName(kill.victimId),
          victimTeam: team === 'ct' ? 't' : 'ct', weapon: weaponIcon(kill.weapon), headshot: false, penetrate: false, noscope: false, inAir: false });
      }
    }
    if (grenade.age > 2.2) thrownGrenades.splice(i, 1);
  }
  if ((loadout.shot && WEAPONS[loadout.weapon].unzoomOnShot) || loadout.reloading || !canMove || loadout.health <= 0) {
    if (scopeLevel) sfx.zoom(loadout.weapon, false);
    scopeLevel = 0;
  }
  if (scopeLevel) {
    inspectAt = -Infinity;
    equipAt = -Infinity;
  }
  // On a Counter-Strike map the CS2 weapons recoil by the rule in cs2-recoil.mjs; scoped AUG / SG 553 use their scoped table.
  stepRecoil(recoil, loadout.weapon, Boolean(loadout.shot && WEAPONS[loadout.weapon].category !== 'Grenade'), TICK,
    { csName: isCounterStrikeMap(map) ? weaponFor(loadout, loadout.weapon).name : null, alt: scopeLevel > 0,
    reloading: Boolean(loadout.reloading) });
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
  else { fireBufferUntil = -Infinity; if (!Number.isFinite(reloadAt)) reloadAt = simulated + TICK; }
  scopeRequested = noclipPulse = jumpPulse = firePulse = secondaryAttack = attackBeforeSwitch = reload = inspectRequested = false;
  inputPulses.clear();
  if (!deferSwitch) weapon = undefined;
  simulated += TICK;
  while (recentTracers.length && simulated - recentTracers[0].seconds >= TRACER_SECONDS) recentTracers.shift();
  while (recentImpacts.length && simulated - recentImpacts[0].seconds >= 45) recentImpacts.shift();
  if (loadout.health > 0 && !player.noclipOrigin && player.y < map.spawn.y - 45) {
    player = spawnPlayer(mode === 'match' ? map.spawn : checkpoint);
    crouchView = createCrouchView(player);
    resetViewmodelState(viewmodelState, player.grounded);
    previousPose = null;
    motionBlurCut = true;
  }
  stepRunnerGait(events);
  const snap = recorder || moveRecorder ? combatSnapshot(equipped, inspected, tracer, playedPose) : null;
  if (recorder) {
    if (captureTick(recorder, events, snap)) recordedTicks += 1;
    if (recorder.full) finishFullRecording();
  }
  if (moveRecorder) {
    if (captureTick(moveRecorder, events, snap)) moveRecordedTicks += 1;
    if (moveRecorder.full) stopMoveRecorder(true);
  }
  if (routeBlocked) finishCalculatedRun('Route blocked. Check the setup and recalculate.');
  else if (routeFinished) finishCalculatedRun('Calculated route finished', true);
}

async function switchMode(next) {
  if (recorder || reviewing || busy) return;
  unlock();
  if (mode === next) {
    refresh();
    return;
  }
  await prepareSavedWeapons(map, next);
  lobbyMode = mode = next;
  saveSettings();
  overlay = 'settings';
  selectMap(map);
  tell(next === 'match' ? '1v5 bots: 1/2/3 weapons, R reload.' : '');
}

// ── KZ Checkpoint & Teleport Actions ──
function handleSaveCp() {
  if (!map || !player || mode === 'match') return;
  const entry = saveCheckpoint(getCpStack(), player, { keepVelocity: $('cp-keep-vel').checked });
  persistCheckpoints();
  toast(`Saved ${entry.name}`);
  refreshCheckpointsUi();
}
function handleLoadCp(targetIndex) {
  if (!map || !player || mode === 'match') return;
  const stack = getCpStack();
  const pose = teleportToCheckpoint(stack, player, targetIndex ?? stack.index, { restoreVelocity: $('cp-keep-vel').checked });
  if (!pose) { toast('No checkpoint saved (Press C first)'); return; }
  applyTeleportPose(pose);
  const respawned = practiceLoadout ? respawnAllPracticeTargets(practiceLoadout) : 0;
  if (respawned) refresh();
  toast(`Teleported to ${pose.name}${respawned ? ` · ${respawned} target${respawned === 1 ? '' : 's'} respawned` : ''}`);
  refreshCheckpointsUi();
}
function handleUndoTp() {
  if (!map || !player || mode === 'match') return;
  const pose = undoLastTeleport(getCpStack(), player);
  if (!pose) { toast('Nothing to undo'); return; }
  applyTeleportPose(pose);
  const respawned = practiceLoadout ? respawnAllPracticeTargets(practiceLoadout) : 0;
  if (respawned) refresh();
  toast(`Undid last teleport${respawned ? ` · ${respawned} target${respawned === 1 ? '' : 's'} respawned` : ''}`);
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
  toast('Teleported to crosshair');
  refreshCheckpointsUi();
}

function practiceMovement() {
  const autoHop = $('auto-hop').checked;
  const loadout = match ?? practiceLoadout;
  return physicsPreset === 'csgo-standard'
    ? mirageMovement(loadout.weapon, autoHop, customPhysics, scopeLevel > 0)
    : { autoHop, physics: { ...customPhysics } };
}

function resetRouteDraft() {
  routeJob?.abort();
  routeJob = undefined;
  calculatedRun = null;
  routeDraft = { waypoints: [] };
}

function showRouteDraft(status = '') {
  const { start, waypoints, finish, result } = routeDraft;
  routeDraft.preview = {
    points: finish ? [...waypoints, finish] : waypoints,
    poses: result?.poses ?? (start ? [start] : []),
  };
  routeDraft.status = status;
  needsDraw = true;
  refreshRouteCalculator();
}

function refreshRouteCalculator() {
  // The runboost teammate works in practice and in 1v5; the route calculator is practice only.
  const allowed = !atMenu && !reviewing && Boolean((match ?? practiceLoadout)?.health);
  const editing = allowed && !recorder && !moveRecorder && !routePlayback.active && !calculatedRun;
  $('calculated-routes').hidden = !allowed || mode === 'match';
  $('runboost-controls').hidden = !allowed;
  $('calc-route-start').disabled = !editing || Boolean(routeJob);
  $('calc-route-waypoint').disabled = !editing || Boolean(routeJob) || routeDraft.waypoints.length >= 3;
  $('calc-route-finish').disabled = !editing || Boolean(routeJob);
  $('calc-route-find').disabled = !editing || Boolean(routeJob) || !routeDraft.start || !routeDraft.finish;
  $('calc-route-run').disabled = !calculatedRun && (!editing || Boolean(routeJob) || !routeDraft.result);
  $('calc-route-run').textContent = calculatedRun ? 'Stop (F8)' : 'Run';
  $('calc-route-record').disabled = !editing || Boolean(routeJob) || !routeDraft.result;
  $('calc-route-clear').disabled = !editing || !routeDraft.preview;
  $('calc-route-clear').textContent = routeJob ? 'Cancel search' : 'Clear';
  $('calc-route-status').textContent = routeDraft.status || 'Set a start and mark a finish.';
  $('runboost-place').disabled = !editing || Boolean(routeJob);
  $('runboost-remove').disabled = $('runboost-reset').disabled = !editing || !runboostTeammate || Boolean(routeJob);
  $('runboost-cue').disabled = !allowed || !runboostTeammate || runboostTeammate.dynamic || Boolean(calculatedRun || routePlayback.active);
  $('runboost-status').textContent = $('runboost-dynamic').checked
    ? (runboostTeammate ? 'Move while on the teammate: they walk the way your keys point. Jump off to keep their speed.'
      : 'The teammate appears where you stand, with you on their head, and mirrors your movement.')
    : runboostTeammate
      ? 'Jump in place on the teammate so they can stand, then jump again after you run together.'
      : 'The teammate appears where you stand, with you on their head, and runs the way you face.';
}

function markRouteStart() {
  if (!player?.grounded || player.ladder || player.ascender || player.noclipOrigin) {
    showRouteDraft('Stand on the ground or on the teammate to set a start.');
    return;
  }
  const start = structuredClone(player);
  let requireBoost = false;
  if (runboostTeammate) {
    start.boostState = structuredClone(runboostTeammate);
    requireBoost = isOnRunboostTeammate(start.boostState, start);
    if (requireBoost) cueRunboost(start.boostState, start);
  }
  routeDraft.start = start;
  routeDraft.requireBoost = requireBoost;
  routeDraft.result = null;
  showRouteDraft(requireBoost ? 'Runboost start saved. Mark the finish.' : 'Start saved. Mark the finish.');
}

function markRoutePoint(finish) {
  const aim = gameplayPose();
  let point;
  if (finish) point = resolveCrosshairTeleport(map, aim, 30);
  else {
    const hit = tracePracticeShot(map, aim, 30);
    if (hit.impact) {
      const [x, y, z] = hit.to;
      point = { x, y, z };
    }
  }
  if (!point) { showRouteDraft(finish ? 'Aim at a clear landing.' : 'Aim at a surface to mark a waypoint.'); return; }
  if (finish) routeDraft.finish = point;
  else routeDraft.waypoints = [...routeDraft.waypoints, point];
  routeDraft.result = null;
  showRouteDraft(finish ? 'Finish marked.' : `Waypoint ${routeDraft.waypoints.length} marked.`);
}

async function findCalculatedRoute() {
  if (routeJob || !routeDraft.start || !routeDraft.finish || !practiceLoadout?.health) return;
  const draft = routeDraft;
  const course = map;
  const job = new AbortController();
  const movement = practiceMovement();
  draft.result = null;
  routeJob = job;
  showRouteDraft('Searching with the active movement physics…');
  let status = 'No route found. Try a closer finish or fewer waypoints.';
  try {
    const result = await calculateRoute({
      player: draft.start, points: draft.preview.points, movement,
      nearbySolids: (x, z, radius, low, high) => course.nearbySolids?.(x, z, radius, low, high) ?? course.solids,
      signal: job.signal, requireBoost: draft.requireBoost,
      report: ({ reached }) => {
        if (reached > 0) status = `Passed ${reached} of ${draft.waypoints.length} waypoints. Try a closer landing or move the first missed waypoint.`;
        else if (draft.waypoints.length) status = 'Couldn’t reach the first waypoint. Aim lower or move it closer to the start.';
      },
      ...(draft.start.boostState && { step: (candidate, input, solids, options) => {
        // Search branches own their teammate state, including the sprint phase.
        candidate.boostState = { ...candidate.boostState };
        const { events, takeoffSpeed } = stepRunboost(candidate.boostState, candidate, input, solids, options, course);
        return takeoffSpeed === null ? events : [...events, 'runboost'];
      } }),
    });
    if (result?.inputs.length && !job.signal.aborted) {
      draft.result = result;
      draft.movement = movement;
      status = `Route found · ${(result.inputs.length * TICK).toFixed(2)} s · F8 runs it.`;
    }
  } catch (error) {
    if (!job.signal.aborted) {
      console.error('Route calculation failed', error);
      status = 'Route calculation failed.';
    }
  } finally {
    if (routeJob === job) {
      routeJob = undefined;
      showRouteDraft(job.signal.aborted ? 'Search cancelled.' : status);
    }
  }
}

function startCalculatedRun(recordToTake = false) {
  if (calculatedRun) { finishCalculatedRun('Route stopped'); return; }
  if (atMenu || reviewing || busy || routeJob || recorder || moveRecorder || routePlayback.active || !practiceLoadout?.health) return;
  const { start, result, movement } = routeDraft;
  if (!result) { toast('Calculate a route first'); return; }
  if (JSON.stringify(movement) !== JSON.stringify(practiceMovement())) {
    toast('Movement settings changed. Recalculate the route.');
    return;
  }
  const { boostState, ...pose } = structuredClone(start);
  applyTeleportPose(pose);
  Object.assign(player, pose);
  runboostTeammate = boostState ?? null;
  calculatedRun = { route: result, movement, tick: 0, recordToTake };
  if (recordToTake) record();
  else if (!active()) lock();
  refreshRouteCalculator();
}

function finishCalculatedRun(message, keepRecording = false) {
  const save = calculatedRun?.recordToTake && recorder;
  calculatedRun = null;
  toast(save ? `${message} · Recording continues until End game` : message, 2.4);
  refreshRouteCalculator();
}

function setRunboostTeammate(teammate) {
  runboostTeammate = teammate;
  routeDraft.start = routeDraft.result = null;
  showRouteDraft();
  if (teammate) void ensureDirectorPlayerModels();
}

function cueBoost() {
  if (!runboostTeammate || calculatedRun || routePlayback.active || !(match ?? practiceLoadout)?.health) return;
  if (runboostTeammate.dynamic) { toast('Dynamic teammate: stand on them and move'); return; }
  if (!cueRunboost(runboostTeammate, player)) { toast(isOnRunboostTeammate(runboostTeammate, player) ? 'Teammate already running' : 'Get on the teammate first'); return; }
  toast(runboostTeammatePose(runboostTeammate).crouched ? 'Jump in place so the teammate can stand' : 'Teammate running');
  if (!active()) lock();
}

// ── Wire UI Event Handlers ──
$('calc-route-start').onclick = markRouteStart;
$('calc-route-waypoint').onclick = () => markRoutePoint(false);
$('calc-route-finish').onclick = () => markRoutePoint(true);
$('calc-route-find').onclick = findCalculatedRoute;
$('calc-route-run').onclick = () => startCalculatedRun();
$('calc-route-record').onclick = () => startCalculatedRun(true);
$('calc-route-clear').onclick = () => {
  if (routeJob) { routeJob.abort(); return; }
  resetRouteDraft();
  needsDraw = true;
  refreshRouteCalculator();
};
$('runboost-place').onclick = () => {
  // The teammate takes the player's spot and the player rides on its head, facing the way they face.
  const teammate = player && placeRunboostUnderPlayer(player, map, $('runboost-dynamic').checked);
  if (!teammate) { toast(player?.grounded ? 'No room to stand on a teammate here' : 'Stand on the ground to place the teammate'); return; }
  setRunboostTeammate(teammate);
  needsDraw = true;
};
$('runboost-cue').onclick = cueBoost;
$('runboost-dynamic').onchange = () => {
  saveSettings();
  // Switching modes puts an existing teammate back at its start in the new style.
  if (runboostTeammate) {
    const next = { ...runboostTeammate, dynamic: $('runboost-dynamic').checked };
    if (resetRunboostTeammate(next, player)) setRunboostTeammate(next);
    else { $('runboost-dynamic').checked = !$('runboost-dynamic').checked; toast('Move away from the teammate’s start first'); }
  }
  refreshRouteCalculator();
};
$('runboost-reset').onclick = () => {
  if (!resetRunboostTeammate(runboostTeammate, player)) { toast('Move away from the teammate’s start first'); return; }
  setRunboostTeammate(runboostTeammate);
};
$('runboost-remove').onclick = () => setRunboostTeammate(null);
elements.engage.onclick = lock;
$('live-bot-fire').onchange = saveSettings;
$('auto-respawn-targets').onchange = saveSettings;
$('bot-esp').onchange = () => { needsDraw = true; saveSettings(); };
$('respawn-targets').onclick = () => {
  if (!practiceLoadout) return;
  const count = respawnPracticeTargets(practiceLoadout);
  if (count) tell(count === 1 ? 'Target respawned.' : `${count} targets respawned.`);
  refresh();
};
$('clear-bots').onclick = () => {
  if (!practiceLoadout || recorder) return;
  practiceLoadout.bots.length = 0;
  tell();
  persistPracticeSpawns();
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
  else {
    void ensureDirectorPlayerModels();
    tell('Target placed. Shoot to test killfeed or start recording.');
    persistPracticeSpawns();
  }
  refresh();
};

function persistPracticeSpawns() {
  practiceSpawns[sessionKey(map, 'practice')] = snapshotPracticeSpawns(practiceLoadout);
  saveSettings();
}

function refreshBotList() {
  const list = $('bot-list');
  if (!list) return;
  const bots = practiceLoadout?.bots ?? [];
  list.hidden = mode === 'match' || !practiceLoadout;
  if (list.hidden) {
    list.replaceChildren();
    return;
  }
  list.replaceChildren(...bots.map((bot, index) => {
    const row = document.createElement('div');
    row.className = 'bot-row';
    const name = document.createElement('span');
    name.className = 'bot-name';
    name.textContent = `Target ${index + 1}`;
    const status = document.createElement('small');
    status.className = 'bot-status';
    status.textContent = bot.alive ? `${Math.max(0, Math.round(bot.health ?? 0))} HP` : 'Dead';
    const respawn = document.createElement('button');
    respawn.type = 'button';
    respawn.textContent = 'Respawn';
    respawn.onclick = () => {
      if (!practiceLoadout) return;
      if (!respawnPracticeTarget(practiceLoadout, index, { force: true })) return;
      tell(`Target ${index + 1} respawned.`);
      persistPracticeSpawns();
      refresh();
    };
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.dataset.botRemove = '';
    remove.textContent = 'Delete';
    remove.onclick = () => {
      if (!practiceLoadout) return;
      practiceLoadout.bots.splice(index, 1);
      practiceLoadout.bots.forEach((entry, next) => { entry.id = next; });
      tell(`Target ${index + 1} deleted.`);
      persistPracticeSpawns();
      refresh();
    };
    row.append(name, status, respawn, remove);
    return row;
  }));
}
$('buy-done').onclick = lock;
$('settings-buy').onclick = openBuy;
$('return-menu').onclick = goMenu;
$('review-menu').onclick = goMenu;
elements.record.onclick = record;
$('discard-rec').onclick = scrapActiveRecording;
$('take-popup-open').onclick = openPendingTake;
$('take-popup-discard').onclick = discardPendingTake;
elements.practice.onclick = () => switchMode('practice');
elements.match.onclick = () => switchMode('match');
elements.reset.onclick = resetPosition;
elements.checkpoints.onchange = () => {
  preferredCheckpoints[map.id] = elements.checkpoints.value;
  saveSettings();
  selectMap(map, map.checkpoints.find(point => point.id === elements.checkpoints.value), practiceLoadout?.bots);
};
elements.sensitivity.oninput = () => { $('sensitivity-value').textContent = Number(elements.sensitivity.value).toFixed(2); saveSettings(); };
sourceSensitivityControl.onchange = () => {
  if (validSourceSensitivity(sourceSensitivityControl.valueAsNumber)) sourceSensitivity = sourceSensitivityControl.valueAsNumber;
  else sourceSensitivityControl.value = sourceSensitivity.toFixed(4);
  saveSettings();
};
$('auto-hop').onchange = saveSettings;
$('allow-surf-jump').onchange = saveSettings;
$('surf-head-tap').onchange = saveSettings;
$('ej-crouch').onchange = saveSettings;
$('pixel-surf-mode').onchange = saveSettings;
$('mouse-smoothing').onchange = saveSettings;
$('cs-mouse-smoothing').onchange = saveSettings;
$('raw-mouse').onchange = saveSettings;
$('left-hand').onchange = () => { needsDraw = true; saveSettings(); refresh(); };
for (const id of ['video-fps', 'rate', 'video-resolution', 'video-aspect', 'video-quality',
  'video-speed', 'video-speedo', 'video-keys', 'video-crosshair', 'video-killfeed', 'video-quick-save', 'video-hide-viewmodel', 'video-audio', 'video-blend', 'video-shutter',
  'video-fade-in', 'video-fade-out', 'video-supersample']) {
  $(id).onchange = () => { needsDraw = true; saveSettings(); refreshVideoSummary(); };
}
// Aim Assist controls
for (const btn of document.querySelectorAll('[data-aim-preset]')) {
  btn.onclick = () => applyAimAssistPreset(btn.dataset.aimPreset);
}
$('aim-assist').onchange = () => {
  setAimAssistEnabled($('aim-assist').checked);
  syncAimAssistControls();
  saveSettings();
};
$('aim-assist-strength').oninput = () => {
  aimAssistConfig.strength = Math.max(0, Math.min(1, $('aim-assist-strength').valueAsNumber));
  syncAimAssistControls();
  saveSettings();
};
$('aim-assist-fov').oninput = () => {
  aimAssistConfig.fov = Math.max(2, Math.min(90, $('aim-assist-fov').valueAsNumber));
  syncAimAssistControls();
  saveSettings();
};
$('aim-assist-target').onchange = () => {
  const value = $('aim-assist-target').value;
  aimAssistConfig.target = ['head', 'chest'].includes(value) ? value : 'auto';
  syncAimAssistControls();
  saveSettings();
};
$('aim-assist-magnet').onchange = () => {
  aimAssistConfig.magnet = $('aim-assist-magnet').checked;
  syncAimAssistControls();
  saveSettings();
};
$('aim-assist-wallbang').onchange = () => {
  aimAssistConfig.wallbang = $('aim-assist-wallbang').checked;
  syncAimAssistControls();
  saveSettings();
};
$('enemy-armor').onchange = () => {
  enemyArmor = setEnemyArmor($('enemy-armor').value);
  refreshEnemyArmor(match?.bots ?? practiceLoadout?.bots);
  saveSettings();
  toast(`Enemy armour: ${enemyArmor === 'helmet' ? 'Kevlar + Helmet' : enemyArmor === 'kevlar' ? 'Kevlar' : 'Off'}`, 1.6);
};
for (const [id, setStyle] of [['glove-ct', value => { gloveCt = value; }], ['glove-t', value => { gloveT = value; }]]) {
  $(id).onchange = () => {
    setStyle(gloveStyleId($(id).value));
    // Choosing a team style hands control back to the two selects; clear the single-skin
    // pick so it cannot keep overriding the new choice, and refresh its selected state.
    if (gloveSkin) {
      gloveSkin = '';
      mountGlovePicker();
    }
    applyGloveSettings();
    saveSettings();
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
function syncBotSiteControls() {
  const lobbyRow = $('lobby-site-row');
  const lobbySelect = $('lobby-bot-site');
  const def = chosenMap();
  const hasThirdSite = /\bC\b/.test(def?.sites ?? '');
  if (lobbyRow && lobbySelect) {
    lobbyRow.hidden = lobbyMode !== 'match';
    $('lobby-round-row').hidden = lobbyMode !== 'match';
    const lobbyOptions = [
      new Option('Auto (rotate sites)', 'auto'),
      new Option('A Site', 'a'),
      new Option('B Site', 'b'),
      ...(hasThirdSite ? [new Option('C Site', 'c')] : []),
      new Option('Roam (full map)', 'roam'),
    ];
    lobbySelect.replaceChildren(...lobbyOptions);
    lobbySelect.value = lobbyOptions.some(o => o.value === botSite) ? botSite : 'auto';
  }
  const row = $('bot-site-row');
  const select = $('bot-site');
  if (!row || !select) return;
  const showMatchSites = mode === 'match' && Boolean(match);
  row.hidden = !showMatchSites;
  if (!showMatchSites) return;
  const activeLabel = match.activeSite ? ` (${match.activeSite.name})` : '';
  const options = [
    new Option(`Auto (rotate)${match.targetSite === 'auto' ? activeLabel : ''}`, 'auto'),
    ...(match.sites ?? []).map(site => new Option(site.name, site.id)),
    new Option('Roam (full map)', 'roam'),
  ];
  select.replaceChildren(...options);
  select.value = options.some(o => o.value === botSite) ? botSite : 'auto';
  select.disabled = busy || reviewing;
}

$('lobby-mode').onchange = () => {
  lobbyMode = $('lobby-mode').value === 'match' ? 'match' : 'practice';
  syncBotSiteControls();
  saveSettings();
};
$('lobby-team').onchange = saveSettings;
$('lobby-round').onchange = () => {
  pistolRound = $('lobby-round').value === 'pistol';
  saveSettings();
};
$('lobby-bot-site').onchange = () => {
  botSite = $('lobby-bot-site').value;
  syncBotSiteControls();
  saveSettings();
};
$('bot-site').onchange = () => {
  botSite = $('bot-site').value;
  if (match) {
    const active = setMatchSite(match, botSite);
    toast(active ? `Enemies setting up on ${active.name}` : 'Enemies roaming full map', 2.2);
  }
  saveSettings();
  refresh();
};
$('lobby-physics').onchange = () => applyPhysicsPreset($('lobby-physics').value);
for (const btn of document.querySelectorAll('[data-physics-preset]')) {
  btn.onclick = () => applyPhysicsPreset(btn.dataset.physicsPreset);
}
$('air-accel').oninput = () => { customPhysics.airAcceleration = $('air-accel').valueAsNumber; syncPhysicsReadouts(); saveSettings(); };
$('max-speed').oninput = () => { customPhysics.maxHorizontalSpeed = $('max-speed').valueAsNumber / SOURCE_UNITS_PER_METER; syncPhysicsReadouts(); saveSettings(); };
$('gravity-scale').oninput = () => { customPhysics.gravity = $('gravity-scale').valueAsNumber; syncPhysicsReadouts(); saveSettings(); };
$('jumpbug-boost').oninput = () => { customPhysics.jumpbugBoost = $('jumpbug-boost').valueAsNumber; syncPhysicsReadouts(); saveSettings(); };

// Checkpoints & Movement Route Recorder UI buttons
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
$('route-play-toggle').onclick = () => toggleRoutePlayback({ recordToTake: false });
$('route-record-replay').onclick = () => toggleRoutePlayback({ recordToTake: true });
$('route-list').onchange = () => { routeStore.selectedId = $('route-list').value; refreshRoutesUi(); };
$('route-delete').onclick = () => {
  const sel = selectedMovementRoute(routeStore, map?.id);
  if (!sel) return;
  deleteMovementRoute(routeStore, sel.id);
  persistRoutes();
  toast(`Deleted "${sel.name}"`);
  refreshRoutesUi();
};
$('route-open-replay').onclick = () => {
  const sel = selectedMovementRoute(routeStore, map?.id);
  if (!sel || busy || recorder) return;
  openReplay(sel.replay);
};
$('route-export').onclick = async () => {
  const sel = selectedMovementRoute(routeStore, map?.id);
  if (!sel || busy) return;
  busy = true;
  refresh();
  try { await saveFile('json', exportMovementRoute(sel), 'route'); }
  catch (error) { tell(error.message); }
  finally { busy = false; refresh(); }
};
$('route-import').onclick = () => $('route-file').click();
$('route-file').onchange = async () => {
  const input = $('route-file');
  const file = input.files[0];
  input.value = '';
  if (!file || busy) return;
  try {
    const { name, replay: importedReplay } = importMovementRoute(await file.text(), [...availableMapIds]);
    const def = prepared.maps.find(row => row.id === importedReplay.mapId);
    const saved = saveMovementRoute(routeStore, importedReplay, { name, mapName: def?.name });
    if (saved) {
      persistRoutes();
      toast(`Imported route "${saved.name}"`);
      refreshRoutesUi();
    }
  } catch (error) { tell(error.message); }
};

// HUD & Indicator controls
for (const id of ['fake-score-ally', 'fake-score-enemy', 'fake-armor', 'fake-money', 'fake-player-name',
  'clean-rec-hud', 'ind-show-tech', 'ind-show-speed', 'ind-show-takeoff', 'val-show-minimap']) {
  $(id).onchange = () => { saveSettings(); refresh(); };
  if ($(id).type === 'text' || $(id).type === 'number') $(id).oninput = saveSettings;
}
$('ind-font').onchange = () => {
  applyIndicatorFont($('ind-font').value);
  saveSettings();
};
$('trigger-fake-kill').onclick = pushTestKill;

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

function applyViewmodelPreset(preset) {
  setViewmodelFov(preset.fov);
  refreshViewmodelFov();
  for (let i = 0; i < 3; i++) viewmodelOffset[i] = preset.offset[i];
  syncViewmodelOffsetControls();
  if (preset.motion) motionControls.forEach((control, index) => {
    const val = preset.motion[index] ?? DEFAULT_VIEWMODEL_MOTION[index];
    control.value = val;
    viewmodelMotion[index] = control.valueAsNumber;
    control.nextElementSibling.textContent = formatMotionValue(index, viewmodelMotion[index]);
  });
  if (typeof preset.leftHand === 'boolean') $('left-hand').checked = preset.leftHand;
  const saved = saveSettings();
  refresh();
  return saved;
}

function updateCustomViewmodelControls(message = '') {
  $('save-custom-viewmodel').textContent = customViewmodelPreset ? 'Update custom' : 'Save custom';
  $('load-custom-viewmodel').disabled = !customViewmodelPreset;
  $('custom-viewmodel-status').textContent = message;
  $('custom-viewmodel-status').hidden = !message;
}

for (const button of document.querySelectorAll('[data-vm-preset]')) {
  button.onclick = () => {
    applyViewmodelPreset(VIEWMODEL_PRESETS[button.dataset.vmPreset]);
    updateCustomViewmodelControls();
  };
}
$('save-custom-viewmodel').onclick = () => {
  const preset = readCustomViewmodel({
    fov: $('viewmodel-fov').valueAsNumber,
    offset: cs2ViewmodelControls ? csgoOffsetToMeters(...viewmodelControls.map(control => control.valueAsNumber)) : viewmodelOffset,
    motion: viewmodelMotion,
    leftHand: $('left-hand').checked,
  });
  if (!preset) return;
  const previous = customViewmodelPreset;
  customViewmodelPreset = preset;
  const saved = saveSettings();
  if (!saved) customViewmodelPreset = previous;
  updateCustomViewmodelControls(saved ? 'Custom viewmodel saved.' : settingsError);
};
$('load-custom-viewmodel').onclick = () => {
  if (!customViewmodelPreset) return;
  const saved = applyViewmodelPreset(customViewmodelPreset);
  updateCustomViewmodelControls(saved ? 'Custom viewmodel loaded.' : settingsError);
};
updateCustomViewmodelControls();

for (const id of ['agent-hands', 'buy-agent-hands', 'lobby-agent']) {
  $(id).onchange = () => { void switchAgentHands($(id).value); };
}

// Live map switcher inside Settings
$('live-map-switch').onchange = async () => {
  const activeGame = map ? (isCounterStrikeMap(map) ? 'cs2' : 'valorant') : lobbyGame;
  const def = availableStandardMaps(activeGame).find(row => row.id === $('live-map-switch').value);
  if (!def || def.id === map?.id || busy || recorder) return;
  const team = map?.team ?? $('lobby-team').value;
  if (!maps.has(def.id)) {
    cancelGraphicsWarmup();
    unlock();
    const evicted = pendingTake?.mapId !== map.id && evictMap(map.id);
    if (evicted) {
      renderer.renderLists.dispose();
      void sfx.setMapWeaponAudio();
    }
    tell(`Loading ${def.name}…`);
    const ok = await ensureMenuMap(def);
    if (!ok) {
      const error = startupError || `Failed to load ${def.name}.`;
      if (evicted) goMenu();
      startupError = error;
      tell(error);
      refresh();
      return;
    }
  }
  if (!def.external) await ensureStartupDirectorArmory();
  tell();
  $('map-choice').value = preferredMapId = def.id;
  saveSettings();
  const course = selectCourseTeam(maps.get(def.id), team);
  await prepareSavedWeapons(course, mode);
  selectMap(course);
};

// Settings tab navigation
const settingsPages = [...document.querySelectorAll('[data-settings-page]')];
const settingsPanels = [...document.querySelectorAll('[data-settings-panel]')];
for (const button of settingsPages) {
  button.onclick = () => {
    activeSettingsPage = button.dataset.settingsPage;
    for (const page of settingsPages) page.setAttribute('aria-pressed', String(page === button));
    for (const panel of settingsPanels) panel.hidden = panel.dataset.settingsPanel !== activeSettingsPage;
    needsDraw = true;
  };
}

$('render-scale').onchange = () => { resized = true; saveSettings(); };
$('upscaler').onchange = () => { resized = true; frameSettle = TEMPORAL_SETTLE_FRAMES; saveSettings(); refreshUpscaleSharpness(); };
$('upscale-sharpness').oninput = () => { needsDraw = true; frameSettle = TEMPORAL_SETTLE_FRAMES; refreshUpscaleSharpness(); };
$('upscale-sharpness').onchange = saveSettings;
function refreshUpscaleSharpness() {
  const value = $('upscale-sharpness').valueAsNumber;
  $('upscale-sharpness-val').textContent = value > 0 ? `${Math.round(value * 100)}%` : 'Off';
}
refreshUpscaleSharpness();
function refreshMotionBlur() {
  const amount = motionBlurControl.valueAsNumber;
  $('motion-blur-val').textContent = amount > 0 ? amount.toFixed(2) : 'Off';
  if (reviewMotionBlurControl.valueAsNumber !== amount) reviewMotionBlurControl.value = amount;
  $('review-motion-blur-val').textContent = amount > 0 ? amount.toFixed(2) : 'Off';
}
refreshMotionBlur();
motionBlurControl.oninput = () => { refreshMotionBlur(); needsDraw = true; saveSettings(); };
function refreshReviewMotionBlur() {
  const amount = reviewMotionBlurControl.valueAsNumber;
  if (motionBlurControl.valueAsNumber !== amount) motionBlurControl.value = amount;
  $('motion-blur-val').textContent = amount > 0 ? amount.toFixed(2) : 'Off';
  $('review-motion-blur-val').textContent = amount > 0 ? amount.toFixed(2) : 'Off';
}
reviewMotionBlurControl.oninput = () => {
  refreshReviewMotionBlur();
  motionBlurCut = true;
  needsDraw = true;
  saveSettings();
};
reviewBotEspControl.onchange = () => { needsDraw = true; saveSettings(); };
function applyMirageVideoGrade(view) {
  view?.setMirageColorGrade(mirageContrastControl.valueAsNumber / 100, mirageSaturationControl.valueAsNumber / 100);
}
for (const [control] of mirageGradeControls) {
  const refreshValue = () => {
    const text = `${control.value}%`;
    $(`${control.id}-val`).textContent = text;
    control.setAttribute('aria-valuetext', text);
  };
  refreshValue();
  control.oninput = () => {
    refreshValue();
    applyMirageVideoGrade(scenes.get('local-mirage'));
    needsDraw = true;
  };
  control.onchange = saveSettings;
}
function refreshViewmodelFov() { $('viewmodel-fov-value').textContent = `${$('viewmodel-fov').value}°`; }
refreshViewmodelFov();
viewmodelFovControl.oninput = () => { viewmodelFov = viewmodelFovControl.valueAsNumber; refreshViewmodelFov(); needsDraw = true; saveSettings(); };
for (const [index, control] of viewmodelControls.entries()) {
  control.oninput = () => {
    const [x, y, z] = viewmodelControls.map(ctrl => ctrl.valueAsNumber);
    const meters = csgoOffsetToMeters(x, y, z);
    const axis = [0, 2, 1][index];
    viewmodelOffset[axis] = meters[axis];
    control.nextElementSibling.value = control.valueAsNumber.toFixed(1);
    needsDraw = true;
    saveSettings();
  };
}
for (const [index, control] of motionControls.entries()) {
  control.oninput = () => {
    viewmodelMotion[index] = control.valueAsNumber;
    control.nextElementSibling.textContent = formatMotionValue(index, viewmodelMotion[index]);
    saveSettings();
    needsDraw = true;
  };
  control.nextElementSibling.textContent = formatMotionValue(index, viewmodelMotion[index]);
}
$('show-fps').onchange = saveSettings;
$('fps-limit').onchange = saveSettings;
$('latency-mode').onchange = saveSettings;
$('reduced-distance').onchange = () => { needsDraw = true; saveSettings(); };
$('save-fps-log').onclick = async () => {
  busy = true;
  refresh();
  try { await saveFile('csv', frameLog.csv(), 'fps'); }
  catch (error) { tell(error.message); }
  finally { busy = false; refresh(); }
};
$('run-benchmark').onclick = () => {
  startBenchmark();
};

for (const action of Object.keys(bindings)) {
  const primaryBtn = $(`${action}-bind`);
  const pair = document.createElement('div');
  pair.className = 'bind-pair';
  primaryBtn.replaceWith(pair);
  pair.append(primaryBtn);
  const altBtn = document.createElement('button');
  altBtn.id = `${action}-bind-alt`;
  altBtn.type = 'button';
  altBtn.className = 'bind-alt';
  altBtn.setAttribute('aria-labelledby', `${action}-bind-label ${action}-bind-alt`);
  pair.append(altBtn);

  primaryBtn.onclick = () => {
    const same = binding?.action === action && binding?.slot === 0;
    binding = same ? null : { action, slot: 0 };
    $('binding-status').textContent = binding
      ? 'Press a key, click a mouse button, or scroll (can share keys across actions). Esc cancels.'
      : 'Select a binding to change it.';
    refresh();
  };
  altBtn.onclick = () => {
    const same = binding?.action === action && binding?.slot === 1;
    binding = same ? null : { action, slot: 1 };
    $('binding-status').textContent = binding
      ? 'Press a second key, click a mouse button, or scroll. Backspace clears, Esc cancels.'
      : 'Select a binding to change it.';
    refresh();
  };
  altBtn.oncontextmenu = event => {
    event.preventDefault();
    const update = rebindMovementKey(bindings, action, null, { slot: 1 });
    if (!update) return;
    bindings = update.bindings;
    if (binding?.action === action && binding?.slot === 1) binding = null;
    saveSettings();
    $('binding-status').textContent = `Cleared alternate key for ${$(`${action}-bind-label`).textContent}.`;
    refresh();
  };
}
document.addEventListener('pointerlockchange', () => {
  // The replay editor locks the stage to look around with the free cam; that is not the game's mouse capture.
  if (document.pointerLockElement && document.pointerLockElement !== elements.arena) return;
  if (document.pointerLockElement === elements.arena && (atMenu || reviewing || overlay || !document.hasFocus())) {
    document.exitPointerLock();
    return;
  }
  if (document.pointerLockElement === elements.arena) {
    mouseWasCaptured = true;
    mouseCaptureDroppedAt = -Infinity;
    window.studio?.setCursorCaptured?.(true);
    if ([mouseCaptureFailed, mouseFocusLost].includes(elements['live-status'].textContent)) tell();
  } else {
    const focusLost = mouseWasCaptured && !document.hasFocus();
    if (mouseWasCaptured) mouseCaptureDroppedAt = performance.now();
    mouseWasCaptured = false;
    window.studio?.setCursorCaptured?.(false);
    resetInputs();
    if (!atMenu && !reviewing && !overlay && !benchmarkRunner) {
      overlay = 'settings';
      resumeAfterFocusLoss = focusLost;
      if (focusLost) tell(mouseFocusLost);
    }
  }
  refresh();
});
window.addEventListener('blur', () => {
  if (benchmarkRunner) { stopBenchmark({ showSummary: true }); return; }
  if (!atMenu && !reviewing && !overlay) {
    const wasCaptured = mouseWasCaptured;
    overlay = 'settings';
    unlock();
    resumeAfterFocusLoss = wasCaptured;
    if (wasCaptured) tell(mouseFocusLost);
    refresh();
  } else {
    if (!atMenu && !reviewing && overlay === 'settings' && performance.now() - mouseCaptureDroppedAt < 250) {
      resumeAfterFocusLoss = true;
      mouseCaptureDroppedAt = -Infinity;
      tell(mouseFocusLost);
      refresh();
    }
    resetInputs();
  }
  if (binding) {
    binding = null;
    $('binding-status').textContent = 'Binding canceled.';
    refresh();
  }
});
document.addEventListener('mousemove', event => {
  if (active() && !benchmarkRunner && !routePlayback.active && !calculatedRun && (match ?? practiceLoadout).health > 0) {
    mouseLook.add(event.movementX, event.movementY, event.timeStamp, performance.now());
  }
});

function captureBinding(code) {
  const status = $('binding-status');
  if (code === 'Escape') {
    status.textContent = 'Binding canceled.';
  } else if (binding?.slot === 1 && (code === 'Backspace' || code === 'Delete')) {
    const update = rebindMovementKey(bindings, binding.action, null, { slot: 1 });
    if (update) {
      bindings = update.bindings;
      saveSettings();
      status.textContent = `Cleared alternate key for ${$(`${binding.action}-bind-label`).textContent}.`;
    } else {
      status.textContent = 'No alternate key to clear.';
    }
  } else {
    const update = rebindMovementKey(bindings, binding.action, code, { slot: binding.slot });
    if (!update) {
      status.textContent = 'That input is reserved. Choose another input, or press Esc.';
      return;
    }
    const label = $(`${binding.action}-bind-label`).textContent;
    bindings = update.bindings;
    saveSettings();
    const keys = bindingKeys(bindings[binding.action]).map(movementKeyLabel).join(' / ');
    const sharedNames = (update.sharedWith ?? []).map(other => $(`${other}-bind-label`)?.textContent ?? other);
    status.textContent = sharedNames.length
      ? `${label} uses ${keys} (shared with ${sharedNames.join(', ')}).`
      : `${label} uses ${keys}.`;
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
  if (benchmarkRunner) {
    consumeInput(event);
    return;
  }
  const code = wheelInput(event.deltaY);
  if (!code) return;
  if (binding) {
    consumeInput(event);
    captureBinding(code);
    return;
  }
  if (!active()) return;
  consumeInput(event);
  const matched = movementActionsForInput(bindings, code);
  if (matched.length) {
    inputPulses.add(code);
    for (const act of matched) pulseBinding(act, code);
  } else jumpPulse = true;
}, { capture: true, passive: false });

document.addEventListener('mousedown', event => {
  if (benchmarkRunner) {
    consumeInput(event);
    return;
  }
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
  const matched = movementActionsForInput(bindings, code);
  if (matched.length) {
    if (inputKeys.has(code)) return;
    inputKeys.add(code);
    for (const act of matched) pulseBinding(act, code);
  } else if (event.button === 2 && usesScope(weapon ?? (match ?? practiceLoadout).weapon)) {
    scopeRequested = true;
  } else if (event.button === 0 || (event.button === 2 && WEAPONS[weapon ?? (match ?? practiceLoadout).weapon].melee)) {
    if (weapon === undefined) attackBeforeSwitch = true;
    if (event.button === 0) {
      fire = firePulse = true;
      fireBufferUntil = simulated + 0.14;
      // Capped at arrival like mouse movement (mouse-look.mjs): the shot's tick windows the turn up to this time.
      firePressedAt = Math.min(event.timeStamp, performance.now());
    } else secondaryAttack = secondaryAttackHeld = true;
  }
}, true);

document.addEventListener('mouseup', event => {
  const code = mouseButtonInput(event.button);
  if (!code) return;
  inputKeys.delete(code);
  if (event.button === 0) fire = false;
  if (event.button === 2) secondaryAttackHeld = false;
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
  if (benchmarkRunner) {
    consumeInput(event);
    if (event.code === 'Escape' && !event.repeat) stopBenchmark({ showSummary: true });
    return;
  }
  if (binding) {
    consumeInput(event);
    if (!event.repeat) captureBinding(event.code);
    return;
  }
  if (pendingTake && !recorder && !atMenu && !reviewing && !busy && !document.querySelector('dialog[open]')) {
    const editable = event.target && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName);
    if (event.code === 'Tab' && !event.repeat && (active() || !editable)) {
      event.preventDefault();
      if (event.shiftKey) discardPendingTake();
      else openPendingTake();
      return;
    }
    if ((event.code === 'Backspace' || (event.code === 'F9' && event.shiftKey)) && !event.repeat && (active() || !editable)) {
      event.preventDefault();
      discardPendingTake();
      return;
    }
  }
  if (event.code === 'F9' && !event.repeat && !document.querySelector('dialog[open]')) {
    event.preventDefault();
    if (event.shiftKey && recorder) scrapActiveRecording();
    else record();
  }
  if (event.code === 'F8' && active() && practiceLoadout && !event.repeat) {
    event.preventDefault();
    startCalculatedRun();
    return;
  }
  if (event.code === 'Escape' && !event.repeat && !document.querySelector('dialog[open]')) {
    if (active()) { event.preventDefault(); overlay = 'settings'; unlock(); refresh(); return; }
    if (overlay === 'buy') { event.preventDefault(); overlay = 'settings'; refresh(); return; }
    if (canResumeFromEscape()) {
      event.preventDefault();
      if (event.isTrusted && window.studio?.resumeFromEscape) {
        void window.studio.resumeFromEscape().catch(() => false).then(handled => {
          if (!handled && canResumeFromEscape()) lock();
        });
      } else {
        lock();
      }
      return;
    }
  }
  if (overlay === 'buy' && !event.repeat && !isTypingTarget(event.target) && event.target?.tagName !== 'SELECT') {
    const category = ARMORY_CATEGORY_BY_KEY.get(event.code);
    if (category) {
      event.preventDefault();
      selectArmoryCategory(category);
      return;
    }
  }
  if (!active()) return;
  if (event.code !== 'Escape') event.preventDefault();
  if (calculatedRun && !['KeyF', 'KeyR'].includes(event.code)) return;
  inputKeys.add(event.code);
  if (event.repeat) return;
  const boundActions = movementActionsForInput(bindings, event.code);
  if (boundActions.length) {
    for (const act of boundActions) pulseBinding(act, event.code);
    return;
  }

  if (event.code === 'KeyR') reload = true;
  else if (event.code === 'Digit1') weapon = (match ?? practiceLoadout).primaryWeapon;
  else if (event.code === 'Digit2') weapon = (match ?? practiceLoadout).sidearmWeapon;
  else if (event.code === 'Digit3' && weaponAvailable((match ?? practiceLoadout).meleeWeapon)) weapon = (match ?? practiceLoadout).meleeWeapon;
  else if (event.code === 'Digit4') weapon = cycleGrenade(match ?? practiceLoadout, weapon ?? (match ?? practiceLoadout).weapon);
  else if (event.code === 'KeyE') {
    const usable = !routePlayback.active && (match ?? practiceLoadout).health > 0;
    if (usable && map.mapProps) {
      const pose = gameplayPose();
      const hit = tracePracticeShot(map, pose, 3);
      const sight = Math.hypot(...hit.to.map((v,i) => v - hit.from[i]));
      if (map.mapProps.use(pose, simulated, sight)) return;
    }
    if (usable && toggleAscender(player, map.traversal?.ascenders)) {
      if (!player.ascender) toast('Detached', 1.4);
      else if (player.ascender.rope.autoStart !== undefined) toast('Zipline · Riding to the other side', 1.4);
      else toast('Ascender · Forward/back to move, jump or E to detach', 1.4);
    } else if (weaponAvailable(lastWeaponSlot)) weapon = lastWeaponSlot;
  }
  else if (event.code === 'KeyB') openBuy();
  else if (event.code === 'KeyC') handleSaveCp();
  else if (event.code === 'KeyT') handleLoadCp();
  else if (event.code === 'KeyU') handleUndoTp();
  else if (event.code === 'BracketLeft') handleStepCp(-1);
  else if (event.code === 'BracketRight') handleStepCp(1);
  else if (event.code === 'KeyG') handleAimTeleport();
  else if (event.code === 'KeyY') cueBoost();
  else if (event.code === 'KeyV') toggleAimAssist();
  else if (event.code === 'F6') toggleMoveRecorder();
  else if (event.code === 'F7') toggleRoutePlayback({ recordToTake: false });
  else if (event.code === 'KeyH') {
    const next = HUD_STYLES[(HUD_STYLES.indexOf(hudStyle) + 1) % HUD_STYLES.length];
    applyHudStyle(next);
    toast(`HUD: ${next.toUpperCase()}`, 1.2);
  }
  else if (event.code === 'KeyK') pushTestKill();
  else if (event.code === 'Enter' && match) {
    // The armory is manual-only (B); a new round never opens it on its own.
    resetPosition();
  }
  else if (event.code === 'Enter' && practiceLoadout?.health <= 0) resetPosition();
}, true);

// ── Take Loading (.json) ──
// The desktop app opens its own dialog in the take library folder; Chromium's picker opens wherever it was last used.
for (const id of ['lobby-open-take', 'review-open-take', 'settings-open-take']) {
  $(id).onclick = async () => {
    if (!window.studio?.openTake) { $('take-file').click(); return; }
    if (busy || restoringLibrary) return;
    try {
      const picked = await window.studio.openTake();
      if (picked) await openTakeText(picked.text);
    } catch (error) {
      tell(error.message);
      startupError = error.message;
      refresh();
    }
  };
}
$('take-file').onchange = async () => {
  const input = $('take-file');
  const file = input.files[0];
  input.value = '';
  if (!file || busy || restoringLibrary) return;
  try { await openTakeText(await file.text()); }
  catch (error) {
    tell(error.message);
    startupError = error.message;
    refresh();
  }
};

async function openTakeText(text) {
  const parsed = parseReplay(text, [...availableMapIds]);
  const def = prepared.maps.find(row => row.id === parsed.mapId);
  if (def && !def.external) await ensureStartupDirectorArmory();
  if (def && !maps.has(def.id)) {
    const ok = await ensureMenuMap(def);
    if (!ok) throw new Error(startupError || `Could not load ${def.name}.`);
  }
  openReplay(parsed, { saved: true });
}

let takeLibraryRequest = 0;
async function refreshTakeLibrary() {
  const list = $('take-library');
  if (!list) return;
  if (!window.studio?.listTakes) {
    list.replaceChildren(Object.assign(document.createElement('p'), { className: 'empty', textContent: 'Take library needs the desktop app.' }));
    return;
  }
  const request = ++takeLibraryRequest;
  try {
    const rows = await window.studio.listTakes();
    if (request !== takeLibraryRequest) return;
    if (!rows.length) {
      list.replaceChildren(Object.assign(document.createElement('p'), { className: 'empty', textContent: 'No saved takes found.' }));
      return;
    }
    list.replaceChildren(...rows.map(row => {
      const button = document.createElement('button');
      button.type = 'button';
      const title = document.createElement('span');
      const meta = document.createElement('small');
      const size = `${Math.max(1, Math.round(row.size / 1024))} KB`;
      const kept = row.recent ? parseAutosaveName(row.name) : null;
      if (kept) {
        // Kept automatically by the editor: name it by map and length, and say when it was last edited.
        const mapName = prepared.maps.find(def => def.id === kept.mapId)?.name ?? kept.mapId;
        title.textContent = `${mapName} take · ${Math.floor(kept.seconds / 60)}:${String(kept.seconds % 60).padStart(2, '0')}`;
        meta.textContent = `Recent · ${new Date(row.modified).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })} · ${size}`;
        button.classList.add('recent');
        button.title = 'Kept automatically with its latest edit. Save take to keep it for good: only the newest 12 stay here.';
      } else {
        title.textContent = row.name;
        meta.textContent = `${size} · ${new Date(row.modified).toLocaleDateString()}`;
      }
      button.append(title, meta);
      button.onclick = async () => {
        if (busy || restoringLibrary) return;
        try {
          const take = await window.studio.readTake(row.id);
          await openTakeText(take.text);
        } catch (error) {
          tell(error.message);
          refresh();
        }
      };
      return button;
    }));
  } catch (error) {
    if (request === takeLibraryRequest) {
      list.replaceChildren(Object.assign(document.createElement('p'), { className: 'empty', textContent: error.message }));
    }
  }
}
$('take-library-refresh').onclick = () => void refreshTakeLibrary();

// ── Take manager: every saved and recent take, to open, rename, keep or delete ──
const takeManager = window.studio?.takeManager ? createTakeManager($('take-manager'), {
  api: window.studio.takeManager,
  open: async text => {
    try { await openTakeText(text); }
    catch (error) {
      tell(error.message);
      startupError = error.message;
      refresh();
    }
  },
  mapName: id => prepared.maps.find(def => def.id === id)?.name ?? id,
  recentLabel: row => {
    const kept = parseAutosaveName(row.name);
    if (!kept) return row.name;
    const mapName = prepared.maps.find(def => def.id === kept.mapId)?.name ?? kept.mapId;
    return `${mapName} take · ${Math.floor(kept.seconds / 60)}:${String(kept.seconds % 60).padStart(2, '0')}`;
  },
  canOpen: () => !busy && !restoringLibrary,
  notify: message => { tell(message); refresh(); },
}) : null;
// Renames and deletions show in the editor's take library as soon as the manager closes.
$('take-manager').addEventListener('close', () => { if (reviewing) void refreshTakeLibrary(); });
for (const id of ['lobby-takes', 'review-takes', 'settings-takes']) {
  $(id).hidden = !takeManager;
  $(id).onclick = () => {
    if (busy || restoringLibrary) return;
    takeManager?.show();
  };
}

elements.live.onclick = elements['resume-take'].onclick = returnToSandbox;
elements['review-take'].onclick = () => {
  reviewDetails = true;
  resized = true;
  needsDraw = true;
  refresh();
  elements.play.focus();
};
elements.play.onclick = () => {
  if (!playing && (time >= trimOut || time < trimIn)) time = trimIn;
  playing = !playing;
  motionBlurCut = true;
  updateTimeline();
};
elements.camera.onchange = () => {
  saveSettings();
  if (elements.camera.value !== 'pov') void ensureDirectorPlayerModels();
  motionBlurCut = true;
  needsDraw = true;
  replayEditor.refreshCameraControls();
};

function seekReview(seconds) {
  if (!replay) return;
  playing = false;
  time = Math.min(replayDuration(replay), Math.max(0, seconds));
  motionBlurCut = true;
  needsDraw = true;
  updateTimeline();
}

replayEditor = createReplayEditor({
  $, stage, cameraSelect: elements.camera,
  enabled: () => reviewing && reviewDetails && Boolean(replay) && !busy && !videoJob,
  currentTime: () => time,
  seek: seekReview,
  duration: () => replay ? replayDuration(replay) : 0,
  view: () => map && viewFor(map),
  changed: () => { needsDraw = true; motionBlurCut = true; takeEditRevision++; noteTakeEdit(); refreshVideoSummary(); },
  // What the editor says goes in the status bar and over the picture, so a key press shows its effect.
  notify: message => { tell(message); editorToast(message); },
  saveLook: look => { editorLook = look; saveSettings(); },
  userLooks: () => userLooks,
  saveUserLooks: list => { userLooks = normalizeUserLooks(list); saveSettings(); },
  exportPreset: async file => {
    if (!window.studio?.save) return tell('Saving files needs the desktop app.');
    const saved = await window.studio.save({ extension: 'json', kind: 'look', data: JSON.stringify(file, null, 2), name: takeName('look') });
    tell(saved ? `Saved ${saved}.` : 'Save canceled.');
    if (saved) showRevealButton();
  },
  mapName: () => map?.name ?? map?.id,
  viewmodelSettings: () => ({ fov: $('viewmodel-fov').valueAsNumber, offset: viewmodelOffset, motion: viewmodelMotion,
    leftHand: $('left-hand').checked }),
  takeWeapons: takeFinishWeapons,
  finishesChanged: () => { void syncTakeFinishTextures(); },
});

// A take's own viewmodel (editor Weapon page) and ragdoll physics (World page) apply to its playback, stills and videos.
function takeViewmodelFields() {
  if (!reviewing || !replayEditor) return null;
  const ragdoll = replayEditor.ragdoll;
  const viewmodel = replayEditor.viewmodel && takeViewmodelPose(replayEditor.viewmodel);
  return viewmodel || ragdoll ? { ...viewmodel, ...(ragdoll && { ragdoll }) } : null;
}

// The transport's buttons do what Home, End and the arrow keys do.
$('ed-to-in').onclick = () => seekReview(trimIn);
$('ed-to-out').onclick = () => seekReview(trimOut);
$('ed-step-back').onclick = event => { if (replay) seekReview(time - (event.shiftKey ? 1 : 1 / replay.tickRate)); };
$('ed-step-fwd').onclick = event => { if (replay) seekReview(time + (event.shiftKey ? 1 : 1 / replay.tickRate)); };
editorShell = createEditorShell({ $, editor: replayEditor, seek: seekReview, jumpToEvent: direction => { if (replay) jumpToEvent(direction); },
  redraw: () => { resized = true; needsDraw = true; } });

// Play Cine plays the camera path from the in mark.
function playCine() {
  if (!replay || !replayEditor || busy || videoJob) return;
  if (!replayEditor.cineReady) return tell('Key the camera at two moments (K) to make a path.');
  replayEditor.setMode('path');
  // The cine starts at its first camera key (inside the marks), not at the in mark: before that key there is no shot.
  const firstKey = replayEditor.cameraKeys[0]?.t;
  seekReview(Number.isFinite(firstKey) ? Math.min(trimOut, Math.max(trimIn, firstKey)) : trimIn);
  if (!playing) elements.play.click();
}
$('play-cine').onclick = playCine;
$('cam-toggle').onclick = () => { replayEditor.toggleFilmCamera(); needsDraw = true; refresh(); };
createEditorSettings({ $, keymap });
// For checks: where the free cam is.
window.strafeEditorCamera = () => replayEditor.freeCamera;

// Transport shortcuts for the replay editor. The editor's own camera keys are handled in replay-editor.mjs.
document.addEventListener('keydown', event => {
  if (!reviewing || !reviewDetails || !replay || busy || videoJob || event.defaultPrevented || event.ctrlKey || event.metaKey ||
      document.querySelector('dialog[open]') || isTypingTarget(event.target) ||
      (event.target?.tagName === 'SELECT' && event.code.startsWith('Arrow')) ||
      event.target?.closest?.('.ed-menu, .ed-menu-button, [role=tab]')) return;
  const tick = 1 / replay.tickRate;
  const handled = {
    play: () => elements.play.click(),
    playCine: () => playCine(),
    stepBack: () => seekReview(time - (event.shiftKey ? 1 : tick)),
    stepForward: () => seekReview(time + (event.shiftKey ? 1 : tick)),
    toIn: () => seekReview(trimIn),
    toOut: () => seekReview(trimOut),
    markIn: () => $('mark-in').click(),
    markOut: () => $('mark-out').click(),
    markKills: () => $('trim-kills').click(),
    markCine: () => $('trim-cine').click(),
    highlightPrev: () => jumpToEvent(-1),
    highlightNext: () => jumpToEvent(1),
  }[keymap.actionFor(event)];
  if (!handled) return;
  event.preventDefault();
  if (event.target?.tagName === 'BUTTON') event.target.blur();
  if (event.repeat && !event.code.startsWith('Arrow')) return;
  handled();
});
elements.seek.oninput = () => {
  const wasPlaying = playing;
  playing = false;
  time = Number(elements.seek.value);
  motionBlurCut = true;
  if (wasPlaying) updateTimeline();
  else updatePlayhead();
};
function markAtPlayhead(edge) {
  if (!replay) return;
  ({ trimIn, trimOut } = placeTrimMark(edge, time, trimIn, trimOut, replayDuration(replay), replay.tickRate));
  motionBlurCut = true;
  updateTimeline();
}
$('mark-in').onclick = () => markAtPlayhead('in');
$('mark-out').onclick = () => markAtPlayhead('out');
// One click to a frag clip: the marks wrap every kill in the take, and the playhead waits at the in mark.
$('trim-kills').onclick = () => {
  if (!replay) return;
  const kills = takeKills(replay);
  const span = killWindow(kills, replayDuration(replay));
  if (!span) return tell('No kills in this take.');
  trimIn = span.start;
  trimOut = span.end;
  seekReview(trimIn);
  tell(`Marked ${clock(trimIn)} to ${clock(trimOut)} around ${kills.length} ${kills.length === 1 ? 'kill' : 'kills'}. Space plays it.`);
};
// The marks wrap the camera path (first to last key), so Render video covers just the keyed shot.
$('trim-cine').onclick = () => {
  if (!replay) return;
  const keys = replayEditor?.cameraKeys ?? [];
  if (!keys.length) return tell('No camera keys yet. Key the free cam with K first.');
  const duration = replayDuration(replay);
  const times = keys.map(key => key.t).filter(Number.isFinite);
  const first = Math.max(0, Math.min(duration, ...times));
  const last = Math.min(duration, Math.max(0, ...times));
  if (last - first < 1 / replay.tickRate) return tell('Add a second camera key to mark a camera path.');
  trimIn = first;
  trimOut = last;
  seekReview(trimIn);
  tell(`Marked the camera path, ${clock(trimIn)} to ${clock(trimOut)}. Render video renders just this.`);
};
$('trim-reset').onclick = () => {
  if (!replay) return;
  trimIn = 0;
  trimOut = replayDuration(replay);
  motionBlurCut = true;
  updateTimeline();
};
function bindTrimHandle(handle, edge) {
  handle.addEventListener('pointerdown', event => {
    if (!replay || busy) return;
    event.preventDefault();
    event.stopPropagation();
    playing = false;
    handle.setPointerCapture(event.pointerId);
    const track = $('trim-track');
    const duration = replayDuration(replay);
    const minStep = 1 / replay.tickRate;
    const applyPointer = clientX => {
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return;
      const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const targetSeconds = frac * duration;
      if (edge === 'in') {
        trimIn = Math.max(0, Math.min(targetSeconds, trimOut - minStep));
        time = trimIn;
      } else {
        trimOut = Math.min(duration, Math.max(targetSeconds, trimIn + minStep));
        time = trimOut;
      }
      motionBlurCut = true;
      needsDraw = true;
      updateTimeline();
    };
    applyPointer(event.clientX);
    const onMove = moveEvent => applyPointer(moveEvent.clientX);
    const onUp = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  });
}
bindTrimHandle($('trim-in-handle'), 'in');
bindTrimHandle($('trim-out-handle'), 'out');

function takeName(suffix) { return `${map.id}-${suffix}-${Date.now()}`; }

// The saved take carries the camera path, look and trim so it reopens exactly as it was left. Only the edit is
// stringified here: the frames' text is kept per take (take-autosave.mjs).
function takeTextWithCurrentEdit() {
  const trim = currentTrim();
  return takeText.text(replay, replayEditor.hasEdit() || Object.keys(trim).length ? replayEditor.snapshot(trim) : undefined);
}

async function saveFile(extension, data, suffix, sidecar) {
  const quick = extension === 'png' && $('video-quick-save').checked;
  const saved = await window.studio.save({ extension, data, name: takeName(suffix), quick, sidecar });
  tell(saved ? `Saved ${saved}.` : 'Save canceled.');
  if (saved) showRevealButton();
}
// Show in folder opens the last file this session saved; it appears once there is one.
function showRevealButton() {
  if (window.studio?.revealLastSave) $('video-reveal').hidden = false;
}
$('video-reveal').onclick = () => { void window.studio?.revealLastSave?.(); };
elements.save.onclick = elements['review-save'].onclick = async () => {
  busy = true;
  refresh();
  try { await saveFile('json', takeTextWithCurrentEdit(), 'take'); }
  catch (error) { tell(error.message); }
  finally { busy = false; refresh(); }
};
function exportSettings() {
  const fps = Number($('video-fps').value);
  const speed = VIDEO_SPEEDS.includes(Number($('video-speed').value)) ? Number($('video-speed').value) : 1;
  const { width, height } = videoSize(Number($('video-resolution').value), $('video-aspect').value);
  const fade = id => FADE_CHOICES.includes(Number($(id).value)) ? Number($(id).value) : 0;
  return { fps, speed, width, height, quality: $('video-quality').value, speedo: $('video-speedo').checked,
    keys: $('video-keys').checked, audio: $('video-audio').checked, crosshair: $('video-crosshair').checked,
    killFeed: $('video-killfeed').checked,
    blend: normalizeBlend(Number($('video-blend').value), Number($('video-shutter').value)),
    supersample: [1, 1.5, 2, 3].includes(Number($('video-supersample').value)) ? Number($('video-supersample').value) : 1,
    fadeIn: fade('video-fade-in'), fadeOut: fade('video-fade-out'),
    caption: { text: '', place: 'lower-left', timing: 'clip' } };
}

// The take's weapon sounds for [trimIn, trimOut] on the export's time map, or null when there are none.
async function exportAudio(timeMap, duration, start = trimIn, end = trimOut) {
  const cues = soundCuesFor(replay);
  await sfx.loadCueClips(cues, cueWeapon);
  const placed = exportCueTimes(cues, start, end, timeMap);
  // Weapon sounds follow the clip's speed: slow motion plays them slower and lower.
  const scale = clip => clip && { ...clip, rate: (clip.rate ?? 1) * Math.min(4, Math.max(0.05, timeMap.speed ?? 1)) };
  return placed.length ? mixTakeAudio(placed, duration, cue => scale(sfx.clipForCue(cue, cueWeapon(cue.slot)))) : null;
}

// The preset selector shows which preset the controls match, or Custom. The summary refresh can run while the app
// is still starting, so the options are filled on first use.
function refreshExportPreset() {
  const select = $('video-preset');
  if (select.options.length === 1) for (const [id, preset] of Object.entries(EXPORT_PRESETS)) select.add(new Option(preset.name, id));
  select.value = matchExportPreset(Object.fromEntries(EXPORT_PRESET_FIELDS.map(id => [id, $(id).value])));
}
refreshExportPreset();
$('video-preset').onchange = () => {
  const preset = EXPORT_PRESETS[$('video-preset').value];
  if (!preset) return;
  for (const [id, value] of Object.entries(preset.values)) $(id).value = value;
  needsDraw = true;
  saveSettings();
  refreshVideoSummary();
};

function refreshVideoSummary() {
  refreshExportPreset();
  const summary = $('video-summary');
  if (!summary) return;
  if (!replay || !reviewing) {
    summary.textContent = '';
    return;
  }
  const { fps, speed, width, height, blend, fadeIn, fadeOut } = exportSettings();
  // The editor calls back here while it is still being built.
  if (!replayEditor) return;
  const seconds = clipTimeMap(trimIn, Math.max(trimIn, trimOut), speed).duration;
  $('video-shutter').disabled = blend.samples === 1;
  const blended = blend.samples > 1 ? ` · ${blend.samples}× frame blending` : '';
  const faded = fadeIn || fadeOut ? ' · fade' : '';
  // Size-capped renders say whether the marked range fits; a long one needs a shorter range or a bigger cap.
  const cap = VIDEO_SIZE_TARGETS[$('video-quality').value];
  const megabytes = cap / 1e6;
  const sized = !cap ? '' : sizedVideoBitrate(cap, seconds, { audio: exportSettings().audio, width, height, fps }).fits
    ? ` · under ${megabytes} MB` : ` · too long for ${megabytes} MB: mark a shorter range`;
  summary.textContent = `${width}×${height} · ${fps} fps · ${clock(seconds)} · ${Math.ceil(seconds * fps).toLocaleString()} frames${blended}${faded}${sized}`;
}

// Shows the render's framing over the viewport (vertical and square renders crop the sides) and the speed counter.
let lastHudState = '';
function refreshReviewOverlays(pose) {
  const guide = $('frame-guide');
  const settings = exportSettings();
  const stageAspect = stageWidth / Math.max(1, stageHeight);
  const aspect = settings.width / settings.height;
  guide.hidden = aspect >= stageAspect - 0.01;
  if (!guide.hidden) guide.style.width = `${(100 * aspect / stageAspect).toFixed(2)}%`;
  const hud = $('review-hud');
  const state = clipHudState(pose, settings);
  hud.hidden = state.speed === null && state.keys === null && !state.crosshair && !state.killFeed && !state.caption;
  if (hud.hidden) return;
  // The HUD covers the exported framing, at the same proportions the render uses.
  const cssHeight = stageHeight;
  const cssWidth = Math.min(stageWidth, cssHeight * aspect);
  const ratio = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(cssWidth * ratio));
  const h = Math.max(1, Math.round(cssHeight * ratio));
  const caption = state.caption && `${state.caption.text}:${state.caption.place}:${state.caption.alpha.toFixed(2)}`;
  const key = `${w}x${h}:${state.speed}:${state.keys}:${caption}:${state.crosshair ? JSON.stringify(state.crosshair) : ''}:` +
    (state.killFeed ? JSON.stringify(state.killFeed) : '');
  if (key === lastHudState) return;
  lastHudState = key;
  hud.width = w;
  hud.height = h;
  hud.style.width = `${cssWidth}px`;
  const context = hud.getContext('2d');
  context.clearRect(0, 0, w, h);
  drawClipHud(context, state, w, h);
}

// The take's kill feed at take time `t`, drawn like the live one: the player's kills, victims on random handles that
// are the same every time the take is previewed or rendered. Null when it is empty.
function clipKillFeed(t) {
  const killerName = ownPlayerName();
  const team = replayKillFeedTeam();
  const book = takeNameBook(replay, killerName);
  const entries = killFeedAt(takeKills(replay), t).map(kill => ({
    killer: { name: killerName, team }, victim: { name: book(kill.bot), team: team === 'ct' ? 't' : 'ct' },
    weapon: weaponIcon(kill.weapon), headshot: kill.headshot, penetrate: kill.wallbang, noscope: usesScope(kill.weapon) && !kill.scoped,
    inAir: kill.inAir, local: 'killer', alpha: Math.round(kill.alpha * 100) / 100,
  }));
  return entries.length ? entries : null;
}

function speedUnits(pose) { return Math.round(Math.hypot(pose.vx ?? 0, pose.vz ?? 0) * SOURCE_UNITS_PER_METER); }

const takesWithKeys = new WeakMap();
function takeHasKeys(take) {
  if (!takesWithKeys.has(take)) takesWithKeys.set(take, take.frames.some(frame => frame.keys));
  return takesWithKeys.get(take);
}

let hudFont;
// What the clip HUD shows for a pose: the speed counter, the key overlay (takes recorded before keys were saved
// have none), the crosshair in first person and the caption. `clipTime` ({ seconds, duration } into the rendered
// clip) times a start or end caption; without it the caption shows in full. `mode` is the camera mode drawn.
function clipHudState(pose, { speedo, keys, crosshair, killFeed, caption }, clipTime = null,
  mode = elements.camera.value) {
  hudFont ??= getComputedStyle($('ind-speed')).fontFamily || 'Verdana';
  const alpha = caption?.text ? clipTime ? captionAlpha(clipTime.seconds, clipTime.duration, caption.timing) : 1 : 0;
  // Like the live crosshair: hidden for unscoped snipers, while scoped, and after death.
  const aiming = crosshair && mode === 'pov' && !usesScope(pose.weapon) && !pose.scopeLevel && !pose.scoped && !(pose.health <= 0);
  return {
    speed: speedo ? speedUnits(pose) : null,
    keys: keys && replay && takeHasKeys(replay) ? pose.keys ?? 0 : null,
    crosshair: aiming ? crosshairConfig : null,
    killFeed: killFeed && replay ? clipKillFeed(pose.replayTime ?? time) : null,
    caption: alpha > 0 ? { text: caption.text, place: caption.place, alpha } : null,
    font: hudFont,
  };
}

function exportPose(replayTime, frameIndex, playbackMotionBlur) {
  const pose = {
    agentCode: replay.agentCode ?? selectedAgentCode, mapProps: [], ...sampleReplay(replay, replayTime),
    viewmodelFov: Number($('viewmodel-fov').value), viewmodelOffset, viewmodelMotion, leftHand: $('left-hand').checked,
    ...takeViewmodelFields(),
    botEsp: $('review-bot-esp').checked, motionBlur: playbackMotionBlur, motionBlurReset: frameIndex === 0,
    hideViewmodel: $('video-hide-viewmodel').checked, replayTime,
    // Like review playback: no occlusion culling (its query results lag a frame or two, which a render keeps as a
    // missing chunk of map) and no live-play decal distance limit.
    playback: true,
  };
  const choice = replayEditor.cameraFor(replayTime);
  pose.cameraOverride = choice.override;
  return { pose, mode: choice.mode };
}

// Opens the destination first, then streams encoded data into it, so long and 4K renders never sit in memory.
function videoStreamFactory(name, onOpened, quick = $('video-quick-save').checked, sidecar) {
  if (!window.studio?.openVideoStream) return undefined;
  return extension => {
    let token;
    return new WritableStream({
      async start() {
        const opened = await window.studio.openVideoStream({ name, extension, quick });
        if (!opened) throw new DOMException('Save canceled.', 'AbortError');
        token = opened.token;
        onOpened(opened);
      },
      async write(chunk) { await window.studio.writeVideoStream(token, chunk.position, chunk.data); },
      async close() { onOpened.saved = await window.studio.closeVideoStream(token, true, sidecar); },
      async abort() { if (token) await window.studio.closeVideoStream(token, false).catch(() => {}); },
    });
  };
}

// Renders take time [start, end] with the export settings to one video file. Progress goes to `onProgress`
// (0 to 1, with the seconds left); a cancel through `signal` throws.
// The look preset written beside an export, so a clip's effects can be imported again.
const lookSidecar = clip => reviewDetails ? JSON.stringify(replayEditor.presetFile(clip), null, 2) : undefined;

async function renderClip(settings, start, end, { name, quick, signal, onProgress }) {
  const { fps, speed, width, height, quality, blend, fadeIn, fadeOut } = settings;
  const hud = settings.speedo || settings.keys || settings.crosshair || settings.killFeed || Boolean(settings.caption.text);
  const fading = fadeIn > 0 || fadeOut > 0;
  const timeMap = clipTimeMap(start, end, speed);
  const duration = timeMap.duration;
  let opened;
  let blender;
  const onOpened = details => { opened = details; };
  const sidecar = lookSidecar({ start, end });
  const stream = videoStreamFactory(name, onOpened, quick, sidecar);
  try {
    await ensureDirectorPlayerModels(replay);
    if (settings.killFeed) await preloadNoticeIcons();
    const gameSound = settings.audio ? await exportAudio(timeMap, duration, start, end).catch(error => {
      console.warn('Game sound could not be mixed', error);
      return null;
    }) : null;
    const audio = fadeAudio(gameSound, fadeIn, fadeOut);
    signal.throwIfAborted();
    // Video already pauses the regular frame loop. Reuse its context so the
    // map and armory never need a second set of GPU buffers during an export.
    // Exports are exactly the chosen size: the display's pixel ratio would scale the canvas (and make odd sizes H.264 refuses).
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    const view = viewFor(map);
    // Frame blending replaces the camera-velocity blur rather than stacking on top of it.
    const offsets = blendOffsets(blend.samples, fps, blend.shutter);
    blender = offsets.length > 1 ? createFrameBlender() : null;
    const playbackMotionBlur = blender ? 0 : reviewMotionBlurControl.valueAsNumber;
    applyLook(view, playbackMotionBlur);
    applyFrame(view, settings.supersample);
    const composite = hud || fading ? new OffscreenCanvas(width, height) : null;
    const context = composite?.getContext('2d', { alpha: false });
    const started = performance.now();
    let frameIndex = 0;
    const result = await renderVideo({
      canvas: composite ?? renderer.domElement, duration, fps, signal, quality, stream, audio,
      async draw(seconds) {
        blender?.begin(renderer);
        let framePose;
        let frameMode;
        for (const offset of offsets) {
          const replayTime = Math.min(end, timeMap.replayTimeAt(Math.min(duration, seconds + offset)));
          const { pose, mode } = exportPose(replayTime, frameIndex++, playbackMotionBlur);
          const knife = knifeForPlayback(pose);
          if (knife) {
            if (!knife.asset && knife.ready) await knife.ready;
            if (knife.error) throw knife.error;
            pose.weaponAsset = knife.asset;
          }
          renderer.info.reset();
          applyLook(view, playbackMotionBlur, replayTime);
          view.draw(renderer, pose, mode, replayTime);
          blender?.add(renderer, 1 / offsets.length);
          framePose ??= pose;
          frameMode ??= mode;
        }
        blender?.finish(renderer);
        if (context) {
          context.drawImage(renderer.domElement, 0, 0, width, height);
          if (hud) drawClipHud(context, clipHudState(framePose, settings, { seconds, duration }, frameMode), width, height);
          const level = fadeLevel(seconds, duration, fadeIn, fadeOut);
          if (level < 1) {
            context.fillStyle = `rgba(0, 0, 0, ${(1 - level).toFixed(4)})`;
            context.fillRect(0, 0, width, height);
          }
        }
      },
      onProgress(fraction) {
        const elapsed = (performance.now() - started) / 1000;
        onProgress?.(fraction, fraction > 0.02 && fraction < 1 ? elapsed / fraction - elapsed : null);
      },
    });
    const silent = audio && !result.audioCodec ? ' This runtime cannot encode audio, so the video has no sound.' : '';
    if (result.streamed) return { saved: onOpened.saved ?? opened?.filename ?? null, streamed: true, silent };
    return { result, streamed: false, silent };
  } finally {
    blender?.dispose();
  }
}

// Shared setup and teardown for renders: pauses playback, shows the progress bar and arms Cancel.
async function runRenderJob(job) {
  playing = false;
  busy = true;
  videoJob = new AbortController();
  const { signal } = videoJob;
  $('progress-box').hidden = false;
  elements.progress.value = 0;
  $('progress-eta').textContent = '';
  elements.cancel.disabled = false;
  refresh();
  try {
    await job(signal);
  } catch (error) {
    tell(signal.aborted ? 'Render canceled.' : error?.name === 'AbortError' ? 'Save canceled.' : error.message);
  } finally {
    // A supersampled export's screen targets are several times the live size; live frames allocate their own again.
    framePipeline?.release();
    resized = true;
    videoJob = null;
    $('progress-box').hidden = true;
    busy = false;
    refresh();
  }
}

elements.video.onclick = () => runRenderJob(async signal => {
  const settings = exportSettings();
  tell(`Rendering ${settings.width}×${settings.height} at ${settings.fps} fps…`);
  const clip = await renderClip(settings, trimIn, trimOut, {
    name: takeName('video'), quick: $('video-quick-save').checked, signal,
    onProgress(fraction, left) {
      elements.progress.value = fraction;
      if (left !== null) $('progress-eta').textContent = `${Math.round(fraction * 100)}% · ${clock(left)} left`;
    },
  });
  elements.cancel.disabled = true;
  if (clip.streamed) {
    tell(`Saved ${clip.saved ?? 'the video'}.${clip.silent}`);
    if (clip.saved) showRevealButton();
  } else {
    await saveFile(clip.result.extension, clip.result.bytes, 'video', lookSidecar({ start: trimIn, end: trimOut }));
    if (clip.silent) tell(clip.silent.trim());
  }
});

$('video-still').onclick = async () => {
  if (!replay || busy) return;
  const settings = exportSettings();
  const { width, height } = settings;
  busy = true;
  refresh();
  try {
    // Exports are exactly the chosen size: the display's pixel ratio would scale the canvas (and make odd sizes H.264 refuses).
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    const view = viewFor(map);
    applyLook(view, 0, time);
    applyFrame(view, settings.supersample);
    const { pose, mode } = exportPose(time, 0, 0);
    const knife = knifeForPlayback(pose);
    if (knife?.asset) pose.weaponAsset = knife.asset;
    view.draw(renderer, pose, mode, time);
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { alpha: false });
    context.drawImage(renderer.domElement, 0, 0, width, height);
    drawClipHud(context, clipHudState(pose, settings, null, mode), width, height);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    await saveFile('png', await blob.arrayBuffer(), 'frame', lookSidecar({ start: time, end: time + 1e-3 }));
  } catch (error) { tell(error.message); }
  finally {
    framePipeline?.release();
    resized = true;
    needsDraw = true;
    busy = false;
    refresh();
  }
};
elements.cancel.onclick = () => videoJob?.abort();

// ── Map & Asset Bootstrapping ──
async function ensureMenuMap(definition) {
  cancelGraphicsWarmup();
  startupError = '';
  releaseUnusedMaps(definition.id);
  if (maps.has(definition.id)) {
    refresh();
    scheduleMapGraphicsWarmup(maps.get(definition.id));
    return true;
  }
  busy = true;
  startupError = `Loading ${definition.name}…`;
  refresh();
  try {
    await loadAdditionalMap(definition);
    startupError = '';
    return true;
  } catch (error) {
    startupError = error.message;
    return false;
  } finally {
    busy = false;
    refresh();
    if (!startupError && atMenu && maps.has(definition.id)) {
      scheduleMapGraphicsWarmup(maps.get(definition.id));
    }
  }
}
const chosenMap = () => standardMaps.find(row => row.id === $('map-choice').value) ?? haven;

function setMapChoices(selected) {
  const select = $('map-choice');
  const available = availableStandardMaps();
  select.replaceChildren(...available.map(row => new Option(row.name, row.id)));
  if (available.some(row => row.id === selected)) select.value = selected;
  const active = chosenMap();
  lobbyGame = active.external ? 'cs2' : 'valorant';
  lastMapByGame[lobbyGame] = active.id;
}

for (const tab of document.querySelectorAll('[data-lobby-game]')) {
  tab.onclick = () => {
    if (busy || restoringLibrary) return;
    selectLobbyGame(tab.dataset.lobbyGame);
  };
}

async function refreshMenuMapChoices() {
  if (restoringLibrary || !atMenu) return;
  const installed = await window.studio.listDirectorMaps().catch(() => []);
  if (!atMenu || !installed.some(id => !availableMapIds.has(id))) return;
  const selected = chosenMap().id;
  for (const id of installed) availableMapIds.add(id);
  setMapChoices(selected);
  refresh();
}

window.addEventListener('focus', refreshMenuMapChoices);

$('map-choice').onchange = () => {
  const active = chosenMap();
  preferredMapId = active.id;
  lobbyGame = active.external ? 'cs2' : 'valorant';
  lastMapByGame[lobbyGame] = active.id;
  saveSettings();
  if (active.external) {
    cancelGraphicsWarmup();
    releaseUnusedMaps();
    startupError = '';
    refresh();
  } else {
    void ensureMenuMap(active);
    if (!restoringLibrary) void ensureStartupDirectorArmory();
  }
};
$('play-haven').onclick = async () => {
  if (missingStartupAssets().length || busy || restoringLibrary) return;
  cancelGraphicsWarmup();
  // The kept map is the one starting: its lobby timeout must not release it while the session prepares.
  clearTimeout(lobbyKeptTimer);
  const definition = chosenMap();
  if (!maps.has(definition.id) && !await ensureMenuMap(definition)) return;
  const course = maps.get(definition.id);
  // The map's weapon sounds start decoding now, during loading, rather than at spawn (startSession asks for the same
  // list again, which is then already under way).
  void sfx.setMapWeaponAudio(course.weaponAudio ?? []);
  const sessionCourse = selectCourseTeam(course, $('lobby-team').value);
  let phaseStart = performance.now();
  await prepareSavedWeapons(sessionCourse, lobbyMode);
  measureLoad('saved-weapons', phaseStart);
  if (course && !warmedMapCourses.has(course)) {
    const view = viewFor(course);
    phaseStart = performance.now();
    if (course.nativeArmory) {
      await view?.prewarm?.(renderer, { uploadTextures: true, budgetMs: 12 }).catch(() => {});
    }
    measureLoad('prewarm', phaseStart);
    phaseStart = performance.now();
    prepareMapGraphics(course);
    measureLoad('first-draw', phaseStart);
    releaseMapTextureSources(view);
  }
  if (course.nativeArmory) {
    // Upload the loaded weapons behind the loading status instead of in the first seconds of play. A warmed weapon is
    // remembered by model only, so it is warmed with the session's team arms and gloves.
    phaseStart = performance.now();
    await viewFor(course)?.warmHotbar(renderer, [...course.weapons.keys()], sessionCourse.team);
    measureLoad('weapon-graphics', phaseStart);
  }
  phaseStart = performance.now();
  startSession(course, lobbyMode);
  measureLoad('start-session', phaseStart);
  lock();
};

// A CS map's scene and large layers come as pack URLs (read-director-map's locateLarge) and are fetched here, off the
// main thread, rather than deserialised from one IPC reply. GLBs and WAVs are read whole; images and JSON stay Blobs,
// which their decoders take as they are.
function fetchLocatedRecords(records) {
  return Promise.all(records.map(async located => {
    if (typeof located.url !== 'string') return located;
    const { url, size, ...record } = located;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`A map file changed while loading (${response.status}). Try again.`);
    const bytes = /\.(glb|wav)$/i.test(record.relativePath) ? await response.arrayBuffer() : await response.blob();
    if ((bytes.byteLength ?? bytes.size) !== size) throw new Error('A map file changed while loading. Try again.');
    return { ...record, bytes };
  }));
}

function localFiles(selected, rawMapAssets = false) {
  return selected.map(({ relativePath, bytes, sceneSha256, skyPart, skyEmission,
    weaponSlot, weaponName, weaponOffset, weaponPovSlot, audioSlot, audioAction, teamModel,
    gloveLayer, gloveLayerSha256 }) => {
    const name = relativePath.split('/').at(-1);
    const useRawBytes = rawMapAssets && (name === 'scene.glb' || Number.isInteger(weaponSlot) ||
      Number.isInteger(weaponPovSlot) || Number.isInteger(audioSlot) || teamModel || gloveLayer);
    const file = useRawBytes ? { name, size: bytes.byteLength } : new File([bytes], name);
    if (name.endsWith('.glb') || name.endsWith('.wav')) Object.defineProperty(file, 'rawBytes', { value: bytes, writable: useRawBytes });
    if (sceneSha256) Object.defineProperty(file, 'sceneSha256', { value: sceneSha256 });
    if (Number.isInteger(weaponSlot)) Object.defineProperties(file, {
      weaponSlot: { value: weaponSlot }, weaponName: { value: weaponName }, weaponOffset: { value: weaponOffset },
    });
    if (Number.isInteger(weaponPovSlot)) Object.defineProperty(file, 'weaponPovSlot', { value: weaponPovSlot });
    if (Number.isInteger(audioSlot) && audioAction) Object.defineProperties(file, {
      audioSlot: { value: audioSlot }, audioAction: { value: audioAction },
    });
    if (teamModel) Object.defineProperty(file, 'teamModel', { value: teamModel });
    if (gloveLayer) Object.defineProperties(file, {
      gloveLayer: { value: gloveLayer }, gloveLayerSha256: { value: gloveLayerSha256 },
    });
    if (Number.isInteger(skyPart)) Object.defineProperties(file, {
      skyPart: { value: skyPart }, skyEmission: { value: skyEmission },
    });
    return Object.defineProperty(file, 'webkitRelativePath', { value: relativePath });
  });
}

function preparedLayers(files, model) {
  const terrainBase = files.find(file => file.webkitRelativePath === 'source-materials/Haven-RoughStoneTiles.png');
  const prefix = model.webkitRelativePath.replace(/scene\.glb$/, '');
  const colourFiles = files.filter(file => file.webkitRelativePath.startsWith(`${prefix}source-colour/`));
  const layer = (directory, extension) => files.find(file =>
    file.webkitRelativePath.startsWith(`${prefix}${directory}/`) && file.name.endsWith(extension));
  const skyModel = layer('sky', '.glb');
  const skyTexture = layer('sky', '.png');
  const skyFiles = files.filter(file => file.webkitRelativePath.startsWith(`${prefix}sky/`) && Number.isInteger(file.skyPart));
  const skyParts = skyFiles.filter(file => file.name.endsWith('.glb')).map(model => ({
    model, texture: skyFiles.find(file => file.skyPart === model.skyPart && file.name.endsWith('.png')), emission: model.skyEmission,
  })).filter(part => part.texture);
  const fogFile = layer('source-fog', '.json');
  const emissivePrefix = `${prefix}source-emissive/`;
  const emissiveManifest = files.find(file => file.webkitRelativePath === `${emissivePrefix}emissive.json`);
  const emissiveMasks = files.filter(file => file.webkitRelativePath.startsWith(emissivePrefix) && file.name.endsWith('-emissive-mask.png'));
  const sunFile = layer('source-lighting', '.json');
  const sitesFile = layer('source-sites', '.json');
  const traversalFile = layer('source-traversal', '.json');
  const propFiles = files.filter(file => file.webkitRelativePath.startsWith(`${prefix}source-props/`));
  const lightmapFile = files.find(file => file.webkitRelativePath === `${prefix}source-lighting/${BAKED_LIGHTING_FILE}`);
  const skyPanoramaFile = files.find(file => file.webkitRelativePath === `${prefix}source-sky/${SKY_PANORAMA_FILE}`);
  const environmentFile = files.find(file => file.webkitRelativePath === `${prefix}source-environment/${CS_ENVIRONMENT_FILE}`);
  const bakedLayer = name => files.find(file => file.webkitRelativePath === `${prefix}${CS_BAKED_LIGHTING_DIR}/${name}`);
  const bakedLightingFile = bakedLayer(CS_BAKED_LIGHTING_FILE);
  const sunShadowFile = bakedLayer(CS_SUN_SHADOW_FILE);
  const irradianceRgbmFile = bakedLayer(CS_IRRADIANCE_RGBM_FILE);
  const stationaryFiles = { descriptor: bakedLayer(CS_STATIONARY_FILE), shadows: bakedLayer(CS_STATIONARY_SHADOWS_FILE),
    cookies: bakedLayer(CS_STATIONARY_COOKIES_FILE) };
  return { sceneSha256: model.sceneSha256, terrainBase, colourFiles, skyModel, skyTexture, skyParts, fogFile, emissiveManifest, emissiveMasks, sunFile, sitesFile, traversalFile, propFiles, lightmapFile, skyPanoramaFile, environmentFile, bakedLightingFile, sunShadowFile, irradianceRgbmFile, stationaryFiles };
}

// Keep a playable native loadout ready; read each additional model only when it is needed.
const CS_STARTING_ARMORY = Object.freeze([0, 1, USP_SLOT, FIREFLY_SLOT, 34, 35]);
const CS_WORLD_MODEL_TEXTURES = { maxPixels: 10 * 1024 ** 2, maxColorSize: 1024, maxNormalSize: 512, maxDataSize: 512 };
const CS_HELD_MODEL_TEXTURES = { maxPixels: 22 * 1024 ** 2, maxColorSize: 2048, maxNormalSize: 2048, maxDataSize: 1024 };
const CS_SPARE_WEAPON_MODELS = 2;

function prepareNativeHotbar(loadout) {
  if (!map?.nativeArmory) return;
  try {
    const view = viewFor(map);
    void view?.warmHotbar(renderer, [loadout.primaryWeapon, loadout.sidearmWeapon, loadout.meleeWeapon], map.team);
    // Then the rest of the loaded armory, so buying a preloaded weapon is instant as well.
    void view?.warmHotbar(renderer, [...map.weapons.keys()], map.team);
  } catch (error) {
    console.warn('Could not prepare weapon graphics.', error);
  }
}

async function prepareSavedWeapons(course, requestedMode) {
  const actualMode = requestedMode === 'match' && course.matchSpawns ? 'match' : 'practice';
  const saved = sessionLoadouts[sessionKey(course, actualMode)];
  const slots = [...new Set(Object.values(saved ?? {}))].filter(slot => Number.isInteger(slot) && !weaponAvailable(slot, course));
  if (!slots.length) return;
  busy = true;
  refresh();
  const started = performance.now();
  try {
    if (course.nativeArmory) {
      await Promise.allSettled(slots.map(slot => ensureNativeMapWeapon(course, slot)));
    } else if (!mapExclusiveArmory(course) && window.studio?.readDirectorPack) {
      const files = localFiles(await window.studio.readDirectorPack(false, slots));
      const skins = slots.filter(slot => skinsByKey.get(savedSkins.get(slot))?.slot === slot);
      await prepareDirectorAssets(files, localLibrary, { persist: false, skipStockSlots: new Set(skins),
        afterRegister: () => skins.map(slot => applyCosmeticSkin(slot, savedSkins.get(slot))) });
    }
  } catch (error) {
    console.warn('Could not restore all saved weapons.', error);
  } finally {
    measureLoad(`saved-weapons ${slots.join(',')}`, started);
    busy = false;
    refresh();
  }
}

function trimNativeMapWeapons() {
  if (!map?.nativeArmory || reviewing) return;
  const loadout = match ?? practiceLoadout;
  const keep = new Set([...CS_STARTING_ARMORY, csKnifeSlot, lastWeaponSlot, ...map.nativeArmory.pending.keys(),
    loadout?.weapon, loadout?.primaryWeapon, loadout?.sidearmWeapon, loadout?.meleeWeapon, loadout?.grenadeWeapon,
    ...thrownGrenades.map(grenade => grenade.slot)]);
  const spare = [...map.weapons.keys()].filter(slot => !keep.has(slot));
  const view = viewFor(map);
  for (const slot of spare.slice(0, Math.max(0, spare.length - CS_SPARE_WEAPON_MODELS))) {
    const asset = map.weapons.get(slot);
    // Restore any paint-kit materials before disposal: finish textures are shared by the
    // library, so disposing a trimmed finished weapon must not release them from under others.
    if (weaponFinishHandles.has(slot)) restoreWeaponFinish(slot);
    view?.releaseWeaponAsset(asset);
    map.weapons.delete(slot);
    disposeLocalWeapon(asset);
  }
}

async function loadMapWeapon(definition, file, pov, weaponAudio, lightWeapon) {
  const isP250 = file.weaponSlot === P250_SLOT;
  const nativeExtra = file.weaponSlot >= P250_SLOT;
  // A slot past the original armory needs the CS map it belongs to. A first-person rig is optional:
  // without one the held model is drawn at the camera, which is what a CS2 v_ model already is.
  if (nativeExtra && !definition.external) return null;
  if (isP250 && (!pov || !['fire', 'equip', 'reload'].every(action =>
    weaponAudio.some(clip => clip.slot === P250_SLOT && clip.action === action)))) return null;
  const asset = await loadLocalWeapon(file.rawBytes, { textureBudget: definition.external ? CS_WORLD_MODEL_TEXTURES : undefined, lightWeapon });
  if (definition.external) file.rawBytes = undefined;
  const firstPerson = pov && await loadLocalWeapon(pov.rawBytes, {
    textureBudget: definition.external ? CS_HELD_MODEL_TEXTURES : undefined, lightWeapon,
  }).catch(() => undefined);
  if (definition.external && pov) pov.rawBytes = undefined;
  const requiredClips = isP250 ? ['idle', 'equip', 'fire', 'reload'] : ['idle', 'equip'];
  if (nativeExtra && firstPerson && !requiredClips.every(name => firstPerson.animations.some(clip => clip.name === name))) {
    disposeLocalWeapon(asset);
    disposeLocalWeapon(firstPerson);
    return null;
  }
  asset.displayName = file.weaponName;
  if (firstPerson) {
    asset.firstPerson = firstPerson;
    asset.cameraSpace = true;
  } else asset.firstPersonOffset = file.weaponOffset;
  asset.reloadSeconds = weaponReloadSeconds(asset);
  return [file.weaponSlot, asset];
}

function mapWeaponFiles(files) {
  return files.filter(file => Number.isInteger(file.weaponSlot)).map(file =>
    [file, files.find(candidate => candidate.weaponPovSlot === file.weaponSlot)]);
}

// Weapon files come by URL where the desktop app offers it (fetched off the main thread), else through IPC.
async function readMapArmoryRecords(id, slots) {
  if (!window.studio.locateDirectorMapArmory) return window.studio.readDirectorMapArmory(id, slots);
  const located = await window.studio.locateDirectorMapArmory(id, slots);
  return Promise.all(located.map(async ({ url, size, ...record }) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`The weapon file changed while loading (${response.status}). Try again.`);
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength !== size) throw new Error('The weapon file changed while loading. Try again.');
    return { ...record, bytes };
  }));
}

async function readNativeMapWeapon(definition, slot, audio, lightWeapon) {
  let started = performance.now();
  const files = localFiles(await readMapArmoryRecords(definition.id, [slot]), true);
  measureLoad(`weapon-read ${slot}`, started);
  const pair = mapWeaponFiles(files)[0];
  started = performance.now();
  try {
    return pair ? await loadMapWeapon(definition, ...pair, audio, lightWeapon) : null;
  } finally {
    measureLoad(`weapon-build ${slot}`, started);
  }
}

function ensureNativeMapWeapon(course, slot) {
  const resident = maps.get(course.id);
  const armory = resident?.nativeArmory;
  if (!armory?.entries.has(slot)) return Promise.resolve(false);
  if (resident.weapons.has(slot)) return Promise.resolve(true);
  if (armory.pending.has(slot)) return armory.pending.get(slot);
  const load = acquireArmoryLoad(armory).then(async release => {
    try {
      if (maps.get(course.id) !== resident) return false;
      const rig = armory.sharedRigs.get(slot);
      let pair;
      try {
        pair = await readNativeMapWeapon(armory.definition, rig ?? slot, resident.weaponAudio ?? [], armory.lightWeapon);
      } catch (error) {
        console.error(`Armory slot ${slot} could not be loaded.`, error, error?.cause);
        return false;
      }
      if (!pair) return false;
      if (maps.get(course.id) !== resident) { disposeLocalWeapon(pair[1]); return false; }
      if (rig !== undefined) pair[1].displayName = armory.entries.get(slot);
      resident.weapons.set(slot, pair[1]);
      syncWeaponFinish(slot);
      needsDraw = true;
      return true;
    } finally {
      release();
    }
  }).finally(() => armory.pending.delete(slot));
  armory.pending.set(slot, load);
  return load;
}

// A few weapon models load at once: each one mostly waits on file reads and off-thread decodes.
const ARMORY_PARALLEL_LOADS = 3;
function acquireArmoryLoad(armory) {
  armory.active ??= 0;
  armory.waiting ??= [];
  const release = () => {
    const next = armory.waiting.shift();
    if (next) next(release);
    else armory.active--;
  };
  if (armory.active < ARMORY_PARALLEL_LOADS) {
    armory.active++;
    return Promise.resolve(release);
  }
  return new Promise(resolve => armory.waiting.push(resolve));
}

// Reads the CS agents, glove layers and starting weapons of a native map pack concurrently.
async function loadNativeMapAssets(definition, files, entries, weaponAudio, lightWeapon) {
  const settle = async (file, load) => {
    try { return await load(); } catch { return null; } finally { file.rawBytes = undefined; }
  };
  const gloveLayers = Promise.all(files.filter(file => file.gloveLayer).map(file => settle(file, async () => {
    const rig = await loadLocalWeapon(file.rawBytes, { textureBudget: CS_HELD_MODEL_TEXTURES, lightWeapon });
    return [file.gloveLayer, { ...rig, relativePath: file.webkitRelativePath, sha256: file.gloveLayerSha256 }];
  })));
  const teamModels = Promise.all(files.filter(file => file.teamModel).map(file => settle(file, async () => {
    if (file.teamModel === 'ct-hands') {
      return ['ct-hands', await loadLocalWeapon(file.rawBytes, { textureBudget: CS_HELD_MODEL_TEXTURES, lightWeapon })];
    }
    const { scene, animations, extras } = await loadLocalWeapon(file.rawBytes, {
      textureBudget: CS_WORLD_MODEL_TEXTURES, orphanNodes: /firstperson_sleeves/i });
    return [file.teamModel, { scene, native: true, skinned: true, sleeves: extras ?? null,
      animations: Object.fromEntries(animations.map(clip => [clip.name, clip])) }];
  })));
  // The lobby's saved loadout loads with the starting weapons instead of after the scene.
  const team = $('lobby-team')?.value;
  const saved = Object.values(sessionLoadouts[sessionKey({ id: definition.id, team }, lobbyMode)] ?? {});
  const slots = [...new Set([...CS_STARTING_ARMORY, csKnifeSlot, ...saved])]
    .filter(slot => Number.isInteger(slot) && entries.has(slot));
  const weapons = Promise.all(slots.map(slot => readNativeMapWeapon(definition, slot, weaponAudio, lightWeapon).catch(() => null)));
  const [gloves, teams, armory] = await Promise.all([gloveLayers, teamModels, weapons]);
  const models = teams.filter(Boolean);
  return {
    gloveLayers: gloves.filter(Boolean),
    teamModels: models.filter(([name]) => name !== 'ct-hands'),
    ctHands: models.find(([name]) => name === 'ct-hands')?.[1] ?? null,
    weapons: armory.filter(Boolean),
  };
}

function disposeNativeMapAssets(assets) {
  for (const [, rig] of assets.gloveLayers) disposeLocalWeapon(rig);
  for (const [, model] of assets.teamModels) disposeLocalWeapon({ scene: model.scene, extras: model.sleeves });
  if (assets.ctHands) disposeLocalWeapon(assets.ctHands);
  for (const [, weapon] of assets.weapons) disposeLocalWeapon(weapon);
}

// Load phases show up as `load:*` entries in performance.getEntriesByType('measure').
function measureLoad(name, start) {
  try { performance.measure(`load:${name}`, { start }); } catch { /* Measuring is best-effort. */ }
}

async function loadAdditionalMap(definition) {
  try {
    let phaseStart = performance.now();
    const files = localFiles(await fetchLocatedRecords(await window.studio.readDirectorMap(definition.id,
      definition.external ? { armorySlots: [], lightmap: globalThis.strafeCsBakedLayers === 'off' ? 'atlas' : true,
        locateLarge: true }
        : undefined)), definition.external);
    const model = files.find(file => file.name === 'scene.glb');
    if (!model) throw new Error(`The prepared ${definition.name} scene could not be found.`);
    const metadata = definition.id === HAVEN_ID ? files.find(file => file.name === 'haven.scene.json') : undefined;
    if (metadata?.size > MAX_LOCAL_SCENE_TEXT_BYTES) throw new Error('The Haven manifest exceeds 1 MiB.');
    const entry = { id: definition.id, name: definition.name, model, manifest: metadata ? await metadata.text() : '', ...preparedLayers(files, model) };
    const weaponAudio = files
      .filter(file => Number.isInteger(file.audioSlot) && file.audioAction && file.rawBytes)
      .map(file => ({ slot: file.audioSlot, action: file.audioAction, name: file.name, bytes: file.rawBytes }));
    measureLoad('read-pack', phaseStart);
    phaseStart = performance.now();
    let native = null;
    if (definition.external) {
      const indexFile = files.find(file => file.name === 'armory-index.json');
      const entries = new Map(indexFile ? JSON.parse(await indexFile.text()) : []);
      const lightWeapon = createNativeWeaponLighting();
      const sharedRigs = new Map();
      for (const { slot, name, rig } of prepared.extraPistols) {
        if (entries.has(slot) || !entries.has(rig)) continue;
        entries.set(slot, name);
        sharedRigs.set(slot, rig);
      }
      // The agents, gloves and starting weapons read and decode while the scene is prepared.
      native = { entries, sharedRigs, lightWeapon, assets: loadNativeMapAssets(definition, files, entries, weaponAudio, lightWeapon) };
    }
    let preparedScene;
    try {
      preparedScene = await prepareMap(definition, entry);
    } catch (error) {
      void native?.assets.then(disposeNativeMapAssets);
      throw error;
    }
    const { course, scene } = preparedScene;
    measureLoad('prepare-scene', phaseStart);
    if (weaponAudio.length) course.weaponAudio = weaponAudio;
    if (native) {
      model.rawBytes = undefined;
      files.length = 0;
      const { entries, sharedRigs, lightWeapon } = native;
      course.nativeArmory = { definition, entries, sharedRigs, lightWeapon, pending: new Map(), active: 0, waiting: [] };
      const assets = await native.assets;
      measureLoad('native-assets', phaseStart);
      course.gloveLayers = new Map(assets.gloveLayers);
      course.teamModels = new Map(assets.teamModels);
      if (assets.ctHands) course.ctHands = assets.ctHands;
      course.weapons = new Map(assets.weapons);
    } else {
      const armory = new Map();
      for (const [file, pov] of mapWeaponFiles(files)) {
        const pair = await loadMapWeapon(definition, file, pov, weaponAudio);
        if (pair) armory.set(...pair);
      }
      if (armory.size) course.weapons = armory;
    }
    installLocalScene(course, scene);
    if (!definition.external && (!entry.sceneSha256 || cachedSceneHashes.get(definition.id) !== entry.sceneSha256)) {
      void localLibrary?.putScene(entry).then(() => {
        if (entry.sceneSha256) cachedSceneHashes.set(definition.id, entry.sceneSha256);
      }).catch(() => {});
    }
    return;
  } catch (freshError) {
    if (!definition.external) {
      const cached = await localLibrary?.getScene(definition.id).catch(() => null);
      if (cached) {
        const preparedScene = await prepareMap(definition, cached).catch(() => null);
        if (preparedScene) {
          installLocalScene(preparedScene.course, preparedScene.scene);
          return;
        }
      }
    }
    throw freshError;
  }
}

function startupWeaponSlots() {
  return [...new Set([
    ...requiredSlots,
    FIREFLY_SLOT,
    practiceWeapon, practicePrimary, practiceSidearm,
    matchWeapon, matchPrimary, matchSidearm,
  ].filter(slot => Number.isInteger(slot) && WEAPONS[slot] && slot !== KESTREL_SLOT))];
}

function updatePovDataFromFiles(files) {
  const povManifestFile = files.find(file => file.webkitRelativePath === 'source-pov/pov-manifest.json');
  const povAnim = files.find(file => file.webkitRelativePath === 'source-pov/pov-animations.bin') ?? null;
  if (povAnim) povAnimationsBlob = povAnim;
  if (!povManifestFile) return Promise.resolve();
  return povManifestFile.text().then(text => {
    try { povManifestData = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { /* Optional */ }
  }).catch(() => {});
}

async function prepareDirectorAssets(files, library, { skipStockSlots = new Set(), persist = true, afterRegister } = {}) {
  await updatePovDataFromFiles(files);

  const records = await resolveDirectorWeaponFiles(files);
  const firefly = files.find(file => file.webkitRelativePath === 'source-pov/weapons/RGX-11z-Pro-Firefly.glb');
  const meleeEntry = firefly ? { slot: FIREFLY_SLOT, filename: firefly.name, model: firefly } : records.find(entry => entry.slot === FIREFLY_SLOT);
  const meleeFallback = firefly ? records.find(entry => entry.slot === FIREFLY_SLOT) : null;

  const firearmRecords = records.filter(entry => entry.slot !== FIREFLY_SLOT);
  for (const entry of firearmRecords) stockWeaponRecords.set(entry.slot, entry);
  if (meleeEntry) stockWeaponRecords.set(FIREFLY_SLOT, meleeEntry);

  const toLoad = firearmRecords.filter(entry => !skipStockSlots.has(entry.slot) && !localWeapons.has(entry.slot));
  const weaponRecords = firearmRecords.filter(entry => requiredSlots.includes(entry.slot));
  const requiredToLoad = toLoad.filter(entry => requiredSlots.includes(entry.slot));
  const optionalToLoad = toLoad.filter(entry => !requiredSlots.includes(entry.slot));

  const tasks = [];
  if (afterRegister) tasks.push(...afterRegister());
  if (requiredToLoad.length) {
    tasks.push(Promise.all(requiredToLoad.map(loadWeaponRecord)).then(models => {
      for (const [index, entry] of requiredToLoad.entries()) {
        localWeapons.set(entry.slot, models[index]);
        stockWeapons.set(entry.slot, models[index]);
      }
    }));
  }
  if (optionalToLoad.length) {
    tasks.push(Promise.all(optionalToLoad.map(entry => loadWeaponRecord(entry).then(loaded => {
      localWeapons.set(entry.slot, loaded);
      stockWeapons.set(entry.slot, loaded);
      weaponRecords.push(entry);
    }).catch(error => { console.warn(`Skipped optional weapon ${entry.slot}.`, error); }))));
  }
  if (meleeEntry && !skipStockSlots.has(FIREFLY_SLOT) && !localWeapons.has(FIREFLY_SLOT)) {
    tasks.push((async () => {
      for (const entry of [meleeEntry, meleeFallback].filter(Boolean)) {
        try {
          const loaded = await loadWeaponRecord(entry);
          localWeapons.set(entry.slot, loaded);
          stockWeapons.set(entry.slot, loaded);
          stockWeaponRecords.set(entry.slot, entry);
          weaponRecords.push(entry);
          break;
        } catch { /* Skip malformed melee */ }
      }
    })());
  }
  await Promise.all(tasks);
  if (persist && weaponRecords.length >= 2) void library?.putWeapons(weaponRecords).catch(() => {});
}

let armoryUrgent = false;
function canPrepareFullArmory() {
  return !atMenu && !mapExclusiveArmory() && (reviewing || overlay === 'buy');
}

function ensureFullArmory(urgent = false) {
  if (fullArmoryLoaded || !canPrepareFullArmory()) return Promise.resolve();
  if (urgent) armoryUrgent = true;
  if (fullArmoryLoading) return fullArmoryLoading;
  fullArmoryLoading = (async () => {
    try {
      await ensureStartupDirectorArmory();
      if (fullArmoryLoaded || !canPrepareFullArmory()) return;
      const files = localFiles(await window.studio.readDirectorPack(false));
      if (!canPrepareFullArmory()) return;
      await updatePovDataFromFiles(files);
      const records = await resolveDirectorWeaponFiles(files);
      const firefly = files.find(file => file.webkitRelativePath === 'source-pov/weapons/RGX-11z-Pro-Firefly.glb');
      const meleeEntry = firefly ? { slot: FIREFLY_SLOT, filename: firefly.name, model: firefly } : records.find(entry => entry.slot === FIREFLY_SLOT);
      const allRecords = [...records.filter(entry => entry.slot !== FIREFLY_SLOT), ...(meleeEntry ? [meleeEntry] : [])];
      const persisted = [];
      for (const entry of allRecords) {
        if (!stockWeaponRecords.has(entry.slot)) stockWeaponRecords.set(entry.slot, entry);
        persisted.push(entry);
      }
      const missing = allRecords.filter(entry => !localWeapons.has(entry.slot) && !selectedSkinBySlot.has(entry.slot));
      for (const entry of missing) {
        if (!armoryUrgent) await new Promise(resolve => setTimeout(resolve, 12));
        if (!canPrepareFullArmory()) return;
        if (localWeapons.has(entry.slot) || selectedSkinBySlot.has(entry.slot)) continue;
        const savedKey = savedSkins.get(entry.slot);
        if (savedKey && skinsByKey.get(savedKey)?.slot === entry.slot) {
          await applyCosmeticSkin(entry.slot, savedKey);
        } else {
          try {
            const loaded = await loadWeaponRecord(entry);
            if (!localWeapons.has(entry.slot) && !selectedSkinBySlot.has(entry.slot)) {
              stockWeapons.set(entry.slot, loaded);
              localWeapons.set(entry.slot, loaded);
              if (overlay === 'buy') renderArmory();
            } else {
              loaded.dispose?.();
            }
          } catch (error) { console.warn(`Skipped armory weapon ${entry.slot}.`, error); }
        }
      }
      for (const [slot, key] of savedSkins) {
        if (!canPrepareFullArmory()) return;
        if (!selectedSkinBySlot.has(slot) && skinsByKey.get(key)?.slot === slot) {
          await applyCosmeticSkin(slot, key);
        }
      }
      fullArmoryLoaded = true;
      if (persisted.length >= 2 && canPrepareFullArmory()) void localLibrary?.putWeapons(persisted).catch(() => {});
    } catch {
      /* Background armory warm-up is best-effort. */
    } finally {
      fullArmoryLoading = null;
    }
  })();
  return fullArmoryLoading;
}

function prepareMapGraphics(course) {
  try {
    const sessionMode = atMenu ? lobbyMode : mode;
    const inMatch = sessionMode === 'match' && course.matchSpawns;
    const checkpoint = course.checkpoints.find(point => point.id === preferredCheckpoints[course.id]) ?? course.checkpoints[0];
    const spawn = spawnPlayer(inMatch ? course.spawn : checkpoint);
    const held = inMatch ? matchWeapon : practiceWeapon;
    const primary = inMatch ? matchPrimary : practicePrimary;
    const weapon = weaponAvailable(held, course) ? held : weaponAvailable(primary, course) ? primary : 0;
    const scale = Math.min(1, 640 / window.innerWidth);
    renderer.setSize(Math.max(1, Math.round(window.innerWidth * scale)), Math.max(1, Math.round(window.innerHeight * scale)), false);
    const view = viewFor(course);
    // With an upscaler on, this frame also compiles the frame pipeline's passes, instead of the first frame of play.
    if (upscalerMode() !== 'off') applyFrame(view);
    view.draw(renderer, { ...spawn, weapon, health: 100 }, 'pov', 0);
    view.warmWorld?.(renderer, { motionBlur: motionBlurControl.valueAsNumber > 0, botEsp: $('bot-esp').checked })
      .catch(error => console.warn(`${course.name} pass warm-up failed.`, error));
    warmedMapCourses.add(course);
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

function ensureDirectorPlayerModels(take = reviewing ? replay : undefined) {
  if (map?.teamModels) return Promise.resolve();
  if (!window.studio.listDirectorPlayers || !window.studio.readDirectorPlayerShared || !window.studio.readDirectorPlayerAgent) {
    return Promise.resolve();
  }
  const lineups = take?.frames ?? [{ bots: (match ?? practiceLoadout)?.bots, practiceBots: mode === 'practice' }];
  const playerAgent = take?.agentCode ?? selectedAgentCode;
  const codes = visibleAgentCodes(playerAgent, elements.camera.value !== 'pov', lineups);
  if (take ? take.frames.some(row => row.boostTeammate) : Boolean(runboostTeammate)) {
    const ally = botAgentCodeForSlot(0, { playerAgent });
    if (!codes.includes(ally)) codes.push(ally);
  }
  if (codes.every(code => localPlayers.has(code))) return Promise.resolve();
  playerModelQueue = playerModelQueue.then(async () => {
    try {
      if (codes.every(code => localPlayers.has(code))) return;
      const info = await window.studio.listDirectorPlayers();
      if (!info?.agents?.length) return;
      const available = codes.filter(code => info.agents.includes(code));
      if (!available.length && !localPlayers.size) available.push(info.agents[0]);
      sharedPlayerData ??= await window.studio.readDirectorPlayerShared().catch(() => null);
      for (const code of available) {
        if (localPlayers.has(code)) continue;
        try {
          const raw = await window.studio.readDirectorPlayerAgent(code);
          const model = await loadDirectorPlayerModel({
            code: raw.code,
            rigBytes: raw.rig,
            appearanceBytes: raw.appearance,
            shared: sharedPlayerData,
          });
          localPlayers.set(code, model);
          needsDraw = true;
        } catch {
          // Skip unavailable 3P agent cleanly.
        }
      }
    } catch {
      // Fallback actors stay available if source-players is missing.
    }
  });
  return playerModelQueue;
}

let startupArmoryPromise;

function ensureStartupDirectorArmory() {
  startupArmoryPromise ??= prepareStartupDirectorArmory();
  return startupArmoryPromise;
}

async function prepareStartupDirectorArmory() {
  const initialSlots = startupWeaponSlots();
  const initialSlotSet = new Set(initialSlots);
  const armoryPromise = window.studio.readDirectorPack(false, initialSlots).then(files => ({ files: localFiles(files) })).catch(error => ({ error }));
  const handsPromise = selectedAgentCode !== 'AggroBot' && window.studio.readDirectorAgentHands
    ? readAgentHands(selectedAgentCode).catch(() => null) : null;
  const [armory, hands] = await Promise.all([armoryPromise, handsPromise]);
  activeAgentHands = hands;
  for (const slot of initialSlots) void sfx.preloadWeapon(WEAPONS[slot]);

  const startupSkins = [...savedSkins].filter(([slot, key]) => initialSlotSet.has(slot) && skinsByKey.get(key)?.slot === slot);
  const skipStockSlots = new Set(startupSkins.map(([slot]) => slot));

  try {
    if (armory.error) throw armory.error;
    await prepareDirectorAssets(armory.files, localLibrary, {
      skipStockSlots,
      persist: false,
      afterRegister: () => startupSkins.map(([slot, key]) => applyCosmeticSkin(slot, key)),
    });
  } catch (error) {
    await restoreLocalLibrary(localLibrary);
    if (!atMenu || !chosenMap().external) startupError = error.message;
    fullArmoryLoaded = true;
  } finally {
    if (!activeAgentHands && selectedAgentCode !== 'AggroBot' && cosmeticCatalog.agents.some(a => a.code === selectedAgentCode)) {
      await switchAgentHands(selectedAgentCode, true);
    }
    const knives = skinsBySlot.get(FIREFLY_SLOT) ?? [];
    if (!localWeapons.has(FIREFLY_SLOT) && knives.length) {
      const preferred = knives.find(skin => skin.name === 'Tactical Knife') ?? knives[0];
      if (savedSkins.has(FIREFLY_SLOT)) {
        // Keep an unavailable saved selection for a later library refresh.
        const fallback = await loadCosmeticAsset(FIREFLY_SLOT, preferred.key).catch(() => null);
        if (fallback) { stockWeapons.set(FIREFLY_SLOT, fallback); localWeapons.set(FIREFLY_SLOT, fallback); }
      } else await applyCosmeticSkin(FIREFLY_SLOT, preferred.key);
    }

    if (!restoringLibrary) refresh();
  }
}

async function bootstrapAssets() {
  const libraryPromise = openLocalLibrary().catch(() => null);
  const additionalMapsPromise = window.studio.listDirectorMaps().catch(() => []);
  const cosmeticsPromise = window.studio.listDirectorCosmetics?.().catch(() => ({ skins: [], agents: [] })) ?? Promise.resolve({ skins: [], agents: [] });
  const weaponAudioPromise = window.studio.listWeaponAudio?.().catch(() => ({ weapons: {} })) ?? Promise.resolve({ weapons: {} });

  const [library, installed] = await Promise.all([libraryPromise, additionalMapsPromise]);
  localLibrary = library;
  const cachedMaps = await library?.listScenes().catch(() => []);
  for (const id of installed) availableMapIds.add(id);
  for (const entry of cachedMaps ?? []) {
    availableMapIds.add(entry.id);
    if (entry.sceneSha256) cachedSceneHashes.set(entry.id, entry.sceneSha256);
  }
  setMapChoices(preferredMapId);
  const selected = chosenMap();
  const mapLoad = !selected.external && availableMapIds.has(selected.id)
    ? loadAdditionalMap(selected).then(() => null, error => error) : null;

  const [cosmetics, weaponAudioCatalog] = await Promise.all([cosmeticsPromise, weaponAudioPromise]);
  indexCosmetics(cosmetics);
  populateAgentSelectors(cosmeticCatalog.agents);
  if (weaponAudioCatalog?.weapons && window.studio.readWeaponAudioClip) {
    sfx.setWeaponAudioCatalog(weaponAudioCatalog, clipPath => window.studio.readWeaponAudioClip(clipPath));
  }

  if (!chosenMap().external) await ensureStartupDirectorArmory();
  const mapError = await mapLoad;
  if (chosenMap() === selected && !missingStartupAssets().length) startupError = mapError?.message ?? '';
  restoringLibrary = false;
  refresh();
  const course = maps.get(chosenMap().id);
  if (!missingStartupAssets().length && course) scheduleMapGraphicsWarmup(course);
}

// ── Minimap Renderer ──
const minimapCanvas = $('val-minimap');
const minimapCtx = minimapCanvas?.getContext?.('2d') ?? null;
const minimapWrap = $('val-minimap-wrap');
const showMinimapControl = $('val-show-minimap');
const mapCalloutEl = $('val-map-callout');
let lastMinimapKey = '';

function drawValorantMinimap(pose, loadout) {
  const showMap = showMinimapControl.checked;
  if (minimapWrap.hidden !== !showMap) minimapWrap.hidden = !showMap;
  if (!showMap || !minimapCtx || !map) return;

  const w = minimapCanvas.width;
  const h = minimapCanvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const scale = 2.4; // pixels per metre
  const csgo = hudStyle === 'csgo';

  const bots = loadout.bots ?? [];
  let minimapKey = `${map.id}|${csgo ? 1 : 0}|${Math.round(pose.x * 4)},${Math.round(pose.y * 2)},${Math.round(pose.z * 4)},${Math.round(pose.yaw * 40)}`;
  for (let i = 0; i < bots.length; i += 1) {
    const bot = bots[i];
    if (bot.alive) minimapKey += `|${bot.team}:${Math.round(bot.x * 4)},${Math.round(bot.z * 4)}`;
  }
  if (minimapKey === lastMinimapKey) return;
  lastMinimapKey = minimapKey;

  minimapCtx.clearRect(0, 0, w, h);
  minimapCtx.save();
  minimapCtx.beginPath();
  if (csgo) minimapCtx.rect(0, 0, w, h);
  else minimapCtx.arc(cx, cy, cx - 1, 0, Math.PI * 2);
  minimapCtx.clip();

  if (!csgo) {
    // Subtle radar rings & cross lines
    minimapCtx.strokeStyle = 'rgba(236, 232, 225, 0.08)';
    minimapCtx.lineWidth = 1;
    minimapCtx.beginPath();
    minimapCtx.arc(cx, cy, 34, 0, Math.PI * 2);
    minimapCtx.arc(cx, cy, 64, 0, Math.PI * 2);
    minimapCtx.moveTo(cx, 0); minimapCtx.lineTo(cx, h);
    minimapCtx.moveTo(0, cy); minimapCtx.lineTo(w, cy);
    minimapCtx.stroke();
  }

  // Rotate map relative to player facing direction so "up" is always forward
  const cos = Math.cos(pose.yaw);
  const sin = Math.sin(pose.yaw);
  const toScreen = (wx, wz) => {
    const dx = wx - pose.x;
    const dz = wz - pose.z;
    const rx = dx * cos - dz * sin;
    const rz = dx * sin + dz * cos;
    return [cx + rx * scale, cy + rz * scale];
  };

  // Draw nearby map geometry silhouettes
  const maxRadarSolids = 180;
  const solids = map.nearbySolids?.(pose.x, pose.z, csgo ? 48 : 34, pose.y - 4, pose.y + 4, maxRadarSolids) ?? map.solids ?? [];
  minimapCtx.fillStyle = csgo ? 'rgba(150, 172, 196, 0.55)' : 'rgba(130, 152, 174, 0.28)';
  minimapCtx.strokeStyle = csgo ? 'rgba(210, 225, 240, 0.35)' : 'rgba(236, 232, 225, 0.22)';
  for (let i = 0; i < solids.length && i < maxRadarSolids; i++) {
    const s = solids[i];
    if (s.h < 0.7) continue;
    const [sx, sy] = toScreen(s.x, s.z);
    if (sx < -24 || sx > w + 24 || sy < -24 || sy > h + 24) continue;
    const rw = Math.max(2, Math.min(28, s.w * scale));
    const rd = Math.max(2, Math.min(28, s.d * scale));
    minimapCtx.fillRect(sx - rw / 2, sy - rd / 2, rw, rd);
  }

  // Draw bots (allies blue, enemies red)
  for (const bot of loadout.bots ?? []) {
    if (!bot.alive) continue;
    const [bx, by] = toScreen(bot.x, bot.z);
    if (Math.hypot(bx - cx, by - cy) > cx - 6) continue;
    minimapCtx.fillStyle = csgo ? (bot.team === 0 ? '#8fc4f0' : '#e05a4e') : (bot.team === 0 ? '#5ce8d2' : '#ff4655');
    minimapCtx.beginPath();
    minimapCtx.arc(bx, by, csgo ? 3 : 4, 0, Math.PI * 2);
    minimapCtx.fill();
    minimapCtx.strokeStyle = '#0f1923';
    minimapCtx.lineWidth = 1.2;
    minimapCtx.stroke();
  }

  // Player vision cone + arrow at center
  if (!csgo) {
    minimapCtx.fillStyle = 'rgba(236, 232, 225, 0.14)';
    minimapCtx.beginPath();
    minimapCtx.moveTo(cx, cy);
    minimapCtx.arc(cx, cy, 42, -Math.PI * 0.72, -Math.PI * 0.28);
    minimapCtx.closePath();
    minimapCtx.fill();
  }

  minimapCtx.fillStyle = '#ffffff';
  minimapCtx.beginPath();
  minimapCtx.moveTo(cx, cy - 6);
  minimapCtx.lineTo(cx + 4.5, cy + 4.5);
  minimapCtx.lineTo(cx, cy + 2);
  minimapCtx.lineTo(cx - 4.5, cy + 4.5);
  minimapCtx.closePath();
  minimapCtx.fill();

  minimapCtx.restore();
  setHudText(mapCalloutEl, map.name.toUpperCase());
}

// ── Main Simulation & Render Loop ──
let previous = performance.now();
let lastHudUpdate = -Infinity;
let lastCamera;
let lastDrawMode;
let lastViewTime;
let fpsWasRunning = false;
let stageWidth = 0, stageHeight = 0;
new ResizeObserver(() => { resized = true; }).observe(stage);
// Frame pacing (frame-pacing.mjs): the frame rate limit, the latency mode's GPU queue and the idle sleep.
const frameLimiter = createFrameLimiter();
const gpuQueue = createGpuQueue();
const frameRateLimitControl = $('fps-limit');
const latencyModeControl = $('latency-mode');
// Set by a frame that drew, or wanted to and waited for the GPU: the loop keeps asking for frames without sleeping.
let frameBusy = false;
let lastBusyAt = -Infinity;
// When the last drawn frame began, so the FPS log counts drawn frames when the GPU queue skips some.
let lastDrawNow = null;

const ALLY_INITIALS = ['J', 'S', 'O', 'V', 'K'];
const ENEMY_INITIALS = ['R', 'C', 'O', 'J', 'S'];

// Preserve text nodes and avoid invalidating layout on unchanged HUD frames.
function setHudText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}
function setHudHidden(element, hidden) {
  if (element.hidden !== hidden) element.hidden = hidden;
}

const valHudEls = {
  root: $('val-hud'),
  fakeScoreAlly: $('fake-score-ally'),
  fakeScoreEnemy: $('fake-score-enemy'),
  scoreAlly: $('val-score-ally'),
  scoreEnemy: $('val-score-enemy'),
  roundSub: $('val-round-sub'),
  allyPips: $('val-ally-pips'),
  enemyPips: $('val-enemy-pips'),
  hp: $('val-hp'),
  hpFill: $('val-hp-fill'),
  armor: $('val-armor'),
  fakeArmor: $('fake-armor'),
  money: $('val-money'),
  fakeMoney: $('fake-money'),
  ammoMag: $('val-ammo-mag'),
  ammoRes: $('val-ammo-res'),
  ammoFill: $('val-ammo-fill'),
  weaponName: $('val-weapon-name'),
  slot1: $('val-slot1-name'),
  slot2: $('val-slot2-name'),
  slot3: $('val-slot3-name'),
  slotRows: [...document.querySelectorAll('[data-slot-row]')],
};
let lastHpWidth = '', lastHpLow = null;
let lastAmmoWidth = '', lastAmmoLow = null;
let lastActiveSlotNum = '';

function renderValorantHud(loadout, pose) {
  const showVal = !reviewing && (hudStyle === 'csgo' || (!map?.team && (hudStyle === 'valorant' || Boolean(match))));
  setHudHidden(valHudEls.root, !showVal);
  if (!showVal) return;

  const isMatch = Boolean(match);
  const allyScore = isMatch ? match.score[0] : Number(valHudEls.fakeScoreAlly.value) || 0;
  const enemyScore = isMatch ? match.score[1] : Number(valHudEls.fakeScoreEnemy.value) || 0;

  setHudText(valHudEls.scoreAlly, String(allyScore));
  setHudText(valHudEls.scoreEnemy, String(enemyScore));
  setHudText(valHudEls.roundSub, isMatch ? `ROUND ${match.round}` : `ROUND ${allyScore + enemyScore + 1}`);

  const allyAliveList = isMatch ? [match.health > 0] : [true, true, true, true, true];
  const enemyAliveList = isMatch ? [] : [true, true, true, true, true];
  if (isMatch) {
    for (let i = 0; i < match.bots.length; i += 1) {
      const bot = match.bots[i];
      if (bot.team === 0) allyAliveList.push(bot.alive);
      else if (bot.team === 1) enemyAliveList.push(bot.alive);
    }
  } else {
    const deadPractice = practiceLoadout?.bots?.reduce((count, b) => count + (b.alive ? 0 : 1), 0) ?? 0;
    const alivePractice = Math.max(1, 5 - deadPractice);
    for (let i = 0; i < 5; i += 1) enemyAliveList[i] = i < alivePractice;
  }

  const buildRoster = (container, states, letters) => {
    if (container.childElementCount !== states.length) {
      container.replaceChildren(...states.map((_, idx) => {
        const el = document.createElement('span');
        el.className = 'val-agent-tile';
        setHudText(el, letters[idx % letters.length]);
        return el;
      }));
    }
    const children = container.children;
    for (let idx = 0; idx < children.length; idx += 1) {
      const dead = !states[idx];
      if (children[idx].classList.contains('dead') !== dead) children[idx].classList.toggle('dead', dead);
    }
  };
  buildRoster(valHudEls.allyPips, allyAliveList, ALLY_INITIALS);
  buildRoster(valHudEls.enemyPips, enemyAliveList, ENEMY_INITIALS);

  const hp = Math.ceil(Math.max(0, loadout.health));
  const hpLow = hp <= 30;
  setHudText(valHudEls.hp, String(hp));
  const hpWidth = `${Math.max(0, Math.min(100, hp))}%`;
  if (hpWidth !== lastHpWidth) { valHudEls.hpFill.style.width = hpWidth; lastHpWidth = hpWidth; }
  if (hpLow !== lastHpLow) {
    valHudEls.hp.classList.toggle('low', hpLow);
    valHudEls.hpFill.classList.toggle('low', hpLow);
    lastHpLow = hpLow;
  }
  setHudText(valHudEls.armor, String(loadout.health > 0 ? Number(valHudEls.fakeArmor.value) : 0));
  setHudText(valHudEls.money, '$' + Math.max(0, Math.min(16000, Number(valHudEls.fakeMoney.value) || 0)));

  const item = WEAPONS[loadout.weapon];
  const lowAmmo = !item.melee && !loadout.reloading && item.magazine > 0 && loadout.ammo <= Math.ceil(item.magazine * 0.25);
  setHudText(valHudEls.ammoMag, item.melee ? '∞' : loadout.reloading ? 'RLD' : String(loadout.ammo));
  setHudText(valHudEls.ammoRes, item.melee ? '' : infiniteAmmoEnabled() ? '/ ∞' : `/ ${loadout.reserve}`);
  const ammoWidth = item.melee ? '100%' : `${Math.max(0, Math.min(100, (loadout.ammo / Math.max(1, item.magazine)) * 100))}%`;
  if (ammoWidth !== lastAmmoWidth) { valHudEls.ammoFill.style.width = ammoWidth; lastAmmoWidth = ammoWidth; }
  if (lowAmmo !== lastAmmoLow) {
    valHudEls.ammoMag.classList.toggle('low', lowAmmo);
    valHudEls.ammoFill.classList.toggle('low', lowAmmo);
    lastAmmoLow = lowAmmo;
  }
  setHudText(valHudEls.weaponName, weaponName(loadout.weapon).toUpperCase());

  // Bottom-right weapon slot stack (1 Primary, 2 Sidearm, 3 Melee)
  setHudText(valHudEls.slot1, weaponBaseName(loadout.primaryWeapon).toUpperCase());
  setHudText(valHudEls.slot2, weaponBaseName(loadout.sidearmWeapon).toUpperCase());
  setHudText(valHudEls.slot3, (map?.weapons?.get(FIREFLY_SLOT)?.displayName ?? activeSkinNames.get(FIREFLY_SLOT) ?? 'MELEE').toUpperCase());
  const activeSlotNum = loadout.weapon === FIREFLY_SLOT ? '3' : WEAPONS[loadout.weapon]?.category === 'Pistol' ? '2' : '1';
  if (activeSlotNum !== lastActiveSlotNum) {
    for (let i = 0; i < valHudEls.slotRows.length; i += 1) {
      const row = valHudEls.slotRows[i];
      row.classList.toggle('active', row.dataset.slotRow === activeSlotNum);
    }
    lastActiveSlotNum = activeSlotNum;
  }

  drawValorantMinimap(pose, loadout);
  renderKillfeed();
}

const indicatorEls = {
  root: $('ih-indicators'),
  tech: $('ih-tech'),
  showTech: $('ind-show-tech'),
  showSpeed: $('ind-show-speed'),
  showTakeoff: $('ind-show-takeoff'),
  speed: $('ind-speed'),
  takeoff: $('ind-takeoff'),
  eb: { el: $('ind-eb'), glow: null },
  jb: { el: $('ind-jb'), glow: null },
  ej: { el: $('ind-ej'), glow: null },
  px: { el: $('ind-px'), glow: null },
};
let lastSpeedTier = -1;

function setIndicatorToken(slot, showTech, held, glow) {
  const hidden = !showTech || !held;
  setHudHidden(slot.el, hidden);
  if (!hidden && slot.glow !== glow) {
    slot.el.classList.toggle('glow', glow);
    slot.glow = glow;
  }
}

function renderIndicators(pose, isLive) {
  // CS maps show nothing but these indicators; Valorant maps follow the HUD setting.
  const showInd = !reviewing && isLive && (hudStyle === 'indicators' || Boolean(map?.team)) && pose.health > 0;
  setHudHidden(indicatorEls.root, !showInd);
  if (!showInd) return;

  const showTech = indicatorEls.showTech.checked;
  const ebHeld = movementKeyPressed(inputKeys, bindings.edgebug, inputPulses);
  const jbHeld = movementKeyPressed(inputKeys, bindings.jumpbug, inputPulses);
  const ejHeld = movementKeyPressed(inputKeys, bindings.edgejump, inputPulses);
  const pxHeld = movementKeyPressed(inputKeys, bindings.pixelSurf, inputPulses);
  const ebGlow = simulated - lastEbHitAt < 0.55;
  const jbGlow = simulated - lastJbHitAt < 0.55;
  const ejGlow = simulated - lastEjHitAt < 0.55;
  const pxGlow = Boolean(player?.pixelSurfing) || (simulated - lastPxHitAt < 0.4);

  // Shown only while the key is held; brighter on a landing or a trigger.
  setIndicatorToken(indicatorEls.eb, showTech, ebHeld, ebGlow);
  setIndicatorToken(indicatorEls.jb, showTech, jbHeld, jbGlow);
  setIndicatorToken(indicatorEls.ej, showTech, ejHeld, ejGlow);
  setIndicatorToken(indicatorEls.px, showTech, pxHeld, pxGlow);
  setHudHidden(indicatorEls.tech, !showTech || (!ebHeld && !jbHeld && !ejHeld && !pxHeld));

  const showSpeed = indicatorEls.showSpeed.checked;
  setHudHidden(indicatorEls.speed, !showSpeed);
  if (showSpeed) {
    const units = Math.round(Math.hypot(pose.vx ?? 0, pose.vz ?? 0) * SOURCE_UNITS_PER_METER);
    setHudText(indicatorEls.speed, String(units));
    const tier = units < 220 ? 0 : units < 280 ? 1 : 2;
    if (tier !== lastSpeedTier) {
      indicatorEls.speed.classList.toggle('low', tier === 0);
      indicatorEls.speed.classList.toggle('mid', tier === 1);
      indicatorEls.speed.classList.toggle('high', tier === 2);
      lastSpeedTier = tier;
    }
  }

  const showTakeoff = indicatorEls.showTakeoff.checked && simulated - takeoffAt < 0.85 && takeoffSpeed > 0;
  setHudHidden(indicatorEls.takeoff, !showTakeoff);
  if (showTakeoff) setHudText(indicatorEls.takeoff, `(${takeoffSpeed})`);
}

const EMPTY_ARRAY = Object.freeze([]);
const frameEls = {
  viewmodelFov: $('viewmodel-fov'),
  leftHand: $('left-hand'),
  botEsp: $('bot-esp'),
  reducedDistance: $('reduced-distance'),
  frameGuide: $('frame-guide'),
  reviewHud: $('review-hud'),
  videoHideViewmodel: $('video-hide-viewmodel'),
  renderScale: $('render-scale'),
  saveFpsLog: $('save-fps-log'),
  fpsReadout: $('fps-readout'),
  showFps: $('show-fps'),
  hitmarker: $('hitmarker'),
  killBanner: $('val-kill-banner'),
  killBannerCount: $('val-kb-count'),
  recTime: $('rec-time'),
  toastMsg: $('toast-msg'),
};

const textureReleaseViews = new WeakSet();
// Uploads the map textures the first draw did not need, then closes their decoded bitmaps.
// Started from the lobby warm-up so the uploads finish before play instead of hitching its first seconds.
function releaseMapTextureSources(view = viewFor(map)) {
  if (!view?.releaseTextureSources || textureReleaseViews.has(view)) return;
  textureReleaseViews.add(view);
  const evicted = () => ![...scenes.values()].includes(view);
  view.releaseTextureSources(renderer, { cancelled: evicted, budgetMs: () => atMenu ? 8 : 2 })
    .catch(error => console.warn('Map texture release failed.', error));
}

// Asks for the next frame now, or after `delayMs` in a timer (requestAnimationFrame cannot wait).
function scheduleFrame(delayMs) {
  if (!(delayMs > 0)) {
    requestAnimationFrame(frame);
    return;
  }
  const plannedAt = performance.now() + delayMs;
  setTimeout(() => {
    frameLimiter.woke(plannedAt, performance.now());
    requestAnimationFrame(frame);
  }, delayMs);
}

function frame(now) {
  // The limit counts by the real clock: with Chromium's frame limiter off, callback times bunch up.
  const clockNow = performance.now();
  if (!frameLimiter.ready(clockNow, validFrameRateLimit(frameRateLimitControl.value))) {
    scheduleFrame(frameLimiter.sleepMs(clockNow));
    return;
  }
  frameBusy = false;
  try {
    runFrame(now);
  } finally {
    // Nothing drawn for a while (menu, pause, a paused editor): sleep between callbacks. The first change after that
    // waits at most IDLE_FRAME_MS, and the frames that follow a draw are asked for at once.
    if (frameBusy) lastBusyAt = clockNow;
    scheduleFrame(clockNow - lastBusyAt > IDLE_AFTER_MS ? IDLE_FRAME_MS : 0);
  }
}

// Live tracers and impacts are drawn as they are kept, aged in place, instead of copying up to 128 of them every frame.
function withAges(entries, renderTime) {
  for (const entry of entries) entry.age = renderTime - entry.seconds;
  return entries;
}

function runFrame(now) {
  const frameMs = Math.max(0, now - previous);
  const elapsed = Math.min(0.05, frameMs / 1000);
  previous = now;
  if (videoJob || atMenu || !map || !viewFor(map) || (reviewing && !reviewDetails)) {
    if (fpsWasRunning) frameLog.pause();
    fpsWasRunning = false;
    return;
  }
  releaseMapTextureSources();
  if (resized) {
    stageWidth = stage.clientWidth;
    stageHeight = stage.clientHeight;
  }
  if (resized && stageWidth && stageHeight) {
    // With an engine upscaler the canvas stays full size and the frame pipeline draws inside it at the render scale;
    // without one the canvas itself is drawn smaller and stretched.
    const scale = upscalerMode() === 'off' ? Number($('render-scale').value) : 1;
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(Math.max(1, Math.round(stageWidth * scale)), Math.max(1, Math.round(stageHeight * scale)), false);
    resized = false;
    needsDraw = true;
  }
  const running = active();
  const consecutiveFrame = fpsWasRunning && running;
  if (fpsWasRunning && !running) frameLog.pause();
  fpsWasRunning = running;
  const simulationStart = performance.now();
  let ticks = 0;
  const counterStrike = isCounterStrikeMap(map);
  const sensitivity = lookSensitivity(counterStrike);
  const smoothMouse = smoothLook(counterStrike);
  if (running) {
    accumulator = Math.min(accumulator + elapsed, TICK * MAX_TICKS_PER_FRAME);
    while (accumulator >= TICK && active() && ticks < MAX_TICKS_PER_FRAME) {
      const ticksRemaining = Math.min(MAX_TICKS_PER_FRAME - ticks, Math.floor((accumulator + 1e-9) / TICK));
      accumulator -= TICK;
      previousPose = { x: player.x + (crouchView.wallCorrectionX ?? 0), y: player.y,
        z: player.z + (crouchView.wallCorrectionZ ?? 0), vx: player.vx, vz: player.vz,
        eyeY: crouchView.eyeY, stanceBlend: crouchView.stanceBlend,
        bobBlend: viewmodelState.bobBlend, lowerBlend: viewmodelState.lowerBlend, bobPhase: viewmodelState.bobPhase, airY: viewmodelState.airY,
        swayX: sway[0], swayY: sway[1], bots: accumulator < TICK ? matchSnapshot(match ?? practiceLoadout) : null };
      const { yaw, pitch } = player;
      const routeInput = calculatedRun?.route.inputs[calculatedRun.tick];
      if (!benchmarkRunner && !routeInput && !routePlayback.active) {
        // Window mouse input by the real clock when the frame began. The frame's own timestamp can trail it, and
        // input stamped after it would wait for later frames: high FPS with late aim.
        const { until, subTicks } = mouseTickWindow(Math.max(now, simulationStart), accumulator, ticksRemaining,
          !counterStrike || smoothMouse, firePulse ? firePressedAt : undefined);
        mouseLook.apply(player, sensitivity * zoomSensitivity(), TICK, smoothMouse && !firePulse,
          until, cameraRecoilPitch(recoil), subTicks);
      }
      const turn = (routeInput?.yaw ?? player.yaw) - yaw;
      const yawDelta = Math.atan2(Math.sin(turn), Math.cos(turn));
      const pitchDelta = (routeInput?.pitch ?? player.pitch) - pitch;
      stepViewmodelState(viewmodelState, player, yawDelta, pitchDelta, TICK, viewmodelMotion[2]);
      advance(yawDelta);
      ticks += 1;
      // Time-budget guard: prevents any 128Hz spiral-of-death lock on slow frames
      if (performance.now() - simulationStart >= MAX_SIM_MS_PER_FRAME) {
        accumulator = 0;
        break;
      }
    }
  }
  const simulationMs = performance.now() - simulationStart;

  let playbackPose;
  if (reviewing && playing) {
    const candidate = Math.min(trimOut, time + elapsed * Number(elements.rate.value));
    playbackPose = sampleReplay(replay, candidate);
    const candidateKnife = knifeForPlayback(playbackPose);
    if (candidateKnife?.ready && !candidateKnife.asset && !candidateKnife.error) return;
    for (const cue of cuesBetween(soundCuesFor(replay), time, candidate)) sfx.playCue(cue, cueWeapon(cue.slot), Number(elements.rate.value));
    time = candidate;
    if (time >= trimOut) playing = false;
    if (!playing) updateTimeline();
    else if (now - lastHudUpdate >= 50) updatePlayhead();
  }
  const camera = reviewing ? elements.camera.value : 'pov';
  if (reviewing && reviewDetails && replayEditor.step(elapsed)) needsDraw = true;
  const renderTime = running ? simulated + accumulator : simulated;
  const viewTime = reviewing ? time : renderTime;
  // A paused editor still draws once more when a moved sun's throttled shadow comes due.
  let redraw = needsDraw || running || viewTime !== lastViewTime || camera !== lastCamera || Boolean(viewFor(map).sunShadowDue?.());
  const temporal = upscalerMode() === 'temporal';
  // Latency mode: while the GPU has not finished the last frames drawn, another would only queue behind them and show
  // this frame's input late. Skip the draw; input and simulation already ran, and a later callback draws.
  const gpuQueueFrames = validGpuQueue(latencyModeControl.value);
  if ((redraw || (temporal && frameSettle > 0)) && gpuQueue.full(renderer.getContext(), performance.now(), gpuQueueFrames)) {
    frameBusy = true;
    redraw = false;
    frameLimiter.skipped();
  } else if (temporal) {
    // The temporal upscaler gathers a clean image over a few frames: keep drawing a moment after the picture stops changing.
    if (redraw) frameSettle = TEMPORAL_SETTLE_FRAMES;
    else if (frameSettle > 0) { frameSettle -= 1; redraw = true; }
  }
  const reviewBlurConsecutive = reviewing && playing && lastReviewDrawTime !== null &&
    viewTime > lastReviewDrawTime && viewTime - lastReviewDrawTime < 0.1;
  const updateHud = needsDraw || now - lastHudUpdate >= 50;
  if (!redraw && !updateHud) return;
  const alpha = running && previousPose ? Math.max(0, Math.min(1, accumulator / TICK)) : 1;
  const lerp = (from, to) => from + (to - from) * alpha;
  const fireAge = renderTime - shotAt;
  // A take opened from the menu has no live player, so only build the live pose outside review.
  const livePose = reviewing ? null : gameplayPose();
  if (livePose) {
    livePose.x += crouchView.wallCorrectionX ?? 0;
    livePose.z += crouchView.wallCorrectionZ ?? 0;
  }
  if (livePose && alpha < 1 && previousPose) {
    livePose.x = lerp(previousPose.x, livePose.x);
    livePose.y = lerp(previousPose.y, livePose.y);
    livePose.z = lerp(previousPose.z, livePose.z);
    livePose.vx = lerp(previousPose.vx, livePose.vx);
    livePose.vz = lerp(previousPose.vz, livePose.vz);
    livePose.eyeY = lerp(previousPose.eyeY, livePose.eyeY);
    livePose.stanceBlend = lerp(previousPose.stanceBlend, livePose.stanceBlend);
  }
  const sampled = reviewing ? playbackPose ?? sampleReplay(replay, time) : {
    ...livePose, ...combatSnapshot(), shot: fireAge <= 0.065, fireAge,
    deathAge: renderTime - deathAt,
    ...(runnerAnim && { anim: runnerAnim }),
    ...(Number.isFinite(deathAt) && { deathCrouched: Boolean(player.crouched) }),
    secondaryShot,
    tracers: recentTracers.length ? withAges(recentTracers, renderTime) : EMPTY_ARRAY,
    impacts: recentImpacts.length ? withAges(recentImpacts, renderTime) : EMPTY_ARRAY,
    reloadAge: renderTime - reloadAt, equipAge: renderTime - equipAt, inspectAge: renderTime - inspectAt,
    // While a paused overlay freezes simulation time the view's weapon-switch transition cannot
    // advance, so a newly equipped armory weapon would stay hidden behind the buy menu. Finish
    // the transition instead of leaving the incoming rig parked in its lowered (invisible) phase.
    equipInterrupted: !running,
    sway: previousPose && alpha < 1 ? [lerp(previousPose.swayX, sway[0]), lerp(previousPose.swayY, sway[1])] : sway,
    bobBlend: previousPose && alpha < 1 ? lerp(previousPose.bobBlend, viewmodelState.bobBlend) : viewmodelState.bobBlend,
    lowerBlend: previousPose && alpha < 1 ? lerp(previousPose.lowerBlend, viewmodelState.lowerBlend) : viewmodelState.lowerBlend,
    bobPhase: previousPose && alpha < 1 ? previousPose.bobPhase + ((viewmodelState.bobPhase - previousPose.bobPhase + Math.PI * 3) % (Math.PI * 2) - Math.PI) * alpha : viewmodelState.bobPhase,
    airY: previousPose && alpha < 1 ? lerp(previousPose.airY, viewmodelState.airY) : viewmodelState.airY,
  };
  if (reviewing) {
    const knife = knifeForPlayback(sampled);
    if (knife?.ready && !knife.asset && !knife.error) return;
    if (knife) sampled.weaponAsset = knife.asset ?? stockWeapons.get(FIREFLY_SLOT);
  }
  // Exact one-tick bot velocities (world m/s, null for dead bots) for the view's live gait; taken before the render lerp.
  if (!reviewing && previousPose?.bots && sampled.bots) {
    sampled.botVelocities = sampled.bots.map((row, index) => {
      const prev = previousPose.bots[index];
      return prev?.[5] > 0 && row[5] > 0 ? [(row[0] - prev[0]) / TICK, (row[2] - prev[2]) / TICK] : null;
    });
  }
  if (!reviewing && running && alpha < 1 && previousPose?.bots && sampled.bots) {
    const bots = sampled.bots;
    const prevBots = previousPose.bots;
    for (let index = 0; index < bots.length; index += 1) {
      const row = bots[index];
      const prev = prevBots[index];
      if (!prev || !prev[5] || !row[5]) continue;
      row[0] = lerp(prev[0], row[0]);
      row[1] = lerp(prev[1], row[1]);
      row[2] = lerp(prev[2], row[2]);
      row[4] = lerp(prev[4], row[4]);
      const turn = row[3] - prev[3];
      row[3] = prev[3] + Math.atan2(Math.sin(turn), Math.cos(turn)) * alpha;
    }
  }
  if (running && !benchmarkRunner && !routePlayback.active && !calculatedRun) {
    mouseLook.preview(sampled, sensitivity * zoomSensitivity(), smoothMouse);
  }
  const pose = {
    ...(reviewing && {mapProps: []}),
    ...sampled,
    ...(!reviewing && !benchmarkRunner && !recorder && !calculatedRun && routeDraft.preview && { routePreview: routeDraft.preview }),
    ...(reviewing && !busy && elements.camera.value === 'free' && replayEditor?.cameraKeys.length &&
      { cameraPathPreview: { keys: replayEditor.cameraKeys, interpolation: replayEditor.interpolation } }),
    agentCode: sampled.agentCode ?? selectedAgentCode,
    viewmodelFov: Number(frameEls.viewmodelFov.value),
    viewmodelOffset,
    viewmodelMotion,
    leftHand: frameEls.leftHand.checked,
    ...(reviewing && takeViewmodelFields()),
    botEsp: reviewing ? reviewBotEspControl.checked : frameEls.botEsp.checked,
    reducedDistance: frameEls.reducedDistance.checked,
    playback: reviewing,
    // A keyed or dragged sun redraws its whole-map shadow a few times a second in the editor's preview, not every frame.
    throttleSunShadow: reviewing,
    motionBlur: motionBlurControl.valueAsNumber,
    motionBlurReset: reviewing
      ? motionBlurCut || !reviewBlurConsecutive
      : motionBlurCut || !consecutiveFrame || frameMs >= 100,
  };

  // Hold-only movement indicators update instantaneously every frame
  renderIndicators(pose, running);
  if (reviewing && reviewDetails) refreshReviewOverlays(pose);
  else if (!frameEls.frameGuide.hidden || !frameEls.reviewHud.hidden) frameEls.frameGuide.hidden = frameEls.reviewHud.hidden = true;

  if (redraw) {
    const renderStart = performance.now();
    renderer.info.reset();
    const view = viewFor(map);
    applyLook(view, motionBlurControl.valueAsNumber, reviewing ? viewTime : undefined, reviewing);
    applyFrame(view);
    let drawMode = camera;
    if (reviewing) {
      const choice = replayEditor.cameraFor(viewTime);
      if (camera === 'path' && choice.override) {
        replayEditor.refreshCameraFov(choice.override.fov);
        editorShell?.syncCameraFov();
      }
      drawMode = choice.mode;
      // Changing camera starts the motion blur afresh instead of smearing between the two cameras.
      if (drawMode !== lastDrawMode) pose.motionBlurReset = true;
      pose.cameraOverride = choice.override;
      pose.hideViewmodel = frameEls.videoHideViewmodel.checked;
    }
    view.draw(renderer, pose, drawMode, viewTime);
    if (gpuQueueFrames > 0) gpuQueue.submitted(renderer.getContext(), performance.now());
    frameBusy = true;
    // The FPS log counts drawn frames: from the last draw, which is earlier than the last callback when the GPU queue
    // skipped some.
    const drawnFrameMs = lastDrawNow === null ? frameMs : Math.max(0, now - lastDrawNow);
    lastDrawNow = now;
    // Dev: a per-frame trace for performance checks, only while a check has switched it on.
    if (window.__strafeTrace) {
      const { calls, triangles } = renderer.info.render;
      window.__strafeTrace.push({ now, frameMs, simulationMs, renderMs: performance.now() - renderStart, calls, triangles,
        programs: renderer.info.programs?.length ?? 0, textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries,
        overlay, weapon: (match ?? practiceLoadout)?.weapon });
    }
    motionBlurCut = false;
    lastReviewDrawTime = reviewing ? viewTime : null;
    if (consecutiveFrame && active()) {
      const renderMs = performance.now() - renderStart;
      const { calls, triangles } = renderer.info.render;
      frameLog.addFrame({ nowMs: now, frameMs: drawnFrameMs, simulationMs, renderMs, ticks,
        draws: calls, triangles, width: renderer.domElement.width, height: renderer.domElement.height,
        scale: Number(frameEls.renderScale.value), mode: benchmarkRunner ? 'benchmark' : mode, graphics: graphicsRenderer });
      if (benchmarkRunner) {
        benchmarkRunner.recordFrame({ frameMs: drawnFrameMs, renderMs, simulationMs, draws: calls, triangles });
      }
    }
    lastCamera = camera;
    lastDrawMode = drawMode;
    lastViewTime = viewTime;
    needsDraw = false;
  }
  if (!updateHud) return;
  lastHudUpdate = now;

  const fps = frameLog.latest();
  const fpsDisabled = busy || !fps;
  if (frameEls.saveFpsLog.disabled !== fpsDisabled) frameEls.saveFpsLog.disabled = fpsDisabled;
  setHudHidden(frameEls.fpsReadout, reviewing || !running || (!frameEls.showFps.checked && !benchmarkRunner));
  // The FPS figure is an average over one second, so a multi-second freeze barely moves it. Also show the worst single frame of
  // the last ten seconds, which is what a stall actually looks like.
  if (fps && fps.seconds !== lastFpsRowSeconds) {
    lastFpsRowSeconds = fps.seconds;
    recentWorstFrames.push({ at: now, ms: fps.worstFrameMs });
  }
  while (recentWorstFrames.length && now - recentWorstFrames[0].at > 10_000) recentWorstFrames.shift();
  const hitchMs = recentWorstFrames.reduce((worst, row) => Math.max(worst, row.ms), 0);
  const fpsLabel = fps ? `${Math.round(fps.fps)} FPS${hitchMs >= 100 ? ` · worst frame ${Math.round(hitchMs)} ms` : ''}` : '';
  setHudText(frameEls.fpsReadout, benchmarkRunner
    ? `BENCHMARK · ${benchmarkRunner.zone()} · ${fpsLabel || '…'} · ${Math.round(benchmarkRunner.progress() * 100)}% · Esc to stop`
    : fpsLabel);

  const editingHud = overlay === 'settings' && activeSettingsPage === 'hud';
  const sniperUnscoped = usesScope(pose.weapon) && !pose.scopeLevel;
  const chHidden = reviewing || (!running && !editingHud) || Boolean(pose.scopeLevel) || (sniperUnscoped && !editingHud) || pose.health <= 0 || (crosshairConfig.length === 0 && !crosshairConfig.dot);
  setHudHidden(elements.crosshair, chHidden);
  if (!chHidden && crosshairConfig.dynamic) {
    const moveSpread = Math.min(10, Math.hypot(pose.vx ?? 0, pose.vz ?? 0) * 0.9 + (pose.grounded ? 0 : 4));
    applyCrosshairStyle(elements.crosshair, crosshairConfig, moveSpread);
  }
  if (frameEls.hitmarker) {
    const showHm = !reviewing && running && !map?.team && pose.health > 0 && simulated < hitmarkerUntil;
    setHudHidden(frameEls.hitmarker, !showHm);
    if (showHm) frameEls.hitmarker.classList.toggle('hs', hitmarkerHeadshot);
  }
  if (frameEls.killBanner) {
    const showKb = !reviewing && running && simulated < killBannerUntil;
    setHudHidden(frameEls.killBanner, !showKb);
    if (showKb) {
      frameEls.killBanner.classList.toggle('hs', killBannerHeadshot);
      frameEls.killBanner.classList.toggle('pop', simulated < killBannerPopUntil);
      const countLabel = killBannerStreak >= 5 ? 'ACE' : `${killBannerStreak}K`;
      setHudText(frameEls.killBannerCount, killBannerHeadshot ? `${countLabel} · HEADSHOT` : countLabel);
    }
  }

  const loadout = match ?? practiceLoadout;
  if (loadout) {
    renderValorantHud(loadout, pose);
  }

  if (recorder) setHudText(frameEls.recTime, clock(recordedTicks * TICK));
  else if (moveRecorder) setHudText(frameEls.recTime, clock(moveRecordedTicks * TICK));
  if (toastUntil && simulated > toastUntil) {
    setHudHidden(frameEls.toastMsg, true);
    toastUntil = 0;
  }

  if (match && !reviewing) {
    if (match.phase === 'ended') {
      setHudHidden(elements['match-hud'], false);
      setHudText(elements['match-hud'], `${match.winner === 0 ? 'ROUND WON' : match.winner === 1 ? 'ROUND LOST' : 'ROUND DRAW'} · Press Enter`);
    } else if (match.health <= 0) {
      setHudHidden(elements['match-hud'], false);
      setHudText(elements['match-hud'], 'ELIMINATED · Waiting for round end');
    } else {
      setHudHidden(elements['match-hud'], true);
    }
  } else if (practiceLoadout && practiceLoadout.health <= 0 && !reviewing) {
    setHudHidden(elements['match-hud'], false);
    setHudText(elements['match-hud'], 'ELIMINATED · Press Enter to reset');
  } else {
    setHudHidden(elements['match-hud'], true);
  }
}

for (const [name, value] of Object.entries(settingsSnapshot())) savedSettingsJson.set(name, JSON.stringify(value));
refresh();
void refreshTakeLibrary();
void bootstrapAssets();
requestAnimationFrame(frame);
