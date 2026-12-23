import { createAssetLedger } from './asset-ledger.mjs';
import { createTexturePool } from './asset-textures.mjs';
import { createNativeWeaponLighting, disposeLocalWeapon, loadLocalWeapon } from './local-weapon.mjs';

// The native CS models every map shares: weapons, the two agents, the CT first-person hands and the glove layers. The
// packs carry the same files, so one decoded copy serves every map. The ledger owns them; a map, the loadout, a take,
// the open armory and the chosen gloves name what they use (hold), and only what none of them uses is released.

const MB = 1024 ** 2;
// A match holds about 400 MB of these. The rest of the budget keeps weapons tried in the armory, so buying one again or
// changing map reuses it.
export const NATIVE_ASSET_BUDGET = 900 * MB;
// While the computer is short of memory only a few spares stay beside what is in use.
export const LOW_MEMORY_ASSET_BUDGET = 480 * MB;
export const LOW_FREE_MEMORY = 2048 * MB;
// In the lobby, the first look at free memory comes with the end of the lobby's map keep; later ones follow each minute.
export const IDLE_RELEASE_MS = 3 * 60_000;
export const IDLE_CHECK_MS = 60_000;

const weaponKey = rig => `weapon:${rig}`;
const modelKey = name => `model:${name}`;

/** Bytes of a model's vertices (once in memory, once on the GPU) and animation tracks; textures are counted by the pool. */
export function modelBytes({ scene, firstPerson, extras, sleeves, animations }) {
  const buffers = new Set();
  let tracks = 0;
  for (const root of [scene, firstPerson?.scene, extras, sleeves]) root?.traverse(node => {
    const { geometry } = node;
    if (!geometry) return;
    for (const attribute of [geometry.index, ...Object.values(geometry.attributes ?? {})]) {
      const array = attribute?.array ?? attribute?.data?.array;
      if (array) buffers.add(array.buffer);
    }
  });
  for (const clips of [animations, firstPerson?.animations]) for (const clip of Object.values(clips ?? {})) {
    for (const track of clip?.tracks ?? []) tracks += track.times.byteLength + track.values.byteLength;
  }
  let vertices = 0;
  for (const buffer of buffers) vertices += buffer.byteLength;
  return vertices * 2 + tracks;
}

/**
 * `freeMemory()` answers the computer's free bytes, or nothing when the shell cannot tell. `detachWeapon(asset)` runs
 * before a weapon is released: it takes the weapon off every map and view and restores its paint kit.
 * `releaseAudio(entries)` drops the decoded clips of a weapon-sound bank; `releaseSpares()` the paint kits and glove
 * previews nothing wears.
 */
export function createNativeAssets({ freeMemory = () => undefined, detachWeapon = () => {}, releaseAudio = () => {},
  releaseSpares = () => {}, inLobby = () => false, isBusy = () => false, load = loadLocalWeapon, dispose = disposeLocalWeapon,
  lighting = createNativeWeaponLighting } = {}) {
  const textures = createTexturePool();
  const ledger = createAssetLedger({ budgetBytes: NATIVE_ASSET_BUDGET, sharedBytes: () => textures.bytes });
  // Live lookups the maps share: a layer or agent released here leaves every map's list with it.
  const gloveLayers = new Map();
  const teamModels = new Map();
  let ctHands = null;
  let lightWeapon = null;
  let weaponAudio = null;
  let idleTimer = null;

  const memoryIsLow = () => {
    const free = freeMemory();
    return Number.isFinite(free) ? free < LOW_FREE_MEMORY : undefined;
  };

  function register(name, model) {
    if (name === 'ct-hands') ctHands = model;
    else if (name.startsWith('glove-')) gloveLayers.set(name.slice(6), model);
    else teamModels.set(name, model);
  }
  function unregister(name) {
    if (name === 'ct-hands') ctHands = null;
    else if (name.startsWith('glove-')) gloveLayers.delete(name.slice(6));
    else teamModels.delete(name);
  }

  /** Reads one agent, hand or glove file of a map pack (localFiles) into the ledger, or answers the loaded one. */
  async function loadModelFile(file, { held, world }) {
    const name = file.gloveLayer ? `glove-${file.gloveLayer}` : file.teamModel;
    try {
      return await ledger.load(modelKey(name), async () => {
        let model;
        if (file.gloveLayer || name === 'ct-hands') {
          model = await load(file.rawBytes, { textureBudget: held, lightWeapon: api.lightWeapon, textures });
          if (file.gloveLayer) model = { ...model, relativePath: file.webkitRelativePath, sha256: file.gloveLayerSha256 };
        } else {
          const rig = await load(file.rawBytes, { textureBudget: world, orphanNodes: /firstperson_sleeves/i, textures });
          model = { scene: rig.scene, native: true, skinned: true, sleeves: rig.extras ?? null, textures: rig.textures,
            animations: Object.fromEntries(rig.animations.map(clip => [clip.name, clip])) };
        }
        register(name, model);
        return { asset: model, bytes: modelBytes(model), dispose: () => {
          unregister(name);
          dispose({ scene: model.scene, extras: model.sleeves ?? model.extras, textures: model.textures });
        } };
      });
    } catch {
      return null; // The models are optional layers of a pack: the game draws without one that does not load.
    } finally {
      file.rawBytes = undefined;
    }
  }

  /** The weapon model `rig`, from the ledger, a load under way, or `read()`, which resolves to the model or null. */
  const loadWeapon = (rig, read) => ledger.load(weaponKey(rig), async () => {
    const asset = await read();
    return asset && { asset, bytes: modelBytes(asset), dispose: () => { detachWeapon(asset); dispose(asset); } };
  });

  /** Replaces what `owner` uses. */
  const hold = (owner, { weapons = [], models = [] } = {}) =>
    ledger.hold(owner, [...weapons.filter(slot => Number.isInteger(slot) && slot >= 0).map(weaponKey), ...models.map(modelKey)]);

  const mapsHeld = () => Object.keys(ledger.stats().owners).some(owner => owner.startsWith('map:'));

  /** Gives back what nothing uses, and the weapon sounds once no map is loaded. */
  function releaseIdle() {
    const released = ledger.releaseUnused();
    releaseSpares();
    if (weaponAudio && !mapsHeld()) {
      releaseAudio(weaponAudio);
      weaponAudio = null;
    }
    return released;
  }

  function stopIdle() {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  // The lobby keeps the last session's models so the next map starts fast. When the computer runs short of memory while
  // the lobby sits idle (another game was started, say), they go; the next map reads them again.
  function startIdle(delay = IDLE_RELEASE_MS) {
    stopIdle();
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (!inLobby()) return;
      if (!isBusy() && memoryIsLow() !== false) {
        releaseIdle();
        if (!ledger.stats().entries.length) return;
      }
      startIdle(IDLE_CHECK_MS);
    }, delay);
  }

  const api = {
    textures, gloveLayers, teamModels, hold, loadModelFile, loadWeapon, releaseIdle, startIdle, stopIdle, memoryIsLow,
    get lightWeapon() { return lightWeapon ??= lighting(); },
    get ctHands() { return ctHands; },
    get weaponAudio() { return weaponAudio; },
    set weaponAudio(entries) { weaponAudio = entries; },
    weapon: rig => ledger.get(weaponKey(rig)),
    /** True for a weapon that is loaded or on its way. */
    knowsWeapon: rig => ledger.has(weaponKey(rig)) || ledger.isLoading(weaponKey(rig)),
    /** Those of the named models a map pack still has to be read for. */
    missingModels: names => names.filter(name => !ledger.has(modelKey(name)) && !ledger.isLoading(modelKey(name))),
    /** Resolves once those of the named models that are being read have arrived. */
    modelsReady: names => Promise.allSettled(names.map(modelKey).filter(ledger.isLoading).map(key => ledger.load(key, () => null))),
    holdMap: (id, uses) => hold(`map:${id}`, uses),
    dropMap: id => ledger.drop(`map:${id}`),
    /** Releases the least recently used spares until everything fits the budget for the memory there is. */
    trim: () => ledger.trim(memoryIsLow() ? LOW_MEMORY_ASSET_BUDGET : NATIVE_ASSET_BUDGET),
    stats: () => ({ ...ledger.stats(), textures: textures.stats(), weaponAudio: weaponAudio?.length ?? 0, memoryIsLow: memoryIsLow() }),
  };
  return api;
}
