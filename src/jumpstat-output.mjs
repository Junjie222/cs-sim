// Where a finished jump is reported: the KZ chat lines, the console and the tier's sound.

import { formatJumpstatConsole, jumpstatAudioFile } from './kz-jumpstats.mjs';

const MAX_CHAT_LINES = 6;
const CHAT_SECONDS = 9;

/** The chat line for a jump as [{ cls, text }]. `detail` is the "Jumpstat detail" setting. */
export function jumpstatChatParts(js, detail = 'standard') {
  const parts = [
    { cls: 'kz-chat-tag', text: '[KZ] ' },
    { cls: `kz-tier-${js.tier}`, text: `${js.failed ? 'FAILED ' : ''}${js.type}: ${js.distance.toFixed(2)}` },
  ];
  if (js.isPB) parts.push({ cls: 'kz-chat-pb', text: ' [PB]' });
  if (detail !== 'distance') {
    const full = detail === 'full' ? ` | -W: ${js.wReleasedClean ? '✓' : '✗'} | W: ${js.wTicks} | OL: ${js.ol} | DA: ${js.da}` : '';
    parts.push({ cls: 'kz-chat-meta', text: ` [Pre: ${js.pre.toFixed(2)} | Max: ${js.max.toFixed(1)} | Sync: ${js.sync.toFixed(1)}% | Strafes: ${js.strafes.length} | Air: ${js.airTicks} | Height: ${js.height.toFixed(1)}${full}]` });
  }
  if (js.streakLabel) parts.push({ cls: 'kz-chat-streak', text: ` · ${js.streakLabel}` });
  return parts;
}

/**
 * `box` is the chat element, `print` writes to the console, `settings` are the live settings (jumpStats, sfxEnabled, sfxVolume)
 * and `chatOpen()` says whether the player is in the game, where chat lines show.
 */
export function createJumpstatOutput({ box, print, settings, chatOpen }) {
  const clips = new Map();
  let playing = null;

  function chat(parts) {
    if (!chatOpen()) return;
    box.hidden = false;
    const row = document.createElement('div');
    row.className = 'kz-chat-line';
    for (const part of parts) row.append(Object.assign(document.createElement('span'), { className: part.cls ?? '', textContent: part.text }));
    box.append(row);
    while (box.children.length > MAX_CHAT_LINES) box.firstElementChild.remove();
    setTimeout(() => {
      row.classList.add('is-fading');
      setTimeout(() => {
        row.remove();
        if (!box.children.length) box.hidden = true;
      }, 500);
    }, CHAT_SECONDS * 1000);
  }

  function play(sound) {
    const file = jumpstatAudioFile(sound, settings.jumpStats.pack);
    const volume = Math.max(0, Math.min(1, settings.sfxVolume * 0.9));
    if (!file || !settings.sfxEnabled || volume <= 0) return;
    let clip = clips.get(file);
    if (!clip) {
      clip = new Audio(`assets/audio/gokz/${file}.mp3`);
      clip.preload = 'auto';
      clips.set(file, clip);
    }
    if (playing && playing !== clip) {
      playing.pause();
      playing.currentTime = 0;
    }
    playing = clip;
    clip.volume = volume;
    clip.currentTime = 0;
    void clip.play().catch(() => { /* No sound is no reason to stop the jump. */ });
  }

  return {
    chat,
    publish(js) {
      const { jumpStats } = settings;
      if (jumpStats.chat) chat(jumpstatChatParts(js, jumpStats.detail));
      if (jumpStats.console) print(formatJumpstatConsole(js));
      if (js.sound && jumpStats.sound) play(js.sound);
    },
    clear() {
      box.replaceChildren();
      box.hidden = true;
    },
  };
}
