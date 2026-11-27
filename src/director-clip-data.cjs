const states = ['equip', 'fire', 'secondary', 'reload', 'inspect'];
const optionalStates = new Set(['inspect', 'secondary']);
const sampleBytes = 40;
const maxComponentTargets = 8;
const isComponentTarget = target => typeof target === 'string' && /^attachment:[A-Za-z0-9_-]{1,96}$/u.test(target);

function clipSize(clip) {
  const { bones, frames, length, rate, keyed, reliable } = clip;
  if (!Array.isArray(bones) || !bones.length || bones.length > 256 || new Set(bones).size !== bones.length ||
      !bones.every(bone => typeof bone === 'string' && /^[A-Za-z0-9_-]{1,96}$/u.test(bone)) ||
      !Number.isSafeInteger(frames) || frames < 1 || frames > 8192 ||
      !Number.isFinite(length) || length < 0 || length > 20 ||
      !Number.isFinite(rate) || rate < 0 || (rate === 0 && (frames !== 1 || length !== 0)) || rate > 1000 ||
      ![keyed, reliable].every(bits => typeof bits === 'string' && bits.length === bones.length && /^[01]+$/u.test(bits))) {
    throw new Error('The Director clip metadata is invalid.');
  }
  const bytes = frames * bones.length * sampleBytes;
  if (bytes > 4 * 1024 ** 2) throw new Error('The Director clip exceeds its permitted bounds.');
  return bytes;
}

function selectClipRanges(manifest, bankBytes, weaponCode, route, skipInvalid = false) {
  if (manifest.animation_binary?.bytes !== undefined && manifest.animation_binary.bytes !== bankBytes) {
    throw new Error('The Director animation binary size does not match its manifest.');
  }
  const results = [];
  const seen = new Set();
  const available = manifest.clips ?? [];
  const stockInspect = available.find(clip => clip?.target === 'arms' && clip.weapon === weaponCode &&
    typeof clip.source_path === 'string' && clip.source_path.endsWith(`/S0/1P/Anims/FP_Core_${weaponCode}_S0_Inspect.uasset`));
  const routeMap = [
    ['idle', ['idle']],
    ['equip', ['equip', 'fast_equip']],
    ['fire', ['attack1', 'fire']],
    ['secondary', ['attack_alt', 'fire_alt']],
    ['reload', ['reload']],
    ['inspect', ['inspect']],
  ];
  const componentTargets = new Set();
  if (weaponCode === 'Melee' && route) {
    for (const [, sourceStates] of routeMap) for (const state of sourceStates) {
      for (const key of Object.keys(route[state] ?? {})) {
        if (isComponentTarget(key) && componentTargets.size < maxComponentTargets) componentTargets.add(key);
      }
    }
  }
  const routeEntries = route ? routeMap.flatMap(([state, sourceStates]) =>
    ['arms', 'gun', ...componentTargets].flatMap(target => {
      const targetPrefs = target === 'gun' ? ['gun', 'gun_core'] : [target];
      for (const sourceState of sourceStates) {
        for (const routeTarget of targetPrefs) {
          const name = route[sourceState]?.[routeTarget];
          if (typeof name !== 'string') continue;
          const entry = available.find(clip => clip?.target === routeTarget && clip.weapon === weaponCode && clip.name === name);
          if (entry) return [{ ...entry, state, target }];
        }
      }
      return [];
    })) : [];
  // Fall back to the firearm's stock clips for any state or target omitted by a skin route; keep custom melee rigs on their own route.
  const selected = route
    ? [...routeEntries, ...(weaponCode === 'Melee' ? [] : available), ...(stockInspect ? [{ ...stockInspect, state: 'inspect' }] : [])]
    : [...available, ...(stockInspect ? [{ ...stockInspect, state: 'inspect' }] : [])];
  for (const entry of selected) {
    if (!entry || entry.weapon !== weaponCode) continue;
    const { target, state, frames, rate, length, bones, keyed, reliable, byte_offset: start } = entry;
    const key = `${state}:${target}`;
    if (seen.has(key) || (!states.includes(state) && state !== 'idle') ||
        (target !== 'arms' && target !== 'gun' && !componentTargets.has(target))) continue;
    try {
      const size = clipSize(entry);
      if (!Number.isSafeInteger(start) || start < 16 || start % 4 || start + size > bankBytes) {
        throw new Error('The Director clip exceeds its binary file bounds.');
      }
      seen.add(key);
      results.push({ target, state, frames, rate, length, bones, keyed, reliable, start, size });
    } catch (error) {
      if (!skipInvalid && !optionalStates.has(state)) throw error;
    }
  }
  return results;
}

module.exports = { clipSize, selectClipRanges, states, optionalStates, sampleBytes, isComponentTarget, maxComponentTargets };
