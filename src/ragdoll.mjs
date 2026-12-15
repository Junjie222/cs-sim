// Deterministic corpse ragdoll for the CS2 team rigs. A killed player keeps the pose of the animation he was in and falls under
// gravity, pushed by the shot, onto the map's floor. Pure maths (no THREE).
//
// The fall is simulated on a fixed time step (position-based dynamics: the trunk, pelvis and head are rigid groups fitted to a cloud
// of skin particles, the limbs hang from them with bone-length links, hinges, folding limits and joint ranges, everything collides
// with the map's boxes), ONCE per death and only as far as it is looked at; every step's bone orientations are stored. The pose at any
// time is a pure function of (death inputs, seconds since death): an interpolation between two stored steps. Scrubbing backwards,
// seeking, export sub-frames and a replay all give the identical pose, and a corpse that has come to rest is a constant.
//
// Bones are never stretched or moved apart: the simulation only produces the root position and one world orientation per bone;
// the child offsets are the rig's own (the view keeps the local translations of the alive pose).

import { ragdollTuning } from './ragdoll-tuning.mjs';

export const STEP = 1 / 120;
/** The fall always ends (damped to a stop) by this time, so a settled corpse is exactly static. */
export const REST_SECONDS = 3;
const FADE_SECONDS = 1.2; // the extra damping that guarantees the rest starts this long before REST_SECONDS
const BASE_GRAVITY = 800 * 0.0254;
const SUBSTEPS = 2;
const ITERATIONS = 6;
const MAX_LIMB_TURN = 18 * Math.PI / 180; // radians per step
const SPIN_DAMPING = 0.02; // per substep: how much of the spin of a rigid part about its own centre fades
const TWIST_PULL = 0.3; // per step: how fast a limb's twist relaxes towards its parent's
const MIN_THICKNESS = 0.4; // metres: floors and ledges are solid at least this deep below their top
const GRACE_SECONDS = 0.3; // a collision sphere that starts inside the world takes this long to grow back to full size
const MOMENTUM = 0.45; // share of the victim's own velocity the corpse keeps
const AIR_DAMPING = 0.9985;
const BASE_FLOOR_FRICTION = 0.08;
const MAX_STEP_SPEED = 0.055; // metres per step (6.6 m/s): nothing is thrown faster than this
// For a moment after the kill the body is not limp: it resists folding so the shot turns it over instead of
// dropping it through its own knees. The pin fades out so the corpse goes limp as it leaves the ground.
const DEATH_STIFF_SECONDS = 0.16;
const DEATH_STIFF_FADE = 0.12;
const SLEEP_SPEED = 0.0008; // metres per step (0.07 m/s)
const SLEEP_STEPS = 24;
// A shot can start the body's collision spheres inside a wall or crate; the solver then has to push them out. Keep a
// pathological push from turning the corpse into a projectile: it may slide this far from where it died, and rise this
// far above its death pose, then it stops.
const BASE_MAX_CORPSE_TRAVEL = 1.8; // metres, horizontal
const BASE_MAX_CORPSE_RISE = 0.7; // metres above the death pose

/** Driven bones, parents first; the output has one world quaternion per entry. */
export const RAGDOLL_BONES = Object.freeze([
  'pelvis', 'spine_0', 'spine_1', 'spine_2', 'spine_3', 'neck_0', 'head_0',
  'clavicle_L', 'arm_upper_L', 'arm_lower_L', 'hand_L', 'clavicle_R', 'arm_upper_R', 'arm_lower_R', 'hand_R',
  'leg_upper_L', 'leg_lower_L', 'ankle_L', 'ball_L', 'leg_upper_R', 'leg_lower_R', 'ankle_R', 'ball_R',
]);
const BONE = Object.fromEntries(RAGDOLL_BONES.map((name, index) => [name, index]));
const BONE_COUNT = RAGDOLL_BONES.length;
export const RAGDOLL_PARENTS = Object.freeze({
  spine_0: 'pelvis', spine_1: 'spine_0', spine_2: 'spine_1', spine_3: 'spine_2', neck_0: 'spine_3', head_0: 'neck_0',
  clavicle_L: 'spine_3', arm_upper_L: 'clavicle_L', arm_lower_L: 'arm_upper_L', hand_L: 'arm_lower_L',
  clavicle_R: 'spine_3', arm_upper_R: 'clavicle_R', arm_lower_R: 'arm_upper_R', hand_R: 'arm_lower_R',
  leg_upper_L: 'pelvis', leg_lower_L: 'leg_upper_L', ankle_L: 'leg_lower_L', ball_L: 'ankle_L',
  leg_upper_R: 'pelvis', leg_lower_R: 'leg_upper_R', ankle_R: 'leg_lower_R', ball_R: 'ankle_R',
});

// Particles: the rig's joints plus a few virtual points (head top / front, finger tips) that give the rigid groups a shape.
const NAMES = ['pelvis', 'hipL', 'hipR', 'waistL', 'waistU', 'spine2', 'chest', 'neck', 'shL', 'shR', 'neckH', 'head', 'headTop', 'headFront',
  'elbowL', 'handL', 'tipL', 'elbowR', 'handR', 'tipR', 'kneeL', 'ankleL', 'ballL', 'kneeR', 'ankleR', 'ballR'];
const P = Object.fromEntries(NAMES.map((name, index) => [name, index]));
const COUNT = NAMES.length;
// Collision radius (m) and inverse mass of every particle.
const RADIUS = { pelvis: 0.13, hipL: 0.09, hipR: 0.09, waistL: 0.1, waistU: 0.1, spine2: 0.12, chest: 0.13, neck: 0.06, shL: 0.07, shR: 0.07,
  neckH: 0.06, head: 0.07, headTop: 0.11, headFront: 0.02, elbowL: 0.055, handL: 0.05, tipL: 0.035, elbowR: 0.055, handR: 0.05, tipR: 0.035,
  kneeL: 0.08, ankleL: 0.075, ballL: 0.035, kneeR: 0.08, ankleR: 0.075, ballR: 0.035 };
const INV_MASS = { pelvis: 0.4, hipL: 0.5, hipR: 0.5, waistL: 0.5, waistU: 0.5, spine2: 0.5, chest: 0.4, neck: 0.6, shL: 0.7, shR: 0.7,
  neckH: 0.6, head: 0.8, headTop: 0.8, headFront: 0.9, elbowL: 1, handL: 1.2, tipL: 1.3, elbowR: 1, handR: 1.2, tipR: 1.3,
  kneeL: 0.8, ankleL: 1, ballL: 1.2, kneeR: 0.8, ankleR: 1, ballR: 1.2 };
const radiusOf = Float64Array.from(NAMES, name => RADIUS[name]);
// Particles of the rigid groups are never moved by a limb constraint (a limb hangs from the body, it does not push it).
const GROUP_PARTICLES = new Set(['pelvis', 'hipL', 'hipR', 'waistL', 'waistU', 'spine2', 'chest', 'neck', 'shL', 'shR', 'neckH', 'head', 'headTop', 'headFront']);
const invMass = Float64Array.from(NAMES, name => (GROUP_PARTICLES.has(name) ? 0 : INV_MASS[name]));

// [child, parent, damping] particles for joint friction (the velocity of the child relative to the parent is damped; feet and hands most).
const JOINT_PARENTS = [[P.elbowL, P.shL, 0.04], [P.handL, P.elbowL, 0.06], [P.tipL, P.handL, 0.12], [P.elbowR, P.shR, 0.04], [P.handR, P.elbowR, 0.06], [P.tipR, P.handR, 0.12],
  [P.kneeL, P.hipL, 0.04], [P.ankleL, P.kneeL, 0.06], [P.ballL, P.ankleL, 0.12], [P.kneeR, P.hipR, 0.04], [P.ankleR, P.kneeR, 0.06], [P.ballR, P.ankleR, 0.12]];
// Which joint particle a skin particle of each group moves like at the start.
const GROUP_REPRESENTATIVE = [P.pelvis, P.chest, P.head];
// The rigid groups. The upper body hangs from the waist and the head from the neck: those anchor particles weigh much more in the fit.
const GROUPS = [
  { name: 'lower', points: [P.pelvis, P.hipL, P.hipR, P.waistL], weights: [1, 1, 1, 1] },
  { name: 'upper', points: [P.waistU, P.spine2, P.chest, P.neck, P.shL, P.shR], weights: [40, 1, 1, 1, 1, 1] },
  { name: 'head', points: [P.neckH, P.head, P.headTop, P.headFront], weights: [40, 1, 1, 1] },
];
// Bones carried rigidly by a group: world orientation = the group's rotation times the bone's rest orientation.
const GROUP_BONES = { lower: ['pelvis', 'spine_0'], upper: ['spine_1', 'spine_2', 'spine_3', 'clavicle_L', 'clavicle_R'], head: ['neck_0', 'head_0'] };
// Swinging bones: [bone, from particle, to particle]; the bone's orientation follows the from -> to direction.
const LIMBS = [
  ['hand_L', P.handL, P.tipL], ['hand_R', P.handR, P.tipR],
  ['arm_upper_L', P.shL, P.elbowL], ['arm_lower_L', P.elbowL, P.handL], ['leg_upper_L', P.hipL, P.kneeL], ['leg_lower_L', P.kneeL, P.ankleL], ['ankle_L', P.ankleL, P.ballL],
  ['arm_upper_R', P.shR, P.elbowR], ['arm_lower_R', P.elbowR, P.handR], ['leg_upper_R', P.hipR, P.kneeR], ['leg_lower_R', P.kneeR, P.ankleR], ['ankle_R', P.ankleR, P.ballR],
];
// Toes follow the foot. Wrists move with the palm collision particles.
const FOLLOWERS = ['ball_L', 'ball_R'];

// ---------------------------------------------------------------------------------------------------- small vector maths
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const l = length(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
function perpendicular(a) {
  const helper = Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  return unit(cross(a, helper));
}
// Quaternions are [x, y, z, w].
function qmul(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
}
const qinv = q => [-q[0], -q[1], -q[2], q[3]];
function qrot(q, v) {
  const t = [2 * (q[1] * v[2] - q[2] * v[1]), 2 * (q[2] * v[0] - q[0] * v[2]), 2 * (q[0] * v[1] - q[1] * v[0])];
  return [v[0] + q[3] * t[0] + q[1] * t[2] - q[2] * t[1], v[1] + q[3] * t[1] + q[2] * t[0] - q[0] * t[2], v[2] + q[3] * t[2] + q[0] * t[1] - q[1] * t[0]];
}
function qnorm(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}
/** The shortest rotation taking unit vector `a` onto unit vector `b`. */
function qarc(a, b) {
  const d = dot(a, b);
  if (d < -0.999999) {
    const axis = perpendicular(a);
    return [axis[0], axis[1], axis[2], 0];
  }
  const c = cross(a, b);
  return qnorm([c[0], c[1], c[2], 1 + d]);
}
function qaxis(axis, angle) {
  const s = Math.sin(angle / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
}

// ---------------------------------------------------------------------------------------------------- rest data
/** The particle positions (arrays) of a rest pose: rest[bone] = [x, y, z, qx, qy, qz, qw] in world space. */
function restParticles(rest) {
  const at = name => rest[name].slice(0, 3);
  const quat = name => rest[name].slice(3, 7);
  const out = new Array(COUNT);
  out[P.pelvis] = at('pelvis');
  out[P.hipL] = at('leg_upper_L');
  out[P.hipR] = at('leg_upper_R');
  out[P.waistL] = out[P.waistU] = at('spine_1');
  out[P.spine2] = at('spine_2');
  out[P.chest] = at('spine_3');
  out[P.neck] = out[P.neckH] = at('neck_0');
  out[P.shL] = at('arm_upper_L');
  out[P.shR] = at('arm_upper_R');
  out[P.head] = at('head_0');
  // The head bone's local x runs up the skull and local y out of the face.
  out[P.headTop] = add(at('head_0'), mul(qrot(quat('head_0'), [1, 0, 0]), 0.09));
  out[P.headFront] = add(at('head_0'), mul(qrot(quat('head_0'), [0, 1, 0]), 0.1));
  for (const side of ['L', 'R']) {
    out[P['elbow' + side]] = at('arm_lower_' + side);
    out[P['hand' + side]] = at('hand_' + side);
    out[P['tip' + side]] = add(at('hand_' + side), mul(unit(sub(at('hand_' + side), at('arm_lower_' + side))), 0.09));
    out[P['knee' + side]] = at('leg_lower_' + side);
    out[P['ankle' + side]] = at('ankle_' + side);
    out[P['ball' + side]] = at('ball_' + side);
  }
  return out;
}

/** The static description of a rig's rest pose: particle layout, rigid groups, bone offsets, joint limits. */
export function buildModel(rest, skin) {
  const base = restParticles(rest);
  const dist = (a, b) => length(sub(base[a], base[b]));
  const skinRadius = new Map();
  const skinIdx = addSkinParticles(base, skin, skinRadius);
  const links = [];
  const link = (a, b) => links.push([a, b, dist(a, b)]);
  for (const side of ['L', 'R']) {
    link(P['hip' + side], P['knee' + side]); link(P['knee' + side], P['ankle' + side]); link(P['ankle' + side], P['ball' + side]);
    link(P['sh' + side], P['elbow' + side]); link(P['elbow' + side], P['hand' + side]);
    // Keep the palm length fixed but allow contact to flex the wrist up to
    // 40 degrees. The elbow-to-tip chord shortens as the wrist bends.
    const elbow = P['elbow' + side], hand = P['hand' + side], tip = P['tip' + side];
    const a = dist(elbow, hand), b = dist(hand, tip);
    link(hand, tip);
    links.push([elbow, tip, Math.sqrt(a * a + b * b + 2 * a * b * Math.cos(40 * RAD)), a + b]);
  }
  const groups = GROUPS.map((definition, g) => {
    const group = { ...definition, points: [...definition.points, ...skinIdx[g]], weights: [...definition.weights, ...skinIdx[g].map(() => SKIN_WEIGHT)] };
    const centre = [0, 0, 0];
    let total = 0;
    group.points.forEach((i, n) => { for (let k = 0; k < 3; k += 1) centre[k] += group.weights[n] * base[i][k]; total += group.weights[n]; });
    for (let k = 0; k < 3; k += 1) centre[k] /= total;
    return { ...group, centre, offsets: group.points.map(i => sub(base[i], centre)) };
  });

  // Frames of the lower body (rest): up the spine, the character's left, forward.
  const up = unit(sub(base[P.waistL], base[P.pelvis]));
  const left0 = unit(sub(base[P.hipL], base[P.hipR]));
  const forward = unit(cross(left0, up));
  const left = cross(up, forward);
  const down = mul(up, -1);
  const upperUp = unit(sub(base[P.chest], base[P.waistU]));

  // Joint ranges (hips, ankles, spine, neck) are angular limits solved on the bodies themselves; their neutral frames are stored here.
  const headUp = unit(sub(base[P.headTop], base[P.neck]));
  const angular = {
    spine: { child: 1, parent: 0, pivot: P.waistU, axis: upperUp, bend: 50 * RAD, twist: 40 * RAD },
    neck: { child: 2, parent: 1, pivot: P.neck, axis: headUp, bend: 55 * RAD, twist: 60 * RAD },
  };
  // The hip: flexion 105, extension 35, abduction 60, adduction 25 degrees about the neutral (straight down) thigh, in the pelvis frame.
  const hips = ['L', 'R'].map(side => ({
    hip: P['hip' + side], knee: P['knee' + side], down, forward, outward: side === 'L' ? left : mul(left, -1), length: dist(P['hip' + side], P['knee' + side]),
  }));
  // The ankle: the foot may flex 50 degrees from its rest direction relative to the shin.
  const ankles = ['L', 'R'].map(side => {
    const shinBone = BONE['leg_lower_' + side];
    const foot = unit(sub(base[P['ball' + side]], base[P['ankle' + side]]));
    return { knee: P['knee' + side], ankle: P['ankle' + side], ball: P['ball' + side], shinBone, footLocal: qrot(qinv(rest['leg_lower_' + side].slice(3, 7)), foot), flex: 50 * RAD };
  });
  // Fold limits: the knee and the elbow cannot close completely (the interior angle stays above 28 degrees).
  const folds = [['hipL', 'kneeL', 'ankleL'], ['hipR', 'kneeR', 'ankleR'], ['shL', 'elbowL', 'handL'], ['shR', 'elbowR', 'handR']]
    .map(([a, b, c]) => ({ a: P[a], b: P[b], c: P[c], min: 28 * RAD }));

  // Self collision: limbs against the trunk and each other (skipping neighbours along the same chain).
  const chain = new Set(links.map(([a, b]) => a * COUNT + b));
  for (const group of GROUPS) for (const a of group.points) for (const b of group.points) chain.add(a * COUNT + b);
  const near = (a, b) => chain.has(a * COUNT + b) || chain.has(b * COUNT + a);
  const trunk = [P.pelvis, P.waistL, P.waistU, P.spine2, P.chest, P.neck, P.head, P.headTop];
  const body = ['elbowL', 'handL', 'tipL', 'elbowR', 'handR', 'tipR', 'kneeL', 'ankleL', 'ballL', 'kneeR', 'ankleR', 'ballR'].map(name => P[name]);
  const pairs = [];
  for (const a of body) {
    for (const b of trunk) if (!near(a, b) && dist(a, b) > radiusOf[a] + radiusOf[b]) pairs.push([a, b, radiusOf[a] + radiusOf[b]]);
    for (const b of body) if (a < b && !near(a, b) && dist(a, b) > radiusOf[a] + radiusOf[b]) pairs.push([a, b, radiusOf[a] + radiusOf[b]]);
  }

  // Hinges (knee, elbow): the upper bone, the three joint particles, the bend axis in the upper bone's rest frame and the pose margin.
  const hinges = [];
  const anatomical = { knee: left, elbow: mul(left, -1) };
  for (const [bone, a, b, c, kind] of [
    ['leg_upper_L', P.hipL, P.kneeL, P.ankleL, 'knee'], ['leg_upper_R', P.hipR, P.kneeR, P.ankleR, 'knee'],
    ['arm_upper_L', P.shL, P.elbowL, P.handL, 'elbow'], ['arm_upper_R', P.shR, P.elbowR, P.handR, 'elbow'],
  ]) {
    const t = sub(base[b], base[a]), s = sub(base[c], base[b]);
    const n = cross(t, s);
    const bent = length(n) / (length(t) * length(s));
    const axisWorld = bent > 0.35 ? unit(n) : anatomical[kind];
    // How far the joint sits on its proper side of the line at rest: the hinge never asks for more than that (no pop at the start).
    const line = sub(base[c], base[a]);
    const offRest = sub(sub(base[b], base[a]), mul(line, dot(sub(base[b], base[a]), line) / dot(line, line)));
    const properRest = dot(offRest, unit(cross(line, axisWorld)));
    hinges.push({ bone: BONE[bone], a, b, c, axis: qrot(qinv(rest[bone].slice(3, 7)), axisWorld), kind, margin: Math.min(0.012, properRest * 0.9) });
  }

  // Bone orientation data.
  const restQuat = RAGDOLL_BONES.map(name => qnorm(rest[name].slice(3, 7)));
  const parentOf = RAGDOLL_BONES.map(name => (RAGDOLL_PARENTS[name] ? BONE[RAGDOLL_PARENTS[name]] : -1));
  const limbs = LIMBS.map(([bone, from, to]) => ({ bone: BONE[bone], from, to, dir: qrot(qinv(restQuat[BONE[bone]]), unit(sub(base[to], base[from]))) }));
  const groupOfBone = new Map();
  groups.forEach((group, index) => { for (const bone of GROUP_BONES[group.name]) groupOfBone.set(BONE[bone], index); });
  const order = [];
  for (let b = 0; b < BONE_COUNT; b += 1) {
    const name = RAGDOLL_BONES[b];
    if (b === 0) order.push({ kind: 'root', bone: b });
    else if (groupOfBone.has(b)) order.push({ kind: 'group', bone: b, group: groupOfBone.get(b) });
    else if (FOLLOWERS.includes(name)) order.push({ kind: 'follow', bone: b });
    else order.push({ kind: 'limb', bone: b, limb: limbs.findIndex(limb => limb.bone === b) });
  }
  return { base, links, groups, folds, pairs, hinges, angular, hips, ankles, restQuat, parentOf, limbs, order, pelvisGroup: 0, spheres: buildSpheres(base, skin, skinIdx, skinRadius), count: base.length, skinParticles: skinIdx.flatMap((indices, g) => indices.map(index => [index, GROUP_REPRESENTATIVE[g]])),
    pelvisOffset: sub(rest.pelvis.slice(0, 3), groups[0].centre), frames: { up, left, forward, down } };
}

// ---------------------------------------------------------------------------------------------------- collision shape
// The body's skin is represented by small spheres that are rigid combinations of the particles: points sampled from the
// mesh on the rigid groups (trunk, pelvis, head) and capsules (a few spheres along the segment) on the limbs. Every
// sphere is a weighted sum of up to four particles; pushing it moves those particles so that the sphere moves by the push.
const SKIN_RADIUS = 0.015;
const SKIN_POINTS = { lower: 44, upper: 80, head: 36 };
const SKIN_WEIGHT = 0.25; // weight of a skin particle in its group's rigid fit (the joints weigh 1)
const CAPSULE_BINS = 5;
const SEGMENT_OF_BONE = {
  arm_upper_L: ['shL', 'elbowL'], arm_lower_L: ['elbowL', 'handL'], hand_L: ['handL', 'tipL'], leg_upper_L: ['hipL', 'kneeL'], leg_lower_L: ['kneeL', 'ankleL'], ankle_L: ['ankleL', 'ballL'], ball_L: ['ankleL', 'ballL'],
  arm_upper_R: ['shR', 'elbowR'], arm_lower_R: ['elbowR', 'handR'], hand_R: ['handR', 'tipR'], leg_upper_R: ['hipR', 'kneeR'], leg_lower_R: ['kneeR', 'ankleR'], ankle_R: ['ankleR', 'ballR'], ball_R: ['ankleR', 'ballR'],
};

/** Farthest-point sampling over flat xyz coordinates: `count` well spread indices (deterministic). Also returns, per sample, how far the skin it stands in for reaches. */
function spreadOut(flat, count) {
  const n = flat.length / 3;
  if (n <= count) return { chosen: Array.from({ length: n }, (_, i) => i), cover: new Array(n).fill(0) };
  let mx = 0, my = 0, mz = 0;
  for (let i = 0; i < n; i += 1) { mx += flat[i * 3]; my += flat[i * 3 + 1]; mz += flat[i * 3 + 2]; }
  mx /= n; my /= n; mz /= n;
  let first = 0, far = -1;
  for (let i = 0; i < n; i += 1) { const d = (flat[i * 3] - mx) ** 2 + (flat[i * 3 + 1] - my) ** 2 + (flat[i * 3 + 2] - mz) ** 2; if (d > far) { far = d; first = i; } }
  const chosen = [first];
  const nearest = new Float64Array(n), owner = new Int32Array(n);
  const distance2 = (a, b) => (flat[a * 3] - flat[b * 3]) ** 2 + (flat[a * 3 + 1] - flat[b * 3 + 1]) ** 2 + (flat[a * 3 + 2] - flat[b * 3 + 2]) ** 2;
  for (let i = 0; i < n; i += 1) nearest[i] = distance2(i, first);
  while (chosen.length < count) {
    let at = 0, most = -1;
    for (let i = 0; i < n; i += 1) if (nearest[i] > most) { most = nearest[i]; at = i; }
    chosen.push(at);
    for (let i = 0; i < n; i += 1) { const d = distance2(i, at); if (d < nearest[i]) { nearest[i] = d; owner[i] = chosen.length - 1; } }
  }
  const cover = new Array(count).fill(0);
  for (let i = 0; i < n; i += 1) cover[owner[i]] = Math.max(cover[owner[i]], Math.sqrt(nearest[i]));
  return { chosen, cover };
}

/**
 * Chooses the skin particles of the rigid groups: well spread points of the mesh that join their group's rigid fit and collide
 * with the world individually (so a contact pushes and turns the body like a real one). Returns indices per group; `base` grows.
 */
function addSkinParticles(base, skin, skinRadius) {
  const byGroup = GROUPS.map(() => []);
  if (!skin?.points?.length) return byGroup;
  const ownerGroup = new Map();
  GROUPS.forEach((group, g) => { for (const bone of GROUP_BONES[group.name]) ownerGroup.set(BONE[bone], g); });
  const candidates = GROUPS.map(() => []);
  skin.points.forEach((point, i) => { const g = ownerGroup.get(skin.owner[i]); if (g !== undefined) candidates[g].push(point); });
  GROUPS.forEach((group, g) => {
    const points = candidates[g];
    const { chosen, cover } = spreadOut(Float64Array.from(points.flat()), SKIN_POINTS[group.name]);
    // Each sample answers for the skin nearest to it: its radius is the farthest point it stands in for (no skin pokes through between samples).
    chosen.forEach((i, k) => { byGroup[g].push(base.length); skinRadius.set(base.length, Math.max(SKIN_RADIUS, cover[k])); base.push(points[i].slice()); });
  });
  return byGroup;
}

/** Collision spheres of a rig: { idx: Int32Array(4n), w: Float64Array(4n), r: Float64Array(n), count } (each a weighted sum of up to four particles). */
function buildSpheres(base, skin, skinIdx, skinRadius) {
  const list = [];
  const addSphere = (indices, weights, radius) => list.push({ indices, weights, radius });
  const hasSkin = skinIdx.some(indices => indices.length);
  if (!hasSkin) {
    for (let i = 0; i < COUNT; i += 1) if (radiusOf[i] > 0.03) addSphere([i], [1], radiusOf[i]);
  } else {
    for (const indices of skinIdx) for (const i of indices) addSphere([i], [1], skinRadius.get(i) ?? SKIN_RADIUS);
    // The capsule spheres follow the mesh skin; the joint itself can sit past the end of the sampled skin. Give every
    // elbow, hand, knee and ankle its own small sphere so a joint cannot be pressed through a wall or the floor.
    for (const name of ['elbowL', 'elbowR', 'handL', 'handR', 'kneeL', 'kneeR', 'ankleL', 'ankleR', 'ballL', 'ballR']) {
      addSphere([P[name]], [1], RADIUS[name]);
    }
    // Limbs: capsules, a few spheres along the segment with the radius of the skin around it.
    const bySegment = new Map();
    skin.points.forEach((point, i) => {
      const name = RAGDOLL_BONES[skin.owner[i]];
      if (!SEGMENT_OF_BONE[name]) return;
      const key = SEGMENT_OF_BONE[name].join('>');
      if (!bySegment.has(key)) bySegment.set(key, []);
      bySegment.get(key).push(point);
    });
    for (const [key, points] of bySegment) {
      const [from, to] = key.split('>').map(name => P[name]);
      const axis = sub(base[to], base[from]);
      const l2 = dot(axis, axis) || 1e-9;
      // The segment's skin spans u in [lo, hi] along the bone (fingers and toes reach past the end particle): spheres at evenly
      // spaced centres, each with the radius that covers the skin points nearest to it.
      const along = points.map(point => dot(sub(point, base[from]), axis) / l2);
      const lo = Math.min(...along), hi = Math.max(lo + 0.05, ...along);
      const centres = Array.from({ length: CAPSULE_BINS + 1 }, (_, k) => lo + (hi - lo) * k / CAPSULE_BINS);
      const reach = centres.map(() => 0);
      points.forEach((point, n) => {
        let best = 0;
        for (let k = 1; k < centres.length; k += 1) if (Math.abs(along[n] - centres[k]) < Math.abs(along[n] - centres[best])) best = k;
        reach[best] = Math.max(reach[best], length(sub(point, add(base[from], mul(axis, centres[best])))));
      });
      centres.forEach((u, k) => { if (reach[k] > 0) addSphere([from, to], [1 - u, u], Math.max(0.03, reach[k])); });
    }
  }
  const idx = new Int32Array(list.length * 4), w = new Float64Array(list.length * 4), r = new Float64Array(list.length);
  list.forEach((sphere, i) => {
    r[i] = sphere.radius;
    sphere.indices.forEach((p, k) => { idx[i * 4 + k] = p; w[i * 4 + k] = sphere.weights[k]; });
    idx.fill(sphere.indices[0], i * 4 + sphere.indices.length, i * 4 + 4);
  });
  return { idx, w, r, count: list.length };
}

// ---------------------------------------------------------------------------------------------------- the simulation
function hash(value) {
  let h = Math.imul(Math.trunc(value) ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Velocity changes (m/s) along the impact vector, with a small horizontal variation. */
function impulses(zone, b, side, hint) {
  const dv = Array.from({ length: COUNT }, () => [0, 0, 0]);
  const give = (names, along, upward = 0, side = 0) => {
    for (const name of names) {
      const v = dv[P[name]];
      v[0] += b[0] * along - b[2] * side; v[1] += upward + b[1] * along; v[2] += b[2] * along + b[0] * side;
    }
  };
  const spread = (hint - 0.5) * 0.9; // a little sideways variation per victim
  // Let the unsupported limbs trail the torso instead of translating the whole body together.
  give(NAMES, 0.25);
  if (zone === 'head') {
    give(['head', 'headTop', 'headFront', 'neck', 'neckH'], 3.5, 0.3, spread);
    give(['chest', 'shL', 'shR', 'spine2'], 1.95);
    give(['waistL', 'waistU', 'pelvis', 'hipL', 'hipR'], 0.8);
  } else if (zone === 'leg') {
    give(['hip' + side, 'knee' + side, 'ankle' + side, 'ball' + side], 2.4, 0.2, spread * 0.5);
    give(['knee' + side], 0.8);
    give(['pelvis', 'waistL', 'waistU'], 1.1);
    give(['chest', 'shL', 'shR', 'spine2'], 0.4);
  } else {
    give(['chest', 'spine2', 'shL', 'shR', 'waistU'], 2.4, 0.15, spread);
    give(['waistL', 'pelvis', 'hipL', 'hipR'], 1.4);
    give(['neck', 'neckH', 'head', 'headTop', 'headFront'], 1, 0, 0);
    give(['elbowL', 'elbowR'], 0.65);
  }
  return dv;
}

/**
 * Starts the simulation of one death (nothing is simulated until `advance` / `sampleRagdoll` asks for it). `input`:
 *   rest      world pose of the driven bones at the moment of death: { bone: [x, y, z, qx, qy, qz, qw] }
 *   shotPitch optional vertical impact angle in radians (positive up)
 *   velocity  [vx, vy, vz] m/s of the victim (default 0)
 *   zone      'head' | 'body' | 'leg'
 *   shot      the bullet's travel direction as [x, z] (horizontal), or null when unknown
 *   facing    [x, z] direction the victim faces (used when the shot is unknown)
 *   hitPoint  world-space impact position, when recorded
 *   airborne  unsupported at the time of death
 *   index     bot index (variation and fallback when the hit leg is unknown)
 *   skin      optional { points: [[x, y, z]...], owner: [bone index...] }: points of the mesh in the alive pose and the driven bone each belongs to;
 *             they give the collision shape (without it the joints themselves collide)
 *   floorY    height of the ground under the victim (a plane below everything when no world is given)
 * `world.solids(x, z, radius, low, high)` returns movement boxes {x,y,z,w,h,d,landingEdges?}; without a world only the
 * plane at `floorY` collides. Returns the simulation { done, recorded, restStep, pelvis, quats, advance(step) } (read it with sampleRagdoll).
 */
export function createRagdoll(input, world = null) {
  // The take's physics multipliers (ragdoll-tuning.mjs); 1 everywhere is the stock corpse, bit for bit.
  const tune = ragdollTuning(input.tuning);
  const throwScale = Math.max(1, tune.force);
  const GRAVITY = BASE_GRAVITY * tune.gravity;
  const FLOOR_FRICTION = BASE_FLOOR_FRICTION * tune.friction;
  const MAX_CORPSE_TRAVEL = BASE_MAX_CORPSE_TRAVEL * throwScale, MAX_CORPSE_RISE = BASE_MAX_CORPSE_RISE * throwScale;
  const model = buildModel(input.rest, input.skin);
  const { base, links, groups, pairs, hinges } = model;
  const angular = Object.values(model.angular);
  const total = model.count;
  const flatten = list => Float64Array.from(list.flatMap(([i, j, low, high]) => [i, j, low, high ?? low]));
  const linkData = flatten(links), pairData = flatten(pairs.map(([i, j, sum]) => [i, j, sum, Infinity]));
  const x = new Float64Array(total * 3), prev = new Float64Array(total * 3), start = new Float64Array(total * 3);
  for (let i = 0; i < total; i += 1) for (let k = 0; k < 3; k += 1) x[i * 3 + k] = prev[i * 3 + k] = base[i][k];
  const dt = STEP / SUBSTEPS;

  // Initial velocities: the victim's own motion plus the shot's impulse.
  const velocity = input.velocity ?? [0, 0, 0];
  const shot = input.shot ?? mulXZ(input.facing ?? [0, -1], -1);
  const horizontal = Math.hypot(shot[0], shot[1]) || 1;
  const b = [shot[0] / horizontal, 0, shot[1] / horizontal];
  // A full sprint could reverse the hit or carry the body almost entirely sideways.
  // Limit inherited motion in shot space, leaving vertical motion and contacts alone.
  const drift = velocity.map(component => component * MOMENTUM);
  if (input.shot && (b[0] || b[2])) {
    const along = Math.max(-0.34, Math.min(1.5, drift[0] * b[0] + drift[2] * b[2]));
    const across = Math.max(-0.48, Math.min(0.48, drift[2] * b[0] - drift[0] * b[2]));
    drift[0] = along * b[0] - across * b[2];
    drift[2] = along * b[2] + across * b[0];
  }
  // A bullet impulse hits one point of the body, not each limb separately. Split it into a translation of the whole
  // corpse and a rotation about the ground contact (the feet). The Source ragdoll solver applies the force at the hit
  // bone and at the damage position, which is the same translation + torque. Without the shared rotation the torso folds
  // at the waist while the planted feet stay put: the "melting straight down" pose.
  const zone = input.zone ?? 'body';
  const pitch = input.shot ? input.shotPitch ?? 0 : 0;
  const direction = [b[0] * Math.cos(pitch), Math.max(-0.65, Math.min(0.35, Math.sin(pitch))), b[2] * Math.cos(pitch)];
  const contact = input.hitPoint && length(sub(input.hitPoint, base[P.pelvis])) < 1.6 ? input.hitPoint : null;
  let hitSide = (input.index ?? 0) % 2 === 0 ? 'R' : 'L';
  if (contact && zone === 'leg') {
    const distance = side => {
      const knee = base[P['knee' + side]];
      const closest = end => {
        const axis = sub(end, knee), delta = sub(contact, knee);
        const t = Math.max(0, Math.min(1, dot(delta, axis) / Math.max(1e-9, dot(axis, axis))));
        return length(sub(delta, mul(axis, t)));
      };
      return Math.min(closest(base[P['hip' + side]]), closest(base[P['ankle' + side]]));
    };
    hitSide = distance('L') < distance('R') ? 'L' : 'R';
  }
  const hitPoint = contact ?? base[zone === 'head' ? P.head : zone === 'leg' ? P['knee' + hitSide] : P.chest];
  // A standing body tips about its feet, not about its centre of mass: the contact with the ground is the pivot. Using
  // the centre of mass would slide the pelvis opposite the shot while the head rotated the right way. A leg hit takes
  // the support of that leg away, so the body tips over the other foot.
  const feet = zone === 'leg'
    ? [base[P['ankle' + (hitSide === 'R' ? 'L' : 'R')]], base[P['ball' + (hitSide === 'R' ? 'L' : 'R')]]]
    : [base[P.ballL], base[P.ballR], base[P.ankleL], base[P.ankleR]];
  const pivot = input.airborne ? base[P.pelvis] : [
    feet.reduce((sum, p) => sum + p[0], 0) / feet.length,
    Math.min(input.floorY ?? Infinity, ...feet.map(p => p[1])) + 0.03,
    feet.reduce((sum, p) => sum + p[2], 0) / feet.length,
  ];
  const lever = sub(hitPoint, pivot);
  const torque = cross(lever, direction);
  const spin = Math.hypot(torque[0], torque[1], torque[2]);
  const spinAxis = spin > 1e-6 ? mul(torque, 1 / spin) : perpendicular(direction);
  // A head hit has the longest lever and whips the body hardest; a leg hit rotates it the other way while the hit leg
  // buckles. The sideways share gives each victim a slightly different tumble.
  const spinSpeed = (zone === 'head' ? 3.0 : zone === 'body' ? 2.25 : 1.4) +
    (hash((input.index ?? 0) * 7919 + 13) - 0.5) * 0.5;
  const omega = mul(spinAxis, spinSpeed * Math.min(1, spin / 0.25));
  // The body moves as a whole, then its centre of mass is carried along by the same rotation.
  const zoneSpeed = input.airborne ? 1.8 : zone === 'head' ? 0.4 : zone === 'body' ? 0.35 : 0.2;
  const lift = zone === 'head' ? 0.15 : zone === 'body' ? 0.1 : 0.02;
  const common = [direction[0] * zoneSpeed, direction[1] * (zone === 'head' ? 0.9 : 0.7) + lift, direction[2] * zoneSpeed];
  const field = (point) => {
    const r = sub(point, pivot);
    const w = cross(omega, r);
    return [common[0] + w[0], common[1] + w[1], common[2] + w[2]];
  };
  const dv = impulses(zone, direction, hitSide, hash((input.index ?? 0) * 7919 + 13));
  // The local reaction stays as the limb flail, not as the main push. The hit leg keeps more of it so a leg shot
  // visibly sweeps that leg out from under the body.
  const localScale = zone === 'leg' ? 0.9 : 0.55;
  for (const v of dv) for (let k = 0; k < 3; k += 1) v[k] *= localScale;
  // The shot leg is swept up and forward, not dragged along the floor.
  if (zone === 'leg') for (const name of ['knee' + hitSide, 'ankle' + hitSide, 'ball' + hitSide]) dv[P[name]][1] += 1.1;
  const push = Array.from({ length: total }, (_, i) => {
    const v = field(base[i]);
    if (i < COUNT) for (let k = 0; k < 3; k += 1) v[k] += dv[i][k];
    return v;
  });
  for (const [index, representative] of model.skinParticles) {
    const v = push[index];
    for (let k = 0; k < 3; k += 1) v[k] += dv[representative][k];
  }
  // The shoulders take the impact. Unsupported forearms retain their old motion
  // instead of inheriting the full rotation about the feet. Let the grip separate
  // along the actor's shoulder line, independent of camera or shot direction.
  const shoulderLine = unit(sub(base[P.shL], base[P.shR]));
  const highImpact = zone === 'head' && !input.airborne;
  for (const side of ['L', 'R']) {
    const outward = side === 'L' ? 1 : -1;
    for (const part of ['elbow', 'hand', 'tip']) {
      const v = push[P[part + side]];
      const elbow = part === 'elbow';
      for (let k = 0; k < 3; k++) {
        v[k] = v[k] * (elbow ? 0.72 : 0.42) + shoulderLine[k] * outward * (elbow ? 0.65 : 1.15) * (highImpact ? 1.2 : 1);
      }
      if (highImpact) v[1] -= 0.4;
    }
  }
  for (let i = 0; i < total; i += 1) {
    for (let k = 0; k < 3; k += 1) prev[i * 3 + k] -= (drift[k] + push[i][k] * tune.force) * dt;
  }
  // Death stiffness: for a few frames the legs keep the death pose instead of folding under the body. The arms are
  // left free so a wall or crate can bend them instead of forcing a straight limb through it. The leg that was shot is
  // left out so it buckles immediately.
  const stiffSkip = new Set();
  if (zone === 'leg') {
    for (const name of ['knee' + hitSide, 'ankle' + hitSide, 'ball' + hitSide]) stiffSkip.add(P[name]);
  }
  const stiffPins = [];
  for (const name of input.airborne ? [] : ['hipL', 'kneeL', 'ankleL', 'ballL', 'hipR', 'kneeR', 'ankleR', 'ballR']) {
    const particle = P[name];
    if (stiffSkip.has(particle)) continue;
    stiffPins.push({ particle, group: 0, offset: sub(base[particle], groups[0].centre) });
  }

  const rotation = groups.map(() => [0, 0, 0, 1]);
  const centre = groups.map(() => [0, 0, 0]);
  const origin = base[P.pelvis];
  let reach = [], reachX = Infinity, reachZ = Infinity, reachLow = Infinity, reachHigh = -Infinity;
  const planeY = input.floorY ?? Math.min(...base.map(p => p[1])) - 0.02;
  let flat = !world?.solids;
  let grid = buildGrid([]);
  const solidsNear = () => {
    // Boxes around the body (refreshed every few steps; the world is queried again once the body has moved away from where it was queried).
    let lowX = Infinity, highX = -Infinity, lowY = Infinity, highY = -Infinity, lowZ = Infinity, highZ = -Infinity;
    for (let i = 0; i < total; i += 1) {
      lowX = Math.min(lowX, x[i * 3]); highX = Math.max(highX, x[i * 3]);
      lowY = Math.min(lowY, x[i * 3 + 1]); highY = Math.max(highY, x[i * 3 + 1]);
      lowZ = Math.min(lowZ, x[i * 3 + 2]); highZ = Math.max(highZ, x[i * 3 + 2]);
    }
    const margin = 0.7;
    if (world?.solids) {
      const cx = (lowX + highX) / 2, cz = (lowZ + highZ) / 2;
      if (Math.hypot(cx - reachX, cz - reachZ) > 1.2 || lowY - margin < reachLow || highY + margin > reachHigh) {
        reachLow = lowY - 1.5;
        reachHigh = highY + 1.5;
        reach = world.solids(cx, cz, 2.8, reachLow, reachHigh) ?? [];
        reachX = cx; reachZ = cz;
      }
      flat = reach.length === 0;
    }
    const candidates = [];
    for (const solid of reach) {
      const top = solid.y + solid.h / 2;
      if (solid.x + solid.w / 2 < lowX - margin || solid.x - solid.w / 2 > highX + margin) continue;
      if (solid.z + solid.d / 2 < lowZ - margin || solid.z - solid.d / 2 > highZ + margin) continue;
      if (top < lowY - margin || solid.y - solid.h / 2 > highY + margin) continue;
      // The map's floors are paper-thin shells: a box counts as at least this thick below its top, so nothing falls through.
      if (solid.h >= MIN_THICKNESS || solid.landingEdges) { candidates.push(solid); continue; }
      candidates.push({ x: solid.x, y: top - MIN_THICKNESS / 2, z: solid.z, w: solid.w, h: MIN_THICKNESS, d: solid.d });
    }
    grid = buildGrid(candidates, lowX - margin, lowZ - margin, highX + margin, highZ + margin);
    // Anticipate a wall across the knee's arc before a fast turn puts the
    // joint inside it. A floor below the hip should not restrict the swing.
    for (const hip of model.hips) {
      const at = hip.hip * 3, reach = hip.length + radiusOf[hip.knee] + 0.15;
      hip.nearWall = candidates.some(box => !box.landingEdges && box.y + box.h / 2 > x[at + 1] &&
        box.y - box.h / 2 < x[at + 1] + reach && Math.abs(box.x - x[at]) < box.w / 2 + reach &&
        Math.abs(box.z - x[at + 2]) < box.d / 2 + reach);
    }
  };

  const steps = Math.ceil(REST_SECONDS / STEP);
  const pelvisOut = new Float32Array((steps + 1) * 3);
  const quatOut = new Float32Array((steps + 1) * BONE_COUNT * 4);
  let recorded = 0;
  let calm = 0;

  // Flattened group data for the fit (typed arrays, no allocation in the hot loop).
  const fitData = groups.map(group => ({
    count: group.points.length, idx: Int32Array.from(group.points), weight: Float64Array.from(group.weights),
    rest: Float64Array.from(group.offsets.flat()), total: group.weights.reduce((a, b) => a + b, 0), weightSum: group.weights.reduce((a, b) => a + b, 0),
  }));
  const matrix = new Float64Array(9);
  /** Best rigid fit of every group to its particles (weighted); `apply` also snaps the particles onto the fit. */
  function fitGroups(iterations, apply) {
    for (let g = 0; g < groups.length; g += 1) {
      const { count, idx, weight, rest, total: weightSum } = fitData[g];
      let cx = 0, cy = 0, cz = 0;
      for (let n = 0; n < count; n += 1) { const at = idx[n] * 3, w = weight[n]; cx += w * x[at]; cy += w * x[at + 1]; cz += w * x[at + 2]; }
      cx /= weightSum; cy /= weightSum; cz /= weightSum;
      // M = sum w p q^T (p: current offsets, q: rest offsets); its rotation part is the best rigid fit.
      matrix.fill(0);
      for (let n = 0; n < count; n += 1) {
        const at = idx[n] * 3, w = weight[n], o = n * 3;
        const px = (x[at] - cx) * w, py = (x[at + 1] - cy) * w, pz = (x[at + 2] - cz) * w;
        const qx = rest[o], qy = rest[o + 1], qz = rest[o + 2];
        matrix[0] += px * qx; matrix[1] += px * qy; matrix[2] += px * qz;
        matrix[3] += py * qx; matrix[4] += py * qy; matrix[5] += py * qz;
        matrix[6] += pz * qx; matrix[7] += pz * qy; matrix[8] += pz * qz;
      }
      let q = rotation[g];
      let qx = q[0], qy = q[1], qz = q[2], qw = q[3];
      let r00, r01, r02, r10, r11, r12, r20, r21, r22;
      const toMatrix = () => {
        const xx = qx * qx, yy = qy * qy, zz = qz * qz, xy = qx * qy, xz = qx * qz, yz = qy * qz, wx = qw * qx, wy = qw * qy, wz = qw * qz;
        r00 = 1 - 2 * (yy + zz); r10 = 2 * (xy + wz); r20 = 2 * (xz - wy);
        r01 = 2 * (xy - wz); r11 = 1 - 2 * (xx + zz); r21 = 2 * (yz + wx);
        r02 = 2 * (xz + wy); r12 = 2 * (yz - wx); r22 = 1 - 2 * (xx + yy);
      };
      toMatrix();
      for (let it = 0; it < iterations; it += 1) {
        // omega = sum_j (R_j x A_j) / |sum_j R_j . A_j|, R_j / A_j the columns of the rotation / of M
        const a0x = matrix[0], a0y = matrix[3], a0z = matrix[6], a1x = matrix[1], a1y = matrix[4], a1z = matrix[7], a2x = matrix[2], a2y = matrix[5], a2z = matrix[8];
        const tx = (r10 * a0z - r20 * a0y) + (r11 * a1z - r21 * a1y) + (r12 * a2z - r22 * a2y);
        const ty = (r20 * a0x - r00 * a0z) + (r21 * a1x - r01 * a1z) + (r22 * a2x - r02 * a2z);
        const tz = (r00 * a0y - r10 * a0x) + (r01 * a1y - r11 * a1x) + (r02 * a2y - r12 * a2x);
        const scale = 1 / (Math.abs(r00 * a0x + r10 * a0y + r20 * a0z + r01 * a1x + r11 * a1y + r21 * a1z + r02 * a2x + r12 * a2y + r22 * a2z) + 1e-9);
        const ox = tx * scale, oy = ty * scale, oz = tz * scale;
        const angle = Math.sqrt(ox * ox + oy * oy + oz * oz);
        if (angle < 1e-9) break;
        const sine = Math.sin(angle / 2) / angle, cosine = Math.cos(angle / 2);
        const dx = ox * sine, dy = oy * sine, dz = oz * sine;
        const nx = cosine * qx + dx * qw + dy * qz - dz * qy, ny = cosine * qy - dx * qz + dy * qw + dz * qx;
        const nz = cosine * qz + dx * qy - dy * qx + dz * qw, nw = cosine * qw - dx * qx - dy * qy - dz * qz;
        const l = Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw) || 1;
        qx = nx / l; qy = ny / l; qz = nz / l; qw = nw / l;
        toMatrix();
      }
      rotation[g] = [qx, qy, qz, qw];
      centre[g][0] = cx; centre[g][1] = cy; centre[g][2] = cz;
      if (!apply) continue;
      for (let n = 0; n < count; n += 1) {
        const at = idx[n] * 3, o = n * 3;
        const ox = rest[o], oy = rest[o + 1], oz = rest[o + 2];
        x[at] = cx + r00 * ox + r01 * oy + r02 * oz;
        x[at + 1] = cy + r10 * ox + r11 * oy + r12 * oz;
        x[at + 2] = cz + r20 * ox + r21 * oy + r22 * oz;
      }
    }
  }

  // The orientation of a swinging bone is carried over from the previous step (parallel transport of its direction), so it never
  // flips; its twist is gently pulled towards "no twist relative to the parent", which keeps limbs from winding up.
  const carried = model.restQuat.map(q => q.slice());
  const carriedDir = new Array(BONE_COUNT);
  for (const limb of model.limbs) carriedDir[limb.bone] = unit(sub(base[limb.to], base[limb.from]));
  function limbQuats(into) {
    // World orientation of every driven bone from the current particles.
    const out = into;
    for (const entry of model.order) {
      const { bone } = entry;
      if (entry.kind === 'root' || entry.kind === 'group') {
        const g = entry.kind === 'root' ? 0 : entry.group;
        out[bone] = qmul(rotation[g], model.restQuat[bone]);
      } else if (entry.kind === 'follow') {
        const parent = model.parentOf[bone];
        out[bone] = qmul(qmul(out[parent], qinv(model.restQuat[parent])), model.restQuat[bone]);
      } else {
        const limb = model.limbs[entry.limb];
        const parent = model.parentOf[bone];
        const predicted = qmul(qmul(out[parent], qinv(model.restQuat[parent])), model.restQuat[bone]);
        const wanted = unit([x[limb.to * 3] - x[limb.from * 3], x[limb.to * 3 + 1] - x[limb.from * 3 + 1], x[limb.to * 3 + 2] - x[limb.from * 3 + 2]]);
        const swung = qnorm(qmul(qarc(carriedDir[bone], wanted), carried[bone]));
        // twist of the parent-relative orientation about the bone axis, relative to the carried one
        const relative = qmul(qnorm(qmul(qarc(qrot(predicted, limb.dir), wanted), predicted)), qinv(swung));
        const twist = 2 * Math.atan2(dot([relative[0], relative[1], relative[2]], wanted), relative[3]);
        const trust = (1 + dot(qrot(predicted, limb.dir), wanted)) / 2;
        let result = qnorm(qmul(qaxis(wanted, TWIST_PULL * trust * Math.sin(twist)), swung));
        // A limb never turns faster than a hard whip in one step (a foot or hand is a single particle: it can be thrown about by a contact).
        const before = carried[bone];
        let cosine = before[0] * result[0] + before[1] * result[1] + before[2] * result[2] + before[3] * result[3];
        if (cosine < 0) { result = [-result[0], -result[1], -result[2], -result[3]]; cosine = -cosine; }
        const turn = 2 * Math.acos(Math.min(1, cosine));
        if (turn > MAX_LIMB_TURN) {
          const share = MAX_LIMB_TURN / turn;
          result = qnorm([before[0] + (result[0] - before[0]) * share, before[1] + (result[1] - before[1]) * share, before[2] + (result[2] - before[2]) * share, before[3] + (result[3] - before[3]) * share]);
        }
        out[bone] = result;
        carried[bone] = result;
        carriedDir[bone] = unit(qrot(result, limb.dir));
      }
    }
    return out;
  }
  const quats = new Array(BONE_COUNT);
  const record = () => {
    limbQuats(quats);
    const root = qrot(rotation[0], model.pelvisOffset);
    pelvisOut[recorded * 3] = centre[0][0] + root[0];
    pelvisOut[recorded * 3 + 1] = centre[0][1] + root[1];
    pelvisOut[recorded * 3 + 2] = centre[0][2] + root[2];
    for (let bone = 0; bone < BONE_COUNT; bone += 1) {
      const q = quats[bone];
      // Keep neighbouring samples in the same hemisphere so interpolation takes the short way.
      if (recorded > 0) {
        const o = ((recorded - 1) * BONE_COUNT + bone) * 4;
        if (q[0] * quatOut[o] + q[1] * quatOut[o + 1] + q[2] * quatOut[o + 2] + q[3] * quatOut[o + 3] < 0) { q[0] *= -1; q[1] *= -1; q[2] *= -1; q[3] *= -1; }
      }
      const o = (recorded * BONE_COUNT + bone) * 4;
      quatOut[o] = q[0]; quatOut[o + 1] = q[1]; quatOut[o + 2] = q[2]; quatOut[o + 3] = q[3];
    }
    recorded += 1;
  };
  const snapPins = () => {
    // The shared joints are exact: the upper body hangs from the pelvis' waist, the head from the neck.
    for (let k = 0; k < 3; k += 1) { x[P.waistU * 3 + k] = x[P.waistL * 3 + k]; x[P.neckH * 3 + k] = x[P.neck * 3 + k]; }
  };

  fitGroups(12, true);
  // A sphere that already touches the world at the moment of death shrinks so the start pose does not jump.
  solidsNear();
  const spheres = { ...model.spheres, grace: new Float64Array(model.spheres.count) };
  collide(x, prev, spheres, grid, planeY, flat, 0, 0, spheres.grace);
  model.spheres = spheres;
  record();
  const c3 = [0, 0, 0];
  const speedLimit = MAX_STEP_SPEED * throwScale / SUBSTEPS;
  let step = 0;
  const sim = { done: false, recorded, restStep: Infinity, pelvis: pelvisOut, quats: quatOut, bones: RAGDOLL_BONES, advance, snapshot: () => Float64Array.from(x) };
  /** Simulates (once) until step `target` is stored: a corpse that is only watched for a moment is only simulated that far. */
  function advance(target) {
    while (!sim.done && recorded <= target) {
      step += 1;
      oneStep(step);
    }
    sim.recorded = recorded;
    return sim;
  }
  function oneStep(step) {
    const time = step * STEP;
    // A high impact tips the supported body over its feet. Two fit passes
    // discard much of that rotation on each substep, especially at the hips.
    // Converge the fit during the tip and resume normal damping for landing.
    const tipping = highImpact && time < 0.45;
    const fitPasses = tipping ? 5 : 2;
    const spinLoss = tipping ? 0.008 : SPIN_DAMPING;
    const fade = Math.min(1, Math.max(0, (time - (REST_SECONDS - FADE_SECONDS)) / FADE_SECONDS));
    const damping = Math.pow(AIR_DAMPING * (1 - 0.2 * fade * fade * fade), 1 / SUBSTEPS);
    // While the body is being thrown it is still one piece: gravity must not fold it through its knees before the shot
    // has turned it over. Gravity resumes as the stiffness fades.
    const gravity = !input.airborne && time < DEATH_STIFF_SECONDS + DEATH_STIFF_FADE
      ? GRAVITY * Math.max(0, (time - DEATH_STIFF_SECONDS) / DEATH_STIFF_FADE)
      : GRAVITY;
    start.set(x);
    const graceLeft = Math.max(0, 1 - time / GRACE_SECONDS);
    if (step % 6 === 0 && world?.solids) solidsNear();
    for (let sub = 0; sub < SUBSTEPS; sub += 1) {
      for (const [child, parent, friction] of JOINT_PARENTS) {
        // Joint friction: a limb loses part of its motion relative to the part it hangs from.
        for (let k = 0; k < 3; k += 1) {
          const relative = (x[child * 3 + k] - prev[child * 3 + k]) - (x[parent * 3 + k] - prev[parent * 3 + k]);
          prev[child * 3 + k] += relative * friction / SUBSTEPS;
        }
      }
      for (const { idx, weight, count, weightSum } of fitData) {
        // Spin damping: the motion of a rigid part about its own centre fades (a body does not keep rolling about itself).
        let cx = 0, cy = 0, cz = 0;
        for (let n = 0; n < count; n += 1) { const at = idx[n] * 3, w = weight[n]; cx += w * (x[at] - prev[at]); cy += w * (x[at + 1] - prev[at + 1]); cz += w * (x[at + 2] - prev[at + 2]); }
        cx /= weightSum; cy /= weightSum; cz /= weightSum;
        for (let n = 0; n < count; n += 1) {
          const at = idx[n] * 3;
          prev[at] += (x[at] - prev[at] - cx) * spinLoss; prev[at + 1] += (x[at + 1] - prev[at + 1] - cy) * spinLoss; prev[at + 2] += (x[at + 2] - prev[at + 2] - cz) * spinLoss;
        }
      }
      for (let i = 0; i < total; i += 1) {
        let vx = (x[i * 3] - prev[i * 3]) * damping, vy = (x[i * 3 + 1] - prev[i * 3 + 1]) * damping, vz = (x[i * 3 + 2] - prev[i * 3 + 2]) * damping;
        const speed = Math.hypot(vx, vy, vz);
        if (speed > speedLimit) { const k = speedLimit / speed; vx *= k; vy *= k; vz *= k; }
        prev[i * 3] = x[i * 3]; prev[i * 3 + 1] = x[i * 3 + 1]; prev[i * 3 + 2] = x[i * 3 + 2];
        const acceleration = i >= P.elbowL && i <= P.tipR ? GRAVITY : gravity;
        x[i * 3] += vx; x[i * 3 + 1] += vy - acceleration * dt * dt; x[i * 3 + 2] += vz;
      }
      for (let it = 0; it < ITERATIONS; it += 1) {
        for (const fold of model.folds) solveFold(fold, x);
        for (const hinge of hinges) solveHinge(hinge, x, carried);
        for (const joint of angular) solveAngular(joint, x, rotation, groups, prev);
        for (const hip of model.hips) solveHip(hip, x, rotation);
        for (const ankle of model.ankles) solveAnkle(ankle, x, carried);
        for (let n = 0; n < pairData.length; n += 4) solveDistance(x, pairData[n], pairData[n + 1], pairData[n + 2], pairData[n + 3]);
        // Contacts and the rigid groups are solved alternately (a push on one skin particle only moves the whole group by its share).
        if (it % 2 === 1) collide(x, prev, model.spheres, grid, planeY, flat, it === ITERATIONS - 1 ? FLOOR_FRICTION / SUBSTEPS : 0, graceLeft);
        // The bones keep their length: after the pushes of the joint limits and the floor, the limbs are stretched back along their new direction.
        for (let n = 0; n < linkData.length; n += 4) solveDistance(x, linkData[n], linkData[n + 1], linkData[n + 2], linkData[n + 3]);
        snapPins();
        fitGroups(fitPasses, true);
      }
    }
    // Sleeping: the corpse stops simulating (and from then on is a constant) once it hardly moves.
    let moved = 0;
    for (let at = 0; at < total * 3; at += 1) moved = Math.max(moved, Math.abs(x[at] - start[at]));
    calm = moved < SLEEP_SPEED ? calm + 1 : 0;
    // The pose is read after the shared joints are made exact again (a push may have separated them by millimetres).
    snapPins();
    fitGroups(4, true);
    // Safety net for a contact that starts deep inside the world: cap the whole body's travel from the death spot.
    let travel = 0, farX = 0, farZ = 0;
    for (let i = 0; i < total; i += 1) {
      const dx = x[i * 3] - origin[0];
      const dz = x[i * 3 + 2] - origin[2];
      const distance = Math.hypot(dx, dz);
      if (distance > travel) { travel = distance; farX = dx; farZ = dz; }
    }
    let shiftX = 0, shiftZ = 0;
    if (travel > MAX_CORPSE_TRAVEL) {
      const k = (travel - MAX_CORPSE_TRAVEL) / travel;
      shiftX = -farX * k;
      shiftZ = -farZ * k;
    }
    const rise = x[P.pelvis * 3 + 1] - (origin[1] + MAX_CORPSE_RISE);
    const shiftY = rise > 0 ? -rise : 0;
    if (shiftX || shiftY || shiftZ) {
      // record() reads the fitted centre, which must move with the corrected particles this step.
      for (const c of centre) { c[0] += shiftX; c[1] += shiftY; c[2] += shiftZ; }
      for (let i = 0; i < total; i += 1) {
        x[i * 3] += shiftX; x[i * 3 + 1] += shiftY; x[i * 3 + 2] += shiftZ;
        prev[i * 3] += shiftX; prev[i * 3 + 1] += shiftY; prev[i * 3 + 2] += shiftZ;
      }
    }
    // Keep the limbs in the death pose while the body is still being thrown, then let them go limp.
    const release = Math.min(1, Math.max(0, (time - DEATH_STIFF_SECONDS) / DEATH_STIFF_FADE));
    const stiffWeight = 1 - release * release * (3 - 2 * release);
    if (stiffWeight > 0) {
      for (const pin of stiffPins) {
        const c = centre[pin.group], q = rotation[pin.group];
        const v = qrot(q, pin.offset), at = pin.particle * 3, w = stiffWeight;
        x[at] = x[at] * (1 - w) + (c[0] + v[0]) * w;
        x[at + 1] = x[at + 1] * (1 - w) + (c[1] + v[1]) * w;
        x[at + 2] = x[at + 2] * (1 - w) + (c[2] + v[2]) * w;
      }
      collide(x, prev, model.spheres, grid, planeY, flat, 0, graceLeft);
      snapPins();
      fitGroups(fitPasses, true);
    }
    record();
    if (step >= steps || (calm >= SLEEP_STEPS && time > 0.25)) {
      sim.done = true;
      sim.restStep = recorded - 1;
    }
  }
  return sim;
}

/** The whole fall at once (tests and tools): createRagdoll(...) advanced to its rest. */
export function simulateRagdoll(input, world = null) {
  return createRagdoll(input, world).advance(Infinity);
}

const mulXZ = (a, s) => [a[0] * s, a[1] * s];

const RAD = Math.PI / 180;
/** Keeps a child group's orientation within a bend / twist range of its parent's about a shared pivot (the child is rotated about it). */
function solveAngular(joint, x, rotation, groups, prev) {
  const qc = rotation[joint.child], qp = rotation[joint.parent];
  let rel = qnorm(qmul(qc, qinv(qp)));
  if (rel[3] < 0) rel = [-rel[0], -rel[1], -rel[2], -rel[3]];
  const axis = qrot(qp, joint.axis);
  // swing-twist split of the relative rotation about the parent's spine axis: rel = swing * twist
  const along = rel[0] * axis[0] + rel[1] * axis[1] + rel[2] * axis[2];
  let twist = qnorm([axis[0] * along, axis[1] * along, axis[2] * along, rel[3]]);
  if (twist[3] === 0 && along === 0) twist = [0, 0, 0, 1];
  const swing = qmul(rel, qinv(twist));
  const swingAngle = 2 * Math.acos(Math.min(1, Math.abs(swing[3])));
  const twistAngle = 2 * Math.atan2(along, rel[3]);
  const bendExcess = swingAngle > joint.bend, twistExcess = Math.abs(twistAngle) > joint.twist;
  if (!bendExcess && !twistExcess) return;
  let newSwing = swing;
  if (bendExcess) {
    const sign = swing[3] < 0 ? -1 : 1;
    const v = unit([swing[0] * sign, swing[1] * sign, swing[2] * sign]);
    newSwing = qaxis(v, joint.bend);
  }
  const newTwist = twistExcess ? qaxis(axis, Math.sign(twistAngle) * joint.twist) : twist;
  const wanted = qmul(qmul(newSwing, newTwist), qp);
  const delta = qnorm(qmul(wanted, qinv(qc)));
  const px = x[joint.pivot * 3], py = x[joint.pivot * 3 + 1], pz = x[joint.pivot * 3 + 2];
  for (const i of groups[joint.child].points) {
    const v = qrot(delta, [x[i * 3] - px, x[i * 3 + 1] - py, x[i * 3 + 2] - pz]);
    // A neck or spine limit arrests rotation. Project out only the velocity
    // added past zero by the correction, preserving tangential motion.
    const at = i * 3;
    const dx = px + v[0] - x[at], dy = py + v[1] - x[at + 1], dz = pz + v[2] - x[at + 2];
    x[at] = px + v[0]; x[at + 1] = py + v[1]; x[at + 2] = pz + v[2];
    const outgoing = (x[at] - prev[at]) * dx + (x[at + 1] - prev[at + 1]) * dy + (x[at + 2] - prev[at + 2]) * dz;
    if (outgoing > 0) {
      const share = Math.min(1, outgoing / (dx * dx + dy * dy + dz * dz));
      prev[at] += share * dx; prev[at + 1] += share * dy; prev[at + 2] += share * dz;
    }
  }
  rotation[joint.child] = qnorm(qmul(delta, qc));
}

/** Keeps a thigh inside the hip's cone (about the pelvis frame); only the knee moves. */
function solveHip(hip, x, rotation) {
  const q = rotation[0];
  const down = qrot(q, hip.down), forward = qrot(q, hip.forward), outward = qrot(q, hip.outward);
  const v = [x[hip.knee * 3] - x[hip.hip * 3], x[hip.knee * 3 + 1] - x[hip.hip * 3 + 1], x[hip.knee * 3 + 2] - x[hip.hip * 3 + 2]];
  const current = length(v);
  if (current < 1e-6) return;
  const len = hip.nearWall ? current : hip.length;
  const vd = dot(v, down) / current, vf = dot(v, forward) / current, vo = dot(v, outward) / current;
  const angle = Math.acos(Math.max(-1, Math.min(1, vd)));
  const flat = Math.hypot(vf, vo);
  if (flat < 1e-6) return;
  const cf = vf / flat, so = vo / flat;
  const fl = cf >= 0 ? 105 : 35, ab = so >= 0 ? 60 : 25;
  const edge = 1 / Math.sqrt((cf / fl) ** 2 + (so / ab) ** 2) * RAD;
  if (angle <= edge) return;
  const edgeDir = add(mul(down, Math.cos(edge)), mul(add(mul(forward, cf), mul(outward, so)), Math.sin(edge)));
  // (part of the way per pass: the pelvis turns quickly and the thigh follows it, it is not snapped round)
  // Two hip passes run per contact pass. A trapped knee needs enough
  // clearance for the wall solver to undo the turn before it crosses a face.
  const fraction = hip.nearWall ? Math.min(0.35, 0.006 / (current * (angle - edge))) : 0.35;
  const dir = unit(add(mul(unit(v), 1 - fraction), mul(edgeDir, fraction)));
  x[hip.knee * 3] = x[hip.hip * 3] + dir[0] * len; x[hip.knee * 3 + 1] = x[hip.hip * 3 + 1] + dir[1] * len; x[hip.knee * 3 + 2] = x[hip.hip * 3 + 2] + dir[2] * len;
}

/** Keeps a foot within its flex range of the shin; only the ball moves. */
function solveAnkle(joint, x, carried) {
  const f = [x[joint.ball * 3] - x[joint.ankle * 3], x[joint.ball * 3 + 1] - x[joint.ankle * 3 + 1], x[joint.ball * 3 + 2] - x[joint.ankle * 3 + 2]];
  const len = length(f);
  if (len < 1e-6) return;
  const neutral = qrot(carried[joint.shinBone], joint.footLocal);
  const dir = mul(f, 1 / len);
  const angle = Math.acos(Math.max(-1, Math.min(1, dot(dir, neutral))));
  if (angle <= joint.flex) return;
  // the point `flex` away from the neutral direction towards the current one
  const side = unit(sub(dir, mul(neutral, dot(dir, neutral))));
  const edge = add(mul(neutral, Math.cos(joint.flex)), mul(side, Math.sin(joint.flex)));
  // (softly: half of the way per pass, so a foot that is whipped about is not snapped back in one step)
  const target = unit(add(mul(dir, 0.5), mul(edge, 0.5)));
  x[joint.ball * 3] = x[joint.ankle * 3] + target[0] * len; x[joint.ball * 3 + 1] = x[joint.ankle * 3 + 1] + target[1] * len; x[joint.ball * 3 + 2] = x[joint.ankle * 3 + 2] + target[2] * len;
}

/** Keeps a knee / elbow from closing completely: the far end is swung away from the upper segment about the joint. */
function solveFold(fold, x) {
  const { a, b, c } = fold;
  const u = unit([x[a * 3] - x[b * 3], x[a * 3 + 1] - x[b * 3 + 1], x[a * 3 + 2] - x[b * 3 + 2]]);
  const w = [x[c * 3] - x[b * 3], x[c * 3 + 1] - x[b * 3 + 1], x[c * 3 + 2] - x[b * 3 + 2]];
  const len = length(w);
  if (len < 1e-6) return;
  const v = mul(w, 1 / len);
  const angle = Math.acos(Math.max(-1, Math.min(1, dot(u, v))));
  if (angle >= fold.min) return;
  const away = unit(sub(v, mul(u, dot(u, v)))); // the direction perpendicular to u that v leans towards (any one when they coincide)
  const side = length(sub(v, mul(u, dot(u, v)))) < 1e-6 ? perpendicular(u) : away;
  const target = unit(add(mul(v, 0.6), mul(add(mul(u, Math.cos(fold.min)), mul(side, Math.sin(fold.min))), 0.4)));
  x[c * 3] = x[b * 3] + target[0] * len; x[c * 3 + 1] = x[b * 3 + 1] + target[1] * len; x[c * 3 + 2] = x[b * 3 + 2] + target[2] * len;
}

function solveDistance(x, i, j, low, high) {
  const dx = x[j * 3] - x[i * 3], dy = x[j * 3 + 1] - x[i * 3 + 1], dz = x[j * 3 + 2] - x[i * 3 + 2];
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (d < 1e-9) return;
  const target = d < low ? low : d > high ? high : d;
  if (target === d) return;
  const wi = invMass[i], wj = invMass[j];
  if (wi + wj === 0) return;
  const k = (d - target) / (d * (wi + wj));
  x[i * 3] += dx * k * wi; x[i * 3 + 1] += dy * k * wi; x[i * 3 + 2] += dz * k * wi;
  x[j * 3] -= dx * k * wj; x[j * 3 + 1] -= dy * k * wj; x[j * 3 + 2] -= dz * k * wj;
}

/** A knee / elbow may only bend one way: when the joint ends up on the wrong side of the line through its neighbours it is brought onto the line. */
function solveHinge(hinge, x, carried) {
  const { a, b, c } = hinge;
  const ax = x[a * 3], ay = x[a * 3 + 1], az = x[a * 3 + 2];
  const m = [x[c * 3] - ax, x[c * 3 + 1] - ay, x[c * 3 + 2] - az];
  const mLen = length(m);
  if (mLen < 1e-6) return;
  const axis = qrot(carried[hinge.bone], hinge.axis);
  const side = unit(cross(m, axis)); // the proper side of the line: m x axis
  const along = ((x[b * 3] - ax) * m[0] + (x[b * 3 + 1] - ay) * m[1] + (x[b * 3 + 2] - az) * m[2]) / (mLen * mLen);
  const off = [x[b * 3] - ax - m[0] * along, x[b * 3 + 1] - ay - m[1] * along, x[b * 3 + 2] - az - m[2] * along];
  const proper = dot(off, side);
  const margin = hinge.margin;
  if (proper >= margin) return;
  const push = margin - proper;
  // The end that hangs from the body (hip, shoulder) stays; the joint moves most, the far end a little the other way.
  for (let k = 0; k < 3; k += 1) {
    x[b * 3 + k] += side[k] * push * 0.7;
    if (invMass[c] > 0) x[c * 3 + k] -= side[k] * push * 0.3;
  }
}

// World collision ---------------------------------------------------------------------------------------------
const CELL = 0.5, PAD = 0.2;
/** Index only the body's swept neighbourhood. A map-wide slab still has its exact original collision faces. */
function buildGrid(solids, minX, minZ, maxX, maxZ) {
  if (!solids.length) return { solids, nx: 0, nz: 0, minX: 0, minZ: 0, cells: [] };
  minX -= PAD; minZ -= PAD; maxX += PAD; maxZ += PAD;
  const nx = Math.max(1, Math.ceil((maxX - minX) / CELL)), nz = Math.max(1, Math.ceil((maxZ - minZ) / CELL));
  const cells = Array.from({ length: nx * nz }, () => []);
  const tops = new Float64Array(nx * nz).fill(-Infinity);
  for (const solid of solids) {
    const x0 = Math.max(0, Math.floor((solid.x - solid.w / 2 - PAD - minX) / CELL)), x1 = Math.min(nx - 1, Math.floor((solid.x + solid.w / 2 + PAD - minX) / CELL));
    const z0 = Math.max(0, Math.floor((solid.z - solid.d / 2 - PAD - minZ) / CELL)), z1 = Math.min(nz - 1, Math.floor((solid.z + solid.d / 2 + PAD - minZ) / CELL));
    for (let ix = x0; ix <= x1; ix += 1) for (let iz = z0; iz <= z1; iz += 1) { cells[iz * nx + ix].push(solid); tops[iz * nx + ix] = Math.max(tops[iz * nx + ix], solid.y + solid.h / 2); }
  }
  return { solids, nx, nz, minX, minZ, cells, tops };
}
const NOTHING = [];

/**
 * Pushes the spheres out of the world's boxes (or the plane). Returns the deepest penetration found when `probe` is set (nothing is moved then).
 */
function collide(x, prev, spheres, grid, planeY, usePlane, friction, fade, probe) {
  const { idx, w, r, grace } = spheres;
  let deepest = 0;
  for (let s = 0; s < spheres.count; s += 1) {
    // A sphere that started inside the world grows back to its full size over the first moments (no pop at the start).
    const radius = probe ? r[s] : r[s] - grace[s] * fade, o = s * 4;
    let px = 0, py = 0, pz = 0, ww = 0;
    for (let k = 0; k < 4; k += 1) {
      const weight = w[o + k];
      if (weight === 0) continue;
      const at = idx[o + k] * 3;
      px += weight * x[at]; py += weight * x[at + 1]; pz += weight * x[at + 2];
      ww += weight * weight;
    }
    let touched = false;
    let nx = 0, ny = 0, nz = 0;
    // The push on the sphere so far: the particles carrying it move so that the sphere does.
    let ax = 0, ay = 0, az = 0;
    const ix = Math.floor((px - grid.minX) / CELL), iz = Math.floor((pz - grid.minZ) / CELL);
    const cell = ix >= 0 && iz >= 0 && ix < grid.nx && iz < grid.nz ? iz * grid.nx + ix : -1;
    if (cell < 0 && !usePlane) continue;
    // Above everything in its cell (and the plane): nothing to touch.
    if ((cell < 0 || py - radius > grid.tops[cell] + 0.02) && (!usePlane || py - radius > planeY + 0.02)) continue;
    const local = cell < 0 ? NOTHING : grid.cells[cell];
    for (let q = 0; q < local.length; q += 1) {
      const solid = local[q];
      const hx = solid.w / 2, hy = solid.h / 2, hz = solid.d / 2;
      const qx = px + ax, qy = py + ay, qz = pz + az;
      if (solid.landingEdges) {
        // Flat landing surfaces (ramp / stair tops) only carry weight.
        const top = solid.y;
        if (qy - radius >= top || qy < top - 0.2) continue;
        if (Math.abs(qx - solid.x) > hx || Math.abs(qz - solid.z) > hz) continue;
        if (!solid.landingEdges.every(([ex, ez, edge]) => ex * qx + ez * qz > edge)) continue;
        ay += top + radius - qy;
        touched = true; nx = 0; ny = 1; nz = 0;
        continue;
      }
      if (Math.abs(qx - solid.x) >= hx + radius || Math.abs(qy - solid.y) >= hy + radius || Math.abs(qz - solid.z) >= hz + radius) continue;
      const cx = Math.min(Math.max(qx, solid.x - hx), solid.x + hx);
      const cy = Math.min(Math.max(qy, solid.y - hy), solid.y + hy);
      const cz = Math.min(Math.max(qz, solid.z - hz), solid.z + hz);
      const dx = qx - cx, dy = qy - cy, dz = qz - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= radius * radius) continue;
      if (d2 > 1e-12) {
        const d = Math.sqrt(d2), push = radius - d;
        ax += dx / d * push; ay += dy / d * push; az += dz / d * push;
        nx = dx / d; ny = dy / d; nz = dz / d;
      } else {
        // Prefer the top for shallow floor contacts only. A wall must not lift a buried limb onto its roof.
        const depth = solid.y + hy - qy;
        const up = (depth + radius) * (depth < 0.15 ? 0.25 : 1), down = qy - (solid.y - hy) + radius;
        const left = qx - (solid.x - hx) + radius, right = solid.x + hx + radius - qx, front = qz - (solid.z - hz) + radius, back = solid.z + hz + radius - qz;
        const best = Math.min(up, down, left, right, front, back);
        nx = ny = nz = 0;
        if (best === up) { ay += solid.y + hy + radius - qy; ny = 1; }
        else if (best === down) { ay += solid.y - hy - radius - qy; ny = -1; }
        else if (best === left) { ax += solid.x - hx - radius - qx; nx = -1; }
        else if (best === right) { ax += solid.x + hx + radius - qx; nx = 1; }
        else if (best === front) { az += solid.z - hz - radius - qz; nz = -1; }
        else { az += solid.z + hz + radius - qz; nz = 1; }
      }
      touched = true;
    }
    if (usePlane && py + ay < planeY + radius) { ay += planeY + radius - (py + ay); touched = true; nx = 0; ny = 1; nz = 0; }
    if (!touched) continue;
    if (probe) { const depth = Math.hypot(ax, ay, az); deepest = Math.max(deepest, depth); probe[s] = Math.min(radius - 0.004, depth + 0.002); continue; }
    // Resolve deep wall overlaps over several iterations without injecting sideways velocity.
    // Knees need the full correction to counter the hip and hinge constraints.
    const correction2 = ax * ax + az * az;
    if (correction2 > 0.02 ** 2 && idx[o] !== P.kneeL && idx[o] !== P.kneeR) {
      const scale = 0.02 / Math.sqrt(correction2);
      ax *= scale; az *= scale;
    }
    for (let k = 0; k < 4; k += 1) {
      const weight = w[o + k];
      if (weight === 0) continue;
      const at = idx[o + k] * 3, share = weight / ww;
      x[at] += ax * share; x[at + 1] += ay * share; x[at + 2] += az * share;
      // A capsule can catch a stair edge before touching the adjacent tile's top.
      // Don't turn that compound correction into fresh momentum for the entire torso.
      if ((ny > 0 && correction2 > 1e-10) || correction2 > 0.012 ** 2) {
        const outgoing = (x[at] - prev[at]) * nx + (x[at + 1] - prev[at + 1]) * ny + (x[at + 2] - prev[at + 2]) * nz;
        const excess = Math.min(outgoing, (ax * nx + ay * ny + az * nz) * share);
        if (excess > 0) {
          prev[at] += excess * nx; prev[at + 1] += excess * ny; prev[at + 2] += excess * nz;
        }
      }
      if (friction) {
        // Friction: slow the motion along the surface.
        const vx = x[at] - prev[at], vy = x[at + 1] - prev[at + 1], vz = x[at + 2] - prev[at + 2];
        const vn = vx * nx + vy * ny + vz * nz;
        prev[at] += (vx - vn * nx) * friction;
        prev[at + 1] += (vy - vn * ny) * friction;
        prev[at + 2] += (vz - vn * nz) * friction;
      }
    }
  }
  // Nothing may fall out of the world.
  if (!usePlane && !probe) for (let i = 0; i < x.length; i += 3) if (x[i + 1] < planeY - 6) x[i + 1] = planeY - 6;
  return deepest;
}

// ---------------------------------------------------------------------------------------------------- sampling
/**
 * The pose `seconds` after the death: fills `out` = { pelvis: [x, y, z], quats: Float32Array(23 * 4) } (world
 * orientation of every RAGDOLL_BONES entry) by interpolating the two stored steps. Pure in (sim, seconds).
 */
export function sampleRagdoll(sim, seconds, out = { pelvis: [0, 0, 0], quats: new Float32Array(BONE_COUNT * 4) }) {
  sim.advance(Math.ceil(Math.max(0, seconds) / STEP) + 1);
  const at = Math.min(Math.max(0, seconds / STEP), sim.restStep, sim.recorded - 1);
  const i0 = Math.floor(at);
  const i1 = Math.min(sim.recorded - 1, i0 + 1);
  const t = at - i0;
  for (let k = 0; k < 3; k += 1) out.pelvis[k] = sim.pelvis[i0 * 3 + k] + (sim.pelvis[i1 * 3 + k] - sim.pelvis[i0 * 3 + k]) * t;
  for (let bone = 0; bone < BONE_COUNT; bone += 1) {
    const a = (i0 * BONE_COUNT + bone) * 4, b = (i1 * BONE_COUNT + bone) * 4, o = bone * 4;
    let l = 0;
    for (let k = 0; k < 4; k += 1) { out.quats[o + k] = sim.quats[a + k] + (sim.quats[b + k] - sim.quats[a + k]) * t; l += out.quats[o + k] ** 2; }
    l = Math.sqrt(l) || 1;
    for (let k = 0; k < 4; k += 1) out.quats[o + k] /= l;
  }
  return out;
}

/** True when the pose at `seconds` equals the final (settled) pose. */
export const ragdollSettled = (sim, seconds) => sim.done && seconds >= sim.restStep * STEP;

/** World positions (arrays) of the particle layout at stored step `step`, for tests and tools: FK of the stored orientations. */
export function ragdollParticles(sim, rest, step) {
  const model = buildModel(rest, null);
  const out = {};
  sim.advance(step);
  const quat = new Array(BONE_COUNT);
  const world = new Array(BONE_COUNT);
  const pelvis = [sim.pelvis[step * 3], sim.pelvis[step * 3 + 1], sim.pelvis[step * 3 + 2]];
  for (let b = 0; b < BONE_COUNT; b += 1) quat[b] = [0, 1, 2, 3].map(k => sim.quats[(step * BONE_COUNT + b) * 4 + k]);
  for (let b = 0; b < BONE_COUNT; b += 1) {
    const name = RAGDOLL_BONES[b];
    if (b === 0) { world[b] = pelvis; continue; }
    const parent = model.parentOf[b];
    // local offset in the parent's rest frame, rotated by the parent's current orientation
    const offset = qrot(qinv(model.restQuat[parent]), sub(rest[name].slice(0, 3), rest[RAGDOLL_BONES[parent]].slice(0, 3)));
    world[b] = add(world[parent], qrot(quat[parent], offset));
  }
  RAGDOLL_BONES.forEach((name, b) => { out[name] = world[b]; });
  return { bones: out, quats: quat };
}

export const RAGDOLL_PARTICLES = Object.freeze({ names: NAMES, radius: Object.freeze(Array.from(radiusOf)) });
