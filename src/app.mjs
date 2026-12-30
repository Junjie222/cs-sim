import { createTacticalHud, tacticalLabel, tacticalSides, tacticalSlots, scoreboardAllies, scoreboardAllyCount } from './tactical-hud.mjs';
import { createBlockEncoder } from './block-encoder.mjs';
import { BAKED_LIGHTING_FILE, CS_SUN_SHADOW_TAP_SHIFT, MAX_LOCAL_SCENE_TEXT_BYTES, SKY_PANORAMA_FILE } from './local-scene.mjs';
import {
  CS_BAKED_LIGHTING_DIR, CS_BAKED_LIGHTING_FILE, CS_ENVIRONMENT_FILE, CS_IRRADIANCE_RGBM_FILE, CS_STATIONARY_COOKIES_FILE,
  CS_STATIONARY_FILE, CS_STATIONARY_SHADOWS_FILE, CS_SUN_SHADOW_FILE,
} from './cs-environment.mjs';
import { openLocalLibrary } from './local-library.mjs';
import { disposeLocalWeapon, loadLocalWeapon } from './local-weapon.mjs';
import { createNativeAssets } from './native-assets.mjs';
import { warmReflection } from './pass-warm.mjs';
import { prepareLocalMap } from './map-load.mjs';
import { DEFAULT_WORLD_DETAIL, normalizeWorldDetail, WorldBatchError, worldDetailPixels, worldLayerFiles, worldStreamFile } from './map-world.mjs';
import { portalArrival, stepAscender, stepLadder, toggleAscender } from './map-traversal.mjs';
import { loadDirectorCosmeticWeapon, loadDirectorWeapon, preparedKnifeKey, resolveDirectorWeaponFiles } from './director-weapons.mjs';
import { selectDirectorClipSlices } from './director-clips.mjs';
import { loadDirectorPlayerModel } from './director-players.mjs';
import { MOVEMENT_PRESETS, SOURCE_UNITS_PER_METER, STAND_HEIGHT, TICK, TICK_RATE, createPlayer, mirageMovement, resolvePhysics, standingPosition, stepPlayer, stepThrownGrenade, toggleNoclip } from './movement.mjs';
import { bindingKeys, createNullingState, loadMovementBindings, mouseButtonInput, movementActionsForInput, movementKeyLabel, movementKeyPressed, noteNullingPress, rebindMovementKey, resolveNulledAxis, wheelInput } from './movement-bindings.mjs';
import { pistolRoundAllows, AIM_ASSIST_PRESETS, alliedBotCount, AWP_SLOT, botAgentCodeForSlot, grenadeBotKills, createMatch, createPracticeLoadout, createPracticeRange, cycleGrenade, ENEMY_ARMOR_MODES, equipWeapon, findAimAssistTarget, FIREFLY_SLOT, KESTREL_SLOT, MAX_PRACTICE_BOTS, bombSites, P250_SLOT, USP_SLOT, infiniteAmmoEnabled, setInfiniteAmmo, movePracticeBot, placePracticeBot, refreshEnemyArmor, resetRound, respawnAllPracticeTargets, sightClear, respawnPracticeTarget, respawnPracticeTargets, selectCourseTeam, setEnemyArmor, setMatchSite, shotAim, stepMatch, stepPracticeRange, traceBulletSurface, tracePracticeShot, usesScope, visibleAgentCodes, weaponFor, WEAPONS, weaponReadySeconds, weaponSupportsAimAssist, worldCast } from './match.mjs';
import { createRecorder, MAX_REPLAY_TEXT_LENGTH, parseReplay, replayDuration, sampleReplay, takeRecordedFramesJson, TRACER_SECONDS } from './replay.mjs';
import { createGaitTracker, groundBelow, KEY_WALK } from './anim-gait.mjs';
import { GLOVE_STYLES, gloveStyleId, onGlovePreviews, PAINT_LAYER_IDS, releaseGloveTextures } from './gloves.mjs';
import { GLOVE_SKINS, gloveLayerFor } from './glove-skins.mjs';
import { createGlovePicker } from './glove-picker.mjs';
import { applyWeaponLoadout, readPracticeSpawns, readSessionLoadouts, sessionKey, snapshotPracticeSpawns, snapshotWeaponLoadout } from './session-loadout.mjs';
import { aimWithRecoil, cameraRecoilPitch, cameraWithRecoil, createRecoil, shotWithRecoil, stepRecoil } from './recoil.mjs';
import { createFootsteps, createStepPlayer } from './step-sounds.mjs';
import { createTakeEventTap, takeEventRows } from './take-event-sources.mjs';
import { nameImpactSurfaces } from './impact-surfaces.mjs';
import { createShotLog, IMPACT_SECONDS, MAX_IMPACTS } from './shot-log.mjs';
import { createWorldSound, listenerFor, SOUND_GROUPS } from './world-sound.mjs';
import { createWorldCueReader } from './world-sound-cues.mjs';
import { breakEvent, breakImpacts } from './break-fx.mjs';
import { createRollingClip, createSampleStore } from './live-sample.mjs';
import { createLivePose, finishFramePose, setFrameCamera } from './frame-pose.mjs';
import { createLiveEye, createReviewEye } from './eye-exposure.mjs';
import { createLiveUtility, createThrowHold, utilityOnRadar } from './utility-live.mjs';
import { grenadeBuyIcon } from './grenade-buy-icons.mjs';
import { decoyShots, groundedBodies, takeTimeline } from './utility.mjs';
import { createFlickFollow, createFlickTravel, humanFlickAngles } from './aim-humanize.mjs';
import { createFrameLog } from './frame-log.mjs';
import { buildBenchmarkTour, createBenchmarkRunner } from './benchmark.mjs';
import { createMouseLook, equivalentSourceSensitivity, lockMouse, mouseTickWindow, sourceLookSensitivity } from './mouse-look.mjs';
import { createCrouchView, stepCrouchView } from './crouch-view.mjs';
import { createRenderer, createView, findWeaponClip } from './view.mjs';
import { sizedVideoBitrate, videoSize, VIDEO_SIZE_TARGETS, VIDEO_SPEEDS } from './video.mjs';
import { FADE_CHOICES, normalizeBlend } from './export-effects.mjs';
import { EXPORT_PRESET_FIELDS, EXPORT_PRESETS, matchExportPreset } from './export-presets.mjs';
import { backCueTimes, createBackPlayer } from './back-sound.mjs';
import { createCueSounds, cuesBetween, exportCueTimes, filmCueTimes, mixTakeAudio, takeSoundCues } from './take-audio.mjs';
import { captionAlpha, drawClipHud, keyBits, preloadNoticeIcons } from './clip-hud.mjs';
import { createHudSampler, hasHudLog, HOLD_BITS, holdsAt, hudAt, NO_BLOOM, SEES_ALL, SURFING } from './hud-log.mjs';
import { BULLET, createHudPictures, drawPlayerHud, EMBLEMS, hudRoom, KILL_PIP, playerHud, playerHudKey } from './player-hud.mjs';
import { takeCuesOf } from './look-cues.mjs';
import { sceneSettings } from './look-extra.mjs';
import { testLookShader } from './look-shader.mjs';
import { createLookTools } from './look-tools.mjs';
import { killClips, killFeedAt, killWindow, neighbourHighlight, takeKills } from './kill-feed.mjs';
import { createKillFeedView } from './kill-feed-view.mjs';
import { createBuyMenu } from './buy-menu.mjs';
import { decodeFinish, loadFinishLibrary, releaseFinishTextures } from './finish-library.mjs';
import { applyWeaponFinish } from './weapon-finish.mjs';
import { pairGunBodies } from './legacy-pov.mjs';
import { loadNoticeIcons } from './notice-icons.mjs';
import { createNameBook, noticeIconUrl, takeNameBook, weaponIconId } from './kill-notice.mjs';
import { scaleformEquipmentIconId, weaponBuyPrice, weaponKillReward } from './scaleform-hud.mjs';
import { createSettingsModel } from './settings-model.mjs';
import { migrateShading, NEUTRAL_SHADING, SHADING_SETTINGS, settingsFromShading, shadingFromSettings, WARM_SHADING, withShading } from './shading.mjs';
import { HUD_STYLES, hudLook, savedHudStyle } from './hud-style.mjs';
import { hasPlayers, lobbyMaps, hasValorantMaps, hudStyleFor, movementFor, offeredHudStyles, offerValorant } from './game-choices.mjs';
import { createHudEconomy, earn, setMoney, settleRound, spend, startEconomy } from './hud-economy.mjs';
import { createDevConsole } from './dev-console.mjs';
import { crosshairSpread, crosshairStyle, crosshairVisible, styleCrosshair } from './crosshair.mjs';
import { createCrosshairSettings } from './crosshair-settings.mjs';
import { altFireText, createGunplayOptions, createScopeResume, crosshairBloom, scopeFov, scopeMagnification, scopeOnlyAim, scopeSensitivity } from './gunplay.mjs';
import { createScoreboard, scoreboardModel } from './scoreboard-hud.mjs';
import { createRadar } from './radar-hud.mjs';
import { clearRadarSpotting, createRadarSpotting, noteRadarShot, radarShowsAll, spottedMask, stepRadarSpotting } from './radar-spotting.mjs';
import { isTypingTarget, keymap } from './editor-keys.mjs';
import { createEditorSettings } from './editor-settings.mjs';
import { createReplayEditor } from './replay-editor.mjs';
import { createCameraHost } from './camera-host.mjs';
import { createActorHost } from './actor-host.mjs';
import { botCount as takeBotCount } from './camera-subject.mjs';
import { createActorTools } from './actor-tools.mjs';
import { createLayerSession, layerSpot } from './layer-session.mjs';
import { createCueTools } from './cue-tools.mjs';
import { createCameraTools } from './camera-tools.mjs';
import { createVersionsPanel } from './versions-panel.mjs';
import { createSplitView } from './split-view.mjs';
import { createWorkspaceLayouts } from './workspace-layouts.mjs';
import { createRenderList, renderEach } from './render-list.mjs';
import { createShotTools } from './shot-tools.mjs';
import { cineStop, createReviewStop } from './review-playback.mjs';
import { placeTrimMark } from './take-edit.mjs';
import { loopSpan, rangeSpan, wrapLoop } from './film-marks.mjs';
import { createEditorShell } from './editor-shell.mjs';
import { createWorkspace } from './workspace.mjs';
import { createTimeTools } from './time-tools.mjs';
import { createFilmExport } from './film-export.mjs';
import { createExportPage, exportSummary } from './export-page.mjs';
import { EXPORT_RANGES, exportBand, exportSpan, normalizeExportMore, progressText } from './export-spec.mjs';
import { createMomentsPanel } from './moments-panel.mjs';
import { takeMovement } from './take-moments.mjs';
import { clipTime } from './moment-shots.mjs';
import { filmFromEdit } from './film-model.mjs';
import { createFilmClock } from './film-time.mjs';
import { retimeFilm } from './film-retime.mjs';
import { takeFilesOf } from './render-rows.mjs';
import { createPlayerPath } from './player-path.mjs';
import { pressTwice, removeKeptTake } from './take-discard.mjs';
import { autosaveName, createAutosaver, createTakeTextCache, parseAutosaveName } from './take-autosave.mjs';
import { createFrameScheduler, createGpuQueue, createTaskPost, validFrameRateLimit, validGpuQueue } from './frame-pacing.mjs';
import { createLiveResolution, validMinimumScale, validResolutionMode } from './dynamic-resolution.mjs';
import { setDecodeGate } from './map-textures.mjs';
import { canvasSide, DEFAULT_SAMPLES, validSamples } from './scene-target.mjs';
import { createTakeManager, readOnlyTakes } from './take-manager.mjs';
import { createTakePicture } from './take-picture.mjs';
import { DEFAULT_LOOK, lookForMotionBlur, normalizeLook } from './editor-look.mjs';
import { normalizeUserLooks } from './look-preset.mjs';
import { createReplayKnifeCache } from './replay-knife.mjs';
import { takeViewmodelPose } from './editor-viewmodel.mjs';
import { createViewmodelState, CS_VIEWMODEL_FOV, CS2_VIEWMODEL_X, csgoOffsetToMeters, DEFAULT_VIEWMODEL_MOTION, isCounterStrikeMap, metersToCsgoOffset, readCustomViewmodel, resetViewmodelState, sampleCsTurn, stepViewmodelState, VIEWMODEL_PRESETS } from './viewmodel-motion.mjs';
import {
  clearCheckpoints, createCheckpointStack, createRoutePlayback, createRouteStore,
  CROSSHAIR_PRESETS, deleteMovementRoute, exportMovementRoute, importMovementRoute,
  resolveCrosshairTeleport, routesForMap, saveCheckpoint, saveMovementRoute, selectedMovementRoute,
  startRoutePlayback, stepRoutePlayback, stopRoutePlayback,
  teleportToCheckpoint, undoLastTeleport,
} from './kz-tools.mjs';
import {
  createSpeedSparkline, drawSpeedSparkline, jumpBests, jumpRecord, parseJumpPbs, pushSpeedSparkline, resetSpeedSparkline,
} from './kz-telemetry.mjs';
import { cleanExportName, exportNameFor } from './export-name.cjs';
import { takeThrows } from './take-throws.mjs';
import { withCueLights } from './film-cues.mjs';
import { createCameraPlaces } from './camera-places.mjs';
import { markNames } from './mark-names.mjs';
import { stageThings } from './stage-gizmo.mjs';
import { createHintBar } from './hint-bar.mjs';
import { jumpShown, jumpText, takeJumps } from './take-jumps.mjs';
import { cancelJumpstat, createJumpstatTracker, jumpstatModeLabel, stepJumpstatTracker } from './kz-jumpstats.mjs';
import { createJumpstatOutput } from './jumpstat-output.mjs';
import { createSoundEngine } from './sfx.mjs';
import { calculateRoute, routeSolids } from './calculated-route.mjs';
import { cueRunboost, isOnRunboostTeammate, placeRunboostUnderPlayer, resetRunboostTeammate, runboostTeammatePose, stepRunboost } from './runboost.mjs';
import prepared from './prepared-catalog.cjs';
import { createFramePipeline, normalizeFrameSettings } from './frame-pipeline.mjs';
import { MAP_GROUPS, createMapBrowser, createMapHero, mapGroup, mapPictureUrl, mapSiteLetters, normalizeMapBrowserState } from './map-browser.mjs';
import { initUpdates } from './app-updates.mjs';
import { createSetupPanel } from './setup-panel.mjs';
import { createLoadingScreen, createProblemBox, mapProblem, missingPartsText, missingTakeMapText } from './map-loading.mjs';

const $ = id => document.getElementById(id);
const elements = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
setInfiniteAmmo(true);
const stage = elements.stage;
const inputKeys = new Set();
const inputPulses = new Set();
const nullingState = createNullingState();
const capturedMouseButtons = new Set();
const scenes = new Map();
const [haven] = prepared.maps;
const HAVEN_ID = haven.id;
// A weapon slot as the Valorant maps know it, whatever map is open.
const valorantWeapon = slot => weaponFor(haven, slot);
const availableMapIds = new Set();
const standardMaps = lobbyMaps(prepared.standardMaps);
const lobbyMapIds = new Set(standardMaps.map(row => row.id));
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
const footsteps = createFootsteps();
const stepSoundPlayer = createStepPlayer();
const stepInput = { dt: TICK, player: null, climbing: false, surfaces: null, walking: false, crouched: false, active: true, jumped: false,
  teleport: false };
// The steps, shots, deaths and grenades of the current tick, for a recording or the F10 clip.
const takeEvents = createTakeEventTap();
const flickFollow = createFlickFollow();
const flickTravel = createFlickTravel();
let flickTurn = null;
const sfx = createSoundEngine();
const thrownGrenades = [];
// What they do when they go off (utility-live.mjs), and how hard the held mouse buttons throw.
const utility = createLiveUtility({ record: takeEvents.emit });
const throwHold = createThrowHold();
let pinPulled = false;
// The grenades already at work when a take starts, for its first tick.
let openingRows = null;
const checkpointsByMap = new Map();
const routePlayback = createRoutePlayback();
const eventNames = { jump: 'Jump', bhop: 'Bunny Hop', jumpbug: 'Jumpbug', edgebug: 'Edgebug', edgejump: 'Edgejump' };
const MAX_TICKS_PER_FRAME = 4;
const PHYSICS_REVISION = 2;
const HUD_REVISION = 2;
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
  inspect: 'KeyF',
  noclip: 'KeyZ',
  pixelSurf: 'Mouse4',
  sensitivity: '0.25',
  renderScale: '1',
  upscaler: 'off',
  upscaleSharpness: 0.35,
  msaa: '4',
  dynamicResolution: 'off',
  dynamicResolutionMin: 0.7,
  worldDetail: DEFAULT_WORLD_DETAIL,
  motionBlur: 0,
  reviewMotionBlur: 0,
  mirageContrast: 1,
  mirageSaturation: 1.10,
  viewmodelFov: 68,
  viewmodelOffset: csgoOffsetToMeters(2.5, 0, -1.5),
  viewmodelMotion: [...DEFAULT_VIEWMODEL_MOTION],
  awpModel: 'hd',
  showFps: true,
  reducedDistance: true,
  practiceWeapon: 0,
  practicePrimary: 0,
  practiceSidearm: 1,
  physicsPreset: 'csgo-kz',
  lobbyMode: 'match',
  botSite: 'auto',
  agentCode: 'Wushu',
  leftHand: false,
  rollingClip: true,
  indFont: 'Verdana',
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
// Silhouettes exist for all 62 installed CS2 armory slots
// (assets/weapon-icons/<slot>.svg, one of the game files). Anything else keeps the kill-notice icon.
const ARMORY_SILHOUETTE_SLOTS = Object.freeze(new Set([
  0, 1, 12, ...Array.from({ length: 59 }, (_, offset) => 32 + offset),
]));
function armorySilhouetteUrl(slot) {
  return Number.isInteger(slot) && ARMORY_SILHOUETTE_SLOTS.has(slot)
    ? `assets/weapon-icons/${slot}.svg`
    : null;
}
let armoryCategory = 'all';
let armoryFocusedSlot = 0;
let armoryMenu = null;
let armoryLoadingSlot = null;
let armorySkinPickToken = 0;
let armorySkinCache = null;
let armoryFinishLibrary = null;
let armoryFinishLibraryPromise = null;
let armoryFinishesMissing = false;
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
let jumpPbs = {};
try { jumpPbs = parseJumpPbs(JSON.parse(localStorage.getItem('kz-jump-pbs') ?? '{}')); } catch { jumpPbs = {}; }
const speedSparkline = createSpeedSparkline(96);
const jumpstatTracker = createJumpstatTracker();
let kzCpCount = 0;
let kzTpCount = 0;
let kzPaused = false;
let devConsoleOpen = false;

const devConsole = createDevConsole({ log: $('dev-console-log'), actions: {
  saveCheckpoint: () => handleSaveCp(),
  loadCheckpoint: () => handleLoadCp(),
  previousCheckpoint: () => handleStepCp(-1),
  nextCheckpoint: () => handleStepCp(1),
  undoTeleport: () => handleUndoTp(),
  pause: () => handleToggleKzPause(),
  restart: () => handleKzRestart(),
  noclip: () => toggleConsoleNoclip(),
  rethrow: () => rethrowGrenade(),
  clearGrenades: () => { thrownGrenades.length = 0; utility.clear(simulated, { marks: true }); needsDraw = true; },
  crosshair: ([code]) => {
    if (!code) return crosshair.code('cs2');
    try { return crosshair.importCode(code); } catch (error) { return error.message; }
  },
  status: () => `map: ${map?.name ?? 'none'} | mode: ${jumpstatModeLabel(physicsPreset)} | tickrate: ${TICK_RATE} | cps: ${kzCpCount} | tps: ${kzTpCount}`,
} });

function refreshKzHud() {
  const hud = $('kz-cp-hud');
  if (!hud) return;
  const show = !atMenu && !reviewing && !overlay && mode === 'practice' && Boolean(map) && isSoloMap(map);
  hud.hidden = !show;
  if (!show) return;
  const stack = getCpStack();
  const hasCp = stack.entries.length > 0;
  const canPrev = stack.index > 0;
  const canNext = stack.index >= 0 && stack.index < stack.entries.length - 1;
  const canUndo = Boolean(stack.undo);
  const setItem = (id, text, isActive) => {
    const el = $(id);
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('is-active', Boolean(isActive));
  };
  setItem('kz-item-cp', `1. Checkpoint #${kzCpCount}`, true);
  setItem('kz-item-tp', `2. Teleport #${kzTpCount}`, hasCp);
  setItem('kz-item-prev', '3. Prev CP', canPrev);
  setItem('kz-item-next', '4. Next CP', canNext);
  setItem('kz-item-undo', '5. Undo TP', canUndo);
  setItem('kz-item-pause', kzPaused ? '6. Resume' : '6. Pause', true);
  setItem('kz-item-restart', '7. Restart', true);
}

function setDevConsoleOpen(open) {
  const panel = $('dev-console');
  if (!panel) return;
  const next = Boolean(open) && !atMenu && !reviewing;
  if (devConsoleOpen === next) return;
  devConsoleOpen = next;
  panel.hidden = !next;
  if (next) {
    inputKeys.clear();
    inputPulses.clear();
    unlock();
    devConsole.show();
    requestAnimationFrame(() => $('dev-console-input')?.focus());
  } else {
    $('dev-console-input')?.blur();
    if (!atMenu && !reviewing && !overlay) lock();
  }
}

// Pausing holds the player in the air on a movement map; elsewhere nothing would stop, so it is refused with a reason.
function handleToggleKzPause() {
  if (!map || !player || mode === 'match') return 'Pause works in Practice on movement maps.';
  if (!isSoloMap(map)) return `Pause works on movement maps (${map.name} has targets). Press Esc to stop the game.`;
  kzPaused = !kzPaused;
  if (kzPaused) {
    player.vx = player.vy = player.vz = 0;
    cancelJumpstat(jumpstatTracker);
  }
  refreshKzHud();
  devConsole.print(kzPaused ? '[KZ] Paused' : '[KZ] Resumed');
}

// No tick runs while the console is open, so the command toggles at once instead of leaving a key press for the next one.
function toggleConsoleNoclip() {
  if (!player || mode === 'match' || routePlayback.active || calculatedRun) return 'Noclip works in Practice, not during a match or a route.';
  const query = localMovementQuery(map);
  toggleNoclip(player, query ? routeSolids(player, query) : map.solids);
  crouchView = createCrouchView(player);
  previousPose = null;
  cancelJumpstat(jumpstatTracker);
  needsDraw = true;
  return `[KZ] Noclip ${player.noclipOrigin ? 'ON' : 'OFF'}`;
}

function handleKzRestart() {
  if (!map || !player || mode === 'match') return 'Restart works in Practice.';
  kzPaused = false;
  kzCpCount = 0;
  kzTpCount = 0;
  cancelJumpstat(jumpstatTracker, { resetSession: true, personalBests: jumpBests(jumpPbs, map.id) });
  clearCheckpoints(getCpStack());
  persistCheckpoints();
  resetPosition();
  devConsole.print('[KZ] Restarted');
  refreshCheckpointsUi();
  refreshKzHud();
}
const rollingClip = createRollingClip({ seconds: 15, tickRate: TICK_RATE });
// What the eye has got used to on a CS:GO map: in the running game, and for the cameras of the open take (eye-exposure.mjs).
const liveEye = createLiveEye();
const reviewEye = createReviewEye({ grid: () => map?.eyeGrid, take: () => replay, editor: () => replayEditor });
let rollingClipOn = stored.rollingClip ?? USER_DEFAULT_SETTINGS.rollingClip;
const tickSample = createSampleStore(1);
let runboostTeammate = null;
let routeDraft = { waypoints: [] };
let routeJob;
let calculatedRun;
let playedRoutePose;

let bindings = loadMovementBindings(stored, loadMovementBindings(USER_DEFAULT_SETTINGS));
const savedPhysicsPreset = MOVEMENT_PRESETS[stored.physicsPreset] ? stored.physicsPreset : USER_DEFAULT_SETTINGS.physicsPreset;
// The maps on this computer are not known yet: what belongs to a Valorant pack waits until one is found (syncGameChoices).
let physicsPreset = movementFor(savedPhysicsPreset, false);
// The saved Valorant movement while it cannot be used, or null. It is saved again as it was.
let restingPhysics = physicsPreset === savedPhysicsPreset ? null : { preset: savedPhysicsPreset, custom: { ...MOVEMENT_PRESETS[savedPhysicsPreset].physics, ...(stored.customPhysics ?? {}) } };
const customPhysics = { ...MOVEMENT_PRESETS[physicsPreset].physics, ...(restingPhysics ? {} : stored.customPhysics ?? {}) };
// Revision 2 (0.29.17) corrected stop speed, step height and the KZTimer speed rules against
// CS:GO and GOKZ; refresh those fields once while keeping the player's own slider choices.
if ((stored.physicsRevision ?? 1) < PHYSICS_REVISION) {
  const preset = MOVEMENT_PRESETS[physicsPreset].physics;
  for (const key of ['stopSpeed', 'stepHeight', 'perfSpeedCap', 'prestrafe', 'ladderScale']) customPhysics[key] = preset[key];
  if (physicsPreset === 'csgo-kz') customPhysics.maxHorizontalSpeed = preset.maxHorizontalSpeed;
}
customPhysics.jumpbugBoost = resolvePhysics(customPhysics).jumpbugBoost;
// The chosen HUD, and the one on screen: a Valorant one rests while no Valorant map is on this computer.
let chosenHudStyle = savedHudStyle(stored.hudStyle);
let hudStyle = hudStyleFor(chosenHudStyle, false);
if ((stored.hudRevision ?? 0) < HUD_REVISION && window.studio?.saveSettings) {
  // Builds before 0.29.18 put every profile without this mark on the CS:GO HUD once. The choice is kept now; the mark stays
  // for a profile that is also opened with one of those.
  window.studio.saveSettings({ hudRevision: HUD_REVISION });
}
let lobbyMode = ['practice', 'match'].includes(stored.lobbyMode) ? stored.lobbyMode : USER_DEFAULT_SETTINGS.lobbyMode;
let pistolRound = stored.pistolRound === true;
let botSite = ['auto', 'a', 'b', 'c', 'roam'].includes(stored.botSite) ? stored.botSite : USER_DEFAULT_SETTINGS.botSite;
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
let preferredMapId = standardMaps.some(row => row.id === stored.mapId) ? stored.mapId : 'local-mirage';
// The map picker's favourites, recently played maps and filters.
const mapBrowserState = normalizeMapBrowserState(stored.mapBrowser);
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

// The typed settings (settings-model.mjs): `prefs` is what the tick and the HUD read, and it follows the inputs' own events.
const settings = createSettingsModel({ stored: migrateShading(stored), control: $ });
settings.listen(document);
const prefs = settings.values;
const jumpstatOutput = createJumpstatOutput({ box: $('kz-chat'), print: devConsole.print, settings: prefs, chatOpen: () => !atMenu && !reviewing });

elements.sensitivity.value = stored.sensitivity ?? USER_DEFAULT_SETTINGS.sensitivity;
const sourceSensitivityControl = $('cs-sensitivity');
const validSourceSensitivity = value => Number.isFinite(value) && value >= 0.0001 && value <= 100;
let sourceSensitivity = validSourceSensitivity(stored.csSensitivity) ? stored.csSensitivity :
  equivalentSourceSensitivity(elements.sensitivity.valueAsNumber);
const sensitivitySlider = $('sensitivity-slider');
// Give the low end finer steps while keeping the full typed range available.
function syncSensitivity() {
  sourceSensitivityControl.value = sourceSensitivity.toFixed(4);
  sensitivitySlider.value = Math.round(1000 * ((sourceSensitivity - 0.0001) / 99.9999) ** 0.25);
  sensitivitySlider.setAttribute('aria-valuetext', sourceSensitivityControl.value);
}
syncSensitivity();
let mslKey = typeof stored.msl?.key === 'string' && /^[A-Za-z][A-Za-z0-9]{0,31}$/.test(stored.msl.key) ? stored.msl.key : null;
let mslToggled = false;
function syncJumpStatsControls() {
  const off = !$('js-enabled').checked;
  for (const field of ['chat', 'console', 'sound', 'failed', 'min']) $('js-' + field).disabled = off;
  $('js-pack').disabled = off || !$('js-sound').checked;
  $('js-detail').disabled = off || !$('js-chat').checked;
}
function syncMslControls() {
  const { enabled, mode, affectYaw, affectPitch } = prefs.msl;
  for (const field of ['mode', 'air-only', 'affect-yaw', 'affect-pitch']) $('msl-' + field).disabled = !enabled;
  for (const button of document.querySelectorAll('[data-msl-preset]')) button.disabled = !enabled;
  $('msl-bind').disabled = !enabled || mode === 'always';
  $('msl-yaw-limit').disabled = !enabled || !affectYaw;
  $('msl-pitch-limit').disabled = !enabled || !affectPitch;
  const { yawLimit, pitchLimit } = prefs.msl;
  $('msl-yaw-limit-val').textContent = `${yawLimit}°/s (${(yawLimit / TICK_RATE).toFixed(1)}°/t)`;
  $('msl-pitch-limit-val').textContent = pitchLimit === 0 ? '0°/s (locked)' : `${pitchLimit}°/s`;
  const mslBtn = $('msl-bind');
  if (mslBtn) {
    const capturing = binding?.action === 'msl';
    mslBtn.textContent = capturing ? '…' : (mslKey ? movementKeyLabel(mslKey) : 'Unbound');
    mslBtn.setAttribute('aria-pressed', String(capturing));
    mslBtn.title = mslKey ? 'Click to change MSL hotkey (Right-click or Backspace to clear)' : 'Click to bind a hotkey for Hold/Toggle MSL';
  }
}
function activeMslConfig(airborne = false) {
  const { msl } = prefs;
  if (!msl.enabled || (msl.airOnly && !airborne)) return null;
  if (msl.mode === 'hold' ? !mslKey || !inputKeys.has(mslKey) : msl.mode === 'toggle' && !mslToggled) return null;
  return msl;
}
$('js-min-val').textContent = $('js-min').value;
// The LJ bind's -forward (or -back, -moveleft, -moveright): after an edgejump the key counts as released until it is
// pressed again. `held` is whether it was still down, so a fresh press can be told from holding it.
let ejLatch = null;
$('render-scale').value = [...$('render-scale').options].some(option => option.value === stored.renderScale) ? stored.renderScale : USER_DEFAULT_SETTINGS.renderScale;
$('upscaler').value = ['off', 'fsr1', 'temporal'].includes(stored.upscaler) ? stored.upscaler : USER_DEFAULT_SETTINGS.upscaler;
$('upscale-sharpness').value = Number.isFinite(stored.upscaleSharpness) ? stored.upscaleSharpness : USER_DEFAULT_SETTINGS.upscaleSharpness;
$('msaa').value = String(validSamples(stored.msaa ?? USER_DEFAULT_SETTINGS.msaa));
$('dynamic-resolution').value = validResolutionMode(stored.dynamicResolution);
$('dynamic-resolution-min').value = String(validMinimumScale(stored.dynamicResolutionMin));
$('world-detail').value = normalizeWorldDetail(stored.worldDetail);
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
// The player's grade over the map's CS2 image, for play, the editor and exports alike. An open take that was edited keeps the
// one its edit was made with (`takeShading`); undefined means the take has none of its own.
let liveShading = shadingFromSettings(prefs);
let takeShading;
// The shading the open take was saved with, so the editor can take it off and put it back.
let savedTakeShading = null;
const shownShading = () => reviewing && takeShading !== undefined ? takeShading : liveShading;
function applyCsgoHudAppearance() {
  const root = $('csgo-hud');
  if (!root) return;
  root.style.setProperty('--sf-hud-color', prefs.csgoHudColor);
  root.style.setProperty('--sf-bg-alpha', String(prefs.csgoHudAlpha));
  $('csgo-hud-alpha-val').textContent = `${Math.round(prefs.csgoHudAlpha * 100)}%`;
}
applyCsgoHudAppearance();
$('show-fps').checked = stored.showFps ?? USER_DEFAULT_SETTINGS.showFps;
$('fps-limit').value = String(validFrameRateLimit(stored.fpsLimit));
// Preserve explicit choices, including an unlimited render queue.
$('latency-mode').value = String(validGpuQueue(stored.latencyMode ?? 2));
$('reduced-distance').checked = stored.reducedDistance ?? USER_DEFAULT_SETTINGS.reducedDistance;
$('left-hand').checked = stored.leftHand ?? USER_DEFAULT_SETTINGS.leftHand;
$('rolling-clip').checked = rollingClipOn;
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
onGlovePreviews(() => { needsDraw = true; });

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
applyIndicatorFont(stored.indFont ?? USER_DEFAULT_SETTINGS.indFont);
for (const [id, value] of [['video-fps', stored.videoFps],
  ['camera', stored.reviewCamera], ['rate', stored.reviewRate], ['video-resolution', stored.videoResolution],
  ['video-aspect', stored.videoAspect], ['video-quality', stored.videoQuality], ['video-speed', stored.videoSpeed],
  ['video-blend', stored.videoBlend], ['video-shutter', stored.videoShutter], ['video-fade-in', stored.videoFadeIn],
  ['video-fade-out', stored.videoFadeOut], ['video-supersample', stored.videoSupersample]]) {
  if ([...$(id).options].some(option => option.value === value)) $(id).value = value;
}
if ($('camera').value === 'path') $('camera').value = 'pov';
$('video-player-hud').checked = stored.videoPlayerHud === true;
$('video-holds').checked = stored.videoHolds === true;
$('video-speedo').checked = stored.videoSpeedo === true;
$('video-crosshair').checked = stored.videoCrosshair === true;
$('video-killfeed').checked = stored.videoKillFeed === true;
$('video-quick-save').checked = stored.videoQuickSave === true;
$('video-audio').checked = stored.videoAudio !== false;
$('video-weapon').checked = stored.videoHideViewmodel !== true;
let editorLook = normalizeLook(stored.editorLook ?? DEFAULT_LOOK);
// Looks saved by name in the editor (look-preset.mjs).
let userLooks = normalizeUserLooks(stored.userLooks);
let replayEditor;
let editorShell;
let lookTools;
// The editor's guides, camera monitor, clean playback and menus (workspace.mjs).
let workspace;
// The export page's own settings (export-spec.mjs) and its controls (export-page.mjs).
let exportMore = normalizeExportMore(stored.exportMore);
let exportPage;
// Movement keys held this tick, recorded into takes for the players' movement and the jump marks.
let tickKeys = 0;
// The movement binds held in the last tick (HOLD_BITS).
let tickHolds = 0;
const appliedLooks = new WeakMap();
// Puts the editor's look on a view. Depth of field takes over the view's world pass and would switch the camera motion blur
// off without a word, so while blur is on the look goes without it (see lookForMotionBlur). With effect keyframes the look is the
// one keyed for `time`; `sync` puts the playhead's look on the editor's sliders as well.
function applyLook(view, blur, time, sync = false) {
  const edited = reviewing ? (Number.isFinite(time) ? replayEditor.lookAt(time, { sync }) : replayEditor.look) : DEFAULT_LOOK;
  const cues = reviewing && Number.isFinite(time) ? replayEditor.film.cues : undefined;
  const look = lookForMotionBlur(withShading(cues ? withCueLights(edited, cues, takeAt(time)) : edited, shownShading()), blur);
  if (appliedLooks.get(view) === look) return;
  view.setLook(look);
  appliedLooks.set(view, look);
}
// The engine's frame pipeline (frame-pipeline.mjs), which owns the target every frame is drawn into: anti-aliasing, dynamic
// resolution, upscaling (FSR 1 or temporal), supersampled exports and the World page's screen-space atmosphere. One pipeline
// serves every map's view.
let framePipeline;
// Frames to keep drawing after a change while the temporal upscaler is on, so a paused frame settles to its clean image.
const TEMPORAL_SETTLE_FRAMES = 12;
let frameSettle = 0;
const upscalerMode = () => $('upscaler').value;
/**
 * Puts the frame settings on a view: the live upscaler and dynamic resolution (`resolution`, a share of 1), or an export's
 * supersampling (`supersample` > 0).
 */
function applyFrame(view, supersample = 0, resolution = 1) {
  framePipeline ??= createFramePipeline();
  const samples = Number($('msaa').value);
  const settings = supersample > 0
    // Exports render at their exact size; supersampling draws larger and filters down. No temporal history between frames.
    // They keep their anti-aliasing when it is turned down for play.
    ? { mode: 'off', scale: supersample, sharpness: 0, samples: Math.max(DEFAULT_SAMPLES, samples) }
    : { mode: upscalerMode(), scale: upscalerMode() === 'off' ? 1 : Number($('render-scale').value),
      sharpness: $('upscale-sharpness').valueAsNumber, samples, resolution };
  view.setFrame?.(framePipeline, normalizeFrameSettings(settings));
}
const takeCues = new WeakMap();
// The weapon and step sounds a take implies, computed once per take and map.
function soundCuesFor(take) {
  // With what the film's actors and cues do in it.
  take = actorHost?.scene.take(take) ?? take;
  const surfaces = map?.surfaces ?? null;
  let row = takeCues.get(take);
  if (!row || row.surfaces !== surfaces) takeCues.set(take, row = { surfaces, cues: takeSoundCues(take, { surfaces, world: worldCueOptions }) });
  return row.cues;
}
// Everything in the world that makes a sound (world-sound.mjs), heard from the camera. Live play reads the tick's take
// events, review and export the take's.
const worldCueOptions = { weapon: slot => weaponFor(map, slot), walls: () => map?.wallSurfaces ?? null };
const liveWorldCues = createWorldCueReader({ ...worldCueOptions, live: true });
const worldSound = createWorldSound({ steps: stepSoundPlayer, sfx, weapon: slot => weaponFor(map, slot), cast: () => map && worldCast(map) });
const soundListener = {};
// Decoded when a map opens: what the first firefight needs. Everything else loads the first time it is heard.
const LIKELY_SOUNDS = ['Weapon_AK47.Single', 'Concrete.BulletImpact', 'SolidMetal.BulletImpact', 'Wood_Plank.BulletImpact', 'BulletBy.Supersonic.Crack',
  'Player.DamageBodyArmor.AttackerFeedback', 'Player.DamageHeadShotArmor.Onlooker', 'Player.DeathHeadShotArmor.Onlooker', 'Player.DeathHeadShot.Onlooker',
  'Player.DeathBodyArmor.AttackerFeedback', 'Player.Death'];
const cueSounds = createCueSounds({ sfx, steps: stepSoundPlayer, weapon: slot => weaponFor(map, slot), world: worldSound,
  stepsOn: () => prefs.stepSounds, stepVolume: () => prefs.sfxEnabled ? prefs.sfxVolume * prefs.soundSteps : 0 });
const backSounds = createBackPlayer({ play: (row, now) => cueSounds.playBack(row, now), stop: () => worldSound.stopBack() });
// The volume settings, for the player's own gun and for the world. A group's volume is a share of the main one.
function applySoundSettings() {
  sfx.setConfig({ enabled: prefs.sfxEnabled, volume: prefs.sfxVolume * prefs.soundWeapons });
  worldSound.setConfig({ enabled: prefs.sfxEnabled, volume: prefs.sfxVolume, steps: prefs.stepSounds, spatial: prefs.soundSpace, slow: prefs.soundSlow,
    groups: { weapons: prefs.soundWeapons, steps: prefs.soundSteps, impacts: prefs.soundImpacts, utility: prefs.soundUtility, ui: prefs.soundUi } });
}
function showSoundVolumes() {
  $('sfx-volume-val').textContent = `${Math.round(prefs.sfxVolume * 100)}%`;
  for (const group of SOUND_GROUPS) $(`sound-${group}-val`).textContent = `${Math.round($(`sound-${group}`).valueAsNumber * 100)}%`;
}
showHudStyle();
$('lobby-mode').value = lobbyMode;
$('lobby-round').value = pistolRound ? 'pistol' : 'full';
$('runboost-dynamic').checked = stored.runboostDynamic === true;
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
  viewmodelFov = Math.round(Math.max(46, Math.min(CS_VIEWMODEL_FOV.max, value)));
  viewmodelFovControl.min = cs2ViewmodelControls ? CS_VIEWMODEL_FOV.min : Math.min(CS_VIEWMODEL_FOV.min, viewmodelFov);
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
// Custom framing (presetpos 0) uses the saved FOV and offsets directly.
const viewmodelResponse = {
  viewmodelPresetpos: 0,
  viewmodelShiftLeftAmt: stored.viewmodelShiftLeftAmt ?? 0.5,
  viewmodelShiftRightAmt: stored.viewmodelShiftRightAmt ?? 0.25,
  viewmodelRecoil: stored.viewmodelRecoil ?? 1,
};
const viewmodelState = createViewmodelState();
const sway = viewmodelState.sway;
const livePose = createLivePose();
// What the last tick started from (livePose.remember), or null after a cut.
let previousPose = null;
let motionBlurCut = true;
let lastReviewDrawTime = null;
// A Counter-Strike map has its own weapons and never uses the Valorant ones, also when its pack holds no gun at all.
const mapExclusiveArmory = (course = map) => isCounterStrikeMap(course) || Boolean(course?.weapons?.size);
const withoutGuns = course => isCounterStrikeMap(course) && !course.weapons?.size && !course.nativeArmory?.entries.size;
// Without any gun files the two a player starts with can still be held and fired. Nothing is drawn for them.
const STARTING_GUNS = Object.freeze([0, 1]);
const weaponAvailable = (slot, course = map) => withoutGuns(course) ? STARTING_GUNS.includes(slot)
  : mapExclusiveArmory(course) ? Boolean(course.weapons?.has(slot)) : localWeapons.has(slot);

applySoundSettings();
window.__strafeAudio = () => sfx.getLoadedAudioStats();
// Read-only perf hook for automated FPS work: the live renderer, scene and rolling frame log.
window.__strafePerf = () => {
  const view = map && viewFor(map);
  const assets = map && {
    weapons: [...(map.weapons?.keys() ?? [])], teamModels: [...(map.teamModels?.keys() ?? [])],
    sleeves: [...(map.teamModels?.values() ?? [])].map(model => model.sleeves?.children.length ?? 0),
    gloveLayers: [...(map.gloveLayers?.keys() ?? [])], ctHands: Boolean(map.ctHands),
  };
  // The shared models: who uses what, and their bytes (native-assets.mjs).
  const ledger = nativeAssets.stats();
  // Bot navigation state, for checks that bots leave spawn and reach their site.
  const bots = match?.bots.map(bot => ({ id: bot.id, team: bot.team, alive: bot.alive, role: bot.role,
    x: +bot.x.toFixed(2), y: +bot.y.toFixed(2), z: +bot.z.toFixed(2), stuck: bot.stuckTicks, path: bot.path?.length ?? 0,
    spot: bot.siteSpot && [+bot.siteSpot.x.toFixed(1), +bot.siteSpot.z.toFixed(1)], arrived: bot.siteArrived, fails: bot.replanFailCount,
    next: bot.path?.[0] && [+bot.path[0].x.toFixed(2), +bot.path[0].z.toFixed(2)], last: bot.path?.length ? [+bot.path.at(-1).x.toFixed(1), +bot.path.at(-1).z.toFixed(1)] : null,
    patrol: bot.patrolGoal && [+bot.patrolGoal.x.toFixed(1), +bot.patrolGoal.z.toFixed(1)], planAt: bot.planAt }));
  return { renderer, scene: view?.scene, camera: view?.camera, frustum: view?.frustum, raycast: view?.raycast?.bind(view), scenes: view?.debugScenes?.(), frameLog, map: map?.name, eyeGrid: map?.eyeGrid, liveEye: liveEye.value, assets, ledger,
    // Dev: what the idle lobby does when the computer is short of memory.
    releaseIdleAssets: () => nativeAssets.releaseIdle(),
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
      // Reading the lazy solids getter builds every collision box just to measure it.
      const entriesOf = object => Object.keys(object).filter(key => key !== 'solids').map(key => [key, object[key]]);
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
          for (const key in value) { if (key === 'solids') continue; try { stack.push(value[key]); } catch { /* getter */ } }
        }
        return Math.round(bytes / 1048576);
      };
      const out = {};
      const roots = [['match', match], ['map', map], ['scenes', scenes], ['maps', maps], ['localWeapons', localWeapons],
        ['localPlayers', localPlayers], ['stockWeapons', stockWeapons], ['skinLoads', skinLoads], ['weaponFinishes', weaponFinishes],
        ['checkpoints', checkpointsByMap], ['sharedPlayerData', sharedPlayerData], ['replayHands', replayHands]];
      for (const [name, root] of roots) {
        if (!root || typeof root !== 'object') continue;
        const entries = root instanceof Map ? [...root.entries()].map(([key, value]) => [String(key).slice(0, 40), value]) : entriesOf(root);
        for (const [key, value] of entries) {
          if (root instanceof Map && value && typeof value === 'object' && !ArrayBuffer.isView(value)) {
            for (const [inner, part] of entriesOf(value)) {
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
    // The offscreen map sweep renders from sampled positions and moves a
    // separate player through the live collision grid without changing a round.
    mapSweep: () => ({
      course: map, nav: match?.nav, sites: bombSites(map),
      movementQuery: localMovementQuery(map),
      createPlayer, stepPlayer, standingPosition, movement: mirageMovement(0),
      render: pose => view.draw(renderer, finishFramePose({ ...pose }, 'thumbnail', frameSettings()), 'pov', 0),
    }),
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
    // Dev: draw a map frame with grenade events on it, as the editor would (picture and cost checks of utility-fx.mjs).
    drawUtility: (pose, rows, seconds, { mode = 'free', kind = 'review', motionBlur = 0, cut = true, ...more } = {}) => {
      const settings = { ...frameSettings(motionBlur), utility: rows && { timeline: takeTimeline(rows, TICK_RATE), quality: prefs.smokeQuality, ...more } };
      return view.draw(renderer, finishFramePose({ ...pose }, kind, settings, { time: seconds, cut }), mode, seconds);
    },
    // Dev: what is sounding, and what recent shots left behind (tools/smoke/impact-fx.mjs).
    worldSound: () => worldSound.stats(),
    worldTraces: () => ({ impacts: recentImpacts, shots: recentShots.rows }),
    utility: () => ({ live: utility, now: simulated, thrown: thrownGrenades, ready: () => view.utilityReady(renderer) }),
    setPlayerLook: (yaw, pitch = 0) => { if (player) { player.yaw = yaw; player.pitch = pitch; } return Boolean(player); },
    // Dev: tilt the view (aim checks).
    pitch: value => { if (player) { player.pitch = value; needsDraw = true; } },
    // Dev: draw live frames at this share of the resolution, or as the settings say (picture checks).
    holdResolution: scale => { liveResolution.hold(scale); needsDraw = true; },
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
const savedRecordings = new WeakSet();
const savingRecordings = new Map();
let popupTimer;
// Recent takes: the take under review is kept on disk with its edit whenever either changes (take-autosave.mjs).
const takeAutosave = createAutosaver(async (name, text) => {
  if (!window.studio?.autosaveTake) return;
  await window.studio.autosaveTake(name, text);
  if (name === takeAutosaveName) takePicture.want(name, { replace: true });
}, { onError: error => tell(`Could not keep a copy of this take: ${error?.message ?? error}`) });
const takeText = createTakeTextCache({ framesJson: takeRecordedFramesJson });
let takeAutosaveName = null;
// The take's picture in the take menu, copied from a frame that is drawn anyway (runFrame) while the editor stands still.
const takePicture = createTakePicture({ save: window.studio?.saveTakePicture });
const pictureFits = () => reviewing && !playing && !busy && !videoJob && !layer && !replayEditor.dragging;
// The take under review was just recorded and never saved: it can be discarded.
let freshTake = false;
let takeEditRevision = 0;
let takeAutosaveQuick = '';
let takeAutosaveSignature = '';
let recorder = null;
let moveRecorder = null;
let recordedTicks = 0;
let moveRecordedTicks = 0;
let reviewing = false;
let playing = false;
// Where a segment preview or Play Cine from the playhead ends (review-playback.mjs).
const reviewStop = createReviewStop();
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
const scopeResume = createScopeResume();
const gunplayOptions = createGunplayOptions(prefs, index => (map && viewFor(map))?.botHitboxes?.(index) ?? null);
let attackBeforeSwitch = false;
let reload = false;
let inspectRequested = false;
let weapon;
let binding = null;
let videoJob = null;
let busy = false;
let restoringLibrary = true;
let startupError = '';
// A map that is missing or did not load, with what to do about it (mapProblem); null when there is nothing to say.
let lobbyIssue = null;
let toastUntil = 0;
// What to say once the message on screen is gone, such as after the line that opens a round.
let toastNext = null;
let shotAt = -Infinity;
let secondaryShot = false;
const recentTracers = [];
// The same shots, kept longer for their casings and smoke.
const recentShots = createShotLog();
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
let lastEbChatAt = -Infinity;
let lastJbHitAt = -Infinity;
let lastEjHitAt = -Infinity;
let lastPxHitAt = -Infinity;
let takeoffSpeed = 0;
let takeoffAt = -Infinity;
let wasGroundedInd = true;
let activeSettingsPage = 'session';
const tacticalHud = createTacticalHud($('csgo-hud'));
const feedRoot = $('val-killfeed');
const killFeedView = createKillFeedView(feedRoot);
// Counter-Strike's pictures and typeface are read from this computer's game files. Without them the HUD draws its own.
const noticeIconsReady = loadNoticeIcons().then(found => {
  document.documentElement.classList.toggle('plain-hud', !found);
  return preloadNoticeIcons();
});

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
  for (const id of ['status', 'live-status']) $(id).textContent = message;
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
// Render-only: whether the held grenade is being cooked and for how long (the pin-pull clip plays once, then holds).
let cookStartedAt = -1;
function grenadeCookPose(ld, renderTime) {
  const cooking = Boolean(ld && ld.cookingSlot === ld.weapon);
  if (!cooking) { cookStartedAt = -1; return { cooking: false }; }
  if (cookStartedAt < 0) cookStartedAt = renderTime;
  return { cooking: true, cookAge: renderTime - cookStartedAt };
}

function gameplayPose() {
  return cameraWithRecoil(basePose(), recoil);
}
const zoomSensitivity = () => scopeSensitivity((match ?? practiceLoadout).weapon, scopeLevel, prefs.csZoomSensitivity);
// Whether right click attacks or changes the gun: knives, the R8's fanned shot, burst fire, silencers and lobbed grenades.
function hasSecondaryFire() {
  const loadout = match ?? practiceLoadout;
  const { secondary, altToggle, category } = weaponFor(loadout, weapon ?? loadout.weapon);
  return Boolean(secondary || altToggle || category === 'Grenade');
}
const lookSensitivity = counterStrike => counterStrike ? sourceLookSensitivity(sourceSensitivity) : elements.sensitivity.valueAsNumber;
const smoothLook = counterStrike => counterStrike ? prefs.csMouseSmoothing : prefs.mouseSmoothing;
function clock(seconds) {
  const cs = Math.floor(Math.max(seconds, 0) * 100 + 1e-6);
  return `${String(Math.floor(cs / 6000)).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}
function settingsSnapshot() {
  const saved = settings.saved();
  return {
    uiVersion: 3,
    ...bindings,
    ...saved,
    msl: { ...saved.msl, key: mslKey },
    sensitivity: elements.sensitivity.value,
    csSensitivity: sourceSensitivity,
    renderScale: $('render-scale').value,
    upscaler: $('upscaler').value,
    upscaleSharpness: $('upscale-sharpness').valueAsNumber,
    msaa: $('msaa').value,
    dynamicResolution: $('dynamic-resolution').value,
    dynamicResolutionMin: Number($('dynamic-resolution-min').value),
    worldDetail: $('world-detail').value,
    motionBlur: motionBlurControl.valueAsNumber,
    reviewMotionBlur: motionBlurControl.valueAsNumber,
    reviewBotEsp: reviewBotEspControl.checked,
    mirageContrast: mirageContrastControl.valueAsNumber / 100,
    mirageSaturation: mirageSaturationControl.valueAsNumber / 100,
    viewmodelFov,
    viewmodelOffset,
    viewmodelMotion,
    awpModel: awpModelMode(),
    ...viewmodelResponse,
    ...(customViewmodelPreset && { customViewmodelPreset }),
    showFps: $('show-fps').checked,
    fpsLimit: validFrameRateLimit($('fps-limit').value),
    latencyMode: validGpuQueue($('latency-mode').value),
    reducedDistance: $('reduced-distance').checked,
    practiceWeapon,
    practicePrimary,
    practiceSidearm,
    physicsPreset: restingPhysics?.preset ?? physicsPreset,
    physicsRevision: PHYSICS_REVISION,
    customPhysics: restingPhysics?.custom ?? customPhysics,
    hudStyle: chosenHudStyle,
    hudRevision: HUD_REVISION,
    lobbyMode,
    lobbyTeam: $('lobby-team').value,
    practiceSpawns,
    ...(!window.studio?.saveSessionLoadouts && { sessionLoadouts }),
    botSite,
    pistolRound,
    runboostDynamic: $('runboost-dynamic').checked,
    crosshair: crosshair.config,
    agentCode: selectedAgentCode,
    selectedKnifeSkin: savedSkins.get(FIREFLY_SLOT) ?? null,
    weaponSkins: Object.fromEntries(savedSkins),
    weaponFinishes: Object.fromEntries(savedFinishes),
    csKnifeSlot,
    mapId: preferredMapId,
    mapBrowser: mapBrowserState,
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
    videoPlayerHud: $('video-player-hud').checked,
    videoHolds: $('video-holds').checked,
    videoSpeedo: $('video-speedo').checked,
    videoCrosshair: $('video-crosshair').checked,
    videoKillFeed: $('video-killfeed').checked,
    videoQuickSave: $('video-quick-save').checked,
    videoAudio: $('video-audio').checked,
    videoHideViewmodel: !$('video-weapon').checked,
    exportMore,
    editorLook,
    userLooks,
    reviewCamera: elements.camera.value,
    reviewRate: elements.rate.value,
    leftHand: $('left-hand').checked,
    rollingClip: rollingClipOn,
    indFont: $('ind-font').value,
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
  renderer = createRenderer(elements.arena, Math.min(2, window.devicePixelRatio || 1));
  renderer.info.autoReset = false;
  // Map bitmaps are closed after upload, so a restored context has nothing to re-upload them from.
  // Reload the window so the map decodes again instead of drawing black surfaces.
  // A GPU reset (a driver timeout, often with another game on the GPU) loses the context. When the restore will need a
  // reload, the recording in progress and the editor's latest edit are kept under Recent takes first.
  const restoreNeedsReload = () => nativeAssets.textures.sourcesReleased || [...scenes.values()].some(view => view.textureSourcesReleased?.());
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

async function applyGloveSettings() {
  const course = map;
  if (!course) return;
  // The gloves' own model is read the first time they are chosen, before the hands change.
  await ensureGloveLayers(course.nativeArmory?.definition);
  if (map !== course) return;
  const view = viewFor(course);
  view?.setGloveStyles?.(gloveStylesForView());
  needsDraw = true;
  // New gloves bring their own arm textures and programs: prepare them now, not on the next frame of play.
  if (course.nativeArmory) await view?.warmHotbar(renderer, [...course.weapons.keys()], course.team);
  trimNativeMapWeapons();
}

function missingStartupAssets() {
  const missing = standardMaps.some(row => availableMapIds.has(row.id)) ? [] : ['prepared map'];
  if (standardMaps.some(row => row.external && row.id === $('map-choice').value && availableMapIds.has(row.id))) return missing;
  for (const slot of requiredSlots) if (!localWeapons.has(slot)) missing.push(`${valorantWeapon(slot).name} model`);
  return missing;
}

// The crosshair on the picture and its settings. Sizes from a Counter-Strike code scale with the picture's height.
const crosshair = createCrosshairSettings({ control: $, stored: stored.crosshair, presets: CROSSHAIR_PRESETS, fallback: stored.crosshair ? 'cyan' : 'cs-classic',
  stageHeight: () => stage.clientHeight || window.innerHeight,
  onChange: () => { showCrosshair(); saveSettings(); } });
function showCrosshair(spread = 0) {
  styleCrosshair(elements.crosshair, crosshair.config, { spread, stageHeight: stageHeight || window.innerHeight, pixelRatio: window.devicePixelRatio || 1 });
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
  $('aim-shortcut').textContent = bindingKeys(bindings.aimToggle).map(movementKeyLabel).join(' / ') || 'Unbound';
  for (const field of ['strength', 'fov', 'target', 'magnet', 'wallbang']) $('aim-assist-' + field).disabled = !current.enabled;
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
const ownPlayerName = () => prefs.fakePlayerName.trim() || 'Player';
function liveVictimName(botId) {
  const own = ownPlayerName();
  if (liveNames.own !== own) { liveNames.book = createNameBook(liveNames.seed, [own]); liveNames.own = own; }
  return liveNames.book(Number.isInteger(botId) && botId >= 0 ? botId : 0);
}
const replayVictimName = bot => takeNameBook(replay, ownPlayerName())(bot);
const killFeedTeam = () => (map?.team === 'ct' || map?.team === 't' ? map.team : $('lobby-team').value === 'ct' ? 'ct' : 't');
const replayKillFeedTeam = () => (replay?.team === 'ct' || replay?.team === 't' ? replay.team : killFeedTeam());
// The weapon of a death notice: its icon, and its name for when there is none.
const noticeWeapon = slot => ({ weapon: weaponIconId(weaponFor(map, slot)?.name), weaponName: weaponBaseName(slot) });
let testKillCount = 0;

function triggerHitmarker(headshot = false) {
  hitmarkerUntil = simulated + (headshot ? 0.19 : 0.13);
  hitmarkerHeadshot = Boolean(headshot);
}

// A death notice for the live HUD. `local` is 'killer' when the player made the kill, 'victim' when they died.
function pushKillfeed({ killerName, killerTeam, victimName, victimTeam, weapon, weaponName, local = 'killer', headshot = false,
  penetrate = false, noscope = false, inAir = false }) {
  killFeedView.push({ killer: { name: killerName, team: killerTeam }, victim: { name: victimName, team: victimTeam },
    weapon, weaponName, headshot, penetrate, noscope, inAir, local }, simulated);
  if (local !== 'killer') return;
  fakeKillStreak = Math.min(5, fakeKillStreak + 1);
  killBannerUntil = simulated + 1.7;
  killBannerPopUntil = simulated + 0.16;
  killBannerHeadshot = Boolean(headshot);
  killBannerStreak = fakeKillStreak;
}

function clearRoundNotices() {
  killFeedView.clear();
  fakeKillStreak = 0;
  killBannerUntil = killBannerPopUntil = -Infinity;
  killBannerStreak = 0;
  killBannerHeadshot = false;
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
    victimTeam: team === 'ct' ? 't' : 'ct', ...noticeWeapon(slot), headshot: true, noscope: scopeOnlyAim(slot) && !loadout?.scoped });
  // Only the counter's flash: nobody died, so nothing is earned.
  showMoneyChange(weaponKillReward(weaponFor(loadout, slot)));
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
  const view = createView(scene, course, { localWeapons, localPlayers, gloveStyles: gloveStylesForView(),
    onWeaponsUploaded: course.sharedNativeAssets ? releaseNativeTextureSources : undefined,
    // A paused take that waits for the pictures of smoke and fire has nothing else that draws it again.
    onPicturesLoaded: () => { needsDraw = true; } });
  if (course.id === 'local-mirage') applyMirageVideoGrade(view);
  scenes.set(course.id, view);
  maps.set(course.id, course);
}

function evictMap(id) {
  const view = scenes.get(id);
  if (!view) return false;
  const course = maps.get(id);
  view.dispose();
  if (!course?.sharedNativeAssets) sfx.releaseMapWeaponAudio(course?.weaponAudio);
  scenes.delete(id);
  maps.delete(id);
  // Its weapons, agents and gloves stay cached for the next map while there is room.
  nativeAssets.dropMap(id);
  return true;
}

// Keep only active sessions. A selected CS card needs its thumbnail, not a live scene.
function releaseUnusedMaps(loadingId) {
  const menuMap = atMenu ? chosenMap() : null;
  const menuKeep = menuMap && !menuMap.external ? menuMap.id : undefined;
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

function prepareMap(definition, { manifest, model, ...layers }, worldDetail = 'original') {
  const collisionCache = localLibrary?.getCollision && localLibrary?.putCollision
    ? { get: id => localLibrary.getCollision(id), put: record => localLibrary.putCollision(record) }
    : undefined;
  return prepareLocalMap(definition, manifest, model, layers, renderer.extensions.has('WEBGL_multi_draw'), { collisionCache, blockEncoder: mapBlockEncoder(), renderer, worldDetail });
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
  if (entry.slot === FIREFLY_SLOT) asset.displayName = entry.kind === 'director' ? entry.filename : valorantWeapon(FIREFLY_SLOT).name;
  return asset;
}

// A weapon goes by the name its map's own game gives it (weaponFor), also when its files are missing.
const weaponName = slot => map?.weapons?.get(slot)?.displayName ?? map?.nativeArmory?.entries.get(slot) ??
  (isCounterStrikeMap(map) ? null : localWeapons.get(slot)?.displayName) ?? weaponFor(map, slot).name;
const weaponBaseName = slot => map?.weapons?.get(slot)?.displayName ?? weaponFor(map, slot)?.name ?? 'Weapon';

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
  if (isCounterStrikeMap(map)) return map.weapons?.get(slot) ?? null;
  return localWeapons.get(slot) ?? map?.weapons?.get(slot) ?? null;
}

function refreshWeaponFinishView(asset) {
  // The view clones a loaded weapon rig. After materials change, drop that clone so the next
  // frame rebuilds it from the patched (or restored) asset instead of drawing the old materials.
  if (asset && map) viewFor(map)?.releaseWeaponAsset?.(asset);
}

// A finish only fits the body it was drawn for: the gun CS:GO had, or the one CS2 made.
function showFinishBody(asset, finish) {
  asset.firstPerson?.setPainted?.(!finish.oldModel);
  asset.setPainted?.(!finish.oldModel);
}

function restoreWeaponFinish(slot) {
  const entry = weaponFinishHandles.get(slot);
  if (!entry) return 0;
  weaponFinishHandles.delete(slot);
  try {
    const restored = entry.handle.restore();
    const keepPainted = slot === AWP_SLOT && !customAwpAsset && awpModelMode() === 'hd';
    entry.asset.firstPerson?.setPainted?.(keepPainted);
    entry.asset.setPainted?.(true);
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
/** Every armory slot a take draws: the weapons held, the bots' pistols, the grenades thrown and those already on the ground. */
const takeArmoryCache = new WeakMap();
function takeArmorySlots(take = replay) {
  if (!take?.frames) return [];
  if (!takeArmoryCache.has(take)) {
    const slots = new Set();
    for (const frame of take.frames) {
      slots.add(frame.weapon);
      if (Number.isInteger(frame.botWeapon)) slots.add(frame.botWeapon);
      for (const grenade of frame.thrownGrenades ?? []) slots.add(grenade.slot);
    }
    // With the map's surfaces, as the sound cues ask for them next: working out an old take's events twice is slow.
    for (const { kind, slot } of takeTimeline(takeEventRows(take, map?.surfaces), take.tickRate).effects) if (kind === 'smoke' || kind === 'decoy') slots.add(slot);
    takeArmoryCache.set(take, [...slots]);
  }
  return takeArmoryCache.get(take);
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
    if (slot === AWP_SLOT && !customAwpAsset && asset?.firstPerson?.setPainted) {
      asset.firstPerson.setPainted(awpModelMode() === 'hd');
    }
    return false;
  }
  if (current?.asset === asset && current.finish === finish) return true;
  if (current) restoreWeaponFinish(slot);
  try {
    const handle = applyWeaponFinish(asset, finish);
    weaponFinishHandles.set(slot, { asset, finish, handle });
    if (handle.applied) {
      showFinishBody(asset, finish);
      refreshWeaponFinishView(asset);
    }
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
function releaseSpareFinishTextures(spareBytes) {
  actorHost?.trimPaints();
  const finishes = [...weaponFinishes.values(), ...takeFinishTextures.values(), ...actorHost?.paints() ?? [], ...[...weaponFinishHandles.values()].map(entry => entry.finish)];
  releaseFinishTextures(finishes.filter(Boolean).flatMap(finish => [finish.colorTexture, finish.normalTexture]), spareBytes);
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
  setupPanel.attachBuy(armoryMenu.more);
  return armoryMenu;
}

function loadArmoryFinishLibrary() {
  if (!map?.nativeArmory) return Promise.resolve(null);
  if (armoryFinishLibrary) return Promise.resolve(armoryFinishLibrary);
  armoryFinishLibraryPromise ??= (async () => {
    // The player's game files hold the swatches under assets/finishes; a checkout can also serve the generated
    // build/finishes workspace. Either can provide kits.json/manifest.json. Without them there are no finishes.
    for (const relative of ['assets/finishes/', 'build/finishes/']) {
      try {
        const library = await loadFinishLibrary({ weaponsDir: new URL(relative, document.baseURI).href });
        if (library?.finishCount) {
          armoryFinishLibrary = library;
          return library;
        }
      } catch { /* The sandbox route may not serve the finish workspace yet. */ }
    }
    armoryFinishesMissing = true;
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
    // The picker gets the 256 px preview alongside the 96 px swatch; each falls back to the
    // other (then the decoded colour map) when a kit predates one of the images.
    swatchUrl: armorySwatchUrl(finish.swatchUrl ?? finish.previewUrl ?? finish.colorUrl),
    previewUrl: armorySwatchUrl(finish.previewUrl ?? finish.swatchUrl ?? finish.colorUrl),
    colorUrl: finish.colorUrl ?? null,
    normalUrl: finish.normalUrl ?? null,
    kind: 'finish',
  }));
}

function armoryStockSkinName(slot) {
  return map?.weapons?.get(slot)?.displayName ?? (isCounterStrikeMap(map) ? null : stockWeapons.get(slot)?.displayName) ??
    `Standard ${weaponBaseName(slot)}`;
}

function armorySkinFinishes(slot) {
  const melee = slot === FIREFLY_SLOT;
  const stockSkin = melee && stockWeapons.has(slot) ? skinsByKey.get(stockKnifeKey()) : null;
  const finishes = [];
  if (!melee || stockWeapons.has(slot) || map?.weapons?.has(slot)) {
    const iconUrl = map?.nativeArmory ? armorySilhouetteUrl(slot) ?? undefined : undefined;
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
        previewUrl: skin.previewUrl ?? null,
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
  weaponReadyAt = slot === FIREFLY_SLOT ? simulated + weaponReadySeconds(slot, loadout) : simulated;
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
  flickTravel.cancel();
  flickTurn = null;
  resetViewmodelState(viewmodelState, player?.grounded ?? true);
  previousPose = null;
  scopeLevel = 0;
  scopeResume.clear();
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
  if (devActive || document.pointerLockElement === elements.arena) return;
  pointerRequest = lockMouse(elements.arena, prefs.rawMouse).catch(() => {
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
    !routePlayback.active && !benchmarkRunner && map?.matchSpawns?.[1]?.length === 5 && canShowSide(map);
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
    arena.breaksNothing = true; // the paused round's windows are not the benchmark's to shoot out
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
    effects: [recentTracers, recentShots.rows, recentImpacts, thrownGrenades].map(array => [array, array.splice(0)]) };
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
  if (devConsoleOpen) return false;
  if ((benchmarkRunner || devActive) && !atMenu && !reviewing && !overlay) return true;
  return !atMenu && !reviewing && !overlay &&
    document.pointerLockElement === elements.arena && document.hasFocus();
}
// Images of weapons that load during play are decoded gently (map-textures.mjs).
setDecodeGate(active);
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

const valorantInstalled = () => hasValorantMaps(standardMaps, availableMapIds);
// Which of the menus' choices there are follows the maps on this computer. Run again whenever maps were found.
function syncGameChoices() {
  const valorant = valorantInstalled();
  offerValorant(document, valorant, (kind, value) => kind === 'vmPreset' ? pressViewmodelPreset(value) : applyPhysicsPreset(value));
  $('clean-rec-row').hidden = !valorant;
  hudStyle = hudStyleFor(chosenHudStyle, valorant);
  showHudStyle();
  if (valorant && restingPhysics) {
    physicsPreset = restingPhysics.preset;
    Object.assign(customPhysics, restingPhysics.custom);
    restingPhysics = null;
    $('air-accel').value = customPhysics.airAcceleration;
    $('max-speed').value = Math.round(customPhysics.maxHorizontalSpeed * SOURCE_UNITS_PER_METER);
    $('gravity-scale').value = customPhysics.gravity;
    $('jumpbug-boost').value = customPhysics.jumpbugBoost;
  }
  syncPhysicsReadouts();
}

function applyHudStyle(next) {
  if (!HUD_STYLES.includes(next)) return;
  chosenHudStyle = next;
  hudStyle = hudStyleFor(next, valorantInstalled());
  showHudStyle();
  saveSettings();
  refresh();
}
function showHudStyle() {
  $('hud-style').value = $('lobby-hud-style').value = hudStyle;
}

function applyPhysicsPreset(presetId) {
  const preset = MOVEMENT_PRESETS[presetId];
  if (!preset) return;
  physicsPreset = presetId;
  restingPhysics = null;
  Object.assign(customPhysics, preset.physics);
  settings.set('autoHop', preset.autoHop);
  $('air-accel').value = customPhysics.airAcceleration;
  $('max-speed').value = Math.round(customPhysics.maxHorizontalSpeed * SOURCE_UNITS_PER_METER);
  $('gravity-scale').value = customPhysics.gravity;
  $('jumpbug-boost').value = customPhysics.jumpbugBoost;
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

function mapVoidFloor(course) {
  let lowest = course?.spawn?.y ?? 0;
  for (const cp of course?.checkpoints ?? []) {
    if (Number.isFinite(cp?.y) && cp.y < lowest) lowest = cp.y;
  }
  for (const p of course?.traversal?.portals ?? []) {
    if (Number.isFinite(p?.destination?.[1]) && p.destination[1] < lowest) lowest = p.destination[1];
  }
  return lowest - 45;
}

const isSoloMap = target => Boolean(standardMaps.find(row => row.id === (target?.id ?? target))?.solo);

function startSession(course, requestedMode = lobbyMode) {
  const solo = isSoloMap(course);
  course = selectCourseTeam(course, solo ? 'ct' : $('lobby-team').value);
  resetRouteDraft();
  resetSpeedSparkline(speedSparkline);
  cancelJumpstat(jumpstatTracker);
  ejLatch = null;
  kzCpCount = 0;
  kzTpCount = 0;
  kzPaused = false;
  setDevConsoleOpen(false);
  jumpstatOutput.clear();
  devConsole.print(`Map loaded: ${course.name} (${solo ? 'Solo LJ/KZ' : requestedMode})`);
  runboostTeammate = null;
  course.mapProps?.reset();
  atMenu = false;
  reviewing = playing = false;
  worldSound.stop();
  pendingTake = null;
  mode = !solo && requestedMode === 'match' && course.matchSpawns && canShowSide(course) ? 'match' : 'practice';
  overlay = 'settings';
  simulated = 0;
  lastEbHitAt = lastEbChatAt = lastJbHitAt = lastEjHitAt = lastPxHitAt = takeoffAt = -Infinity;
  cancelJumpstat(jumpstatTracker, { resetSession: true, personalBests: jumpBests(jumpPbs, course.id) });
  wasGroundedInd = true;
  clearRoundNotices();
  stopRoutePlayback(routePlayback);
  tell();
  startEconomy(economy, { practiceMoney: prefs.fakeMoney });
  selectMap(course);
  tellMissingParts(course);
}

function goMenu() {
  if (busy) return;
  if (layer) return finishLayer();
  stopBenchmark();
  if (recorder) endRecording();
  if (pendingTake && !savedRecordings.has(pendingTake)) {
    const saving = savingRecordings.get(pendingTake);
    if (saving) {
      busy = true;
      refresh();
      void saving.promise.then(saved => {
        busy = false;
        if (saved) goMenu();
        else refresh();
      });
    } else tell('Open the take to save it, or discard it before leaving.');
    return;
  }
  void closeTakeAutosave();
  if (moveRecorder) stopMoveRecorder(false);
  stopRoutePlayback(routePlayback);
  resetRouteDraft();
  runboostTeammate = null;
  if (map) {
    const def = standardMaps.find(row => row.id === map.id);
    if (def) {
      // Back on the map just left (also after a take opened from a file), so the tab, title and Play agree.
      if (availableStandardMaps().some(row => row.id === def.id)) $('map-choice').value = def.id;
    }
  }
  atMenu = true;
  reviewing = playing = false;
  worldSound.stop();
  kzPaused = false;
  setDevConsoleOpen(false);
  jumpstatOutput.clear();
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
  armoryPrimedFor = null;
  releaseUnusedMaps();
  for (const owner of ['loadout', 'take', 'armory']) nativeAssets.hold(owner);
  rollingClip.release();
  framePipeline?.release();
  monitorPipeline?.release();
  nativeAssets.releaseIdle();
  nativeAssets.startIdle();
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
  if (isSoloMap(map) || (match && match.health <= 0)) return;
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
  void loadArmoryFinishLibrary().then(() => {
    if (overlay === 'buy') renderArmory();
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
  if (isSoloMap(map)) {
    // Solo LJ/KZ map: no bots, no full buy — knife + USP-S only.
    loadout.pistolRound = true;
    const pistol = map.weapons?.has(USP_SLOT) ? USP_SLOT : (map.weapons?.has(1) ? 1 : practiceSidearm);
    applyWeaponLoadout(loadout, {
      primaryWeapon: pistol, sidearmWeapon: pistol, weapon: loadout.meleeWeapon,
    }, weaponAvailable);
    return loadout;
  }
  const saved = sessionLoadouts[sessionKey(map, 'practice')];
  const primary = map.weapons?.has(0) ? 0 : practicePrimary;
  applyWeaponLoadout(loadout, saved ?? {
    primaryWeapon: primary, sidearmWeapon: defaultSidearm(practiceSidearm),
    weapon: map.weapons?.size ? primary : practiceWeapon,
  }, weaponAvailable);
  if (canShowSide(map)) for (const { x, y, z, yaw, scanBaseYaw } of placed) placePracticeBot(loadout, { x, y, z, yaw: scanBaseYaw ?? yaw });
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
  rollingClip.clear();
  // A recording cuts here instead of gliding to the new place.
  pendingResetTeleport = true;
  kzPaused = false;
  cancelJumpstat(jumpstatTracker);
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
  player.surfBoost = false;
  crouchView = createCrouchView(player);
  resetViewmodelState(viewmodelState, player.grounded);
  previousPose = null;
  needsDraw = true;
}

function selectMap(course, waypoint = course.checkpoints.find(point => point.id === preferredCheckpoints[course.id]) ?? course.checkpoints[0], placed) {
  motionBlurCut = true;
  rollingClip.clear();
  footsteps.reset();
  if (course !== map || mode !== 'practice') {
    resetRouteDraft();
    runboostTeammate = null;
  }
  map = course;
  releaseUnusedMaps();
  checkpoint = waypoint;
  if (mode === 'match' && !(map.matchSpawns && canShowSide(map))) mode = 'practice';
  player = spawnPlayer(mode === 'match' ? map.spawn : checkpoint);
  crouchView = createCrouchView(player);
  resetViewmodelState(viewmodelState, player.grounded);
  previousPose = null;
  stopRoutePlayback(routePlayback);
  practiceLoadout = mode === 'practice' ? restorePracticeLoadout(placed) : null;
  if (mode === 'match') map.mapProps?.reset(); // a match starts with everything whole, and its bots' ways are built on that
  match = mode === 'match' ? createMatch(map, { includeAllies: false,
    targetSite: botSite, meleeWeapon: csKnifeSlot, pistolRound,
    seed: (Math.random() * 4294967296) >>> 0 }) : null;
  forgetSpotted();
  if (match) startEconomy(economy, { match, pistolRound });
  if (match && !match.pistolRound) restoreMatchWeapons();
  const activeLoadout = match ?? practiceLoadout;
  prepareNativeHotbar(activeLoadout);
  primeArmory();
  void sfx.setMapWeaponAudio(map.weaponAudio ?? []);
  worldSound.stop();
  liveWorldCues.reset();
  worldSound.warm(LIKELY_SOUNDS);
  if (!map.weaponAudio?.length) {
    for (const slot of new Set([activeLoadout.weapon, activeLoadout.primaryWeapon, activeLoadout.sidearmWeapon, FIREFLY_SLOT])) {
      void sfx.preloadWeapon(weaponFor(activeLoadout, slot));
    }
  }
  void ensureDirectorPlayerModels();
  shotAt = reloadAt = -Infinity;
  secondaryShot = false;
  scopeLevel = 0;
  scopeResume.clear();
  deathAt = Infinity;
  recentTracers.length = 0;
  recentShots.clear();
  recentImpacts.length = 0;
  thrownGrenades.length = 0;
  utility.clear(simulated, { marks: true });
  equipAt = simulated;
  weaponReadyAt = simulated + weaponReadySeconds((match ?? practiceLoadout).weapon, match ?? practiceLoadout);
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

// The film's clock (film-time.mjs). `time`, the marks and the keys are film seconds; the take is asked through takeAt.
const filmSeconds = () => !replay ? 0 : replayEditor?.duration ?? replayDuration(replay);
const takeAt = seconds => replayEditor.clock.takeAt(seconds);
// The replay editor, its stills and its exports all sample the take the same way.
const SMOOTH = Object.freeze({ smooth: true });
// The marks belong to the film; these two are what the rest of the app reads.
function syncMarks() {
  const { start, end } = rangeSpan(replayEditor.film.range, filmSeconds());
  const moved = start !== trimIn || end !== trimOut;
  trimIn = start;
  trimOut = end;
  return moved;
}

/** The part of the open film an export covers, by the range chosen on the export page (or another one). */
function currentExportSpan(range = exportMore.range) {
  return exportSpan(range, { ...replayEditor?.film, duration: replay && replayEditor ? replayEditor.duration : 0 });
}
/** The camera a render goes through: the camera path is filmed through its own, also while you are flying yourself. */
function filmedCamera() {
  return exportMore.range === 'path' && elements.camera.value === 'free' ? 'path' : elements.camera.value;
}
function updateTimeline() {
  noteTakeEdit();
  const duration = filmSeconds();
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
  $('trim-range').style.left = `${inPct}%`;
  $('trim-range').style.width = `${Math.max(0, outPct - inPct)}%`;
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
}
/**
 * What a render would cover, in the ruler and the status bar; everything outside it is darkened. Usually that is what the marks say.
 * It hangs on the camera keys, the loop and the export settings too, so every edit and every setting comes by here.
 */
function showRenderRange() {
  const duration = filmSeconds(), hasTake = reviewing && duration > 0;
  const inPct = hasTake ? Math.max(0, Math.min(100, (trimIn / duration) * 100)) : 0;
  const outPct = hasTake ? Math.max(inPct, Math.min(100, (trimOut / duration) * 100)) : 100;
  const span = hasTake ? currentExportSpan() : null;
  const band = span && exportBand(exportMore.range, span, { open: Boolean(editorShell?.showing('exportForm')), speed: Number($('video-speed').value) || 1 });
  const cutIn = band ? 100 * band.start / duration : inPct, cutOut = band ? 100 * band.end / duration : outPct;
  const bandNode = $('export-band');
  bandNode.hidden = !band;
  $('trim-track').classList.toggle('is-elsewhere', Boolean(band) && exportMore.range !== 'marks');
  if (band) {
    bandNode.style.left = `${cutIn}%`;
    bandNode.style.width = `${Math.max(0, cutOut - cutIn)}%`;
    bandNode.dataset.range = exportMore.range;
    // The words stay inside the timeline when the band is at one end of it.
    bandNode.dataset.at = (cutIn + cutOut) / 2 < 12 ? 'start' : (cutIn + cutOut) / 2 > 88 ? 'end' : 'middle';
    if (bandNode.firstElementChild.textContent !== band.label) bandNode.firstElementChild.textContent = band.label;
  }
  $('trim-cut-in').style.width = `${cutIn}%`;
  $('trim-cut-out').style.left = `${cutOut}%`;
  $('trim-cut-out').style.width = `${Math.max(0, 100 - cutOut)}%`;
  const elsewhere = band && exportMore.range !== 'marks';
  const trimLabel = elsewhere ? `Renders ${EXPORT_RANGES[exportMore.range].toLowerCase()}: ${clock(band.start)} → ${clock(band.end)}` : hasTake ? `In ${clock(trimIn)} → Out ${clock(trimOut)}` : 'Open a take first.';
  const trimSelected = hasTake ? ` (${lengthClock(Math.max(0, elsewhere ? band.end - band.start : trimOut - trimIn))}${elsewhere ? '' : ' selected'})` : '';
  if ($('trim-label').textContent !== trimLabel + trimSelected) {
    $('trim-label').replaceChildren(trimLabel, ...(trimSelected
      ? [Object.assign(document.createElement('span'), { className: 'ed-selected', textContent: trimSelected })] : []));
  }
  editorShell?.update({ time, duration, trimIn, trimOut, playing, hasTake });
}

function availableStandardMaps(game = null) {
  return standardMaps.filter(row => availableMapIds.has(row.id) &&
    (game === null || (game === 'cs2' ? Boolean(row.external) : !row.external)));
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
  if (withoutGuns(map)) return [...STARTING_GUNS];
  return (mapExclusiveArmory() ? [...new Set([...map.weapons.keys(), ...(map.nativeArmory?.entries.keys() ?? [])])] : [...localWeapons.keys()]).sort((a, b) => a - b);
}

function armoryWeaponTitle(loadout, index, exclusive) {
  if (exclusive) return weaponName(index);
  return index === FIREFLY_SLOT ? 'Melee' : weaponFor(loadout, index)?.name ?? weaponName(index);
}

function armoryWeaponEntry(loadout, index, exclusive) {
  const item = weaponFor(loadout, index);
  const equippedKnife = Boolean(item?.melee) && index === loadout.meleeWeapon;
  const silhouette = exclusive && map?.nativeArmory ? armorySilhouetteUrl(index) : null;
  return {
    slot: index,
    name: armoryWeaponTitle(loadout, index, exclusive),
    fallbackIcon: silhouette ?? undefined,
    icon: grenadeBuyIcon(index) ?? silhouette ?? noticeIconUrl(noticeWeapon(index).weapon) ?? undefined,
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
  setupPanel.closeBuy();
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
  if (exclusive && !course.weapons.has(index) && !withoutGuns(course)) {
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
    weaponReadyAt = animateEquip ? simulated + weaponReadySeconds(index, loadout) : simulated;
    inspectAt = -Infinity;
    scopeLevel = 0;
    recoil = createRecoil(loadout.weapon);
    sfx.equip(weaponFor(loadout, loadout.weapon), loadout.weapon);
    const price = weaponBuyPrice(item);
    showMoneyChange(spend(economy, price));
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
    // Stay on the held weapon when the category shows it; otherwise focus the equipped knife
    // rather than the first row so the selected row matches the real melee slot.
    const equippedKnife = filtered.includes(loadout.meleeWeapon) &&
      Boolean(weaponFor(loadout, loadout.meleeWeapon)?.melee);
    armoryFocusedSlot = filtered.includes(loadout.weapon)
      ? loadout.weapon
      : equippedKnife
        ? loadout.meleeWeapon
        : filtered[0] ?? armoryFocusedSlot;
  }

  let skins = null;
  if (filtered.includes(armoryFocusedSlot)) {
    const finishes = armoryFinishList(armoryFocusedSlot);
    const busy = Boolean(map?.nativeArmory) && !armoryFinishLibrary && !armoryFinishesMissing;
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
  setupPanel.updateBuy(map.id);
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
  if (!settingsOpen && !$('lobby-settings').open && binding) {
    binding = null;
    $('binding-status').textContent = 'Select a binding to change it.';
  }
  const screenClass = atMenu ? 'screen-menu' : reviewing ? 'screen-review' : 'screen-live';
  const inEditor = reviewing;
  if (inEditor && !document.body.classList.contains('screen-review')) editorShell?.collapse();
  document.body.className = `${screenClass} hud-${hudStyle}`;
  const dockRight = $('left-hand').checked;
  elements.pause.classList.toggle('dock-right', dockRight);
  elements.buy.classList.toggle('dock-right', dockRight);
  const hideRec = hudStyle === 'valorant' && prefs.cleanRecHud;
  $('val-hud').hidden = atMenu || reviewing || hudStyle !== 'valorant' || isCounterStrikeMap(map);
  $('csgo-hud').hidden = atMenu || reviewing || hudStyle !== 'csgo';
  elements['stage-map'].textContent = map?.name ?? '';
  elements['stage-mode'].textContent = reviewing
    ? 'Replay'
    : mode === 'match'
      ? (map?.team ? `1v5 vs ${map.team === 't' ? 'CT' : 'T'}` : match?.activeSite ? `1v5 bots · ${match.activeSite.name}` : '1v5 bots')
      : 'Practice';
  $('pause-heading').textContent = map?.name ?? '';
  elements.pause.hidden = !settingsOpen;
  elements.buy.hidden = atMenu || reviewing || overlay !== 'buy';
  elements.engage.disabled = busy || reviewing;
  elements['rec-live'].hidden = (!recorder && !moveRecorder) || (hideRec && Boolean(recorder) && !moveRecorder);
  $('rec-label').textContent = recorder ? 'REC' : 'ROUTE';
  const hasTake = Boolean(pendingTake) && !recorder && !reviewing && !atMenu;
  const savedRecording = savedRecordings.has(pendingTake);
  const savingRecording = savingRecordings.has(pendingTake);
  const showTakePopup = hasTake && !moveRecorder && (!savedRecording || popupTimer != null);
  $('open-last-take').hidden = !hasTake;
  $('open-last-take').disabled = busy;
  const takePopup = $('take-popup');
  takePopup.hidden = !showTakePopup;
  takePopup.classList.toggle('interactive', showTakePopup && !active());
  if (showTakePopup) {
    $('take-popup-title').textContent = savedRecording ? 'Recording saved' : savingRecording ? 'Saving recording…' : 'Recording not saved';
    $('take-popup-dismiss').hidden = !savedRecording;
    $('take-popup-discard').hidden = savedRecording || savingRecording;
    $('take-popup-duration').textContent = clock(replayDuration(pendingTake));
    $('take-popup-open').disabled = busy;
    $('take-popup-discard').disabled = busy;
  }
  elements.record.disabled = busy || reviewing || atMenu;
  elements.record.textContent = layer ? 'Finish actor (F9)' : recorder ? 'End recording (F9)' : 'Record (F9)';
  $('discard-rec').hidden = !recorder || reviewing || atMenu;
  $('discard-rec').disabled = busy;
  $('return-menu').textContent = layer ? 'Finish and return to the editor' : recorder ? 'End game and save' : 'End game';
  for (const id of ['seek', 'play', 'camera', 'rate', 'mark-in', 'mark-out', 'live', 'video-still',
    'ed-to-in', 'ed-to-out', 'ed-step-back', 'ed-step-fwd',
    'video', 'review-save', 'take-discard', 'review-motion-blur', 'review-bot-esp', 'take-shading']) $(id).disabled = !available;
  $('trim-kills').disabled = !available || !(takeKills(replay).length || takeMovement(replay).length);
  $('trim-cine').disabled = !available;
  replayEditor?.refreshEnabled();
  refreshVideoSummary();
  $('review-menu').disabled = $('return-menu').disabled = busy;
  const lobbyChoice = chosenMap();
  refreshLobby(lobbyChoice);
  for (const pill of document.querySelectorAll('[data-lobby-mode]')) {
    pill.setAttribute('aria-pressed', String(pill.dataset.lobbyMode === lobbyMode));
    pill.disabled = busy || restoringLibrary;
  }
  for (const pill of document.querySelectorAll('[data-lobby-team]')) {
    pill.setAttribute('aria-pressed', String(pill.dataset.lobbyTeam === $('lobby-team').value));
    pill.disabled = busy || restoringLibrary;
  }
  const lobbySolo = Boolean(lobbyChoice.solo);
  if ($('lobby-mode-row')) $('lobby-mode-row').hidden = lobbySolo;
  // KZ maps start at the spawn or straight in the long jump room.
  $('lobby-start-row').hidden = !lobbySolo;
  if (lobbySolo) $('lobby-start').value = preferredCheckpoints[lobbyChoice.id] === 'lj-room' ? 'lj-room' : 'spawn';
  $('lobby-team-row').hidden = lobbySolo || !(lobbyChoice.external || maps.get(lobbyChoice.id)?.teamSpawns);
  if ($('lobby-hint-buy')) $('lobby-hint-buy').hidden = lobbySolo;
  const noAgents = !$('lobby-agent').options.length;
  $('lobby-agent').closest('.lobby-row').hidden = noAgents || Boolean(lobbyChoice.external);
  const usesMapGloves = atMenu ? chosenMap().external : map?.teamModels;
  $('agent-hands-row').hidden = $('buy-agent-hands').hidden = noAgents || Boolean(usesMapGloves);
  $('mirage-video-grade').hidden = (atMenu ? chosenMap().id : map?.id) !== 'local-mirage';
  const usesCs2Viewmodel = isCounterStrikeMap(atMenu ? chosenMap() : map);
  $('cs-gloves-group').hidden = !usesCs2Viewmodel;
  if (cs2ViewmodelControls !== usesCs2Viewmodel) {
    cs2ViewmodelControls = usesCs2Viewmodel;
    setViewmodelFov(viewmodelFov);
    refreshViewmodelFov();
    syncViewmodelOffsetControls();
  }
  $('lobby-team').disabled = busy || restoringLibrary;
  $('map-choice').disabled = busy || restoringLibrary;
  $('lobby-open-take').disabled = busy || restoringLibrary;
  $('lobby-takes').disabled = busy || restoringLibrary;
  $('run-benchmark').disabled = !canBenchmark();
  $('save-fps-log').disabled = busy || !frameLog.latest();
  const liveSolo = isSoloMap(map);
  elements.practice.disabled = busy || reviewing || Boolean(layer);
  elements.match.hidden = liveSolo;
  const enemies = !map || canShowSide(map);
  elements.match.disabled = liveSolo || elements.practice.disabled || !map?.matchSpawns || !enemies;
  $('no-players').hidden = enemies || liveSolo;
  elements.practice.setAttribute('aria-pressed', String(mode === 'practice'));
  elements.match.setAttribute('aria-pressed', String(mode === 'match'));
  $('lobby-mode').value = lobbyMode;
  elements.reset.disabled = busy || reviewing;
  elements.reset.textContent = layer ? 'Start again (Enter)' : mode === 'match' ? 'Restart round (Enter)' : 'Reset';
  elements.routes.hidden = mode === 'match';
  $('practice-bots').hidden = mode !== 'practice' || liveSolo;
  const botCount = practiceLoadout?.bots.length ?? 0;
  $('bot-count').textContent = `${botCount} / ${MAX_PRACTICE_BOTS}`;
  $('place-bot').disabled = liveSolo || !practiceLoadout || practiceLoadout.health <= 0 || botCount >= MAX_PRACTICE_BOTS || !enemies;
  $('clear-bots').disabled = !botCount;
  $('respawn-targets').disabled = !practiceLoadout?.bots.some(bot => !bot.alive);
  elements.checkpoints.disabled = busy || reviewing || Boolean(recorder);
  refreshBotList();
  elements['settings-buy'].hidden = liveSolo;
  elements['settings-buy'].disabled = liveSolo || !map || Boolean(match && match.health <= 0);
  refreshKzHud();
  if (overlay === 'buy') renderArmory();
  elements.checkpoints.replaceChildren(...(map?.checkpoints ?? []).map(point => new Option(point.name, point.id)));
  elements.checkpoints.value = checkpoint?.id ?? '';
  elements['route-info'].textContent = checkpoint?.description ?? '';
  refreshLiveMapChoices();
  $('live-map-switch').disabled = busy || reviewing || Boolean(recorder);
  if (map) $('live-map-switch').value = map.id;
  elements['sensitivity-value'].textContent = Number(elements.sensitivity.value).toFixed(2);
  const counterStrike = isCounterStrikeMap(map);
  $('sensitivity-row').hidden = $('mouse-smoothing-row').hidden = counterStrike;
  $('cs-sensitivity-row').hidden = !counterStrike && !$('lobby-settings').open;
  $('cs-mouse-smoothing-row').hidden = !counterStrike;
  showSoundVolumes();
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
  crosshair.sync();
  showCrosshair();
  syncAimAssistControls();
  syncBotSiteControls();
  syncMslControls();
  syncJumpStatsControls();
  refreshCheckpointsUi();
  refreshRoutesUi();
  refreshRouteCalculator();
  updateTimeline();
  syncBuyFocus();
}

// Opens a take straight in the editor. What cannot be opened says so before anything on screen is left behind.
function openReplay(take, { saved = false, edit: savedEdit = take.edit } = {}) {
  if (replayDuration(take) <= 0) throw new Error('The take needs at least two frames.');
  const targetMap = maps.get(take.mapId);
  if (!targetMap) throw new Error(missingTakeMapText(`Load map "${take.mapId}"`, prepared.maps));
  layer = null;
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
  stopRoutePlayback(routePlayback);
  routeJob?.abort();
  calculatedRun = null;
  unlock();
  playing = false;
  reviewStop.clear();
  time = 0;
  const edit = replayEditor.loadTake(savedEdit, editorLook);
  takeShading = edit ? edit.shading ?? null : undefined;
  savedTakeShading = takeShading ?? null;
  $('take-shading-row').hidden = !savedTakeShading;
  $('take-shading').checked = Boolean(savedTakeShading);
  void syncTakeFinishTextures();
  syncMarks();
  time = trimIn;
  map = take.team ? selectCourseTeam(targetMap, take.team) : targetMap;
  if (targetMap.nativeArmory) {
    const missingWeapons = takeArmorySlots(take)
      .filter(slot => targetMap.nativeArmory.entries.has(slot) && !targetMap.weapons.has(slot));
    if (missingWeapons.length) {
      busy = true;
      void Promise.allSettled(missingWeapons.map(slot => ensureNativeMapWeapon(targetMap, slot))).then(() => {
        busy = false;
        trimNativeMapWeapons();
        // The guns have their own names now.
        if (reviewing && replay === take) { placeTakeMarks(); momentsPanel.refresh(); }
        refresh();
      });
    }
  } else void ensureFullArmory(true);
  void ensureDirectorPlayerModels(take);
  void sfx.setMapWeaponAudio(targetMap.weaponAudio ?? []);
  worldSound.stop();
  void cueSounds.load(soundCuesFor(take));
  releaseUnusedMaps();
  checkpoint = map.checkpoints.find(point => point.id === take.checkpointId) ?? map.checkpoints[0];
  placeTakeMarks();
  momentsPanel.refresh(); // first drawn as the edit loaded, before this map gave the guns their names
  replayEditor.refreshKeys();
  replayEditor.refreshLookKeys();
  takeAutosaveName = autosaveName(take, replayDuration(take));
  takeAutosaveQuick = `${takeEditRevision}|${trimIn}|${trimOut}`;
  takeAutosaveSignature = JSON.stringify(currentEdit());
  freshTake = !saved;
  $('take-discard').hidden = saved;
  // A new recording is kept at once; a take opened from a file only once it is edited.
  if (!saved) { scheduleTakeAutosave(); settleKeys(); }
  takePicture.want(takeAutosaveName);
  resized = needsDraw = true;
  refresh();
  elements.play.focus();
}

/** The hands are still playing when a clip opens the editor: its keys wait until the playing stops, or they would edit the film. */
function settleKeys() {
  let until = performance.now() + 700;
  const wait = event => {
    if (performance.now() > until) { window.removeEventListener('keydown', wait, true); return; }
    if (event.code === 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    until = performance.now() + 400;
  };
  window.addEventListener('keydown', wait, true);
}

// The take's highlights and kills on the timeline and in the outliner, where the film shows them. The seek bar and the marks span
// the whole film, even when the edit saved an out mark.
function placeTakeMarks() {
  const { clock: filmClock, duration } = replayEditor;
  elements.seek.max = String(duration);
  const kills = takeKills(replay);
  const events = markerLimit(replay.events);
  const placed = (seconds, className, title) => {
    const at = filmClock.filmAt(seconds);
    if (at === null) return [];
    const mark = document.createElement('i');
    mark.className = `marker ${className}`;
    mark.style.left = `${100 * at / duration}%`;
    mark.title = title;
    return [mark];
  };
  // Kills stand out from the movement highlights: white, or red for a headshot.
  elements.markers.replaceChildren(...events.flatMap(event => placed(event.tick / replay.tickRate, event.type, eventNames[event.type])),
    ...kills.flatMap(kill => placed(kill.t, `kill${kill.headshot ? ' headshot' : ''}`,
      `${replayVictimName(kill.bot)} · ${weaponBaseName(kill.weapon)}${kill.headshot ? ' · headshot' : ''}`)),
    ...markNames(events.map(event => ({ at: filmClock.filmAt(event.tick / replay.tickRate), text: eventNames[event.type] })), duration, 'of-highlights'),
    ...markNames(kills.map(kill => ({ at: filmClock.filmAt(kill.t), text: `${weaponBaseName(kill.weapon)}${kill.headshot ? ' headshot' : ''}` })), duration, 'of-kills'));
  // The outliner lists the same highlights and kills, in time order.
  editorShell?.setHighlights([
    ...events.filter(event => event.type !== 'jump').map(event =>
      ({ t: filmClock.filmAt(event.tick / replay.tickRate), type: event.type, label: eventNames[event.type] })),
    ...kills.map(kill => ({ t: filmClock.filmAt(kill.t), type: kill.headshot ? 'kill headshot' : 'kill',
      label: `${replayVictimName(kill.bot)} · ${weaponBaseName(kill.weapon)}` })),
  ].filter(row => row.t !== null).sort((a, b) => a.t - b.t));
}

// The edit to save with the take, or undefined for a take nobody edited: that one follows the shading settings.
function currentEdit() {
  if (!replayEditor.hasEdit()) return undefined;
  const shading = shownShading();
  return replayEditor.snapshot(shading ? { shading } : undefined);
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
  const signature = JSON.stringify(currentEdit());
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
  takePicture.cancel();
  return kept;
}
window.addEventListener('beforeunload', () => {
  for (const save of savingRecordings.values()) save.flush();
  void flushTakeAutosave();
});

function scrapActiveRecording() {
  if (!recorder || busy) return;
  if (layer) return finishLayer(false);
  recorder = null;
  calculatedRun = null;
  recordedTicks = 0;
  stopRoutePlayback(routePlayback);
  toast('Recording scrapped — stayed in place', 1.4);
  tell('Recording scrapped.');
  refresh();
}

// Opening a file loads its recorded weapons. Only a transition into playable
// mode needs the user's live loadout, including saved purchases.
async function prepareLiveArmory(course, requestedMode) {
  const armory = course.nativeArmory;
  busy = true;
  refresh();
  try {
    const saved = sessionLoadouts[sessionKey(course, requestedMode)];
    const slots = new Set([...mapWeaponSlots(armory.definition), csKnifeSlot, ...Object.values(saved ?? {})]);
    await Promise.all([...slots].map(slot => ensureNativeMapWeapon(course, slot)));
    armory.replayOnly = false;
    return true;
  } catch (error) {
    tell(plainError(error));
    return false;
  } finally {
    busy = false;
    refresh();
  }
}

async function returnToSandbox() {
  if (busy) return;
  if (!liveReturnSnapshot && map?.nativeArmory?.replayOnly && !await prepareLiveArmory(map, mode)) return;
  void closeTakeAutosave();
  replayKnives.clear();
  replayHands = undefined;
  reviewing = playing = false;
  worldSound.stop();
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

// The running game as the recorder, the F10 clip and the drawn frame read it (live-sample.mjs lists the fields). One
// object, filled again for each of them: they copy what they keep.
const live = { player: null, sway };
function liveState(equip = false, inspect = false, tracer = null, routePose = routePlayback.active ? playedRoutePose : undefined, hud = null) {
  const loadout = match ?? practiceLoadout;
  live.player = player;
  live.crouchView = crouchView;
  live.recoil = recoil;
  live.ladderYaw = ladderYawOf(player);
  live.loadout = loadout;
  live.practiceBots = practiceLoadout?.bots.length > 0;
  live.skin = equippedSkin(loadout.weapon);
  live.csTurn = isCounterStrikeMap(map) ? viewmodelState.csTurn : null;
  live.scopeLevel = scopeLevel;
  live.zoomFov = scopeFov(loadout.weapon, scopeLevel);
  live.keys = tickKeys;
  live.grenades = thrownGrenades;
  live.boost = (routePose ? routePose.boostTeammate : runboostTeammatePose(runboostTeammate)) ?? null;
  live.equip = equip;
  live.inspect = inspect;
  live.tracer = tracer;
  live.hud = hud;
  return live;
}

function pushShot(shot) {
  recentTracers.push(shot);
  recentShots.add(shot);
}

function pushSurfaceImpacts(impacts, from, atSeconds) {
  if (!impacts?.length) return;
  nameImpactSurfaces(impacts, map.wallSurfaces, from);
  // Each entry is also what the view draws; the frame sets its age in place (frame-pose.mjs).
  for (const ev of impacts) {
    recentImpacts.push({ ...ev, seconds: atSeconds, age: 0 });
  }
  while (recentImpacts.length > MAX_IMPACTS) recentImpacts.shift();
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

function startTakeRecorder({ route = false, readMapProps = map.mapProps?.snapshot, readEyeExposure = () => map.eyeGrid && liveEye.value } = {}) {
  if (!recorder) openingRows = null; // left by a full take whose next one never got a tick
  return createRecorder({ mapId: map.id, sceneSha256: map.sceneSha256, checkpointId: checkpoint.id, tickRate: TICK_RATE,
    ...(route ? { maxSeconds: ROUTE_RECORDING_SECONDS } : { keepText: true, maxTextLength: TAKE_TEXT_LIMIT }),
    readMapProps, readEyeExposure,
    ...(map.nativeArmory && weaponFinishIds.size && { weaponFinishes: Object.fromEntries(weaponFinishIds) }),
    ...(map.teamModels ? { team: map.team } : {
      agentCode: selectedAgentCode, weaponSkins: { ...Object.fromEntries(selectedSkinBySlot),
        ...(equippedSkin(FIREFLY_SLOT) && { [FIREFLY_SLOT]: equippedSkin(FIREFLY_SLOT) }) },
    }) });
}

// A kill the player made with a grenade, on the kill feed and in the money like one with a gun.
function grenadeKill(kill) {
  const team = killFeedTeam();
  takeEvents.kill(kill);
  triggerHitmarker(true);
  showMoneyChange(earn(economy, weaponKillReward(weaponFor(match ?? practiceLoadout, kill.weapon))));
  pushKillfeed({ killerName: ownPlayerName(), killerTeam: team, victimName: liveVictimName(kill.victimId),
    victimTeam: team === 'ct' ? 't' : 'ct', ...noticeWeapon(kill.weapon), headshot: false, penetrate: false, noscope: false, inAir: false });
}

// Practice: the last grenade once more, from where it was thrown.
function rethrowGrenade() {
  if (!map || mode !== 'practice') return 'Throwing the last grenade again works in Practice.';
  if (!utility.rethrow(thrownGrenades)) return 'No grenade thrown yet.';
}

// A frame that fails the replay checks is left out of the take rather than thrown out of the tick, which would skip
// the rest of the frame's ticks and its draw. Reported once per recorder.
const captureFailures = new WeakSet();
function captureTick(target, events, { pose, combat }, world) {
  try {
    return target.capture(pose, events, combat, world);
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
  if (layer) return;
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
  openingRows = utility.rowsAt(simulated);
  const seconds = replayDuration(take);
  window.studio.autosaveTake(autosaveName(take, seconds), takeText.text(take, undefined)).then(() => {
    toast(`Recording kept (${clock(seconds)}) under Recent takes · a new take continues`, 2.4);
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

// Finish only the capture. Keep the current match, pointer lock and route running.
function endRecording() {
  const take = recorder.finish();
  recorder = null;
  recordedTicks = 0;
  if (!take || replayDuration(take) <= 0) {
    toast('Recording too short to save');
    refresh();
    return;
  }
  pendingTake = take;
  if (!window.studio?.autosaveTake) {
    refresh();
    return;
  }

  // Prepare long recordings in slices while the player keeps moving. Flush
  // synchronously into the desktop write queue before opening or unloading.
  let started = false;
  const { promise, resolve } = Promise.withResolvers();
  async function flush() {
    if (started) return;
    started = true;
    try {
      await window.studio.autosaveTake(autosaveName(take, replayDuration(take)), takeText.text(take, undefined));
      savedRecordings.add(take);
      if (pendingTake === take) {
        clearTimeout(popupTimer);
        popupTimer = setTimeout(() => {
          popupTimer = null;
          if (pendingTake === take) refresh();
        }, 6000);
      }
    } catch (error) {
      tell('Could not save the recording. Open the take to save it manually. ' + error.message);
    } finally {
      savingRecordings.delete(take);
      resolve(savedRecordings.has(take));
      if (pendingTake === take) refresh();
    }
  }
  savingRecordings.set(take, { promise, flush });
  function prepare() {
    if (started) return;
    if (takeText.prepare(take)) void flush();
    else setTimeout(prepare, 32);
  }
  prepare();
  refresh();
}

function openPendingTake() {
  if (!pendingTake || atMenu || reviewing || busy) return;
  const take = pendingTake;
  void savingRecordings.get(take)?.flush();
  tell();
  openReplay(take, { saved: savedRecordings.has(take) });
}

function discardPendingTake() {
  if (!pendingTake || busy) return;
  if (savingRecordings.has(pendingTake)) return;
  if (savedRecordings.has(pendingTake)) {
    clearTimeout(popupTimer);
    popupTimer = null;
    refresh();
    return;
  }
  pendingTake = null;
  toast('Recording discarded', 1.4);
  tell('Recording discarded.');
  refresh();
}

// ── Playing along with the open take (layer-session.mjs) ──
// The take stays open behind it, with its film and its undo steps, and the live game runs around its people. `back` is what the
// editor and the live game before it had.
let layer = null;
async function startLayer() {
  if (!replay || !reviewing || busy || videoJob || layer) return;
  if (map?.nativeArmory?.replayOnly && !await prepareLiveArmory(map, 'practice')) return;
  const { probe } = actorHost, camera = viewFor(map).camera, look = camera.getWorldDirection(camera.position.clone());
  const start = takeAt(time), taken = sampleReplay(replay, start, SMOOTH);
  const session = createLayerSession({ take: replay, film: replayEditor.film, start, trace: probe.trace, floor: probe.floor, scene: () => map });
  if (!session) return editorToast('Not enough time after the playhead.');
  if (!actorTools.roomFor(session.end - start)) return;
  const spot = layerSpot({ camera: { x: camera.position.x, y: camera.position.y, z: camera.position.z, yaw: Math.atan2(-look.x, -look.z) }, player: taken, floor: probe.floor,
    stands: at => standingPosition(at, localMovementQuery(map)?.(at.x, at.z, 0.9, at.y - 1.5, at.y + STAND_HEIGHT + 0.5) ?? map.solids),
    clear: (from, to) => { const vector = to.map((value, i) => value - from[i]), far = Math.hypot(...vector); return !(probe.cast(from, vector.map(value => value / far), far)?.distance < far); } });
  void flushTakeAutosave();
  session.spot = spot;
  session.back = { time, live: { map, checkpoint, mode, player, crouchView, practiceLoadout, match } };
  playing = reviewing = false;
  reviewStop.clear();
  worldSound.stop();
  layer = session;
  mode = 'practice';
  overlay = null;
  selectMap(map, checkpoint, []);
  map.mapProps?.reset();
  applyTeleportPose(spot);
  actorHost.load(session.scene.guns());
  session.count(simulated);
  recorder = startTakeRecorder();
  recordedTicks = 0;
  toast(`Recording actor in ${session.left(simulated)} · F9 ends it, Enter starts again`, 2.8);
  tell();
  refresh();
  if (!active()) lock();
}
// After a tick: the count-in ends and the recording begins with the take, and the take's own sounds are played.
function stepLayer() {
  const left = layer.left(simulated);
  if (left !== layer.shown) {
    layer.shown = left;
    if (left) toast(String(left), 1);
    else {
      recorder = startTakeRecorder();
      recordedTicks = 0;
      captureTick(recorder, [], tickSample.take(liveState(false, hasActiveInspect(), null, undefined, hudSample())), utility.rowsAt(simulated));
      toast('Go', 0.8);
    }
  }
  if (left) return;
  const [from, to] = layer.passed(simulated);
  for (const cue of cuesBetween(soundCuesFor(layer.scene.take(replay)), from, to)) cueSounds.play(cue, 1);
}
function restartLayer() {
  applyTeleportPose({ ...layer.spot });
  recentTracers.length = recentImpacts.length = thrownGrenades.length = 0;
  recentShots.clear();
  utility.clear(simulated, { marks: true });
  layer.count(simulated);
  layer.shown = null;
}
/** Back to the editor, where it was; `keep` puts what was played into the film as an actor. */
function finishLayer(keep = true) {
  const { back, start, shown } = layer, made = keep && shown === 0 ? recorder?.finish() : null;
  layer = recorder = null;
  recordedTicks = 0;
  stopRoutePlayback(routePlayback);
  unlock();
  worldSound.stop();
  liveWorldCues.reset();
  recentTracers.length = recentImpacts.length = thrownGrenades.length = 0;
  recentShots.clear();
  utility.clear(simulated, { marks: true });
  ({ map, checkpoint, mode, player, crouchView, practiceLoadout, match } = back.live);
  previousPose = null;
  scopeLevel = 0;
  overlay = null;
  reviewing = true;
  time = back.time;
  motionBlurCut = resized = needsDraw = true;
  const added = made && replayDuration(made) > 0.2 && actorTools.importPeople(made, ['player'], { label: 'Record actor', at: start, name: 'Recording' });
  void sfx.setMapWeaponAudio(map.weaponAudio ?? []);
  trimNativeMapWeapons();
  void syncTakeFinishTextures();
  void ensureDirectorPlayerModels(replay);
  refresh();
  updateTimeline();
  editorToast(added?.count ? 'Added as an actor.' : 'Nothing was added.');
}

function record() {
  if (atMenu || reviewing || busy) return;
  if (layer) return finishLayer();
  if (recorder) return endRecording();
  if (pendingTake && !savedRecordings.has(pendingTake)) {
    toast(savingRecordings.has(pendingTake) ? 'Saving the last take…' : 'Open or discard the unsaved take first');
    return;
  }
  pendingTake = null;
  recorder = startTakeRecorder();
  recordedTicks = 0;
  elements['rec-time'].textContent = clock(0);
  rollingClip.clear();
  captureTick(recorder, [], tickSample.take(liveState(false, hasActiveInspect(), null, undefined, hudSample())), utility.rowsAt(simulated));
  toast('Recording started · F9 to finish', 1.8);
  tell();
  refresh();
  if (!active()) lock();
}

function saveRollingClip() {
  if (atMenu || reviewing || busy || !map || !checkpoint) return;
  if (recorder) { toast('Already recording · F9 to finish'); return; }
  if (!rollingClipOn) { toast('The F10 clip is off. Turn it on under Session in the pause menu', 2.4); return; }
  if (rollingClip.length < 4) { toast('Play a moment first — clip buffer is empty'); return; }
  const rec = startTakeRecorder({ readMapProps: map.mapProps && rollingClip.readMapProps, readEyeExposure: rollingClip.readEyeExposure });
  rollingClip.copyTo(rec, utility.rowsAt(rollingClip.firstTick * TICK, true));
  rollingClip.clear();
  const take = rec.finish();
  if (!take || replayDuration(take) <= 0) { toast('Could not save rolling clip'); return; }
  openReplay(take);
  toast(`Saved last ${Math.max(1, Math.round(replayDuration(take)))} s clip — opened in editor`, 2.6);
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
  captureTick(moveRecorder, [], tickSample.take(liveState(false, hasActiveInspect(), null, undefined, hudSample())));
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
    captureTick(recorder, [], tickSample.take(liveState(false, hasActiveInspect(), null, undefined, hudSample())), utility.rowsAt(simulated));
  }
  toast(recordToTake ? `Recording "${route.name}" to Replay…` : `Playing "${route.name}" (F7 stops)`, 1.6);
  refresh();
  if (!active()) lock();
}

function resetPosition() {
  if (layer) return restartLayer();
  clearRoundNotices();
  // Everyone is back at their start, so where they were last seen means nothing.
  forgetSpotted();
  motionBlurCut = true;
  rollingClip.clear();
  kzPaused = false;
  cancelJumpstat(jumpstatTracker);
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
  scopeResume.clear();
  deathAt = Infinity;
  recentTracers.length = 0;
  recentShots.clear();
  recentImpacts.length = 0;
  thrownGrenades.length = 0;
  utility.clear(simulated);
  pendingResetTeleport = true;
  equipAt = simulated;
  weaponReadyAt = simulated + weaponReadySeconds((match ?? practiceLoadout).weapon, match ?? practiceLoadout);
  inspectAt = -Infinity;
  inspectQueuedUntil = -Infinity;
  fireBufferUntil = -Infinity;
  recoil = createRecoil();
  crouchView = createCrouchView(player);
  resetViewmodelState(viewmodelState, player.grounded);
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

// Filled again every tick, so timing the jumps allocates nothing.
const jumpInput = { forward: false, left: false, right: false };
const jumpOptions = { modeLabel: 'KZT', playerName: '', minDistance: 225, showFailed: true };

function finishJump(jump) {
  if (jump.newBest) {
    try { localStorage.setItem('kz-jump-pbs', JSON.stringify(jumpPbs)); } catch { /* The record still counts this session. */ }
  }
  if (prefs.jumpStats.enabled) jumpstatOutput.publish(jump);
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
  let climbing = false;
  let routeJump = false;
  // The last seconds are kept for F10 while nothing else records. A route's own file has no use for the world around it.
  const keepClip = rollingClipOn && canMove && !recorder && !moveRecorder && !calculatedRun && !benchmarkRunner;
  const keepsHud = Boolean(recorder || moveRecorder) || keepClip;
  takeEvents.begin(Math.round(simulated * TICK_RATE), Boolean(recorder) || keepClip || worldSound.active);
  player.teleport = !benchmarkRunner && pendingResetTeleport;
  if (!benchmarkRunner) pendingResetTeleport = false;
  tickKeys = tickHolds = 0;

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
    const { events: routeEvents, tickRate: routeRate } = routePlayback.route.replay;
    const routeTick = Math.round(routePlayback.time * routeRate);
    routeJump = routeEvents.some(({ tick, type }) => tick === routeTick && JUMP_EVENT_TYPES.has(type));
    const step = stepRoutePlayback(routePlayback, TICK);
    if (step?.pose) {
      const p = playedRoutePose = playedPose = step.pose;
      tickKeys = p.keys ?? 0;
      tickHolds = holdsAt(routePlayback.route.replay, routeTick)?.held ?? 0;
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
      toast(recorder ? 'Route finished · F9 to finish recording' : 'Route finished', 1.6);
      refresh();
    }
  } else {
    const pressed = action => movementKeyPressed(inputKeys, bindings[action], inputPulses);
    const nullMode = prefs.nulling;
    const nullAd = nullMode === 'ad' || nullMode === 'full';
    const nullWs = nullMode === 'full';
    const axis = (positive, negative, nullIt, posAct, negAct) =>
      resolveNulledAxis(pressed(positive), pressed(negative), nullIt, nullingState, posAct, negAct);
    const planned = calculatedRun?.route.inputs[calculatedRun.tick];
    if (ejLatch) {
      const down = pressed(ejLatch.action);
      if (!down) ejLatch.held = false;
      else if (!ejLatch.held) ejLatch = null;
    }
    // The bind also releases the key every tick the edgejump key is down in the air.
    const ejAirHold = !planned && !player.grounded && pressed('edgejump') && prefs.ejRelease !== 'none';
    const ejReleased = action => !planned && (ejLatch?.action === action || (ejAirHold && prefs.ejRelease === ({ forward: 'forward', backward: 'back', left: 'left', right: 'right' })[action]));
    const rawStrafe = axis('right', 'left', nullAd, 'right', 'left');
    const rawForward = axis('forward', 'backward', nullWs, 'forward', 'backward');
    const strafeInput = planned?.strafe ?? (rawStrafe > 0 && ejReleased('right') ? 0 : rawStrafe < 0 && ejReleased('left') ? 0 : rawStrafe);
    const forwardInput = planned?.forward ?? (rawForward > 0 && ejReleased('forward') ? 0 : rawForward < 0 && ejReleased('backward') ? 0 : rawForward);
    const movementQuery = localMovementQuery(map);
    let solids = movementQuery ? routeSolids(player, movementQuery) : map.solids;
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
    climbing = canMove && !planned && (player.ascender
      ? stepAscender(player, forwardInput, jump, movementQuery)
      : stepLadder(player, { forward: forwardInput, strafe: strafeInput, jump, walk: pressed('walk'), crouch: pressed('crouch'),
        ladderScale: resolvePhysics(movement.physics).ladderScale }, map.traversal?.ladders, movementQuery));
    const moveInput = planned ?? {
      forward: forwardInput, strafe: strafeInput, yaw: player.yaw, pitch: player.pitch,
      jump, crouch: pressed('crouch'), walk: pressed('walk'),
      jumpbugAssist: pressed('jumpbug'), edgebugAssist: pressed('edgebug'),
      edgejump: pressed('edgejump'), edgejumpCrouch: prefs.ejCrouch,
      pixelSurf: pressed('pixelSurf'),
      allowSurfJump: prefs.allowSurfJump,
      surfHeadTap: prefs.surfHeadTap,
      pixelSurfMode: prefs.pixelSurfMode,
      roughSurf: map.id === 'local-overpass' || map.id === 'local-csgo-overpass',
      tagged: prefs.csTagging ? loadout.playerTag?.velocity : undefined,
    };
    tickKeys = keyBits(moveInput);
    for (const action in HOLD_BITS) if (pressed(action)) tickHolds |= HOLD_BITS[action];
    let boostTakeoffSpeed;
    const preStepVy = player.vy;
    if (kzPaused && isSoloMap(map)) {
      player.vx = player.vy = player.vz = 0;
      events = [];
    } else if (canMove && !climbing) {
      if (runboostTeammate && !player.noclipOrigin) {
        const result = stepRunboost(runboostTeammate, player, moveInput, solids, movement, map);
        ({ events, solids, takeoffSpeed: boostTakeoffSpeed } = result);
      } else events = stepPlayer(player, moveInput, solids, movement);
    }
    if (events.includes('edgebug')) {
      lastEbHitAt = simulated;
      if (!planned && preStepVy < -2.2 && simulated - lastEbChatAt > 0.25) {
        lastEbChatAt = simulated;
        const speedU = Math.round(Math.hypot(player.vx, player.vz) * SOURCE_UNITS_PER_METER);
        const fallU = Math.round(-preStepVy * SOURCE_UNITS_PER_METER);
        jumpstatOutput.chat([
          { cls: 'kz-eb-tag', text: '[EB] ' },
          { cls: 'kz-chat-meta', text: `Edgebugged! (${speedU} u/s)` },
        ]);
        devConsole.print(`[EB] Edgebugged (${speedU} u/s | fall ${fallU} u/s)`);
      }
    }
    if (events.includes('jumpbug')) lastJbHitAt = simulated;
    if (events.includes('edgejump')) {
      lastEjHitAt = simulated;
      const action = { forward: 'forward', back: 'backward', left: 'left', right: 'right' }[prefs.ejRelease];
      ejLatch = action ? { action, held: pressed(action) } : null;
    }
    if (player.pixelSurfing) lastPxHitAt = simulated;
    if (events.includes('jump') || events.includes('bhop') || events.includes('jumpbug') || events.includes('edgejump')) {
      takeoffSpeed = Math.round((boostTakeoffSpeed ?? preJumpSpeed) * SOURCE_UNITS_PER_METER);
      takeoffAt = simulated;
      if (keepsHud) hudSampler.moments.takeoff = { speed: takeoffSpeed };
    } else if (!player.grounded && wasGroundedInd && player.vy > 0) {
      takeoffSpeed = Math.round(Math.hypot(player.vx, player.vz) * SOURCE_UNITS_PER_METER);
      takeoffAt = simulated;
      if (keepsHud) hudSampler.moments.takeoff = { speed: takeoffSpeed };
    }
    wasGroundedInd = player.grounded;
    const arrival = beforePortal && portalArrival(portals, beforePortal, player, movementQuery);
    if (arrival) {
      Object.assign(player, arrival);
      player.teleport = true;
      previousPose = null;
      motionBlurCut = true;
      cancelJumpstat(jumpstatTracker);
      crouchView = createCrouchView(player);
      resetViewmodelState(viewmodelState, player.grounded);
    } else {
      stepCrouchView(crouchView, player, solids, canMove && !climbing && !(kzPaused && isSoloMap(map)));
    }
    // One tracker times every jump: the report and the stored records read its result.
    const { jumpStats } = prefs;
    if (canMove && !planned && jumpStats.enabled && !(kzPaused && isSoloMap(map))) {
      jumpInput.forward = forwardInput > 0 && !(ejLatch?.action === 'forward');
      jumpInput.left = nullAd ? strafeInput < 0 : pressed('left');
      jumpInput.right = nullAd ? strafeInput > 0 : pressed('right');
      jumpOptions.modeLabel = jumpstatModeLabel(physicsPreset);
      jumpOptions.playerName = ownPlayerName();
      jumpOptions.minDistance = jumpStats.min;
      jumpOptions.showFailed = jumpStats.failed;
      const jump = stepJumpstatTracker(jumpstatTracker, player, jumpInput, yawDelta, events, jumpOptions);
      if (jump) finishJump(jump);
    } else cancelJumpstat(jumpstatTracker); // a jump it did not see the end of is none
    pushSpeedSparkline(speedSparkline, Math.hypot(player.vx, player.vz) * SOURCE_UNITS_PER_METER);
    if (planned) {
      const expected = calculatedRun.route.poses[++calculatedRun.tick];
      routeFinished = calculatedRun.tick === calculatedRun.route.inputs.length;
      routeBlocked = !canMove || !expected || (routeFinished && !player.grounded) ||
        Math.hypot(player.x - expected.x, player.y - expected.y, player.z - expected.z) > 0.09;
    }
  }

  // CS2's footstep, landing and ladder samples, by the surface under the player (Shift and crouch are silent). They are
  // played here and, for a take, recorded.
  const feetHeard = prefs.stepSounds && prefs.sfxEnabled;
  if (feetHeard || recorder || keepClip) {
    stepInput.player = player;
    stepInput.climbing = Boolean(climbing || playedPose?.ladder);
    stepInput.surfaces = map.surfaces;
    stepInput.walking = (tickKeys & KEY_WALK) !== 0;
    stepInput.crouched = Boolean(player.crouched);
    stepInput.active = canMove && !(kzPaused && isSoloMap(map));
    stepInput.jumped = routeJump || events.some(type => JUMP_EVENT_TYPES.has(type));
    stepInput.teleport = Boolean(player.teleport);
    const steps = footsteps.update(stepInput);
    takeEvents.steps(steps, player);
    if (feetHeard) for (const event of steps) stepSoundPlayer.play(event, prefs.sfxVolume * prefs.soundSteps);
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
    scopeResume.clear();
    if (scopeLevel !== previousScope) sfx.zoom(target, scopeLevel > previousScope);
  } else {
    // The AWP and SSG 08 go back into the scope by themselves once the bolt is home.
    const resumed = scopeResume.due(loadout);
    if (resumed && drawn && canMove) { scopeLevel = resumed; sfx.zoom(target, true); }
  }
  const bufferedPress = firePulse || simulated <= fireBufferUntil;
  // A grenade is cooked while a button is held and thrown on release, so a tap must not be buffered into a long hold.
  const holdsGrenade = WEAPONS[target]?.category === 'Grenade';
  const rightHeld = secondaryAttack || secondaryAttackHeld;
  if (holdsGrenade) throwHold.step(drawn && (fire || firePulse), drawn && rightHeld, TICK);
  const pinned = holdsGrenade && drawn && (fire || firePulse || rightHeld);
  if (pinned && !pinPulled) takeEvents.emit('pin', [player.x, crouchView.eyeY, player.z], { slot: target });
  pinPulled = pinned;
  const input = { fire: drawn && (holdsGrenade ? fire || firePulse || rightHeld : fire || bufferedPress), firePressed: drawn && bufferedPress,
    secondaryAttack: drawn && (secondaryAttack || secondaryAttackHeld), walking: (tickKeys & KEY_WALK) !== 0,
    reload: drawn && reload, weapon: requestedWeapon, canAttack: drawn, reloadSeconds: reloadDuration };
  const aimSettings = aimAssistForMap();
  // The flick travels to the target over a few ticks; once it arrives, the follow-through starts: a little past the
  // target, then most of the way back.
  const travel = flickTravel.step(TICK);
  if (travel) {
    player.yaw = Math.atan2(Math.sin(player.yaw + travel.yaw), Math.cos(player.yaw + travel.yaw));
    player.pitch = Math.max(-1.53, Math.min(1.53, player.pitch + travel.pitch));
    if (travel.finished && flickTurn) { flickFollow.start(flickTurn.yaw, flickTurn.pitch); flickTurn = null; }
  }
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
      flickFollow.cancel();
      const turn = { yaw: landing.yaw - player.yaw, pitch: landing.pitch - player.pitch };
      if (flickTravel.start(turn.yaw, turn.pitch)) flickTurn = turn;
      else { flickTurn = null; player.yaw = landing.yaw; player.pitch = landing.pitch; }
    }
  }
  const rawAim = basePose();
  const aim = gameplayPose();
  const shotPose = shotWithRecoil(rawAim, recoil, prefs.shotAccuracy === 'exact');
  const wasReloading = loadout.reloading;
  // CS2 team rigs fall as ragdolls that need a few seconds to settle, so auto-respawned practice targets stay down until they have.
  const respawnTargets = prefs.autoRespawnTargets;
  const corpseClips = respawnTargets && Boolean(map?.teamModels?.size) && [...map.teamModels.values()].every(rig => rig.animations?.death_chest_a);
  const stepOptions = { playerInvulnerable: true, aimAssist: aimSettings, respawnTargets, corpseClips, ...gunplayOptions(loadout) };
  utility.enter(map, loadout, simulated + TICK, thrownGrenades);
  if (match) stepMatch(match, shotPose, input, stepOptions);
  else stepPracticeRange(practiceLoadout, shotPose, input, prefs.liveBotFire, stepOptions);
  if (loadout.altToggled) toast(altFireText(loadout), 1.4);
  if (!wasReloading && loadout.reloading) sfx.reload(weaponFor(loadout, loadout.weapon), loadout.weapon);

  // Render bot muzzle tracers and surface impacts during 5v5 & practice combat
  if (loadout.botTracers?.length) {
    for (const bt of loadout.botTracers) {
      pushShot({ start: bt.from, end: bt.to, impact: bt.impact, shooter: bt.shooter, weapon: loadout.pistolRound ? loadout.botWeaponSlot : undefined,
        seconds: simulated + TICK, age: 0 });
      noteRadarShot(radarSpotting, bt.shooter, simulated + TICK);
      utility.shot(bt.from, bt.to, simulated + TICK);
      if (bt.impacts?.length) pushSurfaceImpacts(bt.impacts, bt.from, simulated + TICK);
    }
  }

  if (match) {
    // Asked before the payout, which is nothing once the money is at its limit.
    const decided = match.winner !== null && economy.paidRound !== match.round;
    const paid = settleRound(economy, match);
    if (decided) worldSound.event(`UIPanorama.round_report_round_${match.winner === 0 ? 'won' : 'lost'}`);
    showMoneyChange(paid);
  }
  if ((loadout.playerKills ?? 0) > priorKills) {
    const kills = loadout.lastKills?.length ? loadout.lastKills : (loadout.lastKill ? [loadout.lastKill] : []);
    const team = killFeedTeam();
    for (const kill of kills) {
      takeEvents.kill(kill);
      const killWeapon = kill?.weapon ?? loadout.weapon;
      showMoneyChange(earn(economy, weaponKillReward(weaponFor(loadout, killWeapon))));
      pushKillfeed({
        killerName: ownPlayerName(), killerTeam: team,
        victimName: liveVictimName(kill?.victimId), victimTeam: team === 'ct' ? 't' : 'ct',
        ...noticeWeapon(killWeapon),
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
    flickTravel.cancel();
    flickTurn = null;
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
    weaponReadyAt = equipAt + weaponReadySeconds(loadout.weapon, loadout);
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
      utility.throw(thrownGrenades, loadout.weapon, { player, eyeY: crouchView.eyeY, aim: shotPose, strength: throwHold.strength });
    } else {
      const shotResult = match?.shot ?? practiceLoadout?.shotTrace ?? null;
      if (shotResult?.hit) {
        if (usedWeapon.melee) sfx.meleeHit(loadout.weapon, usedWeapon);
        triggerHitmarker(Boolean(shotResult.headshot || shotResult.killed));
        takeEvents.hits(shotResult.hits, loadout.bots, { by: 'player', weapon: loadout.weapon, ...(secondaryShot && { heavy: true }) });
      }
      const attack = secondaryShot && usedWeapon.secondary ? usedWeapon.secondary : usedWeapon;
      const shot = shotResult ?? traceBulletSurface(map, shotAim(shotPose, loadout, aimSettings), attack.range);
      if (!shotResult) map.mapProps?.damage(shot, attack.damage); // match.mjs breaks what its own shots hit
      if (!usedWeapon.melee) {
        tracer = shotTracer(shot, aim.yaw);
        if (shot.headshot) tracer.headshot = true;
        if (shot.hit) tracer.hit = true;
        utility.shot(shot.from, shot.to, shotAt);
        pushShot({ ...tracer, own: true, weapon: loadout.weapon, unsilenced: Boolean(loadout.unsilenced), second: secondaryShot, seconds: shotAt, age: 0 });
        if (shot.impacts?.length) pushSurfaceImpacts(shot.impacts, shot.from, shotAt);
        if (worldSound.active) worldSound.hear(liveWorldCues.readShot(tracer, shotAt), shotAt);
      } else if (!shot.hit && shot.impact) takeEvents.emit('melee', shot.to, {});
    }
  }
  for (const grenade of thrownGrenades) {
    grenade.prev = { x: grenade.x, y: grenade.y, z: grenade.z };
    stepThrownGrenade(grenade, map, { breaks: true });
    // The player's smoke grenade kills an enemy it hits outright.
    if (grenade.byPlayer && /smoke/i.test(weaponFor(map, grenade.slot)?.name ?? '') && loadout.health > 0) grenadeBotKills(loadout, grenade).forEach(grenadeKill);
  }
  utility.step({ grenades: thrownGrenades, seconds: simulated + TICK, botsThrow: Boolean(match) && prefs.botGrenades }).forEach(grenadeKill);
  if ((loadout.shot && WEAPONS[loadout.weapon].unzoomOnShot) || loadout.reloading || !canMove || loadout.health <= 0) {
    if (scopeLevel) {
      sfx.zoom(loadout.weapon, false);
      if (loadout.shot) scopeResume.dropped(loadout.weapon, scopeLevel);
    }
    scopeLevel = 0;
  }
  if (scopeLevel) {
    inspectAt = -Infinity;
    equipAt = -Infinity;
  }
  // On a Counter-Strike map the CS2 weapons recoil by the rule in cs2-recoil.mjs; a scoped AUG, a silenced USP-S or a burst
  // uses the gun's second table.
  stepRecoil(recoil, loadout.weapon, Boolean(loadout.shot && WEAPONS[loadout.weapon].category !== 'Grenade'), TICK,
    { csName: isCounterStrikeMap(map) ? weaponFor(loadout, loadout.weapon).name : null, alt: loadout.mode === 1,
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
  recentShots.prune(simulated);
  while (recentImpacts.length && simulated - recentImpacts[0].seconds >= IMPACT_SECONDS) recentImpacts.shift();
  if (loadout.health > 0 && !player.noclipOrigin && player.y < (map.voidFloorY ??= mapVoidFloor(map))) {
    player = spawnPlayer(mode === 'match' ? map.spawn : checkpoint);
    player.teleport = true;
    crouchView = createCrouchView(player);
    resetViewmodelState(viewmodelState, player.grounded);
    previousPose = null;
    motionBlurCut = true;
    rollingClip.clear();
    footsteps.reset(); // put on the ground, not landed on it
  }
  stepRunnerGait(events);
  for (const broken of map.mapProps?.takeBroken() ?? []) {
    const event = breakEvent(broken);
    if (!event) continue;
    takeEvents.emit(event.type, event.pos, event.data);
    pushSurfaceImpacts(breakImpacts(event), null, simulated);
  }
  takeEvents.watch(loadout, player, thrownGrenades, map.surfaces);
  if (worldSound.active) worldSound.hear(liveWorldCues.read(takeEvents.events, simulated), simulated);
  if (recorder || moveRecorder || keepClip) liveState(equipped, inspected, tracer, playedPose, hudSample());
  const sample = recorder || moveRecorder ? tickSample.take(live) : null;
  if (recorder) {
    if (captureTick(recorder, events, sample, openingRows ? [...openingRows, ...takeEvents.events] : takeEvents.events)) recordedTicks += 1;
    openingRows = null;
    if (recorder.full) finishFullRecording();
  }
  if (moveRecorder) {
    if (captureTick(moveRecorder, events, sample)) moveRecordedTicks += 1;
    if (moveRecorder.full) stopMoveRecorder(true);
  }
  if (keepClip) rollingClip.push(Math.round(simulated * TICK_RATE), live, events, takeEvents.events, map.mapProps?.snapshot(), liveEye.value);
  if (layer) stepLayer();
  if (routeBlocked) finishCalculatedRun('Route blocked. Check the setup and recalculate.');
  else if (routeFinished) finishCalculatedRun('Calculated route finished', true);
}

async function switchMode(next) {
  if (layer || reviewing || busy) return;
  if (next === 'match' && isSoloMap(map)) return;
  unlock();
  if (mode === next) {
    refresh();
    return;
  }
  await prepareSavedWeapons(map, next);
  // Respawning in a different mode is a cut within the same take.
  pendingResetTeleport = true;
  clearRoundNotices();
  lobbyMode = mode = next;
  saveSettings();
  overlay = 'settings';
  startEconomy(economy, { practiceMoney: prefs.fakeMoney });
  selectMap(map);
  tell(next === 'match' ? 'Bot match · 1/2/3 weapons, R reload.' : '');
}

// ── KZ Checkpoint & Teleport Actions ──
function handleSaveCp() {
  if (!map || !player || mode === 'match') return;
  kzCpCount += 1;
  saveCheckpoint(getCpStack(), player, { label: `CP #${kzCpCount}`, keepVelocity: prefs.cpKeepVel });
  persistCheckpoints();
  toast(`Saved Checkpoint #${kzCpCount}`);
  devConsole.print(`[KZ] Saved Checkpoint #${kzCpCount}`);
  refreshCheckpointsUi();
  refreshKzHud();
}
function handleLoadCp(targetIndex) {
  if (!map || !player || mode === 'match') return;
  const stack = getCpStack();
  const pose = teleportToCheckpoint(stack, player, targetIndex ?? stack.index, { restoreVelocity: prefs.cpKeepVel });
  if (!pose) { toast(isSoloMap(map) ? 'No checkpoint saved (Press 1 first)' : 'No checkpoint saved (Press C first)'); return; }
  kzTpCount += 1;
  applyTeleportPose(pose);
  const respawned = practiceLoadout ? respawnAllPracticeTargets(practiceLoadout) : 0;
  if (respawned) refresh();
  toast(`Teleported to ${pose.name}${respawned ? ` · ${respawned} target${respawned === 1 ? '' : 's'} respawned` : ''}`);
  refreshCheckpointsUi();
  refreshKzHud();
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
  refreshKzHud();
}
function handleStepCp(delta) {
  if (!map || !player || mode === 'match') return;
  const stack = getCpStack();
  if (!stack.entries.length) return;
  const nextIdx = stack.index + delta;
  if (nextIdx < 0 || nextIdx >= stack.entries.length) return;
  stack.index = nextIdx;
  handleLoadCp(nextIdx);
}
function handleAimTeleport() {
  if (!map || !player || mode === 'match') return;
  const spot = resolveCrosshairTeleport(map, gameplayPose(), 46);
  if (!spot) { toast('Aim at a valid floor or ledge to teleport'); return; }
  getCpStack().undo = { x: player.x, y: player.y, z: player.z, yaw: player.yaw, pitch: player.pitch, crouched: player.crouched, vx: player.vx, vy: player.vy, vz: player.vz };
  applyTeleportPose(spot);
  toast('Teleported to crosshair');
  refreshCheckpointsUi();
  refreshKzHud();
}

// Keep the same collision throughout the jump, even after releasing the bind.
// Bot routes and generated checkpoints still use the bounded map.
function localMovementQuery(course) {
  if (course.id === 'local-dust2' && prefs.dust2SurfCollision) return course.nearbySolids;
  if (course.nearbySurfSolids && prefs.pixelSurfMode === 'creative') return course.nearbySurfSolids;
  return course.nearbyPlayerSolids ?? course.nearbySolids;
}

function practiceMovement() {
  const { autoHop } = prefs;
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
      nearbySolids: (x, z, radius, low, high) => localMovementQuery(course)?.(x, z, radius, low, high) ?? course.solids,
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
  toast(save ? `${message} · F9 to finish recording` : message, 2.4);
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
  if (!canShowSide(map, true)) { toast(missingPartsText({ ...partsOf(map), guns: true }), 6); return; }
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
for (const id of ['live-bot-fire', 'shot-accuracy', 'cs-walls', 'cs-zoom-sensitivity', 'cs-tagging']) $(id).onchange = saveSettings;
$('auto-respawn-targets').onchange = saveSettings;
$('bot-esp').onchange = () => { needsDraw = true; saveSettings(); };
$('respawn-targets').onclick = () => {
  if (!practiceLoadout) return;
  const count = respawnPracticeTargets(practiceLoadout);
  if (count) tell(count === 1 ? 'Target respawned.' : `${count} targets respawned.`);
  refresh();
};
$('clear-bots').onclick = () => {
  if (!practiceLoadout) return;
  practiceLoadout.bots.length = 0;
  tell();
  persistPracticeSpawns();
  refresh();
};
// The floor under the crosshair where a target can stand, or null.
function targetSpot() {
  const aim = gameplayPose();
  const hit = tracePracticeShot(map, aim, 28);
  const [x, y, z] = hit.to;
  const yaw = Math.atan2(x - player.x, z - player.z);
  const solids = map.nearbySolids?.(x, z, 0.7, y - 0.1, y + STAND_HEIGHT + 0.1) ?? map.solids;
  return hit.impact && Math.hypot(x - player.x, z - player.z) >= 2 ? standingPosition({ x, y, z, yaw }, solids) : null;
}
$('place-bot').onclick = () => {
  if (isSoloMap(map) || !practiceLoadout || practiceLoadout.health <= 0 || !canShowSide(map)) return;
  const point = targetSpot();
  if (!point) tell('Aim at a clear floor at least two metres away, then pause again.');
  else if (!placePracticeBot(practiceLoadout, point)) tell('That spot is too close to another enemy.');
  else {
    void ensureDirectorPlayerModels();
    tell('Target placed.');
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
    const move = document.createElement('button');
    move.type = 'button';
    move.textContent = 'Move';
    move.title = 'Move to the crosshair';
    move.onclick = () => {
      if (!practiceLoadout?.bots[index] || practiceLoadout.health <= 0) return;
      const point = targetSpot();
      if (!point) tell('Aim at a clear floor at least two metres away, then pause again.');
      else if (!movePracticeBot(practiceLoadout, index, point)) tell('That spot is too close to another enemy.');
      else {
        tell(`Target ${index + 1} moved.`);
        persistPracticeSpawns();
      }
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
    row.append(name, status, move, respawn, remove);
    return row;
  }));
}
$('buy-done').onclick = lock;
$('settings-buy').onclick = openBuy;
$('return-menu').onclick = goMenu;
$('review-menu').onclick = goMenu;
elements.record.onclick = record;
$('discard-rec').onclick = scrapActiveRecording;
$('open-last-take').onclick = openPendingTake;
$('take-popup-open').onclick = openPendingTake;
$('take-popup-dismiss').onclick = discardPendingTake;
$('take-popup-discard').onclick = discardPendingTake;
elements.practice.onclick = () => switchMode('practice');
elements.match.onclick = () => switchMode('match');
elements.reset.onclick = resetPosition;
$('lobby-start').onchange = () => {
  preferredCheckpoints[chosenMap().id] = $('lobby-start').value;
  saveSettings();
};
elements.checkpoints.onchange = () => {
  preferredCheckpoints[map.id] = elements.checkpoints.value;
  saveSettings();
  selectMap(map, map.checkpoints.find(point => point.id === elements.checkpoints.value), practiceLoadout?.bots);
};
elements.sensitivity.oninput = () => { $('sensitivity-value').textContent = Number(elements.sensitivity.value).toFixed(2); saveSettings(); };
$('aim-shortcut').onclick = () => {
  document.querySelector('[data-settings-page="controls"]').click();
  $('aimToggle-bind').focus();
};
sensitivitySlider.oninput = () => {
  sourceSensitivity = Number((0.0001 + 99.9999 * (sensitivitySlider.valueAsNumber / 1000) ** 4).toFixed(4));
  sourceSensitivityControl.value = sourceSensitivity.toFixed(4);
  sensitivitySlider.setAttribute('aria-valuetext', sourceSensitivityControl.value);
  saveSettings();
};
sourceSensitivityControl.onchange = () => {
  if (validSourceSensitivity(sourceSensitivityControl.valueAsNumber)) sourceSensitivity = sourceSensitivityControl.valueAsNumber;
  syncSensitivity();
  saveSettings();
};
$('auto-hop').onchange = saveSettings;
$('allow-surf-jump').onchange = saveSettings;
$('dust2-surf-collision').onchange = saveSettings;
$('surf-head-tap').onchange = saveSettings;
$('ej-crouch').onchange = saveSettings;
for (const id of ['js-enabled', 'js-chat', 'js-console', 'js-sound', 'js-pack', 'js-failed', 'js-detail']) $(id).onchange = () => { syncJumpStatsControls(); saveSettings(); };
$('js-min').oninput = () => { $('js-min-val').textContent = $('js-min').value; saveSettings(); };
$('js-enabled').addEventListener('change', () => { if (!prefs.jumpStats.enabled) cancelJumpstat(jumpstatTracker); });
$('ej-release').onchange = () => { ejLatch = null; saveSettings(); };
$('nulling-mode').onchange = saveSettings;
$('pixel-surf-mode').onchange = saveSettings;
$('mouse-smoothing').onchange = saveSettings;
$('cs-mouse-smoothing').onchange = saveSettings;
$('raw-mouse').onchange = saveSettings;
for (const btn of document.querySelectorAll('[data-msl-preset]')) {
  btn.onclick = () => {
    const kzt = btn.dataset.mslPreset === 'kzt';
    for (const [name, value] of Object.entries({ enabled: true, airOnly: true, affectYaw: true, yawLimit: kzt ? 420 : 280, affectPitch: false })) settings.set(`msl.${name}`, value);
    syncMslControls();
    saveSettings();
    toast(kzt ? 'MSL set for 128t KZ (420°/s)' : 'MSL set for VNL 64t (280°/s)', 1.5);
  };
}
for (const id of ['msl-enabled', 'msl-mode', 'msl-air-only', 'msl-affect-yaw', 'msl-affect-pitch']) {
  $(id).onchange = () => {
    if (id === 'msl-enabled' || id === 'msl-mode') mslToggled = false;
    syncMslControls();
    saveSettings();
  };
}
for (const id of ['msl-yaw-limit', 'msl-pitch-limit']) {
  $(id).oninput = () => { syncMslControls(); saveSettings(); };
}
if ($('msl-bind')) {
  $('msl-bind').onclick = () => {
    const same = binding?.action === 'msl';
    binding = same ? null : { action: 'msl', slot: 0 };
    $('binding-status').textContent = binding
      ? 'Press a key or click a mouse button for MSL. Backspace clears, Esc cancels.'
      : 'Select a binding to change it.';
    refresh();
  };
  $('msl-bind').oncontextmenu = event => {
    event.preventDefault();
    mslKey = null;
    mslToggled = false;
    if (binding?.action === 'msl') binding = null;
    saveSettings();
    $('binding-status').textContent = 'Cleared MSL hotkey.';
    refresh();
  };
}
$('left-hand').onchange = () => { needsDraw = true; saveSettings(); refresh(); };
for (const id of ['video-fps', 'rate', 'video-resolution', 'video-aspect', 'video-quality',
  'video-speed', 'video-player-hud', 'video-holds', 'video-speedo', 'video-crosshair', 'video-killfeed', 'video-quick-save', 'video-weapon', 'video-audio', 'video-blend', 'video-shutter',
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

$('rolling-clip').onchange = () => {
  rollingClipOn = $('rolling-clip').checked;
  if (!rollingClipOn) rollingClip.release();
  saveSettings();
};
for (const id of ['sfx-enabled', 'step-sounds', 'sound-space', 'sound-slow', 'sound-back']) $(id).onchange = () => { applySoundSettings(); saveSettings(); };
for (const id of ['sfx-volume', ...SOUND_GROUPS.map(group => `sound-${group}`)]) {
  $(id).oninput = () => { applySoundSettings(); showSoundVolumes(); saveSettings(); };
}
$('hud-style').onchange = () => applyHudStyle($('hud-style').value);
$('lobby-hud-style').onchange = () => applyHudStyle($('lobby-hud-style').value);
function syncBotSiteControls() {
  const lobbyRow = $('lobby-site-row');
  const lobbySelect = $('lobby-bot-site');
  const def = chosenMap();
  const letters = mapSiteLetters(def);
  if (lobbyRow && lobbySelect) {
    const showMatchOpts = !def?.solo && lobbyMode === 'match';
    lobbyRow.hidden = !showMatchOpts || !letters.length;
    $('lobby-round-row').hidden = !showMatchOpts;
    const lobbyOptions = [
      new Option('Auto (rotate sites)', 'auto'),
      ...letters.map(letter => new Option(`${letter.toUpperCase()} Site`, letter)),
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
  refresh();
};
$('lobby-team').onchange = () => { saveSettings(); refresh(); };
for (const pill of document.querySelectorAll('[data-lobby-mode]')) {
  pill.onclick = () => {
    if (busy || restoringLibrary) return;
    $('lobby-mode').value = pill.dataset.lobbyMode;
    $('lobby-mode').dispatchEvent(new Event('change'));
  };
}
for (const pill of document.querySelectorAll('[data-lobby-team]')) {
  pill.onclick = () => {
    if (busy || restoringLibrary) return;
    $('lobby-team').value = pill.dataset.lobbyTeam;
    $('lobby-team').dispatchEvent(new Event('change'));
  };
}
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
$('air-accel').oninput = () => { restingPhysics = null; customPhysics.airAcceleration = $('air-accel').valueAsNumber; syncPhysicsReadouts(); saveSettings(); };
$('max-speed').oninput = () => { restingPhysics = null; customPhysics.maxHorizontalSpeed = $('max-speed').valueAsNumber / SOURCE_UNITS_PER_METER; syncPhysicsReadouts(); saveSettings(); };
$('gravity-scale').oninput = () => { restingPhysics = null; customPhysics.gravity = $('gravity-scale').valueAsNumber; syncPhysicsReadouts(); saveSettings(); };
$('jumpbug-boost').oninput = () => { restingPhysics = null; customPhysics.jumpbugBoost = $('jumpbug-boost').valueAsNumber; syncPhysicsReadouts(); saveSettings(); };

// Checkpoints & Movement Route Recorder UI buttons
$('cp-save').onclick = handleSaveCp;
$('cp-load').onclick = () => handleLoadCp(Number($('cp-list').value));
$('cp-undo').onclick = handleUndoTp;
$('cp-prev').onclick = () => handleStepCp(-1);
$('cp-next').onclick = () => handleStepCp(1);
$('cp-aim-tp').onclick = handleAimTeleport;
$('cp-list').onchange = () => { getCpStack().index = Number($('cp-list').value); refreshCheckpointsUi(); };
$('cp-clear').onclick = () => { clearCheckpoints(getCpStack()); persistCheckpoints(); refreshCheckpointsUi(); refreshKzHud(); };
$('cp-keep-vel').onchange = saveSettings;

// Developer Console (`~`) buttons & command prompt
$('dev-console-clear').onclick = () => devConsole.clear();
$('dev-console-close').onclick = () => setDevConsoleOpen(false);
$('dev-console-form').onsubmit = event => {
  event.preventDefault();
  devConsole.run($('dev-console-input').value);
  $('dev-console-input').value = '';
};
let lastResizeLogAt = 0;
window.addEventListener('resize', () => {
  if (atMenu || reviewing) return;
  const now = performance.now();
  if (now - lastResizeLogAt < 250) return;
  lastResizeLogAt = now;
  devConsole.print('window resized');
});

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
  } catch (error) { tell(missingTakeMapText(error, prepared.maps, 'route') ?? error.message); }
};

// HUD & Indicator controls
for (const id of ['fake-score-ally', 'fake-score-enemy', 'fake-armor', 'fake-money', 'fake-player-name',
  'clean-rec-hud', 'ind-show-tech', 'ind-show-speed', 'ind-show-takeoff', 'ind-show-sparkline', 'val-show-minimap', 'radar-enemies']) {
  $(id).onchange = () => {
    if (id === 'fake-money') showMoneyChange(setMoney(economy, prefs.fakeMoney));
    saveSettings();
    refresh();
  };
  if ($(id).type === 'text' || $(id).type === 'number') $(id).oninput = saveSettings;
}
$('ind-font').onchange = () => {
  applyIndicatorFont($('ind-font').value);
  hudFont = undefined;
  redrawTakeHud();
  saveSettings();
};
$('trigger-fake-kill').onclick = pushTestKill;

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
  button.onclick = () => pressViewmodelPreset(button.dataset.vmPreset);
}
function pressViewmodelPreset(id) {
  applyViewmodelPreset(VIEWMODEL_PRESETS[id]);
  updateCustomViewmodelControls();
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
function liveMapChoices() {
  return availableStandardMaps(isCounterStrikeMap(map ?? chosenMap()) ? 'cs2' : 'valorant');
}
let liveMapChoicesShown = '';
// Rebuilt only when the list changes: refresh runs on every pause and buy press, and the list is long.
function refreshLiveMapChoices() {
  const rows = liveMapChoices();
  const key = rows.map(row => row.id).join();
  if (key === liveMapChoicesShown) return;
  liveMapChoicesShown = key;
  const groups = MAP_GROUPS.map(({ id, name }) => {
    const group = Object.assign(document.createElement('optgroup'), { label: name });
    group.append(...rows.filter(row => mapGroup(row) === id).map(row => new Option(row.name, row.id)));
    return group;
  }).filter(group => group.children.length);
  $('live-map-switch').replaceChildren(...(groups.length > 1 ? groups : groups.flatMap(group => [...group.children])));
}
$('live-map-switch').onchange = async () => {
  const def = liveMapChoices().find(row => row.id === $('live-map-switch').value);
  if (!def || def.id === map?.id || busy || recorder) return;
  const began = !maps.has(def.id) && loadingScreen.begin(def, { mode: mode === 'match' && !def.solo ? '1v5 bots' : 'Practice' });
  try { await switchLiveMap(def); } finally { if (began) endLoadingScreen(); }
};
async function switchLiveMap(def) {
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
  if (!def.external) await Promise.all([ensureStartupDirectorArmory(), readValorantPlayers()]);
  tell();
  $('map-choice').value = preferredMapId = def.id;
  saveSettings();
  mapBrowser.played(def.id);
  const course = selectCourseTeam(maps.get(def.id), team);
  await prepareSavedWeapons(course, mode);
  selectMap(course);
  tellMissingParts(course);
}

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
$('msaa').onchange = () => { needsDraw = true; saveSettings(); };
function refreshDynamicResolution() {
  $('dynamic-resolution-min').disabled = $('dynamic-resolution').value === 'off';
}
refreshDynamicResolution();
$('dynamic-resolution').onchange = () => {
  liveResolution.reset();
  if ($('dynamic-resolution').value === 'auto') void framePipeline?.warmRebuild(renderer);
  needsDraw = true;
  refreshDynamicResolution();
  saveSettings();
};
$('dynamic-resolution-min').onchange = saveSettings;
// Read when a map loads (loadAdditionalMap); a map that is already loaded is loaded again when it is started.
$('world-detail').onchange = saveSettings;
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
const awpModelControl = $('awp-model');
awpModelControl.value = stored.awpModel === 'legacy' || stored.awpModel === 'hd' ? stored.awpModel : USER_DEFAULT_SETTINGS.awpModel;
const awpModelMode = () => (awpModelControl.value === 'legacy' ? 'legacy' : 'hd');
// Keyed by a course's weapon list, which its team copies (selectCourseTeam) share.
const stockAwpAssets = new WeakMap();
let customAwpAsset = null;
function setAwpStatus(message) {
  const status = $('awp-model-status');
  status.textContent = message;
  status.hidden = !message;
}
function applyAwpModel(course = map) {
  if (!course?.weapons) return;
  const current = course.weapons.get(AWP_SLOT);
  if (!course.nativeArmory && current && current !== customAwpAsset && !stockAwpAssets.has(course.weapons)) stockAwpAssets.set(course.weapons, current);
  const stock = course.nativeArmory ? nativeAssets.weapon(AWP_SLOT) : stockAwpAssets.get(course.weapons);
  const next = customAwpAsset ?? stock;
  if (current !== next) {
    if (weaponFinishHandles.has(AWP_SLOT)) restoreWeaponFinish(AWP_SLOT);
    if (next) course.weapons.set(AWP_SLOT, next);
    else course.weapons.delete(AWP_SLOT);
    viewFor(course)?.releaseWeaponAsset?.(current);
    // The built-in AWP was given back while the custom one stood in for it: read it again.
    if (!next && course.nativeArmory) void ensureNativeMapWeapon(course, AWP_SLOT);
  }
  if (!customAwpAsset && stock?.firstPerson?.setPainted) {
    const finish = weaponFinishHandles.get(AWP_SLOT)?.finish ?? desiredWeaponFinish(AWP_SLOT);
    if (finish) showFinishBody(stock, finish);
    else stock.firstPerson.setPainted(awpModelMode() === 'hd');
    if (course.weapons === map?.weapons) refreshWeaponFinishView(stock);
  }
  $('awp-clear-glb').disabled = !customAwpAsset;
  needsDraw = true;
}
// Every loaded map takes the change, including the one the lobby keeps: none may go on showing a released model.
function setCustomAwp(asset) {
  const old = customAwpAsset;
  // With no map loaded nothing below takes its paint kit off, and its disposal must not take that along.
  if (old && weaponFinishHandles.get(AWP_SLOT)?.asset === old) restoreWeaponFinish(AWP_SLOT);
  customAwpAsset = asset;
  $('awp-clear-glb').disabled = !asset;
  for (const course of maps.values()) applyAwpModel(course);
  if (!old) return;
  for (const view of scenes.values()) view.releaseWeaponAsset?.(old);
  disposeLocalWeapon(old);
}
awpModelControl.onchange = () => {
  if (customAwpAsset) setAwpStatus('');
  setCustomAwp(null);
  saveSettings();
};
$('awp-import-glb').onclick = () => $('awp-glb-file').click();
$('awp-clear-glb').onclick = () => {
  if (!customAwpAsset) return;
  setCustomAwp(null);
  setAwpStatus(`Using built-in ${awpModelMode() === 'legacy' ? 'CS:GO (Legacy)' : 'CS2 (HD)'} AWP.`);
};
$('awp-glb-file').onchange = async () => {
  const input = $('awp-glb-file');
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const bytes = await file.arrayBuffer();
    const loaded = await loadLocalWeapon(bytes, { legacyPov: true, lightWeapon: nativeAssets.lightWeapon, textures: nativeAssets.textures });
    const asset = { ...loaded, firstPerson: loaded, cameraSpace: Boolean(loaded.scene.getObjectByName('CS2_FirstPerson')), displayName: file.name.replace(/\.glb$/i, '') };
    setCustomAwp(asset);
    setAwpStatus(`Loaded custom AWP: ${file.name}`);
  } catch (error) {
    setAwpStatus(error.message || 'Could not load custom AWP GLB.');
  }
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
function refreshShadingReadouts() {
  const temp = Math.round(prefs.shadingTemp * 100);
  $('shading-temp-val').textContent = temp > 0 ? `+${temp}` : `${temp}`;
  $('shading-contrast-val').textContent = `${Math.round(prefs.shadingContrast * 100)}%`;
  $('shading-saturation-val').textContent = `${Math.round(prefs.shadingSaturation * 100)}%`;
  $('shading-exposure-val').textContent = `${Math.round(prefs.shadingExposure * 100)}%`;
}
refreshShadingReadouts();
// The sliders grade everything alike: play, exports and the take that is open now.
function changeShading() {
  liveShading = shadingFromSettings(prefs);
  if (reviewing) { takeShading = liveShading; takeEditRevision += 1; noteTakeEdit(); }
  refreshShadingReadouts();
  needsDraw = true;
}
// An edited take keeps the shading it was saved with, whatever the sliders say now; this takes it off that take alone.
$('take-shading').onchange = () => {
  takeShading = $('take-shading').checked ? savedTakeShading : null;
  takeEditRevision += 1;
  motionBlurCut = needsDraw = true;
  noteTakeEdit();
};
function saveShading() {
  // The four are saved together: a lone one would read as a profile from when the warm grade was the default (shading.mjs).
  for (const name of SHADING_SETTINGS) savedSettingsJson.delete(name);
  saveSettings();
}
for (const name of ['temp', 'contrast', 'saturation', 'exposure']) {
  $(`shading-${name}`).oninput = changeShading;
  $(`shading-${name}`).onchange = saveShading;
}
for (const [id, shading] of [['shading-reset', WARM_SHADING], ['shading-neutral', NEUTRAL_SHADING]]) {
  $(id).onclick = () => {
    for (const [name, value] of Object.entries(settingsFromShading(shading))) settings.set(name, value);
    changeShading();
    saveShading();
  };
}
$('csgo-hud-color').onchange = () => { applyCsgoHudAppearance(); saveSettings(); };
$('csgo-hud-alpha').oninput = applyCsgoHudAppearance;
$('csgo-hud-alpha').onchange = saveSettings;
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

// Share the actual binding buttons and their capture handlers with the pause menu.
initUpdates(window.studio?.updates, () => atMenu && !busy && !restoringLibrary && !pendingTake);
const lobbySettings = $('lobby-settings');
const gameKeys = $('game-keybinds');
const sensitivityRow = $('cs-sensitivity-row');
const sensitivityHome = document.createComment('Mouse sensitivity');
sensitivityRow.before(sensitivityHome);
const keysHome = document.createComment('In-game keybinds');
gameKeys.before(keysHome);
$('lobby-settings-open').onclick = () => {
  sensitivityRow.hidden = false;
  $('lobby-bindings').append(sensitivityRow, gameKeys);
  lobbySettings.showModal();
};
$('lobby-settings-close').onclick = () => lobbySettings.close();
lobbySettings.onclose = () => {
  sensitivityHome.after(sensitivityRow);
  keysHome.after(gameKeys);
  binding = null;
  $('binding-status').textContent = 'Select a binding to change it.';
  refresh();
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
  if (binding?.action === 'msl') {
    if (code === 'Escape') {
      status.textContent = 'Binding canceled.';
    } else if (code === 'Backspace' || code === 'Delete') {
      mslKey = null;
      mslToggled = false;
      saveSettings();
      status.textContent = 'Cleared MSL hotkey.';
    } else if (!/^(Escape|Tab|Enter|Backquote|WheelUp|WheelDown)$/.test(code)) {
      mslKey = code;
      mslToggled = false;
      saveSettings();
      status.textContent = `MSL hotkey uses ${movementKeyLabel(code)}.`;
    } else {
      status.textContent = 'That input is reserved. Choose another input, or press Esc.';
      return;
    }
    binding = null;
    refresh();
    return;
  }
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
  if (action === 'aimToggle') toggleAimAssist();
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
  if (binding && event.target === $('lobby-settings-close')) return;
  if (binding) {
    consumeInput(event);
    capturedMouseButtons.add(code);
    captureBinding(code);
    return;
  }
  if (!active()) return;
  consumeInput(event);
  const matched = movementActionsForInput(bindings, code);
  if (mslKey && code === mslKey && prefs.msl.enabled && prefs.msl.mode !== 'always') {
    if (!matched.length) inputKeys.add(code);
    if (prefs.msl.enabled && prefs.msl.mode === 'toggle') {
      mslToggled = !mslToggled;
      toast(`MSL ${mslToggled ? 'ON' : 'OFF'}`, 0.9);
    }
  }
  if (matched.length) {
    if (inputKeys.has(code)) return;
    inputKeys.add(code);
    noteNullingPress(nullingState, bindings, code);
    for (const act of matched) pulseBinding(act, code);
  } else if (event.button === 2 && usesScope(weapon ?? (match ?? practiceLoadout).weapon)) {
    scopeRequested = true;
  } else if (event.button === 0 || (event.button === 2 && hasSecondaryFire())) {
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
  if (pendingTake && !$('take-popup').hidden && !busy && !devConsoleOpen && !document.querySelector('dialog[open]')) {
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
    else if (!event.shiftKey) record();
    return;
  }
  if (event.code === 'F8' && active() && practiceLoadout && !event.repeat) {
    event.preventDefault();
    startCalculatedRun();
    return;
  }
  if (event.code === 'Backquote' && !event.repeat && !atMenu && !reviewing && !document.querySelector('dialog[open]')
    && (!isTypingTarget(event.target) || event.target?.id === 'dev-console-input')) {
    event.preventDefault();
    setDevConsoleOpen(!devConsoleOpen);
    return;
  }
  if (devConsoleOpen) {
    if (event.code === 'Escape' && !event.repeat) {
      event.preventDefault();
      setDevConsoleOpen(false);
    }
    return;
  }
  if (event.code === 'Escape' && !event.repeat && !document.querySelector('dialog[open]')) {
    if (active()) { event.preventDefault(); overlay = 'settings'; unlock(); refresh(); return; }
    if (overlay === 'buy') { event.preventDefault(); if (setupPanel.escapeBuy()) return; overlay = 'settings'; refresh(); return; }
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
  noteNullingPress(nullingState, bindings, event.code);
  if (mslKey && event.code === mslKey && prefs.msl.enabled && prefs.msl.mode === 'toggle') {
    mslToggled = !mslToggled;
    toast(`MSL ${mslToggled ? 'ON' : 'OFF'}`, 0.9);
  }
  const boundActions = movementActionsForInput(bindings, event.code);
  if (boundActions.length) {
    for (const act of boundActions) pulseBinding(act, event.code);
    return;
  }

  if (event.code === 'KeyR') reload = true;
  else if (isSoloMap(map) && mode === 'practice' && ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7'].includes(event.code)) {
    if (event.code === 'Digit1') handleSaveCp();
    else if (event.code === 'Digit2') handleLoadCp();
    else if (event.code === 'Digit3') handleStepCp(-1);
    else if (event.code === 'Digit4') handleStepCp(1);
    else if (event.code === 'Digit5') handleUndoTp();
    else if (event.code === 'Digit6') handleToggleKzPause();
    else if (event.code === 'Digit7') handleKzRestart();
  }
  else if (event.code === 'KeyQ') {
    const ld = match ?? practiceLoadout;
    if (isSoloMap(map)) {
      weapon = ld.weapon === ld.meleeWeapon ? ld.sidearmWeapon : ld.meleeWeapon;
    } else if (weaponAvailable(lastWeaponSlot)) {
      weapon = lastWeaponSlot;
    }
  }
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
  else if (event.code === 'KeyJ') {
    const problem = rethrowGrenade();
    if (problem) toast(problem, 1.4);
  }
  else if (event.code === 'KeyY') cueBoost();
  else if (event.code === 'F6') toggleMoveRecorder();
  else if (event.code === 'F7') toggleRoutePlayback({ recordToTake: false });
  else if (event.code === 'F10') saveRollingClip();
  else if (event.code === 'KeyH') {
    const styles = offeredHudStyles(valorantInstalled());
    applyHudStyle(styles[(styles.indexOf(hudStyle) + 1) % styles.length]);
    toast(`HUD: ${$('hud-style').selectedOptions[0].textContent}`, 1.2);
  }
  else if (event.code === 'KeyK') pushTestKill();
  else if (event.code === 'Enter' && match) {
    // The armory is manual-only (B); a new round never opens it on its own.
    resetPosition();
  }
  else if (event.code === 'Enter' && (layer || practiceLoadout?.health <= 0)) resetPosition();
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

// A take for a map that is not here says so by the map's name, not by its number in the file.
function readTake(text) {
  try { return parseReplay(text, [...availableMapIds]); }
  catch (error) { throw new Error(missingTakeMapText(error, prepared.maps) ?? error.message, { cause: error }); }
}

async function openTakeText(text) {
  const parsed = readTake(text);
  const def = prepared.maps.find(row => row.id === parsed.mapId);
  if (def && !def.external) await ensureStartupDirectorArmory();
  if (def && !maps.has(def.id)) {
    const ok = await ensureMenuMap(def, { take: parsed });
    if (!ok) throw new Error(startupError || `Could not load ${def.name}.`);
  }
  if (def && !def.external) await readValorantPlayers();
  openReplay(parsed, { saved: true });
  const missingParts = def && missingPartsText(partsOf(maps.get(def.id)));
  if (missingParts) replayEditor.notify(missingParts);
}

// Started with a take (take-files.cjs launchTake): straight into its editor, at the time and camera asked for.
async function openLaunchTake() {
  try {
    const start = await window.studio?.launchTake?.();
    if (!start || !atMenu || busy) return;
    await openTakeText(start.text);
    if (start.seconds !== null) seekReview(start.seconds);
    // The free cam starts behind the player: its usual start is the picture before it, and there is none yet.
    const pose = start.camera === 'free' && replayEditor.gameView('follow', time);
    if (pose) replayEditor.flyFrom(pose);
    else if (start.camera) replayEditor.setMode(start.camera);
  } catch (error) {
    tell(error.message);
    startupError = error.message;
    refresh();
  }
}

// ── Take menu: every saved and recent take, to open, rename, copy or delete ──
const takeApi = window.studio?.takeManager ?? (window.studio?.listTakes ? readOnlyTakes(window.studio) : null);
// A Valorant map is only named while it is installed.
const takeMap = id => prepared.maps.find(def => def.id === id && (def.external || availableMapIds.has(id)));
const takeManager = takeApi ? createTakeManager($('take-manager'), {
  api: takeApi,
  open: async text => {
    try { await openTakeText(text); }
    catch (error) {
      tell(error.message);
      startupError = error.message;
      refresh();
    }
  },
  mapName: id => takeMap(id)?.name ?? 'Unknown map',
  mapPicture: id => { const def = takeMap(id); return def?.code ? mapPictureUrl(def) : null; },
  parseName: parseAutosaveName,
  emptyAction: () => atMenu ? { label: 'Pick a map', run: () => $('lobby-map-search').focus() } : { label: 'Close', run() {} },
  canOpen: () => !busy && !restoringLibrary,
  notify: message => { tell(message); refresh(); },
}) : null;
for (const id of ['lobby-takes', 'review-takes', 'settings-takes']) {
  $(id).hidden = !takeManager;
  $(id).onclick = () => {
    if (busy || restoringLibrary) return;
    takeManager?.show();
  };
}

elements.live.onclick = returnToSandbox;
pressTwice($('take-discard'), 'Press again to discard', () => {
  if (!freshTake || busy) return;
  // A copy still waiting to be written must not be written after all.
  takeAutosave.cancel();
  const name = takeAutosaveName;
  takeAutosaveName = null;
  returnToSandbox();
  removeKeptTake(window.studio?.takeManager, name).then(kept => { tell(kept ? 'Discarded. The copy is in the Recycle Bin.' : 'Discarded.'); },
    error => tell(`Could not remove the kept copy: ${error?.message ?? error}`));
}, { onAsk: () => tell('Discard this recording? Press Discard take once more. Its copy goes to the Recycle Bin.') });
elements.play.onclick = () => {
  reviewStop.clear();
  if (!playing) {
    // A loop plays from wherever the playhead is before its end; past it, and past the marks, it starts over.
    const loop = replay && loopSpan(replayEditor.film.loop, replayEditor.film.range, filmSeconds());
    if (loop ? time >= loop.end - 1e-3 : time >= trimOut || time < trimIn) time = loop ? loop.start : trimIn;
  }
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

function jumpToEvent(direction) {
  if (!replay) return;
  // In a film whose time was changed the highlights are where the outliner lists them.
  if (!replayEditor.clock.identity) {
    const times = (editorShell?.highlights ?? []).map(row => row.t);
    const next = direction > 0 ? times.find(t => t > time + 1e-3) : times.findLast(t => t < time - 1e-3);
    if (next !== undefined) return seekReview(next);
    return tell(direction > 0 ? 'No next highlight.' : 'No previous highlight.');
  }
  const target = neighbourHighlight(replay, Math.round(time * replay.tickRate), direction);
  if (target === undefined) tell(direction > 0 ? 'No next highlight.' : 'No previous highlight.');
  else seekReview(target / replay.tickRate);
}

function seekReview(seconds) {
  if (!replay) return;
  playing = false;
  reviewStop.clear();
  time = Math.min(filmSeconds(), Math.max(0, seconds));
  motionBlurCut = true;
  needsDraw = true;
  updateTimeline();
}

// The film's actors and cues: who is in the scene besides the ones the take recorded, and what goes off in it (staged-scene.mjs).
const actorHost = createActorHost({ replay: () => replay, film: () => replayEditor?.film, map: () => map,
  loadWeapon: async slot => { await ensureNativeMapWeapon(map, slot); trimNativeMapWeapons(); },
  loadFinish: async (slot, id) => await loadArmoryFinishLibrary() ? decodeFinish(slot, id) : null, ready: () => { needsDraw = true; } });
// Whom and what the film's cameras follow, and how far they can see.
const cameraHost = createCameraHost({ replay: () => replay, view: () => map && viewFor(map), map: () => map, ragdoll: () => replayEditor?.ragdoll,
  fov: () => isCounterStrikeMap(map) ? 90 : 77.4, botName: bot => replayVictimName(bot), actors: () => actorHost });
// The film's length or the playhead changed under the timeline, which is drawn again once the edit is done.
let filmBent = false;
// The export range that moving the marks took away: { range, take, marks }, the marks as they were before.
let rangeGaveWay = null;
replayEditor = createReplayEditor({
  $, stage, cameraSelect: elements.camera,
  enabled: () => reviewing && Boolean(replay) && !busy && !videoJob,
  currentTime: () => time,
  seek: seekReview,
  duration: () => replay ? replayDuration(replay) : 0,
  view: () => map && viewFor(map),
  changed: () => {
    needsDraw = true;
    motionBlurCut = true;
    takeEditRevision++;
    if (rangeGaveWay && exportMore.range === 'marks' && rangeGaveWay.take === replay && rangeGaveWay.marks === JSON.stringify(replayEditor.film.range ?? null)) {
      exportMore = { ...exportMore, range: rangeGaveWay.range };
      rangeGaveWay = null;
      saveSettings();
    }
    // The editor calls back here while it is still being built.
    if (replayEditor && replay && (syncMarks() || filmBent)) { filmBent = false; updateTimeline(); }
    noteTakeEdit();
    refreshVideoSummary();
  },
  // Whoever moves the marks wants them rendered: a range that ignores them gives way, until the marks are undone (`before`).
  rangeEdited: before => {
    if (exportMore.range !== 'film' && exportMore.range !== 'path') return;
    rangeGaveWay = before === undefined ? null : { range: exportMore.range, take: replay, marks: JSON.stringify(before) };
    exportMore = { ...exportMore, range: 'marks' };
    saveSettings();
    updateTimeline();
  },
  // The film's time changed: the playhead stays on its moment, and playback goes on from there.
  retimed: seconds => {
    filmBent = true;
    time = Math.min(filmSeconds(), Math.max(0, seconds));
    reviewStop.clear();
    placeTakeMarks();
  },
  // What the editor says goes in the status bar and over the picture, so a key press shows its effect.
  notify: message => { tell(message); editorToast(message); },
  // What belongs to this film's scene (lights, who is in focus or hidden) does not go on to the next take.
  saveLook: look => { editorLook = normalizeLook({ ...look, ...sceneSettings(DEFAULT_LOOK) }); saveSettings(); },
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
  subjectAt: cameraHost.subjectAt,
  eyesAt: cameraHost.eyesAt,
  chaseAt: cameraHost.chaseAt,
  downAt: (seconds, subject) => cameraHost.downAt(seconds, subject),
  highlights: () => (editorShell?.highlights ?? []).map(row => row.t),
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
editorShell = createEditorShell({ $, editor: replayEditor, seek: seekReview, foldNotes: () => exportPage?.notes() ?? {}, jumpToEvent: direction => { if (replay) jumpToEvent(direction); },
  playCineFromHere: () => playCineFromPlayhead(),
  previewSegment: () => previewSegment(),
  aspect: () => { const { width, height } = exportSettings(); return width / height; },
  redraw: () => { resized = true; needsDraw = true; } });

// Play Cine plays the camera path from the first camera key.
function playCine() {
  if (!replay || !replayEditor || busy || videoJob) return;
  if (!replayEditor.cineReady) return tell('Add two camera keyframes (K) first.');
  replayEditor.setMode('path');
  // The cine starts at its first camera key (inside the marks), not at the in mark: before that key there is no shot.
  seekReview(Math.min(trimOut, Math.max(trimIn, replayEditor.cineSpan.start)));
  if (!playing) elements.play.click();
}
// Shift+Space: Play Cine right from the playhead to the last key.
function playCineFromPlayhead() {
  if (!replay || !replayEditor || busy || videoJob) return;
  if (!replayEditor.cineReady) return tell('Add two camera keyframes (K) first.');
  const { start: firstKey, end: lastKey } = replayEditor.cineSpan;
  replayEditor.setMode('path');
  if (time >= lastKey - 1e-3) seekReview(firstKey);
  reviewStop.set(cineStop(time, lastKey, trimOut));
  if (!playing) { playing = true; motionBlurCut = true; updateTimeline(); }
}
// Ctrl+Space: Preview between selected camera keys (or current segment around playhead).
function previewSegment() {
  if (!replay || !replayEditor || busy || videoJob) return;
  const span = replayEditor.previewRange();
  if (!span) return tell('Add two camera keyframes (K) first.');
  replayEditor.setMode('path');
  seekReview(span.start);
  reviewStop.set(span.end);
  playing = true;
  motionBlurCut = true;
  updateTimeline();
}
// A move of the Shots page plays by itself, through the camera it was made for.
function playSpan(start, end) {
  if (!replay || busy || videoJob) return;
  seekReview(start);
  reviewStop.set(end);
  playing = true;
  motionBlurCut = true;
  updateTimeline();
}
$('play-cine').onclick = playCine;
$('cam-toggle').onclick = () => { replayEditor.toggleFilmCamera(); needsDraw = true; refresh(); };
// Slow motion, freezes, trimming, the loop and markers (time-tools.mjs), and the kills in the outliner.
// The export page marks its range in the timeline while it is open.
editorShell.onPage(() => updateTimeline());
createTimeTools({ $, editor: replayEditor, shell: editorShell, rate: $('rate'), soundMode: $('sound-slow'), backMode: $('sound-back'),
  clips: what => killClips((editorShell?.highlights ?? []).filter(row => row.type.startsWith('kill') === (what !== 'movement')), filmSeconds()).map(clip => [clip.start, clip.end]) });
const momentsPanel = createMomentsPanel({ $, editor: replayEditor, replay: () => replay, weaponName: weaponBaseName, victimName: replayVictimName, scopeOnly: scopeOnlyAim,
  showTime: () => editorShell.showTrack('time'), shoot: (kind, moment, options) => shotTools.clipMoment(kind, moment, options),
  addToList: ({ moments, at, name }, slow) => renderList.add({ name, time: clipTime(replayEditor.film.time, moments, replayDuration(replay), { slow, at }) }) });
// The film's cameras, paths and lenses (camera-tools.mjs), and shots, recipes and recording (shot-tools.mjs).
const cameraTools = createCameraTools({ $, editor: replayEditor, shell: editorShell, actors: cameraHost.actors, clear: cameraHost.clear, throws: () => takeThrows(replay) });
createCameraPlaces({ editor: replayEditor, shell: editorShell, mapName: () => map?.id });
// Several films of one take (film-versions.mjs), and arrangements of the window.
createVersionsPanel({ editor: replayEditor });
createWorkspaceLayouts({ editor: replayEditor, shell: editorShell });
// Focus, styles, lights, effects on kills, the feel of the camera and look shaders (look-tools.mjs).
lookTools = createLookTools({ $, editor: replayEditor, shell: editorShell, actors: cameraHost.actors, redraw: () => { needsDraw = true; },
  kills: () => replay ? takeCuesOf(replay, replayEditor.clock, replayEditor.film.actors, actorHost.placeOf).kills : [], subjectAt: cameraHost.subjectAt, playing: () => playing,
  testShader: code => testLookShader(renderer, code), meter: meterFrame, hold: async run => { await holdEditor(run); monitorPipeline?.release(); }, camera: () => viewFor(map)?.cameraState?.(), sun: () => viewFor(map)?.sunInfo?.() });
const shotTools = createShotTools({ $, editor: replayEditor, shell: editorShell, actors: cameraHost.actors, clear: cameraHost.clear, mapName: () => map?.id,
  kills: () => takeKills(replay).flatMap(kill => replayEditor.clock.occurrences(kill.t).map(({ f }) => ({ t: f, bot: kill.bot }))),
  playing: () => playing, play: on => { if (playing !== on) elements.play.click(); }, playSpan,
  output: () => { const { width, height } = exportSettings(); return { width, height }; },
  async saveText({ extension, data, suffix }) {
    if (!window.studio?.save) return null;
    const saved = await window.studio.save({ extension, kind: 'camera', data, name: takeName(suffix) });
    if (saved) showRevealButton();
    return saved;
  } });
// Actors and what goes off in the scene (actor-tools.mjs, cue-tools.mjs).
const actorToolsHost = {
  replay: () => replay, actors: actorHost, botCount: () => takeBotCount(replay), botName: replayVictimName, camera: () => viewFor(map).camera, subjectAt: cameraHost.subjectAt,
  teams: () => Boolean(map?.teamModels), whyNoActor: () => partsOf(map).players ? '' : missingPartsText({ ...partsOf(map), guns: true }), agents: () => [...$('lobby-agent').options].map(option => [option.value, option.textContent]),
  // The grenades are cues.
  // `kept` is the slot something already uses: it stays in the list when its gun is not there.
  weapons: kept => [...new Set([...(map?.nativeArmory?.entries.keys() ?? [...localWeapons.keys(), ...stockWeaponRecords.keys()]), ...(WEAPONS[kept] ? [kept] : [])])]
    .map(slot => [slot, weaponFor(map, slot)]).filter(([, weapon]) => weapon && weapon.category !== 'Grenade')
    .map(([slot, { name, melee }]) => [slot, name, Boolean(melee)]).sort((a, b) => Number(a[2]) - Number(b[2]) || a[1].localeCompare(b[1])),
  finishes(slot) {
    if (!map?.nativeArmory) return null;
    if (!armoryFinishLibrary) { void loadArmoryFinishLibrary().then(library => { if (library) actorTools.pick(actorTools.picked); }); return null; }
    return armoryFinishRecords(slot).map(({ id, name }) => ({ id: String(id), name }));
  },
  moments: () => takeKills(replay).map(kill => kill.t),
  async takes() {
    const api = window.studio?.takeManager;
    if (!api) throw new Error('Saved takes need the desktop app.');
    return (await api.list()).rows.filter(row => row.valid !== false && row.mapId === replay?.mapId && row.name !== takeAutosaveName).sort((a, b) => b.modified - a.modified).map(row => ({
      name: row.recent ? 'Recent take' : row.name, detail: `${row.seconds ? `${clock(row.seconds)} · ` : ''}${new Date(row.modified).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}`,
      open: async () => readTake((await api.read(row.id)).text) }));
  },
  record: startLayer,
};
const actorTools = createActorTools({ editor: replayEditor, shell: editorShell, host: actorToolsHost });
createCueTools({ editor: replayEditor, shell: editorShell, host: actorToolsHost, actors: actorTools });
createHintBar({ status: $('status'), hint: $('ed-hint'), editor: replayEditor, keymap, state() {
  const { mode, selection, film } = replayEditor;
  return { rendering: Boolean(videoJob), picking: stageThings.picker !== null, dragging: replayEditor.dragging, looking: $('stage').classList.contains('free-look'), recording: shotTools.recording,
    picked: Object.values(selection).some(picks => picks?.times?.length), noShots: editorShell.showing('moves') && !film.shots, freeEmpty: mode === 'free' && !film.camera.keys.length, free: mode === 'free', path: mode === 'path' };
} });
createEditorSettings({ $, keymap, registry: replayEditor.registry });
// For checks: where the free cam is.
window.strafeEditorCamera = () => replayEditor.freeCamera;
window.strafeEditorWorkspace = () => workspace.checks;

// The transport's part of the editor's keyboard (editor-keyboard.mjs); the camera, key and undo commands are the editor's own.
// A step with Shift held is a whole second.
const reviewStep = shift => shift ? 1 : 1 / replay.tickRate;
replayEditor.keyboard.handle({
  play: () => elements.play.click(),
  playCine,
  playCineHere: playCineFromPlayhead,
  previewSegment,
  stepBack: ({ shift }) => seekReview(time - reviewStep(shift)),
  stepForward: ({ shift }) => seekReview(time + reviewStep(shift)),
  toIn: () => seekReview(trimIn),
  toOut: () => seekReview(trimOut),
  markIn: () => $('mark-in').click(),
  markOut: () => $('mark-out').click(),
  markKills: () => $('trim-kills').click(),
  markCine: () => $('trim-cine').click(),
  highlightPrev: () => jumpToEvent(-1),
  highlightNext: () => jumpToEvent(1),
});
elements.seek.oninput = () => {
  const wasPlaying = playing;
  playing = false;
  reviewStop.clear();
  time = Number(elements.seek.value);
  motionBlurCut = true;
  if (wasPlaying) updateTimeline();
  else updatePlayhead();
};
function markAtPlayhead(edge) {
  if (!replay) return;
  const { trimIn: start, trimOut: end } = placeTrimMark(edge, time, trimIn, trimOut, filmSeconds(), replay.tickRate);
  replayEditor.editRange(edge === 'in' ? 'Mark in' : 'Mark out', { in: start, out: end });
  updateTimeline();
}
$('mark-in').onclick = () => markAtPlayhead('in');
$('mark-out').onclick = () => markAtPlayhead('out');
// One click to a frag clip: the marks wrap every kill in the take, and the playhead waits at the in mark. In a take without kills they
// wrap its bhops and bugs.
$('trim-kills').onclick = () => {
  if (!replay) return;
  const kills = takeKills(replay);
  const rows = editorShell?.highlights ?? [], shown = rows.filter(row => row.type.startsWith('kill'));
  const moves = !kills.length && killWindow(rows, filmSeconds());
  if (moves) {
    replayEditor.editRange('Set in/out to movement', { in: moves.start, out: moves.end });
    seekReview(trimIn);
    return tell(`Mark in and out: ${clock(trimIn)} to ${clock(trimOut)}.`);
  }
  const span = killWindow(replayEditor.clock.identity ? kills : shown, filmSeconds());
  if (!span) return tell(kills.length ? 'The kills of this take are trimmed out.' : 'No kills in this take.');
  replayEditor.editRange('Set in/out to kills', { in: span.start, out: span.end });
  seekReview(trimIn);
  tell(`Mark in and out: ${clock(trimIn)} to ${clock(trimOut)}, ${kills.length} ${kills.length === 1 ? 'kill' : 'kills'}.`);
};
// The marks wrap the camera path (first to last key), so Render video covers just the keyed shot.
$('trim-cine').onclick = () => {
  if (!replay) return;
  const keys = replayEditor?.cameraKeys ?? [];
  if (!keys.length) return tell('No camera keyframes. Press K in Free cam.');
  const duration = filmSeconds();
  const times = keys.map(key => key.t).filter(Number.isFinite);
  const first = Math.max(0, Math.min(duration, ...times));
  const last = Math.min(duration, Math.max(0, ...times));
  if (last - first < 1 / replay.tickRate) return tell('Add a second camera keyframe first.');
  replayEditor.editRange('Set in/out to camera path', { in: first, out: last });
  seekReview(trimIn);
  tell(`Mark in and out: ${clock(trimIn)} to ${clock(trimOut)}.`);
};
$('trim-reset').onclick = () => {
  if (!replay) return;
  replayEditor.editRange('Reset in/out', null);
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
    const duration = filmSeconds();
    const minStep = 1 / replay.tickRate;
    const applyPointer = clientX => {
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return;
      const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const targetSeconds = frac * duration;
      const start = edge === 'in' ? Math.max(0, Math.min(targetSeconds, trimOut - minStep)) : trimIn;
      const end = edge === 'out' ? Math.min(duration, Math.max(targetSeconds, trimIn + minStep)) : trimOut;
      // One drag is one step.
      replayEditor.editRange(edge === 'in' ? 'Mark in' : 'Mark out', { in: start, out: end }, { gesture: `mark-${edge}` });
      time = edge === 'in' ? trimIn : trimOut;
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

// What files of this take are called: the name typed on the Export page, or the map, what happens between the marks and the day. The main
// process adds a number when a file of that name is there.
const fileNames = new WeakMap();
function fallbackFileName() {
  if (!replay || !replayEditor) return '';
  const { start, end } = currentExportSpan(), film = replayEditor.clock;
  const within = t => film.occurrences(t).some(({ f }) => f >= start - 1e-6 && f <= end + 1e-6);
  const kills = takeKills(replay).filter(kill => within(kill.t)).length;
  const run = kills ? null : takeMovement(replay).filter(({ events }) => events.some(({ t }) => within(t))).sort((a, b) => b.events.length - a.events.length)[0];
  return exportNameFor({ map: replay.mapId, kills, movement: run?.title.split(',')[0] });
}
const takeName = (suffix = '') => [fileNames.get(replay) || fallbackFileName(), suffix].filter(Boolean).join(' ');

// The saved take carries the camera path, look and trim so it reopens exactly as it was left. Only the edit is
// stringified here: the frames' text is kept per take (take-autosave.mjs).
function takeTextWithCurrentEdit() {
  return takeText.text(replay, currentEdit());
}

async function saveFile(extension, data, suffix, sidecar) {
  const quick = extension === 'png' && $('video-quick-save').checked;
  const saved = await window.studio.save({ extension, data, name: takeName(suffix), quick, sidecar });
  tell(saved ? `Saved ${saved}.` : 'Save canceled.');
  if (saved) showRevealButton(extension === 'mp4' || extension === 'webm');
}
// Show in folder opens the last file this session saved; it appears once there is one.
function showRevealButton(video = false) {
  if (window.studio?.revealLastSave) $('video-reveal').hidden = false;
  // Pictures and folders are only shown in their folder.
  $('video-open').hidden = !video || !window.studio?.openLastVideo;
}
$('video-open').onclick = () => { window.studio?.openLastVideo?.().catch(error => tell(plainError(error))); };
$('video-reveal').onclick = () => { void window.studio?.revealLastSave?.(); };
elements['review-save'].onclick = async () => {
  busy = true;
  refresh();
  try { await saveFile('json', takeTextWithCurrentEdit(), 'take'); }
  catch (error) { tell(error.message); }
  finally { busy = false; refresh(); }
};
function exportSettings() {
  const fps = $('video-fps').value === 'custom' ? exportMore.fps : Number($('video-fps').value);
  const speed = VIDEO_SPEEDS.includes(Number($('video-speed').value)) ? Number($('video-speed').value) : 1;
  const { width, height } = $('video-resolution').value === 'custom' ? exportMore : videoSize(Number($('video-resolution').value), $('video-aspect').value);
  const fade = id => FADE_CHOICES.includes(Number($(id).value)) ? Number($(id).value) : 0;
  return { fps, speed, width, height, quality: $('video-quality').value, playerHud: $('video-player-hud').checked, playerHudLook: hudLook(hudStyle, prefs, plainHud()), holds: $('video-holds').checked, speedo: $('video-speedo').checked,
    audio: $('video-audio').checked, crosshair: $('video-crosshair').checked,
    killFeed: $('video-killfeed').checked, jump: exportMore.hudJump, hud: { place: exportMore.hudPlace, size: exportMore.hudSize, plain: exportMore.hudPlain },
    blend: normalizeBlend(Number($('video-blend').value), Number($('video-shutter').value)),
    supersample: [1, 1.5, 2, 3].includes(Number($('video-supersample').value)) ? Number($('video-supersample').value) : 1,
    fadeIn: fade('video-fade-in'), fadeOut: fade('video-fade-out'),
    caption: { text: '', place: 'lower-left', timing: 'clip' },
    format: exportMore.format, layers: exportMore.layers, depthFar: exportMore.depthFar, centerShutter: exportMore.centerShutter };
}

// The take's sounds for [trimIn, trimOut] on the export's time map, or null when there are none. They are heard from the
// camera the clip is drawn with, and slow motion treats them as the Slow motion setting says.
async function exportAudio(timeMap, duration, start = trimIn, end = trimOut) {
  const { clock: filmClock } = replayEditor;
  const cues = soundCuesFor(replay);
  const placed = filmClock.identity ? exportCueTimes(cues, start, end, timeMap) : filmCueTimes(cues, filmClock, start, end, timeMap);
  if (!filmClock.identity && prefs.soundBack !== 'mute') placed.push(...backCueTimes(cues, filmClock, start, end, timeMap));
  const rateOf = row => worldSound.rateFor(row.speed ?? timeMap.speed ?? 1);
  if (!placed.some(rateOf)) return null;
  await cueSounds.load(placed.map(({ cue }) => cue));
  const own = (cue, row) => {
    const rate = rateOf(row);
    const clip = rate ? cueSounds.clipFor(cue) : null;
    return clip && { ...clip, rate: (clip.rate ?? 1) * rate, gain: (clip.gain ?? 1) * (cue.kind === undefined ? prefs.soundWeapons : prefs.soundSteps) };
  };
  const ears = {};
  const listenerAt = seconds => {
    const pose = sampleReplay(replay, takeAt(seconds), SMOOTH);
    return listenerFor(pose, setFrameCamera(pose, replayEditor.cameraFor(seconds)), ears);
  };
  return mixTakeAudio(placed, duration, own, { speed: timeMap.speed, world: await worldSound.prepareMix(placed, { timeMap, listenerAt }) });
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

/** How long something is, as the clock writes it but to the nearest hundredth: 1.4999 s is 1.50, not 1.49. */
function lengthClock(seconds) { return clock(seconds + 0.005); }
function refreshVideoSummary() {
  refreshExportPreset();
  showRenderRange();
  const summary = $('video-summary');
  if (!summary) return;
  if (!replay || !reviewing) {
    summary.textContent = '';
    return;
  }
  // The editor calls back here while it is still being built.
  if (!replayEditor || !exportPage) return;
  const settings = exportSettings();
  const { fps, speed, width, height } = settings;
  const span = currentExportSpan();
  const seconds = Math.max(0, span.end - span.start) / speed;
  $('video-shutter').disabled = settings.blend.samples === 1;
  // Size-capped renders say whether the marked range fits; a long one needs a shorter range or a bigger cap.
  const cap = settings.format === 'mp4' && VIDEO_SIZE_TARGETS[settings.quality];
  const fit = cap && { megabytes: cap / 1e6, fits: sizedVideoBitrate(cap, seconds, { audio: settings.audio, width, height, fps }).fits };
  summary.textContent = exportSummary({ ...settings, seconds, fit }, lengthClock);
  exportPage.refresh();
  workspace?.refresh();
}

// Shows the render's framing over the viewport (vertical and square renders crop the sides) and the speed counter.
let lastHudState = '';
function refreshReviewOverlays(pose, choice) {
  const guide = $('frame-guide');
  const settings = exportSettings();
  const stageAspect = stageWidth / Math.max(1, stageHeight);
  const aspect = settings.width / settings.height;
  guide.hidden = aspect >= stageAspect - 0.01;
  if (!guide.hidden) guide.style.width = `${(100 * aspect / stageAspect).toFixed(2)}%`;
  const hud = $('review-hud');
  const state = clipHudState(pose, settings, null, hudMode(choice));
  hud.hidden = !state.player && !state.holds && state.speed === null && state.keys === null && !state.jump && !state.crosshair && !state.killFeed && !state.caption;
  if (hud.hidden) return;
  // The HUD covers the exported framing, at the same proportions the render uses.
  const cssHeight = stageHeight;
  const cssWidth = Math.min(stageWidth, cssHeight * aspect);
  const ratio = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(cssWidth * ratio));
  const h = Math.max(1, Math.round(cssHeight * ratio));
  const caption = state.caption && `${state.caption.text}:${state.caption.place}:${state.caption.alpha.toFixed(2)}`;
  const key = `${w}x${h}:${state.player?.key ?? ''}:${state.speed}:${state.holds?.held}/${state.holds?.hit}:${state.jump}:${state.hud?.place}${state.hud?.size}${state.hud?.plain}:${caption}:${state.crosshair ? JSON.stringify([state.crosshair, state.spread]) : ''}:` +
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
    ...noticeWeapon(kill.weapon), headshot: kill.headshot, penetrate: kill.wallbang, noscope: scopeOnlyAim(kill.weapon) && !kill.scoped,
    inAir: kill.inAir, local: 'killer', alpha: Math.round(kill.alpha * 100) / 100,
  }));
  return entries.length ? entries : null;
}

function speedUnits(pose) { return Math.round(Math.hypot(pose.vx ?? 0, pose.vz ?? 0) * SOURCE_UNITS_PER_METER); }

let hudFont;
// The player's own HUD over a take (player-hud.mjs): its pictures, and a radar of its own beside the one of the running game.
const redrawTakeHud = () => { lastHudState = ''; needsDraw = true; };
const hudPictures = createHudPictures({ changed: redrawTakeHud });
const takeRadar = { canvas: null, callout: { textContent: '' }, radar: createRadar({ changed: redrawTakeHud }) };
// A canvas only has a typeface that was asked for. The heavy one is for the player's own name in the kill feed.
const HUD_FACES = ['700 44px Stratum2', '900 20px Stratum2'];
const loadHudFaces = () => Promise.all(HUD_FACES.map(face => document.fonts.load(face).catch(() => {})));
let hudFace;
// A function of its own: the export's settings are read while the page still starts.
function plainHud() { return document.documentElement.classList.contains('plain-hud'); }
const mapCode = target => target.code ?? standardMaps.find(entry => entry.id === target.id)?.code ?? '';
const takeWeaponLabel = slot => {
  // What the gun in the picture wears: the editor's Skins list goes before what was recorded.
  const id = replayEditor.finishes?.[slot] ?? replay.weaponFinishes?.[slot], records = armoryFinishLibrary?.get?.(slot) ?? armoryFinishLibrary?.[slot];
  return tacticalLabel(weaponBaseName(slot), id == null ? null : records?.find(entry => String(entry.id) === String(id))?.name);
};
/** The style the HUD is drawn in over a take: the one for playing, or null for the one of Valorant maps, which is only a page. */
const takeHudStyle = ({ style } = { style: hudStyle }) => style === 'valorant' ? isCounterStrikeMap(map) || map?.team ? 'indicators' : null : style;

// `look` is the HUD as it was chosen when the film was put on the render list, or as it is now (hud-style.mjs hudLook).
function playerHudOver(pose, seconds, skip, look, holds) {
  const style = takeHudStyle(look);
  if (!style) return null;
  hudFace ??= loadHudFaces().then(redrawTakeHud);
  const model = playerHud(replay, pose, seconds, { style, csMap: isCounterStrikeMap(map), solo: Boolean(isSoloMap(map)), prefs: look.prefs, skip, holds, radar: true,
    itemFor: slot => weaponFor(map, slot), labelFor: takeWeaponLabel, iconFor: scaleformWeaponIconUrl,
    color: look.color, alpha: look.alpha, plain: look.plain });
  if (!model) return null;
  const { callout, radar } = takeRadar;
  const drawRadar = size => {
    const target = takeRadar.canvas ??= new OffscreenCanvas(size, size);
    if (target.width !== size || target.height !== size) { target.width = target.height = size; radar.invalidate(); }
    const allies = alliedBotCount(replay.frames[0]);
    radar.draw({ canvas: target, context: target.getContext('2d'), callout }, { csgo: true, map, code: mapCode(map), pose, ...model.radar,
      utility: utilityOnRadar(map, takeTimeline(takeEventRows(actorHost.scene.take(replay)), replay.tickRate), seconds, { teamOf: actor => actor < allies ? 0 : 1,
        shotsOf: decoy => decoy.shots ??= decoyShots(decoy.seed, weaponFor(map, decoy.weapon)) }) });
    return target;
  };
  // The name of the place is found as the radar is drawn.
  const round = model.radar && { draw: drawRadar, label: () => { drawRadar(takeRadar.canvas?.width ?? 284); return callout.textContent; } };
  return { key: playerHudKey(model, pose), indicated: style === 'indicators' || isCounterStrikeMap(map), room: (width, height) => hudRoom(model, width, height),
    draw: (context, width, height) => drawPlayerHud(context, model, width, height, { pictures: hudPictures, radar: round, font: hudFont }) };
}
// What the HUD needs before a frame with it is saved: the typeface, every picture it can show and the map's radar.
async function loadTakeHud({ plain } = hudLook(hudStyle, prefs, plainHud()), style = hudStyle) {
  if (takeHudStyle({ style }) !== 'csgo') return;
  const slots = new Set(replay.frames.map(frame => frame.weapon));
  for (const [, row] of replay.hud?.rows ?? []) for (const name of ['primary', 'sidearm', 'melee', 'grenade']) if (row[name] >= 0) slots.add(row[name]);
  await Promise.all([loadHudFaces(), !isSoloMap(map) && takeRadar.radar.load(mapCode(map)),
    hudPictures.load([...[...slots].map(scaleformWeaponIconUrl), plain ? noticeIconUrl('icon_headshot') : KILL_PIP, ...plain ? [] : [BULLET, EMBLEMS.ct, EMBLEMS.t]])]);
}

// How far the player's own crosshair was open. A take that does not know the gun's error then has it closed.
function takeCrosshairSpread(pose, seconds) {
  const hud = hudAt(replay, Math.min(replay.frames.length - 1, seconds * replay.tickRate));
  if (!hud) return 0;
  return crosshairSpread(crosshair.config, { speed: Math.hypot(pose.vx ?? 0, pose.vz ?? 0), grounded: Boolean(pose.grounded), sinceShot: pose.fireAge,
    bloom: hud.bloom === NO_BLOOM ? undefined : hud.bloom * (crosshair.config.screenHeight ?? 1080) / 1080 });
}

// What the clip HUD shows for a pose: the player's own HUD, the speed counter, the held binds, the crosshair in first person
// and the caption. `clipTime` ({ seconds, duration } into the rendered clip) times a start or end caption; without it the caption shows in full. `mode` is the camera mode drawn. Nothing is there twice:
// what is asked for by itself keeps its own place and leaves the player's HUD.
function clipHudState(pose, { playerHud: ownHud, playerHudLook: look = hudLook(hudStyle, prefs, plainHud()), speedo, holds, jump, hud, crosshair: withCrosshair, killFeed, caption }, clipTime = null,
  mode = elements.camera.value) {
  hudFont ??= getComputedStyle($('ind-speed')).fontFamily || 'Verdana';
  const alpha = caption?.text ? clipTime ? captionAlpha(clipTime.seconds, clipTime.duration, caption.timing) : 1 : 0;
  const seconds = pose.replayTime ?? time;
  const worn = Boolean(ownHud && replay && mode === 'pov');
  const player = worn ? playerHudOver(pose, seconds, { speed: speedo, jump }, look, holds) : null;
  // Like the live crosshair: hidden for unscoped snipers, while scoped, and after death.
  const aiming = (withCrosshair || worn) && mode === 'pov' && !scopeOnlyAim(pose.weapon) && !pose.scopeLevel && !pose.scoped && !(pose.health <= 0);
  const jumped = jump && replay ? jumpShown(takeJumps(replay), seconds) : null;
  // The indicators have them already.
  const binds = holds && replay && !player?.indicated ? holdsAt(replay, Math.min(replay.frames.length - 1, seconds * replay.tickRate)) : null;
  return {
    player, speed: speedo ? speedUnits(pose) : null, jump: jumped && jumpText(jumped), mayJump: Boolean(jump && replay), hud,
    holds: binds,
    crosshair: aiming && crosshairVisible(crosshair.config) ? crosshair.config : null, spread: aiming && worn ? takeCrosshairSpread(pose, seconds) : 0,
    killFeed: (killFeed || (worn && takeHudStyle(look) === 'csgo')) && replay ? clipKillFeed(seconds) : null,
    caption: alpha > 0 ? { text: caption.text, place: caption.place, alpha } : null,
    font: hudFont,
  };
}

// The lines under two checkboxes of the HUD tab: what this take or this HUD cannot show.
function takeHudNotes() {
  if (!replay) return {};
  const old = !hasHudLog(replay), notes = {};
  if (old && $('video-holds').checked) notes.holds = 'This older take has no key hints.';
  if (!$('video-player-hud').checked) return notes;
  if (!takeHudStyle()) notes.playerHud = 'The match HUD is not shown in videos, only the crosshair.';
  else if (takeHudStyle() === 'csgo') { if (old) notes.playerHud = 'This older take has no ammo, armour, money and score.'; }
  else if (old && (takeHudStyle() === 'indicators' || isCounterStrikeMap(map))) notes.playerHud = 'This older take has no jump stats or key hints.';
  else if (takeHudStyle() === 'clean' && !isCounterStrikeMap(map)) notes.playerHud = 'On this map the Clean HUD is only the crosshair.';
  return notes;
}

// The overlays go by what the film shows, not by the camera list: a cut to first person has its crosshair, several cameras at once none.
const hudMode = choice => choice?.split ? 'split' : choice?.mode ?? elements.camera.value;
// Several cameras at once (split-view.mjs): the same moment drawn once for each, at a panel's size. `draw(view)` draws one of them.
let splitView;
function drawSplit({ layout, views }, draw) {
  const plan = (splitView ??= createSplitView()).begin(renderer, layout, views.length);
  try { for (const [i, choice] of views.entries()) { draw(choice); splitView.keep(renderer, i, plan); } } finally { splitView.end(renderer, plan); }
}

// `seconds` is film time: the camera is there, the take where the film's clock says.
let lastExportSeconds = 0;
let lastExportCut;
function exportPose(seconds, frameIndex, playbackMotionBlur, frameKind = 'export', panel = 0) {
  const { clock: filmClock } = replayEditor;
  const replayTime = filmClock.takeAt(seconds);
  const cut = frameIndex === 0 || filmClock.cutBetween(lastExportSeconds, seconds);
  lastExportSeconds = seconds;
  const pose = finishFramePose(sampleReplay(replay, replayTime, SMOOTH), frameKind, frameSettings(playbackMotionBlur),
    { time: replayTime, cameraTime: seconds, cut });
  const choice = replayEditor.cameraFor(seconds);
  // A cut to another camera starts the motion blur afresh, like a cut in the take.
  if (choice.cut !== lastExportCut) pose.motionBlurReset = true;
  lastExportCut = choice.cut;
  return { pose, mode: setFrameCamera(pose, choice.split?.views[panel] ?? choice), hud: hudMode(choice) };
}

// Opens the destination first, then streams encoded data into it, so long and 4K renders never sit in memory. `opened` hears the file
// name when it opens and { saved } when it is finished; `beside` names a layer that goes next to the video just saved.
function videoStreamFactory(name, opened, { quick, sidecar, beside }) {
  if (!window.studio?.openVideoStream) return undefined;
  return extension => {
    let token;
    return new WritableStream({
      async start() {
        const file = await window.studio.openVideoStream({ name, extension, quick, beside, takeKey: takeAutosaveName });
        if (!file) throw new DOMException('Save canceled.', 'AbortError');
        token = file.token;
        opened(file);
      },
      async write(chunk) { await window.studio.writeVideoStream(token, chunk.position, chunk.data); },
      async close() { opened({ saved: await window.studio.closeVideoStream(token, true, sidecar) }); },
      async abort() { if (token) await window.studio.closeVideoStream(token, false).catch(() => {}); },
    });
  };
}
// The look preset written beside an export, so a clip's effects can be imported again.
const lookSidecar = clip => JSON.stringify(replayEditor.presetFile(clip), null, 2);

// Draws what is saved (film-export.mjs) with this page's renderer: video already pauses the regular frame loop, and reusing its
// context means the map and armory never need a second set of GPU buffers during an export.
const filmExport = createFilmExport({
  renderer, exportPose, splitAt: seconds => replayEditor.cameraFor(seconds).split, shotAround: seconds => replayEditor.shotAround(seconds), knifeForPlayback, clipHudState, exportAudio, lookSidecar, applyLook,
  view: () => viewFor(map), mapId: () => map.id, duration: () => replayEditor.duration, motionBlur: () => reviewMotionBlurControl.valueAsNumber,
  plainLook: view => { if (appliedLooks.get(view) !== DEFAULT_LOOK) { view.setLook(DEFAULT_LOOK); appliedLooks.set(view, DEFAULT_LOOK); } },
  applyFrame: (view, scale, { samples } = {}) => samples === undefined ? applyFrame(view, scale)
    : view.setFrame?.(framePipeline ??= createFramePipeline(), normalizeFrameSettings({ mode: 'off', scale, sharpness: 0, samples })),
  prepare: async ({ killFeed, playerHud: ownHud, playerHudLook: look }) => {
    await ensureDirectorPlayerModels(replay);
    if (killFeed || ownHud) { await noticeIconsReady; await preloadNoticeIcons(); await loadHudFaces(); }
    if (ownHud) await loadTakeHud(look, look?.style);
  },
  usesUtility: () => takeTimeline(takeEventRows(actorHost.scene.take(replay)), replay.tickRate).effects.length > 0,
  freeMemory: () => window.studio?.freeMemory?.() ?? Infinity,
  videoStream: videoStreamFactory,
  async ffmpeg(details) {
    const file = await window.studio.ffmpeg.open({ ...details, takeKey: takeAutosaveName });
    if (!file) throw new DOMException('Save canceled.', 'AbortError');
    return { write: frame => window.studio.ffmpeg.write(file.token, frame), close: (commit, sidecar) => window.studio.ffmpeg.close(file.token, commit, sidecar) };
  },
  // The kills and markers a clip covers, by the second of the clip they are at.
  events: ({ start, end, timeMap }) => [...takeKills(replay).flatMap(kill => replayEditor.clock.occurrences(kill.t).map(({ f }) => ({ f, kind: 'kill', name: weaponBaseName(kill.weapon) }))),
    ...replayEditor.film.markers.map(marker => ({ f: marker.t, kind: 'marker', name: marker.name }))]
    .filter(event => event.f >= start && event.f < end).sort((a, b) => a.f - b.f).map(({ f, ...event }) => ({ ...event, seconds: timeMap.outputTimeAt(f) })),
  async openFolder(details) {
    const folder = await window.studio.exportFolder.open({ ...details, takeKey: takeAutosaveName });
    if (!folder) throw new DOMException('Save canceled.', 'AbortError');
    return { write: (name, data) => window.studio.exportFolder.write(folder.token, name, data), close: commit => window.studio.exportFolder.close(folder.token, commit) };
  },
});

// What went wrong, without the words the runtime puts before an error of the main process.
const plainError = error => /ENOSPC/.test(error.message) ? 'The disk is full. Free some space or choose another folder.'
  : error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
// Shared setup and teardown for renders: pauses playback, shows the progress bar and arms Cancel.
async function runRenderJob(job) {
  playing = false;
  busy = true;
  videoJob = new AbortController();
  const { signal } = videoJob;
  $('progress-box').hidden = false;
  elements.progress.value = 0;
  $('progress-eta').textContent = '';
  const began = performance.now();
  let stopped = true;
  taskbarStep = -1;
  elements.cancel.disabled = false;
  refresh();
  // The names and handles over the picture go now: nothing draws the editor's own frame until the render is done.
  workspace.afterFrame();
  try {
    await job(signal);
    stopped = signal.aborted;
  } catch (error) {
    stopped = signal.aborted || error?.name === 'AbortError';
    tell(`${signal.aborted ? 'Render canceled.' : error?.name === 'AbortError' ? 'Save canceled.' : plainError(error)}${error?.kept ? ` ${error.kept} is complete.` : ''}`);
  } finally {
    endExportFrames();
    videoJob = null;
    $('progress-box').hidden = true;
    busy = false;
    refresh();
    // The list was drawn while the films of the render were on, with nothing to press.
    renderList.refresh();
    exportPage.afterSave();
    // A render worth waiting for says that it is over, also when it failed.
    void window.studio?.renderStatus?.(stopped || performance.now() - began < 5000 ? {} : { done: $('status').textContent }).catch(() => {});
  }
}
// A supersampled export's screen targets are several times the live size; live frames allocate their own again.
function endExportFrames() {
  framePipeline?.release();
  resized = true;
  needsDraw = true;
}
// Keeps the editor still while a single frame is drawn at the export's size.
async function holdEditor(run) {
  if (!replay || busy) return null;
  busy = true;
  refresh();
  try { return await run(); }
  finally {
    endExportFrames();
    busy = false;
    refresh();
  }
}
// The taskbar button fills up in whole percents: every step is a call to the main process.
let taskbarStep = -1;
const showProgress = state => {
  elements.progress.value = ((state.pass - 1) * state.frames + state.frame) / (state.passes * state.frames);
  $('progress-eta').textContent = progressText(state, clock);
  const step = Math.floor(100 * ((state.clip ?? 1) - 1 + elements.progress.value) / (state.clips ?? 1));
  if (step !== taskbarStep) { taskbarStep = step; void window.studio?.renderStatus?.({ progress: step / 100 }).catch(() => {}); }
};
async function saveStill({ clean = false, quick = $('video-quick-save').checked, scale = 1 } = {}) {
  if (!replay || busy) return;
  const at = time;
  const settings = exportSettings();
  const draw = signal => filmExport.renderStill(settings, at, { scale, clean, signal, progress: (frame, frames) => showProgress({ frame, frames, pass: 1, passes: 1 }) });
  const save = async still => {
    const saved = await window.studio.save({ extension: 'png', data: still.bytes, name: takeName('frame'), quick, sidecar: lookSidecar({ start: at, end: at + 1e-3 }) });
    if (saved) showRevealButton();
    replayEditor.notify(saved ? `Saved ${saved} (${still.width}×${still.height}).` : 'Save canceled.');
  };
  // A large still takes several draws: it gets the progress bar and Cancel.
  if (scale > 1) await runRenderJob(async signal => save(await draw(signal)));
  else await holdEditor(async () => save(await draw())).catch(error => tell(error.message));
}
exportPage = createExportPage({ $, editor: replayEditor, host: {
  settings: exportSettings, hudNotes: takeHudNotes, openPage: id => editorShell.openPage(id), more: () => exportMore, span: () => currentExportSpan(), spanOf: currentExportSpan,
  setMore: patch => { if (patch.range) rangeGaveWay = null; exportMore = normalizeExportMore({ ...exportMore, ...patch }); saveSettings(); },
  changed: () => { needsDraw = true; updateTimeline(); editorShell.refreshLayout(); renderList?.refresh(); },
  // The finished frame is the one Render video would draw.
  previewFrame: (...args) => holdEditor(async () => {
    const camera = elements.camera.value;
    elements.camera.value = filmedCamera();
    try { return await filmExport.previewFrame(...args); } finally { elements.camera.value = camera; }
  }),
  exporter: filmExport, clock, currentTime: () => time, maxSize: renderer.capabilities.maxTextureSize, saveStill,
  freeMemory: () => window.studio?.freeMemory?.() ?? 0, name: () => ({ typed: fileNames.get(replay) ?? '', fallback: fallbackFileName() }),
  setName: text => { if (replay) fileNames.set(replay, cleanExportName(text)); },
  copyStill: () => holdEditor(async () => {
    const still = await filmExport.renderStill(exportSettings(), time, { clean: true });
    await window.studio.copyImage(still.bytes);
    replayEditor.notify(`Copied the frame (${still.width}×${still.height}).`);
  }).catch(error => tell(error.message)),
  saveThumbnail: () => runRenderJob(async signal => {
    tell('Rendering the thumbnail layers…');
    const saved = await filmExport.renderThumbnail(exportSettings(), time, { name: takeName('layers'), quick: $('video-quick-save').checked, signal });
    showRevealButton();
    replayEditor.notify(`Saved the folder ${saved}: frame, players, background, matte and depth.`);
  }),
  savePicture: (bytes, layer) => holdEditor(() => saveFile('png', bytes, layer)).catch(error => tell(error.message)),
} });
refreshVideoSummary();

// ── The render list (render-list.mjs) ──
// Puts another film on for a render: its take, its map and its edit, everything it needs loaded.
async function showFilm(take, edit, saved = true) {
  const def = prepared.maps.find(row => row.id === take.mapId);
  if (def && !def.external) await ensureStartupDirectorArmory();
  if (def && !maps.has(def.id) && !await ensureMenuMap(def, { take })) throw new Error(startupError || `Could not load ${def.name}.`);
  const target = maps.get(take.mapId);
  // openReplay would load them too, but gives the editor back once they are there.
  if (target?.nativeArmory) await Promise.allSettled(takeArmorySlots(take).filter(slot => target.nativeArmory.entries.has(slot) && !target.weapons.has(slot)).map(slot => ensureNativeMapWeapon(target, slot)));
  openReplay(take, { saved, edit });
  // A render is going on: nothing may be changed until it is over.
  busy = true;
  refresh();
  await syncTakeFinishTextures();
}
// Runs `job`, which may put other films on, and brings this one back with its history, playhead and view.
async function borrowEditor(job) {
  const kept = { take: replay, edit: currentEdit(), saved: !freshTake, at: time, back: replayEditor.keepFilm() };
  let shown = null;
  const show = async ({ take, edit }) => { if (shown?.take === take && shown.edit === edit) return; await showFilm(take, edit); shown = { take, edit }; };
  try { return await job(show); }
  finally {
    if (shown) {
      await showFilm(kept.take, kept.edit, kept.saved);
      kept.back();
      time = kept.at;
    }
  }
}
// The takes of rows from an earlier start are read when they are needed; the last one stays while the list is worked through.
let listTake = null;
async function takeOfRow({ take, ref }) {
  if (take) return take;
  if (replay && autosaveName(replay, replayDuration(replay)) === ref.key) return replay;
  if (listTake?.key === ref.key) return listTake.take;
  for (const file of takeFilesOf(ref, (await window.studio.takeManager.list()).rows)) {
    const found = readTake((await window.studio.takeManager.read(file.id)).text);
    if (autosaveName(found, replayDuration(found)) === ref.key) { listTake = { key: ref.key, take: found }; return found; }
  }
  throw new Error('Its take is gone.');
}
// Through the camera the film was looked through when it was added.
function listCamera({ camera, pose }) {
  if (camera === 'free' && pose) replayEditor.flyFrom(pose); else if (camera) elements.camera.value = camera;
}
const renderList = createRenderList({ $, editor: replayEditor, host: {
  settings: exportSettings, clock,
  capture(clip) {
    if (layer) return 'Finish the recording first.';
    // A clip of the film is the film with its time cut down to it, and all of that.
    const film = clip && { ...retimeFilm(replayEditor.film, clip.time, replayDuration(replay)).film, look: replayEditor.film.look, range: undefined, loop: undefined };
    const span = film ? { start: 0, end: createFilmClock(clip.time, replayDuration(replay)).duration } : currentExportSpan();
    if (span.error) return span.error;
    const version = replayEditor.film.versions?.find(row => !row.edit)?.name;
    const shading = shownShading(), camera = clip ? elements.camera.value : filmedCamera();
    return { name: (clip?.name ?? `${map.name} ${clock(span.start)}${version ? ` ${version}` : ''}`).slice(0, 40), take: replay,
      ref: { key: autosaveName(replay, replayDuration(replay)), map: replay.mapId, frames: replay.frames.length },
      edit: film ? replayEditor.snapshot(shading ? { shading } : undefined, film) : currentEdit(), span: { start: span.start, end: span.end }, settings: exportSettings(),
      camera, ...(camera === 'free' && { pose: replayEditor.freeCamera }) };
  },
  async find(refs) {
    const { rows } = await window.studio.takeManager.list();
    return refs.map(ref => takeFilesOf(ref, rows).length > 0);
  },
  // A take that was never saved is kept under Recent takes, or the row would have nothing to come back to.
  async keep({ ref, take }) {
    try {
      const { rows } = await window.studio.takeManager.list();
      if (!takeFilesOf(ref, rows).length && replay === take) await window.studio.autosaveTake(ref.key, takeTextWithCurrentEdit());
    } catch (error) { tell(plainError(error)); }
  },
  async open(row) {
    try {
      const take = await takeOfRow(row);
      // On the take that is open it is one more edit, so what was there is one undo away.
      if (take === replay) {
        const { versions: _versions, ...edit } = filmFromEdit(row.edit, { look: editorLook });
        replayEditor.edit('Open from render queue', edit);
        listCamera(row);
      } else {
        await showFilm(take, row.edit);
        listCamera(row);
        busy = false;
      }
      seekReview(Math.min(filmSeconds(), row.span.start));
      replayEditor.notify(`${row.name} opened. Add it again to update the queue.`);
    } catch (error) { busy = false; tell(plainError(error)); } finally { listTake = null; needsDraw = true; refresh(); }
  },
  blocked: ({ span, settings }) => exportPage.blocked({ settings, span }),
  async renderEach(rows) {
    let result = null;
    await runRenderJob(async signal => {
      tell(`Rendering ${rows.length} ${rows.length === 1 ? 'video' : 'videos'}…`);
      result = await borrowEditor(show => renderEach(rows, { signal, progress: showProgress, async render(row, { progress }) {
        const reason = exportPage.blocked(row);
        if (reason) throw new Error(reason);
        await show({ take: await takeOfRow(row), edit: row.edit });
        listCamera(row);
        signal.throwIfAborted();
        return filmExport.renderClip(row.settings, row.span, { name: cleanExportName(row.name) || 'film', quick: true, signal, progress });
      } }));
      listTake = null;
      const { saved, failed, done, canceled } = result;
      if (saved.length) showRevealButton(done.at(-1).settings.format !== 'png');
      tell(`${canceled ? 'Stopped. ' : ''}Saved ${saved.length} of ${rows.length}${saved.length ? `: ${saved.join(', ')}` : ''}.${failed.map(({ row, error }) => ` ${row.name}: ${plainError(error)}`).join('')}`);
    });
    return result?.done ?? null;
  },
  async renderOne(rows, joint) {
    const settings = exportSettings();
    await runRenderJob(signal => borrowEditor(async show => {
      tell(`Rendering ${rows.length} videos into one…`);
      const made = await filmExport.renderParts(settings, rows.map(row => ({ ...row.span, open: async () => { await show({ take: await takeOfRow(row), edit: row.edit }); listCamera(row); } })), { name: takeName('film'), quick: $('video-quick-save').checked, signal, progress: showProgress, joint });
      listTake = null;
      if (made.result) await saveFile(made.result.extension, made.result.bytes, 'film');
      else tell(`Saved ${made.saved ?? 'the video'}.${made.note}`);
      if (made.saved) showRevealButton(settings.format !== 'png');
    }));
  },
} });

// The camera monitor's small picture: the film's own camera, drawn with a pipeline of its own at a third of the size before the
// editor's frame goes over it.
let monitorPipeline;
const MONITOR_FRAME = normalizeFrameSettings({ mode: 'off', scale: 1, sharpness: 0, samples: 2, resolution: 0.35 });
function drawFilmView(choice, seconds) {
  const takeTime = takeAt(seconds);
  const pose = sampleReplay(replay, takeTime, SMOOTH);
  const knife = knifeForPlayback(pose);
  if (knife?.ready && !knife.asset && !knife.error) return false;
  if (knife) pose.weaponAsset = knife.asset ?? stockWeapons.get(FIREFLY_SLOT);
  finishFramePose(pose, 'still', frameSettings(0), { time: takeTime, cameraTime: seconds, cut: true });
  pose.monitor = pose.throttleSunShadow = true;
  const view = viewFor(map);
  applyLook(view, 0, seconds);
  view.setFrame?.(monitorPipeline ??= createFramePipeline(), MONITOR_FRAME);
  if (choice.split) drawSplit(choice.split, one => view.draw(renderer, pose, setFrameCamera(pose, one), takeTime));
  else view.draw(renderer, pose, setFrameCamera(pose, choice), takeTime);
  return true;
}
// A small picture of a film second, to measure how bright it is (look-tools.mjs).
let meterCanvas;
function meterFrame(seconds) {
  if (!drawFilmView(replayEditor.cameraFor(seconds), seconds)) return null;
  const context = (meterCanvas ??= new OffscreenCanvas(64, 36)).getContext('2d', { willReadFrequently: true });
  context.drawImage(renderer.domElement, 0, 0, 64, 36);
  return context.getImageData(0, 0, 64, 36);
}
workspace = createWorkspace({ $, stage, editor: replayEditor, host: {
  canvas: renderer.domElement, settings: exportSettings, start: () => trimIn, camera: () => viewFor(map).camera, cast: actorHost.probe.cast,
  playing: () => playing, togglePlay: () => elements.play.click(), mode: () => elements.camera.value, aim: cameraTools,
  playerPath: createPlayerPath({ editor: replayEditor, replay: () => replay, kills: () => takeKills(replay).map(kill => kill.t) }), drawFilmView, releaseFilmView: () => monitorPipeline?.release(),
  fullScreen: async on => Boolean(await window.studio?.setFullScreen?.(on)), redraw: () => { needsDraw = true; },
} });

elements.video.onclick = () => {
  const reason = exportPage.blocked();
  if (reason) return replayEditor.notify(reason);
  exportPage.refresh();
  const { warning } = exportPage;
  const camera = elements.camera.value;
  elements.camera.value = filmedCamera();
  void runRenderJob(async signal => {
    const settings = exportSettings();
    const span = currentExportSpan();
    tell(`Rendering ${settings.width}×${settings.height} at ${settings.fps} fps…${warning && ` ${warning}`}`);
    const clip = await filmExport.renderClip(settings, span, { name: takeName(settings.format === 'png' ? 'frames' : ''), quick: $('video-quick-save').checked, signal, progress: showProgress });
    elements.cancel.disabled = true;
    if (clip.result) {
      await saveFile(clip.result.extension, clip.result.bytes, '', lookSidecar(span));
      if (clip.note) tell(clip.note.trim());
      return;
    }
    tell(`Saved ${clip.saved ?? 'the video'}.${clip.note}`);
    if (clip.saved) showRevealButton(settings.format !== 'png');
  }).finally(() => { elements.camera.value = camera; needsDraw = true; refresh(); });
};
$('video-still').onclick = () => void saveStill({ scale: exportMore.stillScale });
// A long render is not thrown away by one stray click.
pressTwice(elements.cancel, 'Stop the render?', () => videoJob?.abort());

// ── Map & Asset Bootstrapping ──
async function ensureMenuMap(definition, { take } = {}) {
  const takeOnly = Boolean(take);
  cancelGraphicsWarmup();
  startupError = '';
  lobbyIssue = null;
  releaseUnusedMaps(definition.id);
  // World detail was changed since this map was loaded.
  if (![undefined, $('world-detail').value].includes(maps.get(definition.id)?.worldDetail)) evictMap(definition.id);
  nativeAssets.startIdle();
  if (maps.has(definition.id)) {
    refresh();
    scheduleMapGraphicsWarmup(maps.get(definition.id));
    return true;
  }
  const began = loadingScreen.begin(definition, { mode: takeOnly ? 'Opening a take' : '' });
  busy = true;
  startupError = `Loading ${definition.name}…`;
  refresh();
  try {
    await loadAdditionalMap(definition, undefined, take);
    startupError = '';
    return true;
  } catch (error) {
    // The lobby shows what to do; the exact reason stays readable here.
    console.warn(`${definition.name} did not load.`, error);
    lobbyIssue = { ...mapProblem(error, definition), mapId: definition.id };
    // Trying again would start the map, not the take that asked for it.
    if (takeOnly) lobbyIssue.actions = lobbyIssue.actions.filter(action => action !== 'retry');
    startupError = `${lobbyIssue.title}. ${lobbyIssue.text}`;
    return false;
  } finally {
    busy = false;
    refresh();
    if (began) endLoadingScreen();
    if (!startupError && atMenu && maps.has(definition.id)) {
      scheduleMapGraphicsWarmup(maps.get(definition.id));
    }
  }
}
// With nothing installed there is no choice: the lobby shows Mirage, the first map a new player gets.
const mirage = standardMaps.find(row => row.id === 'local-mirage');
const chosenMap = () => standardMaps.find(row => row.id === $('map-choice').value) ?? mirage;

function setMapChoices(selected) {
  const select = $('map-choice');
  const list = availableStandardMaps();
  syncGameChoices();
  select.replaceChildren(...list.map(row => new Option(row.name, row.id)));
  if (list.some(row => row.id === selected)) select.value = selected;
  else if (list.length) select.value = (list.find(row => row.external) ?? list[0]).id;
}

// Folders in the maps folder that hold a map cs-sim does not know. The list says so, or they would seem to be lost.
let otherMapFolders = [];
const readOtherMaps = async () => await window.studio?.listOtherMaps?.().catch(() => []) ?? [];

// Looks for map packs added since the lobby opened. `asked`: the player pressed Check again and gets an answer.
async function refreshMenuMapChoices(asked = false) {
  if (restoringLibrary || !atMenu || busy) return;
  const [listed, others] = await Promise.all([window.studio.listDirectorMaps().catch(() => []), readOtherMaps()]);
  const installed = listed.filter(id => lobbyMapIds.has(id) && !setupPanel.making(id));
  if (!atMenu) return;
  otherMapFolders = others;
  const added = installed.filter(id => !availableMapIds.has(id));
  if (added.length) {
    const selected = chosenMap().id;
    for (const id of added) availableMapIds.add(id);
    setMapChoices(availableMapIds.has(selected) ? selected : preferredMapId);
    lobbyIssue = null;
    if (added.some(setupPanel.makes)) reloadDue = true;
  } else if (asked) lobbyIssue = { text: 'No new map packs were found.', actions: ['folder', 'check'] };
  if (added.length || asked) refresh();
}

window.addEventListener('focus', () => void refreshMenuMapChoices());

// A map or a weapon was made while the page was open. Its pictures, sounds and tables were asked for when they were not there yet, so the page starts
// again: in the lobby, and only while nothing else is going on.
let reloadDue = false;
function reloadForNewMap() {
  if (!reloadDue || !atMenu || busy || restoringLibrary || setupPanel.picking || document.querySelector('dialog[open]')) return;
  reloadDue = false;
  saveSettings();
  window.studio?.reload?.();
}
document.addEventListener('close', reloadForNewMap, true);

$('map-choice').onchange = () => {
  preferredMapId = chosenMap().id;
  lobbyIssue = null;
  startupError = '';
  saveSettings();
  cancelGraphicsWarmup();
  releaseUnusedMaps();
  refresh();
};

// ── The lobby's map picker, picture, loading screen and problems (map-browser.mjs, map-loading.mjs) ──
const mapBrowser = createMapBrowser({
  search: $('lobby-map-search'), chips: $('lobby-map-filters'), missingToggle: $('lobby-map-missing'), grid: $('map-cards'),
  maps: standardMaps, state: mapBrowserState,
  onChoose: row => pickLobbyMap(row.id),
  onPlay: () => $('play-haven').click(),
  onMissing: row => {
    if (setupPanel.makes(row.id)) { lobbyIssue = null; void setupPanel.show(row.code); return; }
    lobbyIssue = mapProblem('not installed', row);
    refresh();
  },
  onChange: saveSettings,
  onOpenFolder: window.studio?.openMapsFolder && openMapsFolder,
  onCheck: () => void refreshMenuMapChoices(true),
  onSetup: () => { lobbyIssue = null; void setupPanel.show(); },
});
const setupPanel = createSetupPanel({
  api: window.studio?.setup, root: $('lobby-setup'), line: $('lobby-setup-line'), live: $('lobby-setup-live'),
  onChange: refresh, onLeave: () => mapBrowser.focus(), onBegin: () => mapBrowser.hideMissing(), onReady: () => void refreshMenuMapChoices(),
  onFiles: () => { reloadDue = true; reloadForNewMap(); }, onList: () => mapBrowser.showMissing(),
  kinds: ARMORY_CATEGORIES.map(({ label, weaponCategories }) => ({ label, has: slot => weaponCategories.includes(WEAPONS[slot]?.category) })),
});
const showMapHero = createMapHero({ hero: $('lobby-hero'), title: $('lobby-map-title'), about: $('lobby-map-about'), record: $('lobby-map-pb') });
const loadingScreen = createLoadingScreen($('loading-screen'));
const showLobbyProblem = createProblemBox($('lobby-problem'), {
  // A failed map change in the pause menu also ends here, with the map that was played still picked: try the other one.
  retry: () => {
    const id = lobbyIssue?.mapId;
    if (id && id !== chosenMap().id && availableMapIds.has(id)) pickLobbyMap(id);
    $('play-haven').click();
  },
  check: () => void refreshMenuMapChoices(true),
  folder: window.studio?.openMapsFolder && openMapsFolder,
});
function pickLobbyMap(id) {
  $('map-choice').value = id;
  $('map-choice').dispatchEvent(new Event('change'));
}
function openMapsFolder() {
  window.studio?.openMapsFolder?.().catch(error => { lobbyIssue = { text: error.message }; refresh(); });
}
// The loading screen stays up until the first frame behind it has been drawn.
const endLoadingScreen = () => requestAnimationFrame(() => requestAnimationFrame(() => loadingScreen.end()));

function refreshLobby(row) {
  const installed = availableMapIds.has(row.id);
  $('play-haven').disabled = busy || restoringLibrary || !installed;
  $('play-sub').textContent = restoringLibrary ? 'Loading…' : busy ? 'Preparing…' : `Play ${row.name}`;
  $('lobby-map-search').placeholder = availableMapIds.size > 1 ? `Search ${availableStandardMaps().length} maps` : 'Search maps';
  $('haven-status').textContent = restoringLibrary ? 'Looking for installed maps…' : '';
  $('haven-status').hidden = !restoringLibrary;
  const text = settingsError || startupError;
  showLobbyProblem(busy || restoringLibrary ? null : lobbyIssue ?? (text ? { text } : null));
  if (elements.buy.hidden) setupPanel.closeBuy();
  setupPanel.update({ visible: atMenu && !restoringLibrary, hasMaps: availableMapIds.size > 0, playing: !atMenu });
  $('lobby-browser').classList.toggle('is-setting-up', setupPanel.open);
  mapBrowser.update({ visible: atMenu && !setupPanel.open, installed: availableMapIds, selectedId: row.id, disabled: busy || restoringLibrary, setup: setupPanel.offered, makes: setupPanel.available ? setupPanel.makes : null, unknown: otherMapFolders });
  reloadForNewMap();
  if (atMenu) showMapHero(row, jumpRecord(jumpPbs, row.id));
}

$('play-haven').onclick = async () => {
  const definition = chosenMap();
  if (busy || restoringLibrary || !availableMapIds.has(definition.id)) return;
  cancelGraphicsWarmup();
  nativeAssets.stopIdle();
  lobbyIssue = null;
  startupError = '';
  const resident = maps.get(definition.id);
  const began = !warmedMapCourses.has(resident) && loadingScreen.begin(definition, {
    mode: definition.solo ? 'Practice' : lobbyMode === 'match' ? '1v5 bots' : 'Practice', resident: Boolean(resident) });
  try {
    await playChosenMap(definition);
  } catch (error) {
    console.error(`${definition.name} did not start.`, error);
    lobbyIssue = { ...mapProblem(error, definition), mapId: definition.id };
    busy = false;
    refresh();
  } finally {
    if (began) endLoadingScreen();
  }
};

// Which of the parts a map plays with are on this computer.
const partsOf = course => {
  const valorant = !isCounterStrikeMap(course);
  return { valorant, guns: valorant ? localWeapons.size > 0 : !withoutGuns(course), players: ['t', 'ct'].every(side => hasPlayers(course, side, valorantPlayers)) };
};
// Whether the prepared Valorant pack holds players; null until a Valorant map asked.
let valorantPlayers = null;
async function readValorantPlayers() {
  const info = await window.studio.listDirectorPlayers?.().catch(() => null);
  valorantPlayers = Boolean(info?.agents?.length);
}
// Guns or players that are not there are said once, after the line that opens a round.
function tellMissingParts(course) {
  const missing = missingPartsText(partsOf(course));
  toastNext = missing ? [missing, 8] : null;
  if (missing && !toastUntil) toastUntil = simulated + 0.4;
}
/** Whether the player's enemies, or with `own` his own side, can be drawn. Without them nobody is put on the map. */
const canShowSide = (course, own = false) => hasPlayers(course, (course?.team === 'ct') === own ? 'ct' : 't', valorantPlayers);

async function playChosenMap(definition) {
  if (!definition.external) {
    // Valorant maps play with the prepared Valorant weapons, which are only read when one is started.
    busy = true;
    refresh();
    try { await Promise.all([ensureStartupDirectorArmory(), readValorantPlayers()]); } finally { busy = false; }
    const missing = missingStartupAssets();
    if (missing.length) {
      startupArmoryPromise = undefined;
      startupError = '';
      throw new Error(missing[0]);
    }
  }
  if (!maps.has(definition.id) && !await ensureMenuMap(definition)) return;
  mapBrowser.played(definition.id);
  const course = maps.get(definition.id);
  // The map's weapon sounds start decoding now, during loading, rather than at spawn (startSession asks for the same
  // list again, which is then already under way).
  void sfx.setMapWeaponAudio(course.weaponAudio ?? []);
  const solo = Boolean(definition.solo);
  const sessionCourse = selectCourseTeam(course, solo ? 'ct' : $('lobby-team').value);
  let phaseStart = performance.now();
  if (!solo) await prepareSavedWeapons(sessionCourse, lobbyMode);
  measureLoad('saved-weapons', phaseStart);
  if (course && !warmedMapCourses.has(course)) {
    const view = viewFor(course);
    phaseStart = performance.now();
    if (course.nativeArmory) {
      await view?.prewarm?.(renderer, { uploadTextures: true, budgetMs: 45, foreground: true }).catch(() => {});
    }
    measureLoad('prewarm', phaseStart);
    phaseStart = performance.now();
    prepareMapGraphics(course);
    measureLoad('first-draw', phaseStart);
    releaseMapTextureSources(view);
  }
  if (course.nativeArmory) {
    // Gloves chosen in the lobby reach a map that stayed loaded here.
    await ensureGloveLayers(definition);
    viewFor(course)?.setGloveStyles?.(gloveStylesForView());
    // Upload the loaded weapons behind the loading status instead of in the first seconds of play. A warmed weapon is
    // remembered by model only, so it is warmed with the session's team arms and gloves.
    phaseStart = performance.now();
    await viewFor(course)?.warmHotbar(renderer, [...course.weapons.keys()], sessionCourse.team, { foreground: true });
    measureLoad('weapon-graphics', phaseStart);
  }
  phaseStart = performance.now();
  startSession(course, solo ? 'practice' : lobbyMode);
  measureLoad('start-session', phaseStart);
  // Nobody is drawn before his model is there, so the round waits for them.
  if (!definition.external) await ensureDirectorPlayerModels();
  if (course.nativeArmory) {
    trimNativeMapWeapons();
    // Warm any remaining starting armory slots (e.g. AWP, grenade, off-side pistol) right after spawn.
    if (!solo && !nativeAssets.memoryIsLow()) {
      const deferred = CS_STARTING_ARMORY.filter(slot => !course.weapons.has(slot) && course.nativeArmory.entries.has(slot));
      if (deferred.length) {
        void warmDeferredWeapons(course, deferred);
      }
    }
  }
  lock();
}

// A CS map's scene and large layers come as pack URLs (read-director-map's locateLarge) and are fetched here, off the
// main thread, rather than deserialised from one IPC reply. GLBs and WAVs are read whole; images and JSON stay Blobs,
// which their decoders take as they are.
function fetchLocatedRecords(records) {
  return Promise.all(records.map(async located => {
    // The world's texture files stay on disk: they are read in pieces, straight to the graphics card (map-world.mjs).
    if (typeof located.url !== 'string' || located.stream) return located;
    const { url, size, ...record } = located;
    const arrived = loadingScreen.file(size);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`A map file changed while loading (${response.status}). Try again.`);
    const bytes = /\.(glb|wav)$/i.test(record.relativePath) ? await response.arrayBuffer() : await response.blob();
    if ((bytes.byteLength ?? bytes.size) !== size) throw new Error('A map file changed while loading. Try again.');
    arrived();
    return { ...record, bytes };
  }));
}

function localFiles(selected, rawMapAssets = false) {
  return selected.map(({ relativePath, bytes, sceneSha256, skyPart, skyEmission,
    weaponSlot, weaponName, weaponOffset, weaponPovSlot, audioSlot, audioAction, teamModel,
    gloveLayer, gloveLayerSha256, stream, url, size }) => {
    if (stream) return worldStreamFile({ relativePath, url, size, bytes });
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
  const playerClipsFile = layer('source-clips', 'player.json');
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
  return { sceneSha256: model.sceneSha256, terrainBase, colourFiles, skyModel, skyTexture, skyParts, fogFile, emissiveManifest, emissiveMasks, sunFile, sitesFile, traversalFile, playerClipsFile, propFiles, lightmapFile, skyPanoramaFile, environmentFile, bakedLightingFile, sunShadowFile, irradianceRgbmFile, stationaryFiles, ...worldLayerFiles(files, prefix) };
}

// Keep a playable native loadout ready; read each additional model only when it is needed.
const CS_STARTING_ARMORY = Object.freeze([0, 1, USP_SLOT, FIREFLY_SLOT, 34, 35]);
const CS_WORLD_MODEL_TEXTURES = { maxPixels: 10 * 1024 ** 2, maxColorSize: 1024, maxNormalSize: 512, maxDataSize: 512 };
const CS_HELD_MODEL_TEXTURES = { maxPixels: 22 * 1024 ** 2, maxColorSize: 2048, maxNormalSize: 2048, maxDataSize: 1024 };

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

// The CS2 models every map shares (weapons, agents, hands, gloves) and the weapon sounds: native-assets.mjs owns them and
// releases what no map, loadout, take or armory card uses, so changing maps never re-reads or re-uploads identical files.
const nativeAssets = createNativeAssets({
  freeMemory: () => window.studio?.freeMemory?.(),
  inLobby: () => atMenu, isBusy: () => busy || restoringLibrary,
  detachWeapon: detachNativeWeapon,
  releaseAudio: entries => sfx.releaseMapWeaponAudio(entries),
  releaseSpares: () => {
    releaseSpareFinishTextures(0);
    releaseGloveTextures(Object.values(gloveStylesForView()), 0);
  },
});

// A shared weapon is about to be released. Its paint kit comes off first (finish textures belong to the finish library),
// then every loaded map and its view let go of it.
function detachNativeWeapon(asset) {
  for (const [slot, entry] of [...weaponFinishHandles]) if (entry.asset === asset) restoreWeaponFinish(slot);
  for (const course of maps.values()) {
    viewFor(course)?.releaseWeaponAsset(asset);
    for (const [slot, held] of [...course.weapons ?? []]) if (held === asset) course.weapons.delete(slot);
  }
}

// The GPU copy of a shared model's textures is the only one drawing reads: close the decoded ones once they are uploaded.
let nativeSourcesClosing = false, nativeSourcesDue = false;
let lastReviewUpload = -1;
async function releaseNativeTextureSources() {
  nativeSourcesDue = true;
  if (nativeSourcesClosing) return;
  nativeSourcesClosing = true;
  try {
    // Weapons uploaded while a pass runs are not in it, so it goes round once more for them.
    while (nativeSourcesDue) {
      nativeSourcesDue = false;
      await nativeAssets.textures.closeUploaded(texture => renderer.properties.get(texture).__version === texture.version,
        { nextFrame: () => new Promise(resolve => requestAnimationFrame(resolve)) });
    }
  } finally { nativeSourcesClosing = false; }
}


// The weapons a CS map's sessions always need: they stay loaded with the map.
const mapWeaponSlots = definition => definition.solo ? [USP_SLOT, 1, FIREFLY_SLOT] : CS_STARTING_ARMORY;
const neededModels = () => ['t', 'ct', 'ct-hands', ...neededGloveLayers()];

function neededGloveLayers() {
  const styles = gloveStylesForView();
  return [...new Set([styles.ct, styles.t].map(style => gloveLayerFor(style)))]
    .filter(layer => PAINT_LAYER_IDS.has(layer)).map(layer => `glove-${layer}`);
}

// Reads the glove models the chosen styles need and the session does not hold yet (one layer is about 25 MB decoded, so
// the other six stay in the pack). A pack without the chosen layer draws the shared sporty one instead.
async function ensureGloveLayers(definition) {
  if (!definition?.external) return;
  const read = async names => {
    if (!names.length || !window.studio.readDirectorMapModels) return;
    const files = localFiles(await fetchLocatedRecords(await window.studio.readDirectorMapModels(definition.id, names)), true);
    await Promise.all(files.map(loadNativeModel));
  };
  try {
    const layers = neededGloveLayers();
    if (maps.has(definition.id)) nativeAssets.holdMap(definition.id, { weapons: mapWeaponSlots(definition), models: neededModels() });
    await read(nativeAssets.missingModels(layers));
    await nativeAssets.modelsReady(layers);
    if (nativeAssets.missingModels(layers).length) {
      if (maps.has(definition.id)) nativeAssets.holdMap(definition.id, { weapons: mapWeaponSlots(definition), models: [...neededModels(), 'glove-sporty'] });
      await read(nativeAssets.missingModels(['glove-sporty']));
    }
  } catch (error) {
    console.warn('The chosen gloves could not be loaded.', error);
  }
}
const loadNativeModel = file => nativeAssets.loadModelFile(file, { held: CS_HELD_MODEL_TEXTURES, world: CS_WORLD_MODEL_TEXTURES });

// Loads the weapons of `slots` that are not loaded or on their way, in one pack read. Resolves to [slot, asset or null] rows.
function loadNativeWeapons(definition, slots, weaponAudio = nativeAssets.weaponAudio ?? []) {
  const missing = slots.filter(slot => !nativeAssets.knowsWeapon(slot));
  const started = performance.now();
  const pairs = missing.length ? readMapArmoryRecords(definition.id, missing).then(records => {
    measureLoad(`weapon-read ${missing.join(',')}`, started);
    return mapWeaponFiles(localFiles(records, true));
  }) : Promise.resolve([]);
  return Promise.all(slots.map(async slot => {
    try {
      return [slot, await nativeAssets.loadWeapon(slot, async () => {
        const pair = (await pairs).find(([file]) => file.weaponSlot === slot);
        if (!pair) return null;
        const buildStart = performance.now();
        const built = await loadMapWeapon(definition, ...pair, weaponAudio, nativeAssets.lightWeapon, nativeAssets.textures);
        measureLoad(`weapon-build ${slot}`, buildStart);
        if (slot === AWP_SLOT) built?.[1].firstPerson?.setPainted?.(awpModelMode() === 'hd');
        return built?.[1] ?? null;
      })];
    } catch (error) {
      console.error(`Armory slot ${slot} could not be loaded.`, error, error?.cause);
      return [slot, null];
    }
  }));
}

// Names what this session uses and releases what nothing does, least recently used first, once the shared models no
// longer fit their memory budget. Weapons that still fit stay loaded, so buying one again is instant.
function trimNativeMapWeapons() {
  if (!map?.nativeArmory) return;
  const { pending } = map.nativeArmory;
  const loadouts = [match, practiceLoadout, liveReturnSnapshot?.match, liveReturnSnapshot?.practiceLoadout].filter(Boolean);
  nativeAssets.hold('loadout', { weapons: [csKnifeSlot, lastWeaponSlot, ...pending.keys(),
    ...loadouts.flatMap(({ weapon, primaryWeapon, sidearmWeapon, meleeWeapon, grenadeWeapon }) =>
      [weapon, primaryWeapon, sidearmWeapon, meleeWeapon, grenadeWeapon]),
    // A smoke or a decoy still draws its body after it left the list of flying grenades.
    ...[...thrownGrenades, ...groundedBodies(utility.timeline, simulated)].map(grenade => grenade.slot)] });
  nativeAssets.hold('take', { weapons: reviewing ? [...takeArmorySlots(), ...actorHost.slots()] : layer ? layer.scene.guns().map(({ slot }) => slot) : [] });
  nativeAssets.hold('armory', { weapons: overlay === 'buy' ? [armoryFocusedSlot] : [] });
  nativeAssets.trim();
  releaseGloveTextures(Object.values(gloveStylesForView()));
}

async function loadMapWeapon(definition, file, pov, weaponAudio, lightWeapon, textures) {
  const isP250 = file.weaponSlot === P250_SLOT;
  const nativeExtra = file.weaponSlot >= P250_SLOT;
  // A slot past the original armory needs the CS map it belongs to. A first-person rig is optional:
  // without one the held model is drawn at the camera, which is what a CS2 v_ model already is.
  if (nativeExtra && !definition.external) return null;
  if (isP250 && (!pov || !['fire', 'equip', 'reload'].every(action =>
    weaponAudio.some(clip => clip.slot === P250_SLOT && clip.action === action)))) return null;
  const asset = await loadLocalWeapon(file.rawBytes, { discardInput: definition.external, textureBudget: definition.external ? CS_WORLD_MODEL_TEXTURES : undefined, legacyPov: definition.external, lightWeapon, textures });
  if (definition.external) {
    file.rawBytes = undefined;
  }
  const firstPerson = pov && await loadLocalWeapon(pov.rawBytes, {
    discardInput: definition.external, legacyPov: definition.external,
    textureBudget: definition.external ? CS_HELD_MODEL_TEXTURES : undefined, lightWeapon, textures,
  }).catch(() => undefined);
  if (definition.external && pov) {
    pov.rawBytes = undefined;
  }
  const requiredClips = isP250 ? ['idle', 'equip', 'fire', 'reload'] : ['idle', 'equip'];
  if (nativeExtra && firstPerson && !requiredClips.every(name => firstPerson.animations.some(clip => clip.name === name))) {
    disposeLocalWeapon(asset);
    disposeLocalWeapon(firstPerson);
    return null;
  }
  pairGunBodies(asset, firstPerson);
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

function ensureNativeMapWeapon(course, slot) {
  const resident = maps.get(course.id);
  const armory = resident?.nativeArmory;
  if (!armory?.entries.has(slot)) return Promise.resolve(false);
  if (resident.weapons.has(slot)) return Promise.resolve(true);
  const attach = asset => {
    resident.weapons.set(slot, asset);
    // An imported AWP stands in for the built-in one on every map.
    if (slot === AWP_SLOT) applyAwpModel(resident);
    syncWeaponFinish(slot);
    needsDraw = true;
    return true;
  };
  const cached = nativeAssets.weapon(slot);
  if (cached) return Promise.resolve(attach(cached));
  if (armory.pending.has(slot)) return armory.pending.get(slot);
  const load = acquireArmoryLoad(armory).then(async release => {
    try {
      if (maps.get(course.id) !== resident) return false;
      const [[, asset]] = await loadNativeWeapons(armory.definition, [slot], resident.weaponAudio ?? []);
      if (!asset || maps.get(course.id) !== resident) return false;
      return attach(asset);
    } finally {
      release();
    }
  }).finally(() => armory.pending.delete(slot));
  armory.pending.set(slot, load);
  return load;
}

// The starting weapons a map did not wait for, loaded and uploaded one after another: play has begun, and several at once made
// its first seconds stutter.
async function warmDeferredWeapons(course, slots) {
  // By id: `map` is the course seen from one team (selectCourseTeam), another object than the course itself.
  const playing = () => map?.id === course.id && maps.get(course.id) === course;
  for (const slot of slots) {
    if (!playing()) return;
    if (await ensureNativeMapWeapon(course, slot).catch(() => false) && playing()) await viewFor(course)?.warmHotbar(renderer, [slot], map.team);
  }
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

// Loads the CS agents, chosen gloves and active starting weapons of a map pack together; what an earlier map or the lobby
// already loaded is reused. Resolves to the map's [slot, weapon] rows.
async function loadNativeMapAssets(definition, files, entries, weaponAudio, take) {
  const models = Promise.all(files.filter(file => file.gloveLayer || file.teamModel).map(loadNativeModel));
  // Block map entry only on the immediate active loadout (primary, team sidearm, knife, saved slots);
  // solo LJ/KZ maps only load knife + USP-S (no rifles, grenades, or full buy).
  const team = definition.solo ? 'ct' : $('lobby-team')?.value;
  const saved = definition.solo ? [] : Object.values(sessionLoadouts[sessionKey({ id: definition.id, team }, lobbyMode)] ?? {});
  const immediateSlots = (take ? takeWeaponSlots(take) : definition.solo
    ? [...new Set([USP_SLOT, 1, FIREFLY_SLOT, csKnifeSlot])]
    : [...new Set([0, team === 'ct' ? USP_SLOT : 1, FIREFLY_SLOT, csKnifeSlot, ...saved])]
  ).filter(slot => Number.isInteger(slot) && entries.has(slot));
  // The saved loadout belongs to the map while it loads: one of its weapons may be ready long before the last, and a
  // change of gloves meanwhile gives back what nobody names.
  nativeAssets.holdMap(definition.id, { weapons: [...mapWeaponSlots(definition), ...immediateSlots], models: neededModels() });
  // Include any other CS_STARTING_ARMORY slots already decoded from a prior map at zero cost (non-solo only).
  const cachedExtras = take || definition.solo ? [] : CS_STARTING_ARMORY.filter(slot =>
    !immediateSlots.includes(slot) && entries.has(slot) && nativeAssets.weapon(slot));
  const [weapons] = await Promise.all([loadNativeWeapons(definition, [...immediateSlots, ...cachedExtras], weaponAudio), models]);
  await nativeAssets.modelsReady(neededModels());
  return weapons.filter(([, asset]) => asset);
}

// Load phases show up as `load:*` entries in performance.getEntriesByType('measure').
function measureLoad(name, start) {
  try { performance.measure(`load:${name}`, { start }); } catch { /* Measuring is best-effort. */ }
}

async function loadAdditionalMap(definition, worldDetail = $('world-detail').value, take) {
  try {
    let phaseStart = performance.now();
    // The new map's shared models are named before the read, so nothing it will reuse is released meanwhile.
    if (definition.external) nativeAssets.holdMap(definition.id, { weapons: mapWeaponSlots(definition), models: neededModels() });
    const files = localFiles(await fetchLocatedRecords(await window.studio.readDirectorMap(definition.id,
      definition.external ? { armorySlots: [], armoryAudio: !nativeAssets.weaponAudio, teamModels: nativeAssets.missingModels(neededModels()),
        lightmap: globalThis.strafeCsBakedLayers === 'off' ? 'atlas' : true, worldDetail: worldDetailPixels(worldDetail),
        locateLarge: true }
        : undefined)), definition.external);
    const model = files.find(file => file.name === 'scene.glb');
    if (!model) throw new Error(`The prepared ${definition.name} scene could not be found.`);
    const metadata = definition.id === HAVEN_ID ? files.find(file => file.name === 'haven.scene.json') : undefined;
    if (metadata?.size > MAX_LOCAL_SCENE_TEXT_BYTES) throw new Error('The map manifest exceeds 1 MiB.');
    const entry = { id: definition.id, name: definition.name, model, manifest: metadata ? await metadata.text() : '', ...preparedLayers(files, model) };
    let weaponAudio = files
      .filter(file => Number.isInteger(file.audioSlot) && file.audioAction && file.rawBytes)
      .map(file => ({ slot: file.audioSlot, action: file.audioAction, name: file.name, bytes: file.rawBytes }));
    if (definition.external) {
      if (weaponAudio.length) nativeAssets.weaponAudio = weaponAudio;
      else if (nativeAssets.weaponAudio) weaponAudio = nativeAssets.weaponAudio;
    }
    measureLoad('read-pack', phaseStart);
    phaseStart = performance.now();
    let native = null;
    if (definition.external) {
      const indexFile = files.find(file => file.name === 'armory-index.json');
      const entries = new Map(indexFile ? JSON.parse(await indexFile.text()) : []);
      // The agents, gloves and starting weapons read and decode while the scene is prepared.
      native = { entries, weapons: loadNativeMapAssets(definition, files, entries, weaponAudio, take) };
      // Awaited after the scene; a scene that fails first must not leave this rejection unhandled.
      native.weapons.catch(() => {});
    }
    const { course, scene } = await prepareMap(definition, entry, worldDetail);
    if (definition.external) course.worldDetail = $('world-detail').value;
    measureLoad('prepare-scene', phaseStart);
    if (weaponAudio.length) course.weaponAudio = weaponAudio;
    if (native) {
      model.rawBytes = undefined;
      files.length = 0;
      const { entries } = native;
      course.sharedNativeAssets = true;
      course.nativeArmory = { definition, entries, replayOnly: Boolean(take), pending: new Map(), active: 0, waiting: [] };
      course.weapons = new Map(await native.weapons);
      measureLoad('native-assets', phaseStart);
      course.gloveLayers = nativeAssets.gloveLayers;
      course.teamModels = nativeAssets.teamModels;
      if (nativeAssets.ctHands) course.ctHands = nativeAssets.ctHands;
    } else {
      const armory = new Map();
      for (const [file, pov] of mapWeaponFiles(files)) {
        const pair = await loadMapWeapon(definition, file, pov, weaponAudio);
        if (pair) armory.set(...pair);
      }
      if (armory.size) course.weapons = armory;
    }
    if (customAwpAsset || course.weapons?.has(AWP_SLOT)) applyAwpModel(course);
    installLocalScene(course, scene);
    if (!definition.external && (!entry.sceneSha256 || cachedSceneHashes.get(definition.id) !== entry.sceneSha256)) {
      void localLibrary?.putScene(entry).then(() => {
        if (entry.sceneSha256) cachedSceneHashes.set(definition.id, entry.sceneSha256);
      }).catch(() => {});
    }
    return;
  } catch (freshError) {
    nativeAssets.dropMap(definition.id);
    // The source textures failed after the scene's own were left out: read the map again without them.
    if (freshError instanceof WorldBatchError && worldDetail !== 'original') {
      console.warn(`${definition.name} loads without its source textures:`, freshError);
      return loadAdditionalMap(definition, 'original', take);
    }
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
  ].filter(slot => Number.isInteger(slot) && slot < P250_SLOT && WEAPONS[slot] && slot !== KESTREL_SLOT))];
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
    // Drawn as play draws it, through the frame pipeline with the live grade, so this frame compiles those passes too
    // instead of the first frame of play.
    applyLook(view, motionBlurControl.valueAsNumber);
    applyFrame(view);
    warmReflection(renderer, nativeAssets.lightWeapon.reflection);
    view.draw(renderer, { ...spawn, weapon, health: 100 }, 'pov', 0);
    if ($('dynamic-resolution').value === 'auto') void framePipeline.warmRebuild(renderer);
    view.warmWorld?.(renderer, { motionBlur: motionBlurControl.valueAsNumber > 0, botEsp: prefs.botEsp })
      .catch(error => console.warn(`${course.name} pass warm-up failed.`, error));
    warmedMapCourses.add(course);
  } catch (error) {
    console.warn(`${course.name} graphics warm-up failed.`, error);
  } finally {
    resized = true;
  }
}

function populateAgentSelectors(agents) {
  for (const id of ['agent-hands', 'buy-agent-hands', 'lobby-agent']) {
    $(id).replaceChildren(...agents.map(a => new Option(`${a.name} (${a.role})`, a.code)));
    if (agents.some(a => a.code === selectedAgentCode)) $(id).value = selectedAgentCode;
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
  for (const slot of initialSlots) void sfx.preloadWeapon(valorantWeapon(slot));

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

  const [library, installed, others] = await Promise.all([libraryPromise, additionalMapsPromise, readOtherMaps(), setupPanel.begin()]);
  otherMapFolders = others;
  localLibrary = library;
  const cachedMaps = await library?.listScenes().catch(() => []);
  for (const id of installed) if (lobbyMapIds.has(id) && !setupPanel.making(id)) availableMapIds.add(id);
  for (const entry of cachedMaps ?? []) {
    if (lobbyMapIds.has(entry.id)) availableMapIds.add(entry.id);
    if (entry.sceneSha256) cachedSceneHashes.set(entry.id, entry.sceneSha256);
  }
  setMapChoices(preferredMapId);

  // The menu does not wait on the Valorant cosmetic and audio folder scans, and a map is only read when it is played.
  restoringLibrary = false;
  refresh();
  void openLaunchTake();

  const [cosmetics, weaponAudioCatalog] = await Promise.all([cosmeticsPromise, weaponAudioPromise]);
  indexCosmetics(cosmetics);
  populateAgentSelectors(cosmeticCatalog.agents);
  if (weaponAudioCatalog?.weapons && window.studio.readWeaponAudioClip) {
    sfx.setWeaponAudioCatalog(weaponAudioCatalog, clipPath => window.studio.readWeaponAudioClip(clipPath));
  }

  refresh();
}

// ── Radar ──
const valorantMap = { canvas: $('val-minimap'), context: $('val-minimap').getContext('2d'), wrap: $('val-minimap-wrap'), callout: $('val-map-callout') };
const radar = createRadar({ changed: () => { needsDraw = true; } });
const radarSpotting = createRadarSpotting();

function scaleformWeaponIconUrl(slot) {
  const { name } = weaponFor(map, slot);
  const file = scaleformEquipmentIconId(name);
  return file ? `assets/scaleform/equipment/${file}.svg` : noticeIconUrl(weaponIconId(name));
}

// The same for the take being recorded while no radar is on the screen, so the one on the screen only knows what it has seen itself.
const takeSpotting = createRadarSpotting();
// Everyone is back at their start, or it is another game.
function forgetSpotted() {
  clearRadarSpotting(radarSpotting);
  clearRadarSpotting(takeSpotting);
  hudSampler.moments.reset = {};
}

function spotEnemies(spotting, pose, loadout) {
  // Half the picture's view: 90 degrees across a 4:3 picture, narrower through a scope.
  const tanV = 0.75 / scopeMagnification(loadout.weapon, scopeLevel);
  stepRadarSpotting(spotting, { now: simulated, pose, alive: loadout.health > 0, bots: loadout.bots, tanV, tanH: tanV * stageWidth / Math.max(1, stageHeight),
    sightClear: (from, to) => sightClear(loadout, from, to) });
}

// What the HUD shows in this tick, for the take being recorded (hud-log.mjs): the same whichever style is on.
const hudSampler = createHudSampler();
const spottingPose = {};
function hudSample() {
  const loadout = match ?? practiceLoadout, { next } = hudSampler, own = killFeedTeam(), { bots = [] } = loadout;
  const [primary, sidearm, melee, grenade] = tacticalSlots(loadout);
  next.holds = tickHolds | (player.pixelSurfing ? SURFING : 0);
  next.ammo = loadout.ammo;
  next.reserve = loadout.reserve;
  next.primary = primary ?? -1;
  next.sidearm = sidearm ?? -1;
  next.melee = melee ?? -1;
  next.grenade = grenade ?? -1;
  next.armor = prefs.fakeArmor;
  next.money = economy.money;
  let allies = loadout.health > 0 ? match ? scoreboardAllyCount(match) : 1 : 0, enemies = 0;
  for (const bot of bots) if (bot.alive) { if (bot.team !== 0) enemies += 1; else if (!match) allies += 1; }
  const ally = match ? match.score[0] : prefs.fakeScoreAlly, enemy = match ? match.score[1] : prefs.fakeScoreEnemy, ct = own === 'ct';
  next.ct = ct ? ally : enemy;
  next.t = ct ? enemy : ally;
  next.ctAlive = ct ? allies : enemies;
  next.tAlive = ct ? enemies : allies;
  next.round = loadout.round ?? 0;
  next.winner = match?.phase !== 'ended' ? 0 : match.winner === null ? 3 : (match.winner === 0) === ct ? 1 : 2;
  next.kills = Math.max(loadout.playerKills ?? 0, fakeKillStreak);
  next.bloom = crosshairBloom(loadout, 1080) ?? NO_BLOOM;
  next.seen = SEES_ALL;
  if (!radarShowsAll(prefs.radarEnemies, mode === 'practice')) {
    // The radar on the screen looks for itself; without one the take still learns who could be seen.
    const onScreen = prefs.valShowMinimap && hudStyle === 'csgo';
    if (bots.length && !isSoloMap(map) && !onScreen) {
      Object.assign(spottingPose, player);
      spottingPose.eyeY = crouchView.eyeY;
      spotEnemies(takeSpotting, spottingPose, loadout);
    }
    next.seen = spottedMask(onScreen ? radarSpotting : takeSpotting, bots, simulated);
  }
  return hudSampler.sample();
}

function drawHudMinimap(pose, loadout) {
  const target = hudStyle === 'csgo' ? tacticalHud.map : valorantMap;
  const show = prefs.valShowMinimap && !isSoloMap(map);
  setHudHidden(target.wrap, !show);
  if (!show) return;
  const showAll = radarShowsAll(prefs.radarEnemies, mode === 'practice');
  const { bots } = loadout;
  if (!showAll) spotEnemies(radarSpotting, pose, loadout);
  radar.draw(target, { csgo: hudStyle === 'csgo', map, code: map.code ?? standardMaps.find(entry => entry.id === map.id)?.code ?? '',
    pose, bots, spotting: radarSpotting, showAll, now: simulated, utility: utility.radar(simulated) });
}

// ── Main Simulation & Render Loop ──
let previous = performance.now();
let lastHudUpdate = -Infinity;
let lastCamera;
let lastDrawMode;
let lastCameraCut;
let lastViewTime;
let fpsWasRunning = false;
let stageWidth = 0, stageHeight = 0;
// The stage in real screen pixels, which its size in CSS pixels does not say exactly when Windows scales the desktop.
let stageDevice = null;
new ResizeObserver(([entry]) => {
  stageDevice = entry.devicePixelContentBoxSize?.[0] ?? null;
  resized = true;
}).observe(stage, { box: 'device-pixel-content-box' });
// Dynamic resolution (dynamic-resolution.mjs), and the scale the last frame was drawn at.
const liveResolution = createLiveResolution();
let lastResolution = 1;
// Frame pacing (frame-pacing.mjs): the latency mode's GPU queue, and the scheduler that applies it, the frame rate limit and
// the idle sleep.
const gpuQueue = createGpuQueue({ finished: (ms, scale) => liveResolution.finished(ms, scale) });
const frameRateLimitControl = $('fps-limit');
const latencyModeControl = $('latency-mode');
const gpuQueueFull = now => gpuQueue.full(renderer.getContext(), now, validGpuQueue(latencyModeControl.value));
const frameScheduler = createFrameScheduler({
  run(now, callbackAge) {
    frameBusy = gpuBlocked = false;
    runFrame(now, callbackAge);
    return gpuBlocked ? 'blocked' : frameBusy ? 'drew' : 'idle';
  },
  now: () => performance.now(),
  requestFrame: callback => requestAnimationFrame(callback),
  setTimer: (callback, ms) => setTimeout(callback, ms),
  post: createTaskPost(),
  rateLimit: () => validFrameRateLimit(frameRateLimitControl.value),
  queue: { full: gpuQueueFull, waitMs: now => gpuQueue.waitMs(now) },
});
// What the frame being run did: drew, or wanted to draw while the GPU queue was full.
let frameBusy = false;
let gpuBlocked = false;
// When the last drawn frame began, so the FPS log counts drawn frames when the GPU queue skips some.
let lastDrawNow = null;


// Preserve text nodes and avoid invalidating layout on unchanged HUD frames.
function setHudText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}
function setHudHidden(element, hidden) {
  if (element.hidden !== hidden) element.hidden = hidden;
}

const valHudEls = {
  root: $('val-hud'),
  topBar: document.querySelector('#val-hud .val-top-bar'),
  scoreAlly: $('val-score-ally'),
  scoreEnemy: $('val-score-enemy'),
  roundSub: $('val-round-sub'),
  allyPips: $('val-ally-pips'),
  enemyPips: $('val-enemy-pips'),
  hp: $('val-hp'),
  hpFill: $('val-hp-fill'),
  armor: $('val-armor'),
  money: $('val-money'),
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

const economy = createHudEconomy();
let moneyDeltaTimer = null;

// The amount the money moved by, next to the CS:GO counter for a moment.
function showMoneyChange(delta) {
  if (delta) hudSampler.moments.paid = { delta };
  if (!delta || hudStyle !== 'csgo') return;
  const el = tacticalHud.delta;
  el.hidden = false;
  el.textContent = `${delta > 0 ? '+' : '-'}$${Math.abs(delta)}`;
  el.classList.remove('is-add', 'is-remove');
  void el.offsetWidth;
  el.classList.add(delta > 0 ? 'is-add' : 'is-remove');
  if (moneyDeltaTimer) clearTimeout(moneyDeltaTimer);
  moneyDeltaTimer = setTimeout(() => { el.hidden = true; el.classList.remove('is-add', 'is-remove'); }, 2900);
}

function tacticalWeaponLabel(slot) {
  const id = weaponFinishIds.get(slot);
  const records = armoryFinishLibrary?.get?.(slot) ?? armoryFinishLibrary?.[slot];
  const finish = id == null ? null : records?.find(entry => String(entry.id) === String(id));
  return tacticalLabel(weaponBaseName(slot), finish?.name ?? (map?.nativeArmory ? null : activeSkinNames.get(slot)));
}

// Held on Tab in play, like the game. Movement maps have nobody to list.
const scoreboard = createScoreboard($('scoreboard'));
function renderScoreboard(loadout, running) {
  const show = running && !reviewing && inputKeys.has('Tab') && !isSoloMap(map);
  scoreboard.render(show ? scoreboardModel(loadout, { team: killFeedTeam(), ownName: ownPlayerName(), nameFor: liveVictimName, title: map.name }) : null);
}

function renderLiveHud(loadout, pose) {
  const tactical = hudStyle === 'csgo';
  const show = !atMenu && !reviewing && (tactical || (!map?.team && !isCounterStrikeMap(map) && hudStyle === 'valorant'));
  setHudHidden(tacticalHud.root, !show || !tactical);
  setHudHidden(valHudEls.root, !show || tactical);
  if (!show) return;
  const parent = tactical ? tacticalHud.root : valHudEls.root;
  if (feedRoot.parentElement !== parent) parent.append(feedRoot);
  const solo = Boolean(isSoloMap(map));
  const isMatch = Boolean(match);
  const allyScore = isMatch ? match.score[0] : prefs.fakeScoreAlly;
  const enemyScore = isMatch ? match.score[1] : prefs.fakeScoreEnemy;

  const allyAliveList = isMatch ? [match.health > 0] : tactical ? [loadout.health > 0] : [true, true, true, true, true];
  const enemyAliveList = isMatch ? [] : [true, true, true, true, true];
  if (isMatch) {
    for (let i = 0; i < match.bots.length; i += 1) {
      const bot = match.bots[i];
      if (bot.team === 0) allyAliveList.push(bot.alive);
      else if (bot.team === 1) enemyAliveList.push(bot.alive);
    }
  } else if (tactical) {
    enemyAliveList.length = 0;
    for (const bot of loadout.bots ?? []) (bot.team === 0 ? allyAliveList : enemyAliveList).push(bot.alive);
  } else {
    const deadPractice = practiceLoadout?.bots?.reduce((count, b) => count + (b.alive ? 0 : 1), 0) ?? 0;
    const alivePractice = Math.max(1, 5 - deadPractice);
    for (let i = 0; i < 5; i += 1) enemyAliveList[i] = i < alivePractice;
  }

  drawHudMinimap(pose, loadout);
  renderKillfeed();
  if (tactical) {
    const team = killFeedTeam();
    const ended = match?.phase === 'ended';
    const winningTeam = match?.winner === 0 ? team : team === 'ct' ? 't' : 'ct';
    tacticalHud.render({
      scale: Math.max(.4, (stageHeight || 1080) / 1080), solo,
      sides: tacticalSides(team, allyScore, enemyScore, match ? scoreboardAllies(match) : allyAliveList, enemyAliveList),
      money: economy.money, loadout, item: weaponFor(loadout, loadout.weapon),
      armorValue: loadout.health > 0 ? prefs.fakeArmor : 0,
      labelFor: tacticalWeaponLabel,
      iconFor: slot => scaleformWeaponIconUrl(slot),
      killCount: Math.max(loadout.playerKills ?? 0, fakeKillStreak),
      winner: !ended ? '' : match.winner === null ? 'Round drawn' :
        winningTeam === 'ct' ? 'Counter-Terrorists win' : 'Terrorists win',
    });
    return;
  }
  setHudHidden(valHudEls.topBar, solo);
  setHudText(valHudEls.scoreAlly, String(allyScore));
  setHudText(valHudEls.scoreEnemy, String(enemyScore));
  setHudText(valHudEls.roundSub, 'ROUND ' + (match?.round ?? allyScore + enemyScore + 1));
  const buildRoster = (container, states) => {
    if (container.childElementCount !== states.length) {
      container.replaceChildren(...states.map((_, idx) => {
        const el = document.createElement('span');
        el.className = 'val-agent-tile';
        setHudText(el, String(idx + 1));
        return el;
      }));
    }
    const children = container.children;
    for (let idx = 0; idx < children.length; idx += 1) {
      const dead = !states[idx];
      if (children[idx].classList.contains('dead') !== dead) children[idx].classList.toggle('dead', dead);
    }
  };
  buildRoster(valHudEls.allyPips, allyAliveList);
  buildRoster(valHudEls.enemyPips, enemyAliveList);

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
  const armorVal = loadout.health > 0 ? prefs.fakeArmor : 0;
  setHudText(valHudEls.armor, String(armorVal));
  setHudText(valHudEls.money, `$${economy.money}`);

  const item = weaponFor(loadout, loadout.weapon);
  const lowAmmo = !item.melee && !loadout.reloading && item.magazine > 0 && loadout.ammo <= Math.ceil(item.magazine * 0.25);
  setHudText(valHudEls.ammoMag, item.melee ? '' : loadout.reloading ? 'RLD' : String(loadout.ammo));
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
  const slot1Label = weaponBaseName(loadout.primaryWeapon).toUpperCase();
  const slot2Label = weaponBaseName(loadout.sidearmWeapon).toUpperCase();
  const slot3Label = (map?.weapons?.get(FIREFLY_SLOT)?.displayName ?? activeSkinNames.get(FIREFLY_SLOT) ?? 'MELEE').toUpperCase();
  setHudText(valHudEls.slot1, slot1Label);
  setHudText(valHudEls.slot2, slot2Label);
  setHudText(valHudEls.slot3, slot3Label);
  const activeSlotNum = loadout.weapon === FIREFLY_SLOT ? '3' : WEAPONS[loadout.weapon]?.category === 'Pistol' ? '2' : '1';
  if (activeSlotNum !== lastActiveSlotNum) {
    for (let i = 0; i < valHudEls.slotRows.length; i += 1) {
      const row = valHudEls.slotRows[i];
      row.classList.toggle('active', row.dataset.slotRow === activeSlotNum);
    }
    lastActiveSlotNum = activeSlotNum;
  }


}

const indicatorEls = {
  root: $('ih-indicators'),
  tech: $('ih-tech'),
  speed: $('ind-speed'),
  takeoff: $('ind-takeoff'),
  sparkline: $('ind-sparkline'),
  sparklineCtx: $('ind-sparkline')?.getContext('2d') ?? null,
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
  const showInd = !reviewing && isLive && (hudStyle === 'indicators' || isCounterStrikeMap(map)) && pose.health > 0;
  setHudHidden(indicatorEls.root, !showInd);
  if (!showInd) return;

  const showTech = prefs.indShowTech;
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

  const showSpeed = prefs.indShowSpeed;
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

  const showTakeoff = prefs.indShowTakeoff && simulated - takeoffAt < 0.85 && takeoffSpeed > 0;
  setHudHidden(indicatorEls.takeoff, !showTakeoff);
  if (showTakeoff) setHudText(indicatorEls.takeoff, `(${takeoffSpeed})`);

  const showSparkline = Boolean(indicatorEls.sparkline && prefs.indShowSparkline);
  setHudHidden(indicatorEls.sparkline, !showSparkline);
  if (showSparkline && indicatorEls.sparklineCtx) {
    drawSpeedSparkline(indicatorEls.sparklineCtx, speedSparkline, indicatorEls.sparkline.width, indicatorEls.sparkline.height);
  }
}

const frameEls = {
  viewmodelFov: $('viewmodel-fov'),
  leftHand: $('left-hand'),
  reducedDistance: $('reduced-distance'),
  frameGuide: $('frame-guide'),
  reviewHud: $('review-hud'),
  videoWeapon: $('video-weapon'),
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

// The smoke, fire and flashes of a frame (utility-fx.mjs): from the running game, or from the take being played.
const utilityFrame = { timeline: null, quality: 'high', marks: null, preview: null };
const throwPreview = { key: '', path: null };
function utilityFrameOf(take) {
  utilityFrame.quality = prefs.smokeQuality;
  utilityFrame.marks = utilityFrame.preview = null;
  if (take) {
    utilityFrame.timeline = takeTimeline(takeEventRows(actorHost.scene.take(take)), take.tickRate);
    return utilityFrame;
  }
  utilityFrame.timeline = benchmarkRunner ? null : layer ? layer.utility(utility.timeline) : utility.timeline;
  // Neither is wanted in a take's picture.
  if (recorder || benchmarkRunner) return utilityFrame;
  if (mode === 'practice' && prefs.grenadeMarks && utility.marks.length) utilityFrame.marks = utility.marks;
  if (prefs.grenadePreview === 'always' || (prefs.grenadePreview === 'practice' && mode === 'practice')) utilityFrame.preview = grenadePreview();
  return utilityFrame;
}
// Where the grenade in the hand would fly, while its pin is out. Worked out again only when the throw changed.
function grenadePreview() {
  const loadout = match ?? practiceLoadout;
  if (!loadout || loadout.cookingSlot !== loadout.weapon) return null;
  const aim = aimWithRecoil(basePose(), recoil), { strength } = throwHold;
  const key = [loadout.weapon, strength, aim.yaw, aim.pitch, player.x, player.y, player.z, player.vx, player.vy, player.vz].join();
  if (throwPreview.key !== key) {
    throwPreview.key = key;
    throwPreview.path = utility.preview(loadout.weapon, { player, eyeY: crouchView.eyeY, aim, strength });
  }
  return throwPreview.path;
}
// What a drawn frame takes from the settings; finishFramePose (frame-pose.mjs) says which kind of frame uses what.
const frameChoices = {};
function frameSettings(motionBlur = motionBlurControl.valueAsNumber) {
  frameChoices.agentCode = selectedAgentCode;
  frameChoices.viewmodelFov = Number(frameEls.viewmodelFov.value);
  frameChoices.viewmodelOffset = viewmodelOffset;
  frameChoices.viewmodelMotion = viewmodelMotion;
  frameChoices.viewmodelResponse = isCounterStrikeMap(map) ? viewmodelResponse : null;
  frameChoices.leftHand = frameEls.leftHand.checked;
  frameChoices.takeViewmodel = takeViewmodelFields();
  frameChoices.botEsp = prefs.botEsp;
  frameChoices.reviewBotEsp = reviewBotEspControl.checked;
  frameChoices.reducedDistance = frameEls.reducedDistance.checked;
  frameChoices.hideViewmodel = !frameEls.videoWeapon.checked;
  frameChoices.motionBlur = motionBlur;
  frameChoices.routePreview = !benchmarkRunner && !recorder && !calculatedRun ? routeDraft.preview : null;
  frameChoices.cameraPathPreview = reviewing && !busy ? workspace?.drawn() ?? null : null;
  frameChoices.utility = utilityFrameOf(reviewing ? replay : null);
  frameChoices.eyes = reviewing && replay ? reviewEye : null;
  frameChoices.staged = reviewing && replay ? actorHost.staged(viewFor(map)) : null;
  frameChoices.takeFx = reviewing && replay ? takeCuesOf(replay, replayEditor.clock, replayEditor.film.actors, actorHost.placeOf) : null;
  frameChoices.focusAid = reviewing && !busy && !workspace?.clean ? lookTools?.focusAid ?? 0 : 0;
  return frameChoices;
}
// The moment of the running game between its last two ticks (createLivePose).
const moment = {};
function liveFramePose(alpha, running, renderTime) {
  moment.previous = previousPose;
  moment.alpha = alpha;
  moment.running = running;
  moment.renderTime = renderTime;
  moment.shotAt = shotAt;
  moment.reloadAt = reloadAt;
  moment.equipAt = equipAt;
  moment.inspectAt = inspectAt;
  moment.deathAt = deathAt;
  moment.secondaryShot = secondaryShot;
  moment.viewmodel = viewmodelState;
  moment.anim = runnerAnim;
  moment.tracers = recentTracers;
  moment.shots = recentShots;
  moment.impacts = recentImpacts;
  const { cooking, cookAge } = grenadeCookPose(match ?? practiceLoadout, renderTime);
  moment.cooking = cooking;
  moment.cookAge = cookAge;
  const pose = livePose.build(gameplayPose(), liveState(), moment);
  pose.eyeExposure = liveEye.at(map.eyeGrid, player.x, crouchView.eyeY, player.z, player.yaw, player.pitch, alpha);
  return pose;
}

function runFrame(now, callbackAge) {
  const frameMs = Math.max(0, now - previous);
  const elapsed = Math.min(0.05, frameMs / 1000);
  previous = now;
  if (videoJob || atMenu || !map || !viewFor(map)) {
    if (fpsWasRunning) frameLog.pause();
    fpsWasRunning = false;
    return;
  }
  releaseMapTextureSources();
  if (layer?.done(simulated)) finishLayer();
  if (resized) {
    stageWidth = stage.clientWidth;
    stageHeight = stage.clientHeight;
  }
  if (resized && stageWidth && stageHeight) {
    // With an engine upscaler the canvas stays full size and the frame pipeline draws inside it at the render scale;
    // without one the canvas itself is drawn smaller and stretched.
    const scale = upscalerMode() === 'off' ? Number($('render-scale').value) : 1;
    const screenRatio = window.devicePixelRatio || 1, ratio = Math.min(2, screenRatio);
    const side = (client, device) => scale === 1 && ratio === screenRatio ? canvasSide(client, device, ratio) : Math.max(1, Math.round(client * scale));
    renderer.setPixelRatio(ratio);
    renderer.setSize(side(stageWidth, stageDevice?.inlineSize), side(stageHeight, stageDevice?.blockSize), false);
    resized = false;
    needsDraw = true;
    // A crosshair from a share code has sizes that follow the picture's height.
    showCrosshair();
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
      previousPose = livePose.remember(liveState(), viewmodelState, accumulator < TICK);
      liveEye.step(map.eyeGrid, player.x, crouchView.eyeY, player.z, player.yaw, player.pitch, TICK);
      const { yaw, pitch } = player;
      const routeInput = calculatedRun?.route.inputs[calculatedRun.tick];
      if (!benchmarkRunner && !routeInput && !routePlayback.active) {
        // Window mouse input by the real clock when the frame began. The frame's own timestamp can trail it, and
        // input stamped after it would wait for later frames: high FPS with late aim.
        const { until, subTicks } = mouseTickWindow(Math.max(now, simulationStart), accumulator, ticksRemaining,
          !counterStrike || smoothMouse, firePulse ? firePressedAt : undefined);
        mouseLook.apply(player, sensitivity * zoomSensitivity(), TICK, smoothMouse && !firePulse,
          until, cameraRecoilPitch(recoil), subTicks, activeMslConfig(!player.grounded));
      }
      const turn = (routeInput?.yaw ?? player.yaw) - yaw;
      const yawDelta = Math.atan2(Math.sin(turn), Math.cos(turn));
      const pitchDelta = (routeInput?.pitch ?? player.pitch) - pitch;
      stepViewmodelState(viewmodelState, player, yawDelta, pitchDelta, TICK, viewmodelMotion[2], counterStrike);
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
  if (!playing) backSounds.stop();
  if (reviewing && playing) {
    const stopAt = reviewStop.end(time, trimOut);
    const rate = Number(elements.rate.value);
    const { clock: filmClock, film } = replayEditor;
    // A preview with a stop of its own (Play Cine, a segment) plays through; otherwise the loop goes round.
    const loop = reviewStop.active ? null : loopSpan(film.loop, film.range, filmClock.duration);
    const reached = time + elapsed * rate;
    const candidate = loop ? wrapLoop(reached, loop) : Math.min(stopAt, reached);
    const wrapped = candidate < time;
    if (wrapped || filmClock.cutBetween(time, candidate)) motionBlurCut = true;
    playbackPose = sampleReplay(replay, filmClock.takeAt(candidate), SMOOTH);
    const candidateKnife = knifeForPlayback(playbackPose);
    if (candidateKnife?.ready && !candidateKnife.asset && !candidateKnife.error) return;
    // Sounds belong to the take: they are heard as fast as it runs, and reversed where it runs backwards.
    for (const [from, to] of wrapped ? [[time, loop.end], [loop.start, candidate]] : [[time, candidate]]) {
      for (const [takeFrom, takeTo, speed] of filmClock.forward(from, to)) {
        for (const cue of cuesBetween(soundCuesFor(replay), takeFrom, takeTo)) cueSounds.play(cue, rate * speed);
      }
      if (filmClock.backward?.length && prefs.soundBack !== 'mute') backSounds.step(filmClock, soundCuesFor(replay), from, to, rate);
    }
    time = candidate;
    if (!loop && time >= stopAt) { playing = false; reviewStop.clear(); }
    if (!playing) updateTimeline();
    else if (now - lastHudUpdate >= 50) updatePlayhead();
  }
  const camera = reviewing ? elements.camera.value : 'pov';
  if (reviewing && replayEditor.step(elapsed)) needsDraw = true;
  const renderTime = running ? simulated + accumulator : simulated;
  const viewTime = reviewing ? time : renderTime;
  // Everything in the take is where the film's clock has it; the camera and the look stay on film time.
  const sceneTime = reviewing ? takeAt(time) : renderTime;
  const temporal = upscalerMode() === 'temporal';
  // A picture that is due is copied from a frame; frames the temporal upscaler still has to come are waited for.
  if (takePicture.due && pictureFits() && !(temporal && frameSettle > 0)) needsDraw = true;
  // The dynamic resolution follows play and playback only: whatever stands still is drawn once more at full resolution.
  const resolution = liveResolution.next(now, {
    adaptive: $('dynamic-resolution').value === 'auto' && upscalerMode() === 'off' && (running || (reviewing && playing)),
    limit: validFrameRateLimit(frameRateLimitControl.value), minScale: Number($('dynamic-resolution-min').value),
  });
  // A paused editor still draws once more when a moved sun's throttled shadow comes due.
  let redraw = needsDraw || running || viewTime !== lastViewTime || camera !== lastCamera || resolution !== lastResolution ||
    Boolean(viewFor(map).sunShadowDue?.());
  // Latency mode: while the GPU has not finished the last frames drawn, another would only queue behind them and show
  // this frame's input late. Skip the draw; input and simulation already ran, and a later callback draws.
  if ((redraw || (temporal && frameSettle > 0)) && gpuQueueFull(performance.now())) {
    redraw = false;
    gpuBlocked = true;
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
  // A take opened from the menu has no live player, so only build the live pose outside review.
  const pose = reviewing ? playbackPose ?? sampleReplay(replay, sceneTime, SMOOTH) : liveFramePose(alpha, running, renderTime);
  if (reviewing) {
    const knife = knifeForPlayback(pose);
    if (knife?.ready && !knife.asset && !knife.error) return;
    if (knife) pose.weaponAsset = knife.asset ?? stockWeapons.get(FIREFLY_SLOT);
  }
  if (running && !benchmarkRunner && !routePlayback.active && !calculatedRun) {
    const { yaw, pitch } = pose;
    mouseLook.preview(pose, sensitivity * zoomSensitivity(), smoothMouse, activeMslConfig(!player?.grounded));
    if (counterStrike) pose.csTurn = sampleCsTurn(viewmodelState.turnHistory, accumulator,
      pose.yaw - yaw, pose.pitch - pitch);
  }
  finishFramePose(pose, reviewing ? 'review' : 'live', frameSettings(), { time: sceneTime, cameraTime: reviewing ? viewTime : now / 1000, cut: reviewing
    ? motionBlurCut || !reviewBlurConsecutive
    : motionBlurCut || !consecutiveFrame || frameMs >= 100 });
  // The people of the take he plays along with.
  if (layer) { actorHost.dress(viewFor(map)); layer.scene.frame(pose, layer.time(sceneTime)); }

  // Hold-only movement indicators update instantaneously every frame
  renderIndicators(pose, running);
  const choice = reviewing ? replayEditor.cameraFor(viewTime) : null;
  if (reviewing) refreshReviewOverlays(pose, choice);
  else if (!frameEls.frameGuide.hidden || !frameEls.reviewHud.hidden) frameEls.frameGuide.hidden = frameEls.reviewHud.hidden = true;

  if (redraw) {
    const renderStart = performance.now();
    renderer.info.reset();
    const view = viewFor(map);
    if (reviewing && !busy) workspace.beforeFrame(now, viewTime);
    applyLook(view, motionBlurControl.valueAsNumber, reviewing ? viewTime : undefined, reviewing);
    applyFrame(view, 0, resolution);
    let drawMode = camera;
    if (reviewing) {
      if (camera === 'path' && choice.override) {
        replayEditor.refreshCameraFov(choice.override.fov);
        editorShell?.syncCameraFov();
      }
      drawMode = setFrameCamera(pose, choice);
      // Changing camera starts the motion blur afresh instead of smearing between the two cameras.
      if (drawMode !== lastDrawMode || choice.cut !== lastCameraCut) pose.motionBlurReset = true;
      lastCameraCut = choice.cut;
    }
    const gl = renderer.getContext();
    liveResolution.begin(gl);
    try {
      if (choice?.split) {
        // Each picture is a camera of its own: nothing may be carried over from the one drawn before it.
        applyFrame(view, 1);
        drawSplit(choice.split, one => { pose.motionBlurReset = true; view.draw(renderer, pose, setFrameCamera(pose, one), sceneTime); });
      } else view.draw(renderer, pose, drawMode, sceneTime);
    } finally { liveResolution.end(); }
    // The last of the temporal frames is the clean one.
    if (takePicture.due && pictureFits() && (!temporal || frameSettle === 0)) void takePicture.take(renderer.domElement);
    if (reviewing && !busy) workspace.afterFrame();
    // Director can bypass hotbar warmup. Close decoded images after the
    // first draw that uploads them, including when scrubbing to a new gun.
    if (reviewing && map?.sharedNativeAssets && lastReviewUpload !== renderer.info.memory.textures) {
      lastReviewUpload = renderer.info.memory.textures;
      void releaseNativeTextureSources();
    }
    lastResolution = resolution;
    if (validGpuQueue(latencyModeControl.value) > 0 || liveResolution.needsFences()) gpuQueue.submitted(gl, performance.now(), resolution);
    frameBusy = true;
    // The FPS log counts drawn frames: from the last draw, which is earlier than the last callback when the GPU queue
    // skipped some.
    const drawnFrameMs = lastDrawNow === null ? frameMs : Math.max(0, now - lastDrawNow);
    lastDrawNow = now;
    // Dev: a per-frame trace for performance checks, only while a check has switched it on.
    if (window.__strafeTrace) {
      const { calls, triangles } = renderer.info.render;
      window.__strafeTrace.push({ now, callbackAge, frameMs, simulationMs, renderMs: performance.now() - renderStart, calls, triangles,
        programs: renderer.info.programs?.length ?? 0, textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries,
        resolves: framePipeline.resolves, resolution, queued: gpuQueue.pending, gpuDoneMs: gpuQueue.completionMs(), gpuMs: liveResolution.gpuMs(),
        overlay, weapon: (match ?? practiceLoadout)?.weapon, viewTime, cameraTime: pose.cameraTime, yaw: pose.yaw, x: pose.x, z: pose.z, cut: pose.motionBlurReset });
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
  // The ears are where the camera is. Sounds that last go quiet with the clock.
  const takeSpeed = reviewing ? replayEditor.clock.rateAt(time) : 1;
  const backwards = takeSpeed < 0 && prefs.soundBack !== 'mute';
  const sounding = reviewing ? playing && (takeSpeed > 0 || backwards) : running;
  if (redraw || !sounding) {
    worldSound.listen(listenerFor(pose, lastDrawMode, soundListener), { time: sceneTime, sounding,
      ...(reviewing && sounding && { loops: soundCuesFor(replay).loops, speed: Number(elements.rate.value) * Math.abs(takeSpeed) }) });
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
  const sniperUnscoped = scopeOnlyAim(pose.weapon) && !pose.scopeLevel;
  const chHidden = reviewing || (!running && !editingHud) || Boolean(pose.scopeLevel) || (sniperUnscoped && !editingHud) || pose.health <= 0 || !crosshairVisible(crosshair.config);
  setHudHidden(elements.crosshair, chHidden);
  if (!chHidden && crosshairStyle(crosshair.config).moves !== 'none') {
    showCrosshair(crosshairSpread(crosshair.config, { speed: Math.hypot(pose.vx ?? 0, pose.vz ?? 0), grounded: Boolean(pose.grounded), sinceShot: simulated - shotAt,
      bloom: crosshairBloom(match ?? practiceLoadout, crosshair.config.screenHeight ?? (stageHeight || window.innerHeight)) }));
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
    renderLiveHud(loadout, pose);
    renderScoreboard(loadout, running);
  }

  if (recorder) setHudText(frameEls.recTime, clock(recordedTicks * TICK));
  else if (moveRecorder) setHudText(frameEls.recTime, clock(moveRecordedTicks * TICK));
  if (toastUntil && simulated > toastUntil) {
    setHudHidden(frameEls.toastMsg, true);
    toastUntil = 0;
    if (toastNext) toast(...toastNext);
    toastNext = null;
  }

  if (match && !reviewing) {
    if (match.phase === 'ended') {
      setHudHidden(elements['match-hud'], hudStyle === 'csgo');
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
void bootstrapAssets();
frameScheduler.start();
