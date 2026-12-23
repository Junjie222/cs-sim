// The short names beside the marks of a take on the timeline ("AK-47 headshot"): each has the room up to the next mark of its lane, and
// the style sheet shows it once that is wide enough, so zooming in brings them out and nothing is measured.
/** For sorted or unsorted times the share of the film each has until the next one: numbers 0 to 1, in the order given. */
export function markRooms(times, duration) {
  const sorted = [...times].sort((a, b) => a - b);
  // Two marks at one time have no room for the first of them.
  const used = new Map();
  return times.map(t => {
    const skip = used.get(t) ?? 0, i = sorted.indexOf(t) + skip;
    used.set(t, skip + 1);
    return duration > 0 ? Math.max(0, (sorted[i + 1] ?? duration) - t) / duration : 0;
  });
}
/** The names as elements for a lane of marks: rows of { at, text } in film seconds, null for one the film does not show. */
export function markNames(rows, duration, className) {
  const shown = rows.filter(row => row.at !== null), rooms = markRooms(shown.map(row => row.at), duration);
  return shown.map(({ at, text }, i) => {
    const box = document.createElement('i');
    box.className = `marker-name ${className}`;
    box.style.left = `${100 * at / duration}%`;
    box.style.width = `${100 * rooms[i]}%`;
    box.append(Object.assign(document.createElement('span'), { textContent: text }));
    return box;
  });
}
