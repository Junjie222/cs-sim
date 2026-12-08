// A music track under a rendered clip: the song plays on the clip's own clock (speed ramps never
// stretch it), starting `offset` seconds into the song, mixed with the take's game sound.

export const MUSIC_VOLUMES = Object.freeze([0.25, 0.5, 0.75, 1, 1.25, 1.5]);
export const GAME_VOLUMES = Object.freeze([0.25, 0.5, 0.75, 1]);
export const MUSIC_OFFSET_MAX = 3600;
// Songs longer than this are cut short when they are loaded, which keeps memory in check.
export const MUSIC_MAX_SECONDS = 15 * 60;
// Short ramps where the song is cut into, so starting mid-song or ending the clip never clicks.
export const MUSIC_DECLICK_SECONDS = 0.015;
// The preview plays the song at the clip's pace; past these rates it is muted instead.
const PREVIEW_RATES = [0.25, 4];

export function normalizeMusicOffset(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds)) return 0;
  return Math.round(Math.min(MUSIC_OFFSET_MAX, Math.max(0, seconds)) * 100) / 100;
}

export function normalizeVolume(value, choices, fallback = 1) {
  const volume = Number(value);
  return choices.includes(volume) ? volume : fallback;
}

/**
 * How fast the song plays in the preview: the editor plays the take at `rate` (its 1x / 0.5x picker)
 * while the clip runs at 1 / `speed` of the take, so the clip, and the song with it, moves at
 * rate / speed. Speed ramps cancel out. Null when that is too far from 1x to play.
 */
export function musicPreviewRate(rate, speed) {
  const pace = rate / speed;
  return Number.isFinite(pace) && pace >= PREVIEW_RATES[0] && pace <= PREVIEW_RATES[1] ? pace : null;
}

/**
 * The loudest sample (0 to 1) of the song's channels between song times `from` and `to` (seconds),
 * looking at every `stride`th sample: one column of the timeline waveform.
 */
export function peakBetween(channels, sampleRate, from, to, stride = 4) {
  if (!channels?.length) return 0;
  const length = channels[0].length;
  const first = Math.max(0, Math.floor(from * sampleRate));
  const last = Math.min(length, Math.max(first + 1, Math.ceil(to * sampleRate)));
  let peak = 0;
  for (const samples of channels) {
    for (let index = first; index < last; index += stride) {
      const level = Math.abs(samples[index]);
      if (level > peak) peak = level;
    }
  }
  return Math.min(1, peak);
}

/** "song.mp3 · 3:12" for the export panel. */
export function describeMusic(name, seconds) {
  const whole = Math.max(0, Math.round(seconds));
  return `${name} · ${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

// Leaves quiet material alone and bends peaks smoothly under a ceiling just below full scale, so a
// loud song over loud gunfire saturates a little instead of clipping hard (and the encoder keeps headroom).
const KNEE = 0.9;
const CEILING = 0.99;
export function softLimit(sample) {
  const level = Math.abs(sample);
  if (level <= KNEE) return sample;
  return Math.sign(sample) * (KNEE + (CEILING - KNEE) * Math.tanh((level - KNEE) / (CEILING - KNEE)));
}

/**
 * Mixes a clip's sound: `game` and `music` are arrays of channel samples (Float32Array) at
 * `sampleRate`, or null. The song starts `offset` seconds in. A mono source plays on both sides.
 * Returns two channels of `length` samples, or null when there is nothing to hear.
 */
export function mixClipAudio({ length, sampleRate, game = null, music = null, offset = 0, musicVolume = 1, gameVolume = 1 }) {
  const hasGame = Boolean(game?.length) && gameVolume > 0;
  const start = Math.round(normalizeMusicOffset(offset) * sampleRate);
  const songLength = music?.length ? music[0].length : 0;
  const hasMusic = songLength > start && musicVolume > 0;
  if (!(length > 0) || (!hasGame && !hasMusic)) return null;
  const out = [new Float32Array(length), new Float32Array(length)];
  if (hasGame) {
    for (let channel = 0; channel < 2; channel++) {
      const source = game[Math.min(channel, game.length - 1)];
      const count = Math.min(length, source.length);
      for (let index = 0; index < count; index++) out[channel][index] = source[index] * gameVolume;
    }
  }
  if (hasMusic) {
    const count = Math.min(length, songLength - start);
    const ramp = Math.max(1, Math.round(MUSIC_DECLICK_SECONDS * sampleRate));
    // Ramp in when the song is joined mid-way and out when the clip ends before the song does.
    const rampIn = start > 0 ? Math.min(ramp, count) : 0;
    const rampOut = start + count < songLength ? Math.min(ramp, count) : 0;
    for (let channel = 0; channel < 2; channel++) {
      const source = music[Math.min(channel, music.length - 1)];
      const target = out[channel];
      for (let index = 0; index < count; index++) {
        let level = musicVolume;
        if (index < rampIn) level *= index / rampIn;
        if (index >= count - rampOut) level *= (count - 1 - index) / rampOut;
        target[index] += source[start + index] * level;
      }
    }
  }
  for (const channel of out) for (let index = 0; index < length; index++) channel[index] = softLimit(channel[index]);
  return out;
}
