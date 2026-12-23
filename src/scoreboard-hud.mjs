// The Tab scoreboard: both teams with kills, deaths, assists, headshot share and damage. Only players who are really in the
// round are listed. The sandbox has no economy and no network, so there are no money and ping columns.

import { damagePerRound, headshotShare, PLAYER, statsFor } from './match-stats.mjs';

const TEAM_NAMES = Object.freeze({ ct: 'Counter-Terrorists', t: 'Terrorists' });
const COLUMNS = Object.freeze([
  ['K', 'Kills', row => row.kills], ['D', 'Deaths', row => row.deaths], ['A', 'Assists', row => row.assists],
  ['HS%', 'Headshot kills', row => `${row.headshots}%`], ['DMG', 'Damage', row => row.damage], ['ADR', 'Damage per round', row => row.adr ?? '–'],
]);

/**
 * What the board shows. `state` is a match, or the practice range (no score and no rounds). `team` is the player's side and
 * `nameFor` names a bot by its id.
 */
export function scoreboardModel(state, { team = 't', ownName = 'Player', nameFor = id => `Bot ${id}`, title = '' } = {}) {
  const practice = Boolean(state.practice);
  const rounds = practice ? 0 : state.round;
  const rowFor = (id, name, alive, own = false) => {
    const stats = statsFor(state.stats, id);
    return { name, own, alive, kills: stats.kills, deaths: stats.deaths, assists: stats.assists, headshots: headshotShare(stats),
      damage: Math.round(stats.damage), adr: practice ? null : damagePerRound(stats, rounds) };
  };
  const rows = [[rowFor(PLAYER, ownName, state.health > 0, true)], []];
  for (const bot of state.bots ?? []) rows[bot.team === 0 ? 0 : 1].push(rowFor(bot.id, nameFor(bot.id), bot.alive));
  for (const side of rows) side.sort((a, b) => b.kills - a.kills || b.damage - a.damage || a.deaths - b.deaths);
  const enemy = team === 'ct' ? 't' : 'ct';
  const sides = [{ team, score: practice ? null : state.score[0], rows: rows[0] }, { team: enemy, score: practice ? null : state.score[1], rows: rows[1] }];
  if (team !== 'ct') sides.reverse();
  // Practice without targets has nobody on the other side.
  return { title, round: practice ? 'Practice' : `Round ${state.round}`, sides: practice ? sides.filter(side => side.rows.length) : sides };
}

const element = (tag, className, text) => Object.assign(document.createElement(tag), { ...(className && { className }), ...(text !== undefined && { textContent: text }) });

/** The board's panel inside `root`. `render(model)` shows it and `render(null)` hides it. */
export function createScoreboard(root) {
  let shown = null;

  function sideTable({ team, score, rows }) {
    const section = element('section', `sb-side sb-${team}`);
    const head = element('header');
    head.append(element('span', 'sb-team', TEAM_NAMES[team]));
    if (score !== null) head.append(element('strong', 'sb-score', String(score)));
    const table = element('table');
    const names = element('tr');
    names.append(element('th', 'sb-name', 'Player'), ...COLUMNS.map(([label, title]) => Object.assign(element('th', '', label), { title })));
    table.append(names, ...rows.map(row => {
      const line = element('tr', [row.own && 'sb-own', !row.alive && 'sb-dead'].filter(Boolean).join(' '));
      line.append(element('td', 'sb-name', row.name), ...COLUMNS.map(([, , value]) => element('td', '', String(value(row)))));
      return line;
    }));
    section.append(head, table);
    return section;
  }

  return {
    render(model) {
      if (root.hidden !== !model) root.hidden = !model;
      if (!model) return;
      const key = JSON.stringify(model);
      if (key === shown) return;
      shown = key;
      const head = element('header', 'sb-head');
      head.append(element('span', '', model.title), element('span', '', model.round));
      root.replaceChildren(head, ...model.sides.map(sideTable));
    },
  };
}
