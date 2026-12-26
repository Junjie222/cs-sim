// The HUD tab: what is drawn over the picture, while editing and in the video. Most rows are in index.html; the ones here belong to the
// movement overlays, whose settings travel with the export (export-spec.mjs).
import { check, note, select } from './editor-ui.mjs';
import { HUD_PLACES, HUD_SIZES } from './clip-hud.mjs';

/** What the HUD row of the Export page says is on: "Kill feed, crosshair", or "Off". `on(id)` answers a checkbox of the tab. */
export function hudSummary({ on, jump }) {
  const names = [on('video-player-hud') && 'Full HUD', on('video-killfeed') && 'Kill feed', on('video-crosshair') && 'Crosshair', on('video-speedo') && 'Speed',
    on('video-holds') && 'Key hints', jump && 'Jump stats', on('review-bot-esp') && 'Bot ESP', !on('video-weapon') && 'No viewmodel'].filter(Boolean);
  return names.map((name, index) => index && name !== 'Bot ESP' ? name[0].toLowerCase() + name.slice(1) : name).join(', ') || 'Off';
}

/** The viewmodel has a switch here and one in Scene > Visibility, and shows while both are on: what each says while the other is off. */
export const viewmodelNotes = ({ hud, hide }) => ({ hud: hide.split(',').includes('weapon') ? 'Off in Scene > Visibility.' : '', visibility: hud ? '' : 'Off in the HUD tab.' });

/** `more()` and `set(patch)` are the stored choices of the overlays, `notes()` what this take cannot show ({ playerHud, holds }), `look()` the look at the playhead. */
export function createHudPage({ $, more, set, notes, look }) {
  const rowOf = id => $(id).closest('label');
  const jump = check({ label: 'Jump stats', title: 'Take-off speed and distance of the last jump', change: on => set({ hudJump: on }) });
  const place = select({ label: 'Position', options: Object.entries(HUD_PLACES), title: 'Position of the speed, key hints and jump stats', change: value => set({ hudPlace: value }) });
  const size = select({ label: 'Size', options: HUD_SIZES.map(scale => [String(scale), `${scale * 100}%`]), title: 'Size of the speed, key hints and jump stats', change: value => set({ hudSize: Number(value) }) });
  const colors = check({ label: 'Speed colours', title: 'Speed turns yellow from 220 and green from 280; a key hint turns yellow when it worked', change: on => set({ hudPlain: !on }) });
  rowOf('video-holds').after(jump.el);
  rowOf('review-bot-esp').after(place.el, size.el, colors.el);
  // What a take from before these were kept, or the HUD chosen, leaves out: one line under the checkbox it is about.
  const hudNote = note(''), holdsNote = note(''), viewmodelNote = note('');
  rowOf('video-player-hud').after(hudNote);
  rowOf('video-holds').after(holdsNote);
  rowOf('video-weapon').after(viewmodelNote);
  viewmodelNote.hidden = true;
  /** Also while the playhead moves: who is hidden can have keyframes. */
  function refreshLook() {
    const text = viewmodelNotes({ hud: $('video-weapon').checked, hide: look().hide }).hud;
    if (viewmodelNote.textContent !== text) { viewmodelNote.textContent = text; viewmodelNote.hidden = !text; }
  }
  function refresh() {
    const now = more(), said = notes() ?? {}, moving = $('video-speedo').checked || $('video-holds').checked || now.hudJump;
    for (const [line, text] of [[hudNote, said.playerHud], [holdsNote, said.holds]]) { line.hidden = !text; line.textContent = text ?? ''; }
    refreshLook();
    jump.set(now.hudJump);
    for (const row of [place, size, colors]) row.el.hidden = !moving;
    place.set(now.hudPlace);
    size.set(String(now.hudSize));
    colors.set(!now.hudPlain);
  }
  return { refresh, refreshLook, summary: () => hudSummary({ on: id => $(id).checked, jump: more().hudJump }) };
}
