import { FIREFLY_SLOT } from './match.mjs';
import { isComponentTarget, MAX_DIRECTOR_CLIP_SLICES } from './director-clips.mjs';

const DATABASE = 'valorant-source-local-library';
const SCENE_METADATA = 'sceneMetadata';
const SCENES = 'scenes';
const WEAPONS = 'weapons';
const COLLISIONS = 'collisions';
const DIRECTOR_STATES = new Set(['idle', 'equip', 'fire', 'secondary', 'reload', 'inspect']);
const DIRECTOR_TARGETS = new Set(['arms', 'gun']);
const MAX_DIRECTOR_CLIP_BYTES = 4 * 1024 ** 2;

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 2);
    let blocked = false;
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(SCENE_METADATA)) database.createObjectStore(SCENE_METADATA, { keyPath: 'id' });
      if (!database.objectStoreNames.contains(SCENES)) database.createObjectStore(SCENES, { keyPath: 'id' });
      if (!database.objectStoreNames.contains(WEAPONS)) database.createObjectStore(WEAPONS, { keyPath: 'slot' });
      if (!database.objectStoreNames.contains(COLLISIONS)) database.createObjectStore(COLLISIONS, { keyPath: 'id' });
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

function sceneRecord({ id, name, manifest, model, sceneSha256, terrainBase, skyModel, skyTexture, skyParts, fogFile, emissiveManifest, emissiveMasks, sunFile, sitesFile, colourFiles, traversalFile, propFiles }) {
  if (typeof id !== 'string' || !id || typeof name !== 'string' || !name || typeof manifest !== 'string' || !(model instanceof Blob)) {
    throw new TypeError('A validated scene manifest and local model are required.');
  }
  if (terrainBase != null && (!(terrainBase instanceof Blob) || terrainBase.size > 16 * 1024 ** 2)) {
    throw new TypeError('The optional terrain texture is invalid or too large.');
  }
  const skyBlob = file => file instanceof Blob && file.size > 0 && file.size <= 2 * 1024 ** 2;
  const validSky = skyBlob(skyModel) && skyBlob(skyTexture);
  const validParts = Array.isArray(skyParts) && skyParts.length > 0 && skyParts.length <= 17 && skyParts.every(
    part => skyBlob(part?.model) && skyBlob(part?.texture) && (part.emission == null ||
      (Array.isArray(part.emission) && part.emission.length === 3 && part.emission.every(n => Number.isFinite(n) && n >= 0 && n <= 16))));
  const validFog = fogFile instanceof Blob && fogFile.size > 0 && fogFile.size <= 32 * 1024;
  const validSun = sunFile instanceof Blob && sunFile.size > 0 && sunFile.size <= 32 * 1024;
  const validColours = Array.isArray(colourFiles) && colourFiles.length > 0 && colourFiles.length <= 257 &&
    colourFiles.every(file => file instanceof Blob && typeof file.name === 'string' &&
      /^(?:source-colour-bindings\.json|[0-9a-f]{12}-[A-Za-z0-9_.-]+\.png)$/.test(file.name) && file.size <= 2 * 1024 ** 2) &&
    colourFiles.reduce((size, file) => size + file.size, 0) <= 40 * 1024 ** 2;
  const validEmissive = emissiveManifest instanceof Blob && emissiveManifest.size > 0 && emissiveManifest.size <= 32 * 1024 &&
    Array.isArray(emissiveMasks) && emissiveMasks.length > 0 && emissiveMasks.length <= 32 &&
    emissiveMasks.every(file => file instanceof Blob && typeof file.name === 'string' && file.size > 0 && file.size <= 1024 ** 2) &&
    emissiveMasks.reduce((bytes, file) => bytes + file.size, emissiveManifest.size) <= 2 * 1024 ** 2;
  return { id, name, manifest, model, ...(/^[a-f0-9]{64}$/.test(sceneSha256) && { sceneSha256 }), ...(terrainBase && { terrainBase }), ...(validSky && { skyModel, skyTexture }),
    ...(validParts && { skyParts }), ...(validFog && { fogFile }), ...(validEmissive && { emissiveManifest, emissiveMasks }), ...(validSun && { sunFile }),
    ...(sitesFile instanceof Blob && sitesFile.size <= 4096 && { sitesFile }), ...(validColours && { colourFiles }),
    ...(traversalFile instanceof Blob && traversalFile.size <= 32 * 1024 && { traversalFile }),
    ...(Array.isArray(propFiles) && propFiles.length <= 33 &&
      propFiles.every(file => file instanceof Blob && /^(props\.json|[a-f0-9]{64}\.glb)$/.test(file.name) && file.size <= 8 * 1024**2) &&
      propFiles.reduce((sum, file) => sum + file.size, 0) <= 49 * 1024**2 && { propFiles }) };
}

function directorClipRecord({ state, target, frames, rate, length, bones, keyed, reliable, data }) {
  const joints = Array.isArray(bones) ? Array.from(bones) : [];
  if (!DIRECTOR_STATES.has(state) || (!DIRECTOR_TARGETS.has(target) && !isComponentTarget(target)) ||
      !Number.isInteger(frames) || frames < 1 || frames > 7200 ||
      !Number.isFinite(rate) || rate < 0 || (rate === 0 && (frames !== 1 || length !== 0)) || rate > 240 ||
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
  const { id, name, sceneSha256 } = record;
  tx.objectStore(SCENE_METADATA).put({ id, name, ...(sceneSha256 && { sceneSha256 }) });
  tx.objectStore(SCENES).put(record);
}

function preparedWeaponRecords(weapons) {
  if (!Array.isArray(weapons) || weapons.length < 2 || weapons.length > 21) throw new TypeError('The pack needs at least two weapon models.');
  const records = weapons.map(weaponRecord);
  const slots = new Set(records.map(({ slot }) => slot));
  if (slots.size !== records.length || !slots.has(0) || !slots.has(1)) throw new TypeError('The pack needs the models of slots 0 and 1, each slot once.');
  return records;
}

function writeWeapons(store, records) {
  for (const record of records) store.put(record);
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
    getCollision(id) {
      return read(COLLISIONS, store => store.get(id));
    },
    async putCollision(record) {
      if (typeof record?.id !== 'string' || !record.id) throw new TypeError('A collision cache id is required.');
      await write(COLLISIONS, store => store.put(record));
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
    async putWeapons(weapons) {
      const records = preparedWeaponRecords(weapons);
      await write(WEAPONS, store => writeWeapons(store, records));
    },
    async putHavenPack({ scene, weapons }) {
      const record = sceneRecord(scene);
      const records = preparedWeaponRecords(weapons);
      await transaction(database, [SCENE_METADATA, SCENES, WEAPONS], 'readwrite', tx => {
        writeScene(tx, record);
        writeWeapons(tx.objectStore(WEAPONS), records);
      });
    },
    async removeWeapon(slot) {
      validateWeaponSlot(slot);
      await write(WEAPONS, store => store.delete(slot));
    },
  };
}
