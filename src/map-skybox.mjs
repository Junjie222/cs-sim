// The scenery behind a CS2 map: hills, houses and towers the game keeps in a small map of its own (source-skybox/, from
// tools/cs2/pack-source-skybox.py). It is drawn like the map's own surfaces, scaled up to where it seems to stand, before
// everything else: first the sky panorama, then the scenery with a depth range of its own, then the depth is cleared and
// the map covers it. Nothing collides with it, and it casts no shadow.
import * as THREE from 'three'
import { BAKED_LIGHT_GLSL, CS_SUN_SHADOW_TAP_SHIFT, hasValidLightmapUv, loadEmbeddedGlb } from './local-scene.mjs'
import { CS_FOG, worldFogValues } from './map-fog.mjs'
import { openWorld } from './map-world.mjs'

export const SKYBOX_SCHEMA = 'strafe-cs-source-skybox-1'
const UNIT = 0.0254
const NEAR = 2, FAR = 60000
const SKY_ORDER = -1000
// It is seen from a sixteenth of its size, so textures a step below the map's do.
const SKY_DETAIL = { ultra: 'high', high: 'medium' }

const point = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)

export function validateSkybox(json, mapCode, sceneSha256) {
  if (json?.schema !== SKYBOX_SCHEMA || json.map !== mapCode || json.scene !== sceneSha256) throw new Error('The 3D sky was made for another map or scene.')
  if (typeof json.prefab !== 'string' || !/^[a-f\d]{64}$/.test(json.glb?.sha256 ?? '') || !point(json.origin) || !point(json.reference) || !(Number.isFinite(json.scale) && json.scale > 0 && json.scale <= 1024)) throw new Error('The 3D sky is not valid.')
  return { prefab: json.prefab, sha256: json.glb.sha256, fog: json.fog, place: { origin: json.origin, scale: json.scale, reference: json.reference } }
}

/** Where a sky's scene goes: the model's position in the map's metres (glTF's x, y, z are Source's y, z, x). */
export function skyboxPosition({ origin, scale, reference }) {
  const at = origin.map((value, i) => (reference[i] - value * scale) * UNIT)
  return [at[1], at[2], at[0]]
}

/** The camera's projection with the depth range of the scenery; jitter, zoom and lens shifts carry over. */
export function skyboxProjection(target, { elements }) {
  target.elements.splice(0, 16, ...elements)
  target.elements[10] = -(FAR + NEAR) / (FAR - NEAR)
  target.elements[14] = -2 * FAR * NEAR / (FAR - NEAR)
  return target
}

/**
 * Read and place the 3D sky of a map. `files` are its pack records (worldLayerFiles().skyboxFiles). Returns undefined
 * when there is nothing to draw; the map then keeps its panorama alone.
 */
export async function openSkybox(files, { renderer, mapCode, sceneSha256, detail }) {
  const row = validateSkybox(JSON.parse(await files.descriptor.text()), mapCode, sceneSha256)
  const world = files.scene && files.worldLightFiles && await openWorld({ files: files.worldFiles, light: files.worldLightFiles },
    { renderer, mapCode: row.prefab, sceneSha256: row.sha256, detail: SKY_DETAIL[detail] ?? detail, place: row.place })
  if (!world) return undefined
  try {
    const { scene: model } = await loadEmbeddedGlb(files.scene.rawBytes ?? await files.scene.arrayBuffer(), { textureBudget: {}, world })
    // Its light only comes as the native layer.
    if (!world.active || !world.nativeLight) { world.dispose(); return undefined }
    model.scale.setScalar(row.place.scale)
    model.position.fromArray(skyboxPosition(row.place))
    model.updateMatrixWorld(true)
    model.traverse(node => {
      if (node.isMesh && world.covers(node)) world.light(node, hasValidLightmapUv(node.geometry, 'uv1') ? 'uv1' : undefined)
    })
    return {
      ready: world.ready, dispose: world.dispose,
      /** Put the scenery into a built map's scene. `ambient` is the look's tint on the map's probe light. */
      addTo(scene, ambient) {
        const projection = new THREE.Matrix4(), own = row.fog && worldFogValues({ gradientFog: [row.fog] })
        // A sky with a fog of its own takes that in place of the map's; the cubemap fog is always the map's.
        const fog = own && scene.userData.csFog ? Float32Array.from(scene.userData.csFog) : null
        if (fog) { fog[1] = own[1]; fog.set(own.subarray(4, 16), 4) }
        const batches = world.build(model, { glsl: BAKED_LIGHT_GLSL, baked: { sunShadow: {} }, relight: { value: 0 }, tapShift: CS_SUN_SHADOW_TAP_SHIFT, ambient },
          { worldSkyProjection: { value: projection }, csFog: { value: fog ?? CS_FOG } })
        const { group } = batches, last = group.children.at(-1)
        // The editor hides the map's sky under this name when it puts up one of its own.
        group.name = 'Daylight sky'
        for (const mesh of group.children) {
          mesh.renderOrder = mesh === last ? SKY_ORDER + 1 : SKY_ORDER
          const begin = mesh.onBeforeRender, rest = mesh.onAfterRender
          mesh.onBeforeRender = (...args) => {
            skyboxProjection(projection, args[2].projectionMatrix)
            // The fog's switch stays the map's.
            if (fog) fog[0] = CS_FOG[0]
            begin(...args)
          }
          if (mesh === last) mesh.onAfterRender = (...args) => { rest(...args); if (args[4] === mesh.material) args[0].clearDepth() }
        }
        // The panorama is drawn last on other maps, where the world has not covered it; here the scenery stands before it.
        scene.traverse(node => { if (node.isMesh && node.name === 'Daylight sky') node.renderOrder = SKY_ORDER - 1 })
        scene.add(group)
        return group
      },
    }
  } catch (error) {
    world.dispose()
    throw error
  }
}
