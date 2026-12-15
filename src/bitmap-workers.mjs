// Decodes (and resizes) images into ImageBitmaps on worker threads.
//
// createImageBitmap on the page decodes off-thread, but Chromium finishes a resized, non-premultiplied bitmap on the
// main thread: 50-100 ms per 2048-4096 px weapon or map texture, which showed up as hitches when a weapon was bought.
// In a worker the whole job stays on that worker's thread, and the bitmap comes back as a transfer (no copy).
// The page's CSP allows workers from blob: URLs only, so the worker source is built here.

const WORKER_SOURCE = `self.onmessage = async ({ data: { id, blob, options } }) => {
  try {
    const bitmap = await createImageBitmap(blob, options);
    self.postMessage({ id, bitmap }, [bitmap]);
  } catch (error) {
    self.postMessage({ id, error: String(error && error.message || error) });
  }
};`;

let pool = null;
let nextId = 1;
const pending = new Map();
let cursor = 0;

function createPool() {
  if (typeof Worker !== 'function' || typeof Blob !== 'function' || typeof URL?.createObjectURL !== 'function') return [];
  const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
  const size = Math.max(1, Math.min(4, Math.floor((globalThis.navigator?.hardwareConcurrency ?? 4) / 2)));
  const workers = [];
  try {
    for (let i = 0; i < size; i++) {
      const worker = new Worker(url);
      worker.onmessage = ({ data }) => {
        const job = pending.get(data.id);
        if (!job) return;
        pending.delete(data.id);
        if (data.bitmap) job.resolve(data.bitmap);
        else job.fallback();
      };
      worker.onerror = event => {
        event.preventDefault?.();
        // A worker that cannot run (policy, crash) hands its jobs back to the page.
        for (const [id, job] of pending) if (job.worker === worker) { pending.delete(id); job.fallback(); }
        const index = workers.indexOf(worker);
        if (index >= 0) workers.splice(index, 1);
        worker.terminate();
      };
      workers.push(worker);
    }
  } catch {
    for (const worker of workers) worker.terminate();
    return [];
  }
  return workers;
}

/** createImageBitmap(blob, options), run in a worker when the platform allows it. */
export function decodeBitmap(blob, options = {}) {
  pool ??= createPool();
  if (!pool.length || !(blob instanceof Blob)) return createImageBitmap(blob, options);
  const worker = pool[cursor++ % pool.length];
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const fallback = () => createImageBitmap(blob, options).then(resolve, reject);
    pending.set(id, { resolve, fallback, worker });
    try { worker.postMessage({ id, blob, options }); } catch { pending.delete(id); fallback(); }
  });
}
