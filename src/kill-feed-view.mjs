// The live kill feed: Counter-Strike 2 death notices in the HUD (styles in styles.css, `.val-killfeed` / `.dn-*`).
// New notices go at the bottom, the oldest drop off the top, and each fades in and out the way the game's do.
import { NOTICE_LIMIT, noticeIconUrl, noticeOpacity, noticeParts, noticeTotalSeconds } from './kill-notice.mjs';

function buildNotice(notice) {
  const element = document.createElement('div');
  element.className = `dn${notice.local === 'killer' ? ' dn-killer' : notice.local === 'victim' ? ' dn-victim' : ''}`;
  const border = document.createElement('div');
  border.className = 'dn-border';
  const background = document.createElement('div');
  background.className = 'dn-bg';
  border.append(background);
  const content = document.createElement('div');
  content.className = 'dn-content';
  for (const part of noticeParts(notice)) {
    if (part.kind === 'icon') {
      const image = document.createElement('img');
      image.className = part.lift ? 'dn-icon air' : 'dn-icon';
      image.src = noticeIconUrl(part.id);
      image.alt = '';
      image.draggable = false;
      content.append(image);
    } else {
      const label = document.createElement('span');
      label.className = part.kind === 'weapon' ? 'dn-name' : `dn-name ${part.team === 'ct' ? 'ct' : 't'}`;
      label.textContent = part.text;
      content.append(label);
    }
  }
  element.append(border, content);
  return element;
}

/**
 * Binds the feed to `container`. `push(notice, now)` adds a notice; `update(now, scale)` fades and drops them as time
 * passes (`now` is any steady clock in seconds, so the feed holds still while the game is paused); `scale` is the stage
 * height / 1080.
 */
export function createKillFeedView(container) {
  const rows = [];
  let shownScale = null;
  return {
    push(notice, now) {
      const element = buildNotice(notice);
      element.style.opacity = '0';
      container.append(element);
      rows.push({ element, born: now, local: notice.local != null });
      while (rows.length > NOTICE_LIMIT) rows.shift().element.remove();
    },
    update(now, scale = 1) {
      if (scale !== shownScale) {
        container.style.setProperty('--kf-s', String(Math.round(scale * 1000) / 1000));
        shownScale = scale;
      }
      for (let index = rows.length - 1; index >= 0; index -= 1) {
        const row = rows[index];
        const age = now - row.born;
        if (age >= noticeTotalSeconds(row.local)) {
          row.element.remove();
          rows.splice(index, 1);
          continue;
        }
        const opacity = String(Math.round(noticeOpacity(age, row.local) * 100) / 100);
        if (row.element.style.opacity !== opacity) row.element.style.opacity = opacity;
      }
    },
    clear() {
      for (const row of rows) row.element.remove();
      rows.length = 0;
    },
    get size() { return rows.length; },
  };
}
