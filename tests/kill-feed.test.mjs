import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { killFeedLayout } from '../src/clip-hud.mjs';
import { killClips, killFeedAt, killWindow, neighbourHighlight, takeKills } from '../src/kill-feed.mjs';
import { createNameBook, LOCAL_NOTICE_MULTIPLIER, NOTICE, NOTICE_FADE_IN, NOTICE_FADE_OUT, NOTICE_LIMIT, NOTICE_SECONDS, noticeLifetime, noticeOpacity,
  noticeIconUrl, noticeParts, noticeTotalSeconds, takeNameBook, weaponIconId } from '../src/kill-notice.mjs';
import { iconUrl, loadNoticeIcons, noticeIcon, NOTICE_ICON_IDS, plainIcon, PLAIN_ICONS, standInForMissingIcons, useNoticeIcons } from '../src/notice-icons.mjs';
import { gameFile } from './game-files.mjs';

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
  assert.deepEqual(kills, [{ t: 1, bot: 0, weapon: 3, headshot: true, wallbang: false, practice: false, scoped: false, inAir: false }]);
  assert.equal(takeKills(replay), kills, 'cached per take');
  assert.deepEqual(takeKills({ tickRate: 2, frames: [{ weapon: 0 }, { weapon: 0 }] }), []);
});

test('a kill through a wall carries the wallbang mark, and only that bot\'s kill', () => {
  const frames = [
    { weapon: 0, bots: [bot(100), bot(100)] },
    { weapon: 0, bots: [bot(0), bot(0)], botDeathZones: ['body', 'body'], botDeathWall: [true, false] },
  ];
  const [first, second] = takeKills({ tickRate: 2, frames });
  assert.equal(first.wallbang, true);
  assert.equal(second.wallbang, false);
});

test('a kill remembers whether the scope was up just before it and whether the player was off the ground', () => {
  const rows = [
    { weapon: 43, grounded: true, bots: [bot(100)] },
    { weapon: 43, grounded: true, scoped: true, bots: [bot(100)] },
    { weapon: 43, grounded: true, bots: [bot(100)] },
    { weapon: 43, grounded: false, bots: [bot(0)] },
    ...Array.from({ length: 5 }, () => ({ weapon: 43, grounded: true, bots: [bot(100), bot(100)] })),
    { weapon: 43, grounded: true, bots: [bot(100), bot(0)] },
  ];
  const [scopedAirKill, bareGroundKill] = takeKills({ tickRate: 2, frames: rows });
  assert.equal(scopedAirKill.scoped, true, 'a shot unscopes on the kill tick, so the ticks before count');
  assert.equal(scopedAirKill.inAir, true);
  assert.equal(bareGroundKill.bot, 1);
  assert.equal(bareGroundKill.scoped, false);
  assert.equal(bareGroundKill.inAir, false);
});

test('the feed keeps recent kills, newest last, with the death notice fade', () => {
  const kills = Array.from({ length: 9 }, (_, index) => ({ t: index, bot: index, weapon: 0, headshot: false }));
  assert.deepEqual(killFeedAt(kills, -1), []);
  const feed = killFeedAt(kills, 8.2);
  assert.equal(feed.length, NOTICE_LIMIT);
  assert.equal(feed.at(-1).bot, 8);
  const own = lifetime => killFeedAt(kills.slice(0, 1), lifetime);
  assert.equal(own(0.1)[0].alpha > 0 && own(0.1)[0].alpha < 1, true, 'fading in');
  assert.equal(own(3)[0].alpha, 1);
  // The player's own kills stay 1.5 times as long as the game's 5 s, then fade out over a second.
  assert.equal(own(NOTICE_SECONDS * LOCAL_NOTICE_MULTIPLIER - 0.01)[0].alpha, 1);
  const fading = own(NOTICE_SECONDS * LOCAL_NOTICE_MULTIPLIER + NOTICE_FADE_OUT / 2)[0].alpha;
  assert.ok(fading > 0 && fading < 1);
  assert.deepEqual(own(noticeTotalSeconds(true)), []);
});

test('notice timing follows the game: 5 s, 7.5 s for the player, 1 s fade out, 0.2 s fade in', () => {
  assert.equal(noticeLifetime(false), 5);
  assert.equal(noticeLifetime(true), 7.5);
  assert.equal(noticeOpacity(-1), 0);
  assert.equal(noticeOpacity(0), 0);
  assert.ok(Math.abs(noticeOpacity(NOTICE_FADE_IN) - 1) < 1e-9);
  assert.equal(noticeOpacity(4.99), 1);
  assert.equal(noticeOpacity(5 + NOTICE_FADE_OUT), 0);
  assert.equal(noticeOpacity(5.5, true), 1, 'a notice with the player in it is still solid');
  assert.ok(noticeOpacity(5.5, false) > 0 && noticeOpacity(5.5, false) < 1);
  // ease-out: the fade covers more than half of its range in the first half of its time.
  assert.ok(noticeOpacity(5.5) < 0.5);
});

test('feed rows sit right-aligned under the 72 px top margin, 3 px apart, and scale with the frame', () => {
  const [first, second] = killFeedLayout([200, 120], 1, 1920);
  // Row height: 6 px top padding + 20 px label + 2 px label margin + 3 px bottom padding.
  assert.deepEqual(first, [1920 - 10 - 200, 72 + 3, 200, 31]);
  assert.deepEqual(second, [1920 - 10 - 120, 72 + 3 + 31 + 3, 120, 31]);
  assert.deepEqual(killFeedLayout([200], 2, 3840)[0], [3840 - 20 - 200, (72 + 3) * 2, 200, 62]);
  assert.equal(NOTICE.top, 72);
});

test('opponents get random handles that are stable per seed, distinct from each other and never the player\'s name', () => {
  const book = createNameBook('seed', ['mossKettle', ' OBSIDIANYAM ']);
  const names = Array.from({ length: 40 }, (_, index) => book(index));
  assert.equal(new Set(names).size, 40);
  assert.ok(!names.some(name => ['mosskettle', 'obsidianyam'].includes(name.toLowerCase())));
  assert.deepEqual(Array.from({ length: 5 }, (_, index) => createNameBook('seed', ['mossKettle', ' OBSIDIANYAM '])(index)), names.slice(0, 5));
  assert.notDeepEqual(Array.from({ length: 5 }, (_, index) => createNameBook('other')(index)), Array.from({ length: 5 }, (_, index) => createNameBook('seed')(index)));
  assert.equal(book(0), book(0));
  const everyone = Array.from({ length: 900 }, (_, index) => createNameBook('seed')(index).toLowerCase());
  for (const own of ['mosskettle', 'obsidianyam']) assert.ok(everyone.includes(own), `${own} is in the pool when it is not the player's`);
  // Past the pool it numbers rather than repeating.
  assert.equal(new Set(Array.from({ length: 600 }, (_, index) => book(index))).size, 600);
  const replay = { mapId: 'de_mirage', frames: [{ x: 1, y: 2, z: 3 }], tickRate: 64 };
  assert.equal(takeNameBook(replay, 'Me'), takeNameBook(replay, 'me'), 'one book per take and player name');
  assert.equal(takeNameBook(replay, 'Me')(3), takeNameBook({ ...replay }, 'Me')(3), 'the same take gives the same names');
});

test('weapons get Counter-Strike 2 icons, and every icon the feed can name exists', () => {
  const named = [['AK-47'], ['Glock-18'], ['USP-S'], ['AWP'], ['Desert Eagle'], ['Five-SeveN'], ['Tec-9'], ['CZ75-Auto'], ['P2000'], ['R8 Revolver'],
    ['Karambit'], ['M9 Bayonet'], ['T Default Knife'], ['CT Default Knife'],
    ['Butterfly Knife'], ['HE Grenade'], ['Flashbang'], ['Smoke Grenade'], ['Molotov'], ['Decoy Grenade'], ['P250'],
    ['Vandal'], ['Phantom'], ['Sheriff'], ['Operator'], ['Ghost'], ['Reaver Karambit', 'Melee'], ['Something New', 'Sniper'], ['Unknown']];
  for (const [name, category] of named) assert.ok(noticeIcon(weaponIconId({ name, category })), name);
  assert.equal(weaponIconId({ name: 'AK-47' }), 'ak47');
  assert.equal(weaponIconId({ name: 'USP-S' }), 'usp_silencer');
  assert.equal(weaponIconId({ name: 'Five-SeveN' }), 'fiveseven');
  assert.equal(weaponIconId({ name: 'Tec-9' }), 'tec9');
  assert.equal(weaponIconId({ name: 'CZ75-Auto' }), 'cz75a');
  assert.equal(weaponIconId({ name: 'P2000' }), 'hkp2000');
  assert.equal(weaponIconId({ name: 'R8 Revolver' }), 'revolver');
  assert.equal(weaponIconId({ name: 'Reaver Karambit', category: 'Melee' }), 'knife_karambit');
  assert.equal(weaponIconId({ name: 'Mystery', category: 'Sniper' }), 'awp');
  for (const id of ['icon_headshot', 'penetrate', 'noscope', 'smoke_kill', 'blind_kill', 'inairkill', 'icon_suicide']) assert.ok(noticeIcon(id), id);
  for (const icon of Object.values(PLAIN_ICONS)) assert.ok(icon.width > 0 && icon.height > 0 && icon.svg.startsWith('<svg'));
});

test('the game\'s icons take over from the plain drawings when they are on this computer', async () => {
  const own = { width: 50, height: 32, svg: '<svg></svg>' };
  try {
    assert.equal(noticeIcon('ak47'), PLAIN_ICONS.rifle);
    assert.equal(await loadNoticeIcons(async file => { assert.equal(file, 'assets/kill-feed/icons.json'); return Response.json({ ak47: own, awp: { svg: 'no' }, evil: own }); }), true);
    assert.deepEqual([noticeIcon('ak47'), noticeIcon('awp'), noticeIcon('evil')], [own, PLAIN_ICONS.sniper, null]);
    assert.equal(noticeIconUrl('ak47'), iconUrl(own));
    for (const missing of [async () => new Response('', { status: 404 }), async () => { throw new Error('offline'); }, async () => new Response('{')]) {
      assert.equal(await loadNoticeIcons(missing), false);
    }
  } finally { useNoticeIcons({}); }
  assert.equal(noticeIconUrl('ak47'), iconUrl(PLAIN_ICONS.rifle));
});

test('a missing picture of the game gets the drawing of its kind', () => {
  const kinds = { hegrenade2: 'grenade', molotov2: 'grenade', knife_canis: 'knife', m4a1_silencer_off: 'rifle', usp_silencer_off: 'pistol', p2000: 'pistol', c4: 'bomb', defuser: 'mark', kill_pip_default: 'headshot' };
  for (const [file, kind] of Object.entries(kinds)) assert.equal(plainIcon(file), PLAIN_ICONS[kind], file);
});

test('the extracted icons cover every id the feed can name', { skip: !gameFile('assets/kill-feed/icons.json') }, () => {
  const table = JSON.parse(readFileSync(gameFile('assets/kill-feed/icons.json'), 'utf8'));
  try { assert.equal(useNoticeIcons(table), NOTICE_ICON_IDS.length); } finally { useNoticeIcons({}); }
});

test('a notice reads killer, in-air, weapon, no-scope, wallbang, headshot, victim, in the game\'s order', () => {
  const notice = { killer: { name: 'Me', team: 'ct' }, victim: { name: 'Them', team: 't' }, weapon: 'awp', headshot: true,
    penetrate: true, noscope: true, inAir: true, attackerBlind: true, throughSmoke: true, local: 'killer' };
  assert.deepEqual(noticeParts(notice).map(part => part.kind === 'name' ? part.text : part.id),
    ['blind_kill', 'Me', 'inairkill', 'awp', 'noscope', 'smoke_kill', 'penetrate', 'icon_headshot', 'Them']);
  const plain = noticeParts({ killer: { name: 'A', team: 't' }, victim: { name: 'B', team: 'ct' }, weapon: 'ak47' });
  assert.deepEqual(plain.map(part => part.kind === 'name' ? part.text : part.id), ['A', 'ak47', 'B']);
  assert.equal(plain[0].team, 't');
  assert.equal(plain[2].team, 'ct');
  const suicide = noticeParts({ killer: { name: 'A', team: 't' }, victim: { name: 'A', team: 't' }, weapon: 'world', suicide: true });
  assert.deepEqual(suicide.map(part => part.kind === 'name' ? part.text : part.id), ['icon_suicide', 'A']);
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

test('the highlight jump steps through highlights and kills in order and skips plain jumps', () => {
  const replay = { ...take([[0, [100]], [0, [100]], [0, [100]], [0, [0]]]),
    events: [{ tick: 1, type: 'bhop' }, { tick: 2, type: 'jump' }, { tick: 5, type: 'edgebug' }] };
  assert.equal(neighbourHighlight(replay, 0, 1), 1);
  assert.equal(neighbourHighlight(replay, 1, 1), 3);
  assert.equal(neighbourHighlight(replay, 3, 1), 5);
  assert.equal(neighbourHighlight(replay, 5, 1), undefined);
  assert.equal(neighbourHighlight(replay, 5, -1), 3);
  assert.equal(neighbourHighlight(replay, 1, -1), undefined);
});

test('a weapon picture that fails to load is replaced where it stands, and any other image is left to its owner', () => {
  let listen;
  standInForMissingIcons({ addEventListener: (type, run, capture) => { assert.deepEqual([type, capture], ['error', true]); listen = run; } }, slot => slot === 32 ? 'p250' : 'ak47');
  const fail = src => { const event = { target: { src }, stopped: false, stopPropagation() { this.stopped = true; } }; listen(event); return [event.target.src, event.stopped]; };
  assert.deepEqual(fail('sandbox://studio/assets/weapon-icons/32.svg'), [iconUrl(PLAIN_ICONS.pistol), true]);
  assert.deepEqual(fail('sandbox://studio/assets/scaleform/equipment/hegrenade2.svg'), [iconUrl(PLAIN_ICONS.grenade), true]);
  assert.deepEqual(fail('sandbox://studio/assets/map-thumbs/de_nuke.jpg'), ['sandbox://studio/assets/map-thumbs/de_nuke.jpg', false]);
  assert.deepEqual(fail(iconUrl(PLAIN_ICONS.pistol)), [iconUrl(PLAIN_ICONS.pistol), false], 'and a drawing never replaces itself');
});
