import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

// Package the real CS2 glove exports and install them into every installed
// de_* pack as optional source-teams/glove-<layer>.glb layers with a pinned
// { file, sha256 } sidecar. Mirrors tools/cs2/install-gloves.mjs:
//   * embeds each image URI as a PNG bufferView and removes the uri,
//   * sets buffers[0].byteLength to the packed BIN length,
//   * keeps BOTH the .worldmodel and .viewmodel scene nodes from the export:
//     the first-person binder picks /viewmodel/ parts while third-person
//     binding uses the /worldmodel/ skinned parts, on the same arms rig.
// Existing ct-hands.* and team rigs are never written here.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const force = args.includes('--force');
const mapsArg = args.find(arg => !arg.startsWith('--'));
const maps = path.resolve(mapsArg ?? path.join(os.homedir(), 'Documents', 'cs-sim', 'maps'));

const LAYERS = [
  { layer: 'slick', glove: 'glove_slick', source: 'build/glove-export-extra/glove_slick/agents/models/shared/arms/glove_slick/glove_slick.glb' },
  { layer: 'specialist', glove: 'glove_specialist', source: 'build/glove-export-extra/glove_specialist/agents/models/shared/arms/glove_specialist/glove_specialist.glb' },
  { layer: 'handwrap', glove: 'glove_handwrap', source: 'build/glove-export-extra/glove_handwrap/agents/models/shared/arms/glove_handwrap/glove_handwrap.glb' },
  { layer: 'motorcycle', glove: 'glove_motorcycle', source: 'build/glove-export-extra/glove_motorcycle/agents/models/shared/arms/glove_motorcycle/glove_motorcycle.glb' },
  { layer: 'bloodhound', glove: 'glove_bloodhound', source: 'build/glove-export-extra/glove_bloodhound/agents/models/shared/arms/glove_bloodhound/glove_bloodhound.glb' },
  { layer: 'brokenfang', glove: 'glove_brokenfang', source: 'build/glove-export-extra/glove_brokenfang/agents/models/shared/arms/glove_brokenfang/glove_brokenfang.glb' },
  { layer: 'sporty', glove: 'glove_sporty', source: 'build/counter-strike-export/glove-export/agents/models/shared/arms/glove_sporty/glove_sporty.glb' },
];
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function packGlove({ layer, glove, source }) {
  const sourcePath = path.join(repo, source);
  if (!fs.existsSync(sourcePath)) throw new Error(`${layer}: missing source GLB ${sourcePath}`);
  const bytes = fs.readFileSync(sourcePath);
  if (bytes.toString('ascii', 0, 4) !== 'glTF') throw new Error(`${layer}: not a GLB`);
  if (bytes.readUInt32LE(4) !== 2) throw new Error(`${layer}: expected glTF 2`);
  if (bytes.readUInt32LE(8) !== bytes.length) throw new Error(`${layer}: declared GLB length mismatch`);
  const end = 20 + bytes.readUInt32LE(12);
  if (bytes.toString('ascii', 16, 20) !== 'JSON') throw new Error(`${layer}: first chunk is not JSON`);
  if (bytes.toString('ascii', end + 4, end + 8) !== 'BIN\0') throw new Error(`${layer}: second chunk is not BIN`);
  if (end + 8 + bytes.readUInt32LE(end) !== bytes.length) throw new Error(`${layer}: trailing bytes after BIN chunk`);
  const doc = JSON.parse(bytes.toString('utf8', 20, end));
  const viewmodelMesh = `${glove}.viewmodel`;
  const worldMesh = `${glove}.worldmodel`;
  if (!doc.meshes.some(mesh => mesh.name === viewmodelMesh)) throw new Error(`${layer}: missing ${viewmodelMesh}`);
  if (!doc.meshes.some(mesh => mesh.name === worldMesh)) throw new Error(`${layer}: missing ${worldMesh}`);
  const expectedMaterials = [`${glove}_left`, `${glove}_right`, 'bare_arm_133'];
  for (const name of expectedMaterials) {
    if (!doc.materials.some(material => material.name === name)) throw new Error(`${layer}: missing material ${name}`);
  }
  const parts = [bytes.subarray(end + 8)];
  let size = parts[0].length;
  if (doc.buffers?.[0]?.byteLength !== size) throw new Error(`${layer}: BIN length and buffer byteLength disagree`);
  const images = [];
  for (const image of doc.images) {
    if (!image.uri) continue;
    if (!/^[\w.-]+\.png$/i.test(image.uri)) throw new Error(`${layer}: expected a local PNG, got ${image.uri}`);
    const png = fs.readFileSync(path.join(path.dirname(sourcePath), image.uri));
    if (!png.subarray(0, 8).equals(PNG_MAGIC)) throw new Error(`${layer}: ${image.uri} is not a PNG`);
    image.bufferView = doc.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: png.length }) - 1;
    delete image.uri;
    image.mimeType = 'image/png';
    const padding = (4 - png.length % 4) % 4;
    parts.push(png, Buffer.alloc(padding));
    size += png.length + padding;
    images.push({ uri: image.uri ?? image.name, name: image.name, bytes: png.length });
  }
  if (!images.length) throw new Error(`${layer}: no external PNG images to embed`);
  doc.buffers[0].byteLength = size;
  const sceneNames = doc.scenes[0].nodes.map(index => doc.nodes[index].name);
  if (!sceneNames.includes(viewmodelMesh) || !sceneNames.includes(worldMesh)) {
    throw new Error(`${layer}: exported scene must expose both ${worldMesh} and ${viewmodelMesh}`);
  }
  const json = Buffer.from(JSON.stringify(doc));
  const header = Buffer.alloc(20);
  const bin = Buffer.alloc(8);
  const length = (json.length + 3) & ~3;
  header.write('glTF'); header.writeUInt32LE(2, 4); header.writeUInt32LE(28 + length + size, 8);
  header.writeUInt32LE(length, 12); header.write('JSON', 16);
  bin.writeUInt32LE(size); bin.write('BIN', 4);
  const packed = Buffer.concat([header, json, Buffer.alloc(length - json.length, 32), bin, ...parts]);
  const sha256 = createHash('sha256').update(packed).digest('hex');
  return {
    layer, glove, source, sourceBytes: bytes.length, bytes: packed.length, sha256, packed,
    meshes: doc.meshes.map(mesh => mesh.name), materials: doc.materials.map(material => material.name),
    sceneNodes: doc.scenes[0].nodes.map(index => doc.nodes[index].name),
    joints: doc.skins[0].joints.length, images: images.length,
  };
}

if (!fs.existsSync(maps)) throw new Error(`Maps directory not found: ${maps}`);
const packedLayers = LAYERS.map(packGlove);
const packs = fs.readdirSync(maps, { withFileTypes: true })
  .filter(entry => entry.isDirectory() && /^(?:de|cs|ar|kz|csgo)_\w+$/.test(entry.name))
  .map(entry => entry.name)
  .filter(name => fs.existsSync(path.join(maps, name, 'source-teams/ct.glb')));
if (!packs.length) throw new Error(`No installed de_* packs with source-teams/ct.glb under ${maps}`);

let written = 0;
let unchanged = 0;
for (const pack of packs) {
  const root = path.join(maps, pack);
  for (const item of packedLayers) {
    const file = `source-teams/glove-${item.layer}.glb`;
    const sidecar = JSON.stringify({ file, sha256: item.sha256 });
    for (const [relative, data] of [[file, item.packed], [file.replace(/\.glb$/, '.json'), Buffer.from(sidecar)]]) {
      const target = path.join(root, relative);
      if (fs.existsSync(target)) {
        if (fs.readFileSync(target).equals(data)) { unchanged += 1; continue; }
        if (!force) throw new Error(`Refusing to overwrite a different existing file: ${target} (pass --force)`);
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      // Rename a new file into place: the old one may be shared with other packs through a hard link.
      fs.writeFileSync(`${target}.staging`, data);
      fs.renameSync(`${target}.staging`, target);
      written += 1;
    }
  }
  console.log(`${pack}: ${packedLayers.map(item => `${item.layer}=${item.sha256.slice(0, 12)}`).join(' ')}`);
}
console.log(`Packs: ${packs.length}. Files written: ${written}, already identical: ${unchanged}.`);
for (const item of packedLayers) {
  console.log(`${item.layer}: ${item.glove} ${item.sourceBytes} -> ${item.bytes} bytes sha256=${item.sha256} joints=${item.joints} images=${item.images} nodes=[${item.sceneNodes.join(', ')}] materials=[${item.materials.join(', ')}]`);
}
