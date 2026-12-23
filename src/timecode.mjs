// Times as the editor writes them (00:03.25), and as you may type them.

export function formatTime(seconds, digits = 2) {
  const scale = 10 ** digits;
  const total = Math.max(0, Math.round((Number.isFinite(seconds) ? seconds : 0) * scale) / scale);
  const minutes = Math.floor(total / 60 + 1e-9);
  return `${String(minutes).padStart(2, '0')}:${(total - minutes * 60).toFixed(digits).padStart(digits ? digits + 3 : 2, '0')}`;
}

/**
 * The film second a typed time means, or null when it is not one:
 *   1:23.5, 0:03     minutes and seconds
 *   12.25, 12.25s    seconds
 *   +1.5, -0.25      from `now`
 *   t1234            a tick of the take (`atTick` turns it into film seconds)
 */
export function parseTime(text, { now = 0, atTick } = {}) {
  const value = String(text ?? '').trim().toLowerCase().replace(',', '.').replace(/\s*s$/, '');
  const tick = /^t\s*(\d{1,9})$/.exec(value);
  if (tick) return atTick?.(Number(tick[1])) ?? null;
  const match = /^([+-])?\s*(?:(\d{1,3}):)?(\d{1,6}(?:\.\d*)?|\.\d+)$/.exec(value);
  if (!match) return null;
  const seconds = Number(match[2] ?? 0) * 60 + Number(match[3]);
  return match[1] ? now + (match[1] === '-' ? -seconds : seconds) : seconds;
}
export const speedText = v => `${v >= 10 ? v.toFixed(0) : v >= 1 ? Number(v.toFixed(2)) : Number(v.toFixed(v < 0.1 ? 3 : 2))}×`;
