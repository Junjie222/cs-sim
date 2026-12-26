import { noticeIconUrl } from './kill-notice.mjs';
import { roundRandom } from './match.mjs';

// Cosmetic teammates only. Reusing the round seed keeps the count stable across HUD switches.
export const scoreboardAllyCount = match => 1 + Math.floor(roundRandom(match, 517) * 5);
export function scoreboardAllies(match) {
  return Array(scoreboardAllyCount(match)).fill(match.health > 0);
}

/** Presentation for the standalone tactical HUD. Match teams are relative to the player. */
export function tacticalSides(team, allyScore, enemyScore, allies, enemies) {
  const own = { score: allyScore, players: allies };
  const other = { score: enemyScore, players: enemies };
  return team === 'ct' ? [own, other] : [other, own];
}

export function tacticalSlots(loadout) {
  const { primaryWeapon, sidearmWeapon, meleeWeapon, grenadeWeapon } = loadout;
  return [loadout.pistolRound || primaryWeapon === sidearmWeapon ? null : primaryWeapon,
    sidearmWeapon, meleeWeapon, grenadeWeapon];
}

export function tacticalLabel(base, finish) {
  if (!finish || finish.toLowerCase() === base.toLowerCase()) return base;
  return finish.includes('|') || finish.toLowerCase().includes(base.toLowerCase()) ? finish : base + ' | ' + finish;
}

function text(node, value) {
  const next = String(value);
  if (node.textContent !== next) node.textContent = next;
}
function hide(node, value) {
  if (node.hidden !== value) node.hidden = value;
}

export function createTacticalHud(root) {
  const get = key => root.querySelector('#sf-' + key);
  const radar = get('radar');
  const rows = Array.from({ length: 4 }, (_, i) => {
    const row = document.createElement('div');
    row.className = 'sf-slot';
    const image = document.createElement('img');
    // Without the game's picture the weapon's name stands there.
    image.onerror = () => hide(image, true);
    image.alt = '';
    const key = document.createElement('b');
    key.textContent = String(i + 1);
    const label = document.createElement('span');
    row.append(image, key, label);
    get('slots').append(row);
    return { row, image, label };
  });
  const teams = ['ct', 't'].map(side => ({ score: get(side + '-score'), roster: get(side) }));
  const ammo = get('ammo'), mag = get('mag'), reserve = get('reserve');
  const health = get('health'), armor = get('armor'), cash = get('cash');
  const vitals = get('vitals'), kills = get('kills'), result = get('result'), counter = get('counter');
  const bullets = Array.from({ length: 5 }, () => get('rounds').appendChild(document.createElement('i')));
  let previousHealth, previousAmmo, previousWeapon, previousScale;

  function roster({ score, roster }, side) {
    text(score, side.score);
    text(roster, side.players.reduce((total, alive) => total + Number(Boolean(alive)), 0));
  }

  function render({ scale, solo, sides, money, loadout, item, armorValue, labelFor, iconFor, killCount, winner }) {
    if (scale !== previousScale) {
      root.style.setProperty('--sf-scale', scale);
      previousScale = scale;
    }
    hide(cash, solo);
    hide(counter, solo);
    if (!solo) {
      text(cash.firstElementChild, '$' + money);
      teams.forEach((team, i) => roster(team, sides[i]));
    }
    hide(result, !winner || solo);
    if (winner) {
      text(result.firstElementChild, winner);
      text(result.lastElementChild, 'Round ' + loadout.round + '  /  ' + killCount + ' eliminations  /  Enter to continue');
    }
    const hp = Math.max(0, Math.ceil(loadout.health));
    if (hp < previousHealth) vitals.animate([{ backgroundColor: '#c33636aa' }, { backgroundColor: 'transparent' }], 400);
    previousHealth = hp;
    for (const [node, value] of [[health, hp], [armor, armorValue]]) {
      text(node.firstElementChild, value);
      const bar = node.lastElementChild;
      if (bar.value !== value) bar.value = value;
    }
    health.classList.toggle('critical', hp <= 30);
    tacticalSlots(loadout).forEach((slot, index) => {
      const { row, image, label } = rows[index];
      hide(row, !Number.isInteger(slot));
      if (row.hidden) return;
      const name = labelFor(slot);
      if (row.slotId !== slot || label.textContent !== name) {
        row.slotId = slot;
        text(label, name);
        const icon = iconFor(slot);
        hide(image, !icon);
        if (icon) image.src = icon;
        row.classList.toggle('finish', name.includes('|'));
      }
      row.classList.toggle('selected', loadout.weapon === slot);
    });
    const firearm = !item.melee && item.category !== 'Grenade';
    hide(ammo, !firearm);
    if (firearm) {
      text(mag, loadout.ammo);
      text(reserve, '/' + loadout.reserve);
      ammo.classList.toggle('critical', loadout.ammo <= Math.ceil(item.magazine / 4));
      ammo.classList.toggle('loading', Boolean(loadout.reloading));
      bullets.forEach((bullet, i) => bullet.classList.toggle('spent', i >= loadout.ammo));
      if (previousWeapon === loadout.weapon && previousAmmo > loadout.ammo) {
        mag.animate([{ opacity: 0.45 }, { opacity: 1 }], 105);
      }
    }
    previousAmmo = loadout.ammo;
    previousWeapon = loadout.weapon;
    const count = Math.min(5, killCount);
    while (kills.childElementCount > count) kills.lastElementChild.remove();
    while (kills.childElementCount < count) {
      const pip = new Image();
      pip.alt = '';
      pip.onerror = () => { pip.onerror = null; pip.src = noticeIconUrl('icon_headshot'); };
      pip.src = 'assets/scaleform/ui/kill_pip_default.svg';
      kills.append(pip);
    }
  }
  return { root, render, delta: get('delta'), map: { canvas: radar, context: radar.getContext('2d'), wrap: get('map'), callout: get('location') } };
}
