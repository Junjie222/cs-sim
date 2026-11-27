// A take can change knives mid-recording. Keep one decoded cosmetic for seeking
// and serialize reads so dragging the playhead never opens the whole library.
export function createReplayKnifeCache(load, onReady) {
  let current;
  let pending = Promise.resolve();

  function clear() {
    current?.asset?.dispose?.();
    current = undefined;
  }

  function request(key, agentCode) {
    if (current?.key === key && current.agentCode === agentCode) return current;
    clear();
    const entry = { key, agentCode };
    current = entry;
    pending = pending.then(async () => {
      if (current !== entry) return;
      try {
        const asset = await load(key, agentCode);
        if (current !== entry) { asset.dispose?.(); return; }
        entry.asset = asset;
      } catch (error) {
        if (current !== entry) return;
        entry.error = error;
      }
      onReady(entry);
    });
    entry.ready = pending;
    return entry;
  }
  return { request, clear };
}
