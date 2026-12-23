import assert from 'node:assert/strict';
import test from 'node:test';
import { createAssetLedger } from '../src/asset-ledger.mjs';

function ledgerWith(sizes, options) {
  const ledger = createAssetLedger(options);
  const released = [];
  for (const [key, bytes] of Object.entries(sizes)) ledger.add(key, { name: key }, { bytes, dispose: asset => released.push(asset.name) });
  return { ledger, released };
}

test('an entry in use is never released, and its references are the owners naming it', () => {
  const { ledger, released } = ledgerWith({ ak: 60, awp: 60, knife: 10 }, { budgetBytes: 50 });
  ledger.hold('map:mirage', ['ak', 'knife', 'knife']);
  ledger.hold('loadout', ['ak']);
  assert.deepEqual(['ak', 'knife', 'awp'].map(ledger.references), [2, 1, 0]);
  assert.deepEqual(ledger.trim(), ['awp'], 'only the spare goes, though the rest is still over the budget');
  assert.equal(ledger.evict('ak'), false);
  ledger.drop('map:mirage');
  assert.equal(ledger.references('ak'), 1);
  assert.deepEqual(ledger.trim(), ['knife']);
  ledger.hold('loadout', []);
  assert.deepEqual(ledger.trim(), ['ak']);
  assert.deepEqual(released, ['awp', 'knife', 'ak'], 'each one is released once');
});

test('spares stay while they fit and go in least recently used order when they do not', () => {
  const { ledger, released } = ledgerWith({ a: 10, b: 10, c: 10, d: 10 }, { budgetBytes: 40 });
  assert.deepEqual(ledger.trim(), []);
  ledger.get('a');
  ledger.hold('loadout', ['b']);
  ledger.hold('loadout', []);
  assert.deepEqual(ledger.trim(25), ['c', 'd']);
  assert.ok(ledger.has('a') && ledger.has('b'));
  assert.equal(ledger.peek('a').name, 'a');
  assert.deepEqual(released, ['c', 'd']);
});

test('bytes the entries share are measured again after every release', () => {
  let shared = 30;
  const ledger = createAssetLedger({ budgetBytes: 25, sharedBytes: () => shared });
  for (const key of ['first', 'second', 'third']) ledger.add(key, { key }, { bytes: 1, dispose: () => { if (key === 'second') shared = 0; } });
  assert.deepEqual(ledger.trim(), ['first', 'second'], 'the third stays once the shared bytes are gone');
});

test('a key held before its model arrives keeps it, and two callers share one read', async () => {
  const ledger = createAssetLedger({ budgetBytes: 0 });
  ledger.hold('map:nuke', ['team:ct']);
  let reads = 0;
  const read = async () => { reads++; return { asset: { rig: true }, bytes: 5 }; };
  const [a, b] = await Promise.all([ledger.load('team:ct', read), ledger.load('team:ct', read)]);
  assert.equal(a, b);
  assert.equal(reads, 1);
  assert.deepEqual(ledger.trim(), []);
  assert.equal(await ledger.load('team:ct', read), a);
  assert.equal(reads, 1);
});

test('a failed or empty read leaves nothing behind, so the next one tries again', async () => {
  const ledger = createAssetLedger();
  await assert.rejects(ledger.load('awp', async () => { throw new Error('gone'); }), /gone/);
  assert.equal(await ledger.load('awp', async () => null), null);
  assert.equal(ledger.has('awp') || ledger.isLoading('awp'), false);
  assert.ok(await ledger.load('awp', async () => ({ asset: {} })));
});

test('releasing everything unused spares what is held, and one failing release does not stop the others', t => {
  t.mock.method(console, 'warn', () => {});
  const ledger = createAssetLedger();
  const released = [];
  ledger.add('broken', {}, { dispose: () => { throw new Error('lost'); } });
  ledger.add('empty', {}, { bytes: 0, dispose: () => released.push('empty') });
  ledger.add('held', {}, { bytes: 9, dispose: () => released.push('held') });
  ledger.hold('map:train', ['held']);
  assert.deepEqual(ledger.releaseUnused(), ['broken', 'empty']);
  assert.deepEqual(released, ['empty']);
  assert.throws(() => ledger.add('held', {}), /already/);
  assert.deepEqual(ledger.stats().entries, [{ key: 'held', bytes: 9, references: 1 }]);
});
