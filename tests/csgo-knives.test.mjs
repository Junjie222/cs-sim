import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCsgoKnifeScene, CSGO_KNIFE_ROUTES, CSGO_KNIVES, isCsgoKnifeKey } from '../src/csgo-knives.mjs';

test('CS:GO knife catalog builds Karambit, M9 Bayonet, Butterfly, Skeleton, Stiletto, and Talon rigs cleanly', () => {
  assert.ok(CSGO_KNIVES.length >= 16);
  const models = new Set(CSGO_KNIVES.map(k => k.model));
  for (const required of ['karambit', 'm9', 'butterfly', 'skeleton', 'stiletto', 'talon']) {
    assert.ok(models.has(required), `Missing ${required} archetype`);
  }

  for (const knife of CSGO_KNIVES) {
    assert.equal(isCsgoKnifeKey(knife.key), true);
    assert.ok(CSGO_KNIFE_ROUTES[knife.routeKey], `Missing animation route for ${knife.key}`);
    const { def, scene } = buildCsgoKnifeScene(knife.key);
    assert.equal(def.name, knife.name);
    const root = scene.getObjectByName('Root');
    assert.ok(root?.isBone, `${knife.key} must expose Root bone for Valorant 1P hand mounting`);

    let meshes = 0;
    scene.traverse(obj => { if (obj.isMesh) meshes++; });
    assert.ok(meshes >= 3, `${knife.key} should build detailed multi-part knife geometry`);

    if (knife.model === 'butterfly') {
      for (const boneName of ['Center_Mass', 'Handle_Blade', 'Handle_L', 'Handle_R', 'Handle_Lock']) {
        assert.ok(scene.getObjectByName(boneName)?.isBone, `Butterfly knife missing articulated bone ${boneName}`);
      }
    }
  }
});
