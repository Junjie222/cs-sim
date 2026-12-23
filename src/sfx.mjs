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
  // Each map bank's decodes (bank entries array -> clip index -> Promise<AudioBuffer|null>), kept for as long as the
  // map that holds the bank: playing the map again, or coming back to it while it is still loaded, reuses them. That
  // lets every clip's bytes go to the decoder without a copy; a CS map has about 430 clips (57 MiB).
  const mapBankDecodes = new WeakMap();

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

  // Sound banks for an action, best first: the map's native audio for the slot, then the catalog.
  function banksFor(action, weapon, slot) {
    const banks = [];
    const isMelee = Boolean(weapon?.melee || weapon?.category === 'Melee');
    const mapBank = Number.isInteger(slot) ? mapAudioSlots.get(slot) ?? mapAudioSlots.get(weapon?.fallbackSlot) : undefined;
    if (mapBank) {
      const name = action === 'secondary' && !mapBank.secondary?.length ? 'fire' : action;
      const gainScale = { fire: isMelee ? 0.85 : 0.78, secondary: isMelee ? 0.85 : 0.78, zoomIn: 0.55, zoomOut: 0.55 }[name] ?? 0.72;
      if (mapBank[name]?.length) banks.push({ bankKey: `map:${slot}:${name}`, keys: mapBank[name], gainScale, rate: 1 });
    }
    if (action === 'zoomIn' || action === 'zoomOut' || !weapon) return banks;
    const catKey = resolveCatalogKey(weapon);
    const entry = catKey ? catalogWeapons[catKey] : null;
    if (!entry) return banks;
    const entryGain = entry.gain ?? 1;
    if (action === 'fire' || action === 'secondary') {
      const secondary = action === 'secondary';
      const keys = secondary && entry.secondary?.length ? entry.secondary : entry.first;
      const rate = isMelee && secondary && !entry.secondary?.length ? 0.84 : 1;
      if (keys?.length) banks.push({ bankKey: `val:${catKey}:${secondary ? 'sec' : 'pri'}`, keys, gainScale: entryGain * (isMelee ? 0.85 : 0.78), rate });
    } else if (entry[action]?.length) {
      banks.push({ bankKey: `val:${catKey}:${action}`, keys: entry[action], gainScale: entryGain * 0.72, rate: 1 });
    }
    return banks;
  }

  function playBank(banks, speed = 1) {
    for (const { bankKey, keys, gainScale, rate } of banks) {
      if (playBufferList(bankKey, keys, { gainScale, rate: rate * clampSpeed(speed) })) return true;
    }
    return false;
  }

  const clampSpeed = speed => Number.isFinite(speed) ? Math.min(4, Math.max(0.05, speed)) : 1;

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

  // A clip's decode for its map bank. An ArrayBuffer of its own is handed to the decoder (detached, not copied); the
  // bank keeps the result instead of the bytes.
  function decodeBankClip(entries, index, bytes) {
    let bank = mapBankDecodes.get(entries);
    if (!bank) mapBankDecodes.set(entries, bank = new Map());
    if (!bank.has(index)) {
      const owned = bytes instanceof ArrayBuffer ? bytes : toArrayBufferCopy(bytes);
      bank.set(index, owned ? ctx.decodeAudioData(owned).catch(() => null) : Promise.resolve(null));
    }
    return bank.get(index);
  }

  function setMapWeaponAudio(entries = []) {
    if (entries === mapAudioSource) return mapAudioLoad;
    mapAudioSource = entries;
    const generation = ++mapAudioGeneration;
    mapAudioSlots.clear();
    for (const cache of [decodedClips, pendingClips, pendingRawBytes, lastVariation]) {
      for (const key of cache.keys()) if (key.startsWith('map:')) cache.delete(key);
    }
    if (!Array.isArray(entries) || !entries.length) return mapAudioLoad = Promise.resolve(0);
    const decoding = Boolean(getContext(false));
    const tasks = [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (!entry || !Number.isInteger(entry.slot) || typeof entry.action !== 'string' || !entry.bytes) continue;
      const key = `map:${generation}:${entry.slot}:${entry.action}:${entry.name ?? i}`;
      let bucket = mapAudioSlots.get(entry.slot);
      if (!bucket) {
        bucket = {};
        mapAudioSlots.set(entry.slot, bucket);
      }
      (bucket[entry.action] ??= []).push(key);
      if (!decoding) {
        tasks.push(decodeRawClip(key, entry.bytes));
        continue;
      }
      const task = decodeBankClip(entries, i, entry.bytes).then(buffer => {
        if (!buffer || generation !== mapAudioGeneration) return null;
        decodedClips.set(key, buffer);
        return buffer;
      }).finally(() => pendingClips.delete(key));
      pendingClips.set(key, task);
      tasks.push(task);
    }
    mapAudioLoad = Promise.all(tasks).then(buffers => buffers.filter(Boolean).length);
    return mapAudioLoad;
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
    setMapWeaponAudio,
    /** Drops the decoded clips of a map bank that is going away (its map was unloaded), if it is the active one. */
    releaseMapWeaponAudio(entries) {
      if (entries && entries === mapAudioSource) void setMapWeaponAudio();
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
      const melee = Boolean(weapon.melee || weapon.category === 'Melee');
      if (melee && secondary) {
        // A knife right-click is still a swing. The map's "secondary" knife sample is the flesh stab, so use the
        // slash bank at the heavy-swing pitch; meleeHit plays the impact only when the blade connects.
        const banks = banksFor('fire', weapon, slot);
        for (const bank of banks) bank.rate = 0.84;
        playBank(banks);
      } else {
        playBank(banksFor(secondary ? 'secondary' : 'fire', weapon, slot));
      }
    },
    equip(weapon, slot = null) {
      playBank(banksFor('equip', weapon, slot));
      if (resolveCatalogKey(weapon)) void preloadWeapon(weapon);
    },
    reload(weapon = null, slot = null) {
      playBank(banksFor('reload', weapon, slot));
    },
    zoom(slot, zoomIn = true) {
      if (!Number.isInteger(slot) || !mapAudioSlots.has(slot)) return false;
      return playBank(banksFor(zoomIn ? 'zoomIn' : 'zoomOut', null, slot));
    },
    /** Plays a take sound cue ({ action, slot }) during review playback. */
    /** Plays a take cue; `speed` is the replay's timescale, which slows and lowers the sound with it. */
    playCue(cue, weapon, speed = 1) {
      playBank(banksFor(cue.action, weapon, cue.slot), speed);
    },
    /** Whether a weapon has a sound of its own for an action. */
    has: (action, weapon, slot = null) => banksFor(action, weapon, slot).length > 0,
    /** Loads every clip the cues can use, so clipForCue can answer synchronously. */
    async loadCueClips(cues, weaponForSlot) {
      await mapAudioLoad;
      const keys = new Set();
      for (const cue of cues) {
        for (const bank of banksFor(cue.action, weaponForSlot(cue.slot), cue.slot)) {
          for (const key of bank.keys) keys.add(key);
        }
      }
      await Promise.all([...keys].map(ensureClipLoaded));
    },
    /** The clip a cue plays in an export ({ buffer, gain, rate }), alternating variations by cue index. */
    clipForCue(cue, weapon) {
      for (const bank of banksFor(cue.action, weapon, cue.slot)) {
        const ready = bank.keys.map(key => decodedClips.get(key)).filter(Boolean);
        if (ready.length) return { buffer: ready[(cue.index ?? 0) % ready.length], gain: bank.gainScale, rate: bank.rate };
      }
      return null;
    },
    meleeHit(slot = null) {
      const keys = mapAudioSlots.get(slot)?.hit;
      if (playBufferList(`map:${slot}:hit`, keys, { gainScale: 0.85 })) return;
      playBufferList('val:Melee:hit', catalogWeapons.Melee?.hit, { gainScale: 0.85 });
    },
  };
}
