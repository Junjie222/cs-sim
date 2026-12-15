import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as THREE from 'three';
import { createCs2Rig, detectCs2Clips, poseCs2Alive, syntheticAnim } from '../src/actor-anim.mjs';
import { poseRagdoll } from '../src/actor-ragdoll.mjs';
import { loadLocalWeapon } from '../src/local-weapon.mjs';

// Poses the INSTALLED de_mirage team rigs (the real clips) through the view's own pose code and measures the result: the corpse must
// stay above the floor with the lift, and the blends must land where the FK analysis of the clips says. The pack is user data, so every
// test skips when it is absent or still holds the un-animated rig (same convention as team-animations.test.mjs).

const maps = process.env.STRAFE_MAPS_DIR || path.join(os.homedir(), 'Documents', 'cs-sim', 'maps')
const near = (actual, expected, epsilon) => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} !~ ${expected}`)

async function loadTeam(team) {
  const file = path.join(maps, 'de_mirage', 'source-teams', `${team}.glb`)
  if (!existsSync(file)) return { skip: `${file} is not installed` }
  const bytes = await readFile(file)
  const saved = { self: globalThis.self, bitmap: globalThis.createImageBitmap }
  globalThis.self ??= globalThis
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} })
  try {
    const { scene, animations } = await loadLocalWeapon(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      { textureBudget: { maxPixels: 1024 ** 2, maxColorSize: 64, maxNormalSize: 64, maxDataSize: 64 } })
    const clips = Object.fromEntries(animations.map(clip => [clip.name, clip]))
    const flags = detectCs2Clips(clips)
    if (!flags?.death) return { skip: `${team}.glb is the un-animated rig` }
    const mixer = new THREE.AnimationMixer(scene)
    const rig = createCs2Rig(mixer, clips, flags)
    const meshes = []
    scene.traverse(object => { if (object.isSkinnedMesh && /thirdperson_body|thirdperson_default_gloves/.test(object.name)) meshes.push(object) })
    const bone = name => scene.getObjectByName(name)
    const vertex = new THREE.Vector3()
    // Vertices dominated by a physics-driven jiggle_* bone are never animated, so (like the lift analysis) they are left out.
    const live = new Map()
    const liveVertices = mesh => {
      if (!live.has(mesh)) {
        const { skinIndex, skinWeight } = mesh.geometry.attributes
        const ids = []
        for (let i = 0; i < skinIndex.count; i += 5) {
          let best = 0
          for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, best)) best = k
          if (!/^jiggle_/.test(mesh.skeleton.bones[skinIndex.getComponent(i, best)].name)) ids.push(i)
        }
        live.set(mesh, ids)
      }
      return live.get(mesh)
    }
    const lowest = () => {
      scene.updateMatrixWorld(true)
      let min = Infinity
      for (const mesh of meshes) {
        mesh.skeleton.update()
        for (const i of liveVertices(mesh)) min = Math.min(min, mesh.getVertexPosition(i, vertex).applyMatrix4(mesh.matrixWorld).y)
      }
      return min
    }
    const worldY = name => bone(name).getWorldPosition(new THREE.Vector3()).y
    return { rig, clips, mixer, lowest, worldY, flags, scene, bones: name => scene.getObjectByName(name) }
  } finally {
    globalThis.createImageBitmap = saved.bitmap
    if (saved.self === undefined) delete globalThis.self
  }
}

for (const team of ['ct', 't']) {
  test(`de_mirage ${team}.glb: a direct seek to a moving actor's death gives the same fall as drawing its last living frame`, async t => {
    const rig = await loadTeam(team)
    if (rig.skip) return t.skip(rig.skip)
    const actor = new THREE.Group()
    actor.add(rig.scene)
    const death = { x: -21, y: 0, z: -17, yaw: -2.38, zone: 'head', index: 0, bulletYaw: 0.75,
      anim: syntheticAnim({}, 3, 0, 0.8), elapsed: 1.15 }
    const alive = anim => poseCs2Alive(rig.rig, anim)
    const fall = drawnAtDeath => {
      const local = { model: rig.scene }
      rig.rig.invalidate()
      alive(death.anim)
      actor.rotation.y = death.yaw
      actor.position.set(death.x - 0.4, death.y - 0.13, death.z + 0.35)
      actor.updateMatrixWorld(true)
      actor.position.set(death.x, death.y, death.z)
      if (drawnAtDeath) actor.updateMatrixWorld(true)
      // Use an independent world to force a new capture, bypassing the per-death cache.
      poseRagdoll(local, death, {}, alive)
      return local.ragdoll.out
    }
    const continuous = fall(true), sought = fall(false)
    assert.ok(continuous.pelvis[1] < 0.35, 'the pelvis settles close to the floor')
    assert.deepEqual(sought.pelvis, continuous.pelvis)
    assert.deepEqual(sought.quats, continuous.quats)
  })

  test(`de_mirage ${team}.glb: the corpse ragdoll of the real rig stays on the floor, starts in the alive pose, rests and is scrub-safe`, async t => {
    const rig = await loadTeam(team)
    if (rig.skip) return t.skip(rig.skip)
    const floor = { solids: () => [{ x: 0, y: -0.005, z: 0, w: 100, h: 0.01, d: 100 }] } // the map's floors are paper-thin shells
    const alive = anim => poseCs2Alive(rig.rig, anim ?? syntheticAnim({}, 0, 0, 0))
    const base = { zone: 'body', crouched: false, index: 0, yaw: 0.4, bulletYaw: 0.4 + Math.PI, x: 0, y: 0, z: 0 }
    for (const [label, extra] of [['standing body', {}], ['standing head', { zone: 'head' }], ['leg', { zone: 'leg', index: 1 }], ['crouched', { crouched: true, anim: syntheticAnim({}, 0, 1, 0) }],
      ['running', { anim: syntheticAnim({}, 5.7, 0, 0.3) }], ['from behind', { bulletYaw: 0.4 }]]) {
      const local = { model: rig.scene, cs2: rig.rig, source: { animations: rig.clips } }
      rig.scene.rotation.y = 0.4
      const death = { ...base, anim: null, ...extra }
      const at = elapsed => { death.elapsed = elapsed; if (poseRagdoll(local, death, floor, alive)) rig.rig.invalidate(); return rig.lowest() }
      const start = at(0)
      const fingers = local.ragdoll.grip
      assert.ok(fingers.some(({ from, to }) => from.angleTo(to) > 0.1))
      at(0.25)
      for (const { bone, to } of fingers) near(bone.quaternion.angleTo(to), 0, 0.001)
      at(0)
      for (const { bone, from } of fingers) near(bone.quaternion.angleTo(from), 0, 0.001)
      assert.ok(Math.abs(start) < 0.05, `${label}: the fall starts on the floor (${start})`) // (a running stride has a foot off the ground)
      let worst = Infinity
      for (const seconds of [0.05, 0.1, 0.2, 0.35, 0.5, 0.75, 1, 1.5, 2, 2.5, 3.2]) worst = Math.min(worst, at(seconds))
      // The toe cap can dip into the floor while the body is being thrown; the settled corpse is checked separately.
      assert.ok(worst > -0.16, `${label}: a vertex is ${(-worst).toFixed(3)} m below the floor`)
      assert.ok(at(5) > -0.025, `${label}: the settled corpse is on the floor (${at(5)})`)
      // scrubbing: the same time gives the same pose however it is reached
      at(0.5)
      const pelvis = rig.worldY('pelvis'), head = rig.bones('head_0').getWorldQuaternion(new THREE.Quaternion()).toArray()
      at(2)
      at(0.5)
      near(rig.worldY('pelvis'), pelvis, 1e-6)
      assert.deepEqual(rig.bones('head_0').getWorldQuaternion(new THREE.Quaternion()).toArray(), head)
      // the living pose comes back when the actor lives again (the mixer must rewrite the bones the ragdoll wrote)
      rig.scene.rotation.y = 0
      poseCs2Alive(rig.rig, syntheticAnim({}, 0, 0, 0))
      near(rig.worldY('pelvis'), 0.982, 0.01)
    }
  })

  test(`de_mirage ${team}.glb: ground, air and ladder poses stay on the floor and at standing height`, async t => {
    const rig = await loadTeam(team)
    if (rig.skip) return t.skip(rig.skip)
    const anim = (over = {}) => ({ fwd: 0, left: 0, speed: 0, walk: false, crouch: 0, phase: 0, air: false, jumped: false, airTime: 0, height: 0,
      landAge: 99, riding: false, ladder: false, ladderPhase: 0, ladderAngle: 0, ladderBack: false, ...over })
    poseCs2Alive(rig.rig, anim())
    near(rig.worldY('pelvis'), 0.982, 0.01) // standing idle
    assert.ok(Math.abs(rig.lowest()) < 0.03, 'idle stands on the floor')
    poseCs2Alive(rig.rig, anim({ crouch: 1 }))
    near(rig.worldY('pelvis'), 0.707, 0.01) // crouch idle
    for (const [fwd, left] of [[5.7, 0], [0, 5.7], [-5.7, 0], [0, -5.7], [4, 4]]) {
      for (const phase of [0, 0.31, 0.77]) {
        poseCs2Alive(rig.rig, anim({ fwd, left, phase }))
        assert.ok(rig.lowest() > -0.06, `run ${fwd},${left} @${phase} sinks ${rig.lowest()}`)
        const pelvis = rig.worldY('pelvis')
        assert.ok(pelvis > 0.9 && pelvis < 1.08, `run pelvis ${pelvis}`)
      }
    }
    // The in-air reaching pose just above the ground and the tucked pose high up differ clearly.
    poseCs2Alive(rig.rig, anim({ air: true, jumped: true, airTime: 0.6, height: 0.1, fwd: 5.7 }))
    const reaching = rig.worldY('ankle_L')
    poseCs2Alive(rig.rig, anim({ air: true, jumped: true, airTime: 0.45, height: 1.4, fwd: 5.7 }))
    assert.ok(rig.worldY('ankle_L') - reaching > 0.15, 'feet are tucked up high in the air and reach down near the ground')
    poseCs2Alive(rig.rig, anim({ ladder: true, ladderPhase: 0.4, ladderAngle: 30 }))
    const pelvis = rig.worldY('pelvis')
    assert.ok(pelvis > 0.9 && pelvis < 1.08, `ladder pelvis ${pelvis}`)
  })
}

for (const team of ['ct', 't']) {
  test(`de_mirage ${team}.glb: the CS2 deploy layer moves the rifle up into the hold over the locomotion legs and hands back cleanly`, async t => {
    const rig = await loadTeam(team)
    if (rig.skip) return t.skip(rig.skip)
    const { drawClipNames, poseDraw } = await import('../src/actor-draw.mjs')
    const names = drawClipNames(rig.clips, 0, 'Rifle')
    if (!names) return t.skip(`${team}.glb has no draw clips yet`)
    assert.deepEqual(names, { stand: 'draw_ak', crouch: 'draw_crouch_ak' })
    const state = {}
    const at = (seconds, anim = syntheticAnim({}, 0, 0, 0)) => {
      poseCs2Alive(rig.rig, anim)
      if (poseDraw(state, rig.scene, rig.clips, names, seconds, anim.crouch) > 0) rig.rig.invalidate()
      rig.scene.updateMatrixWorld(true)
      const p = name => rig.bones(name).getWorldPosition(new THREE.Vector3())
      return { socket: p('ThirdPersonWeaponSocket'), ankle: p('ankle_L'), hand: p('hand_R') }
    }
    const idle = at(Infinity)
    const start = at(0), mid = at(0.5)
    const walking = syntheticAnim({}, 2.5, 0, 0.4)
    const walkIdle = at(Infinity, walking), walkDraw = at(0.3, walking)
    const back = at(Infinity)
    assert.ok(start.socket.distanceTo(idle.socket) > 0.1, 'the deploy starts away from the hold')
    assert.ok(walkDraw.ankle.distanceTo(walkIdle.ankle) < 1e-6, 'the legs keep the walk under the deploy')
    assert.ok(back.socket.distanceTo(idle.socket) < 1e-6, 'after the deploy the rig is back on the locomotion pose')
  })
}
