// The Moments section of the outliner: every kill of the take with what made it good, the runs of kills, the runs of movement, and
// buttons that jump to one, mark it or turn the film into a clip of it. What counts as a moment is in take-moments.mjs.
import { openContextMenu } from './context-menu.mjs';
import { clipTime, MOMENT_SHOTS, WHIP_GAP_SECONDS } from './moment-shots.mjs';
import { clipSpan, killTags, MOMENT_FILTERS, takeMoments, takeMovement } from './take-moments.mjs';
import { formatTime } from './timecode.mjs';

export { clipTime };

const el = (tag, className, props = {}) => Object.assign(document.createElement(tag), className ? { className } : {}, props);
/** How long before a kill the playhead lands, to see it come. */
const LEAD_SECONDS = 2;

/**
 * `replay()` is the open take, `weaponName(slot)` and `victimName(bot)` say what a row reads, `scopeOnly(slot)` which guns are meant to
 * be scoped, `showTime()` brings the Speed lane on screen, `shoot(kind, moment, options)` makes a clip with a camera (shot-tools.mjs) and
 * `addToList(moments, name, slow)` puts a clip on the list to render.
 */
export function createMomentsPanel({ $, editor, replay, weaponName, victimName, scopeOnly, showTime, shoot, addToList }) {
  const count = $('ed-moment-count');
  const chips = el('div', 'moments-chips');
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', 'Which kills to list');
  const tabs = el('div', 'moments-chips moments-tabs');
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', 'Kills or movement');
  // A clip slows down on its last kill, or on the hardest trick of a run; its ▾ menu switches that off.
  const slow = { checked: true };
  const list = el('ol', 'ed-ol-list moments-list');
  const empty = el('p', 'ed-ol-empty', { textContent: 'None in this take' });
  $('ed-moments-section').append(tabs, chips, list, empty);
  let filter = 'all';
  // Kills or movement; a take with only one of them shows that one.
  let tab = 'kills';

  const placeOf = t => editor.clock.filmAt(t);
  /** A moment is { moments: [{ t }], at, name, kind }: what the clip covers, where it slows down, and what it is called. */
  function go({ moments, kind }) {
    const at = placeOf(moments[0].t);
    if (at === null) return editor.notify(`The film leaves this ${kind} out. Clip shows it, Whole take brings everything back.`);
    // Through a freeze or slow motion the lead is measured in the film: that is what you watch.
    editor.seek(Math.max(0, at - LEAD_SECONDS));
  }
  function mark({ moments, kind }) {
    const [from, to] = clipSpan(moments, editor.clock.takeSeconds);
    const place = t => editor.clock.place({ t }, { near: true });
    const ends = [place(from), place(to)].sort((a, b) => a - b);
    if (placeOf(moments[0].t) === null || ends[1] - ends[0] < 1 / 64) return editor.notify(`The film leaves this ${kind} out.`);
    editor.editRange(`Mark the ${kind}`, { in: ends[0], out: ends[1] });
    editor.seek(ends[0]);
    editor.notify(`Marked ${formatTime(ends[0])} to ${formatTime(ends[1])}.`);
  }
  function clip({ moments, at, name }) {
    const { takeSeconds } = editor.clock;
    const time = clipTime(editor.film.time, moments, takeSeconds, { slow: slow.checked, at });
    if (!editor.editTime('Make a clip', time)) return editor.notify('The film already is this clip.');
    showTime();
    editor.seek(0);
    editor.notify(`The film is now this clip: ${name}, ${formatTime(editor.duration)}. Undo or Whole take brings the rest back.`);
  }
  /** What else a clip can be: with a camera on it, or as a row of the list to render. */
  function more(moment, event) {
    const box = event.currentTarget.getBoundingClientRect();
    const shots = Object.entries(MOMENT_SHOTS).filter(([id]) => id !== 'whip' || moment.kind === 'kill')
      .map(([id, { label }]) => ({ label, disabled: id === 'whip' && !moment.next, run: () => shoot(id, moment, { slow: slow.checked }) }));
    openContextMenu(box.left, box.bottom + 2, [...shoot ? shots : [], null, addToList && { label: 'Add this clip to the render list', run: () => addToList(moment, slow.checked) },
      null, { label: 'Slow motion in clips', checked: slow.checked, run: () => { slow.checked = !slow.checked; } }].filter(item => item !== undefined));
  }
  const button = (text, title, run) => {
    const node = el('button', 'moments-do', { type: 'button', textContent: text, title });
    node.addEventListener('click', event => { event.stopPropagation(); if (editor.enabled()) run(event); });
    return node;
  };
  function row({ moment, detail, said = detail, className = '' }) {
    const { moments, name } = moment, at = placeOf(moments[0].t);
    const item = el('li', `moments-row${className}${at === null ? ' is-out' : ''}`);
    const main = el('button', 'moments-go', { type: 'button', title: `Go to ${LEAD_SECONDS} s before it` });
    main.append(el('span', 'moments-name', { textContent: name, title: name }), el('span', 'ed-ol-time', { textContent: at === null ? 'cut' : formatTime(at) }));
    main.append(el('span', 'moments-tags', { textContent: detail, title: said }));
    main.addEventListener('click', () => { if (editor.enabled()) go(moment); });
    const acts = el('span', 'moments-acts');
    const other = button('▾', 'Clip with a camera on it, and more', event => more(moment, event));
    other.classList.add('moments-more');
    other.setAttribute('aria-label', 'More ways to clip it');
    acts.append(button('Mark', 'Put the in and out marks around it', () => mark(moment)), button('Clip', 'Make the film just this', () => clip(moment)), other);
    item.append(main, acts);
    return item;
  }
  const chip = (text, pressed, run) => {
    const node = el('button', 'moments-chip', { type: 'button', textContent: text });
    node.setAttribute('aria-pressed', String(pressed));
    node.addEventListener('click', run);
    return node;
  };
  function killRows({ kills, runs }) {
    // A handful of kills is read at a glance; the filters are for a long take.
    chips.hidden = kills.length < 8;
    if (chips.hidden) filter = 'all';
    const filters = MOMENT_FILTERS.map(([id, label, test]) => ({ id, label, found: kills.filter(test) }));
    if (!filters.find(entry => entry.id === filter)?.found.length) filter = 'all';
    chips.replaceChildren(...filters.filter(entry => entry.id === 'all' || entry.found.length).map(({ id, label, found }) =>
      chip(`${label} ${found.length}`, id === filter, () => { filter = id; draw(); })));
    // The kill a whip can go to: the next one, soon after, of somebody else.
    const after = last => kills.find(kill => kill.t > last.t && kill.t - last.t <= WHIP_GAP_SECONDS && kill.bot !== last.bot);
    const moment = (moments, name) => ({ moments, at: moments.at(-1).t, name, kind: 'kill', next: after(moments.at(-1)) });
    return [...(filter === 'all' ? runs.map(run => row({ moment: moment(run.kills, run.title), detail: `${(run.end - run.start).toFixed(1)} s`, className: ' is-run' })) : []),
      ...filters.find(entry => entry.id === filter).found.map(kill => row({ moment: moment([kill], `${victimName(kill.bot)} · ${weaponName(kill.weapon)}`), detail: killTags(kill).join(' · ') }))];
  }
  function moveRows(moves) {
    chips.hidden = true;
    // Beside the buttons only the first few words are seen: the speed comes first.
    return moves.map(run => row({ moment: { moments: run.events, at: run.peak, name: run.title, kind: 'movement' },
      detail: `Top ${run.top} · ${Math.max(1, Math.round(run.end - run.start))} s`, said: `Top speed ${run.top}, ${(run.end - run.start).toFixed(1)} s long`, className: ' is-run' }));
  }
  function draw() {
    const take = replay();
    const found = take ? takeMoments(take, { scopeOnly }) : { kills: [], runs: [] }, moves = take ? takeMovement(take) : [];
    const { kills } = found, both = kills.length > 0 && moves.length > 0;
    const shown = both ? tab : moves.length ? 'movement' : 'kills';
    tabs.hidden = !both;
    tabs.replaceChildren(...both ? [['kills', `Kills ${kills.length}`], ['movement', `Movement ${moves.length}`]].map(([id, label]) => chip(label, id === shown, () => { tab = id; draw(); })) : []);
    list.replaceChildren(...shown === 'movement' ? moveRows(moves) : killRows(found));
    count.textContent = kills.length + moves.length ? String(kills.length + moves.length) : '';
    empty.hidden = kills.length + moves.length > 0;
  }
  // The times on the rows are the film's, so they follow what bends it.
  editor.onFilm((film, before) => { if (!before || film.time !== before.time) draw(); });
  draw();
  return { refresh: draw };
}
