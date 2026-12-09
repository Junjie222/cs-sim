// Geometry of the replay editor: how wide the side panels are, how tall the timeline is and how much room the
// picture gets, so the picture keeps the export's aspect ratio without wasting the window on bars.

/** Sizes per density, in CSS px: bars, timeline rows, picture padding and side-panel clamps. */
export const EDITOR_DENSITIES = Object.freeze({
  regular: Object.freeze({ top: 32, status: 26, transport: 36, ruler: 24, lane: 28, pad: 14,
    left: [240, 0.15, 280], right: [300, 0.18, 360], head: null }),
  compact: Object.freeze({ top: 30, status: 24, transport: 32, ruler: 20, lane: 24, pad: 12,
    left: [220, 0.15, 260], right: [280, 0.18, 320], head: null }),
  tight: Object.freeze({ top: 28, status: 22, transport: 30, ruler: 18, lane: 22, pad: 8,
    left: [240, 0, 240], right: [280, 0, 280], head: 132 }),
});

/** The lane-header column when the outliner is hidden or a drawer. */
export const NARROW_LANE_HEADER = 132;
/** The timeline never gets shorter than this, unless it is switched off. */
export const MIN_TIMELINE = 140;
/** The most spare width each side panel takes when the picture is limited by height. */
export const MAX_PANEL_GROWTH = 120;

const ASPECTS = { '16:9': 16 / 9, '21:9': 21 / 9, '4:3': 4 / 3, '1:1': 1, '4:5': 4 / 5, '9:16': 9 / 16 };

/** Width over height for an export aspect value such as "16:9"; 16:9 when it is unknown. */
export function aspectValue(name) {
  if (ASPECTS[name]) return ASPECTS[name];
  const [w, h] = String(name ?? '').split(':').map(Number);
  return w > 0 && h > 0 ? w / h : ASPECTS['16:9'];
}

/** Regular from 1600x900, compact down to 1280x720, tight below that. */
export function editorDensity(width, height) {
  if (width >= 1600 && height >= 900) return 'regular';
  if (width >= 1280 && height >= 720) return 'compact';
  return 'tight';
}

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** Timeline height that shows the transport, the ruler and `lanes` lanes without scrolling, plus a little air. */
export function timelineRows(d, lanes) {
  return d.transport + d.ruler + lanes * d.lane + 6;
}

/**
 * Lays the editor out for a window of `width` x `height` CSS px and an export `aspect` (width / height).
 * `outliner`, `properties` and `timeline` say which panels are shown; `fullView` hides every panel but the
 * timeline; `lanes` is how many timeline lanes are shown. Returns whole-pixel sizes for the grid and the monitor
 * box that fits inside the picture area.
 */
export function editorLayout({ width, height, aspect = 16 / 9, outliner = true, properties = true, timeline = true, fullView = false,
  lanes = 5 }) {
  const density = editorDensity(width, height);
  const d = EDITOR_DENSITIES[density];
  const drawer = density === 'tight';
  const top = fullView ? 0 : d.top;
  const status = fullView ? 0 : d.status;
  const pad = fullView ? 0 : d.pad;
  const showLeft = outliner && !fullView && !drawer;
  const showRight = properties && !fullView;
  let left = showLeft ? clamp(width * d.left[1], d.left[0], d.left[2]) : 0;
  let right = showRight ? clamp(width * d.right[1], d.right[0], d.right[2]) : 0;
  // The side panels never take more than 55% of the window between them.
  const guard = 0.55 * width;
  if (left + right > guard) {
    const scale = guard / (left + right);
    left *= scale;
    right *= scale;
  }
  left = Math.round(left);
  right = Math.round(right);
  const room = Math.max(0, height - top - status);
  const across = Math.max(0, width - left - right);
  let timelineHeight;
  if (!timeline) timelineHeight = d.transport;
  else if (fullView) timelineHeight = Math.min(MIN_TIMELINE, room);
  else {
    const want = (across - 2 * pad) / aspect + 2 * pad;
    const most = 0.6 * room;
    timelineHeight = clamp(room - want, Math.min(MIN_TIMELINE, most), most);
  }
  timelineHeight = Math.round(timelineHeight);
  // A picture limited by height leaves spare width: the side panels take some of it.
  if (!fullView && timeline) {
    const shown = (showLeft ? 1 : 0) + (showRight ? 1 : 0);
    const spareWidth = rows => across - ((room - rows - 2 * pad) * aspect + 2 * pad);
    // The picture is short of height, not width: the timeline grows to show every lane before the spare width
    // goes to wider panels or to empty well beside the monitor.
    if (spareWidth(timelineHeight) > 1) {
      const allLanes = timelineRows(d, lanes);
      timelineHeight = Math.round(Math.max(timelineHeight, Math.min(allLanes, 0.6 * room)));
    }
    const spare = spareWidth(timelineHeight);
    if (spare > 1) {
      const each = shown ? Math.min(MAX_PANEL_GROWTH, Math.floor(spare / shown)) : 0;
      if (showLeft) left += each;
      if (showRight) right += each;
    }
  }
  const pictureWidth = Math.max(0, width - left - right - 2 * pad);
  const pictureHeight = Math.max(0, room - timelineHeight - 2 * pad);
  const monitorWidth = Math.floor(Math.min(pictureWidth, pictureHeight * aspect));
  const monitorHeight = Math.floor(Math.min(pictureHeight, pictureWidth / aspect));
  const head = showLeft ? left : NARROW_LANE_HEADER;
  return { density, drawer, top, status, pad, left, right, timeline: timelineHeight, head,
    transport: d.transport, ruler: d.ruler, lane: d.lane, monitor: { width: monitorWidth, height: monitorHeight } };
}

/**
 * Seconds between labelled ruler ticks for `pxPerSecond`: every second while there are at least 40 px per
 * second, then 2, 5, 10, 15, 30 and 60 s steps. Minor ticks split each step in four (or two for 5 s steps).
 */
export function rulerStep(pxPerSecond) {
  if (!(pxPerSecond > 0)) return { major: 1, minor: 0.25 };
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  const major = pxPerSecond >= 160 ? 0.5 : steps.find(step => step >= 1 && step * pxPerSecond >= 40) ?? 300;
  const minor = major === 5 || major === 15 ? major / 5 : major / 4;
  return { major, minor };
}
