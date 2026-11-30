/**
 * Native Web Audio weapon & movement sound engine.
 * Plays local weapon WAVs with non-repeating variations and generates movement
 * and interface cues.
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
  let noiseBuffer = null;

  // Valorant native audio catalog + lazy decoded clip cache
  let catalogWeapons = {};
  let clipLoader = null;
  const decodedClips = new Map(); // clipKey -> AudioBuffer
  const pendingClips = new Map(); // clipKey -> Promise<AudioBuffer|null>
  const pendingRawBytes = new Map(); // clipKey -> Uint8Array (if AudioContext wasn't ready yet)
  const mapAudioSlots = new Map(); // slot -> { fire: string[], secondary: string[], equip: string[], reload: string[], hit: string[] }
  const lastVariation = new Map(); // bankKey -> last index played

  function getContext(forPlayback = true) {
    if (forPlayback && (!enabled || volume <= 0.001)) return null;
    const AudioCtx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ctx) {
      try { ctx = new AudioCtx(); } catch { return null; }
    }
    if (forPlayback && ctx.state === 'suspended') ctx.resume().catch(() => {});
    if (forPlayback && !noiseBuffer) {
      const length = Math.floor(ctx.sampleRate * 0.6);
      noiseBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    }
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

  function tone(freqStart, freqEnd, duration, type = 'sine', gainPeak = 0.16, delay = 0) {
    const audio = getContext(true);
    if (!audio) return;
    const now = audio.currentTime + delay;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqStart), now);
    if (freqEnd !== freqStart) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak * volume, now + Math.min(0.008, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain).connect(audio.destination);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  function noise(duration, filterFreq, filterType = 'bandpass', gainPeak = 0.25, q = 1, delay = 0) {
    const audio = getContext(true);
    if (!audio || !noiseBuffer) return;
    const now = audio.currentTime + delay;
    const src = audio.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = audio.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterFreq, now);
    filter.Q.setValueAtTime(q, now);
    const gain = audio.createGain();
    gain.gain.setValueAtTime(gainPeak * volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    src.connect(filter).connect(gain).connect(audio.destination);
    src.start(now);
    src.stop(now + duration + 0.01);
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
      mapAudioSlots.clear();
      if (!Array.isArray(entries) || !entries.length) return Promise.resolve(0);
      const tasks = [];
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (!entry || !Number.isInteger(entry.slot) || typeof entry.action !== 'string' || !entry.bytes) continue;
        const key = `map:${entry.slot}:${entry.action}:${entry.name ?? i}`;
        let bucket = mapAudioSlots.get(entry.slot);
        if (!bucket) {
          bucket = {};
          mapAudioSlots.set(entry.slot, bucket);
        }
        (bucket[entry.action] ??= []).push(key);
        tasks.push(decodeRawClip(key, entry.bytes));
      }
      return Promise.all(tasks).then(buffers => buffers.filter(Boolean).length);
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
    scope(level) {
      tone(level > 0 ? 920 : 640, level > 0 ? 1240 : 480, 0.045, 'sine', 0.07);
    },
    step(crouched = false) {
      noise(0.045, crouched ? 320 : 520, 'lowpass', crouched ? 0.05 : 0.09, 1);
    },
    jump(kind = 'jump') {
      if (kind === 'jumpbug') {
        tone(540, 980, 0.09, 'triangle', 0.14);
        tone(980, 1320, 0.08, 'sine', 0.11, 0.045);
      } else if (kind === 'edgebug') {
        tone(460, 880, 0.11, 'sine', 0.15);
        tone(1100, 1480, 0.09, 'triangle', 0.12, 0.05);
      } else if (kind === 'edgejump') {
        tone(420, 740, 0.08, 'triangle', 0.12);
        tone(740, 1080, 0.07, 'sine', 0.1, 0.035);
      } else if (kind === 'bhop') {
        noise(0.04, 700, 'bandpass', 0.09, 1.5);
        tone(340, 460, 0.055, 'sine', 0.08);
      } else {
        noise(0.04, 480, 'lowpass', 0.09, 1);
      }
    },
    land(hard = false) {
      noise(hard ? 0.09 : 0.055, hard ? 340 : 480, 'lowpass', hard ? 0.2 : 0.11, 1);
      if (hard) tone(110, 52, 0.08, 'sine', 0.14);
    },
    checkpoint(action = 'save') {
      if (action === 'save') {
        tone(587, 880, 0.07, 'sine', 0.1);
      } else {
        tone(784, 523, 0.075, 'triangle', 0.1);
      }
    },
    hit(headshot = false, { melee = false, slot = null } = {}) {
      if (melee) {
        if (Number.isInteger(slot) && mapAudioSlots.has(slot)) {
          const keys = mapAudioSlots.get(slot)?.hit;
          if (playBufferList(`map:${slot}:hit`, keys, { gainScale: 0.85 })) return;
        }
        const entry = catalogWeapons.Melee;
        if (entry?.hit?.length && playBufferList('val:Melee:hit', entry.hit, { gainScale: 0.85 })) return;
      }
      if (headshot) {
        // Crisp Valorant-style metallic headshot dink + sharp transient snap.
        noise(0.032, 4200, 'highpass', 0.24, 1.2);
        tone(2450, 3100, 0.055, 'triangle', 0.18);
        tone(3750, 2900, 0.075, 'sine', 0.14, 0.006);
      } else {
        // Tight tactical body-hit thump.
        noise(0.025, 1100, 'bandpass', 0.14, 1.4);
        tone(280, 140, 0.04, 'sine', 0.12);
      }
    },
    kill(streak = 1, headshot = false) {
      // Crisp Valorant-inspired ascending kill confirm chord (extra shimmer + punch on headshots).
      const base = 440 * Math.pow(1.06, Math.min(streak - 1, 5));
      tone(base * 0.5, base * 0.35, 0.16, 'sine', headshot ? 0.2 : 0.14);
      tone(base, base * 1.5, 0.15, 'triangle', headshot ? 0.19 : 0.15);
      tone(base * 1.5, base * 2, 0.2, 'sine', headshot ? 0.16 : 0.12, 0.05);
      if (headshot) {
        tone(base * 3, base * 4, 0.14, 'sine', 0.11, 0.02);
      }
    },
  };
}
