/**
 * Offline procedural Web Audio sound synthesizer for CS-style movement feedback,
 * firearm punch, knife slashes, checkpoints, and Valorant-style kill confirms.
 * Safe no-op in headless/test environments without Web Audio.
 */
export function createSoundEngine() {
  let ctx = null;
  let enabled = true;
  let volume = 0.55;
  let noiseBuffer = null;

  function ensure() {
    if (!enabled || volume <= 0.001) return null;
    const AudioCtx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ctx) {
      try { ctx = new AudioCtx(); } catch { return null; }
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    if (!noiseBuffer) {
      const length = Math.floor(ctx.sampleRate * 0.6);
      noiseBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    }
    return ctx;
  }

  function tone(freqStart, freqEnd, duration, type = 'sine', gainPeak = 0.16, delay = 0) {
    const audio = ensure();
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
    const audio = ensure();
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
    shot(weapon, secondary = false) {
      if (!weapon) return;
      if (weapon.melee || weapon.category === 'Melee') {
        noise(secondary ? 0.14 : 0.095, secondary ? 1500 : 2400, 'bandpass', secondary ? 0.22 : 0.16, 2.2);
        tone(secondary ? 310 : 480, secondary ? 120 : 210, secondary ? 0.13 : 0.08, 'triangle', 0.1);
        return;
      }
      const suppressed = weapon.name === 'Ghost' || weapon.name === 'Phantom' || weapon.name === 'Spectre';
      if (suppressed) {
        noise(0.085, 1900, 'bandpass', 0.22, 1.4);
        tone(220, 75, 0.06, 'sine', 0.15);
      } else if (weapon.category === 'Sniper') {
        noise(0.28, 900, 'lowpass', 0.42, 0.7);
        noise(0.14, 2400, 'highpass', 0.26, 0.8);
        tone(175, 38, 0.24, 'sawtooth', 0.24);
      } else if (weapon.category === 'Shotgun') {
        noise(0.22, 1100, 'lowpass', 0.4, 0.8);
        tone(140, 42, 0.18, 'triangle', 0.26);
      } else if (weapon.category === 'Pistol') {
        const heavy = weapon.name === 'Sheriff';
        noise(heavy ? 0.16 : 0.1, heavy ? 1400 : 2200, 'bandpass', heavy ? 0.34 : 0.22, 0.9);
        tone(heavy ? 210 : 290, 58, heavy ? 0.13 : 0.075, 'triangle', heavy ? 0.22 : 0.14);
      } else if (weapon.category === 'SMG') {
        noise(0.07, 2500, 'bandpass', 0.2, 1.2);
        tone(260, 95, 0.055, 'square', 0.09);
      } else {
        // Rifle / Heavy crisp tactical crack
        noise(0.13, 1750, 'bandpass', 0.32, 0.85);
        noise(0.07, 3600, 'highpass', 0.16, 1);
        tone(195, 56, 0.11, 'sawtooth', 0.16);
      }
    },
    reload() {
      noise(0.045, 3200, 'highpass', 0.12, 2);
      tone(620, 410, 0.05, 'square', 0.06);
      tone(840, 960, 0.04, 'triangle', 0.07, 0.09);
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
    hit(headshot = false) {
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
