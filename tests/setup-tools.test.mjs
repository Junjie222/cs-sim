import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { crc32 } from 'node:zlib';

const require = createRequire(import.meta.url);
const { PINNED, prepareTools, toolEnvironment, toolsSize } = require('../src/setup-tools.cjs');
const onWindows = { skip: process.platform !== 'win32' && 'the tools are unpacked by the tar.exe of Windows' };

/** A zip with stored files: { name: text }. */
function zip(files) {
  const bodies = [], list = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const title = Buffer.from(name), data = Buffer.from(text);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(data.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(title.length, 22);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(at, 10);
    bodies.push(Buffer.from('PK\x03\x04'), common, title, data);
    list.push(Buffer.from('PK\x01\x02\x14\x00'), common, place, title);
    at += 30 + title.length + data.length;
  }
  const index = Buffer.concat(list), end = Buffer.alloc(18);
  end.writeUInt16LE(Object.keys(files).length, 4);
  end.writeUInt16LE(Object.keys(files).length, 6);
  end.writeUInt32LE(index.length, 8);
  end.writeUInt32LE(at, 12);
  return Buffer.concat([...bodies, index, Buffer.from('PK\x05\x06'), end]);
}

const SETS = {
  python: { 'tools/python.exe': 'python', 'tools/Lib/site.py': 'site' },
  numpy: { 'numpy/__init__.py': 'numpy'.repeat(5000) },
  s2v: { 'Source2Viewer-CLI.exe': 's2v' },
  sourceio: { 'SourceIO/__init__.py': 'addon' },
  ffmpeg: { 'bin/ffmpeg-v7.exe': 'ffmpeg' }
};
/** Tools like the pinned ones, and a fetch that hands them out. `break` ends an answer after that many bytes. */
function offer(sets = SETS) {
  const archives = new Map(), asked = [];
  const tools = Object.entries(sets).map(([id, files]) => {
    const data = zip(files);
    archives.set(`https://example.invalid/${id}.zip`, data);
    return { id, name: `Tool ${id}`, version: '1.0', file: `${id}.zip`, url: `https://example.invalid/${id}.zip`, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex'),
      python: id === 'numpy', needs: id === 'ffmpeg' ? ['ffmpeg.exe'] : [Object.keys(files)[0]], ...(id === 'ffmpeg' ? { rename: ['bin/ffmpeg-v7.exe', 'ffmpeg.exe'] } : {}) };
  });
  const cut = new Map();
  const fetch = async (url, { headers = {}, signal }) => {
    signal?.throwIfAborted();
    const from = Number(/bytes=(\d+)-/.exec(headers.Range ?? '')?.[1] ?? 0);
    asked.push({ url, from });
    const data = archives.get(url);
    if (!data) return new Response('gone', { status: 404 });
    let body = data.subarray(from);
    if (cut.has(url)) { body = body.subarray(0, cut.get(url)); cut.delete(url); }
    return new Response(new Uint8Array(body), from ? { status: 206, headers: { 'content-range': `bytes ${from}-${data.length - 1}/${data.length}` } } : { status: 200 });
  };
  return { tools, archives, asked, cut, fetch };
}
async function scratch(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'cs-sim-tools-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  return path.join(root, 'Игры ü', 'tools');
}
const prepare = (folder, shop, more = {}) => prepareTools({ folder, tools: shop.tools, fetch: shop.fetch, check: null, wait: 1, ...more });
const noNetwork = async () => assert.fail('no download was needed');

test('every pinned tool has an official address, a hash, a size, a licence and what it must hold', () => {
  assert.deepEqual(PINNED.map(tool => tool.id).sort(), ['ffmpeg', 'lz4', 'numpy', 'opencv', 'pillow', 'python', 's2v', 'sourceio', 'texture2ddecoder']);
  for (const tool of PINNED) {
    assert.match(tool.url, /^https:\/\/(api\.nuget\.org|files\.pythonhosted\.org|github\.com)\//);
    assert.match(tool.sha256, /^[0-9a-f]{64}$/);
    assert.ok(Number.isInteger(tool.bytes) && tool.bytes > 1000);
    assert.ok(tool.licence && tool.source.startsWith('https://') && tool.needs.length);
    assert.match(tool.file, /^[\w.-]+$/);
  }
  assert.equal(toolsSize(), PINNED.reduce((sum, tool) => sum + tool.bytes, 0));
});

test('the tools are downloaded, unpacked into a folder each, and used again without a network', onWindows, async t => {
  const folder = await scratch(t), shop = offer(), seen = [];
  const paths = await prepare(folder, shop, { onProgress: progress => seen.push(progress) });
  assert.equal(await readFile(paths.python, 'utf8'), 'python');
  assert.equal(await readFile(paths.s2v, 'utf8'), 's2v');
  assert.equal(await readFile(paths.ffmpeg, 'utf8'), 'ffmpeg');
  assert.ok(existsSync(path.join(paths.addon, 'SourceIO', '__init__.py')));
  // Python finds the package through a relative line.
  const packages = path.join(path.dirname(paths.python), 'Lib', 'site-packages');
  const line = (await readFile(path.join(packages, 'cs-sim.pth'), 'utf8')).trim();
  assert.ok(!path.isAbsolute(line) && existsSync(path.join(packages, line, 'numpy', '__init__.py')));
  const total = toolsSize(null, shop.tools);
  assert.ok(seen.every((step, index) => step.total === total && step.done >= (seen[index - 1]?.done ?? 0)));
  assert.equal(seen.at(-1).done, total);
  assert.deepEqual(await readdir(path.join(folder, 'downloads')), []);
  assert.equal(toolsSize(folder, shop.tools), 0);
  assert.deepEqual(await prepare(folder, shop, { fetch: noNetwork }), paths);
});

test('an archive that lies ready is used without a network and stays, a wrong one is not', onWindows, async t => {
  const folder = await scratch(t), shop = offer();
  await mkdir(path.join(folder, 'downloads'), { recursive: true });
  for (const tool of shop.tools) await writeFile(path.join(folder, 'downloads', tool.file), shop.archives.get(tool.url));
  await prepare(folder, shop, { fetch: noNetwork });
  assert.equal((await readdir(path.join(folder, 'downloads'))).length, shop.tools.length);
  const other = await scratch(t);
  await mkdir(path.join(other, 'downloads'), { recursive: true });
  await writeFile(path.join(other, 'downloads', 'numpy.zip'), Buffer.alloc(shop.tools.find(tool => tool.id === 'numpy').bytes, 7));
  await prepare(other, shop);
  assert.equal(shop.asked.filter(({ url }) => url.includes('numpy')).length, 1);
});

test('a download that breaks off goes on where it was', onWindows, async t => {
  const folder = await scratch(t), shop = offer();
  shop.cut.set('https://example.invalid/numpy.zip', 9000);
  await prepare(folder, shop);
  assert.deepEqual(shop.asked.filter(({ url }) => url.includes('numpy')).map(({ from }) => from), [0, 9000]);
});

test('a file with another hash is never unpacked', onWindows, async t => {
  const folder = await scratch(t), shop = offer();
  const good = shop.archives.get('https://example.invalid/s2v.zip'), bad = Buffer.from(good);
  bad[40] ^= 1;
  shop.archives.set('https://example.invalid/s2v.zip', bad);
  await assert.rejects(prepare(folder, shop), error => error.forPlayer && /not the expected one/.test(error.message));
  assert.equal(shop.asked.filter(({ url }) => url.includes('s2v')).length, 2);
  assert.ok(!existsSync(path.join(folder, 's2v-1.0')));
  assert.ok(!(await readdir(path.join(folder, 'downloads'))).some(name => name.startsWith('s2v')));
  // One that is longer than it should be is cut short.
  shop.archives.set('https://example.invalid/s2v.zip', Buffer.concat([good, good]));
  await assert.rejects(prepare(folder, shop), error => error.forPlayer);
  assert.ok(!existsSync(path.join(folder, 's2v-1.0')));
});

test('an archive whose files would land outside its folder is refused', onWindows, async t => {
  for (const name of ['../../evil.txt', 'a/../../../evil.txt', '/evil.txt', 'C:/evil.txt', '..\\evil.txt']) {
    const folder = await scratch(t), shop = offer({ ...SETS, s2v: { ...SETS.s2v, [name]: 'evil' } });
    await assert.rejects(prepare(folder, shop), error => error.forPlayer && /do not belong there/.test(error.message), name);
    assert.ok(!existsSync(path.join(folder, 's2v-1.0')));
    assert.ok(!existsSync(path.join(folder, 'evil.txt')) && !existsSync(path.join(folder, '..', 'evil.txt')));
  }
});

test('without a network, with a dead page and with a busy site the player gets a plain sentence', onWindows, async t => {
  const folder = await scratch(t), shop = offer();
  let tries = 0;
  const offline = async () => { tries++; throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); };
  await assert.rejects(prepare(folder, shop, { fetch: offline }), error => error.forPlayer && /internet connection/.test(error.message) && !/ENOTFOUND|fetch/.test(error.message));
  assert.ok(tries <= 9);
  await assert.rejects(prepare(folder, shop, { fetch: async () => new Response('', { status: 404 }) }), /no longer offered/);
  await assert.rejects(prepare(folder, shop, { fetch: async () => new Response('', { status: 503 }) }), /does not answer right now/);
  // A line that is dead without saying so ends by itself.
  const silent = async (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  await assert.rejects(prepare(folder, shop, { fetch: silent, idle: 5 }), /internet connection/);
});

test('cancelling stops a download at once, and what is there is kept', onWindows, async t => {
  const folder = await scratch(t), shop = offer(), control = new AbortController();
  const endless = async (_url, { signal }) => new Response(new ReadableStream({
    start(stream) { stream.enqueue(new Uint8Array(20)); signal.addEventListener('abort', () => stream.error(signal.reason)); }
  }));
  const waiting = prepare(folder, shop, { fetch: endless, signal: control.signal, onProgress: () => setTimeout(() => control.abort(), 20) });
  await assert.rejects(waiting, { name: 'AbortError' });
  await prepare(folder, shop);
});

test('a tool that lost a file is unpacked again, a half unpacked one too, and versions no longer used go', onWindows, async t => {
  const folder = await scratch(t), shop = offer();
  const paths = await prepare(folder, shop);
  await rm(paths.ffmpeg);
  await mkdir(path.join(folder, 's2v-1.0.part'));
  await rm(path.join(folder, 's2v-1.0', '.ready.json'));
  await prepare(folder, shop);
  assert.equal(await readFile(paths.ffmpeg, 'utf8'), 'ffmpeg');
  assert.ok(!existsSync(path.join(folder, 's2v-1.0.part')));
  await mkdir(path.join(folder, 'numpy-mine'));
  const newer = { ...shop, tools: shop.tools.map(tool => tool.id === 'numpy' ? { ...tool, version: '2.0' } : tool) };
  await prepare(folder, newer);
  const names = await readdir(folder);
  assert.ok(names.includes('numpy-2.0') && !names.includes('numpy-1.0') && names.includes('numpy-mine'));
});

test('a program that does not start is reported once, and tried again the next time', onWindows, async t => {
  const folder = await scratch(t), shop = offer();
  let checks = 0;
  const check = async () => { if (++checks === 1) throw new Error('blocked'); };
  await assert.rejects(prepare(folder, shop, { check }), /blocked/);
  await prepare(folder, shop, { check, fetch: noNetwork });
  await prepare(folder, shop, { check, fetch: noNetwork });
  assert.equal(checks, 2);
  // The real check on files that are no programs.
  const other = await scratch(t);
  await assert.rejects(prepareTools({ folder: other, tools: shop.tools, fetch: shop.fetch, wait: 1 }), error => error.forPlayer && /^Python could not be used\. A virus scanner/.test(error.message));
});

test('another Python or Node set up on the computer does not reach the tools', () => {
  const env = toolEnvironment({ Path: 'C:\\x', PYTHONHOME: 'C:\\other', PythonPath: 'C:\\other', NODE_OPTIONS: '--inspect', ELECTRON_RUN_AS_NODE: '1', USERPROFILE: 'C:\\u' });
  assert.deepEqual(env, { Path: 'C:\\x', USERPROFILE: 'C:\\u', PYTHONNOUSERSITE: '1', PYTHONUTF8: '1', PYTHONUNBUFFERED: '1' });
});
