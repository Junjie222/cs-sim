import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import prepared from '../src/prepared-catalog.cjs';
import { gameFile } from './game-files.mjs';

// The radar pictures are the game's own: without them on this computer there is nothing to check.
const folder = gameFile('assets/scaleform/overviews');
const table = folder ? JSON.parse(await readFile(path.join(folder, 'overviews.json'), 'utf8')) : {};
const skip = !folder;
const size = async name => {
  const bytes = await readFile(path.join(folder, name));
  assert.equal(bytes.toString('latin1', 1, 4), 'PNG', name);
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
};

test('every radar row has its pictures, at the size its scale is written for', { skip }, async () => {
  for (const [code, row] of Object.entries(table)) {
    for (const key of ['posX', 'posY', 'scale']) assert.ok(Number.isFinite(row[key]), `${code} ${key}`);
    assert.ok(row.scale > 0);
    assert.deepEqual(await size(row.image ?? `${code}.png`), [512, 512], code);
    // A second level needs both its picture and the height it starts at.
    assert.equal(Boolean(row.lower), Number.isFinite(row.lowerMax), code);
    if (row.lower) assert.deepEqual(await size(row.lower), [512, 512], code);
  }
});

test('every Counter-Strike map has a radar, and only maps without one in the game are drawn from the map', { skip }, () => {
  const maps = prepared.standardMaps.filter(map => map.external && !map.solo);
  assert.ok(maps.length >= 21);
  for (const map of maps) assert.ok(table[map.code], map.code);
  assert.deepEqual(Object.keys(table).filter(code => table[code].generated).sort(), ['de_debris', 'de_eldorado', 'de_poseidon']);
});
