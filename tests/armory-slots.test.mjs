import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readDirectorMap } from '../src/located-pack.cjs';

import prepared from '../src/prepared-catalog.cjs';

const project = ['projects', 'weapon-pack'];
const parts = [...project, '.local', 'preview', 'app'];

async function fixture(t) {
  const documents = await mkdtemp(path.join(os.tmpdir(), 'vsource-armory-slots-'));
  t.after(() => rm(documents, { recursive: true, force: true }));
  const root = path.join(documents, ...parts);
  await put(path.join(documents, 'Valorant-Source'), 'weapon-project.json', JSON.stringify({ project: project.join('/') }));
  return { documents, root };
}

async function put(root, relativePath, data = relativePath) {
  const filename = path.join(root, ...relativePath.split('/'));
  await mkdir(path.dirname(filename), { recursive: true });
  await writeFile(filename, data);
}

const hash = data => createHash('sha256').update(data).digest('hex');

test('loads every prepared CS2 roster, extra pistol and Mirage equipment armory slot without inventing higher slots', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_mirage');
  const scene = 'mirage armory slot fixture';
  const known = [...prepared.cs2Roster, ...prepared.extraPistols, ...prepared.mirageEquipment];
  // No prepared catalog defines slot 91: it is fully valid in every other way and must still be ignored.
  const invented = { slot: 91, name: 'Invented Weapon' };
  const entries = [...known, invented].map(({ slot, name }) => {
    const data = `armory model for slot ${slot}`;
    return { slot, name, file: `source-armory/slot-${slot}.glb`, sha256: hash(data), data };
  });

  await put(root, 'scene.glb', scene);
  for (const { file, data } of entries) await put(root, file, data);
  await put(root, 'map-manifest.json', JSON.stringify({
    schema: 'mvm-map-pack-1', name: 'Mirage', codename: 'de_mirage',
    scene: { file: 'scene.glb', sha256: hash(scene) },
    armory: entries.map(({ data, ...entry }) => entry),
  }));

  const loaded = (await readDirectorMap(documents, 'local-mirage'))
    .filter(record => Number.isInteger(record.weaponSlot))
    .map(({ weaponSlot, weaponName }) => [weaponSlot, weaponName])
    .sort((a, b) => a[0] - b[0]);
  const expected = known.map(({ slot, name }) => [slot, name]).sort((a, b) => a[0] - b[0]);

  assert.deepEqual(loaded, expected);
  assert.deepEqual(loaded.map(([slot]) => slot).filter(slot => slot > 73),
    prepared.cs2Roster.map(({ slot }) => slot).filter(slot => slot > 73));
  assert.ok(!loaded.some(([slot]) => slot === invented.slot));
});
