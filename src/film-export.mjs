// Renders the film: an MP4, a folder of numbered frames with a timing file, stills of any size, the layers beside them and the
// preview of a finished frame. All of them draw through drawFrame below, so what the preview shows is what is saved.
//
// The game's own renderer draws every frame. `host` is the app: it owns the canvas, the take and the page's controls (see the call in
// app.mjs). A layer (view-passes.mjs) is a run of its own over the same frames, after the picture.
import { drawClipHud } from './clip-hud.mjs';
import { blendOffsets, createFrameBlender, fadeAudio, fadeLevel, joinAudio } from './export-effects.mjs';
import { EXPORT_LAYERS, fpsRatio, frameCount, frameFile, isFfmpeg, stillDraws, stillPlan, timingFile, weave } from './export-spec.mjs';
import { encodePng, encodeWav } from './png-encode.mjs';
import { clipTimeMap } from './take-audio.mjs';
import { renderVideo } from './video.mjs';
import { createSplitView } from './split-view.mjs';
import { DATA_LAYERS } from './view-passes.mjs';

/** Frames being compressed side by side. Each holds one canvas of the export's size. */
const PNG_WORKERS = 3;
const HUD_BAND = 512;
const SHARP = [0];

export const hasOverlays = settings => settings.playerHud || settings.speedo || settings.keys || settings.holds || settings.jump || settings.crosshair || settings.killFeed || Boolean(settings.caption.text);
const passOf = (layer, settings, packed = false) => layer && { kind: layer, far: settings.depthFar, packed };

/** Cuts the players out of a frame: `frame` with them, `plate` without, `matte` where they are. Straight alpha, RGBA. */
export function cutOut(frame, plate, matte) {
  const out = new Uint8Array(frame.length);
  for (let i = 0; i < frame.length; i += 4) {
    const alpha = matte[i];
    if (!alpha) continue;
    for (let c = 0; c < 3; c++) {
      // Take the map's share out of a half-covered edge, so no dark or bright rim comes along.
      const value = plate[i + c] + (frame[i + c] - plate[i + c]) * 255 / alpha;
      out[i + c] = value < 0 ? 0 : value > 255 ? 255 : value + 0.5;
    }
    out[i + 3] = alpha;
  }
  return out;
}

export function createFilmExport(host) {
  const { renderer } = host;
  let panels;
  const canvasOf = (width, height, options) => {
    const canvas = new OffscreenCanvas(width, height);
    return { canvas, context: canvas.getContext('2d', { alpha: false, ...options }) };
  };
  // Exports are exactly the chosen size: the display's pixel ratio would scale the canvas (and make odd sizes H.264 refuses).
  function setSize(width, height) {
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
  }
  /** The canvas as RGBA, top row first. */
  function readCanvas(width, height, into = new Uint8Array(width * height * 4)) {
    const gl = renderer.getContext();
    renderer.setRenderTarget(null);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, into);
    const stride = width * 4, row = new Uint8Array(stride);
    for (let top = 0, bottom = height - 1; top < bottom; top++, bottom--) {
      row.set(into.subarray(top * stride, (top + 1) * stride));
      into.copyWithin(top * stride, bottom * stride, (bottom + 1) * stride);
      into.set(row, bottom * stride);
    }
    return into;
  }

  /**
   * Draws the frame at `seconds` of the clip on the canvas. `offsets` are the sub-frames of a blended frame, `subpixels` shifts of a
   * large still; with several of either they are averaged. Returns the first sub-frame's { pose, mode, film, camera },
   * `mode` as the overlays need it.
   */
  async function drawFrame(view, clip, seconds, index, options) {
    const split = host.splitAt?.(clip.filmAt(seconds));
    if (!split) return drawView(view, clip, seconds, index, options);
    // Several cameras at once: each is a frame of its own, at the size of its panel.
    const plan = (panels ??= createSplitView()).begin(renderer, split.layout, split.views.length);
    let first;
    try {
      for (let panel = 0; panel < split.views.length; panel++) {
        // The motion blur is made from the way a camera came, and the frame before this one belongs to another camera.
        if (options.blur > 0) await drawView(view, clip, seconds - 1 / options.settings.fps, 0, { ...options, offsets: SHARP, subpixels: undefined, panel });
        const drawn = await drawView(view, clip, seconds, options.blur > 0 ? 1 : index, { ...options, panel });
        first ??= drawn;
        panels.keep(renderer, panel, plan);
      }
    } finally { panels.end(renderer, plan); }
    return first;
  }
  async function drawView(view, clip, seconds, index, { layer, settings, blender, offsets = SHARP, subpixels, packed, kind = 'export', blur = 0, panel = 0 }) {
    const pass = passOf(layer, settings, packed);
    const data = DATA_LAYERS.includes(layer);
    const count = offsets.length * (subpixels?.length ?? 1);
    if (count > 1) blender.begin(renderer, { linear: layer !== 'matte' });
    let first;
    const { filmAt } = clip;
    // A blended frame stays in its own shot: with a cut inside the shutter's opening it would show two cameras at once.
    const [from, to] = offsets.length > 1 && host.shotAround ? host.shotAround(filmAt(seconds)) : [-Infinity, Infinity];
    for (const [step, offset] of offsets.entries()) {
      const film = Math.min(to - 1e-6, Math.max(from, filmAt(seconds + offset)));
      const { pose, mode, hud = mode } = host.exportPose(film, index * offsets.length + step, blur, kind, panel);
      const knife = host.knifeForPlayback(pose);
      if (knife) {
        if (!knife.asset && knife.ready) await knife.ready;
        if (knife.error) throw knife.error;
        pose.weaponAsset = knife.asset;
      }
      if (pass) pose.pass = pass;
      for (const subpixel of subpixels ?? [null]) {
        if (subpixel) pose.subpixel = subpixel;
        renderer.info.reset();
        if (data) host.plainLook(view); else host.applyLook(view, blur, film);
        view.draw(renderer, pose, mode, pose.replayTime);
        if (count > 1) blender.add(renderer, 1 / count);
      }
      first ??= { pose, mode: hud, film, camera: view.cameraState?.() };
    }
    if (count > 1) blender.finish(renderer);
    return first;
  }
  /** Overlays and fades over a finished picture. */
  function finish(context, { pose, mode }, settings, width, height, time = null) {
    if (hasOverlays(settings)) drawClipHud(context, host.clipHudState(pose, settings, time, mode), width, height);
    if (!time) return;
    const cover = (level, color) => {
      if (level >= 1) return;
      context.globalAlpha = 1 - level;
      context.fillStyle = color;
      context.fillRect(0, 0, width, height);
      context.globalAlpha = 1;
    };
    cover(time.level ?? 1, time.color ?? '#000000');
    cover(fadeLevel(time.seconds, time.duration, settings.fadeIn, settings.fadeOut), '#000000');
  }
  const clipWith = clip => ({ ...clip, filmAt: at => Math.min(clip.end, Math.max(clip.start, clip.timeMap.replayTimeAt(Math.min(clip.duration, at)))) });
  const clipOf = (settings, start, end) => {
    const timeMap = clipTimeMap(start, end, settings.speed);
    return clipWith({ start, end, timeMap, duration: timeMap.duration });
  };
  async function prepare(settings) {
    await host.prepare(settings);
    const view = host.view();
    if (host.usesUtility()) await view.utilityReady(renderer);
    return view;
  }
  const offsetsFor = (settings, layer) => layer === 'depth' || layer === 'normal' ? SHARP
    : blendOffsets(settings.blend.samples, settings.fps, settings.blend.shutter, settings.centerShutter);
  // Layers of data are not supersampled: filtering would smear a depth split over two channels, and a matte has its anti-aliasing.
  const frameScale = (settings, layer) => DATA_LAYERS.includes(layer) ? 1 : settings.supersample;

  /** Depth in 16 bits from the two channels it was drawn into. */
  function readDepth(width, height, scratch) {
    const pixels = readCanvas(width, height, scratch);
    const data = new Uint16Array(width * height);
    for (let i = 0; i < data.length; i++) data[i] = pixels[4 * i] << 8 | pixels[4 * i + 1];
    return encodePng({ width, height, channels: 1, data });
  }

  /**
   * Renders [start, end] film seconds. `progress(state)` gets { frame, frames, pass, passes, layer, elapsed }; a cancel through
   * `signal` throws. `name`, `quick`: where to, without asking. Returns { saved, note } or { result } when the build cannot stream.
   */
  const renderClip = (settings, { start, end }, options) => renderParts(settings, [{ start, end }], options);

  /**
   * Renders several stretches of film one after the other into one video or folder. `parts`: [{ start, end, open }]; `open()` puts the
   * film a part belongs to on (render-list.mjs) and may take its time. Every part starts on a frame of the video. `joint` is how
   * two parts meet: { fall, rise } in seconds, how long the first takes to go away and the next to come up, `color` ('#rrggbb', black) what
   * they go through and `sound` false when the sound stays.
   */
  async function renderParts(settings, spans, { name, quick, signal, progress, joint: { fall = 0, rise = 0, color, sound: fades = true } = {} }) {
    const { fps, width, height } = settings;
    let frames = 0;
    const parts = spans.map(({ start, end, open }, i) => {
      const clip = clipOf(settings, start, end);
      const part = { clip, open, first: frames, frames: frameCount(clip.duration, fps), fadeIn: i ? rise : 0, fadeOut: i < spans.length - 1 ? fall : 0 };
      frames += part.frames;
      return part;
    });
    // A hair under the last frame's end, so rounding never adds one.
    const duration = parts.length > 1 ? (frames - 1e-6) / fps : parts[0].clip.duration;
    const passes = [undefined, ...settings.layers];
    const blender = settings.blend.samples > 1 ? createFrameBlender() : null;
    let on = null, view = null, drawnLayer = null, blur = 0;
    async function enter(part) {
      if (part === on) return;
      if (part.open) await part.open();
      signal.throwIfAborted();
      view = await prepare(settings);
      setSize(width, height);
      // Frame blending replaces the camera-velocity blur rather than stacking on top of it.
      blur = blender ? 0 : host.motionBlur();
      on = part;
      drawnLayer = null;
    }
    const muted = error => { console.warn('Game sound could not be mixed', error); return null; };
    async function sound() {
      if (!settings.audio) return null;
      const mixes = [];
      for (const part of parts) {
        const { clip } = part;
        await enter(part);
        const mix = await host.exportAudio(clip.timeMap, clip.duration, clip.start, clip.end).catch(muted);
        mixes.push({ audio: fades ? fadeAudio(mix, part.fadeIn, part.fadeOut) : mix, at: part.first / fps });
        signal.throwIfAborted();
      }
      return fadeAudio(parts.length > 1 ? joinAudio(mixes, duration) : mixes[0].audio, settings.fadeIn, settings.fadeOut);
    }
    try {
      const audio = await sound();
      await enter(parts[0]);
      signal.throwIfAborted();
      const started = performance.now();
      let last = parts[0];
      const run = {
        settings, parts, frames, duration, passes, audio, signal, name, quick,
        sidecar: parts.length > 1 ? undefined : host.lookSidecar(spans[0]),
        /** Draws frame `index` of the whole on the canvas: { first, part, film clip and time in both }. */
        async frame(index, layer, packed) {
          if (index < last.first || index >= last.first + last.frames) last = parts.findLast(part => part.first <= index);
          const part = last;
          await enter(part);
          if (drawnLayer !== (layer ?? '')) { host.applyFrame(view, frameScale(settings, layer)); drawnLayer = layer ?? ''; }
          const local = index - part.first;
          const first = await drawFrame(view, part.clip, local / fps, local, { layer, settings, blender, offsets: offsetsFor(settings, layer), packed, blur: layer ? 0 : blur });
          const level = fadeLevel(local / fps, part.clip.duration, part.fadeIn, part.fadeOut);
          return { first, part, time: { seconds: index / fps, duration, level, color } };
        },
        tell: (pass, frame) => progress?.({ frame, frames, pass: pass + 1, passes: passes.length, layer: EXPORT_LAYERS[passes[pass]]?.label ?? 'Picture', elapsed: (performance.now() - started) / 1000 }),
      };
      return settings.format === 'png' ? await renderFolder(run) : await renderMovie(run);
    } finally { blender?.dispose(); }
  }

  async function renderMovie({ settings, parts, frames, duration, passes, audio, frame, tell, signal, name, quick, sidecar }) {
    const { width, height, fps } = settings;
    let saved = null, result = null, note = '';
    try {
      for (const [pass, layer] of passes.entries()) await (isFfmpeg(settings.format) ? ffmpegMovie : movie)(pass, layer);
    } catch (error) {
      // The picture is finished and stays when a layer after it is canceled or fails.
      if (saved) error.kept = saved;
      throw error;
    }
    return result ? { result, note } : { saved, note: passes.length > 1 ? `${note} ${passes.slice(1).map(layer => EXPORT_LAYERS[layer].label).join(', ')} beside it.` : note };

    function compositeFor(layer, options) {
      if (layer || !(hasOverlays(settings) || settings.fadeIn > 0 || settings.fadeOut > 0 || parts.some(part => part.fadeIn || part.fadeOut))) return null;
      return canvasOf(width, height, options);
    }
    async function compose(composite, { first, time }) {
      composite.context.drawImage(renderer.domElement, 0, 0, width, height);
      finish(composite.context, first, settings, width, height, time);
    }
    async function movie(pass, layer) {
      const opened = {};
      const stream = host.videoStream(name, details => Object.assign(opened, details), { quick, sidecar: layer ? undefined : sidecar, beside: layer });
      if (layer && !stream) throw new Error('This build cannot save layers.');
      const composite = compositeFor(layer);
      let index = 0;
      const made = await renderVideo({
        canvas: composite?.canvas ?? renderer.domElement, duration, fps, signal, quality: settings.quality, stream, audio: layer ? null : audio,
        async draw() {
          const drawn = await frame(index, layer);
          if (composite) await compose(composite, drawn);
          tell(pass, ++index);
        },
      });
      if (layer) return;
      if (audio && !made.audioCodec) note = ' This runtime cannot encode audio, so the video has no sound.';
      if (made.streamed) saved = opened.saved ?? opened.filename ?? null; else result = made;
    }
    // An installed ffmpeg makes the file: it gets the finished frames as they are, one after the other.
    async function ffmpegMovie(pass, layer) {
      const file = await host.ffmpeg({ name, format: settings.format, width, height, rate: fpsRatio(fps), quick, beside: layer, sound: audio && !layer ? encodeWav(audio) : null });
      const composite = compositeFor(layer, { willReadFrequently: true });
      // One frame is on its way out while the next is drawn.
      const buffers = [new Uint8Array(width * height * 4), new Uint8Array(width * height * 4)];
      let writing = Promise.resolve(), done = false;
      try {
        for (let index = 0; index < frames; index++) {
          signal.throwIfAborted();
          const drawn = await frame(index, layer);
          if (composite) await compose(composite, drawn);
          const pixels = composite ? new Uint8Array(composite.context.getImageData(0, 0, width, height).data.buffer) : readCanvas(width, height, buffers[index % 2]);
          await writing;
          writing = file.write(pixels);
          writing.catch(() => {});
          tell(pass, index + 1);
          if (index % 8 === 0) await new Promise(resolve => setTimeout(resolve, 0));
        }
        await writing;
        signal.throwIfAborted();
        done = true;
        const name = await file.close(true, layer ? undefined : sidecar);
        if (!layer) saved = name;
      } finally { if (!done) await file.close(false).catch(() => {}); }
    }
  }

  // Several frames are compressed at once, each on a canvas of its own; a frame waits for the oldest before it is drawn.
  async function renderFolder({ settings, parts, frames, passes, audio, frame, tell, signal, name, quick, sidecar }) {
    const { width, height, fps } = settings;
    const folder = await host.openFolder({ name, quick });
    let done = false;
    const slots = Array.from({ length: PNG_WORKERS }, () => ({ ...canvasOf(width, height), busy: Promise.resolve() }));
    try {
      const rows = [], events = [];
      let counted = null;
      for (const [pass, layer] of passes.entries()) {
        const depth = layer === 'depth';
        for (let index = 0; index < frames; index++) {
          signal.throwIfAborted();
          const slot = slots[index % slots.length];
          await slot.busy;
          const { first, part, time } = await frame(index, layer, depth);
          const file = frameFile(index, layer);
          if (depth) slot.busy = readDepth(width, height, slot.scratch ??= new Uint8Array(width * height * 4)).then(bytes => folder.write(file, bytes));
          else {
            slot.context.drawImage(renderer.domElement, 0, 0, width, height);
            if (!layer) {
              finish(slot.context, first, settings, width, height, time);
              const { x, y, z, yaw, pitch, roll, fov } = first.camera;
              rows.push({ film: first.film, take: first.pose.replayTime, camera: [x, y, z, yaw, pitch, roll, fov] });
              // The film a part belongs to is only on while the part is drawn.
              if (counted !== part) { counted = part; events.push(...host.events(part.clip).map(event => ({ ...event, seconds: event.seconds + part.first / fps }))); }
            }
            slot.busy = slot.canvas.convertToBlob({ type: 'image/png' }).then(blob => blob.arrayBuffer()).then(bytes => folder.write(file, bytes));
          }
          // Reported at the next wait; until then it must not count as unhandled.
          slot.busy.catch(() => {});
          tell(pass, index + 1);
        }
        await Promise.all(slots.map(slot => slot.busy));
      }
      signal.throwIfAborted();
      if (audio) await folder.write('sound.wav', encodeWav(audio));
      if (sidecar) await folder.write('look.json', sidecar);
      await folder.write('timing.json', JSON.stringify(timingFile({ name, map: host.mapId(), width, height, fps, start: parts[0].clip.start, end: parts.at(-1).clip.end,
        speed: settings.speed, blend: settings.blend, layers: settings.layers, depthFar: settings.depthFar, sound: Boolean(audio),
        parts: parts.length > 1 ? parts.map(({ first, frames: count, clip }) => ({ frame: first + 1, frames: count, start: clip.start, end: clip.end })) : undefined,
        events, rows }), null, 1));
      done = true;
      return { saved: await folder.close(true), note: ` ${frames} frames with timing.json.` };
    } finally {
      await Promise.allSettled(slots.map(slot => slot.busy));
      if (!done) await folder.close(false).catch(() => {});
    }
  }

  // ── One frame ──
  const pointAt = (settings, seconds) => clipWith({ start: 0, end: host.duration(), duration: Infinity, timeMap: { replayTimeAt: offset => seconds + offset * settings.speed } });
  /** The film second a frame of the export starts at, so a preview of a blended frame shows the one that will be saved. */
  async function drawStill(settings, seconds, { layer, blended = false, blender, packed } = {}) {
    const view = await prepare(settings);
    setSize(settings.width, settings.height);
    host.applyFrame(view, frameScale(settings, layer));
    const offsets = blended && blender ? offsetsFor(settings, layer) : SHARP;
    const point = pointAt(settings, seconds);
    const blur = blended && !blender && !layer ? host.motionBlur() : 0;
    // The Look motion blur is made from the way the camera came: the frame before is drawn first.
    if (blur > 0) await drawFrame(view, point, -1 / settings.fps, 0, { settings, blur });
    return drawFrame(view, point, 0, blur > 0 ? 1 : 0, { layer, settings, blender, offsets, packed, kind: 'still', blur });
  }

  /**
   * The finished frame at film second `seconds` on a canvas: with its blending, overlays, look and fades, exactly as a render saves it.
   * `span` ({ start, end }) is the part of the film a render would take; a frame outside it has no fades.
   */
  async function previewFrame(settings, seconds, layer, span = null) {
    const blender = settings.blend.samples > 1 ? createFrameBlender() : null;
    try {
      const { canvas, context } = canvasOf(settings.width, settings.height);
      const first = await drawStill(settings, seconds, { layer, blended: true, blender });
      context.drawImage(renderer.domElement, 0, 0);
      const clip = span && seconds >= span.start - 1e-6 && seconds <= span.end + 1e-6 ? clipOf(settings, span.start, span.end) : null;
      const time = clip && { seconds: Math.max(0, clip.timeMap.outputTimeAt(seconds)), duration: clip.duration };
      if (!layer) finish(context, first, settings, settings.width, settings.height, time);
      return canvas;
    } finally { blender?.dispose(); }
  }

  /**
   * A still of `scale` times the export's size as a PNG: { bytes, width, height }. `clean` leaves the overlays out. A large one is
   * drawn in shifted parts (export-spec.mjs stillPlan); `progress(done, all)` counts them.
   */
  async function renderStill(settings, seconds, { scale = 1, clean = false, signal, progress } = {}) {
    const plan = stillPlan(settings.width, settings.height, scale, { maxSize: renderer.capabilities.maxTextureSize, freeMemory: host.freeMemory() });
    if (plan.error) throw new Error(plan.error);
    const overlays = !clean && hasOverlays(settings);
    if (plan.parts === 1) {
      const sized = { ...settings, width: plan.width, height: plan.height };
      const { canvas, context } = canvasOf(plan.width, plan.height);
      const first = await drawStill(sized, seconds);
      context.drawImage(renderer.domElement, 0, 0);
      if (overlays) drawClipHud(context, host.clipHudState(first.pose, settings, null, first.mode), plan.width, plan.height);
      return { bytes: await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer(), width: plan.width, height: plan.height };
    }
    const { base, parts, width, height } = plan;
    const view = await prepare(settings);
    const blender = createFrameBlender();
    try {
      setSize(base.width, base.height);
      // Each part is drawn without anti-aliasing of its own: four shifted draws give it that at the size of the large picture.
      host.applyFrame(view, 1, { samples: 0 });
      const picture = new Uint8Array(width * height * 3);
      const scratch = new Uint8Array(base.width * base.height * 4);
      const draws = stillDraws(parts);
      let first;
      for (const [index, { column, row, offsets }] of draws.entries()) {
        signal?.throwIfAborted();
        // The picture moves against the sample: left for one further right, up for one further down.
        first = await drawFrame(view, pointAt(settings, seconds), 0, 0, { settings, blender, kind: 'still', subpixels: offsets.map(({ x, y }) => ({ x: -x, y })) });
        weave(picture, readCanvas(base.width, base.height, scratch), base, parts, column, row);
        progress?.(index + 1, draws.length);
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      if (overlays) overlayBands(picture, width, height, host.clipHudState(first.pose, settings, null, first.mode));
      return { bytes: (await encodePng({ width, height, channels: 3, data: picture })).buffer, width, height };
    } finally { blender.dispose(); }
  }
  // The overlays of a large still, drawn a band at a time so no canvas of its full size is needed.
  function overlayBands(picture, width, height, state) {
    const canvas = new OffscreenCanvas(width, HUD_BAND);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    for (let top = 0; top < height; top += HUD_BAND) {
      const rows = Math.min(HUD_BAND, height - top);
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, width, HUD_BAND);
      context.translate(0, -top);
      drawClipHud(context, state, width, height);
      const { data } = context.getImageData(0, 0, width, rows);
      for (let i = 0, to = top * width * 3; i < data.length; i += 4, to += 3) {
        const alpha = data[i + 3] / 255;
        if (alpha) for (let c = 0; c < 3; c++) picture[to + c] = picture[to + c] * (1 - alpha) + data[i + c] * alpha;
      }
    }
  }

  /** The parts of a thumbnail as separate pictures, without overlays: the frame, the players cut out, the map alone, matte and depth. */
  async function renderThumbnail(settings, seconds, { name, quick, signal }) {
    const { width, height } = settings;
    const folder = await host.openFolder({ name, quick });
    let done = false;
    const png = (pixels, channels = 3) => {
      if (channels === 4) return encodePng({ width, height, channels, data: pixels });
      const data = new Uint8Array(width * height * 3);
      for (let from = 0, to = 0; from < pixels.length; from += 4) { data[to++] = pixels[from]; data[to++] = pixels[from + 1]; data[to++] = pixels[from + 2]; }
      return encodePng({ width, height, channels: 3, data });
    };
    try {
      const layers = {};
      for (const layer of [undefined, 'plate', 'matte']) {
        signal?.throwIfAborted();
        await drawStill(settings, seconds, { layer });
        layers[layer ?? 'frame'] = readCanvas(width, height);
      }
      await folder.write('frame.png', await png(layers.frame));
      await folder.write('background.png', await png(layers.plate));
      await folder.write('matte.png', await png(layers.matte));
      await folder.write('players.png', await png(cutOut(layers.frame, layers.plate, layers.matte), 4));
      signal?.throwIfAborted();
      await drawStill(settings, seconds, { layer: 'depth', packed: true });
      await folder.write('depth.png', await readDepth(width, height));
      done = true;
      return await folder.close(true);
    } finally { if (!done) await folder.close(false).catch(() => {}); }
  }

  return { renderClip, renderParts, previewFrame, renderStill, renderThumbnail };
}
