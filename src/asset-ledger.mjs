// Owns the decoded models the maps, the loadout, a reviewed take and the armory share.
//
// Every entry has a key ("weapon:43", "team:ct"), a size and the owners using it. An owner names the keys it uses, so
// the reference count of an entry is the number of owners naming it, and naming a key twice, or before its model has
// arrived, is harmless. An entry nobody uses stays cached, which is what makes the next map or a second purchase fast,
// until the total passes the byte budget; then the least recently used spare entries are released first. An entry in use
// is never released, whatever the budget says.
export function createAssetLedger({ budgetBytes = Infinity, sharedBytes = () => 0 } = {}) {
  // Insertion order is the order of use: the first entry is the least recently used.
  const entries = new Map();
  const owners = new Map();
  const loading = new Map();
  let budget = budgetBytes;
  let evictions = 0;

  const references = key => {
    let count = 0;
    for (const keys of owners.values()) if (keys.has(key)) count++;
    return count;
  };
  const inUse = key => {
    for (const keys of owners.values()) if (keys.has(key)) return true;
    return false;
  };
  const touch = key => {
    const entry = entries.get(key);
    if (!entry) return undefined;
    entries.delete(key);
    entries.set(key, entry);
    return entry;
  };
  const totalBytes = () => {
    let total = sharedBytes();
    for (const entry of entries.values()) total += entry.bytes;
    return total;
  };

  function add(key, asset, { bytes = 0, dispose } = {}) {
    if (entries.has(key)) throw new Error(`The asset ledger already owns ${key}.`);
    entries.set(key, { asset, bytes: Number.isFinite(bytes) && bytes > 0 ? bytes : 0, dispose });
    return asset;
  }

  function evict(key) {
    const entry = entries.get(key);
    if (!entry || inUse(key)) return false;
    entries.delete(key);
    evictions++;
    try {
      entry.dispose?.(entry.asset, key);
    } catch (error) {
      console.warn(`Could not release ${key}.`, error);
    }
    return true;
  }

  // Releases the least recently used spare entries until the total fits `limit`. Shared textures are only given back
  // with the last model sampling them, so the total is measured again after every release.
  function trim(limit = budget) {
    const released = [];
    for (const key of [...entries.keys()]) {
      if (totalBytes() <= limit) break;
      if (evict(key)) released.push(key);
    }
    return released;
  }

  return {
    add,
    evict,
    trim,
    has: key => entries.has(key),
    /** The asset, marked as just used; undefined when it is not loaded. */
    get: key => touch(key)?.asset,
    /** The asset without marking it as used. */
    peek: key => entries.get(key)?.asset,
    /**
     * The asset, from the ledger, from a load already under way, or from `read()`, which resolves to
     * { asset, bytes, dispose } or null. Two callers asking for one key share a single read.
     */
    load(key, read) {
      const entry = touch(key);
      if (entry) return Promise.resolve(entry.asset);
      const pending = loading.get(key);
      if (pending) return pending;
      const load = Promise.resolve().then(read).then(result => {
        if (!result?.asset) return null;
        return add(key, result.asset, result);
      }).finally(() => { if (loading.get(key) === load) loading.delete(key); });
      loading.set(key, load);
      return load;
    },
    isLoading: key => loading.has(key),
    /** Replaces the keys `owner` uses; an empty list ends its use of everything. */
    hold(owner, keys) {
      const next = new Set(keys);
      if (next.size) owners.set(owner, next);
      else owners.delete(owner);
      for (const key of next) touch(key);
    },
    /** Adds keys to what `owner` already uses. */
    holdAlso(owner, keys) {
      const held = owners.get(owner) ?? new Set();
      for (const key of keys) { held.add(key); touch(key); }
      if (held.size) owners.set(owner, held);
    },
    drop: owner => owners.delete(owner),
    references,
    inUse,
    /** Releases everything no owner uses (idle in the lobby while memory is short). */
    releaseUnused: () => trim(-1),
    setBudget(bytes) { budget = bytes; },
    totalBytes,
    stats: () => ({
      budgetBytes: budget, totalBytes: totalBytes(), evictions, loading: [...loading.keys()],
      owners: Object.fromEntries([...owners].map(([owner, keys]) => [owner, [...keys]])),
      entries: [...entries].map(([key, entry]) => ({ key, bytes: entry.bytes, references: references(key) })),
    }),
  };
}
