// The small picture of a take in the take menu: the picture that is on screen anyway, made small once the editor stands still.
// The desktop app keeps it (take-pictures.cjs).

export const PICTURE_WIDTH = 480, PICTURE_HEIGHT = 270;
// An opened take first gets its textures and weapons, and an edit is followed by the next one.
const OPENED_WAIT_MS = 1500, EDITED_WAIT_MS = 5000;

/** The largest 16:9 part in the middle of a picture. */
export function pictureCrop(width, height, ratio = PICTURE_WIDTH / PICTURE_HEIGHT) {
  const w = Math.min(width, Math.round(height * ratio)), h = Math.min(height, Math.round(width / ratio));
  return { x: Math.round((width - w) / 2), y: Math.round((height - h) / 2), width: w, height: h };
}

async function smallJpeg(bitmap) {
  const canvas = new OffscreenCanvas(PICTURE_WIDTH, PICTURE_HEIGHT);
  canvas.getContext('2d', { alpha: false }).drawImage(bitmap, 0, 0, PICTURE_WIDTH, PICTURE_HEIGHT);
  bitmap.close();
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 })).arrayBuffer());
}

/**
 * `want(name)` asks for a picture of the open take, `{ replace }` also when it has one. When `due`, the frame loop calls take(canvas)
 * right after it drew: only then does the canvas still hold the picture. `save(name, bytes, replace)` keeps it.
 */
export function createTakePicture({ save, setTimer = setTimeout, clearTimer = clearTimeout, grab = (canvas, crop) => createImageBitmap(canvas, crop.x, crop.y, crop.width, crop.height, { resizeWidth: PICTURE_WIDTH, resizeHeight: PICTURE_HEIGHT, resizeQuality: 'medium' }),
  shrink = smallJpeg, idle = fn => requestIdleCallback(fn, { timeout: 2000 }), onError = error => console.warn('No picture of this take.', error) }) {
  let wanted = null, timer = null;
  const picture = {
    due: false,
    want(name, { replace = false } = {}) {
      if (!save || !name) return;
      // An edit made before the first picture was taken makes that one the picture of the edit.
      wanted = { name, replace: replace || (wanted?.name === name && wanted.replace) };
      clearTimer(timer);
      picture.due = false;
      timer = setTimer(() => { picture.due = true; }, replace ? EDITED_WAIT_MS : OPENED_WAIT_MS);
    },
    /** The take is closed: what was not taken yet is not taken any more. */
    cancel() { clearTimer(timer); wanted = null; picture.due = false; },
    take(canvas) {
      const job = wanted;
      wanted = null;
      picture.due = false;
      if (!job || !canvas.width || !canvas.height) return Promise.resolve(false);
      // The copy is asked for within the frame; making it small and writing it waits for a quiet moment.
      return grab(canvas, pictureCrop(canvas.width, canvas.height))
        .then(bitmap => new Promise(resolve => idle(() => resolve(shrink(bitmap)))))
        .then(bytes => save(job.name, bytes, job.replace)).catch(error => { onError(error); return false; });
    },
  };
  return picture;
}
