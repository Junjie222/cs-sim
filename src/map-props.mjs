import { Box3, Group, Object3D, Quaternion, Vector3 } from 'three';
import { loadEmbeddedGlb } from './local-scene.mjs';
import { createPropGrid, isBreakable, MAX_MAP_PROPS, MAX_MAP_PROPS_BYTES, placeNodes, rayEnters, takePieces } from './map-breakables.mjs';
import { PLAYER_RADIUS, STAND_HEIGHT, CROUCH_HEIGHT } from './movement.mjs';

const up = new Vector3(0, 1, 0);
const vec = (a, size, limit) => Array.isArray(a) && a.length === size && a.every(x => Number.isFinite(x) && Math.abs(x) <= limit);
const positive = (n, maximum) => Number.isFinite(n) && n > 0 && n <= maximum;
const close = (n, a, b) => Math.max(a, Math.min(b, n));

function allowed(p) {
  return typeof p?.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(p.id) && /^[a-f0-9]{64}$/.test(p.meshSha256) &&
    vec(p.base?.p, 3, 10000) && vec(p.base.q, 4, 1.001) && Math.abs(Math.hypot(...p.base.q) - 1) < .001 &&
    vec(p.base.s, 3, 100) && p.base.s.every(x => Math.abs(x) > .00001) &&
    vec(p.bounds?.min, 3, 100) && vec(p.bounds.max, 3, 100) && p.bounds.min.every((x,i) => x < p.bounds.max[i]) &&
    (p.parts === undefined || isBreakable(p)) &&
    (p.kind === 'break' && positive(p.hp, 10000) ||
     p.kind === 'switch' && typeof p.target === 'string' && positive(p.cooldown, 60) ||
     p.kind === 'slide' && vec(p.delta, 3, 20) && positive(p.duration, 60) && positive(p.hp, 10000) ||
     p.kind === 'rotate' && positive(Math.abs(p.radians), 2*Math.PI) && positive(p.duration, 60) &&
       Array.isArray(p.curve) && p.curve.length >= 2 && p.curve.length <= 32 &&
       p.curve.every((k,i) => Array.isArray(k) && k.length === 5 && k.slice(0,4).every(Number.isFinite) &&
         typeof k[4] === 'boolean' && (!i || k[0] > p.curve[i-1][0])) &&
       p.curve[0][0] === 0 && p.curve.at(-1)[0] === 1);
}

function nativeCurve(keys, f) {
  if (f <= 0 || f >= 1) return f;
  const i = keys.findIndex(k => k[0] >= f);
  const a = keys[i-1], b = keys[i], span = b[0] - a[0], t = (f-a[0])/span;
  if (!a[4]) return a[1] + t*(b[1]-a[1]);
  const s = t*t, c = s*t;
  return (2*c-3*s+1)*a[1] + (c-2*s+t)*span*a[3] + (-2*c+3*s)*b[1] + (c-s)*span*b[2];
}

function collisionSlices(d) {
  const { min, max } = d.bounds;
  const long = (max[0]-min[0])*Math.abs(d.base.s[0]) > (max[2]-min[2])*Math.abs(d.base.s[2]) ? 0 : 2;
  const count = d.kind === 'switch' ? 0 : Math.min(72, Math.max(1, Math.ceil((max[long]-min[long])*Math.abs(d.base.s[long])/.22)));
  return Array.from({ length: count }, (_, i) => {
    const lo = [...min], hi = [...max];
    lo[long] = min[long] + (max[long]-min[long])*i/count;
    hi[long] = min[long] + (max[long]-min[long])*(i+1)/count;
    return new Box3(new Vector3(...lo), new Vector3(...hi));
  });
}

const movingBox = new Box3(), boxCenter = new Vector3(), boxSize = new Vector3();
function updatePose(row) {
  const { def: d, partial, node } = row;
  node.position.fromArray(d.base.p);
  node.quaternion.fromArray(d.base.q);
  node.scale.fromArray(d.base.s);
  node.visible = row.health > 0;
  if (d.kind === 'slide') node.position.addScaledVector(new Vector3(...d.delta), partial);
  if (d.kind === 'rotate') node.quaternion.multiply(new Quaternion().setFromAxisAngle(up, d.radians * nativeCurve(d.curve, partial)));
  row.pose = {id:d.id,meshSha256:d.meshSha256,p:node.position.toArray(),q:node.quaternion.toArray(),s:node.scale.toArray(),visible:node.visible};
  if (d.parts) return;
  node.updateMatrix();
  const { min, max } = d.bounds;
  row.bounds.min.fromArray(min); row.bounds.max.fromArray(max); row.bounds.applyMatrix4(node.matrix);
  for (let i = 0; i < row.slices.length; i++) {
    movingBox.copy(row.slices[i]).applyMatrix4(node.matrix);
    movingBox.getCenter(boxCenter); movingBox.getSize(boxSize);
    const s = row.solids[i];
    s.x=boxCenter.x; s.y=boxCenter.y; s.z=boxCenter.z;
    s.w=boxSize.x; s.h=boxSize.y; s.d=boxSize.z;
  }
}

// A breakable cut from the map's own scene stays where it is and has its boxes in the world already.
function breakableRow(d) {
  const row = { def: d, node: new Object3D(), slices: [], bounds: new Box3() };
  row.solids = d.solids.map(([x0,y0,z0,x1,y1,z1]) => {
    row.bounds.expandByPoint(boxCenter.set(x0,y0,z0)).expandByPoint(boxCenter.set(x1,y1,z1));
    return { propId: d.id, x:(x0+x1)/2, y:(y0+y1)/2, z:(z0+z1)/2, w:x1-x0, h:y1-y0, d:z1-z0 };
  });
  return row;
}
const NONE = Object.freeze([]);
const DAMAGE_TYPES = { bullet: 0, club: 1, blast: 2 };

const overlaps = (p, s) => Math.abs(p.x-s.x) < s.w/2+PLAYER_RADIUS && Math.abs(p.z-s.z) < s.d/2+PLAYER_RADIUS &&
  p.y < s.y+s.h/2-.0001 && p.y+(p.crouched?CROUCH_HEIGHT:STAND_HEIGHT) > s.y-s.h/2+.0001;

// Keep a closing leaf from passing through the player. Choose the closest
// clear side of its current plane; hold the leaf when the surrounding map
// leaves no room to displace the player.
function pushClear(row, player, nearby) {
  if (!player || player.noclipOrigin || !row.solids.some(s => overlaps(player,s))) return true;
  const { min, max } = row.def.bounds;
  const normal = max[0]-min[0] < max[2]-min[2] ? new Vector3(1,0,0) : new Vector3(0,0,1);
  normal.applyQuaternion(row.node.quaternion);
  const length = Math.hypot(normal.x,normal.z);
  if (length < .5) return false;
  for (let step = .05; step <= 1.51; step += .05) {
    for (const sign of [-1,1]) {
      const x = player.x + sign*step*normal.x/length, z = player.z + sign*step*normal.z/length;
      const probe = { x,y:player.y,z,crouched:player.crouched };
      if (nearby(x,z,PLAYER_RADIUS+.1,probe.y,probe.y+STAND_HEIGHT).some(s => overlaps(probe,s))) continue;
      player.x=x; player.z=z; return true;
    }
  }
  return false;
}

/** `pieces` draws the breakables cut from the map's own scene: Map(id -> [show(visible)]) (map-breakables.mjs collectPieces). */
export function createMapProps(definitions, models, staticNearby, pieces = new Map()) {
  if (!Array.isArray(definitions) || !definitions.length || definitions.length > MAX_MAP_PROPS || !definitions.every(allowed)) {
    throw new Error('Invalid native map prop definitions.');
  }
  const root = new Group(), rows = new Map();
  for (const d of definitions) {
    if (rows.has(d.id)) throw new Error('Duplicate native map prop.');
    if (d.parts) { rows.set(d.id, breakableRow(d)); continue; }
    const model = models.get(d.meshSha256);
    if (!model) throw new Error('Missing native map prop mesh.');
    const node = model.clone(true);
    root.add(node);
    const slices = collisionSlices(d);
    rows.set(d.id,{def:d,node,slices,solids:slices.map(()=>({propId:d.id})),bounds:new Box3()});
  }
  if ([...rows.values()].some(r=>r.def.kind==='switch'&&!rows.has(r.def.target))) throw new Error('Missing map switch target.');
  const fixed = [...rows.values()].filter(row => row.def.parts), moving = [...rows.values()].filter(row => !row.def.parts);
  const standsStill = [...rows.values()].filter(row => row.def.kind === 'break');
  const grid = createPropGrid(fixed.filter(row => !row.def.debris));
  // Breakables that have broken since the map was loaded, in the order they did. Only these are recorded: a map has hundreds.
  const touched = [];
  let broken = [];
  function reset() {
    broken = [];
    for (const row of rows.values()) {
      if (row.def.parts && row.pose?.visible) { row.health = row.def.hp; continue; }
      row.health = row.def.hp ?? Infinity;
      row.partial = row.goal = Number(Boolean(row.def.initialOpen));
      row.lastUse = -Infinity;
      updatePose(row);
      row.initialPose ??= row.pose;
    }
  }
  reset();
  function nearby(x,z,r,low,high,limit=Infinity) {
    const base = staticNearby(x,z,r,low,high,limit);
    let result = base;
    const visit = row => {
      const bounds = row.bounds;
      if (!row.health || !row.solids.length || x+r < bounds.min.x || x-r > bounds.max.x || z+r < bounds.min.z ||
          z-r > bounds.max.z || high < bounds.min.y || low > bounds.max.y) return;
      for (const s of row.solids) {
        if (Math.abs(s.x-x) > s.w/2+r || Math.abs(s.z-z) > s.d/2+r || s.y+s.h/2 < low || s.y-s.h/2 > high) continue;
        if (result === base) result = [...base];
        if (result.length < limit) result.push(s);
      }
    };
    for (const row of moving) visit(row);
    if (fixed.length) grid.near(x,z,r,visit);
    return result;
  }
  function step(dt,player) {
    for (const row of moving) {
      if (!row.health || row.partial === row.goal) continue;
      const old=row.partial;
      const sign=Math.sign(row.goal-old);
      row.partial = old + sign*Math.min(Math.abs(row.goal-old),dt/row.def.duration);
      updatePose(row);
      if (!pushClear(row,player,nearby)) { row.partial=old; updatePose(row); }
    }
  }
  function use(player, time, sightDistance=3) {
    const eye = new Vector3(player.x,player.eyeY ?? player.y+1.62,player.z);
    const forward = new Vector3(-Math.sin(player.yaw)*Math.cos(player.pitch),Math.sin(player.pitch),-Math.cos(player.yaw)*Math.cos(player.pitch));
    let nearest, distance = 3;
    for (const row of rows.values()) {
      if (row.def.kind !== 'switch') continue;
      const center = new Box3(new Vector3(...row.def.bounds.min),new Vector3(...row.def.bounds.max)).getCenter(new Vector3()).applyMatrix4(row.node.matrix);
      const direction = center.sub(eye), range=direction.length();
      // The static collision grid expands the switch housing to a 45 cm
      // cell. Its front face can sit that far in front of the visible button.
      if (range >= distance || range > sightDistance+.45 || forward.dot(direction.normalize()) < .78) continue;
      nearest = row; distance = range;
    }
    if (!nearest) return false;
    const target = rows.get(nearest.def.target);
    if (target.health && target.partial === target.goal && time - target.lastUse >= nearest.def.cooldown) {
      target.goal=1-target.goal; target.lastUse=time;
    }
    return true;
  }
  const canBreak = row => Number.isFinite(row.health) && row.health > 0 && !row.def.trigger;
  function breakRow(row) {
    row.health = 0;
    updatePose(row);
    broken.push(row);
    if (row.def.parts) {
      if (!touched.includes(row)) touched.push(row);
      // The model of a vent cover and the brush in front of it, a wall of panes: what the map ties together goes together.
      for (const id of row.def.breaks ?? []) if (rows.get(id)?.health) breakRow(rows.get(id));
    }
  }
  function damageTaken(row, amount, type) {
    if (!canBreak(row) || !positive(amount, 10000)) return 0;
    const taken = amount * (row.def.damage?.[DAMAGE_TYPES[type]] ?? 1);
    return taken < (row.def.minimum ?? 0) ? 0 : taken;
  }
  /** Whether a prop would break under this. */
  const breaksAt = (row, amount, type) => row.health <= damageTaken(row, amount, type);
  /** Damage of a type ('bullet', 'slash', 'club' or 'blast') to one prop; whether that broke it. */
  function strike(row, amount, type = 'bullet') {
    const taken = damageTaken(row, amount, type);
    if (!taken) return false;
    row.health = Math.max(0, row.health - taken);
    if (!row.health) breakRow(row);
    return !row.health;
  }
  /** Everything breakable on a ray, nearest first, as { row, enter }. */
  function along(from, way, range) {
    const struck = [];
    for (const row of rows.values()) {
      if (!canBreak(row)) continue;
      let enter = Infinity;
      if (row.solids.length > 2) {
        row.bounds.getCenter(boxCenter); row.bounds.getSize(boxSize);
        if (rayEnters(from, way, { x:boxCenter.x, y:boxCenter.y, z:boxCenter.z, w:boxSize.x, h:boxSize.y, d:boxSize.z }, range) === Infinity) continue;
      }
      for (const s of row.solids) enter = Math.min(enter, rayEnters(from, way, s, range));
      if (enter < Infinity) struck.push({ row, enter });
    }
    return struck.sort((a, b) => a.enter - b.enter);
  }
  /** What a traced shot hit: every wall it entered or left and where it ended, also when it went on into somebody. */
  function damage(shot, amount) {
    if (!shot || !positive(amount, 10000)) return;
    const points = (shot.impacts ?? []).filter(({ kind }) => kind === 'wall' || kind === 'exit').map(({ pos }) => pos);
    if (shot.impact && !shot.hit) points.push(shot.to);
    for (const row of rows.values()) {
      if (canBreak(row) && row.solids.some(s => points.some(p => Array.isArray(p) && Math.abs(p[0]-s.x)<=s.w/2+.002 &&
        Math.abs(p[1]-s.y)<=s.h/2+.002 && Math.abs(p[2]-s.z)<=s.d/2+.002))) strike(row, amount);
    }
  }
  /** The breakable a solid of `nearby` belongs to, or undefined. */
  function owner(solid) {
    const row = solid.propId === undefined ? undefined : rows.get(solid.propId);
    return row && canBreak(row) ? row : undefined;
  }
  /** Calls `visit(row, nearest point, distance)` for every breakable within `radius` of a point. */
  function within([x, y, z], radius, visit) {
    for (const row of rows.values()) {
      if (!canBreak(row)) continue;
      boxCenter.set(x, y, z).clamp(row.bounds.min, row.bounds.max);
      const distance = Math.hypot(boxCenter.x-x, boxCenter.y-y, boxCenter.z-z);
      if (distance <= radius) visit(row, boxCenter.toArray(), distance);
    }
  }
  /** The breakables that broke since the last call: { def, pos, size }, with the middle and size of their box as they stand in the map. */
  function takeBroken() {
    if (!broken.length) return NONE;
    const list = broken.map(({ def, bounds }) => ({ def, pos: bounds.getCenter(new Vector3()).toArray(), size: bounds.getSize(new Vector3()).toArray() }));
    broken = [];
    return list;
  }
  function show(poses) {
    let changed = false;
    if (fixed.length) {
      for (const row of fixed) row.wanted = poses ? true : row.health > 0;
      if (poses) for (const { id, meshSha256, visible } of poses) {
        const row = rows.get(id);
        if (row?.def.parts && row.def.meshSha256 === meshSha256) row.wanted = visible;
      }
      for (const row of fixed) {
        if (row.drawn === row.wanted) continue;
        // The map comes with everything in place.
        if (row.drawn !== undefined || !row.wanted) {
          for (const set of pieces.get(row.def.id) ?? []) set(row.wanted);
          changed = true;
        }
        row.drawn = row.wanted;
      }
    }
    for (const row of moving) {
      const pose = poses
        ? poses.find(p=>p.id===row.def.id && p.meshSha256===row.def.meshSha256) ?? (row.def.sourceNodes ? row.initialPose : undefined)
        : row.pose;
      const prior = row.shown;
      if (pose !== prior && (!pose || !prior || pose.visible !== prior.visible ||
          ['p','q','s'].some(key=>pose[key].some((value, i)=>value!==prior[key][i])))) changed = true;
      row.shown = pose;
      row.drawn = Boolean(pose?.visible);
      row.node.visible = Boolean(pose?.visible);
      if (pose) {
        row.node.position.fromArray(pose.p); row.node.quaternion.fromArray(pose.q); row.node.scale.fromArray(pose.s);
      }
    }
    return changed;
  }
  // The same array while nothing has moved: a recording asks for it every tick. A moved prop has a new pose object.
  let poses = [];
  function snapshot() {
    let index = 0, same = poses.length === moving.length + touched.length;
    for (const list of [moving, touched]) for (let i = 0; same && i < list.length; i += 1) same = list[i].pose === poses[index++];
    if (!same) poses = [...moving, ...touched].map(r=>r.pose);
    return poses;
  }
  /** How the props stand, for what is built from the map's collision: a pane that broke and is back changes nothing. */
  const standing = () => [moving.map(row => row.pose), touched.filter(row => !row.health).map(row => row.def.id)];
  /** The breakable a point lies on, for the marks on it: { drawn } is false while it is gone. */
  function markedAt(pos) {
    for (const row of standsStill) if (row.solids.some(s => Math.abs(pos[0]-s.x)<=s.w/2+.03 && Math.abs(pos[1]-s.y)<=s.h/2+.03 && Math.abs(pos[2]-s.z)<=s.d/2+.03)) return row;
    return undefined;
  }
  return { root, nearby, step, use, damage, strike, breaksAt, along, markedAt, owner, within, takeBroken, reset, show, snapshot, standing };
}

async function prepareNukeWindows(geometry, hash) {
  if (!/^[a-f0-9]{64}$/.test(hash ?? '')) return;
  const originalName = node => node.userData.name ?? node.name;
  const panes = geometry.children.filter(node => node.isMesh &&
    /^nuke_window_(?:93x76|63x76)\.unnamed_1$|^nuke_window_84x68\.window$/.test(originalName(node)));
  if (!panes.length || panes.length > 32) return;
  geometry.updateMatrixWorld(true);
  const definitions = [];
  const models = new Map();
  const removed = new Set(panes);
  const encode = new TextEncoder();
  for (const [index, pane] of panes.entries()) {
    const id = `nuke-window-${index + 1}`;
    const bytes = await crypto.subtle.digest('SHA-256', encode.encode(`${hash}:${id}`));
    const meshSha256 = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
    const bounds = new Box3().setFromObject(pane);
    const definition = {
      id, meshSha256, kind: 'break', hp: 1, sourceNodes: [pane.name], surface: 'glass', sound: 'Breakable.MatGlass',
      bounds: { min: bounds.min.toArray(), max: bounds.max.toArray() },
      base: { p: [0, 0, 0], q: [0, 0, 0, 1], s: [1, 1, 1] },
    };
    if (!allowed(definition)) return;
    const model = new Group();
    const copy = pane.clone(false);
    copy.matrixWorld.decompose(copy.position, copy.quaternion, copy.scale);
    copy.matrixAutoUpdate = true;
    copy.material = pane.material.clone();
    Object.assign(copy.material, { metalness: 0, metalnessMap: null, transparent: true,
      opacity: Math.min(pane.material.opacity, 0.42), depthWrite: false });
    model.add(copy);
    models.set(meshSha256, model);
    definitions.push(definition);
    if (originalName(pane).endsWith('.window')) {
      const center = bounds.getCenter(new Vector3());
      for (const node of geometry.children) {
        if (node.isMesh && /^\d+_window_additive_\d+_2\.hammer_mesh_0$/.test(originalName(node)) &&
            new Box3().setFromObject(node).getCenter(new Vector3()).distanceTo(center) < 0.3) removed.add(node);
      }
    }
  }
  for (const node of removed) node.removeFromParent();
  return { definitions, models, staticExclusions: [...removed].map(node => node.name).sort() };
}

export async function prepareMapProps(files, codename, hash, geometry) {
  if (!files?.length && codename === 'de_nuke') return prepareNukeWindows(geometry, hash);
  if (!files?.length) return;
  const metadata = files.find(f=>f.name==='props.json');
  if (!metadata || metadata.size > MAX_MAP_PROPS_BYTES) return;
  const d=JSON.parse(await metadata.text());
  if (d.schema!=='valorant-source-map-props-1' || d.codename!==codename || d.scene!==hash ||
      !Array.isArray(d.assets) || d.assets.length>32 || !Array.isArray(d.props) ||
      !(d.props.length || d.poses?.length) || d.props.length > (d.props.some(row => row?.parts) ? MAX_MAP_PROPS : 40)) return;
  const models = new Map();
  const byName = new Map(files.map(f => [f.name, f]));
  for (const asset of d.assets) {
    if (!/^[a-f0-9]{64}$/.test(asset.sha256) || asset.file !== asset.sha256 + '.glb') return;
    const file = byName.get(asset.file);
    if (!file || file.size > 8 * 1024 ** 2) return;
  }
  const loaded = await Promise.all(d.assets.map(async asset => {
    const file = byName.get(asset.file);
    const bytes = file.rawBytes ?? await file.arrayBuffer();
    const actual = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('');
    if (actual !== asset.sha256) return null;
    return [actual, (await loadEmbeddedGlb(bytes)).scene];
  }));
  if (loaded.some(item => !item)) return;
  for (const [actual, model] of loaded) models.set(actual, model);
  const removed = new Set();
  const definitions = [];
  for (const row of d.props) {
    let definition = row;
    if (row?.parts !== undefined && !models.has(row.meshSha256)) models.set(row.meshSha256, null);
    if (row?.sourceNodes !== undefined) {
      if (codename !== 'de_mirage' || row.kind !== 'break' || !Array.isArray(row.sourceNodes) ||
          !row.sourceNodes.length || row.sourceNodes.length > 12 || models.has(row.meshSha256)) return;
      const include = [];
      for (const name of row.sourceNodes) {
        if (typeof name !== 'string' || !/^wall_hole_(?:b_)?cover_sheetmetal\.(?:panel\d+|nails)$/.test(name)) return;
        const matches = geometry.children.filter(child => (child.userData.name ?? child.name) === name && child.isMesh);
        if (matches.length !== 1 || removed.has(matches[0])) return;
        include.push(matches[0]);
        removed.add(matches[0]);
      }
      geometry.updateMatrixWorld(true);
      const first = include[0];
      const placement = first.matrix;
      if (!include.every(node => node.matrix.equals(placement))) return;
      const { position, quaternion, scale } = first;
      const model = new Group();
      const bounds = new Box3();
      for (const node of include) {
        const copy = node.clone(false);
        copy.position.set(0, 0, 0);
        copy.quaternion.identity();
        copy.scale.setScalar(1);
        copy.matrixAutoUpdate = true;
        copy.updateMatrix();
        model.add(copy);
        if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
        bounds.union(node.geometry.boundingBox);
      }
      // CS:GO's Mirage has the same covers as func_breakables of sheet metal.
      definition = { surface: 'metal', sound: 'Breakable.MatMetal', ...row,
        base: { p: position.toArray(), q: quaternion.toArray(), s: scale.toArray() },
        bounds: { min: bounds.min.toArray(), max: bounds.max.toArray() },
      };
      models.set(row.meshSha256, model);
    }
    if (!allowed(definition) || !models.has(definition.meshSha256)) return;
    definitions.push(definition);
  }
  const byId = new Set(definitions.map(row => row.id));
  if (byId.size !== definitions.length || definitions.some(row => row.kind === 'switch' && !byId.has(row.target))) return;
  for (const node of removed) node.removeFromParent();
  const staticExclusions = [...removed].map(node => node.name).sort();
  if (d.poses || definitions.some(row => row.parts)) {
    let placed = false;
    try {
      if (d.poses) { placeNodes(geometry, d.poses); placed = true; }
      takePieces(geometry, definitions);
    } catch (error) {
      console.warn(`Nothing breaks in ${codename}:`, error);
      if (!placed) return;
      definitions.length = 0;
    }
    // The map's collision is kept from load to load; it is only good for the breakables it was made without.
    staticExclusions.push(`parts ${Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(
      JSON.stringify([d.poses ?? null, definitions.map(row => row.parts)])))), n => n.toString(16).padStart(2, '0')).join('')}`);
  }
  return { definitions, models, staticExclusions };
}

export function attachMapProps(course, scene, prepared) {
  if (!prepared?.definitions.length || !course.nearbySolids) return;
  const props = createMapProps(prepared.definitions, prepared.models, course.nearbySolids, scene.userData.mapPieces);
  course.mapProps=props; course.nearbySolids=props.nearby;
  scene.add(props.root);
}
