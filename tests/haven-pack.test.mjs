import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveHavenPack } from '../src/haven-pack.mjs';

function file(webkitRelativePath) {
  return { name: webkitRelativePath.split('/').at(-1), webkitRelativePath };
}

test('accepts case-insensitive exact filenames and preserves the selected file objects', () => {
  const scene = file('Pack/maps/HAVEN.GLB');
  const manifest = file('Pack/maps/Haven.scene.JSON');
  const vandal = file('Pack/guns/vAnDaL.glb');
  const sheriff = file('Pack/guns/Sheriff.GLB');
  assert.deepEqual(resolveHavenPack([scene, manifest, vandal, sheriff]), {
    scene, manifest, vandal, sheriff, missing: [], ambiguous: [],
  });

  const plainManifest = file('Pack/Haven.json');
  assert.equal(resolveHavenPack([plainManifest]).manifest, plainManifest);
});

test('accepts canonical filenames within a named map or weapon directory', () => {
  const scene = file('Pack/Haven/scene.glb');
  const manifest = file('Pack/Haven/manifest.json');
  const vandal = file('Pack/weapons/Vandal/viewmodel.glb');
  const sheriff = file('Pack/weapons/Sherif/weapon.glb');
  assert.deepEqual(resolveHavenPack([scene, manifest, vandal, sheriff]), {
    scene, manifest, vandal, sheriff, missing: [], ambiguous: [],
  });
});

test('reports duplicates without choosing when canonical paths also match', () => {
  const sheriff = file('Pack/Sherif.glb');
  assert.deepEqual(resolveHavenPack([
    file('Pack/Haven.glb'), file('Pack/maps/Haven/scene.glb'),
    file('Pack/Vandal.glb'), file('Pack/weapons/VANDAL/model.glb'), sheriff,
  ]), {
    scene: null, manifest: null, vandal: null, sheriff,
    missing: ['Haven manifest'], ambiguous: ['Haven scene', 'Vandal model'],
  });
});

test('does not guess from partial names or generic files in an unrelated folder', () => {
  assert.deepEqual(resolveHavenPack([
    file('Pack/My Haven.glb'), file('Pack/Haven/old/scene.glb'),
    file('Pack/maps/manifest.json'), file('Pack/Vandal.glb.old'), file('Pack/Sheriff-Alt.glb'),
  ]), {
    scene: null, manifest: null, vandal: null, sheriff: null,
    missing: ['Haven scene', 'Haven manifest', 'Vandal model', 'Sheriff model'], ambiguous: [],
  });
});

test('accepts the prepared Director directory aliases only in their exact scoped folders', () => {
  const scene = file('app/packs/maps/Triad/scene.glb');
  const datedScene = file('app/packs/haven-20261023/maps/Triad/scene.glb');
  const manifest = file('app/packs/maps/Triad/haven.scene.json');
  const vandal = file('app/source-pov/weapons/AK.glb');
  const sheriff = file('app/SOURCE-POV/weapons/revolver.GLB');
  assert.deepEqual(resolveHavenPack([scene, manifest, vandal, sheriff]), {
    scene, manifest, vandal, sheriff, missing: [], ambiguous: [],
  });
  assert.equal(resolveHavenPack([datedScene]).scene, datedScene);
  assert.deepEqual(resolveHavenPack([scene, datedScene]).ambiguous, ['Haven scene']);

  assert.deepEqual(resolveHavenPack([
    file('app/maps/Triad/scene.glb'), file('app/weapons/AK.glb'),
    file('app/backup-source-pov/weapons/Revolver.glb'),
    file('app/packs/bind-20261023/maps/Triad/scene.glb'),
    file('app/packs/haven-2026/maps/Triad/scene.glb'),
  ]).missing, ['Haven scene', 'Haven manifest', 'Vandal model', 'Sheriff model']);
});
