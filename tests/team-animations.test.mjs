import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

// The installed CS2 team rigs (tools/cs2/build-team-animations.py + install-team-animations.py) carry the native CS2 third-person
// clips next to the three original ones. The pack is user data, not part of the repo, so every test skips when it is absent
// (or still holds the un-animated rig) and the expectations below are the clip contract written out by hand.

const maps = process.env.STRAFE_MAPS_DIR || path.join(os.homedir(), 'Documents', 'cs-sim', 'maps')
const teamsDir = path.join(maps, 'de_mirage', 'source-teams')
const manifestFile = path.join(maps, 'de_mirage', 'map-manifest.json')
const DIRECTIONS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']
const AIR = ['stand', 'n', 'e', 's', 'w']
const LADDER = ['', '_neg135', '_neg90', '_neg45', '_45', '_90', '_135']
const DEATHS = { chest_a: 2.5, chest_b: 1.467, gut_a: 2.367, gut_b: 3.0, rknee_a: 1.5, rknee_b: 1.3, rshoulder: 3.0, lowviolence: 3.2 }
const LEGACY = { death: 'death_chest_b', deathHead: 'death_chest_a', deathHeadAlt: 'death_rshoulder', deathLeg: 'death_rknee_a' }
// The CS2 world-model deploys (animation/anims/world/<class>/<weapon>/draw_<weapon>.vnmclip): weapon -> seconds. Every weapon has a
// draw_crouch_<weapon> twin of the same length; Valve named two of them differently (MP9: draw__crouch_mp9, USP-S: draw_crouch_pistol).
const DRAWS = {
  c4: 1, grenade: 1, molotov: 1, knife: 1, default_ct: 1, default_t: 1, bayonet: 1, bowie: 1.1, butterfly: 1, canis: 1, cord: 1, css: 1,
  falchion: 1, flip: 1, gut: 1, karambit: 1, kukri: 1, m9: 1, navaja: 1, outdoor: 2.267, push: 1, skeleton: 1, stiletto: 1, tactical: 1,
  talon: 1, ursus: 1, cz75a: 1.833, deagle: 1, elite: 1, fiveseven: 1, glock: 1, hkp: 1, p250: 1, revolver: 1, taser: 1, tec9: 1, usp: 1,
  ak: 1, aug: 1.167, awp: 1.267, bizon: 1.1, famas: 1, g3sg1: 1, galilar: 1.1, m249: 1.1, m4a1s: 1.133, m4a4: 1.133, mac10: 1, mag7: 1,
  mp5sd: 1, mp7: 1, mp9: 1.1, negev: 1.1, nova: 1, p90: 1, sawedoff: 1, scar20: 1, sg556: 1, ssg08: 1, ump45: 1, xm1014: 1,
}
// Deploys are upper-body layers: they never key these (the legs keep the locomotion under them), but for the pelvis turn the deploy
// was made on, which the app only reads (actor-draw.mjs).
const LOWER_BODY = /^(pelvis|leg_|ankle_|ball_)/

/** name -> { duration seconds, loop } for every clip the rigs must carry. */
function expectedClips() {
  const clips = new Map([['idle', { duration: 0.73, loop: null }], ['run', { duration: 0.733, loop: null }], ['crouch', { duration: 0.73, loop: null }]])
  for (const d of DIRECTIONS) {
    clips.set(`run_${d}`, { duration: 0.733, loop: true })
    clips.set(`walk_${d}`, { duration: 1.0, loop: true })
    clips.set(`crouch_${d}`, { duration: 0.8, loop: true })
  }
  for (const a of AIR) {
    for (const prefix of ['jump', 'inair']) {
      clips.set(`${prefix}_${a}`, { duration: 0.333, loop: false })
      clips.set(`${prefix}_crouch_${a}`, { duration: 0.4, loop: false })
    }
  }
  for (const side of ['facing', 'back']) for (const kind of ['fast', 'crouch']) for (const suffix of LADDER) {
    clips.set(`ladder_${side}_${kind}${suffix}`, { duration: 1.6, loop: true })
  }
  // The CS2 knife and pistol stances (animation/anims/world/{knife/_default_knife,pistol/...}): the same moves as the rifle stance,
  // named knife_<clip> and pistol_<clip>.
  const moves = [...clips].filter(([name]) => /^(run|walk|crouch|jump|inair|ladder)_/.test(name))
  for (const [stance, duration] of [['knife', 0.167], ['pistol', 0.033]]) {
    for (const [name, row] of moves) clips.set(`${stance}_${name}`, row)
    clips.set(`${stance}_idle`, { duration, loop: true })
    clips.set(`${stance}_crouch`, { duration, loop: true })
  }
  for (const [name, duration] of Object.entries(DEATHS)) clips.set(`death_${name}`, { duration, loop: false })
  for (const name of ['body', 'head', 'crouch_body', 'crouch_head']) clips.set(`death_poses_${name}`, { duration: 0.3, loop: false })
  for (const [name, target] of Object.entries(LEGACY)) clips.set(name, { duration: clips.get(target).duration, loop: false })
  for (const [weapon, duration] of Object.entries(DRAWS)) {
    clips.set(`draw_${weapon}`, { duration, loop: false })
    clips.set({ mp9: 'draw__crouch_mp9', usp: 'draw_crouch_pistol' }[weapon] ?? `draw_crouch_${weapon}`, { duration, loop: false })
    // How each weapon is held, added on top of its stance. `knife` is only a deploy: every knife has a hold of its own.
    if (weapon !== 'knife') for (const kind of ['hold', 'hold_crouch']) clips.set(`${kind}_${weapon}`, { duration: 0.033, loop: false })
  }
  return clips
}

async function readGlb(file) {
  const raw = await readFile(file)
  assert.equal(raw.toString('latin1', 0, 4), 'glTF')
  assert.equal(raw.readUInt32LE(8), raw.length)
  const jsonLength = raw.readUInt32LE(12)
  const doc = JSON.parse(raw.toString('utf8', 20, 20 + jsonLength))
  const binStart = 20 + jsonLength + 8
  return { raw, doc, bin: raw.subarray(binStart, binStart + raw.readUInt32LE(20 + jsonLength)) }
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const clipEnd = (doc, animation) => Math.max(...animation.samplers.map(sampler => doc.accessors[sampler.input].max[0]))

async function installedRig(team) {
  const file = path.join(teamsDir, `${team}.glb`)
  if (!existsSync(file)) return { skip: `${file} is not installed` }
  const rig = await readGlb(file)
  const names = (rig.doc.animations ?? []).map(animation => animation.name)
  if (names.length <= 3) return { skip: `${team}.glb is the un-animated rig (animations: ${names.join(', ')})` }
  return { ...rig, file }
}

for (const team of ['ct', 't']) {
  test(`de_mirage ${team}.glb carries exactly the CS2 clip contract with its durations`, async t => {
    const rig = await installedRig(team)
    if (rig.skip) return t.skip(rig.skip)
    const expected = expectedClips()
    const animations = rig.doc.animations
    const names = animations.map(animation => animation.name)
    assert.equal(new Set(names).size, names.length, 'duplicate clip names')
    assert.deepEqual([...names].sort(), [...expected.keys()].sort())
    for (const animation of animations) {
      const want = expected.get(animation.name)
      assert.ok(Math.abs(clipEnd(rig.doc, animation) - want.duration) < 0.004, `${animation.name}: ${clipEnd(rig.doc, animation)} s, expected ${want.duration} s`)
      if (want.loop !== null) assert.equal(animation.extras?.cs2?.loop, want.loop, `${animation.name} loop flag`)
    }
  })

  test(`de_mirage ${team}.glb: every new clip keys the same 65 bones and every channel binds to a uniquely named node`, async t => {
    const rig = await installedRig(team)
    if (rig.skip) return t.skip(rig.skip)
    const { doc } = rig
    const nodeNames = doc.nodes.map(node => node.name)
    const counts = new Map()
    for (const name of nodeNames) if (name) counts.set(name, (counts.get(name) ?? 0) + 1)
    const reference = new Set()
    for (const animation of doc.animations) {
      assert.equal(animation.channels.length, animation.samplers.length, animation.name)
      const targets = new Set()
      for (const channel of animation.channels) {
        const name = nodeNames[channel.target.node]
        assert.ok(name, `${animation.name}: channel targets an unnamed or missing node`)
        assert.equal(counts.get(name), 1, `${animation.name}: node name ${name} is not unique, Three would bind the wrong node`)
        targets.add(`${name}.${channel.target.path}`)
      }
      assert.equal(targets.size, animation.channels.length, `${animation.name}: duplicate channel targets`)
      if (['idle', 'run', 'crouch'].includes(animation.name)) continue
      if (animation.extras?.cs2?.group === 'draw') {
        const bones = new Set([...targets].map(target => target.slice(0, target.lastIndexOf('.'))))
        for (const bone of bones) assert.ok(bone === 'pelvis' || !LOWER_BODY.test(bone), `${animation.name}: the deploy layer keys the lower-body bone ${bone}`)
        assert.ok(targets.has('pelvis.rotation') && !targets.has('pelvis.translation'), `${animation.name}: only the turn of the pelvis is its reference`)
        for (const bone of ['spine_3', 'arm_upper_R', 'hand_L', 'ThirdPersonWeaponSocket']) assert.ok(bones.has(bone), `${animation.name}: ${bone} is not keyed`)
        continue
      }
      if (animation.extras?.cs2?.group === 'hold') {
        for (const target of targets) assert.ok(!LOWER_BODY.test(target), `${animation.name}: the hold keys ${target}`)
        assert.equal(animation.extras.cs2.additive, true, animation.name)
        assert.equal(Boolean(animation.extras.cs2.pieces), ['hold_elite', 'hold_push'].includes(animation.name), `${animation.name}: pieces`)
        continue
      }
      assert.equal(animation.channels.length, 130, `${animation.name}: 65 bones x translation + rotation`)
      if (!reference.size) targets.forEach(target => reference.add(target))
      assert.deepEqual([...targets].sort(), [...reference].sort(), `${animation.name}: keys a different bone set`)
    }
    for (const bone of ['pelvis', 'spine_3', 'head_0', 'ThirdPersonWeaponSocket', 'ankle_L', 'ankle_R', 'wpnHand_R', 'wpnHand_L']) assert.ok(reference.has(`${bone}.translation`) || reference.has(`${bone}.rotation`), `${bone} is not animated`)
    assert.ok(!reference.has('root_motion.translation'), 'root_motion must not be keyed')
  })

  test(`de_mirage ${team}.glb: aliases share their accessors and the original three clips are untouched`, async t => {
    const rig = await installedRig(team)
    if (rig.skip) return t.skip(rig.skip)
    const byName = new Map(rig.doc.animations.map(animation => [animation.name, animation]))
    const data = animation => JSON.stringify(animation.samplers.map(sampler => [sampler.input, sampler.output]))
    for (const a of AIR) for (const prefix of ['', 'knife_', 'pistol_']) {
      assert.equal(data(byName.get(`${prefix}inair_${a}`)), data(byName.get(`${prefix}jump_${a}`)), `${prefix}inair_${a} must be the ${prefix}jump_${a} data`)
      assert.equal(data(byName.get(`${prefix}inair_crouch_${a}`)), data(byName.get(`${prefix}jump_crouch_${a}`)))
    }
    for (const [name, target] of Object.entries(LEGACY)) assert.equal(data(byName.get(name)), data(byName.get(target)), `${name} must alias ${target}`)

    const backupFile = path.join(teamsDir, `${team}.before-animations.glb`)
    if (!existsSync(backupFile)) return
    const backup = await readGlb(backupFile)
    // Added to them since: where the hands sit on the weapon (two bones under its socket, standing still in idle and crouch).
    for (const [i, old] of backup.doc.animations.entries()) {
      const now = rig.doc.animations[i]
      for (const key of ['channels', 'samplers']) assert.deepEqual(now[key].slice(0, old[key].length), old[key], `${old.name} ${key} changed`)
      const added = now.channels.slice(old.channels.length).map(channel => rig.doc.nodes[channel.target.node].name)
      assert.deepEqual([...new Set(added)].sort(), old.name === 'run' ? [] : ['wpnHand_L', 'wpnHand_R'], old.name)
    }
    const { nodes } = backup.doc, socket = nodes.findIndex(node => node.name === 'ThirdPersonWeaponSocket')
    assert.deepEqual(rig.doc.nodes.slice(nodes.length).map(node => node.name).sort(), ['wpnHand_L', 'wpnHand_R'])
    assert.deepEqual(rig.doc.nodes[socket].children, [...nodes[socket].children ?? [], nodes.length, nodes.length + 1])
    assert.deepEqual(rig.doc.nodes.slice(0, nodes.length).map((node, i) => (i === socket ? { ...node, children: nodes[i].children } : node)), nodes)
    assert.deepEqual(rig.doc.accessors.slice(0, backup.doc.accessors.length), backup.doc.accessors)
    assert.deepEqual(rig.doc.bufferViews.slice(0, backup.doc.bufferViews.length), backup.doc.bufferViews)
    assert.ok(Buffer.compare(rig.bin.subarray(0, backup.bin.length), backup.bin) === 0, 'the original binary data must be byte-identical')
    for (const key of Object.keys(backup.doc)) {
      if (!['animations', 'accessors', 'bufferViews', 'buffers', 'nodes'].includes(key)) assert.deepEqual(rig.doc[key], backup.doc[key], `doc.${key} changed`)
    }
  })

  test(`de_mirage ${team}.glb stays inside the app's size gates and the manifest pins the installed bytes`, async t => {
    const rig = await installedRig(team)
    if (rig.skip) return t.skip(rig.skip)
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 }
    const elements = rig.doc.accessors.reduce((sum, accessor) => sum + accessor.count * width[accessor.type], 0)
    assert.ok(rig.raw.length <= 64 * 1024 ** 2, `${rig.raw.length} bytes`)       // MAX_LOCAL_WEAPON_GLB_BYTES
    assert.ok(elements <= 8_000_000, `${elements} accessor elements`)            // MAX_WEAPON_ACCESSOR_ELEMENTS
    for (const key of ['accessors', 'bufferViews', 'nodes', 'animations']) assert.ok(rig.doc[key].length <= 50_000, key)   // MAX_GLTF_DEFINITIONS
    assert.ok(!rig.doc.buffers[0].uri, 'the buffer must stay embedded')
    const manifest = JSON.parse((await readFile(manifestFile, 'utf8')).replace(/^\uFEFF/, ''))
    assert.equal(manifest.teamModels[team].file, `source-teams/${team}.glb`)
    assert.equal(manifest.teamModels[team].sha256, sha256(rig.raw), 'map-manifest.json must pin the installed rig (a mismatch silently drops the team model)')
  })
}

test('de_mirage ct.glb loads through the app loader and exposes every clip by name', async t => {
  const rig = await installedRig('ct')
  if (rig.skip) return t.skip(rig.skip)
  // loadLocalWeapon decodes the embedded textures with createImageBitmap, which Node lacks: stub the decode, keep the real parser
  const saved = { self: globalThis.self, createImageBitmap: globalThis.createImageBitmap }
  globalThis.self = globalThis
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} })
  try {
    const { loadLocalWeapon } = await import('../src/local-weapon.mjs')
    const { scene, animations } = await loadLocalWeapon(
      rig.raw.buffer.slice(rig.raw.byteOffset, rig.raw.byteOffset + rig.raw.byteLength),
      { textureBudget: { maxPixels: 10 * 1024 ** 2, maxColorSize: 1024, maxNormalSize: 512, maxDataSize: 512 } },
    )
    // the same keyed object src/app.mjs builds for course.teamModels
    const keyed = Object.fromEntries(animations.map(clip => [clip.name, clip]))
    const expected = expectedClips()
    assert.deepEqual(Object.keys(keyed).sort(), [...expected.keys()].sort())
    for (const [name, want] of expected) assert.ok(Math.abs(keyed[name].duration - want.duration) < 0.004, `${name}: ${keyed[name].duration}`)
    const nodes = new Set()
    scene.traverse(node => node.name && nodes.add(node.name))
    for (const clip of animations) for (const track of clip.tracks) assert.ok(nodes.has(track.name.slice(0, track.name.indexOf('.'))), `${clip.name}: ${track.name} has no node`)
  } finally {
    globalThis.self = saved.self
    globalThis.createImageBitmap = saved.createImageBitmap
    if (saved.self === undefined) delete globalThis.self
    if (saved.createImageBitmap === undefined) delete globalThis.createImageBitmap
  }
})
