import { FIREFLY_SLOT } from './match.mjs';
import { MAX_DIRECTOR_CLIP_SLICES } from './director-clips.mjs';

const DATABASE = 'valorant-source-local-library';
const SCENE_METADATA = 'sceneMetadata';
const SCENES = 'scenes';
const WEAPONS = 'weapons';
const DIRECTOR_STATES = new Set(['idle', 'equip', 'fire', 'secondary', 'reload', 'inspect']);
const DIRECTOR_TARGETS = new Set(['arms', 'gun']);
const MAX_DIRECTOR_CLIP_BYTES = 4 * 1024 ** 2;

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore(SCENE_METADATA, { keyPath: 'id' });
      database.createObjectStore(SCENES, { keyPath: 'id' });
      database.createObjectStore(WEAPONS, { keyPath: 'slot' });
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error('The local asset library is open in another window.'));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      if (blocked) {
        database.close();
        return;
      }
      database.onversionchange = () => database.close();
      resolve(database);
    };
  });
}

function transaction(database, stores, mode, operation) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(stores, mode);
    let request;
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onabort = () => reject(transaction.error ?? new Error('The local asset library operation was interrupted.'));
    try {
      request = operation(transaction);
    } catch (error) {
      transaction.abort();
      reject(error);
    }
  });
}

function validateWeaponSlot(slot) {
  if (!Number.isInteger(slot) || !([0, 1, FIREFLY_SLOT, 13, 14, 15, 16].includes(slot) || (slot >= 18 && slot <= 31))) {
    throw new TypeError('Choose a supported local weapon slot.');
  }
}

function sceneRecord({ id, name, manifest, model, terrainBase, skyModel, skyTexture, fogFile, emissiveManifest, emissiveMasks, sunFile }) {
  if (typeof id !== 'string' || !id || typeof name !== 'string' || !name || typeof manifest !== 'string' || !(model instanceof Blob)) {
    throw new TypeError('A validated scene manifest and local model are required.');
  }
  if (terrainBase != null && (!(terrainBase instanceof Blob) || terrainBase.size > 16 * 1024 ** 2)) {
    throw new TypeError('The optional terrain texture is invalid or too large.');
  }
  const validSky = [skyModel, skyTexture].every(file => file instanceof Blob && file.size > 0 && file.size <= 2 * 1024 ** 2);
  const validFog = fogFile instanceof Blob && fogFile.size > 0 && fogFile.size <= 32 * 1024;
  const validSun = sunFile instanceof Blob && sunFile.size > 0 && sunFile.size <= 32 * 1024;
  const validEmissive = emissiveManifest instanceof Blob && emissiveManifest.size > 0 && emissiveManifest.size <= 32 * 1024 &&
    Array.isArray(emissiveMasks) && emissiveMasks.length > 0 && emissiveMasks.length <= 32 &&
    emissiveMasks.every(file => file instanceof Blob && typeof file.name === 'string' && file.size > 0 && file.size <= 1024 ** 2) &&
    emissiveMasks.reduce((bytes, file) => bytes + file.size, emissiveManifest.size) <= 2 * 1024 ** 2;
  return { id, name, manifest, model, ...(terrainBase && { terrainBase }), ...(validSky && { skyModel, skyTexture }),
    ...(validFog && { fogFile }), ...(validEmissive && { emissiveManifest, emissiveMasks }), ...(validSun && { sunFile }) };
}

function directorClipRecord({ state, target, frames, rate, length, bones, keyed, reliable, data }) {
  const joints = Array.isArray(bones) ? Array.from(bones) : [];
  if (!DIRECTOR_STATES.has(state) || !DIRECTOR_TARGETS.has(target) ||
      (state === 'idle' && target !== 'arms') ||
      !Number.isInteger(frames) || frames < 1 || frames > 7200 ||
      !Number.isFinite(rate) || rate <= 0 || rate > 240 ||
      !Number.isFinite(length) || length < 0 || length > 120 ||
      joints.length === 0 || joints.length > 512 ||
      joints.some(name => typeof name !== 'string' || name.length === 0 || name.length > 200) ||
      typeof keyed !== 'string' || !/^[01]+$/.test(keyed) || keyed.length !== joints.length ||
      typeof reliable !== 'string' || !/^[01]+$/.test(reliable) || reliable.length !== joints.length ||
      !(data instanceof Blob) || data.size > MAX_DIRECTOR_CLIP_BYTES || data.size !== frames * joints.length * 40) {
    throw new TypeError('A Director animation clip is invalid or too large.');
  }
  return { state, target, frames, rate, length, bones: joints, keyed, reliable, data };
}

function weaponRecord({ slot, filename, model, kind, texture, magazine, magazineTexture, reloadMagazine,
  scopeModel, scopeMetal, scopeGlass, silencerModel, silencerTexture, directorClips, handsModel, handsTexture }) {
  validateWeaponSlot(slot);
  if (typeof filename !== 'string' || !filename || !(model instanceof Blob)) throw new TypeError('A local weapon model is required.');
  if (kind != null && kind !== 'director') throw new TypeError('The local weapon format is not supported.');
  const record = { slot, filename, model };
  if (kind) record.kind = kind;
  if (reloadMagazine === true) record.reloadMagazine = true;
  for (const [name, file] of Object.entries({ texture, magazine, magazineTexture, scopeModel, scopeMetal, scopeGlass,
    silencerModel, silencerTexture, handsModel, handsTexture })) {
    if (file == null) continue;
    if (!(file instanceof Blob)) throw new TypeError('Optional weapon resources must be selected local files.');
    record[name] = file;
  }
  if (directorClips != null) {
    if (!Array.isArray(directorClips) || directorClips.length > MAX_DIRECTOR_CLIP_SLICES) {
      throw new TypeError(`A weapon can remember up to ${MAX_DIRECTOR_CLIP_SLICES} Director animation clips.`);
    }
    const clips = Array.from(directorClips, directorClipRecord);
    const keys = new Set(clips.map(({ state, target }) => `${state}:${target}`));
    if (keys.size !== clips.length) throw new TypeError('A weapon contains duplicate Director animation clips.');
    record.directorClips = clips;
  }
  return record;
}

function writeScene(tx, record) {
  const { id, name } = record;
  tx.objectStore(SCENE_METADATA).put({ id, name });
  tx.objectStore(SCENES).put(record);
}

export async function openLocalLibrary() {
  if (!globalThis.indexedDB) throw new Error('Local asset storage is unavailable.');
  const database = await openDatabase();
  const read = (store, operation) => transaction(database, store, 'readonly', tx => operation(tx.objectStore(store)));
  const write = (store, operation) => transaction(database, store, 'readwrite', tx => { operation(tx.objectStore(store)); });

  return {
    listScenes() {
      return read(SCENE_METADATA, store => store.getAll());
    },
    getScene(id) {
      return read(SCENES, store => store.get(id));
    },
    async putScene(scene) {
      const record = sceneRecord(scene);
      await transaction(database, [SCENE_METADATA, SCENES], 'readwrite', tx => { writeScene(tx, record); });
    },
    listWeapons() {
      return read(WEAPONS, store => store.getAll());
    },
    async putWeapon(weapon) {
      const record = weaponRecord(weapon);
      await write(WEAPONS, store => store.put(record));
    },
    async putHavenPack({ scene, weapons }) {
      const record = sceneRecord(scene);
      if (!Array.isArray(weapons) || weapons.length < 2 || weapons.length > 21) throw new TypeError('The pack needs a Vandal and a Sheriff model.');
      const records = weapons.map(weaponRecord);
      const slots = new Set(records.map(({ slot }) => slot));
      if (slots.size !== records.length || !slots.has(0) || !slots.has(1)) throw new TypeError('The pack needs distinct Vandal and Sheriff slots.');
      await transaction(database, [SCENE_METADATA, SCENES, WEAPONS], 'readwrite', tx => {
        writeScene(tx, record);
        const store = tx.objectStore(WEAPONS);
        for (const weapon of records) store.put(weapon);
      });
    },
    async removeWeapon(slot) {
      validateWeaponSlot(slot);
      await write(WEAPONS, store => store.delete(slot));
    },
  };
}
