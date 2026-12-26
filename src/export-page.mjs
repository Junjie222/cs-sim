// The export page's own controls beside the first ones in index.html: what part of the film, frames or video, typed sizes and rates,
// layers, stills, the output folder, the reason a render cannot run, and the preview of the finished frame. The few choices every video
// needs stand open; the rest is in folds that say what they are set to (editor-rooms.mjs).
import { buttons, check, field, note, select, slider } from './editor-ui.mjs';
import { videoBitrate, VIDEO_SIZE_TARGETS } from './video.mjs';
import { HUD_PLACES, HUD_SIZES } from './clip-hud.mjs';
import { exportBlocked, memoryWarning, EXPORT_FORMATS, EXPORT_LAYERS, EXPORT_RANGES, ffmpegBytes, frameCount, isFfmpeg, parseFps, parseSize, sequenceBytes, sizeText, STILL_SCALES, stillPlan } from './export-spec.mjs';

const el = (tag, className, props = {}) => Object.assign(document.createElement(tag), className ? { className } : {}, props);
/** What the page says an export will be: "1920×1080 · 60 fps · 0:12 · 720 frames". `fit`: { fits, megabytes } of a size-capped video. */
export function exportSummary({ format, width, height, fps, seconds, blend, fadeIn, fadeOut, layers, fit, playerHud, holds }, clock) {
  const frames = frameCount(seconds, fps);
  return [`${width}×${height}`, `${fps} fps`, clock(seconds), `${frames.toLocaleString()} frames`,
    blend.samples > 1 && `${blend.samples}× frame blending`, (fadeIn || fadeOut) && 'fade', playerHud && 'player HUD', holds && 'hold buttons',
    layers.length && `${layers.length} ${layers.length === 1 ? 'layer' : 'layers'}`,
    format === 'png' && `about ${sizeText(sequenceBytes(width, height, frames, layers))}`,
    isFfmpeg(format) && `about ${sizeText(ffmpegBytes(format, width, height, frames))}`,
    fit && (fit.fits ? `under ${fit.megabytes} MB` : `too long for ${fit.megabytes} MB: mark a shorter range`)].filter(Boolean).join(' · ');
}

/**
 * `host`: settings() the whole export, more() and setMore(patch) this page's own part of it, span() what it covers, exporter
 * (film-export.mjs), hold(run) keeps the editor still while something draws, saveStill({...}), saveThumbnail(), clock, currentTime(),
 * changed(). hudNotes() is what the player's HUD and the hold buttons leave out of this take ({ playerHud, holds }). spanOf(range) is what another range would cover, and cameraName() whose view is rendered. Returns { refresh, blocked,
 * afterSave, notes }.
 */
export function createExportPage({ $, editor, host }) {
  const { registry } = editor;
  const studio = window.studio ?? {};
  const can = { sequence: Boolean(studio.exportFolder), layers: Boolean(studio.exportFolder), maxSize: host.maxSize, freeBytes: null, ffmpeg: studio.ffmpeg ? undefined : null };
  const set = patch => { host.setMore(patch); host.changed(); };
  const rowOf = id => $(id).closest('label');
  /** A section of the page, which editor-rooms.mjs puts in its fold. */
  const section = (id, title, ...rows) => registry.panels.add({ id, page: 'export', title, build: box => { box.append(...rows); } });
  const sectionOf = id => document.querySelector(`[data-panel="${id}"]`);

  // ── What is made ──
  const format = select({ label: 'Save as', options: Object.entries(EXPORT_FORMATS), title: 'PNG frames: a folder of numbered pictures, the sound, and timing.json with every frame’s time and camera',
    change: value => set({ format: value }) });
  // What part of the film, as four buttons that say how long each one is.
  const ranges = Object.entries(EXPORT_RANGES).map(([id, name]) => {
    const button = el('button', 'ed-choice', { type: 'button' }), length = el('span', 'ed-choice-sub');
    button.setAttribute('role', 'radio');
    button.append(el('span', '', { textContent: name }), length);
    button.addEventListener('click', () => { if (host.more().range !== id) set({ range: id }); });
    return { id, button, length };
  });
  const rangeRow = el('div', 'ed-choices');
  rangeRow.setAttribute('role', 'radiogroup');
  rangeRow.setAttribute('aria-label', 'What part of the film');
  rangeRow.append(...ranges.map(row => row.button));
  sectionOf('exportRange').append(rangeRow);
  const layers = Object.entries(EXPORT_LAYERS).map(([id, { label, about }]) => ({ id, ...check({ label, title: about,
    change: on => set({ layers: on ? [...host.more().layers, id] : host.more().layers.filter(other => other !== id) }) }) }));
  const far = slider({ label: 'Depth reaches', min: 5, max: 200, step: 1, reset: 60, format: value => `${value} m`, title: 'What is this far away or further is white',
    input: value => set({ depthFar: value }) });
  const layerNote = note('Each layer renders the clip once more.');
  // Formats an installed ffmpeg makes. Without one they can still be chosen: that shows what is missing and where to say it is.
  const ffmpegNote = note('');
  const ffmpegRow = buttons([{ text: 'Find ffmpeg…', title: 'Choose the ffmpeg.exe to use', run: () => findFfmpeg('choose') }, { text: 'Look again', title: 'Look in the usual places', run: () => findFfmpeg('reset') }]);
  // Looking starts a program, so it waits until a format asks for it.
  let asked = false;
  async function findFfmpeg(action = 'get') {
    asked = true;
    if (!studio.ffmpeg) return;
    try { can.ffmpeg = await studio.ffmpeg.info(action); refresh(); } catch (error) { editor.notify(error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')); }
  }
  section('exportFormat', 'File', format.el, ffmpegNote, ffmpegRow);
  section('exportLayers', 'Extra layers', ...layers.map(layer => layer.el), far.el, layerNote);

  // ── How the movement overlays are drawn ──
  const jump = check({ label: 'Take-off speed and distance of a jump', title: 'A line for the last jump: the speed it began with and, on level ground, how far it went', change: on => set({ hudJump: on }) });
  const hudPlace = select({ label: 'Overlay place', options: Object.entries(HUD_PLACES), title: 'Where the speed, the keys, the hold buttons and the jump are', change: value => set({ hudPlace: value }) });
  const hudSize = select({ label: 'Overlay size', options: HUD_SIZES.map(size => [String(size), `${size * 100}%`]), title: 'How large they are', change: value => set({ hudSize: Number(value) }) });
  const hudColor = check({ label: 'Colour the speed and hits', title: 'The speed is yellow from 220 and green from 280; a hold button is yellow for a moment when it worked', change: on => set({ hudPlain: !on }) });
  $('video-keys').closest('label').after(jump.el, hudPlace.el, hudSize.el, hudColor.el);
  // What a take from before these were kept, or the HUD chosen, leaves out: one line under the checkbox it is about.
  const hudNote = note(''), holdsNote = note('');
  $('video-player-hud').closest('label').after(hudNote);
  $('video-holds').closest('label').after(holdsNote);
  for (const id of ['video-player-hud', 'video-holds', 'video-speedo', 'video-keys']) $(id).addEventListener('change', () => refresh());

  // ── Typed sizes and rates, under their lists while those say Custom ──
  const size = field({ label: 'Size', placeholder: '1920 × 1080', title: 'Width × height in pixels, 64 to 7680', commit(text) {
    const typed = parseSize(text);
    if (!typed) return false;
    set(typed);
    return true;
  } });
  const rate = field({ label: 'Rate', placeholder: '60', title: 'Frames per second: 1 to 1000, also 59.94 or 60000/1001', commit(text) {
    const fps = parseFps(text);
    if (!fps) return false;
    set({ fps });
    return true;
  } });
  rowOf('video-aspect').after(size.el);
  rowOf('video-fps').after(rate.el);
  const centered = check({ label: 'Blur around the frame', title: 'The shutter opens half before the frame’s time and half after it, so sound and kills line up with the middle of the blur',
    change: on => set({ centerShutter: on }) });
  rowOf('video-shutter').after(centered.el);

  // ── Stills ──
  const still = select({ label: 'Size', options: STILL_SCALES.map(scale => [String(scale), scale === 1 ? 'As the export' : `${scale}× larger`]),
    change: value => set({ stillScale: Number(value) }) });
  const stillNote = note('');
  const stillRow = buttons([{ text: 'Clean frame', title: 'Save the frame at the playhead without overlays, straight to the output folder', command: 'frameGrab' }]);
  const kitRow = buttons([{ text: 'Copy frame', title: 'Copy the frame without overlays', command: 'frameCopy' }, { text: 'Thumbnail layers', title: 'Saves the frame, the players cut out, the map without them, the matte and the depth', command: 'frameLayers' }]);
  section('exportStill', 'Pictures', still.el, stillNote, stillRow, kitRow);

  // ── Where to ──
  const where = el('p', 'fine-print export-where');
  const saving = sectionOf('exportSaving');
  let folderName = '';
  const fileName = field({ label: 'File name', title: 'The name of what this take saves. Empty, it says the map, the kills or the movement, and the day. A number is added when the name is taken.',
    commit(text) { host.setName(text); refresh(); } });
  const folderRow = buttons([{ text: 'Change…', title: 'Choose where renders and frames go', run: () => folder('choose') }, { text: 'Use Videos', title: 'Back to the folder in Videos', run: () => folder('reset') }]);
  const ownFolder = check({ label: 'Make a folder for each video', title: 'Each video goes in a new folder with its name, together with its look and layers',
    change: on => folder(on ? 'separate' : 'together') });
  if (studio.outputFolder) saving.append(fileName.el, where, folderRow, ownFolder.el); else saving.hidden = true;
  async function folder(action = 'get') {
    if (!studio.outputFolder) return;
    try {
      const found = await studio.outputFolder(action);
      can.freeBytes = found.freeBytes;
      // The folder in Videos may still have an earlier name of the app; it goes by what it is.
      const shown = found.custom ? found.folder : 'The cs-sim folder in Videos';
      where.textContent = `${shown}${found.freeBytes ? ` · ${sizeText(found.freeBytes)} free` : ''}`;
      where.title = shown;
      folderName = found.custom ? found.folder.split(/[\\/]/).filter(Boolean).at(-1) ?? '' : 'Videos';
      folderRow.children[1].disabled = !found.custom;
      ownFolder.set(found.separate);
      refresh();
    } catch (error) { editor.notify(error.message); }
  }

  // ── Render and preview ──
  const blockedLine = el('p', 'fine-print export-blocked', { hidden: true });
  blockedLine.setAttribute('role', 'status');
  const foot = $('video').closest('.ed-export-foot');
  $('video').before(blockedLine);
  const warnLine = el('p', 'fine-print export-warning', { hidden: true }), warnText = el('span'), warnFix = el('button', '', { type: 'button' });
  warnLine.setAttribute('role', 'status');
  warnLine.append(warnText, warnFix);
  $('video').before(warnLine);
  let fix = null;
  warnFix.addEventListener('click', () => {
    // The page works its warning out again at every change, so what this press was for is taken first.
    const lower = fix;
    if (!lower || !editor.enabled()) return;
    const put = (id, value) => { $(id).value = String(value); $(id).dispatchEvent(new Event('change')); };
    if (lower.supersample) put('video-supersample', lower.supersample);
    if (lower.size) { if ($('video-resolution').value === 'custom') set({ width: lower.size.width, height: lower.size.height }); else put('video-resolution', lower.size.lines); }
    if (lower.layers) set({ layers: lower.layers });
    if (lower.range) set({ range: lower.range });
    refresh();
  });
  const previewButton = el('button', '', { type: 'button', innerHTML: '<svg class="ed-btn-glyph" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg><span class="ed-btn-label">Preview</span>', title: 'See the finished frame at the playhead: blending, overlays, look and layers as they will be saved' });
  previewButton.dataset.command = 'framePreview';
  foot.querySelector('.ed-buttons').prepend(previewButton);
  let memory = null;

  const specOf = ({ settings = host.settings(), span = host.span() } = {}) => {
    const { start, end, error } = span;
    const seconds = (end - start) / settings.speed;
    const { width, height, fps, quality } = settings;
    if (isFfmpeg(settings.format)) return { ...settings, seconds, error, bytes: ffmpegBytes(settings.format, width, height, frameCount(seconds, fps)) };
    return { ...settings, seconds, error, bytes: VIDEO_SIZE_TARGETS[quality] ?? videoBitrate(width, height, fps, quality) / 8 * seconds };
  };
  /** Why the page's export cannot run, or that of a film on the render list ({ settings, span }), or null. */
  const blocked = row => exportBlocked(specOf(row), can);

  const dialog = createPreview({ $, editor, host });

  registry.commands.add(
    { id: 'framePreview', label: 'Preview the finished frame', group: 'Export', keys: ['KeyP'], menu: 'file', section: 'export', keywords: 'final render check', run: () => dialog.open(), when: editor.enabled },
    { id: 'frameGrab', label: 'Save a clean frame', group: 'Export', keys: ['Shift+KeyG'], menu: 'file', section: 'export', keywords: 'screenshot still png picture grab', run: () => host.saveStill({ clean: true, quick: true }), when: editor.enabled },
    { id: 'frameCopy', label: 'Copy the frame', group: 'Export', menu: 'file', section: 'export', keywords: 'clipboard screenshot still', run: () => host.copyStill(), when: () => editor.enabled() && Boolean(studio.copyImage) },
    { id: 'frameLayers', label: 'Save thumbnail layers', group: 'Export', menu: 'file', section: 'export', keywords: 'cutout transparent player background matte depth youtube', run: () => host.saveThumbnail(), when: () => editor.enabled() && can.layers },
  );

  function refresh() {
    const more = host.more();
    const settings = host.settings();
    const custom = $('video-resolution').value === 'custom';
    format.set(more.format);
    for (const option of format.input.options) option.disabled = option.value === 'png' ? !can.sequence : isFfmpeg(option.value) && !studio.ffmpeg;
    ffmpegNote.hidden = ffmpegRow.hidden = !isFfmpeg(more.format);
    if (!ffmpegNote.hidden) {
      if (!asked) void findFfmpeg();
      ffmpegNote.textContent = can.ffmpeg ? 'Made by the ffmpeg on this computer.' : can.ffmpeg === undefined ? '' : 'This format is made by ffmpeg, a free program that has to be installed on this computer.';
      ffmpegNote.title = can.ffmpeg?.file ?? '';
    }
    for (const { id, button, length } of ranges) {
      const span = host.spanOf(id), chosen = id === more.range;
      button.setAttribute('aria-checked', String(chosen));
      button.disabled = Boolean(span.error) && !chosen;
      button.title = span.error ?? '';
      length.textContent = span.error ? 'None' : `${((span.end - span.start) / settings.speed).toFixed(2)} s`;
    }
    for (const layer of layers) layer.set(more.layers.includes(layer.id), { disabled: !can.layers });
    far.el.hidden = !more.layers.includes('depth');
    far.set(more.depthFar);
    layerNote.hidden = !more.layers.length;
    // A whole video that is slowed down says so without being looked for.
    if (settings.speed !== 1) $('video-more').open = true;
    const { speedo, keys, holds } = settings, lines = host.hudNotes?.() ?? {};
    for (const [line, text] of [[hudNote, lines.playerHud], [holdsNote, lines.holds]]) { line.hidden = !text; line.textContent = text ?? ''; }
    jump.set(more.hudJump);
    hudPlace.el.hidden = hudSize.el.hidden = !(speedo || keys || holds || more.hudJump);
    hudPlace.set(more.hudPlace);
    hudSize.set(String(more.hudSize));
    hudColor.el.hidden = !(speedo || holds);
    hudColor.set(!more.hudPlain);
    size.el.hidden = !custom;
    size.set(`${more.width} × ${more.height}`);
    rowOf('video-aspect').hidden = custom;
    rate.el.hidden = $('video-fps').value !== 'custom';
    rate.set(String(more.fps));
    centered.el.hidden = settings.blend.samples === 1;
    centered.set(more.centerShutter);
    rowOf('video-quality').hidden = more.format !== 'mp4';
    still.set(String(more.stillScale));
    const plan = stillPlan(settings.width, settings.height, more.stillScale, { maxSize: host.maxSize });
    stillNote.textContent = plan.error ?? `${plan.width}×${plan.height}${plan.parts > 1 ? `, drawn in ${plan.parts ** 2 * 4} passes` : ''}`;
    $('video').querySelector('.ed-render-text').textContent = more.format === 'png' ? 'Render frames' : 'Render video';
    const reason = editor.enabled() ? blocked() : null;
    blockedLine.hidden = !reason;
    blockedLine.textContent = reason ?? '';
    $('video').classList.toggle('is-blocked', Boolean(reason));
    memory = reason || !editor.enabled() ? null : memoryWarning(settings, host.freeMemory());
    // A free cam stands still in a render: with a path there, that is hardly ever what is meant.
    const standing = !reason && editor.enabled() && editor.mode === 'free' && more.range !== 'path' && editor.film.camera.keys.length > 1;
    const warning = memory ?? (standing ? { text: 'This films from where your free cam stands, without moving.', label: 'Film the camera path', patch: { range: 'path' } } : null);
    warnLine.hidden = !warning;
    warnText.textContent = warning?.text ?? '';
    warnFix.hidden = !warning?.label;
    warnFix.textContent = warning?.label ?? '';
    fix = warning?.patch ?? null;
    const { typed, fallback } = host.name();
    fileName.set(typed);
    fileName.input.placeholder = fallback;
  }
  editor.onFilm(() => refresh());
  // Flying moves the view every frame; the page only says something about which camera it is.
  let seenMode = editor.mode;
  editor.onView?.(() => { if (editor.mode !== seenMode) { seenMode = editor.mode; refresh(); } });
  void folder();
  refresh();
  /** What the closed folds of the page are set to ({ fold id: text }). */
  function notes() {
    const more = host.more(), { blend, fadeIn, fadeOut, speed } = host.settings();
    const list = names => names.filter(Boolean).map((name, index) => index ? name.toLowerCase() : name).join(', ');
    const on = (id, name) => $(id).checked && name;
    return { exportSaving: [host.name().typed, folderName].filter(Boolean).join(' · '),
      exportMotion: [blend.samples > 1 && `Blur ${blend.samples}×`, (fadeIn || fadeOut) && 'Fades', speed !== 1 && `${speed}× speed`].filter(Boolean).join(', '),
      exportOverlays: list([on('video-audio', 'Sound'), on('video-player-hud', 'Player HUD'), on('video-holds', 'Hold buttons'), on('video-speedo', 'Speed'), on('video-keys', 'Keys'), more.hudJump && 'Jumps', on('video-crosshair', 'Crosshair'), on('video-killfeed', 'Kill feed'), on('video-hide-viewmodel', 'No weapon')]) || 'No sound',
      exportMore: [more.format !== 'mp4' && EXPORT_FORMATS[more.format], more.layers.length && `${more.layers.length} ${more.layers.length === 1 ? 'layer' : 'layers'}`].filter(Boolean).join(', ') };
  }
  return { refresh, blocked, notes, get warning() { return memory?.text ?? ''; }, afterSave: () => void folder(), get previewOpen() { return dialog.isOpen; } };
}

// The finished frame in a window: drawn once when it opens and when something in it is changed, never while it stands.
function createPreview({ $, editor, host }) {
  const dialog = el('dialog', 'ed-settings export-preview');
  dialog.setAttribute('aria-label', 'Finished frame');
  const head = el('div', 'export-preview-head');
  const title = el('span', 'export-preview-title');
  const layer = el('select');
  layer.setAttribute('aria-label', 'Layer');
  layer.append(new Option('Picture', ''), ...Object.entries(EXPORT_LAYERS).map(([id, { label }]) => new Option(label, id)));
  const button = (text, hint, run) => {
    const node = el('button', '', { type: 'button', textContent: text, title: hint });
    node.addEventListener('click', run);
    return node;
  };
  const back = button('‹', 'One frame back (←)', () => step(-1));
  const next = button('›', 'One frame on (→)', () => step(1));
  const full = button('100%', 'Show every pixel', () => { full.setAttribute('aria-pressed', String(body.classList.toggle('is-full'))); });
  full.setAttribute('aria-pressed', 'false');
  const save = button('Save frame', 'Save exactly this picture', () => void savePicture());
  const close = button('Close', 'Close (Esc)', () => dialog.close());
  head.append(title, layer, back, next, full, save, close);
  const body = el('div', 'export-preview-body');
  const message = el('p', 'fine-print');
  dialog.append(head, body, message);
  $('ed-settings').after(dialog);
  let picture = null, drawing = false, again = false;

  async function draw() {
    if (drawing) { again = true; return; }
    drawing = true;
    title.textContent = 'Drawing…';
    save.disabled = true;
    try {
      do {
        again = false;
        const settings = host.settings();
        const seconds = host.currentTime();
        const span = host.span();
        picture = await host.previewFrame(settings, seconds, layer.value || undefined, span.error ? null : span);
        if (!picture) return;
        // The picture is put on a canvas of the page; the drawn one stays as it is for saving.
        const shown = body.firstChild ?? body.appendChild(el('canvas'));
        shown.width = picture.width;
        shown.height = picture.height;
        shown.getContext('2d').drawImage(picture, 0, 0);
        title.textContent = `${picture.width}×${picture.height} at ${host.clock(seconds)}`;
        message.textContent = (settings.fadeIn || settings.fadeOut) && !span.error && (seconds < span.start || seconds > span.end) ? 'This moment is outside the part that is exported, so it has no fade.' : '';
      } while (again);
      save.disabled = false;
    } catch (error) {
      title.textContent = 'No picture';
      message.textContent = error.message;
    } finally { drawing = false; }
  }
  function step(direction) {
    const { fps, speed } = host.settings();
    editor.seek(host.currentTime() + direction * speed / fps);
    void draw();
  }
  async function savePicture() {
    if (!picture) return;
    const bytes = await (await picture.convertToBlob({ type: 'image/png' })).arrayBuffer();
    await host.savePicture(bytes, layer.value || 'frame');
    message.textContent = $('status').textContent;
  }
  layer.addEventListener('change', () => void draw());
  dialog.addEventListener('keydown', event => {
    if (event.target === layer || (event.code !== 'ArrowLeft' && event.code !== 'ArrowRight')) return;
    event.preventDefault();
    step(event.code === 'ArrowLeft' ? -1 : 1);
  });
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => {
    picture = null;
    body.replaceChildren();
  });
  return {
    open() {
      if (!dialog.open) dialog.showModal();
      void draw();
    },
    get isOpen() { return dialog.open; },
  };
}
