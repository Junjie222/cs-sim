// The actors' lanes: one for everybody of the film who has clips, with the clips as blocks. A block is dragged to move it in time, by its
// ends to trim it, and by its ends with Alt to stretch it. Clips are on take time (film-actors.mjs) and the lane is the film's, so every
// place goes through the film's clock. A drag is one step, and Esc takes it back.
import { blockEnd, blockSeconds, freezeBlock, reverseBlock, slideBlock, sourceSeconds, speedBlock, splitBlock, stretchBlock, trimBlock, MAX_ACTORS } from './film-actors.mjs';
import { openContextMenu } from './context-menu.mjs';
import { laneTime } from './key-lane.mjs';
import { snapTime } from './timeline-snap.mjs';
import { formatTime } from './timecode.mjs';

const EDGE_PIXELS = 7, SNAP_PIXELS = 8, DRAG_PIXELS = 3;
const SPEEDS = [0.25, 0.5, 1, 1.5, 2];
const make = (tag, className, props = {}) => Object.assign(document.createElement(tag), className ? { className } : {}, props);

/** The film's stretches that show take seconds `from` to `to`: [[start, end], ...], more than one with a rewind or a cut in between. */
export function filmStretches(clock, from, to) {
  if (clock.identity) return [[from, to]];
  const rows = [], steps = 600, { duration } = clock;
  const inside = f => { const t = clock.takeAt(f); return t >= from - 1e-6 && t <= to + 1e-6; };
  // Between a point that is in and one that is not, where it changes.
  const edge = (yes, no) => { for (let i = 0; i < 24; i++) { const middle = (yes + no) / 2; if (inside(middle)) yes = middle; else no = middle; } return yes; };
  let start = inside(0) ? 0 : null;
  for (let i = 1; i <= steps; i++) {
    const f = duration * i / steps, before = duration * (i - 1) / steps, now = inside(f);
    if (now && start === null) start = edge(f, before);
    else if (!now && start !== null) { rows.push([start, edge(before, f)]); start = null; }
  }
  if (start !== null) rows.push([start, duration]);
  return rows;
}

export function createActorLanes(tools) {
  const { editor, shell, host } = tools;
  const { registry } = editor;
  const lanes = [];
  const withClips = film => (film.actors ?? []).filter(({ blocks }) => blocks);

  function createLane(order) {
    const id = `actor${order + 1}`;
    let box = null;
    const actor = () => withClips(editor.film)[order];
    const key = () => tools.keyOfActor(actor());
    const total = () => editor.duration;
    const takeAt = clientX => editor.clock.takeAt(laneTime(clientX, box.getBoundingClientRect(), total()));

    function drag(event, index, how) {
      if (event.button !== 0 || !editor.enabled()) return;
      event.preventDefault();
      event.stopPropagation();
      const who = key(), { blocks } = actor(), block = blocks[index], node = event.currentTarget;
      if (tools.picked !== who) tools.pick(who);
      const from = takeAt(event.clientX), startX = event.clientX, gesture = `actor-clip-${who}`;
      const others = [...blocks.filter(row => row !== block).flatMap(row => [row.t, blockEnd(row)]), editor.clock.takeAt(editor.time), 0, editor.clock.takeSeconds, ...host.moments()];
      const seconds = sourceSeconds(block, tools.context()), stretch = event.altKey;
      let moved = false;
      // The lane is drawn anew with every edit, so the drag is followed on the box, which stays.
      box.setPointerCapture?.(event.pointerId);
      const at = value => {
        const reach = SNAP_PIXELS * total() / Math.max(1, box.clientWidth);
        return snapTime(value, others, reach);
      };
      const move = next => {
        if (!moved && Math.abs(next.clientX - startX) < DRAG_PIXELS) return;
        moved = true;
        const shift = takeAt(next.clientX) - from, free = next.shiftKey;
        let made;
        if (how === 'move') {
          let t = block.t + shift;
          if (!free) {
            const head = at(t), tail = at(t + blockSeconds(block));
            t = head.snapped ? head.t : tail.snapped ? tail.t - blockSeconds(block) : t;
          }
          made = slideBlock(blocks, index, t);
        } else {
          const edge = (how === 'start' ? block.t : blockEnd(block)) + shift, t = free ? edge : at(edge).t;
          made = stretch ? stretchBlock(blocks, index, how, t) : trimBlock(blocks, index, how, t, seconds);
        }
        tools.setBlocks(who, how === 'move' ? 'Move clip' : stretch ? 'Stretch clip' : 'Trim clip', made ?? blocks, { gesture });
      };
      const stop = () => {
        for (const [name, run] of [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]]) box.removeEventListener(name, run);
        node.classList.remove('is-held');
      };
      node.classList.add('is-held');
      for (const [name, run] of [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]]) box.addEventListener(name, run);
    }
    function menu(event, index) {
      event.preventDefault();
      event.stopPropagation();
      if (!editor.enabled()) return;
      const who = key(), { blocks } = actor(), block = blocks[index], t = takeAt(event.clientX);
      tools.pick(who);
      const edit = (label, next) => ({ label, disabled: !next, run: () => tools.setBlocks(who, label, next) });
      openContextMenu(event.clientX, event.clientY, [edit('Split here', splitBlock(blocks, t)), edit('Freeze here for a second', freezeBlock(blocks, t, 1)),
        { ...edit('Backwards', reverseBlock(blocks, index)), checked: Boolean(block.reverse) }, null,
        ...(block.hold ? [] : SPEEDS.map(speed => ({ ...edit(`${speed}×`, speedBlock(blocks, index, speed)), checked: Math.abs((block.speed ?? 1) - speed) < 1e-3 }))), null,
        { label: 'Remove this clip', run: () => tools.removeClip(who, index) }]);
    }
    function refresh() {
      const person = actor();
      if (!box || !person || !(total() > 0)) return;
      const who = key(), name = tools.nameOf(who);
      const head = document.querySelector(`.ed-lane-head[data-lane="${id}"]`);
      if (head) {
        head.children[1].textContent = name;
        head.querySelector('.ed-tape')?.style.setProperty('--tape', tools.tapeOf(who));
        head.classList.toggle('is-picked-actor', who === tools.picked);
      }
      const drawn = [];
      person.blocks.forEach((block, index) => {
        const clip = tools.clipName(block);
        for (const [start, end] of filmStretches(editor.clock, block.t, Math.min(blockEnd(block), editor.clock.takeSeconds))) {
          const node = make('div', `shot-block actor-block${block.hold ? ' is-hold' : ''}${who === tools.picked ? ' is-picked' : ''}`);
          node.style.setProperty('--tape', tools.tapeOf(who));
          node.style.left = `${100 * start / total()}%`;
          node.style.width = `${100 * (end - start) / total()}%`;
          node.title = `${clip}, ${formatTime(block.t)} to ${formatTime(blockEnd(block))} of the take. Drag to move, drag an end to trim, Alt and an end to stretch. Right click for more.`;
          node.append(make('span', '', { textContent: `${block.hold ? 'Frozen' : clip}${block.reverse ? ' ◂' : ''}${block.speed ? ` ${Number(block.speed.toFixed(2))}×` : ''}` }));
          node.addEventListener('pointerdown', event => {
            const rect = node.getBoundingClientRect(), edge = Math.min(EDGE_PIXELS, rect.width / 4);
            drag(event, index, event.clientX - rect.left < edge ? 'start' : rect.right - event.clientX < edge ? 'end' : 'move');
          });
          node.addEventListener('pointermove', event => {
            const rect = node.getBoundingClientRect(), edge = Math.min(EDGE_PIXELS, rect.width / 4);
            node.style.cursor = event.clientX - rect.left < edge || rect.right - event.clientX < edge ? 'ew-resize' : 'grab';
          });
          node.addEventListener('contextmenu', event => menu(event, index));
          node.addEventListener('dblclick', () => { tools.pick(who); shell.openPage('people'); });
          drawn.push(node);
        }
      });
      box.replaceChildren(...drawn);
    }
    registry.lanes.add({ id, label: `Actor ${order + 1}`, order: 60 + order, tape: 'var(--ed-text-faint)', shown: film => Boolean(withClips(film)[order]),
      count: () => String(actor()?.blocks.length ?? ''), build(host) { box = make('div', 'actor-blocks'); host.append(box); }, refresh });
    return { refresh };
  }
  return {
    /** Draws the lanes; one more is made when the film has more people with clips than ever before. */
    refresh() {
      const count = Math.min(withClips(editor.film).length, MAX_ACTORS + 10);
      while (lanes.length < count) lanes.push(createLane(lanes.length));
      for (const lane of lanes) lane.refresh();
    },
  };
}
