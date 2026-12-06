/**
 * Native Web Audio weapon sound engine.
 * Plays local weapon WAVs with non-repeating variations.
 */
const WEAPON_AUDIO_ALIASES = Object.freeze({
  'Kestrel Bolt': 'Operator',
});

function toArrayBufferCopy(bytes) {
  if (bytes instanceof ArrayBuffer) return bytes.slice(0);
  if (ArrayBuffer.isView(bytes)) {
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }
  return null;
}

export function createSoundEngine() {
  let ctx = null;
  let enabled = true;
  let volume = 0.55;

  // Valorant native audio catalog + lazy decoded clip cache
  let catalogWeapons = {};
  let clipLoader = null;
  const decodedClips = new Map(); // clipKey -> AudioBuffer
  const pendingClips = new Map(); // clipKey -> Promise<AudioBuffer|null>
  const pendingRawBytes = new Map(); // clipKey -> Uint8Array (if AudioContext wasn't ready yet)
  const mapAudioSlots = new Map(); // slot -> { fire: string[], secondary: string[], equip: string[], reload: string[], hit: string[] }
  const lastVariation = new Map(); // bankKey -> last index played
  let mapAudioSource;
  let mapAudioLoad = Promise.resolve(0);
  let mapAudioGeneration = 0;

  function getContext(forPlayback = true) {
    if (forPlayback && (!enabled || volume <= 0.001)) return null;
    const AudioCtx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ctx) {
      try { ctx = new AudioCtx(); } catch { return null; }
    }
    if (forPlayback && ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  function decodeRawClip(key, bytes) {
    if (decodedClips.has(key)) return Promise.resolve(decodedClips.get(key));
    const audio = getContext(false);
    if (!audio) {
      pendingRawBytes.set(key, bytes);
      return Promise.resolve(null);
    }
    const copy = toArrayBufferCopy(bytes);
    if (!copy) return Promise.resolve(null);
    const task = audio.decodeAudioData(copy).then(buffer => {
      if (key.startsWith('map:') && !key.startsWith(`map:${mapAudioGeneration}:`)) return null;
      decodedClips.set(key, buffer);
      pendingRawBytes.delete(key);
      return buffer;
    }).catch(() => null).finally(() => {
      pendingClips.delete(key);
    });
    pendingClips.set(key, task);
    return task;
  }

  function ensureClipLoaded(key) {
    if (decodedClips.has(key)) return Promise.resolve(decodedClips.get(key));
    if (pendingClips.has(key)) return pendingClips.get(key);
    if (pendingRawBytes.has(key)) return decodeRawClip(key, pendingRawBytes.get(key));
    if (!clipLoader || key.startsWith('map:')) return Promise.resolve(null);
    const task = Promise.resolve(clipLoader(key)).then(result => {
      const bytes = result?.bytes ?? result;
      if (!bytes) return null;
      return decodeRawClip(key, bytes);
    }).catch(() => null).finally(() => {
      if (!decodedClips.has(key)) pendingClips.delete(key);
    });
    pendingClips.set(key, task);
    return task;
  }

  function resolveCatalogKey(weapon) {
    if (!weapon) return null;
    if (weapon.melee || weapon.category === 'Melee') return 'Melee';
    const name = typeof weapon === 'string' ? weapon : weapon.name;
    if (!name) return null;
    return catalogWeapons[name] ? name : (WEAPON_AUDIO_ALIASES[name] ?? name);
  }

  function preloadWeapon(weapon) {
    const name = resolveCatalogKey(weapon);
    const entry = name ? catalogWeapons[name] : null;
    if (!entry) return Promise.resolve(false);
    const paths = [...(entry.first ?? []), ...(entry.secondary ?? []), ...(entry.hit ?? []),
      ...(entry.equip ?? []), ...(entry.reload ?? [])];
    if (!paths.length) return Promise.resolve(false);
    return Promise.all(paths.map(ensureClipLoaded)).then(buffers => buffers.some(Boolean));
  }

  function playBufferList(bankKey, keys, { gainScale = 0.9, rate = 1 } = {}) {
    if (!keys?.length) return false;
    const ready = [];
    for (const key of keys) {
      const buf = decodedClips.get(key);
      if (buf) ready.push(buf);
      else void ensureClipLoaded(key);
    }
    if (!ready.length) return false;
    const audio = getContext(true);
    if (!audio) return true; // Muted / disabled — intentionally silent rather than falling back.
    let pick = 0;
    if (ready.length > 1) {
      const prev = lastVariation.get(bankKey);
      pick = Math.floor(Math.random() * ready.length);
      if (pick === prev) pick = (pick + 1) % ready.length;
    }
    lastVariation.set(bankKey, pick);
    const src = audio.createBufferSource();
    src.buffer = ready[pick];
    if (rate !== 1) src.playbackRate.value = rate;
    const gain = audio.createGain();
    gain.gain.setValueAtTime(Math.max(0.0001, Math.min(1.5, gainScale * volume)), audio.currentTime);
    src.connect(gain).connect(audio.destination);
    src.start(audio.currentTime);
    return true;
  }

  return {
    setConfig({ enabled: nextEnabled, volume: nextVolume } = {}) {
      if (typeof nextEnabled === 'boolean') enabled = nextEnabled;
      if (Number.isFinite(nextVolume)) volume = Math.max(0, Math.min(1, nextVolume));
    },
    setWeaponAudioCatalog(catalog, loader) {
      catalogWeapons = catalog?.weapons && typeof catalog.weapons === 'object' ? { ...catalog.weapons } : {};
      clipLoader = typeof loader === 'function' ? loader : null;
    },
    setMapWeaponAudio(entries = []) {
      if (entries === mapAudioSource) return mapAudioLoad;
      mapAudioSource = entries;
      mapAudioGeneration++;
      mapAudioSlots.clear();
      for (const cache of [decodedClips, pendingClips, pendingRawBytes, lastVariation]) {
        for (const key of cache.keys()) if (key.startsWith('map:')) cache.delete(key);
      }
      if (!Array.isArray(entries) || !entries.length) return mapAudioLoad = Promise.resolve(0);
      const tasks = [];
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (!entry || !Number.isInteger(entry.slot) || typeof entry.action !== 'string' || !entry.bytes) continue;
        const key = `map:${mapAudioGeneration}:${entry.slot}:${entry.action}:${entry.name ?? i}`;
        let bucket = mapAudioSlots.get(entry.slot);
        if (!bucket) {
          bucket = {};
          mapAudioSlots.set(entry.slot, bucket);
        }
        (bucket[entry.action] ??= []).push(key);
        tasks.push(decodeRawClip(key, entry.bytes));
      }
      mapAudioLoad = Promise.all(tasks).then(buffers => buffers.filter(Boolean).length);
      return mapAudioLoad;
    },
    preloadWeapon,
    getLoadedAudioStats() {
      return {
        catalogWeapons: Object.keys(catalogWeapons).sort(),
        decodedClipCount: decodedClips.size,
        decodedClipKeys: [...decodedClips.keys()].sort(),
        mapAudioSlots: [...mapAudioSlots.keys()].sort((a, b) => a - b),
      };
    },
    shot(weapon, secondary = false, slot = null) {
      if (!weapon) return;
      const isMelee = Boolean(weapon.melee || weapon.category === 'Melee');
      // 1. Prefer map-exclusive native weapon audio (e.g., CS2 Mirage AK-47, Glock-18, Karambit).
      if (Number.isInteger(slot) && mapAudioSlots.has(slot)) {
        const mapBank = mapAudioSlots.get(slot);
        const action = secondary && mapBank.secondary?.length ? 'secondary' : 'fire';
        const keys = mapBank[action];
        if (playBufferList(`map:${slot}:${action}`, keys, { gainScale: isMelee ? 0.85 : 0.78 })) return;
      }
      // 2. Otherwise use Valorant native weapon audio from catalog.
      const catKey = resolveCatalogKey(weapon);
      const entry = catKey ? catalogWeapons[catKey] : null;
      if (entry) {
        const keys = secondary && entry.secondary?.length ? entry.secondary : entry.first;
        const rate = isMelee && secondary && !entry.secondary?.length ? 0.84 : 1;
        const gainScale = (entry.gain ?? 1) * (isMelee ? 0.85 : 0.78);
        if (playBufferList(`val:${catKey}:${secondary ? 'sec' : 'pri'}`, keys, { gainScale, rate })) return;
      }
    },
    equip(weapon, slot = null) {
      if (Number.isInteger(slot) && mapAudioSlots.has(slot)) {
        const keys = mapAudioSlots.get(slot)?.equip;
        if (playBufferList(`map:${slot}:equip`, keys, { gainScale: 0.72 })) return;
      }
      const name = resolveCatalogKey(weapon);
      if (name) {
        const entry = catalogWeapons[name];
        playBufferList(`val:${name}:equip`, entry?.equip, { gainScale: (entry?.gain ?? 1) * 0.72 });
        void preloadWeapon(weapon);
      }
    },
    reload(weapon = null, slot = null) {
      if (Number.isInteger(slot) && mapAudioSlots.has(slot)) {
        const keys = mapAudioSlots.get(slot)?.reload;
        if (playBufferList(`map:${slot}:reload`, keys, { gainScale: 0.72 })) return;
      }
      const name = resolveCatalogKey(weapon);
      const entry = name && catalogWeapons[name];
      if (entry) playBufferList(`val:${name}:reload`, entry.reload, { gainScale: (entry.gain ?? 1) * 0.72 });
    },
    zoom(slot, zoomIn = true) {
      if (!Number.isInteger(slot) || !mapAudioSlots.has(slot)) return false;
      const action = zoomIn ? 'zoomIn' : 'zoomOut';
      return playBufferList(`map:${slot}:${action}`, mapAudioSlots.get(slot)?.[action], { gainScale: 0.55 });
    },
    meleeHit(slot = null) {
      const keys = mapAudioSlots.get(slot)?.hit;
      if (playBufferList(`map:${slot}:hit`, keys, { gainScale: 0.85 })) return;
      playBufferList('val:Melee:hit', catalogWeapons.Melee?.hit, { gainScale: 0.85 });
    },
  };
}
