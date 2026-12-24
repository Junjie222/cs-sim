// What you do with the people of a scene (film-actors.mjs): pick them, move them in the picture, give them clips and routes, bring in other
// takes. The recorded player and the bots are there from the start; changing one of them makes a stand-in for him, which Reset takes away
// again. The page is actor-page.mjs, the lanes actor-lane.mjs; what they do is drawn by staged-scene.mjs and staged-actors.mjs.
import { ACTOR_SUBJECT, actorBlocks, actorById, actorTape, addBlock, blockAt, dropBlock, freeActorId, freeTakeId, freezeBlock, freshName, MAX_ACTORS, MAX_TAKES, moveActor, movedPoint,
  normalizeActors, normalizeActorTakes, ownPoint, reverseBlock, sourceSeconds, splitBlock, standInOf, withActor, withoutActors } from './film-actors.mjs';
import { cutPerformance, GAITS, MAX_PACKED_SECONDS, MAX_PERFORMANCE_SECONDS, packPerformance, performanceOf, performanceSeconds, routePerformance } from './actor-performance.mjs';
import { removeActors } from './actor-removal.mjs';
import { createActorLanes } from './actor-lane.mjs';
import { createActorPage } from './actor-page.mjs';
import { stageThings } from './stage-gizmo.mjs';

const TALL = 1.75;
const TAPES = { player: '#ff8080', bot: '#9fb3c8' };

/**
 * `host`: replay(), actors (actor-host.mjs), botCount(), botName(n), camera() of the picture, subjectAt(take seconds, camera) (camera-host.mjs),
 * weapons(kept) [[slot, name]] with the slot `kept` always in it, whyNoActor() why the map can draw nobody or '', finishes(slot) [{ id, name }] or null, agents() [[code, name]] for maps without CS teams, teams() whether the
 * map has CS teams, takes() a promise of [{ name, detail, open() }] with the saved takes, record() starts playing along
 * (layer-session.mjs), playing().
 */
export function createActorTools({ editor, shell, host }) {
  const { registry, notify } = editor;
  const film = () => editor.film;
  const now = () => editor.clock.takeAt(editor.time);
  let picked = null;             // 'player', 'b2' (a bot) or 'a5' (an actor of the film, by its id)
  let point = -1;                // a picked point of the route that is on
  let page = null, lanes = null;

  // ── People ──
  const keyOf = who => who === 'player' ? 'player' : `b${who}`;
  const whoOf = key => key === 'player' ? 'player' : key?.[0] === 'b' ? Number(key.slice(1)) : undefined;
  const actorOf = key => key?.[0] === 'a' ? actorById(film(), Number(key.slice(1))) : key ? standInOf(film(), whoOf(key)) : undefined;
  const recordedName = who => who === 'player' ? 'The player' : host.botName(who) || `Bot ${who + 1}`;
  const nameOf = key => actorOf(key)?.name ?? recordedName(whoOf(key));
  /** The number a camera knows somebody by. */
  const subjectOf = key => { const who = whoOf(key); return who === undefined ? ACTOR_SUBJECT + Number(key.slice(1)) : who === 'player' ? undefined : who; };
  const everybody = () => [...(host.replay() ? ['player'] : []), ...(film().actors ?? []).filter(({ of }) => of === undefined).map(({ id }) => `a${id}`),
    ...Array.from({ length: host.botCount() }, (_, bot) => keyOf(bot))];
  const tapeOf = key => key === 'player' ? TAPES.player : key[0] === 'b' ? TAPES.bot : actorTape({ id: Number(key.slice(1)) });
  const placeOf = (key, t = now()) => host.subjectAt(t, { subject: subjectOf(key) });
  /** The actor behind a name; for somebody recorded the stand-in he would get. */
  const standIn = key => actorOf(key) ?? { id: freeActorId(film()), name: recordedName(whoOf(key)), of: whoOf(key) };
  const tidy = (actor, takes = film().actorTakes) => normalizeActors([actor], takes)?.[0];
  const context = () => ({ replay: host.replay(), takes: film().actorTakes, floor: host.actors.probe.floor });
  /** What he holds and wears now, for the lists of the page. */
  function sampleOf(key, t = now()) {
    const actor = actorOf(key);
    if (actor) return host.actors.scene.personAt({ ...actor, hidden: false }, t);
    return host.actors.scene.personAt({ id: 0, name: '', of: whoOf(key) }, t);
  }
  function pick(key) {
    picked = key;
    point = -1;
    refresh();
  }
  const needPick = () => picked ? true : (notify('Pick somebody under Scene, People first.'), shell.openPage('people'), false);

  /** `make(actor)` answers the actor as he is to be. One labelled step. */
  function change(key, label, make, options) {
    const base = standIn(key), made = base.id && make(base), actor = made && tidy(made);
    return actor ? editor.edit(label, withActor(film(), actor), options) : false;
  }
  /** The clip of somebody at the playhead: { actor, blocks, index, block }; also when he still does what was recorded. */
  function clipHere(key = picked) {
    const actor = key && standIn(key), blocks = actor && actorBlocks(actor, editor.clock.takeSeconds);
    if (!blocks) return null;
    const { block } = blockAt(blocks, now());
    return { actor, blocks, block, index: blocks.indexOf(block) };
  }
  function setBlocks(key, label, blocks, options) {
    return blocks ? change(key, label, ({ blocks: _old, ...actor }) => ({ ...actor, ...(blocks.length && { blocks }) }), options) : false;
  }

  // ── Adding and removing ──
  const room = () => (film().actors ?? []).filter(({ of }) => of === undefined).length < MAX_ACTORS || (notify(`A film has at most ${MAX_ACTORS} actors besides the recorded ones.`), false);
  /** Whether a performance of `seconds` still fits, asked before somebody plays it. Says so when it does not. */
  function roomFor(seconds) {
    if (!room()) return false;
    const kept = normalizeActorTakes(film().actorTakes, film().actors ?? []) ?? [];
    if (kept.length < MAX_TAKES && kept.reduce((sum, { packed }) => sum + packed.count / packed.rate, seconds) <= MAX_PACKED_SECONDS) return true;
    notify('The film has no room for more clips from other takes. Remove some first.');
    return false;
  }
  const onFloor = ({ x, y, z }) => ({ x, y: host.actors.probe.floor(x, y, z) ?? y, z });
  function facesCamera({ x, z }) {
    const { position } = host.camera();
    return Math.atan2(x - position.x, z - position.z);
  }
  function addActor() {
    // Without player files nobody could be drawn.
    const why = host.whyNoActor?.();
    if (why) return notify(why);
    if (!room()) return;
    shell.openPage('people');
    stageThings.pickPoint({ hint: 'Click where the actor stands', done(at) {
      const id = freeActorId(film()), spot = onFloor(at);
      const actor = tidy({ id, name: freshName(film(), 'Actor'), team: host.replay().team === 'ct' ? 't' : 'ct', ...(host.teams() && { weapon: 0 }), spot: { ...spot, yaw: facesCamera(spot) } });
      if (!editor.edit('Add an actor', withActor(film(), actor))) return;
      pick(`a${id}`);
      notify(`${actor.name} is in the scene. Drag the handles, or add a clip or a route.`);
    } });
  }
  function duplicate() {
    if (!needPick() || !room()) return;
    const key = picked, base = standIn(key), place = placeOf(key), sample = sampleOf(key);
    if (!place || !sample) return notify(`${nameOf(key)} is not in the scene at this moment.`);
    const id = freeActorId(film()), { of, ...rest } = base;
    const copy = { ...rest, id, name: freshName(film(), of === 'player' ? 'Player copy' : `${nameOf(key).replace(/ copy( \d+)?$/, '')} copy`), team: sample.team, ...(sample.agentCode && !base.agent && { agent: sample.agentCode }),
      ...(of !== undefined && { blocks: actorBlocks(base, editor.clock.takeSeconds) }) };
    // A step to his right, so there are two to see.
    const actor = tidy(moveActor(copy, place, { x: place.x + Math.cos(place.yaw), y: place.y, z: place.z - Math.sin(place.yaw) }));
    if (!editor.edit('Duplicate', withActor(film(), actor))) return;
    pick(`a${id}`);
    notify(`${actor.name} does the same, a metre to the right.`);
  }
  function remove(key = picked) {
    if (!key) return needPick();
    const actor = actorOf(key);
    if (!actor) return notify(`${nameOf(key)} is as recorded.`);
    editor.edit(actor.of === undefined ? 'Remove actor' : 'Reset', actor.of === undefined ? removeActors(film(), [actor.id], editor.subjectAt) : withoutActors(film(), [actor.id]));
    if (actor.of === undefined) pick(null); else notify(`${recordedName(actor.of)} is as recorded again.`);
  }
  const hide = (key = picked) => key ? change(key, standIn(key).hidden ? 'Show' : 'Hide', ({ hidden, ...actor }) => hidden ? actor : { ...actor, hidden: true }) : needPick();
  function put() {
    if (!needPick()) return;
    const key = picked;
    stageThings.pickPoint({ hint: `Click where ${nameOf(key)} is at this moment`, done(at) {
      const from = placeOf(key);
      if (from) change(key, 'Place', actor => moveActor(actor, from, onFloor(at)));
    } });
  }

  // ── Clips ──
  /** Gives the picked one something to do from the playhead on: of this take ({ own }) or another ({ take }). */
  function addClip(source) {
    const length = sourceSeconds(source, context()), t = now();
    // Somebody of this take does it at the moment he did it, so the two run side by side.
    const from = source.own === undefined ? 0 : Math.min(t, Math.max(0, length - 1));
    if (!(length - from > 0)) return false;
    if (!setBlocks(picked, 'Add a clip', addBlock(standIn(picked).blocks, { t, in: from, len: length - from, ...source }))) return false;
    shell.showTrack('actor1');
    return true;
  }
  /** People of another take as actors from take second `at` on. One edit; answers { count, cut, full } or null: `full` when not all fit. */
  function importPeople(take, whos, { label = 'Import a take', at = now(), name = 'Take', team } = {}) {
    let next = film(), count = 0, last = null, cut = false, full = false;
    // Takes no clip uses any more leave room for these.
    next = { ...next, actorTakes: normalizeActorTakes(next.actorTakes, next.actors ?? []) };
    const own = take.team === 'ct' ? 'ct' : 't', other = own === 'ct' ? 't' : 'ct', [first] = take.frames;
    const allies = first.practiceBots ? 0 : Math.max(0, (first.bots?.length ?? 0) - 5);
    for (const who of whos) {
      if ((next.actors ?? []).filter(({ of }) => of === undefined).length >= MAX_ACTORS) { full = true; break; }
      let performance = performanceOf(take, who);
      if (!performance) continue;
      const long = performanceSeconds(performance) > MAX_PERFORMANCE_SECONDS;
      if (long) performance = cutPerformance(performance, 0, MAX_PERFORMANCE_SECONDS * performance.tickRate);
      const id = freeActorId(next), takeId = freeTakeId(next);
      const actorTakes = [...(next.actorTakes ?? []), { id: takeId, name: who === 'player' ? name : `${name}, bot ${who + 1}`, packed: packPerformance(performance) }];
      // What the film has no room for would be gone when it is saved, so it does not come in at all.
      if (normalizeActorTakes(actorTakes)?.length !== actorTakes.length) { full = true; break; }
      const actor = tidy({ id, name: freshName(next, who === 'player' ? 'Runner' : 'Bot'), team: team ?? (who === 'player' || who < allies ? own : other),
        ...(performance.agentCode && { agent: performance.agentCode }), blocks: [{ t: at, in: 0, len: performanceSeconds(performance), take: takeId }] }, actorTakes);
      if (!actor) continue;
      next = { ...next, actorTakes, ...withActor(next, actor) };
      cut ||= long;
      count++;
      last = id;
    }
    if (!count || !editor.edit(label, { actors: next.actors, actorTakes: next.actorTakes })) return full ? { count: 0, cut, full } : null;
    pick(`a${last}`);
    shell.showTrack('actor1');
    return { count, cut, full };
  }
  const withClip = (label, edit) => () => {
    if (!needPick()) return;
    const here = clipHere(), blocks = here && edit(here);
    if (!blocks || !setBlocks(picked, label, blocks)) notify('There is no clip to change at the playhead.');
  };
  function removeClip(key = picked, index = clipHere(key)?.index) {
    if (!key) return needPick();
    const actor = standIn(key), place = placeOf(key);
    if (!actor.blocks) return notify('There is no clip at the playhead.');
    const rest = dropBlock(actor.blocks, index);
    // Without any clip he stands where he was.
    change(key, 'Remove clip', ({ blocks: _old, ...base }) => rest ? { ...base, blocks: rest } : base.of !== undefined ? base
      : { ...base, spot: { ...ownPoint(base.move, place ?? movedPoint(base.move, { x: 0, y: 0, z: 0 })), yaw: (place?.yaw ?? 0) - (base.move?.turn ?? 0) } });
  }

  // ── Routes ──
  const routeHere = (key = picked) => { const here = key && clipHere(key); return here?.block.route ? here : null; };
  const routeSeconds = points => performanceSeconds(routePerformance({ points }, host.actors.probe.floor));
  function setPoints(key, index, points, label, options) {
    const { blocks } = standIn(key), next = [...blocks];
    next[index] = { ...blocks[index], route: { points }, in: 0, len: routeSeconds(points) };
    return setBlocks(key, label, next, options);
  }
  function drawRoute() {
    if (!needPick()) return;
    const key = picked, here = routeHere();
    let index = here ? here.index : -1;
    stageThings.pickPoint({ many: true, hint: here ? 'Click to go on from the end of the route' : 'Click the way to go. Every click adds a point', done(at) {
      const actor = standIn(key), own = ownPoint(actor.move, onFloor(at)), route = actor.blocks?.[index]?.route;
      if (route) return void setPoints(key, index, [...route.points, own], 'Add route point');
      const from = placeOf(key);
      if (!from) return notify(`${nameOf(key)} is not in the scene at this moment.`);
      const points = [ownPoint(actor.move, from), own], blocks = addBlock(actor.blocks, { t: now(), in: 0, len: routeSeconds(points), route: { points } });
      if (!setBlocks(key, 'Draw a route', blocks)) return;
      index = blocks.findIndex(block => block.route?.points === points);
      shell.openPage('people');
      shell.showTrack('actor1');
    } });
  }
  function changePoint(i, patch) {
    const here = routeHere();
    if (here) setPoints(picked, here.index, here.block.route.points.map((row, n) => n === i ? { ...row, ...patch } : row), 'Change route point');
  }
  function dropPoint(i) {
    const here = routeHere();
    if (!here) return;
    const { points } = here.block.route;
    point = -1;
    if (points.length < 3) removeClip(picked, here.index);
    else setPoints(picked, here.index, points.filter((_, n) => n !== i), 'Remove route point');
  }

  // ── In the picture ──
  const pageOpen = () => shell.showing('people');
  function people() {
    const t = now();
    return everybody().flatMap(key => {
      const place = placeOf(key, t);
      if (!place) return [];
      return [{ key, x: place.x, y: place.y, z: place.z, yaw: place.yaw, label: `${nameOf(key)}${actorOf(key)?.hidden ? ' (hidden)' : ''}`, tape: tapeOf(key), tall: TALL, ground: true }];
    });
  }
  const personMenu = key => {
    const actor = actorOf(key);
    const his = run => () => { pick(key); run(); };
    return [{ label: actor?.hidden ? 'Show' : 'Hide', run: () => hide(key) }, { label: 'Place by clicking', run: his(put) }, { label: 'Draw a route from here', run: his(drawRoute) }, { label: 'Duplicate', run: his(duplicate) },
      { label: 'Camera follows', run: () => { const { rig } = film().camera; editor.follow('Follow', { subject: subjectOf(key), rig: rig === 'own' ? 'orbit' : rig }); shell.openPage('follow'); } }, null,
      { label: whoOf(key) === undefined ? 'Remove' : 'Reset to the recording', disabled: !actor, run: () => remove(key) }];
  };
  stageThings.add({ id: 'actors', shown: pageOpen, things: () => pageOpen() ? people() : [], picked: () => picked ? [picked] : [], pick,
    place(moves, { gesture, label }) {
      let { actors } = film();
      for (const { key, x, y, z, yaw } of moves) {
        const from = placeOf(key), base = standIn(key);
        if (from && base.id) ({ actors } = withActor({ actors }, tidy(moveActor(base, from, { x: x ?? from.x, y: y ?? from.y, z: z ?? from.z, ...(yaw !== undefined && { yaw }) }))));
      }
      editor.edit(label, { actors }, { gesture });
    }, menu: personMenu });
  stageThings.add({ id: 'route', shown: () => pageOpen() && Boolean(routeHere()), picked: () => point >= 0 ? [String(point)] : [],
    things() {
      const here = pageOpen() && routeHere();
      return here ? here.block.route.points.map((row, i) => ({ key: String(i), ...movedPoint(here.actor.move, row), label: String(i + 1), tape: tapeOf(picked), ground: true })) : [];
    },
    pick(key) { point = Number(key); page.refresh(); stageThings.refresh(); },
    place(moves, { gesture, label }) {
      const here = routeHere();
      if (!here) return;
      const points = [...here.block.route.points];
      for (const { key, ...to } of moves) {
        const { x, y, z } = { ...movedPoint(here.actor.move, points[key]), ...to };
        points[key] = { ...points[key], ...ownPoint(here.actor.move, { x, y, z }) };
      }
      setPoints(picked, here.index, points, label, { gesture });
    },
    menu: key => [...Object.entries(GAITS).map(([gait, name]) => ({ label: `${name} from here`, checked: routeHere()?.block.route.points[key]?.gait === gait, run: () => changePoint(Number(key), { gait }) })), null,
      { label: 'Remove this point', run: () => dropPoint(Number(key)) }] });
  let aimPicked = false;
  stageThings.add({ id: 'aim', shown: pageOpen, picked: () => aimPicked ? ['aim'] : [], pick: () => { aimPicked = true; stageThings.refresh(); },
    things() {
      const aim = pageOpen() && actorOf(picked)?.aim;
      if (!aim || aim.x === undefined) { aimPicked = false; return []; }
      return [{ key: 'aim', ...aim, label: `${nameOf(picked)} looks here`, tape: tapeOf(picked) }];
    },
    place: ([{ key, ...to }], { gesture, label }) => change(picked, label, actor => ({ ...actor, aim: { ...actor.aim, ...to } }), { gesture }) });

  // ── Commands ──
  const command = (id, label, section, run, more = {}) => ({ id, label, group: 'Scene', menu: 'scene', section, run, when: () => editor.enabled(), keywords: 'actor person bot', ...more });
  registry.commands.add(
    command('actorAdd', 'Add an actor', 'actors', addActor, { keys: ['Shift+KeyN'] }),
    command('actorLayer', 'Play along as an actor', 'actors', () => host.record(), { keywords: 'layer yourself record overdub', keys: ['Shift+KeyL'] }),
    command('actorImport', 'Import a take as actors', 'actors', () => { shell.openPage('people'); void page.openImports(); }, { keywords: 'ghost merge' }),
    command('actorDuplicate', 'Duplicate actor', 'picked', duplicate, { keywords: 'actor copy clone' }),
    command('actorHide', 'Hide or show actor', 'picked', () => hide()),
    command('actorPlace', 'Place actor by clicking', 'picked', put, { keywords: 'move actor' }),
    command('actorRoute', 'Draw a route', 'picked', drawRoute, { keywords: 'walk run path actor' }),
    command('actorRemove', 'Remove actor, or reset to the recording', 'picked', () => remove()),
    command('actorSplit', 'Split clip', 'clip', withClip('Split clip', ({ blocks }) => splitBlock(blocks, now()))),
    command('actorFreeze', 'Freeze actor for a second', 'clip', withClip('Freeze actor', ({ blocks }) => freezeBlock(blocks, now(), 1))),
    command('actorReverse', 'Play clip backwards', 'clip', withClip('Reverse clip', ({ blocks, index }) => reverseBlock(blocks, index))),
    command('actorDropClip', 'Remove clip', 'clip', () => removeClip()));

  /** What a clip is called. */
  function clipName({ route, own, take }) {
    if (route) return 'Route';
    return own === undefined ? film().actorTakes?.find(({ id }) => id === take)?.name ?? 'Take' : recordedName(own);
  }
  const tools = { editor, shell, host, film, now, get picked() { return picked; }, get point() { return point; }, pick, everybody, actorOf, whoOf, subjectOf, nameOf, recordedName, tapeOf, placeOf, standIn, sampleOf, change,
    clipHere, clipName, setBlocks, addClip, removeClip, importPeople, roomFor, routeHere, changePoint, dropPoint, hide, personMenu, context, keyOfActor: ({ of, id }) => of === undefined ? `a${id}` : keyOf(of) };
  page = createActorPage(tools);
  lanes = createActorLanes(tools);
  function refresh() {
    page.refresh();
    lanes.refresh();
    stageThings.refresh();
  }
  editor.onFilm((next, before) => {
    if (!before) { picked = null; point = -1; page.closeImports(); }
    // Not for every other edit: a camera drag must not build the lists again.
    else if (next.actors === before.actors && next.actorTakes === before.actorTakes && next.time === before.time) return;
    refresh();
  });
  shell.onPage(refresh);
  return tools;
}
