import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  NullTarget,
  Output,
  Quality,
  StreamTarget,
  WebMOutputFormat,
  canEncodeVideo,
  getFirstEncodableAudioCodec,
} from 'mediabunny';

// MP4 (H.264) only: WebM does not open in QuickTime, Messages or most editors, so a clip that cannot be encoded as MP4 fails
// with a reason instead of silently coming out as WebM.
const codecs = [
  { codec: 'avc', extension: 'mp4' },
];
// The rates in the list; any other from 1 to 1000 can be typed.
export const VIDEO_FPS_OPTIONS = Object.freeze([24, 25, 30, 48, 50, 60, 120, 240, 480]);
export const VIDEO_FPS_LIMITS = Object.freeze([1, 1000]);
export const VIDEO_RESOLUTIONS = Object.freeze({ 720: 720, 1080: 1080, 1440: 1440, 2160: 2160 });
// Width : height. Vertical and square outputs are for short-form clips.
export const VIDEO_ASPECTS = Object.freeze({ '16:9': [16, 9], '21:9': [64, 27], '4:3': [4, 3], '1:1': [1, 1], '4:5': [4, 5], '9:16': [9, 16] });
export const VIDEO_QUALITIES = Object.freeze({ standard: 0.09, high: 0.16, max: 0.28 });
export const VIDEO_SPEEDS = Object.freeze([0.1, 0.25, 0.5, 1, 2]);
const MAX_BITRATE = 180_000_000;
const MIN_BITRATE = 4_000_000;
// Buffered renders stay in memory; streamed renders go straight to disk.
const maxBufferedDuration = 180;
const maxStreamedDuration = 900;
const maxBytes = 512 * 1024 ** 2;
const maxStreamedBytes = 16 * 1024 ** 3;
const AUDIO_BITRATE = 192_000;
// Audio goes in half-second slices just ahead of the video so the muxer can interleave both tracks.
const AUDIO_SLICE_SECONDS = 0.5;

/** Output size for a resolution (the short side) and aspect ratio. Both sides are even. */
export function videoSize(resolution = 1080, aspect = '16:9') {
  const [w, h] = VIDEO_ASPECTS[aspect] ?? VIDEO_ASPECTS['16:9'];
  const short = VIDEO_RESOLUTIONS[resolution] ?? 1080;
  const even = value => Math.max(2, Math.round(value / 2) * 2);
  return w >= h ? { width: even(short * w / h), height: even(short) } : { width: even(short), height: even(short * h / w) };
}

// Size-capped qualities (for chat uploads such as Discord's 10 MB): the bitrate follows from the clip's length.
export const VIDEO_SIZE_TARGETS = Object.freeze({ 'size-10': 10_000_000, 'size-50': 50_000_000 });
// Hardware encoders overshoot their target (about 6% on a busy 720p60 clip) and the container adds a little.
const SIZE_HEADROOM = 0.8;
const MIN_SIZED_BITRATE = 400_000;

/**
 * Video bits per second that keep a clip of `duration` seconds under `bytes`, after its sound. Short clips stop at the
 * Max quality rate for the frame; a clip too long to fit even at the floor rate reports `fits: false`.
 */
export function sizedVideoBitrate(bytes, duration, { audio = true, width = 1920, height = 1080, fps = 60 } = {}) {
  const seconds = Math.max(duration, 0.1);
  const budget = bytes * 8 * SIZE_HEADROOM - (audio ? AUDIO_BITRATE * seconds : 0);
  const bitrate = Math.round(Math.min(videoBitrate(width, height, fps, 'max'), Math.max(MIN_SIZED_BITRATE, budget / seconds)));
  return { bitrate, fits: budget / seconds >= MIN_SIZED_BITRATE };
}

/** Bits per second for a frame size, rate and quality, in a range hardware encoders accept. */
export function videoBitrate(width, height, fps, quality = 'high') {
  const bitsPerPixel = VIDEO_QUALITIES[quality] ?? VIDEO_QUALITIES.high;
  // Encoders gain efficiency at high frame rates; scale the rate sub-linearly beyond 60 fps.
  const effectiveFps = fps <= 60 ? fps : 60 * (fps / 60) ** 0.7;
  return Math.round(Math.min(MAX_BITRATE, Math.max(MIN_BITRATE, width * height * effectiveFps * bitsPerPixel)));
}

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

  throw new Error(`MP4 (H.264) cannot be encoded at ${canvas.width}x${canvas.height} and ${fps} fps on this machine. Try a lower frame rate or resolution.`, { cause: encoderError });
}

async function audioCodecFor(extension, audio) {
  if (!audio || !globalThis.AudioEncoder) return null;
  const candidates = extension === 'mp4' ? ['aac', 'opus'] : ['opus'];
  return getFirstEncodableAudioCodec(candidates, {
    numberOfChannels: audio.numberOfChannels, sampleRate: audio.sampleRate, quality: new Quality({ bitrate: AUDIO_BITRATE }),
  }).catch(() => null);
}

function audioSlice(audio, start, length) {
  const slice = new AudioBuffer({ length, numberOfChannels: audio.numberOfChannels, sampleRate: audio.sampleRate });
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    slice.copyToChannel(audio.getChannelData(channel).subarray(start, start + length), channel);
  }
  return slice;
}

/**
 * Draw must synchronously render the sampled pose into a fixed-size canvas. With `stream` (a
 * WritableStream of { type: 'write', data, position } chunks) the file is written as it encodes;
 * otherwise the finished bytes are returned. `audio` (an AudioBuffer starting at the first frame)
 * becomes the sound track when the runtime can encode it; the result's `audioCodec` says which.
 */
export async function renderVideo({ canvas, duration, fps, draw, onProgress, signal, quality: qualityName = 'high', stream, audio }) {
  const sizeTarget = VIDEO_SIZE_TARGETS[qualityName];
  const maxDuration = stream ? maxStreamedDuration : maxBufferedDuration;
  if (!Number.isFinite(duration) || duration <= 0 || duration > maxDuration) {
    throw new RangeError(`Select a positive video duration of at most ${maxDuration} seconds.`);
  }
  if (!(fps >= VIDEO_FPS_LIMITS[0] && fps <= VIDEO_FPS_LIMITS[1])) throw new RangeError('Choose 1 to 1000 frames per second.');
  if (!globalThis.VideoEncoder || !globalThis.OffscreenCanvas) {
    throw new Error('Video export requires a desktop runtime with WebCodecs support.');
  }
  signal?.throwIfAborted();
  onProgress?.(0);

  const bitrate = sizeTarget
    ? sizedVideoBitrate(sizeTarget, duration, { audio: Boolean(audio), width: canvas.width, height: canvas.height, fps }).bitrate
    : videoBitrate(canvas.width, canvas.height, fps, qualityName);
  const quality = new Quality({ bitrate });
  const { codec, extension } = await selectEncoder(canvas, fps, quality, signal);
  const frameCount = Math.max(1, Math.ceil(duration * fps));
  const target = stream ? new StreamTarget(stream(extension), { chunked: true, chunkSize: 8 * 1024 ** 2 }) : new BufferTarget();
  const sizeLimit = stream ? maxStreamedBytes : maxBytes;
  const output = new Output({ format: outputFormat(extension), target });
  let packetBytes = 0;
  const source = new CanvasSource(canvas, {
    codec,
    quality,
    // A key frame every second keeps editors seeking fast; size-capped clips spend those bits on the picture.
    keyFrameInterval: sizeTarget ? 4 : 1,
    onEncodedPacket: packet => { packetBytes += packet.data.byteLength; },
  });
  output.addVideoTrack(source, { frameRate: fps, maximumPacketCount: frameCount });
  const audioCodec = await audioCodecFor(extension, audio);
  let audioSource;
  const audioLength = audioCodec ? Math.min(audio.length, Math.round(frameCount / fps * audio.sampleRate)) : 0;
  if (audioCodec) {
    audioSource = new AudioBufferSource({ codec: audioCodec, quality: new Quality({ bitrate: AUDIO_BITRATE }),
      onEncodedPacket: packet => { packetBytes += packet.data.byteLength; } });
    // Opus packets (20 ms) are the shortest of the candidates; leave headroom for encoder priming.
    output.addAudioTrack(audioSource, { maximumPacketCount: Math.ceil(audioLength / (audio.sampleRate * 0.02)) + 64 });
  }
  let audioWritten = 0;
  const writeAudio = async until => {
    const sliceLength = Math.round(audio.sampleRate * AUDIO_SLICE_SECONDS);
    while (audioSource && audioWritten < Math.min(until, audioLength)) {
      const length = Math.min(sliceLength, audioLength - audioWritten);
      await audioSource.add(audioSlice(audio, audioWritten, length));
      audioWritten += length;
    }
  };

  try {
    await output.start();
    for (let frame = 0; frame < frameCount; frame += 1) {
      signal?.throwIfAborted();
      const timestamp = frame / fps;
      await draw(timestamp);
      await source.add(timestamp, 1 / fps);
      if (audioSource) await writeAudio(Math.ceil((timestamp + AUDIO_SLICE_SECONDS) * audio.sampleRate));
      if (packetBytes > sizeLimit) throw new Error('Video exceeds the export size limit. Trim the replay and try again.');
      if (frame % 8 === 0) {
        onProgress?.(0.98 * (frame + 1) / frameCount);
        // Let the app repaint its progress and process cancellation between batches.
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }

    if (audioSource) await writeAudio(audioLength);
    onProgress?.(0.98);
    signal?.throwIfAborted();
    await output.finalize();
    signal?.throwIfAborted();
    if (stream) {
      onProgress?.(1);
      return { extension, streamed: true, bytes: null, size: packetBytes, audioCodec };
    }
    const bytes = target.buffer;
    if (!bytes?.byteLength) throw new Error('The encoder produced an empty video.');
    if (bytes.byteLength > maxBytes) throw new Error('Video exceeds the export size limit. Trim the replay and try again.');
    onProgress?.(1);
    return { bytes, extension, audioCodec };
  } finally {
    await closeOutput(output);
  }
}
