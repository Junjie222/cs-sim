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
      this.sampleRate = 48000;
      this.destination = { kind: 'destination' };
    }
    resume() { return Promise.resolve(); }
    createBuffer(channels, length, sampleRate) {
      const data = new Float32Array(length);
      return { channels, length, sampleRate, getChannelData: () => data };
    }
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
        stop() {},
      };
      return node;
    }
    createOscillator() {
      const node = {
        type: 'sine',
        frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect(target) { return target; },
        start() { played.push({ kind: 'osc' }); },
        stop() {},
      };
      return node;
    }
    createBiquadFilter() {
      return { type: 'bandpass', frequency: { setValueAtTime() {} }, Q: { setValueAtTime() {} }, connect(t) { return t; } };
    }
    createGain() {
      return {
        gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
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
    sfx.hit(false, { melee: true, slot: 12 });
    assert.equal(played.at(-1).kind, 'buffer');
    assert.equal(played.at(-1).buffer.decodedTag, 10);
  } finally {
    globalThis.AudioContext = prev;
  }
});

test('map-exclusive CS2 weapon audio overrides Valorant catalog for fire, secondary stab, equip, reload, and hit', async () => {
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
      { slot: 12, action: 'fire', name: 'knife-slash-0.wav', bytes: new Uint8Array([61, 1, 2, 3]) },
      { slot: 12, action: 'secondary', name: 'knife-stab.wav', bytes: new Uint8Array([62, 1, 2, 3]) },
      { slot: 12, action: 'hit', name: 'knife-hit-0.wav', bytes: new Uint8Array([63, 1, 2, 3]) },
    ]);
    assert.equal(count, 6);

    sfx.shot({ name: 'AK-47', category: 'Rifle' }, false, 0);
    assert.equal(played.at(-1).buffer.decodedTag, 47);

    sfx.equip({ name: 'AK-47', category: 'Rifle' }, 0);
    assert.equal(played.at(-1).buffer.decodedTag, 48);

    sfx.reload({ name: 'AK-47', category: 'Rifle' }, 0);
    assert.equal(played.at(-1).buffer.decodedTag, 49);

    const countBeforeMissing = played.length;
    sfx.shot({ name: 'P250', category: 'Pistol' }, false, 32);
    sfx.reload({ name: 'P250', category: 'Pistol' }, 32);
    assert.equal(played.length, countBeforeMissing);

    sfx.shot({ name: 'Karambit', category: 'Melee', melee: true }, true, 12);
    assert.equal(played.at(-1).buffer.decodedTag, 62);

    sfx.hit(false, { melee: true, slot: 12 });
    assert.equal(played.at(-1).buffer.decodedTag, 63);

    // Clearing map audio restores Valorant catalog on slot 0
    await sfx.setMapWeaponAudio([]);
    sfx.shot({ name: 'Vandal', category: 'Rifle' }, false, 0);
    assert.equal(played.at(-1).buffer.decodedTag, 99);
  } finally {
    globalThis.AudioContext = prev;
  }
});
