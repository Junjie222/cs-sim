// Spreads texture uploads over frames. A texture goes up in one call that holds the main thread, about 5 ms for an
// uncompressed 1024x1024 one, so a budget that is only looked at between calls is overrun by whichever texture comes last.
// The pace guesses what the next one takes from the ones before it and says to wait for a frame before it, not after.

// Milliseconds a pixel takes until the first upload has been timed.
const PLAIN_MS = 5 / (1024 * 1024);
const COMPRESSED_MS = 1 / (1024 * 1024);

/** `budget()` is how many milliseconds of a frame uploads may take now. A frame always takes at least one texture. */
export function createUploadPace({ budget, now = () => performance.now() }) {
  const rates = { plain: PLAIN_MS, compressed: COMPRESSED_MS };
  let start = now();
  let uploads = 0;
  const kind = texture => texture.isCompressedTexture ? 'compressed' : 'plain';
  const pixels = ({ image, mipmaps }) => (image?.width || mipmaps?.[0]?.width || 1) * (image?.height || mipmaps?.[0]?.height || 1);
  return {
    /** Whether `texture` should wait for the next frame: after waiting, call nextFrame() and upload it. */
    full: texture => uploads > 0 && now() - start + pixels(texture) * rates[kind(texture)] > budget(),
    nextFrame() {
      start = now();
      uploads = 0;
    },
    /** Uploads through `run` and remembers how long it took. */
    upload(texture, run) {
      const before = now();
      run(texture);
      uploads += 1;
      const size = pixels(texture);
      // Small ones say more about the call than about the pixels.
      if (size >= 65536) rates[kind(texture)] += ((now() - before) / size - rates[kind(texture)]) * 0.25;
    },
  };
}
