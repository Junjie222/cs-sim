import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import updates from '../src/app-updates.cjs';

const name = 'cs-sim-0.31.10-Windows-x64.exe';
const bytes = Buffer.from('test update');
const asset = {
  name, state: 'uploaded', size: bytes.length,
  browser_download_url: 'https://github.com/Junjie222/cs-sim/releases/download/v0.31.10/' + name,
  digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
};
const data = { tag_name: 'v0.31.10', assets: [asset] };
const offer = updates.releaseFor('0.31.9', data);

test('offers only newer stable Windows releases and compares numbers, not strings', () => {
  assert.equal(offer.version, '0.31.10');
  for (const current of ['0.31.10', '0.32.0', '1.0.0', '0.31.9-beta']) assert.equal(updates.releaseFor(current, data), null);
  for (const change of [{ draft: true }, { prerelease: true }, { tag_name: 'v0.31.10-rc' }])
    assert.equal(updates.releaseFor('0.31.9', { ...data, ...change }), null);
});

test('rejects missing checksums, unexpected release URLs, wrong assets and unsafe sizes', () => {
  for (const change of [{ digest: null }, { name: 'other.exe' }, { browser_download_url: 'https://example.org/' + name },
    { state: 'open' }, { size: 0 }, { size: 1024 ** 3 }])
    assert.throws(() => updates.releaseFor('0.31.9', { ...data, assets: [{ ...asset, ...change }] }));
});

test('downloads verified bytes, rejects corrupt or partial files and supports cancellation', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'update-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let progress = 0;
  const save = (file, body, signal = new AbortController().signal) => updates.download(offer,
    path.join(dir, file), signal, n => { progress = n; }, async () => new Response(body));
  await save('ok', bytes);
  assert.equal(progress, 100);
  assert.deepEqual(await readFile(path.join(dir, 'ok')), bytes);
  await assert.rejects(save('wrong', Buffer.alloc(bytes.length)), /verification/);
  await assert.rejects(save('short', bytes.subarray(1)), /verification/);
  await assert.rejects(save('large', Buffer.alloc(bytes.length + 1)), /size/);
  await assert.rejects(save('cancel', bytes, AbortSignal.abort()), { name: 'AbortError' });
  await assert.rejects(save('ok', bytes), { code: 'EEXIST' });
});
