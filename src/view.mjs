import * as THREE from 'three';
import { clone as cloneRig } from 'three/addons/utils/SkeletonUtils.js';
import { directorArmBone, directorHandsAnchor } from './director-clips.mjs';
import { CROUCH_HEIGHT, STAND_HEIGHT } from './movement.mjs';
import { weaponEquipSeconds, WEAPONS } from './match.mjs';
import { TRACER_SECONDS } from './replay.mjs';

const poseRotation = new THREE.Euler(0, 0, 0, 'YXZ');
const vector = new THREE.Vector3();
const origin = new THREE.Vector3();
const hit = new THREE.Vector3();
const direction = new THREE.Vector3();
const ray = new THREE.Ray();
const directorCameraAxes = new THREE.Matrix4().makeRotationY(Math.PI / 2);
const directorCameraLocal = new THREE.Matrix4();
const defaultViewmodelFov = 54;
const viewmodelNear = 0.027;
const viewmodelOffsetLimit = 0.3;
const defaultViewmodelOffset = [0, 0, 0];
const maxVisibleTracers = 8;
const fallbackInspectSeconds = 1.15;

function box(parent, dimensions, location, color) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...dimensions), new THREE.MeshStandardMaterial({ color, roughness: 0.76 }));
  mesh.position.set(...location);
  parent.add(mesh);
  return mesh;
}

const weaponShapes = {
  Pistol: [0.31, 0.115, 0xc5aa75], SMG: [0.49, 0.108, 0x72b3a6], Rifle: [0.71, 0.115, 0xa5bc62],
  Shotgun: [0.78, 0.134, 0xc68560], Sniper: [0.89, 0.116, 0x9ca7ba], Heavy: [0.75, 0.158, 0xb6a181],
};

const clipNames = {
  idle: /idle|neutral|rest/i,
  fire: /fir(?:e|ing)|shoot|shot|attack|slash/i,
  secondary: /secondary|heavy.?attack|attack.?(alt|heavy)|right.?attack/i,
  reload: /reload/i,
  equip: /equip|draw|deploy|pull.?out/i,
  inspect: /inspect|examine/i,
};

export function findWeaponClip(animations, name) {
  return animations.find(clip => clip.duration > 0 && clip.name.toLowerCase() === name)
    ?? animations.find(clip => clip.duration > 0 && clipNames[name].test(clip.name) &&
      (name !== 'fire' || !clipNames.secondary.test(clip.name)));
}

function weaponModel(parent, definition) {
  const weapon = new THREE.Group();
  const fallback = new THREE.Group();
  weapon.add(fallback);
  const { category } = definition;
  if (category === 'Melee') {
    weapon.userData = { flash: new THREE.Object3D(), fallback };
    parent.add(weapon);
    return weapon;
  }
  const [length, width, accent] = weaponShapes[category];
  box(fallback, [width, 0.105, length], [0, 0.07, -length / 2], 0x252b2c);
  box(fallback, [width * 0.78, 0.033, length * 0.72], [0, 0.135, -length * 0.43], 0x596461);
  box(fallback, [0.084, 0.15, 0.087], [0, -0.041, -0.13], 0x182124).rotation.x = -0.25;
  box(fallback, [0.017, 0.052, length * 0.45], [width / 2, 0.067, -length * 0.63], accent);
  box(fallback, [0.05, 0.066, 0.109], [0, 0.072, -length - 0.032], 0x161b1d);
  if (category !== 'Pistol') box(fallback, [0.082, 0.19, 0.119], [0, -0.059, -length * 0.52], 0x3a4641).rotation.x = -0.17;
  if (category === 'Sniper') box(fallback, [0.066, 0.075, 0.21], [0, 0.186, -0.34], 0x1b2427);
  const flash = new THREE.Mesh(new THREE.OctahedronGeometry(0.078), new THREE.MeshBasicMaterial({ color: 0xffc56c }));
  flash.position.set(0, 0.072, -length - 0.14);
  fallback.add(flash);
  weapon.userData = { flash, fallback };
  parent.add(weapon);
  return weapon;
}

function useLocalWeapon(weapon, source, firstPerson = false) {
  const state = weapon.userData;
  const previous = state.local;
  if (previous?.source === source) return;

  if (previous) {
    previous.mixer.stopAllAction();
    previous.mixer.uncacheRoot(previous.model);
    previous.model.traverse(object => { if (object.isSkinnedMesh) object.skeleton.dispose(); });
    previous.model.removeFromParent();
    state.local = undefined;
  }
  state.fallback.visible = !source;
  if (!source) return;

  const asset = (firstPerson && source.firstPerson) || source;
  const model = cloneRig(asset.scene);
  model.traverse(object => {
    if (object.isLight) object.visible = false;
  });
  const clips = Object.fromEntries(Object.keys(clipNames).map(name => [name, findWeaponClip(asset.animations, name)]));
  const eye = model.name === directorHandsAnchor && model.getObjectByName(directorArmBone('Camera'));
  const mixer = new THREE.AnimationMixer(model);
  if (firstPerson) {
    // Resolve skeletal bindings before the first equip, shot or inspect reaches play.
    for (const clip of new Set(Object.values(clips))) if (clip) mixer.clipAction(clip);
  }
  const reloadMagazine = model.getObjectByName('DirectorReloadMagazine');
  state.local = { source, model, clips, eye, mixer, reloadMagazine, action: null };
  weapon.add(model);
}

function poseWeapon(weapon, { shot, fireAge, reloadAge, equipAge, equipInterrupted, inspectAge, secondaryShot, quickEquip, weapon: slot }, time) {
  const { flash, local } = weapon.userData;
  flash.visible = Boolean(shot);
  if (!local) return;

  const { clips, mixer } = local;
  const attack = secondaryShot ? clips.secondary ?? clips.fire : clips.fire;
  const equipDuration = quickEquip ? weaponEquipSeconds(slot, clips.equip?.duration) : clips.equip?.duration;
  let clip = clips.idle;
  let clipTime = clip ? time % clip.duration : 0;
  if (clips.inspect && inspectAge >= 0 && inspectAge < clips.inspect.duration) {
    clip = clips.inspect;
    clipTime = inspectAge;
  } else if (clips.reload && reloadAge >= 0 && reloadAge < clips.reload.duration) {
    clip = clips.reload;
    clipTime = reloadAge;
  } else if (attack && fireAge >= 0 && fireAge < attack.duration) {
    clip = attack;
    clipTime = fireAge;
  } else if (clips.equip && !equipInterrupted && equipAge >= 0 && equipAge < equipDuration) {
    clip = clips.equip;
    clipTime = equipAge * clip.duration / equipDuration;
  }

  if (local.action?.getClip() !== clip) {
    local.action?.stop();
    local.action = clip ? mixer.clipAction(clip).play() : null;
  }
  if (local.action) {
    local.action.paused = true;
    local.action.time = clipTime;
    mixer.update(0);
  }
  if (local.reloadMagazine) local.reloadMagazine.visible = Boolean(clip && clip === clips.reload);
  if (local.eye) {
    // Keep the prepared arm camera at our origin; the real hand socket carries the weapon.
    local.eye.updateWorldMatrix(true, false);
    directorCameraLocal.copy(local.model.matrixWorld).invert().multiply(local.eye.matrixWorld);
    local.model.matrix.multiplyMatrices(directorCameraAxes, directorCameraLocal.invert());
    local.model.matrixWorldNeedsUpdate = true;
  }
}

function actorModel(color) {
  const actor = new THREE.Group();
  box(actor, [0.53, 0.62, 0.37], [0, 1.06, 0], color);
  box(actor, [0.49, 0.19, 0.38], [0, 0.79, 0.012], 0x232b2e);
  box(actor, [0.28, 0.31, 0.27], [0, 1.57, 0], 0x263134);
  box(actor, [0.265, 0.086, 0.038], [0, 1.59, -0.147], 0xc3c9ae);
  box(actor, [0.16, 0.48, 0.17], [-0.332, 1.07, -0.07], color).rotation.x = 0.32;
  box(actor, [0.16, 0.48, 0.17], [0.332, 1.07, -0.07], color).rotation.x = 0.5;
  const legs = [-0.144, 0.144].map(x => {
    const leg = new THREE.Group();
    leg.position.set(x, 0.70, 0);
    actor.add(leg);
    box(leg, [0.19, 0.63, 0.19], [0, -0.275, 0], 0x42494a);
    box(leg, [0.19, 0.14, 0.27], [0, -0.63, -0.04], 0x232b2e);
    return leg;
  });
  const weapon = weaponModel(actor, WEAPONS[0]);
  weapon.position.set(0.23, 1.20, -0.22);
  actor.userData = { legs, weapon };
  return actor;
}

function poseActor(actor, pose, swing, speed) {
  const { x, y, z, yaw, pitch = 0, crouched = false } = pose;
  actor.position.set(x, y, z);
  actor.rotation.y = yaw;
  actor.scale.y = 1 - (pose.stanceBlend ?? Number(crouched)) * 0.32;
  const stride = Math.sin(swing * 10) * Math.min(0.51, speed * 0.115);
  actor.userData.legs[0].rotation.x = stride;
  actor.userData.legs[1].rotation.x = -stride;
  actor.userData.weapon.rotation.x = pitch;
  poseWeapon(actor.userData.weapon, pose, swing);
}

function setBox(box, { x, y, z, w, h, d }) {
  box.min.set(x - w / 2, y - h / 2, z - d / 2);
  box.max.set(x + w / 2, y + h / 2, z + d / 2);
  return box;
}

function createShotEffects(scene) {
  const glow = new THREE.MeshBasicMaterial({ toneMapped: false });
  const beams = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 5, 1, true), glow, maxVisibleTracers);
  const impacts = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1), glow, maxVisibleTracers);
  beams.name = 'ShotTracers';
  impacts.name = 'ShotImpacts';
  const meshes = [beams, impacts];
  for (const mesh of meshes) {
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);
  }
  const transform = new THREE.Object3D();
  const start = new THREE.Vector3();
  const end = new THREE.Vector3();
  const travel = new THREE.Vector3();
  const color = new THREE.Color();
  const amber = new THREE.Color(0xffcf83);

  return function update(tracers) {
    if (!tracers?.length && !beams.visible && !impacts.visible) return;
    let beamCount = 0;
    let impactCount = 0;
    if (tracers) {
      for (const { start: from, end: to, age, impact } of tracers) {
        if (age < 0 || age >= TRACER_SECONDS || beamCount === maxVisibleTracers) continue;
        start.fromArray(from);
        end.fromArray(to);
        const distance = travel.subVectors(end, start).length();
        const remaining = 1 - age / TRACER_SECONDS;
        const head = distance * Math.min(1, 0.25 + age / 0.08);
        const length = Math.min(head, 7);
        color.copy(amber).multiplyScalar(0.4 + 0.6 * remaining);
        if (length > 0.01) {
          travel.divideScalar(distance);
          transform.position.copy(start).addScaledVector(travel, head - length * 0.5);
          transform.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, travel);
          const radius = 0.012 * remaining;
          transform.scale.set(radius, length, radius);
          transform.updateMatrix();
          beams.setMatrixAt(beamCount, transform.matrix);
          beams.setColorAt(beamCount++, color);
        }
        if (impact && head === distance && impactCount < maxVisibleTracers) {
          transform.position.copy(end);
          transform.scale.setScalar(0.042 * remaining);
          transform.updateMatrix();
          impacts.setMatrixAt(impactCount, transform.matrix);
          impacts.setColorAt(impactCount++, color);
        }
      }
    }
    beams.count = beamCount;
    impacts.count = impactCount;
    for (const mesh of meshes) {
      mesh.visible = mesh.count > 0;
      if (!mesh.visible) continue;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
    }
  };
}

function localOffset(value) {
  return Number.isFinite(value) ? THREE.MathUtils.clamp(value, -viewmodelOffsetLimit, viewmodelOffsetLimit) : 0;
}

function createStillView() {
  const scene = new THREE.Scene();
  const material = new THREE.ShaderMaterial({
    uniforms: { image: { value: null } }, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec2 screenUv; void main() { screenUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: 'uniform sampler2D image; varying vec2 screenUv; void main() { gl_FragColor = texture2D(image, screenUv); }',
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);
  const screenCamera = new THREE.Camera();
  const position = new THREE.Vector3();
  const rotation = new THREE.Euler();
  let sourceRenderer;
  let sourceInfo;
  let texture;
  let width, height;
  let ready = false;
  let still = false;

  return (renderer, world, camera, canReuse) => {
    const canvas = renderer.domElement;
    const stationary = canReuse && still && sourceRenderer === renderer && sourceInfo === renderer.info &&
      width === canvas.width && height === canvas.height && position.equals(camera.position) && rotation.equals(camera.rotation);
    if (stationary && ready) {
      renderer.render(scene, screenCamera);
      return;
    }

    renderer.render(world, camera);
    ready = false;
    if (stationary) {
      if (!texture || texture.image.width !== width || texture.image.height !== height) {
        texture?.dispose();
        texture = new THREE.FramebufferTexture(width, height);
        material.uniforms.image.value = texture;
      }
      // Store the displayed world before clearing its depth and drawing the hands.
      renderer.copyFramebufferToTexture(texture);
      ready = true;
    }
    still = canReuse;
    if (canReuse) {
      sourceRenderer = renderer;
      sourceInfo = renderer.info;
      width = canvas.width;
      height = canvas.height;
      position.copy(camera.position);
      rotation.copy(camera.rotation);
    }
  };
}

export function createRenderer(canvas, pixelRatio = 1) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(pixelRatio);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.17;
  return renderer;
}

export function createView(scene, map, { localWeapons = new Map() } = {}) {
  const camera = new THREE.PerspectiveCamera(62, 1, 0.027, 450);
  scene.add(camera);
  const updateShotEffects = createShotEffects(scene);
  const drawStillView = scene.userData.staticScenery ? createStillView() : null;
  const viewmodelScene = new THREE.Scene();
  viewmodelScene.name = 'FirstPersonViewmodels';
  const viewmodelCamera = new THREE.PerspectiveCamera(defaultViewmodelFov, 1, viewmodelNear, 10);
  viewmodelScene.add(viewmodelCamera);
  const weaponRack = new THREE.Group();
  const viewWeapons = WEAPONS.map(definition => weaponModel(weaponRack, definition));
  let held;
  const viewmodelFill = new THREE.AmbientLight(0xffffff, 1.4);
  const viewmodelKey = new THREE.DirectionalLight(0xffffff, 2.0);
  viewmodelKey.position.set(0, 0, 1);
  viewmodelScene.add(viewmodelFill, viewmodelKey, viewmodelKey.target);
  const staticShadows = [];
  scene.traverse(object => { if (object.shadow?.autoUpdate === false) staticShadows.push(object.shadow); });
  let shadowRenderer;
  let shadowRenderInfo;
  const playerModel = actorModel(0xa1ad76);
  const bots = Array.from({ length: 9 }, (_, index) => actorModel(index < 4 ? 0x578785 : 0xb26352));
  scene.add(playerModel, ...bots);
  const blockers = map.nearbySolids ? null : map.solids.map(solid => setBox(new THREE.Box3(), solid));
  const scratchBox = new THREE.Box3();

  function draw(renderer, pose, mode, time) {
    if (renderer !== shadowRenderer || renderer.info !== shadowRenderInfo) {
      for (const shadow of staticShadows) shadow.needsUpdate = true;
      shadowRenderer = renderer;
      shadowRenderInfo = renderer.info;
    }
    const { x, y, z, yaw, pitch, crouched, vx, vz } = pose;
    const speed = Math.hypot(vx, vz);
    const { width, height } = renderer.domElement;
    camera.aspect = width / height;
    camera.fov = mode === 'wide' ? 53 : 62;
    camera.updateProjectionMatrix();
    origin.set(x, pose.eyeY ?? y + (crouched ? CROUCH_HEIGHT : STAND_HEIGHT) - 0.13, z);
    if (mode === 'pov') {
      camera.position.copy(origin);
      camera.rotation.copy(poseRotation.set(pitch, yaw, 0, 'YXZ'));
    } else {
      vector.set(mode === 'wide' ? 5.2 : 0.48, mode === 'wide' ? 2.5 : 0.55, mode === 'wide' ? 7.8 : 3.75);
      if (mode === 'follow') vector.applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
      let distance = vector.length();
      direction.copy(vector).normalize();
      ray.set(origin, direction);
      for (const item of map.nearbySolids?.(x, z, distance + 1) ?? blockers) {
        const blocker = blockers ? item : setBox(scratchBox, item);
        if (!blocker.containsPoint(origin) && ray.intersectBox(blocker, hit)) distance = Math.min(distance, Math.max(0.14, hit.distanceTo(origin) - 0.13));
      }
      camera.position.copy(origin).addScaledVector(direction, distance);
      camera.lookAt(x, y + 1.12 * (1 - (pose.stanceBlend ?? Number(Boolean(crouched))) * 0.32), z);
    }
    playerModel.visible = mode !== 'pov' && (pose.health ?? 100) > 0;
    if (playerModel.visible) {
      if (playerModel.userData.weaponIndex !== (pose.weapon ?? 0)) {
        const oldWeapon = playerModel.userData.weapon;
        playerModel.userData.weaponIndex = pose.weapon ?? 0;
        const newWeapon = weaponModel(playerModel, WEAPONS[pose.weapon] ?? WEAPONS[0]);
        newWeapon.position.copy(oldWeapon.position);
        useLocalWeapon(oldWeapon);
        oldWeapon.userData.fallback.traverse(mesh => { if (mesh.isMesh) { mesh.geometry.dispose(); mesh.material.dispose(); } });
        oldWeapon.removeFromParent();
        playerModel.userData.weapon = newWeapon;
      }
      useLocalWeapon(playerModel.userData.weapon, localWeapons.get(pose.weapon));
      playerModel.userData.weapon.visible = Number.isInteger(pose.weapon);
      poseActor(playerModel, pose, time, speed);
    }
    for (const [index, model] of bots.entries()) {
      const row = pose.bots?.[index];
      model.visible = Boolean(row && row[5] > 0);
      if (model.visible) poseActor(model, { x: row[0], y: row[1], z: row[2], yaw: row[3], pitch: row[4], shot: row[6] }, time + index * 0.23, 1.8);
    }
    const nextHeld = mode === 'pov' && pose.health > 0 ? viewWeapons[pose.weapon] : undefined;
    if (nextHeld !== held) {
      // Leave inactive rigs off the render tree so their bones never update per frame.
      if (held) weaponRack.add(held);
      if (nextHeld) viewmodelScene.add(nextHeld);
      held = nextHeld;
    }
    if (held) {
      const model = held;
      const index = pose.weapon;
      useLocalWeapon(model, localWeapons.get(index), true);
      const bob = pose.grounded ? Math.min(speed, 8) * 0.0023 : 0;
      const melee = WEAPONS[index].category === 'Melee';
      const recoil = pose.shot && !melee && !model.userData.local?.clips.fire;
      const authored = Boolean(model.userData.local?.eye);
      const [offsetX, offsetY, offsetZ] = pose.viewmodelOffset ?? defaultViewmodelOffset;
      model.position.set((authored ? 0 : 0.23) + Math.sin(time * 8) * bob + localOffset(offsetX),
        (authored ? 0 : melee ? -0.21 : -0.29) + Math.abs(Math.cos(time * 8)) * bob + localOffset(offsetY),
        (authored ? 0 : melee ? -0.52 : -0.41) + (recoil ? 0.038 : 0) - localOffset(offsetZ));
      const local = model.userData.local;
      const inspect = local && !local.clips.inspect && pose.inspectAge >= 0 && pose.inspectAge < fallbackInspectSeconds
        ? Math.sin(Math.PI * pose.inspectAge / fallbackInspectSeconds) : 0;
      model.rotation.set((recoil ? 0.035 : 0) - 0.19 * inspect, -0.36 * inspect, 0.24 * inspect);
      model.position.x -= 0.05 * inspect;
      poseWeapon(model, pose, time);
    }
    updateShotEffects(pose.tracers);
    if (drawStillView && renderer.copyFramebufferToTexture) {
      const stillWorld = mode === 'pov' && !pose.bots?.length && !pose.tracers?.length && !renderer.getRenderTarget();
      drawStillView(renderer, scene, camera, stillWorld);
    } else renderer.render(scene, camera);
    if (!held) return;

    // As in Director's viewmodel viewport, the nearby camera gets its own light and depth.
    const { autoClear } = renderer;
    const authored = Boolean(held.userData.local?.eye);
    // Frame the complete prepared rig as a unit, keeping the hands registered to the weapon.
    const { category } = WEAPONS[pose.weapon];
    const shift = authored && category !== 'Melee' ? 0.045 : 0;
    // A setback on the close pistol rig can expose the shoulder cut around the source eye.
    const distance = authored && category !== 'Pistol' ? 0.1 : 0;
    viewmodelCamera.position.z = distance;
    viewmodelCamera.near = viewmodelNear + distance;
    viewmodelCamera.fov = Number.isFinite(pose.viewmodelFov) ? THREE.MathUtils.clamp(pose.viewmodelFov, 46, 68) : defaultViewmodelFov;
    viewmodelCamera.setViewOffset(width, height, width * shift, 0, width, height);
    try {
      renderer.autoClear = false;
      renderer.clearDepth();
      renderer.render(viewmodelScene, viewmodelCamera);
    } finally {
      renderer.autoClear = autoClear;
    }
  }

  return { draw };
}
