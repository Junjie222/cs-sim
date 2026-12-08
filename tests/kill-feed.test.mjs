import assert from 'node:assert/strict';
import test from 'node:test';
import { killFeedLayout } from '../src/clip-hud.mjs';
import { csBotName, KILL_FEED_LIMIT, KILL_FEED_SECONDS, killClips, killFeedAt, killWindow, takeKills } from '../src/kill-feed.mjs';

const bot = hp => [0, 0, 0, 0, 0, hp, false];

function take(rows) {
  return { tickRate: 2, frames: rows.map(([weapon, bots, zones]) => ({ weapon, bots: bots.map(bot), ...(zones && { botDeathZones: zones }) })) };
}

test('a kill is the tick a bot reaches zero health, with the weapon held and the death zone', () => {
  const replay = take([
    [0, [100, 0]],
    [0, [40, 0]],
    [3, [0, 0], ['head', 'body']],
    [3, [0, 0], ['head', 'body']],
  ]);
  const kills = takeKills(replay);
  // The second bot was down before the take began, so only the first one counts.
  assert.deepEqual(kills, [{ t: 1, bot: 0, weapon: 3, headshot: true, practice: false }]);
  assert.equal(takeKills(replay), kills, 'cached per take');
  assert.deepEqual(takeKills({ tickRate: 2, frames: [{ weapon: 0 }, { weapon: 0 }] }), []);
});

test('the feed keeps recent kills, newest last, and fades each out', () => {
  const kills = Array.from({ length: 7 }, (_, index) => ({ t: index, bot: index, weapon: 0, headshot: false }));
  assert.deepEqual(killFeedAt(kills, -1), []);
  const feed = killFeedAt(kills, 6.2);
  assert.equal(feed.length, KILL_FEED_LIMIT);
  assert.equal(feed.at(-1).bot, 6);
  const fading = killFeedAt(kills.slice(0, 1), KILL_FEED_SECONDS - 0.25);
  assert.ok(fading[0].alpha > 0 && fading[0].alpha < 1);
  assert.deepEqual(killFeedAt(kills.slice(0, 1), KILL_FEED_SECONDS), []);
});

test('feed rows sit right-aligned under the top edge and scale with the frame', () => {
  const [first, second] = killFeedLayout([200, 120], 1, 1920);
  assert.deepEqual(first, [1920 - 14 - 200, 14, 200, 30]);
  assert.deepEqual(second, [1920 - 14 - 120, 48, 120, 30]);
  assert.deepEqual(killFeedLayout([200], 2, 3840)[0], [3840 - 28 - 200, 28, 200, 60]);
});

test('CS victims get Counter-Strike bot names', () => {
  assert.equal(csBotName(0), 'BOT Albert');
  assert.equal(csBotName(10), 'BOT Albert');
  assert.notEqual(csBotName(1), csBotName(0));
});

test('the kill window wraps every kill with room either side', () => {
  const kills = [{ t: 23.6 }, { t: 25.23 }, { t: 24 }];
  assert.deepEqual(killWindow(kills, 30), { start: 23.6 - 2, end: 25.23 + 1.2 });
  // It stays inside the take.
  assert.deepEqual(killWindow([{ t: 1 }], 1.5), { start: 0, end: 1.5 });
  assert.deepEqual(killWindow([{ t: 5 }], 10, { before: 1, after: 0.5 }), { start: 4, end: 5.5 });
  assert.equal(killWindow([], 10), null);
  assert.equal(killWindow([{ t: 1 }], 0), null);
});

test('kill clips give each kill its own clip and merge kills close enough to share one', () => {
  const kill = t => ({ t, bot: 0, weapon: 7, headshot: false });
  const clips = killClips([kill(25.23), kill(3), kill(23.6), kill(40)], 41);
  assert.deepEqual(clips.map(({ start, end, kills }) => [start, end, kills.map(k => k.t)]), [
    [1, 4.2, [3]],
    [23.6 - 2, 25.23 + 1.2, [23.6, 25.23]],
    [38, 41, [40]],
  ]);
  assert.deepEqual(killClips([kill(0.5)], 10)[0].start, 0, 'clips stay inside the take');
  assert.equal(killClips([kill(5), kill(8.1)], 20).length, 1, 'kills within before + after share a clip');
  assert.equal(killClips([kill(5), kill(8.3)], 20).length, 2, 'kills further apart stay separate');
  assert.equal(killClips([kill(5), kill(8.3)], 20, { before: 2, after: 1.4 }).length, 1);
  assert.deepEqual(killClips([], 10), []);
  assert.deepEqual(killClips([kill(1)], 0), []);
});
