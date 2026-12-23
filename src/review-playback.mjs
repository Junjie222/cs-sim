// Where playback in the replay editor stops. Playing normally ends at the out mark; previewing a segment or playing the camera
// path from the playhead ends at its own stop. That stop belongs to the playback it was set for: any seek, press of Play or
// other take forgets it, so it can never stop a later playback.

export function createReviewStop() {
  let stop = null;
  return {
    set(seconds) { stop = Number.isFinite(seconds) ? seconds : null; },
    clear() { stop = null; },
    /** Where playback from `time` ends. A stop ahead of the playhead counts even past the out mark; one behind it never does. */
    end(time, trimOut) { return stop !== null && stop > time ? stop : trimOut; },
    get active() { return stop !== null; },
  };
}

/** Where Play Cine from the playhead stops: at the last camera key, or the out mark if that comes first and is still ahead. */
export function cineStop(time, lastKey, trimOut) {
  return trimOut > time ? Math.min(trimOut, lastKey) : lastKey;
}
