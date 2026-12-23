// Camera motion as a file for other programs, and back. A script for Blender and one for After Effects make a camera that moves exactly as
// the film does, frame by frame, with an empty where the followed player is; the CSV is a plain table, and the JSON keeps the camera's own
// keys as well, so it comes back into any take the way it was made.
//
// Rows are [t, x, y, z, yaw, pitch, roll, fov] in metres and degrees; t starts at the first frame. The editor's world has y up and its
// cameras look down -z. Blender's has z up. After Effects' has y down and z into the picture.
import { quatBeside, quatFromAngles, quatMul } from './quat.mjs';
import { fitFlight } from './flight-path.mjs';
import { normalizeCamera } from './film-cameras.mjs';
import { verticalFov } from './lens.mjs';

const RAD = Math.PI / 180;
const FORMAT = 'strafe-camera';
const COLUMNS = ['time', 'x', 'y', 'z', 'yaw', 'pitch', 'roll', 'fov'];
export const MOTION_FRAME_LIMIT = 60_000;
export const MOTION_RATES = Object.freeze([24, 25, 30, 50, 60, 120, 240]);
/** What can be written, by the file's extension. */
export const MOTION_FORMATS = Object.freeze({
  py: { name: 'Blender', title: 'A script: open it in Blender’s Text Editor and press Run' },
  jsx: { name: 'After Effects', title: 'A script: File > Scripts > Run Script File' },
  csv: { name: 'Table', title: 'One row for every frame' },
  json: { name: 'Strafe camera', title: 'Comes back into any take' },
});

const cut = (value, digits) => Number(value.toFixed(digits));
const list = rows => `[${rows.map(row => `[${row.join(',')}]`).join(',\n')}]`;
const text = value => JSON.stringify(String(value));

/**
 * The film's camera sampled once per frame: { fps, width, height, rows, subject, cuts }. `poseAt(t)` and `subjectAt(t)` answer for film
 * second t; `cutAt(t)` is a number that changes with every cut. A frame without a pose repeats the one before it.
 */
export function sampleMotion({ start, end, fps, width = 1920, height = 1080, poseAt, subjectAt, cutAt }) {
  const count = Math.min(MOTION_FRAME_LIMIT, Math.max(1, Math.round((end - start) * fps)));
  const rows = [], subject = [], cuts = [];
  let last = null, shown;
  for (let i = 0; i < count; i++) {
    const t = start + i / fps;
    const pose = poseAt(t) ?? last;
    if (!pose) return null;
    last = pose;
    const now = cutAt?.(t);
    if (i > 0 && now !== shown) cuts.push(cut(i / fps, 6));
    shown = now;
    rows.push([cut(i / fps, 6), cut(pose.x, 5), cut(pose.y, 5), cut(pose.z, 5), cut(pose.yaw / RAD, 5), cut(pose.pitch / RAD, 5), cut((pose.roll ?? 0) / RAD, 5), cut(pose.fov, 4)]);
    const at = subjectAt?.(t);
    if (at) subject.push([cut(at.x, 4), cut(at.y, 4), cut(at.z, 4)]);
  }
  return { fps, width, height, rows, subject: subject.length === rows.length ? subject : null, cuts };
}
const quatOf = row => quatFromAngles({ yaw: row[4] * RAD, pitch: row[5] * RAD, roll: row[6] * RAD });

// ── Blender ──
const UPRIGHT = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];
/** [x, y, z, qw, qx, qy, qz, lens] for each frame, in Blender's world and quaternion order. The lens is for a sensor 24 mm high. */
export function blenderRows(motion) {
  let before = null;
  return motion.rows.map(row => {
    let q = quatMul(UPRIGHT, quatOf(row));
    if (before) q = quatBeside(q, before);
    before = q;
    return [row[1], cut(-row[3], 5), row[2], ...[q[3], q[0], q[1], q[2]].map(value => cut(value, 7)), cut(12 / Math.tan(verticalFov(row[7]) / 2), 4)];
  });
}
function blenderScript(motion, name) {
  const place = motion.subject?.map(([x, y, z]) => [x, cut(-z, 4), y]);
  return `# Camera motion from cs-sim. Open this in Blender's Text Editor and press Run.
# It adds a camera named ${name.replace(/[^\x20-\x7e]/g, '')}${place ? ' and an empty where the player is' : ''}, and sets the scene's frame rate and size.
import bpy

NAME = ${text(name)}
FPS = ${motion.fps}
SIZE = (${motion.width}, ${motion.height})
# x, y, z, quaternion w, x, y, z, lens in mm
CAMERA = ${list(blenderRows(motion))}
PLAYER = ${place ? list(place) : '[]'}

scene = bpy.context.scene
scene.render.fps = FPS
scene.render.fps_base = 1.0
scene.render.resolution_x, scene.render.resolution_y = SIZE
scene.frame_start = 1
scene.frame_end = len(CAMERA)

data = bpy.data.cameras.new(NAME)
data.sensor_fit = 'VERTICAL'
data.sensor_height = 24.0
camera = bpy.data.objects.new(NAME, data)
camera.rotation_mode = 'QUATERNION'
scene.collection.objects.link(camera)
for frame, row in enumerate(CAMERA, 1):
    camera.location = row[0:3]
    camera.rotation_quaternion = row[3:7]
    data.lens = row[7]
    camera.keyframe_insert('location', frame=frame)
    camera.keyframe_insert('rotation_quaternion', frame=frame)
    data.keyframe_insert('lens', frame=frame)
if PLAYER:
    player = bpy.data.objects.new(NAME + ' player', None)
    scene.collection.objects.link(player)
    for frame, place in enumerate(PLAYER, 1):
        player.location = place
        player.keyframe_insert('location', frame=frame)
scene.camera = camera
`;
}

// ── After Effects ──
/** Pixels of the composition to a metre. */
const AE_SCALE = 100;
/** { position: [x, y, z], orientation: [x, y, z] degrees, zoom } for each frame. Its layers turn by x, then y, then z. */
export function afterEffectsRows(motion) {
  return motion.rows.map(row => {
    const [qx, qy, qz, w] = quatOf(row);
    const x = qx, y = -qy, z = -qz;
    const sine = Math.min(1, Math.max(-1, 2 * (x * z + y * w)));
    const b = Math.asin(sine);
    const level = Math.abs(sine) < 0.999999;
    const a = level ? Math.atan2(-2 * (y * z - x * w), 1 - 2 * (x * x + y * y)) : Math.atan2(2 * (y * z + x * w), 1 - 2 * (x * x + z * z));
    const c = level ? Math.atan2(-2 * (x * y - z * w), 1 - 2 * (y * y + z * z)) : 0;
    return { position: [cut(row[1] * AE_SCALE, 3), cut(-row[2] * AE_SCALE, 3), cut(-row[3] * AE_SCALE, 3)], orientation: [a, b, c].map(angle => cut(angle / RAD, 5)),
      zoom: cut(motion.height / 2 / Math.tan(verticalFov(row[7]) / 2), 4) };
  });
}
function afterEffectsScript(motion, name) {
  const rows = afterEffectsRows(motion);
  const player = motion.subject?.map(([x, y, z]) => [cut(x * AE_SCALE, 2), cut(-y * AE_SCALE, 2), cut(-z * AE_SCALE, 2)]);
  return `// Camera motion from cs-sim. In After Effects: File > Scripts > Run Script File.
// It makes a composition with the camera${player ? ' and a null where the player is' : ''}; put the exported video in it.
(function () {
  var NAME = ${text(name)}, FPS = ${motion.fps}, WIDTH = ${motion.width}, HEIGHT = ${motion.height};
  var POSITION = ${list(rows.map(row => row.position))};
  var ORIENTATION = ${list(rows.map(row => row.orientation))};
  var ZOOM = [${rows.map(row => row.zoom).join(',')}];
  var PLAYER = ${player ? list(player) : '[]'};
  app.beginUndoGroup('cs-sim camera');
  if (!app.project) app.newProject();
  var comp = app.project.items.addComp(NAME, WIDTH, HEIGHT, 1, POSITION.length / FPS, FPS);
  var times = [];
  for (var i = 0; i < POSITION.length; i++) times.push(i / FPS);
  if (PLAYER.length) {
    var marker = comp.layers.addNull();
    marker.name = 'Player';
    marker.threeDLayer = true;
    marker.property('Position').setValuesAtTimes(times, PLAYER);
  }
  var camera = comp.layers.addCamera(NAME, [WIDTH / 2, HEIGHT / 2]);
  camera.autoOrient = AutoOrientType.NO_AUTO_ORIENT;
  camera.property('Position').setValuesAtTimes(times, POSITION);
  camera.property('Orientation').setValuesAtTimes(times, ORIENTATION);
  camera.property('Camera Options').property('Zoom').setValuesAtTimes(times, ZOOM);
  comp.openInViewer();
  app.endUndoGroup();
})();
`;
}

/** The file's text. `camera` is the film camera behind the motion, for the JSON; leave it out when the film cuts between several. */
export function motionFile(extension, motion, { name = 'Strafe camera', map, camera, start = 0 } = {}) {
  if (extension === 'py') return blenderScript(motion, name);
  if (extension === 'jsx') return afterEffectsScript(motion, name);
  if (extension === 'csv') return `${COLUMNS.join(',')}\n${motion.rows.map(row => row.join(',')).join('\n')}\n`;
  if (extension !== 'json') throw new Error('That is not a camera motion format.');
  const { fps, width, height, rows, cuts } = motion;
  return `${JSON.stringify({ format: FORMAT, version: 1, name, ...(map && { map }), start: cut(start, 6), fps, width, height, columns: COLUMNS, ...(cuts.length && { cuts }), ...(camera && { camera }) }).slice(0, -1)},"rows":${list(rows)}}\n`;
}

// ── Import ──
const samplesOf = rows => rows.map(([t, x, y, z, yaw, pitch, roll, fov]) => ({ t, x, y, z, yaw: yaw * RAD, pitch: pitch * RAD, roll: roll * RAD, fov }));
function checked(rows) {
  const good = rows.filter(row => row.every(Number.isFinite)).sort((a, b) => a[0] - b[0]);
  if (good.length < 2 || good.length < rows.length * 0.9) throw new Error('That file has no camera motion in it.');
  if (good.length > MOTION_FRAME_LIMIT) throw new Error('That file is too long.');
  return good;
}
function readCsv(source) {
  const lines = source.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  const mark = (lines[0]?.match(/;/g)?.length ?? 0) > 2 ? ';' : lines[0]?.includes('\t') ? '\t' : ',';
  const names = (lines[0] ?? '').toLowerCase().split(mark).map(name => name.replace(/"/g, '').trim());
  const find = (...options) => options.map(option => names.indexOf(option)).find(index => index >= 0) ?? -1;
  const places = [find('time', 't', 'seconds'), find('x'), find('y'), find('z'), find('yaw'), find('pitch'), find('roll'), find('fov')];
  if (places.slice(0, 6).some(index => index < 0)) throw new Error('The table needs the columns time, x, y, z, yaw and pitch (and may have roll and fov).');
  return checked(lines.slice(1).map(line => { const cells = line.split(mark); return places.map((index, i) => index < 0 ? (i === 7 ? 75 : 0) : Number(cells[index].replace(/"/g, '') || Number.NaN)); }));
}
/**
 * A camera from a file's text: { name, start, camera, exact }. `camera` has keys in film seconds from the time the file was made at
 * (`start`); `exact` says they are the ones it was made with, not a path fitted to the frames. Throws an error a person can read.
 */
export function readMotion(source, filename = '') {
  const plain = String(source ?? '').replace(/^\uFEFF/, '');
  const base = filename.replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '').slice(0, 32) || 'Imported';
  const fitted = (rows, start, cuts = []) => {
    const first = rows[0][0];
    const samples = samplesOf(rows).map(sample => ({ ...sample, t: sample.t - first + start }));
    return normalizeCamera({ keys: fitFlight(samples, { cuts: cuts.map(at => at - first + start) }), interpolation: 'spline' });
  };
  if (!plain.trimStart().startsWith('{')) {
    // A table keeps its own time, so one written for a moment late in the film lands there.
    const rows = readCsv(plain), start = Math.max(0, rows[0][0]);
    return { name: base, start, camera: fitted(rows, start), exact: false };
  }
  let file;
  try { file = JSON.parse(plain); } catch { throw new Error('That file cannot be read.'); }
  if (file?.format !== FORMAT || !Array.isArray(file.rows)) throw new Error('That is not a camera from cs-sim.');
  const start = Number.isFinite(file.start) ? Math.max(0, file.start) : 0;
  const name = typeof file.name === 'string' && file.name.trim() ? file.name.trim().slice(0, 32) : base;
  const own = file.camera && normalizeCamera(file.camera);
  if (own?.keys.length) return { name, start: own.keys[0].t, camera: own, exact: true };
  const rows = checked(file.rows.map(row => Array.isArray(row) ? Array.from({ length: 8 }, (_, i) => Number(row[i] ?? Number.NaN)) : [Number.NaN]));
  return { name, start, camera: fitted(rows, start, Array.isArray(file.cuts) ? file.cuts.filter(Number.isFinite) : []), exact: false };
}
