// The speed lane: a curve of how fast the film runs its take, the keys that bend it, and blocks where it freezes or rewinds. Its keys
// take part in the editor's one selection (film-selection.mjs) as film seconds, though they hang on moments of the take.
import { changeHold, createFilmClock, normalizeFilmTime, scaleSpeedKeys, SPEED_RANGE } from './film-time.mjs';
import { retimeFilm } from './film-retime.mjs';
import { formatTime, speedText } from './timecode.mjs';

const SAME = 1e-3;
const near = (times, t) => times.some(other => Math.abs(other - t) <= SAME);

/** What the lane has on it, in film order: [{ f, t, key }] for speed keys and [{ f, t, hold }] for freezes and rewinds the film shows. */
export function timeEntries(time, clock) {
  return [...(time?.speed ?? []).map(key => ({ f: clock.filmAt(key.t), t: key.t, key })),
    ...(time?.holds ?? []).map(hold => ({ f: clock.filmAt(hold.t), t: hold.t, hold }))].filter(entry => entry.f !== null).sort((a, b) => a.f - b.f);
}

/** The adapter film-selection.mjs asks for. `takeSeconds()` is the length of the take. */
export function timeLaneKeys(takeSeconds) {
  const clockOf = film => createFilmClock(film.time, takeSeconds());
  const shifted = (time, moving, by) => {
    const go = row => moving.some(entry => (entry.key ?? entry.hold) === row) ? { ...row, t: Math.min(takeSeconds(), Math.max(0, row.t + by)) } : row;
    return normalizeFilmTime({ ...time, speed: time.speed?.map(go), holds: time.holds?.map(go) });
  };
  const applied = (film, time) => {
    const before = clockOf(film);
    const { film: change, after } = retimeFilm(film, time, takeSeconds());
    return { change, after, place: t => after.place(before.locate(t), { near: true }) };
  };
  return {
    last: true,
    times: film => timeEntries(film.time, clockOf(film)).map(entry => entry.f),
    move(film, times, delta) {
      const { time } = film;
      const moving = timeEntries(time, clockOf(film)).filter(entry => near(times, entry.f));
      if (!moving.length || !delta) return null;
      const lead = moving[0];
      // Moving a key changes the very film seconds it is dragged along, so find the moment that ends up under the pointer. Keys
      // never pass one that stays.
      const still = (time.speed ?? []).filter(key => !moving.some(entry => entry.key === key)).map(key => key.t);
      let low = -Math.min(...moving.map(entry => entry.t)), high = takeSeconds() - Math.max(...moving.map(entry => entry.t));
      for (const entry of moving) if (entry.key) for (const t of still) if (t < entry.t) low = Math.max(low, t - entry.t + 0.01); else high = Math.min(high, t - entry.t - 0.01);
      if (time.reverse) delta = -delta;
      if (delta > 0) low = 0; else high = 0;
      if (high < low) return null;
      const goal = time.reverse ? lead.f - delta : lead.f + delta;
      const reached = by => { const f = createFilmClock(shifted(time, moving, by), takeSeconds()).filmAt(lead.t + by); return f === null ? null : (f - goal) * (time.reverse ? -1 : 1); };
      for (let step = 0; step < 32; step++) {
        const middle = (low + high) / 2, miss = reached(middle);
        if (miss === null) { if (delta > 0) high = middle; else low = middle; } else if (miss > 0) high = middle; else low = middle;
      }
      const by = (low + high) / 2;
      const { change, after, place } = applied(film, shifted(time, moving, by));
      return { change, place, times: moving.map(entry => after.filmAt(entry.t + by)).filter(f => f !== null) };
    },
    drop(film, times) {
      const gone = timeEntries(film.time, clockOf(film)).filter(entry => near(times, entry.f)).map(entry => entry.key ?? entry.hold);
      if (!gone.length) return null;
      return applied(film, normalizeFilmTime({ ...film.time, speed: film.time.speed?.filter(key => !gone.includes(key)), holds: film.time.holds?.filter(hold => !gone.includes(hold)) })).change;
    },
    copy: (film, times) => timeEntries(film.time, clockOf(film)).filter(entry => near(times, entry.f)).map(({ f, t, key, hold }) => ({ t: f, take: t, key, hold })),
    paste(film, items, delta) {
      const clock = clockOf(film);
      const base = clock.takeAt(Math.max(0, items[0].t + delta));
      // The distances of the take are kept, so a copied dip covers as much of the fight as it did.
      const rows = items.map(item => ({ ...item, take: base + item.take - items[0].take })).filter(item => item.take >= 0 && item.take <= takeSeconds());
      if (!rows.length) return null;
      const keys = rows.filter(row => row.key).map(row => ({ ...row.key, t: row.take }));
      const span = keys.length ? [Math.min(...keys.map(key => key.t)) - SAME, Math.max(...keys.map(key => key.t)) + SAME] : null;
      const time = normalizeFilmTime({ ...film.time,
        speed: [...(film.time?.speed ?? []).filter(key => !span || key.t < span[0] || key.t > span[1]), ...keys],
        holds: [...(film.time?.holds ?? []), ...rows.filter(row => row.hold).map(({ hold: { id: _old, ...hold }, take }) => ({ ...hold, t: take }))] });
      const { change, after, place } = applied(film, time);
      return { change, place, times: rows.map(row => after.filmAt(row.take)).filter(f => f !== null) };
    },
  };
}

// The curve runs on the logarithm of the speed: half and double are equally far from the middle.
const TOP = Math.log2(SPEED_RANGE.max), BOTTOM = Math.log2(SPEED_RANGE.min);
// The speeds a key sticks to when it is dragged up or down (Shift drags freely).
const STICKY = [0.1, 0.25, 0.5, 1, 2, 4], STICK_PIXELS = 3;
/** The speed `up` pixels above `v` on a lane `height` pixels high. */
export function liftedSpeed(v, up, height, { free = false } = {}) {
  const perPixel = (TOP - BOTTOM) / Math.max(1, height);
  const at = Math.min(TOP, Math.max(BOTTOM, Math.log2(v) + up * perPixel));
  const stuck = free ? undefined : STICKY.find(speed => Math.abs(Math.log2(speed) - at) <= STICK_PIXELS * perPixel);
  if (stuck) return stuck;
  const speed = 2 ** at;
  return Math.round(speed * (speed < 1 ? 100 : 20)) / (speed < 1 ? 100 : 20);
}
export const speedHeight = v => (Math.log2(Math.min(SPEED_RANGE.max, Math.max(SPEED_RANGE.min, v))) - BOTTOM) / (TOP - BOTTOM);
/** Points [x, y] of the curve, 0 to 1 along the film and up from the bottom. A freeze touches the bottom. */
export function speedCurvePoints(clock, steps = 14) {
  const { duration, spans, time } = clock;
  const points = [];
  if (!(duration > 0)) return points;
  const put = (f, v) => points.push([f / duration, v > 0 ? speedHeight(v) : 0]);
  for (const span of spans) {
    if (span.kind !== 'play') { put(span.f0, 0); put(span.f1, 0); continue; }
    const inside = (time?.speed ?? []).map(key => clock.filmAt(key.t)).filter(f => f !== null && f > span.f0 + 1e-6 && f < span.f1 - 1e-6).sort((a, b) => a - b);
    const stops = [span.f0, ...inside, span.f1];
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i] + 1e-6, b = stops[i + 1] - 1e-6;
      const flat = Math.abs(Math.abs(clock.rateAt(a)) - Math.abs(clock.rateAt((a + b) / 2))) < 1e-9 && Math.abs(Math.abs(clock.rateAt(a)) - Math.abs(clock.rateAt(b))) < 1e-9;
      for (let n = 0, count = flat ? 1 : steps; n <= count; n++) { const f = a + (b - a) * n / count; put(f, Math.abs(clock.rateAt(f))); }
    }
  }
  return points;
}

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attributes) => { const el = document.createElementNS(NS, tag); for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value); return el; };

/** The registered lane (editor-registry.mjs). `openPage(fold)` opens the Time tab at the numbers of what was picked. */
export function createTimeLane({ editor, openPage = () => {} }) {
  let host, curve, slow, fast, keyHost, lane;
  const keys = timeLaneKeys(() => editor.clock.takeSeconds);
  const area = (points, edge) => {
    if (!points.length) return '';
    const middle = 100 - 100 * speedHeight(1);
    const at = ([x, y]) => { const h = 100 - 100 * y; return `${(1000 * x).toFixed(2)} ${(edge === 'slow' ? Math.max(h, middle) : Math.min(h, middle)).toFixed(2)}`; };
    return `M${(1000 * points[0][0]).toFixed(2)} ${middle.toFixed(2)}L${points.map(at).join('L')}L${(1000 * points.at(-1)[0]).toFixed(2)} ${middle.toFixed(2)}Z`;
  };
  function resizeHold(block, hold, event) {
    const { duration, clock } = editor;
    const width = host.getBoundingClientRect().width;
    if (!editor.enabled() || event.button !== 0 || !(width > 0)) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    // The scale is the one at the press: the film gets longer under the pointer.
    const perPixel = duration / width;
    let last = clock.time;
    try { handle.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
    const move = moved => {
      const by = (moved.clientX - event.clientX) * perPixel;
      const seconds = Math.max(0.05, hold.seconds + by);
      block.style.width = `${100 * seconds / duration}%`;
      block.firstChild.textContent = `Freeze ${seconds.toFixed(2)} s`;
      last = changeHold(editor.film.time, hold.id, { seconds: Math.round(seconds * 100) / 100 });
    };
    const done = commit => () => {
      letGo();
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', finish);
      handle.removeEventListener('pointercancel', stop);
      if (!commit || !editor.editTime('Freeze length', last)) refresh();
    };
    const finish = done(true), stop = done(false);
    const letGo = editor.holdDrag(stop);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', stop);
  }
  /** A drag up or down: the picked keys get faster or slower together, each by as much. The film's length changes when it is let go. */
  function liftKeys(mark, key, times) {
    const { clock, duration } = editor;
    const height = keyHost.getBoundingClientRect().height;
    const moving = timeEntries(clock.time, clock).filter(entry => entry.key && near(times, entry.f)).map(entry => entry.t);
    const marks = [...keyHost.querySelectorAll('.time-key')].filter(other => near(times, Number(other.dataset.t)));
    let time = clock.time;
    return {
      move(up, event) {
        const v = liftedSpeed(key.v, up, height, { free: event.shiftKey });
        time = scaleSpeedKeys(clock.time, moving, v / key.v);
        for (const other of marks) {
          const row = time.speed.find(entry => near([Number(other.dataset.take)], entry.t));
          if (!row) continue;
          other.style.top = `${100 - 100 * speedHeight(row.v)}%`;
          other.title = speedText(row.v);
        }
        mark.dataset.speed = speedText(v);
        // The curve as it will be, at the places the take has on screen now.
        const next = createFilmClock(time, clock.takeSeconds);
        const points = speedCurvePoints(next).map(([x, y]) => [clock.place(next.locate(x * next.duration), { near: true }) / duration, y]);
        curve.setAttribute('d', points.length ? `M${points.map(([x, y]) => `${(1000 * x).toFixed(2)} ${(100 - 100 * y).toFixed(2)}`).join('L')}` : '');
      },
      done() { if (time === clock.time || !editor.editTime(moving.length > 1 ? 'Speed of the keys' : 'Speed', time)) editor.refreshLanes(); },
      undo() {},
    };
  }
  function refresh() {
    const { clock, film: { time } } = editor;
    const { duration } = clock;
    if (!host || !time || !(duration > 0)) return;
    const points = speedCurvePoints(clock);
    curve.setAttribute('d', points.length ? `M${points.map(([x, y]) => `${(1000 * x).toFixed(2)} ${(100 - 100 * y).toFixed(2)}`).join('L')}` : '');
    slow.setAttribute('d', area(points, 'slow'));
    fast.setAttribute('d', area(points, 'fast'));
    const picked = editor.selection.time?.times ?? [];
    const blocks = [];
    const spans = clock.spans;
    for (const [index, span] of spans.entries()) {
      if (index && span.part !== spans[index - 1].part) {
        const cut = Object.assign(document.createElement('i'), { className: 'time-cut', title: `Cut: ${formatTime(Math.abs(span.from - spans[index - 1].to))} of the take is left out here` });
        cut.style.left = `${100 * span.f0 / duration}%`;
        blocks.push(cut);
      }
      if (span.kind === 'play') continue;
      const hold = time.holds.find(row => row.id === span.id);
      const block = Object.assign(document.createElement('div'), { className: `time-block is-${span.kind} time-key-marker${near(picked, span.f0) ? ' is-picked' : ''}` });
      block.style.left = `${100 * span.f0 / duration}%`;
      block.style.width = `${100 * (span.f1 - span.f0) / duration}%`;
      block.append(Object.assign(document.createElement('span'), { textContent: span.kind === 'freeze' ? `Freeze ${hold.seconds.toFixed(2)} s` : `Rewind ${hold.back.toFixed(1)} s` }));
      block.title = `${span.kind === 'freeze' ? 'The take stands still' : 'The take runs back and shows it again'} for ${(span.f1 - span.f0).toFixed(2)} s (drag to move it, double click for its settings)`;
      if (span.kind === 'freeze') {
        const grip = Object.assign(document.createElement('i'), { className: 'time-grip', title: 'Drag to change how long it lasts' });
        grip.addEventListener('pointerdown', event => resizeHold(block, hold, event));
        block.append(grip);
      }
      block.addEventListener('dblclick', () => openPage('holds'));
      lane.bind(block, clock.filmAt(hold.t));
      blocks.push(block);
    }
    for (const { f, key } of timeEntries(time, clock)) {
      if (!key) continue;
      const mark = Object.assign(document.createElement('i'), { className: `time-key time-key-marker${near(picked, f) ? ' is-picked' : ''}${key.ease ? ` is-${key.ease}` : ''}` });
      mark.style.left = `${100 * f / duration}%`;
      mark.style.top = `${100 - 100 * speedHeight(key.v)}%`;
      mark.title = `${speedText(key.v)} at ${formatTime(f)} (click to select, drag sideways to move it, up or down for its speed, double click for its settings)`;
      mark.dataset.take = String(key.t);
      mark.addEventListener('dblclick', () => openPage('speed'));
      lane.bind(mark, f, { lift: times => liftKeys(mark, key, times) });
      blocks.push(mark);
    }
    keyHost.replaceChildren(...blocks);
  }
  return {
    id: 'time', label: 'Speed', order: 10, tape: 'var(--tape-time)', keys,
    shown: film => Boolean(film.time),
    count: () => { const n = (editor.film.time?.speed?.length ?? 0) + (editor.film.time?.holds?.length ?? 0); return n ? String(n) : ''; },
    build(into) {
      host = into;
      const drawing = svg('svg', { class: 'time-curve', viewBox: '0 0 1000 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
      const middle = 100 - 100 * speedHeight(1);
      drawing.append(svg('line', { class: 'time-one', x1: 0, x2: 1000, y1: middle, y2: middle }), slow = svg('path', { class: 'time-slow' }),
        fast = svg('path', { class: 'time-fast' }), curve = svg('path', { class: 'time-line' }));
      const sweep = Object.assign(document.createElement('div'), { className: 'time-sweep' });
      keyHost = Object.assign(document.createElement('div'), { className: 'time-keys' });
      host.append(drawing, sweep, keyHost);
      lane = editor.keyLane('time', { host: keyHost, sweepArea: sweep, markerClass: 'time-key-marker', gap: 0.01 });
    },
    refresh,
  };
}
