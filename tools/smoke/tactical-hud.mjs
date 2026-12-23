import assert from 'node:assert/strict';
import path from 'node:path';
import { launchApp, sleep } from './app-session.mjs';

async function checkMap(name, solo) {
  const app = await launchApp(path.resolve('build/tactical-smoke', name), { size: '1280x720' });
  try {
    await app.waitForMenu();
    await app.setValue('hud-style', 'csgo');
    const tab = `[...document.querySelectorAll('.map-tab')].find(b => b.dataset.mapName === ${JSON.stringify(name)})`;
    await app.waitFor(`Boolean(${tab})`, 30000, name);
    await app.evaluate(`${tab}.click(), true`);
    await sleep(250);
    await app.evaluate("document.getElementById('play-haven').click(), true");
    await app.waitFor("document.body.classList.contains('screen-live')", 90000, 'live');
    await app.evaluate('window.__strafePerf().playWithoutLock(true)');
    await app.waitFor("!document.querySelector('#csgo-hud').hidden && document.querySelector('.sf-slot.selected') !== null", 15000, 'inventory');
    assert.deepEqual(await app.evaluate("['sf-map','sf-counter','sf-cash','val-hud'].map(id => document.getElementById(id).hidden)"), [solo, solo, solo, true]);
    if (!solo) {
      for (const [width, height] of [[1280, 720], [1920, 1080], [2560, 1440]]) {
        await app.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await app.waitFor(`Math.abs(document.querySelector('#sf-radar').getBoundingClientRect().width - ${288 * height / 1080}) < 1`, 10000, 'scale');
        const values = await app.evaluate(`(() => {
          const rect = s => document.querySelector(s).getBoundingClientRect();
          const mid = s => rect(s).x + rect(s).width / 2;
          return [mid('#sf-time svg'), (mid('#sf-ct-score') + mid('#sf-t-score')) / 2,
            rect('#sf-radar').top - rect('#sf-location').bottom, document.querySelector('#sf-reserve').textContent];
        })()`);
        assert.ok(Math.abs(values[0] - width / 2) < .5 && Math.abs(values[1] - width / 2) < .5);
        assert.ok(values[2] > 0);
        assert.match(values[3], /^\/\d+$/);
      }
      await app.evaluate("document.getElementById('trigger-fake-kill').click(),true");
      await app.waitFor("document.querySelector('#sf-kills').childElementCount === 1 && document.querySelector('#sf-delta').textContent.startsWith('+')", 10000, 'kill');
      await app.tap('Digit3');
      await app.waitFor("document.querySelector('#sf-ammo').hidden", 8000, 'melee');
      await app.tap('Digit2');
      await app.waitFor("!document.querySelector('#sf-ammo').hidden && document.querySelector('#sf-slots .selected b').innerText === '2'", 8000, 'sidearm');
    }
    await app.setValue('hud-style', 'clean');
    await app.waitFor("document.querySelector('#csgo-hud').hidden", 5000, 'hide');
    await app.setValue('hud-style', 'csgo');
    await app.waitFor("!document.querySelector('#csgo-hud').hidden", 5000, 'restore');
    assert.deepEqual(app.consoleErrors, []);
    console.log(name, 'passed');
  } finally {
    await app.close();
  }
}
await checkMap('KZ Baxter', true);
await checkMap('Mirage', false);
