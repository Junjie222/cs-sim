// Packs the weapon models of slots.json into the files the app loads: source-armory/slot-<n>.glb.
//
//   node tools/cs2/base/pack-held-models.mjs --models <export> --out <stage> [--slots 0,1,43]
//
// <export> is the weapons/ folder of export-base.py. Every PNG a visible part uses goes into the GLB. A HeldModel node turns the weapon to the app's axes and puts its grip in the origin,
// and a gun gets a Muzzle node. A gun is exported with two bodies, one of them the older one: the app shows the newer body, except
// in the first-person model of a slot with "handBody": "legacy", whose source goes to first-person-source/slot-<n>.glb.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
// The app draws without these two; any other picture has to be there.
const OPTIONAL = new Set(['metallicRoughnessTexture', 'occlusionTexture']);
const { slots } = JSON.parse(readFileSync(new URL('./slots.json', import.meta.url), 'utf8'));

function readGlb(file) {
  const bytes = readFileSync(file);
  if (bytes.toString('ascii', 0, 4) !== 'glTF' || bytes.readUInt32LE(4) !== 2 ||
      bytes.readUInt32LE(8) !== bytes.length || bytes.toString('ascii', 16, 20) !== 'JSON') throw new Error(`${file} is not a GLB file.`);
  const jsonEnd = 20 + bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.toString('utf8', 20, jsonEnd));
  if (bytes.toString('ascii', jsonEnd + 4, jsonEnd + 8) !== 'BIN\0' || doc.buffers.length !== 1 || doc.buffers[0].uri ||
      jsonEnd + 8 + bytes.readUInt32LE(jsonEnd) !== bytes.length) throw new Error(`${file} does not hold exactly one binary buffer.`);
  return { doc, bin: bytes.subarray(jsonEnd + 8) };
}

function writeGlb(file, doc, parts, binLength) {
  const json = Buffer.from(JSON.stringify(doc));
  const jsonPad = Buffer.alloc((4 - json.length % 4) % 4, 0x20);
  const header = Buffer.alloc(20);
  header.write('glTF', 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(header.length + json.length + jsonPad.length + 8 + binLength, 8);
  header.writeUInt32LE(json.length + jsonPad.length, 12);
  header.write('JSON', 16);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binLength, 0);
  binHeader.write('BIN\0', 4);
  const out = openSync(file, 'w');
  try {
    for (const part of [header, json, jsonPad, binHeader, ...parts]) writeFileSync(out, part);
  } finally {
    closeSync(out);
  }
}

/** Calls visit(owner, key, value) for every texture reference below obj. */
function eachTexture(obj, visit) {
  if (!obj || typeof obj !== 'object') return;
  for (const [key, value] of Object.entries(obj)) {
    if (key.endsWith('Texture') && Number.isInteger(value?.index)) visit(obj, key, value);
    else eachTexture(value, visit);
  }
}

/** Takes the pictures out that no visible part uses, or that the export lacks and the app can do without. */
function dropImages(doc, missingImages, file) {
  const missingTextures = new Set(doc.textures.flatMap((texture, i) => missingImages.has(texture.source) ? [i] : []));
  const renumber = (rows, gone) => {
    const map = new Map();
    rows.forEach((_, index) => { if (!gone.has(index)) map.set(index, map.size); });
    return map;
  };
  const textureMap = renumber(doc.textures, missingTextures);
  for (const material of doc.materials) {
    eachTexture(material, (owner, key, value) => {
      if (!missingTextures.has(value.index)) { value.index = textureMap.get(value.index); return; }
      if (!OPTIONAL.has(key)) throw new Error(`${file}: the export lacks the picture of ${key} in ${material.name}. Export the model again with its materials.`);
      delete owner[key];
    });
  }
  const imageMap = renumber(doc.images, missingImages);
  doc.textures = doc.textures.filter((_, index) => !missingTextures.has(index));
  for (const texture of doc.textures) texture.source = imageMap.get(texture.source);
  doc.images = doc.images.filter((_, index) => !missingImages.has(index));
}

export function packHeldModel(source, target, { kind, grip, muzzle }, body = 'hd') {
  const { doc, bin } = readGlb(source);
  const folder = path.dirname(realpathSync(source));
  if (kind === 'gun') {
    for (const node of doc.nodes) {
      if (!node.name?.endsWith(body === 'legacy' ? '.body_hd' : '.body_legacy')) continue;
      delete node.mesh;
      delete node.skin;
    }
  }
  const active = new Set(doc.nodes.flatMap(node => node.mesh == null ? [] :
    doc.meshes[node.mesh].primitives.map(primitive => primitive.material)));
  const usedImages = new Set();
  doc.materials.forEach((material, index) => eachTexture(material, (owner, key, value) => {
    if (active.has(index)) usedImages.add(doc.textures[value.index].source);
    else delete owner[key];
  }));

  const scene = doc.scenes[doc.scene ?? 0];
  const children = [...scene.nodes];
  if (muzzle) {
    children.push(doc.nodes.length);
    doc.nodes.push({ name: 'Muzzle', translation: muzzle });
  }
  scene.nodes = [doc.nodes.length];
  doc.nodes.push({ name: 'HeldModel', rotation: [0, 1, 0, 0], translation: [grip[0], -grip[1], grip[2]], children });

  const missing = new Set(doc.images.flatMap((image, i) => (!usedImages.has(i) || image.uri && !image.uri.startsWith('data:') &&
    !existsSync(path.resolve(folder, decodeURIComponent(image.uri)))) ? [i] : []));
  if (missing.size) dropImages(doc, missing, source);

  const parts = [bin];
  const embedded = new Map();
  let binLength = bin.length;
  for (const image of doc.images) {
    if (!image.uri || image.uri.startsWith('data:')) continue;
    const file = realpathSync(path.resolve(folder, decodeURIComponent(image.uri)));
    const relative = path.relative(folder, file);
    if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) throw new Error(`${source}: the picture ${image.uri} lies outside the export.`);
    if (!embedded.has(file)) {
      const data = readFileSync(file);
      if (!data.subarray(0, 8).equals(PNG)) throw new Error(`${source}: the picture ${image.uri} is not a PNG file.`);
      const pad = Buffer.alloc((4 - data.length % 4) % 4);
      embedded.set(file, doc.bufferViews.length);
      doc.bufferViews.push({ buffer: 0, byteOffset: binLength, byteLength: data.length });
      parts.push(data, pad);
      binLength += data.length + pad.length;
    }
    image.bufferView = embedded.get(file);
    image.mimeType = 'image/png';
    delete image.uri;
  }
  doc.buffers[0].byteLength = binLength;
  writeGlb(target, doc, parts, binLength);
  return embedded.size;
}

function main() {
  const { values } = parseArgs({ options: { models: { type: 'string' }, out: { type: 'string' }, slots: { type: 'string' }, help: { type: 'boolean', short: 'h' } } });
  if (values.help || !values.models || !values.out) {
    console.log('Usage: node tools/cs2/base/pack-held-models.mjs --models <export> --out <stage> [--slots 0,1,43]\n\n' +
      '  --models  the weapons/ folder of export-base.py; it holds weapons/models/\n' +
      '  --out     work folder; the files go to <out>/source-armory/slot-<n>.glb\n' +
      '  --slots   only these slots (default: all of slots.json)');
    process.exitCode = values.help ? 0 : 2;
    return;
  }
  const wanted = values.slots ? new Set(values.slots.split(',').map(Number)) : null;
  const rows = slots.filter(row => !wanted || wanted.has(row.slot));
  if (!rows.length || wanted && rows.length !== wanted.size) throw new Error(`Unknown slot in --slots ${values.slots}`);
  const absent = rows.filter(row => !existsSync(path.join(values.models, row.model)));
  if (absent.length) throw new Error(`Missing in ${values.models}:\n  ${absent.map(row => row.model).join('\n  ')}`);
  const folder = path.join(values.out, 'source-armory');
  mkdirSync(folder, { recursive: true });
  for (const row of rows) {
    const source = path.join(values.models, row.model);
    const pictures = packHeldModel(source, path.join(folder, `slot-${row.slot}.glb`), row);
    if (row.handBody) {
      const hands = path.join(values.out, 'first-person-source');
      mkdirSync(hands, { recursive: true });
      packHeldModel(source, path.join(hands, `slot-${row.slot}.glb`), row, row.handBody);
    }
    console.log(`slot ${row.slot} ${row.name}: ${pictures} pictures`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
