import {
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  NullTarget,
  Output,
  Quality,
  WebMOutputFormat,
  canEncodeVideo,
} from 'mediabunny';

const codecs = [
  { codec: 'avc', extension: 'mp4' },
  { codec: 'vp9', extension: 'webm' },
  { codec: 'vp8', extension: 'webm' },
];
export const VIDEO_FPS_OPTIONS = Object.freeze([30, 60, 120, 240]);
const BITRATE_BY_FPS = Object.freeze({
  30: 10_000_000,
  60: 16_000_000,
  120: 28_000_000,
  240: 42_000_000,
});
const maxDuration = 180;
const maxBytes = 512 * 1024 ** 2;

function outputFormat(extension) {
  return extension === 'mp4' ? new Mp4OutputFormat({ fastStart: 'reserve' }) : new WebMOutputFormat();
}

async function closeOutput(output) {
  if (output.state === 'pending' || output.state === 'started') {
    await output.cancel();
  }
}

async function selectEncoder(canvas, fps, quality, signal) {
  // Driver support claims can differ from actual encoder initialization.
  const probeCanvas = new OffscreenCanvas(canvas.width, canvas.height);
  const context = probeCanvas.getContext('2d', { alpha: false });
  context.fillRect(0, 0, probeCanvas.width, probeCanvas.height);
  const settings = { width: canvas.width, height: canvas.height, frameRate: fps, quality };
  let encoderError;

  for (const candidate of codecs) {
    signal?.throwIfAborted();
    const { codec, extension } = candidate;
    let probe;
    try {
      if (!(await canEncodeVideo(codec, settings))) continue;
      signal?.throwIfAborted();
      probe = new Output({ format: outputFormat(extension), target: new NullTarget() });
      const source = new CanvasSource(probeCanvas, { codec, quality });
      probe.addVideoTrack(source, { frameRate: fps, maximumPacketCount: 1 });
      await probe.start();
      await source.add(0, 1 / fps);
      await probe.finalize();
      signal?.throwIfAborted();
      return candidate;
    } catch (error) {
      signal?.throwIfAborted();
      encoderError = error;
    } finally {
      if (probe) await closeOutput(probe);
    }
  }

  throw new Error('No video encoder is available for this resolution and frame rate.', { cause: encoderError });
}

/** Draw must synchronously render the sampled pose into a fixed-size canvas. */
export async function renderVideo({ canvas, duration, fps, draw, onProgress, signal }) {
  if (!Number.isFinite(duration) || duration <= 0 || duration > maxDuration) {
    throw new RangeError(`Select a positive video duration of at most ${maxDuration} seconds.`);
  }
  if (!VIDEO_FPS_OPTIONS.includes(fps)) throw new RangeError('Choose 30, 60, 120, or 240 frames per second.');
  if (!globalThis.VideoEncoder || !globalThis.OffscreenCanvas) {
    throw new Error('Video export requires a desktop runtime with WebCodecs support.');
  }
  signal?.throwIfAborted();
  onProgress?.(0);

  const quality = new Quality({ bitrate: BITRATE_BY_FPS[fps] ?? 16_000_000 });
  const { codec, extension } = await selectEncoder(canvas, fps, quality, signal);
  const frameCount = Math.max(1, Math.ceil(duration * fps));
  const target = new BufferTarget();
  const output = new Output({ format: outputFormat(extension), target });
  let packetBytes = 0;
  const source = new CanvasSource(canvas, {
    codec,
    quality,
    keyFrameInterval: 1,
    onEncodedPacket: packet => { packetBytes += packet.data.byteLength; },
  });
  output.addVideoTrack(source, { frameRate: fps, maximumPacketCount: frameCount });

  try {
    await output.start();
    for (let frame = 0; frame < frameCount; frame += 1) {
      signal?.throwIfAborted();
      const timestamp = frame / fps;
      await draw(timestamp);
      await source.add(timestamp, 1 / fps);
      if (packetBytes > maxBytes) throw new Error('Video exceeds the export size limit. Trim the replay and try again.');
      if (frame % 8 === 0) {
        onProgress?.(0.98 * (frame + 1) / frameCount);
        // Let the app repaint its progress and process cancellation between batches.
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }

    onProgress?.(0.98);
    signal?.throwIfAborted();
    await output.finalize();
    signal?.throwIfAborted();
    const bytes = target.buffer;
    if (!bytes?.byteLength) throw new Error('The encoder produced an empty video.');
    if (bytes.byteLength > maxBytes) throw new Error('Video exceeds the export size limit. Trim the replay and try again.');
    onProgress?.(1);
    return { bytes, extension };
  } finally {
    await closeOutput(output);
  }
}
