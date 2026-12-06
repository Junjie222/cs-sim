import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import settings from '../src/settings-store.cjs';

test('portable preferences migrate once per field and survive restart and stale windows', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'valorant-source-settings-'));
  const filename = path.join(dir, 'settings.sqlite');
  const stores = [];
  function open() {
    const store = new settings.SettingsStore(filename);
    stores.push(store);
    return store;
  }
  try {
    const legacy = { autoHop: true, fakeArmor: 50, selectedKnifeSkin: 'legacy-knife' };
    const first = open();
    assert.deepEqual(first.load(legacy), legacy);
    const other = open();
    other.load(legacy);
    first.write({ autoHop: false, videoFps: '120', fakeArmor: 0, selectedKnifeSkin: null, weaponSkins: {} });
    other.write({ reviewRate: '0.5' });
    const fresh = open();
    assert.deepEqual(fresh.load(legacy), { ...legacy, autoHop: false, videoFps: '120', fakeArmor: 0,
      selectedKnifeSkin: null, weaponSkins: {}, reviewRate: '0.5' });
    assert.throws(() => fresh.write({ videoFps: '60', 'invalid field': true }));
    assert.equal(first.load({}).videoFps, '120');
  } finally {
    for (const store of stores) store.database.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('sensitivity and other preferences survive separate application processes', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'valorant-source-restart-'));
  const filename = path.join(directory, 'settings.sqlite');
  const modulePath = fileURLToPath(new URL('../src/settings-store.cjs', import.meta.url));
  const processScript = `
    const { SettingsStore } = require(process.argv[1]);
    const store = new SettingsStore(process.argv[2]);
    store.load({ sensitivity: '0.25' });
    store.write(JSON.parse(process.argv[3]));
    process.stdout.write(JSON.stringify(store.load({})));
  `;
  function launch(changes) {
    return JSON.parse(execFileSync(process.execPath,
      ['--no-warnings', '-e', processScript, modulePath, filename, JSON.stringify(changes)], { encoding: 'utf8' }));
  }
  try {
    const userSettings = { sensitivity: '1.25', forward: 'KeyE', rawMouse: false, autoHop: false, sfxVolume: 0,
      viewmodelOffset: [0.16, 0, -0.12], weaponSkins: { 12: 'Recon Balisong' }, csKnifeSlot: 36, mapId: 'local-bind' };
    assert.deepEqual(launch(userSettings), userSettings);
    assert.deepEqual(launch({ videoFps: '120' }), { ...userSettings, videoFps: '120' });
    assert.deepEqual(launch({}), { ...userSettings, videoFps: '120' });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
