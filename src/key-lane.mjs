// A keyframe lane on the timeline: diamonds you click, drag and (on a lane with a selection) pick together, and the empty part
// of the lane you sweep across; a sweep that leaves the lane up or down picks on the lanes it reaches too. The owner keeps the keys and the selection; the lane only turns pointer moves into calls.
import { clickKeyPick, createKeyPicks, isKeyPicked, shiftKeyPicks, sweepKeyPicks } from './key-picks.mjs';
import { snapDelta } from './timeline-snap.mjs';

const TICK = 1 / 128;
const SWEEP_PIXELS = 4;
// Up or down, a sweep starts later: a click on a lane is rarely quite still.
const SWEEP_DOWN_PIXELS = 10;
const DRAG_PIXELS = 3;
const SNAP_PIXELS = 8;

/** The take time under a pointer at `clientX` on a lane whose box is `rect`. */
export function laneTime(clientX, rect, total) {
  return Math.min(total, Math.max(0, (clientX - rect.left) / rect.width * total));
}

/** How far keys at `moving` may shift: inside the take, and `gap` short of the keys that stay (`still`). */
export function dragRange(moving, still, total, gap) {
  let min = -Math.min(...moving);
  let max = total - Math.max(...moving);
  for (const s of still) for (const m of moving) {
    // Keys already closer than the gap stay where they are rather than being pushed apart.
    if (s < m) min = Math.max(min, Math.min(0, s + gap - m));
    else if (s > m) max = Math.min(max, Math.max(0, s - gap - m));
  }
  return { min, max };
}

/**
 * `host` holds the diamonds. `sweepArea` (optional) is the part of the lane that takes a press on empty track; without it, and
 * without `picks` ({ get, set }), the lane has no selection. `times()` lists every key, `move(times, delta, { snapped, at })`
 * retimes keys (`at` is where the dragged one landed), `redraw()` rebuilds the diamonds and `snapTo(moving)` lists the times a
 * drag sticks to (Shift drags freely).
 *
 * `picks.set(next, { adds })` says whether Ctrl or Shift was held: a selection over several lanes keeps the others' then.
 * `picks.others()` lists the diamonds picked on other lanes, which move along with a drag, and `guide(t)` draws the line where a
 * drag has stuck (null: none). `lanes()` lists every lane that shares the selection, for a sweep over several.
 */
export function createKeyLane({ host, sweepArea = null, markerClass, enabled, duration, times, move, redraw, seek, label, picks = null, snapTo = null, guide = null, lanes = null, gap }) {
  // What a press in progress does when it is given up: Esc, or the pointer being taken away.
  let cancel = null;
  let pressed = null;
  const mark = (el, t) => el.classList.toggle('is-picked', isKeyPicked(picks.get(), t));

  // Follows one press until it ends. `done(event)` runs on release; giving up runs `undo` instead.
  function follow(element, event, { onMove, done, undo }) {
    try { element.setPointerCapture(event.pointerId); } catch { /* synthetic pointers have nothing to capture */ }
    const stop = () => {
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', finish);
      element.removeEventListener('pointercancel', giveUp);
      cancel = null;
      guide?.(null);
    };
    const finish = () => { stop(); done(); };
    const giveUp = () => { stop(); undo(); };
    element.addEventListener('pointermove', onMove);
    element.addEventListener('pointerup', finish);
    element.addEventListener('pointercancel', giveUp);
    pressed = element;
    cancel = () => {
      try { element.releasePointerCapture(event.pointerId); } catch { /* already released */ }
      giveUp();
    };
  }

  // The part of a sweep that lies on this lane: a box, and the keys under it picked.
  let box = null;
  const part = {
    rect: () => (sweepArea ?? host).getBoundingClientRect(),
    picked: () => picks.get(),
    sweep(from, to, base, adds) {
      const total = duration();
      box ??= Object.assign(document.createElement('i'), { className: 'ed-sweep-box' });
      if (box.parentNode !== host) host.append(box);
      box.style.left = `${100 * Math.min(from, to) / total}%`;
      box.style.width = `${100 * Math.abs(to - from) / total}%`;
      picks.set(sweepKeyPicks(times(), from, to, base), { adds });
      this.show();
    },
    show() { for (const el of host.querySelectorAll(`.${markerClass}`)) if (el.dataset.t !== undefined) mark(el, Number(el.dataset.t)); },
    /** The sweep has left this lane: its keys are picked as they were. */
    leave(before) {
      box?.remove();
      if (before) { picks.set(before, { adds: true }); this.show(); }
    },
  };

  // Empty lane: a drag sweeps a selection (Ctrl or Shift adds to it), a click drops it and puts the playhead there.
  sweepArea?.addEventListener('pointerdown', event => {
    const total = duration();
    const rect = sweepArea.getBoundingClientRect();
    if (!enabled() || event.button !== 0 || !(total > 0) || !(rect.width > 0)) return;
    const from = laneTime(event.clientX, rect, total);
    const adds = event.ctrlKey || event.metaKey || event.shiftKey;
    const before = picks.get();
    // The other lanes as they are at the press: where they lie and what is picked on them.
    const others = (lanes?.() ?? []).filter(lane => lane.part && lane.part !== part).map(lane => ({ part: lane.part, box: lane.part.rect(), before: lane.part.picked(), on: false }))
      .filter(other => other.box.width > 0 && other.box.height > 0);
    let swept = false;
    follow(sweepArea, event, {
      onMove(moved) {
        if (!swept && Math.abs(moved.clientX - event.clientX) < SWEEP_PIXELS && !(others.length && Math.abs(moved.clientY - event.clientY) >= SWEEP_DOWN_PIXELS)) return;
        swept = true;
        const to = laneTime(moved.clientX, rect, total);
        // Without Ctrl or Shift this lets go of what is picked on every other lane; the ones the sweep reaches pick again.
        part.sweep(from, to, adds ? before.times : [], adds);
        const top = Math.min(event.clientY, moved.clientY), bottom = Math.max(event.clientY, moved.clientY);
        for (const other of others) {
          const on = other.box.top + other.box.height > top && other.box.top < bottom;
          if (on) other.part.sweep(from, to, adds ? other.before.times : [], true);
          else if (other.on || !adds) other.part.leave(adds ? other.before : createKeyPicks());
          other.on = on;
        }
      },
      done() {
        part.leave();
        for (const other of others) other.part.leave();
        if (!swept && !adds) {
          picks.set(createKeyPicks());
          seek(from);
        }
        redraw();
      },
      undo() {
        part.leave(before);
        for (const other of others) other.part.leave(other.before);
        redraw();
      },
    });
  });

  return {
    /** This lane's share of a sweep that started on another one. Only for lanes with a selection. */
    part: picks ? part : null,
    /**
     * Makes `el` the diamond of the key at `t`: a click goes to it (and picks it), a drag retimes it with the keys picked with it.
     * `lift(times)` (optional) starts a drag up or down, for a key that has a height: { move(pixels, event), done(), undo() }. Which
     * of the two a drag is, is settled by where it goes first.
     */
    bind(el, t, { lift = null } = {}) {
      el.dataset.t = String(t);
      el.addEventListener('pointerdown', event => {
        const total = duration();
        const rect = host.getBoundingClientRect();
        if (!enabled() || event.button !== 0 || !(total > 0) || !(rect.width > 0)) return;
        event.preventDefault();
        event.stopPropagation();
        const toggle = Boolean(picks) && (event.ctrlKey || event.metaKey);
        const extend = Boolean(picks) && event.shiftKey;
        const all = times();
        const together = Boolean(picks) && isKeyPicked(picks.get(), t) && !toggle && !extend;
        const moving = together ? all.filter(other => isKeyPicked(picks.get(), other)) : [t];
        const others = together ? picks.others?.() ?? [] : [];
        const range = dragRange(moving, all.filter(other => !moving.includes(other)), total, gap);
        for (const other of others) {
          range.min = Math.max(range.min, -Number(other.dataset.t));
          range.max = Math.min(range.max, total - Number(other.dataset.t));
        }
        const targets = snapTo?.(moving) ?? [];
        const reach = Math.max(0.04, SNAP_PIXELS / rect.width * total);
        const elements = [...[...host.querySelectorAll(`.${markerClass}`)].filter(other => moving.includes(Number(other.dataset.t))), ...others];
        let dragged = false;
        let lifted = null;
        let delta = 0;
        let stuck = false;
        follow(el, event, {
          onMove(moved) {
            const across = Math.abs(moved.clientX - event.clientX), up = event.clientY - moved.clientY;
            if (!dragged && !lifted && lift && Math.abs(up) >= DRAG_PIXELS && Math.abs(up) > across) lifted = lift(moving);
            if (lifted) return lifted.move(up, moved);
            if (!dragged && across < DRAG_PIXELS) return;
            dragged = true;
            const raw = (moved.clientX - event.clientX) / rect.width * total;
            const snapped = targets.length && !moved.shiftKey ? snapDelta(raw, moving, targets, reach, range.min, range.max) : null;
            stuck = Boolean(snapped?.snapped);
            guide?.(stuck ? snapped.edge : null);
            delta = stuck ? snapped.delta : Math.max(range.min, Math.min(range.max, Math.round(raw / TICK) * TICK));
            for (const other of elements) {
              const at = Number(other.dataset.t) + delta;
              other.style.left = `${100 * Math.min(1, Math.max(0, at / total))}%`;
              other.title = `${label(at)}${stuck ? ' (snapped)' : ''}`;
            }
          },
          done() {
            if (lifted) {
              if (picks && !together) picks.set(clickKeyPick(createKeyPicks(), [t], t), { adds: false });
              return lifted.done();
            }
            if (!dragged || Math.abs(delta) < 1e-4) {
              if (picks) picks.set(clickKeyPick(picks.get(), all, t, { toggle, extend }), { adds: toggle || extend });
              redraw();
              if (!toggle && !extend) seek(t);
              return;
            }
            if (picks) picks.set(together ? shiftKeyPicks(picks.get(), delta) : clickKeyPick(createKeyPicks(), [t + delta], t + delta), { adds: together });
            move(moving, delta, { snapped: stuck, at: t + delta });
          },
          undo() { lifted?.undo(); redraw(); },
        });
      });
    },
    /** Whether a diamond or a sweep is being dragged; `cancel()` puts it back as it was. An undo in the middle of a drag replaces
     * the diamond, and the drag ends there: the release never reaches it. */
    get dragging() { return cancel !== null && pressed.isConnected; },
    cancel() { cancel?.(); },
  };
}
