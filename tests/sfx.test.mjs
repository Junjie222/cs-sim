import assert from 'node:assert/strict';
import test from 'node:test';

import { createSoundEngine } from '../src/sfx.mjs';

function makeFakeAudioContext() {
  const played = [];
  let decodeCalls = 0;
  class FakeAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 1.0;
      this.destination = { kind: 'destination' };
    }
    resume() { return Promise.resolve(); }
    async decodeAudioData(arrayBuffer) {
      decodeCalls += 1;
      return { decodedTag: new Uint8Array(arrayBuffer)[0], byteLength: arrayBuffer.byteLength };
    }
    createBufferSource() {
      const node = {
        buffer: null,
        playbackRate: { value: 1 },
        connect(target) { return target; },
        start(when) {
          played.push({ kind: 'buffer', buffer: node.buffer, rate: node.playbackRate.value, when });
        },
      };
      return node;
    }
    createGain() {
      return {
        gain: { setValueAtTime() {} },
        connect(t) { return t; },
      };
    }
  }
  return { FakeAudioContext, played, getDecodeCalls: () => decodeCalls };
}

test('native Valorant weapon audio decodes and plays non-repeating variations without procedural fallback', async () => {
  const prev = globalThis.AudioContext;
  const { FakeAudioContext, played } = makeFakeAudioContext();
  globalThis.AudioContext = FakeAudioContext;
  try {
    const sfx = createSoundEngine();
    sfx.setConfig({ enabled: true, volume: 0.7 });
    sfx.setWeaponAudioCatalog({
      weapons: {
        Vandal: { first: ['clips/vandal-first-0.wav', 'clips/vandal-first-1.wav'], gain: 1.0 },
        Operator: { first: ['clips/operator-first-0.wav'], gain: 1.0 },
        Melee: { first: ['clips/melee-slash-0.wav'], hit: ['clips/melee-hit-0.wav'], gain: 1.0 },
      },
    }, async rel => ({ bytes: new Uint8Array([rel.endsWith('0.wav') ? 10 : 20, 1, 2, 3]) }));

    const loaded = await sfx.preloadWeapon({ name: 'Vandal', category: 'Rifle' });
    assert.equal(loaded, true);
    await sfx.preloadWeapon({ name: 'Kestrel Bolt', category: 'Sniper' });
    await sfx.preloadWeapon({ name: 'RGX 11z Pro Firefly', category: 'Melee', melee: true });

    sfx.shot({ name: 'Vandal', category: 'Rifle' }, false, 0);
    sfx.shot({ name: 'Vandal', category: 'Rifle' }, false, 0);
    assert.equal(played.length, 2);
    assert.equal(played[0].kind, 'buffer');
    assert.equal(played[1].kind, 'buffer');
    assert.notEqual(played[0].buffer.decodedTag, played[1].buffer.decodedTag, 'must not repeat identical clip twice in a row');

    // Kestrel Bolt aliases cleanly to Operator native clip
    sfx.shot({ name: 'Kestrel Bolt', category: 'Sniper' }, false, 17);
    assert.equal(played.at(-1).kind, 'buffer');
    assert.equal(played.at(-1).buffer.decodedTag, 10);

    // Melee secondary slash pitches slightly lower when no separate secondary clip exists
    sfx.shot({ name: 'RGX 11z Pro Firefly', category: 'Melee', melee: true }, true, 12);
    assert.equal(played.at(-1).kind, 'buffer');
    assert.ok(played.at(-1).rate < 1);

    // Melee hit plays native melee hit clip
    sfx.meleeHit(12);
    assert.equal(played.at(-1).kind, 'buffer');
    assert.equal(played.at(-1).buffer.decodedTag, 10);
  } finally {
    globalThis.AudioContext = prev;
  }
});

test('map-exclusive CS2 weapon audio overrides Valorant catalog for fire, melee swing, equip, reload, and hit', async () => {
  const prev = globalThis.AudioContext;
  const { FakeAudioContext, played } = makeFakeAudioContext();
  globalThis.AudioContext = FakeAudioContext;
  try {
    const sfx = createSoundEngine();
    sfx.setWeaponAudioCatalog({
      weapons: { Vandal: { first: ['clips/vandal-first-0.wav'], gain: 1.0 } },
    }, async () => ({ bytes: new Uint8Array([99, 0, 0, 0]) }));
    await sfx.preloadWeapon({ name: 'Vandal', category: 'Rifle' });

    const count = await sfx.setMapWeaponAudio([
      { slot: 0, action: 'fire', name: 'ak47-fire-0.wav', bytes: new Uint8Array([47, 1, 2, 3]) },
      { slot: 0, action: 'equip', name: 'ak47-equip.wav', bytes: new Uint8Array([48, 1, 2, 3]) },
      { slot: 0, action: 'reload', name: 'ak47-reload.wav', bytes: new Uint8Array([49, 1, 2, 3]) },
      { slot: 0, action: 'zoomIn', name: 'ak47-zoom-in.wav', bytes: new Uint8Array([50, 1, 2, 3]) },
      { slot: 0, action: 'zoomOut', name: 'ak47-zoom-out.wav', bytes: new Uint8Array([51, 1, 2, 3]) },
      { slot: 12, action: 'fire', name: 'knife-slash-0.wav', bytes: new Uint8Array([61, 1, 2, 3]) },
      { slot: 12, action: 'secondary', name: 'knife-stab.wav', bytes: new Uint8Array([62, 1, 2, 3]) },
      { slot: 12, action: 'hit', name: 'knife-hit-0.wav', bytes: new Uint8Array([63, 1, 2, 3]) },
    ]);
    assert.equal(count, 8);

    sfx.shot({ name: 'AK-47', category: 'Rifle' }, false, 0);
    assert.equal(played.at(-1).buffer.decodedTag, 47);

    sfx.equip({ name: 'AK-47', category: 'Rifle' }, 0);
    assert.equal(played.at(-1).buffer.decodedTag, 48);

    sfx.reload({ name: 'AK-47', category: 'Rifle' }, 0);
    assert.equal(played.at(-1).buffer.decodedTag, 49);

    sfx.zoom(0, true);
    assert.equal(played.at(-1).buffer.decodedTag, 50);
    sfx.zoom(0, false);
    assert.equal(played.at(-1).buffer.decodedTag, 51);

    const countBeforeMissing = played.length;
    sfx.shot({ name: 'P250', category: 'Pistol' }, false, 32);
    sfx.reload({ name: 'P250', category: 'Pistol' }, 32);
    assert.equal(played.length, countBeforeMissing);

    sfx.shot({ name: 'Karambit', category: 'Melee', melee: true }, true, 12);
    assert.equal(played.at(-1).buffer.decodedTag, 61, 'right-click uses the slash swing, not the stab sample');
    assert.ok(played.at(-1).rate < 1, 'heavy swing is pitched down');

    sfx.meleeHit(12);
    assert.equal(played.at(-1).buffer.decodedTag, 63);

    // Clearing map audio restores Valorant catalog on slot 0
    await sfx.setMapWeaponAudio([]);
    sfx.shot({ name: 'Vandal', category: 'Rifle' }, false, 0);
    assert.equal(played.at(-1).buffer.decodedTag, 99);
  } finally {
    globalThis.AudioContext = prev;
  }
});

test('file-backed weapon audio works without procedural audio APIs', async () => {
  const prev = globalThis.AudioContext;
  const { FakeAudioContext, played } = makeFakeAudioContext();
  globalThis.AudioContext = FakeAudioContext;
  try {
    const sfx = createSoundEngine();
    assert.equal(sfx.jump, undefined);
    assert.equal(sfx.checkpoint, undefined);
    assert.equal(sfx.kill, undefined);
    await sfx.setMapWeaponAudio([{ slot: 12, action: 'fire', bytes: new Uint8Array([61, 1, 2, 3]) }]);
    sfx.shot({ name: 'Karambit', category: 'Melee', melee: true }, false, 12);
    sfx.meleeHit(12);
    assert.deepEqual(played.map(event => event.buffer.decodedTag), [61]);
  } finally {
    globalThis.AudioContext = prev;
  }
});

test('switching map audio drops stale decodes even when native clips share a name', async () => {
  const prev = globalThis.AudioContext;
  const { FakeAudioContext, played } = makeFakeAudioContext();
  globalThis.AudioContext = FakeAudioContext;
  try {
    const sfx = createSoundEngine();
    const bank = byte => [{ slot: 0, action: 'fire', name: 'ak.wav', bytes: new Uint8Array([byte]) }];
    const older = sfx.setMapWeaponAudio(bank(1));
    const active = bank(2);
    const current = sfx.setMapWeaponAudio(active);
    assert.equal(sfx.setMapWeaponAudio(active), current);
    assert.equal(await older, 0);
    assert.equal(await current, 1);
    sfx.shot({ name: 'AK-47', category: 'Rifle' }, false, 0);
    assert.equal(played.at(-1).buffer.decodedTag, 2);
    assert.equal(sfx.getLoadedAudioStats().decodedClipCount, 1);
    await sfx.setMapWeaponAudio();
    assert.equal(sfx.getLoadedAudioStats().decodedClipCount, 0);
  } finally {
    globalThis.AudioContext = prev;
  }
});

test('extra CS2 pistols inherit their shared rig map audio bank via fallbackSlot', async () => {
  const prev = globalThis.AudioContext;
  const { FakeAudioContext, played } = makeFakeAudioContext();
  globalThis.AudioContext = FakeAudioContext;
  try {
    const { WEAPONS } = await import('../src/match.mjs');
    const { mirageMovement, SOURCE_UNITS_PER_METER } = await import('../src/movement.mjs');
    const prepared = (await import('../src/prepared-catalog.cjs')).default;
    const sfx = createSoundEngine();
    await sfx.setMapWeaponAudio([
      { slot: 1, action: 'fire', name: 'glock-fire.wav', bytes: new Uint8Array([11, 1]) },
      { slot: prepared.p250Slot, action: 'fire', name: 'p250-fire.wav', bytes: new Uint8Array([25, 1]) },
      { slot: prepared.deagleSlot, action: 'fire', name: 'deagle-fire.wav', bytes: new Uint8Array([44, 1]) },
    ]);

    const expectedTags = new Map([[1, 11], [prepared.p250Slot, 25], [prepared.deagleSlot, 44]]);
    for (const pistol of prepared.extraPistols) {
      const spec = WEAPONS[pistol.slot];
      assert.equal(spec.name, pistol.name);
      assert.equal(spec.category, 'Pistol');
      assert.equal(spec.fallbackSlot, pistol.rig);
      sfx.shot(spec, false, pistol.slot);
      assert.equal(played.at(-1).buffer.decodedTag, expectedTags.get(pistol.rig), `${pistol.name} uses rig audio`);
      const speedUnits = Math.round(mirageMovement(pistol.slot).physics.runSpeed * SOURCE_UNITS_PER_METER);
      assert.equal(speedUnits, pistol.runSpeed, `${pistol.name} movement speed`);
    }
    assert.equal(WEAPONS[48].automatic, true, 'CZ75-Auto fires automatically');
    assert.equal(WEAPONS[50].name, 'R8 Revolver');
  } finally {
    globalThis.AudioContext = prev;
  }
});

test('a map bank decodes its own clip buffers without copies, once, and keeps them while the map is loaded', async () => {
  const prev = globalThis.AudioContext;
  const { FakeAudioContext, played, getDecodeCalls } = makeFakeAudioContext();
  const handed = [];
  class TransferCheck extends FakeAudioContext {
    decodeAudioData(arrayBuffer) {
      handed.push(arrayBuffer);
      return super.decodeAudioData(arrayBuffer);
    }
  }
  globalThis.AudioContext = TransferCheck;
  try {
    const sfx = createSoundEngine();
    const clip = tag => Uint8Array.of(tag, 1, 2, 3).buffer;
    const mirage = [{ slot: 0, action: 'fire', name: 'ak.wav', bytes: clip(7) }, { slot: 0, action: 'equip', name: 'ak-equip.wav', bytes: clip(8) }];
    const train = [{ slot: 0, action: 'fire', name: 'ak.wav', bytes: clip(9) }];
    assert.equal(await sfx.setMapWeaponAudio(mirage), 2);
    assert.deepEqual(handed, mirage.map(entry => entry.bytes), 'each clip\'s own buffer goes to the decoder');
    // Another map, then back to the first while it is still loaded: its clips are not decoded again.
    assert.equal(await sfx.setMapWeaponAudio(train), 1);
    assert.equal(await sfx.setMapWeaponAudio(mirage), 2);
    assert.equal(getDecodeCalls(), 3);
    sfx.shot({ name: 'AK-47', category: 'Rifle' }, false, 0);
    assert.equal(played.at(-1).buffer.decodedTag, 7);
    // Releasing a bank that is not active changes nothing; releasing the active one clears it.
    sfx.releaseMapWeaponAudio(train);
    assert.equal(sfx.getLoadedAudioStats().decodedClipCount, 2);
    sfx.releaseMapWeaponAudio(mirage);
    assert.equal(sfx.getLoadedAudioStats().decodedClipCount, 0);
    // A switch while a bank is still decoding keeps that decode for when the map comes back.
    const nuke = [{ slot: 1, action: 'fire', name: 'glock.wav', bytes: clip(11) }];
    const pending = sfx.setMapWeaponAudio(nuke);
    sfx.setMapWeaponAudio(train);
    assert.equal(await pending, 0);
    assert.equal(await sfx.setMapWeaponAudio(nuke), 1);
    assert.equal(getDecodeCalls(), 4);
  } finally {
    globalThis.AudioContext = prev;
  }
});
