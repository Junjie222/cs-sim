// The one way an edit reaches the film, and the way back out of it: every change is applied here with a label ("Move camera
// keys"), so it can be named, undone and redone. Films are never changed in place (film-model.mjs), so a step is just the film
// before it.
//
// A gesture is a run of small changes that is one thing to the user, such as a slider drag: changes with the same gesture id
// join one step while the pointer is held, or while they follow each other closely (the wheel, arrow keys on a slider).

export const UNDO_LIMIT = 200;
export const GESTURE_IDLE_MS = 1200;

export function createFilmHistory(initial, { limit = UNDO_LIMIT, idleMs = GESTURE_IDLE_MS, now = () => performance.now() } = {}) {
  let film = initial;
  let past = [];
  let future = [];
  // The open gesture: { id, at, redo }, where `redo` is what redo held before it began.
  let gesture = null;
  let held = false;
  // A gesture given up with Esc ignores the rest of its drag.
  let ignored = null;

  const joinsOpen = id => Boolean(id) && gesture?.id === id && (held || now() - gesture.at < idleMs);

  return {
    get film() { return film; },
    /** The film as it was before the open gesture `id`, or as it is when a change with that id would be a step of its own. */
    baseOf(id) { return joinsOpen(id) ? past.at(-1).film : film; },
    /** Makes `next` the film as one labelled step, or as part of the open `gesture`. False when nothing changed. */
    apply(label, next, { gesture: id = '' } = {}) {
      if (!next || next === film || (held && id && id === ignored)) return false;
      const joins = joinsOpen(id);
      if (joins) gesture.at = now();
      else {
        gesture = id ? { id, at: now(), redo: future } : null;
        past.push({ label, film });
        if (past.length > limit) past.shift();
        future = [];
      }
      film = next;
      return true;
    },
    /** Replaces the film without a step: loading, or showing the keyed look of the moment. */
    sync(next) { film = next; },
    reset(next) {
      film = next;
      past = [];
      future = [];
      gesture = null;
    },
    /** Everything there is, to come back to after another film was on: call the answer. */
    keep() {
      const kept = [film, past, future];
      return () => { [film, past, future] = kept; gesture = null; };
    },
    /** A pointer went down: the gesture that starts now lasts until release(), however long the pointer rests. */
    hold() { held = true; gesture = null; ignored = null; },
    /** The pointer went up. True when its gesture had been given up, so the control still shows what the drag left on it. */
    release() {
      const gaveUp = ignored !== null;
      held = false;
      gesture = null;
      ignored = null;
      return gaveUp;
    },
    /** Takes the open gesture back whole and gives redo what it held. Returns its label, or null without one. */
    abandon() {
      if (!gesture) return null;
      const step = past.pop();
      film = step.film;
      future = gesture.redo;
      ignored = held ? gesture.id : null;
      gesture = null;
      return step.label;
    },
    /** Steps back and returns the label of what was undone, or null when there is nothing to undo. */
    undo() {
      const step = past.pop();
      if (!step) return null;
      future.push({ label: step.label, film });
      film = step.film;
      gesture = null;
      return step.label;
    },
    redo() {
      const step = future.pop();
      if (!step) return null;
      past.push({ label: step.label, film });
      film = step.film;
      gesture = null;
      return step.label;
    },
    /** Every step there is, oldest first: { label, done }. The undone ones that redo would bring back come last. */
    get steps() { return [...past.map(({ label }) => ({ label, done: true })), ...future.map(({ label }) => ({ label, done: false })).reverse()]; },
    /** Undoes or redoes until the first `count` steps are done. Returns how many steps that took. */
    go(count) {
      const wanted = Math.min(past.length + future.length, Math.max(0, count));
      const moved = Math.abs(wanted - past.length);
      while (past.length > wanted) this.undo();
      while (past.length < wanted) this.redo();
      return moved;
    },
    get gestureOpen() { return held && gesture !== null; },
    get undoLabel() { return past.at(-1)?.label ?? null; },
    get redoLabel() { return future.at(-1)?.label ?? null; },
  };
}
