import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// Package a locally supplied first-person glove and its own textures. Keep
// optional layers separate so installing gloves never rewrites map manifests.
const [source, maps] = process.argv.slice(2);
if (!source || !maps) throw Error('Usage: node tools/cs2/install-gloves.mjs <glove_hardknuckle.glb> <maps directory, or one folder with source-teams/>');
const bytes = fs.readFileSync(source);
const end = 20 + bytes.readUInt32LE(12);
const doc = JSON.parse(bytes.toString('utf8', 20, end));
if (!doc.meshes.some(m => m.name === 'glove_hardknuckle.viewmodel')) throw Error('Missing CT viewmodel');
const parts = [bytes.subarray(end + 8)];
let size = parts[0].length;
for (const image of doc.images) {
  if (!image.uri) continue;
  if (!/^[\w.-]+\.png$/i.test(image.uri)) throw Error('Expected a local PNG');
  const data = fs.readFileSync(path.join(path.dirname(source), image.uri));
  image.bufferView = doc.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: data.length }) - 1;
  delete image.uri;
  image.mimeType = 'image/png';
  const padding = (4 - data.length % 4) % 4;
  parts.push(data, Buffer.alloc(padding));
  size += data.length + padding;
}
doc.buffers[0].byteLength = size;
doc.scenes[0].nodes = doc.scenes[0].nodes.filter(i => !doc.nodes[i].name.endsWith('.worldmodel'));
const json = Buffer.from(JSON.stringify(doc));
const header = Buffer.alloc(20);
const bin = Buffer.alloc(8);
const length = (json.length + 3) & ~3;
header.write('glTF'); header.writeUInt32LE(2, 4); header.writeUInt32LE(28 + length + size, 8);
header.writeUInt32LE(length, 12); header.write('JSON', 16);
bin.writeUInt32LE(size); bin.write('BIN', 4);
const packed = Buffer.concat([header, json, Buffer.alloc(length - json.length, 32), bin, ...parts]);
const file = 'source-teams/ct-hands.glb';
const sha256 = createHash('sha256').update(packed).digest('hex');
const packs = fs.existsSync(path.join(maps, 'source-teams')) ? ['.'] : fs.readdirSync(maps).filter(name => /^de_\w+$/.test(name));
for (const dir of packs) {
  const root = path.join(maps, dir);
  if (!fs.existsSync(path.join(root, 'source-teams/ct.glb'))) continue;
  for (const [name, data] of [[file, packed], ['source-teams/ct-hands.json', Buffer.from(JSON.stringify({ file, sha256 }))]]) {
    const target = path.join(root, name);
    if (fs.existsSync(target) && fs.readFileSync(target).equals(data)) continue;
    fs.writeFileSync(target, data, { flag: 'wx' });
  }
  console.log(dir, packed.length);
}
