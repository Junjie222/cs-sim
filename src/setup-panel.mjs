// The panel that makes maps and more weapons from Counter-Strike 2, the installed one or its files from Steam: where the game was found, what it
// takes, how far it is and what went wrong. Nothing is downloaded before the player presses a button that says so. The work itself is a job of the main
// process (setup-ipc.cjs), so this only asks and shows: a reloaded page finds the job as it is. The pure half (the texts and setupView) decides what is
// said; the DOM half draws it in the lobby's map column, and as one line above the maps while the job runs and the panel is closed. The buy menu has a
// line too, and opens the list of the weapons that are not there in its own place.

const MB = 1024 ** 2;
const GB = 1024 ** 3;
export const SPEAK_EVERY_MS = 5000;

export const isRunning = state => ['tools', 'fetching', 'building'].includes(state?.phase);
const isStopped = state => state?.phase === 'cancelled' || state?.phase === 'failed';

export function sizeText(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes >= 10 * GB) return `${Math.round(bytes / GB)} GB`;
  // Below 1 GB in words as Windows does: 0.98 GB would read as less than it is.
  return bytes >= 1000 * MB ? `${(bytes / GB).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / MB))} MB`;
}
/** "About 25 minutes": rounded up, in fives from 20 minutes on. */
export function durationText(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  let minutes = Math.ceil(seconds / 60);
  if (minutes >= 20) minutes = Math.ceil(minutes / 5) * 5;
  if (minutes < 60) return minutes === 1 ? 'About 1 minute' : `About ${minutes} minutes`;
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return `About ${hours} ${hours === 1 ? 'hour' : 'hours'}${rest ? ` ${rest} minutes` : ''}`;
}
export const timeLeftText = seconds => !Number.isFinite(seconds) || seconds < 0 ? ''
  : seconds < 60 ? 'Less than a minute left' : `${durationText(seconds)} left`;

const listText = names => names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
const cleanMessage = error => String(error?.message ?? error ?? '')
  .replace(/^Error invoking remote method '[^']+': /, '').replace(/^(?:[A-Z]\w*)?Error: /, '').trim();
/** "31%, about 16 minutes left" */
const progressText = (percent, left) => left ? `${percent}, ${left[0].toLowerCase()}${left.slice(1)}` : percent;
const fraction = state => Math.min(1, Math.max(0, Number(state?.progress) || 0));
const stepText = state => state.label || ({ tools: 'Downloading the tools', fetching: 'Downloading from Steam' }[state.phase] ?? 'Getting ready');
/** "Downloading from Steam, 620 MB of 1.3 GB". The total is not known at first. */
const stepDetail = state => state.bytes ? `${stepText(state)}, ${sizeText(state.bytes.done)} ${state.bytes.total ? `of ${sizeText(state.bytes.total)}` : 'so far'}` : stepText(state);
const isMissing = (row, state) => !row.installed && state?.maps?.[row.code] !== 'done';
/** The second map of the list is offered as soon as the first is ready. After that the player picks one from the list. */
const nextMap = (info, state) => state?.maps?.[info?.maps[0]?.code] === 'done' && info.maps[1] && isMissing(info.maps[1], state) ? info.maps[1] : undefined;
const minutesText = seconds => seconds > 0 ? `${Math.ceil(seconds / 60)} min` : '';
const nameOf = (info, code) => info?.maps.find(row => row.code === code)?.name ?? code;
const readyNames = (info, state) => Object.keys(state?.maps ?? {}).filter(code => state.maps[code] === 'done').map(code => nameOf(info, code));
// Maps that were waited for and are there now. One that was there from the start is no news.
const newlyReady = (before, after) => Object.keys(after?.maps ?? {}).filter(code => after.maps[code] === 'done' && (before?.maps?.[code] ?? 'done') !== 'done');
const newGuns = (before, after) => gunsOf(after, 'done').filter(slot => (before?.weapons?.[slot] ?? 'done') !== 'done');
/** "Mirage and Nuke", and "5 maps" when the names would fill a line. */
const mapText = names => names.length > 3 ? `${names.length} maps` : listText(names);
const MAP_WORDS = { waiting: 'Waiting', building: 'In progress', done: 'Ready to play', failed: 'Not made' };
const GUN_WORDS = { waiting: 'Waiting', building: 'In progress', done: 'Ready', failed: 'Not made' };

const gunsOf = (state, ...steps) => Object.keys(state?.weapons ?? {}).filter(slot => steps.includes(state.weapons[slot])).map(Number);
const gunNames = (info, slots) => slots.map(slot => info?.weapons?.find(row => row.slot === slot)?.name ?? `Weapon ${slot}`);
/** "Galil AR and MP9", and "5 weapons" when the names would fill a line. */
const gunText = (info, slots) => slots.length > 3 ? `${slots.length} weapons` : listText(gunNames(info, slots));
/** The weapons that are not there yet. A library without the set-up's weapons has none to add. */
const missingGuns = (info, state) => (info?.weapons ?? []).filter(row => !row.installed && state?.weapons?.[row.slot] !== 'done');
/** Whether all that is left to do are weapons. */
const forGuns = state => Object.keys(state?.weapons ?? {}).length > 0 && Object.values(state.maps ?? {}).every(step => step === 'done');
const doing = state => forGuns(state) ? 'Adding weapons' : 'Setting up maps';
const NO_ROOM = 'There may not be enough room on this drive. Free up some space first.';
const LATER = 'If you close cs-sim, the work stops, and you can go on later.';
const STEAM_HERE = 'Nothing from Steam, the files are here already';
const AS_READY = 'You can play a map as soon as it is ready.';
/** The parts of the list, as the lobby names them. */
const MAP_KINDS = [{ label: 'Maps', has: code => !code.startsWith('ar_') }, { label: 'Arms race', has: code => code.startsWith('ar_') }];

/**
 * What the open panel says.
 *   mode      'looking' (for the game), 'offer' (it was found), 'steam' (it was not: its files can be downloaded), 'add' (more maps for the running
 *             job), 'weapons' (a list to pick from, from the game or from Steam), 'job' (running, stopped or done)
 *   info      what window.studio.setup.info() answered for the chosen maps
 *   found     the finder's last answer: { ok, folder } or { ok: false, reason, message }
 *   chosen    Set of the ticked map codes
 *   unfolded  all maps are listed, to tick others or several. A new player sees only the first one
 *   state     the job's state
 *   waiting   'start' or 'cancel' while the main process has not answered yet
 *   canClose  the maps behind the panel are worth going back to
 *   guns      Set of the ticked weapons, by their slots
 *   inBuy     the panel is in the buy menu, so a map is open
 *   kinds     how the weapons are grouped: [{ label, has(slot) }]
 * Returns { key, title, text, facts: [{ label, value, links, warn }], groups: [{ label, rows: [{ slot or code, name, note, on, disabled }] }],
 * maps: [{ code, name, note }], bar, after, actions }. `groups` are lists to tick, above all facts.
 * `key` changes when the panel has other parts, not only other words.
 */
export function setupView({ mode, info, found, chosen = new Set(), unfolded = false, state, waiting = '', canClose = false, guns = new Set(), inBuy = false, kinds }) {
  const back = inBuy ? 'Back to your weapons' : 'Back to the maps';
  if (mode === 'weapons') return weaponsView({ info, found, state, waiting, guns, inBuy, kinds });
  if (mode === 'looking') return { key: 'looking', title: 'Looking for Counter-Strike 2', text: 'This takes a moment.', actions: [{ id: 'close', label: 'Cancel' }] };
  if (mode !== 'job') return mapsView({ mode, info, found, chosen, unfolded, state, waiting });
  const maps = [...Object.entries(state.maps ?? {}).map(([code, step]) => ({ code, name: nameOf(info, code),
    note: ['done', 'failed'].includes(step) || isRunning(state) ? MAP_WORDS[step] ?? '' : 'Not finished' })),
  ...Object.entries(state.weapons ?? {}).map(([slot, step]) => ({ code: `weapon-${slot}`, name: gunNames(info, [Number(slot)])[0],
    note: ['done', 'failed'].includes(step) || isRunning(state) ? GUN_WORDS[step] ?? '' : 'Not finished' }))];
  const close = canClose || inBuy ? [{ id: 'close', label: back }] : [], arms = forGuns(state);
  const pick = Object.keys(state.weapons ?? {}).length && missingGuns(info, state).some(row => !['waiting', 'building'].includes(state.weapons[row.slot])) ? [{ id: 'weapons', label: 'More weapons' }] : [];
  if (isRunning(state)) {
    if (!arms && !inBuy && info?.maps.some(row => isMissing(row, state) && !['waiting', 'building'].includes(state.maps[row.code]))) pick.unshift({ id: 'maps', label: 'More maps' });
    // Nobody waits for a bar that does not move.
    const label = state.held ? 'Waiting until you are back in the lobby' : stepDetail(state);
    return { key: `job ${maps.map(row => row.code)} ${canClose} ${pick.map(action => action.id)} ${inBuy}`, title: doing(state), maps,
      text: state.message || (arms && inBuy ? `${state.phase === 'fetching' ? 'The download goes on while you play. ' : ''}${WHEN}` : ''),
      // While it downloads, the MB are those of the download and the bar is that of the whole work.
      bar: { value: fraction(state), label, side: progressText(`${Math.floor(fraction(state) * 100)}${state.phase === 'fetching' ? '% in all' : '%'}`, timeLeftText(state.secondsLeft)) },
      after: arms ? `${inBuy ? '' : `${WAITS} `}${LATER}` : `${AS_READY} ${LATER}`,
      actions: [...close, ...pick, { id: 'cancel', label: waiting === 'cancel' ? 'Stopping' : 'Cancel', disabled: waiting === 'cancel' }] };
  }
  if (isStopped(state)) {
    const failed = state.phase === 'failed';
    // Stopped before the first step: there is nothing to go on from.
    const begun = fraction(state) > 0;
    // Without Steam only an installed game helps.
    const refused = failed && state.reason === 'steam-refused';
    // This version of the game does not have the map, so trying again is no use.
    const again = failed && state.reason === 'no-map' ? { id: 'list', label: 'Choose another map', primary: true } : { id: 'continue', label: waiting === 'start' ? 'Starting' : begun && !refused ? 'Continue' : 'Try again', primary: !refused, disabled: waiting === 'start' };
    // What did not work out is not finished by going on.
    const steps = Object.values(arms ? state.weapons : state.maps ?? {}), left = steps.some(step => ['waiting', 'building'].includes(step)) || !steps.includes('failed');
    if (!left && again.id === 'continue') again.label = waiting === 'start' ? 'Starting' : 'Try again';
    return { key: `stopped ${maps.map(row => row.code)} ${again.id} ${Boolean(state.log)} ${canClose} ${refused} ${Boolean(state.raw)} ${inBuy}`, title: failed ? `${doing(state)} did not finish` : `${doing(state)} was stopped`,
      text: (failed && state.message) || '', maps, after: begun && left && again.id === 'continue' ? 'What is finished is kept. Continue goes on from there.' : '',
      actions: [...(refused ? [{ id: 'folder', label: 'I have CS2, choose its folder', primary: true }] : []), again,
        ...(state.log ? [{ id: 'log', label: 'Open log' }] : []), ...(state.raw ? [{ id: 'discard', label: 'Delete the downloaded files' }] : []), { id: 'close', label: canClose || inBuy ? back : 'Close' }] };
  }
  const ready = readyNames(info, state), arrived = gunsOf(state, 'done');
  return { key: `done ${inBuy}`, title: ready.length ? 'The maps are ready' : 'The weapons are ready', text: [listText([...ready.length > 3 ? [mapText(ready)] : ready, ...gunNames(info, arrived)]), gunsOf(state, 'failed').length && state.message].filter(Boolean).join('. '),
    actions: [{ id: 'close', label: back }] };
}

const WHEN = 'The weapons are made when you are back in the lobby, so that nothing slows the round down.';
const WAITS = 'No weapon is made while you play.';

/** What the ticked maps take, and all maps to tick others. While something is made they are added to it. */
function mapsView({ mode, info, found, chosen, unfolded, state, waiting }) {
  const running = mode === 'add', steam = running ? Boolean(state?.steam) : mode === 'steam';
  // What the game does not have is not offered. One that was picked in the list is named.
  const absent = steam ? [] : found?.absent ?? [], wanted = [...chosen].filter(code => !absent.includes(code)), lost = [...chosen].filter(code => absent.includes(code));
  const busy = row => running && ['waiting', 'building'].includes(state?.maps?.[row.code]), there = row => running ? !isMissing(row, state) : row.installed && !row.extras;
  const listed = info.maps.filter(row => !absent.includes(row.code)), free = listed.filter(row => !there(row) && !busy(row));
  const none = !wanted.length, only = wanted.length === 1 && nameOf(info, wanted[0]), names = mapText(wanted.map(code => nameOf(info, code)));
  const foldable = unfolded || free.some(row => !chosen.has(row.code)) || free.length > 1, allOn = free.every(row => chosen.has(row.code));
  const groups = unfolded ? MAP_KINDS.map(({ label, has }) => ({ label, rows: listed.filter(row => has(row.code)).map(row => ({ code: row.code, name: row.name,
    note: busy(row) ? MAP_WORDS[state.maps[row.code]] : there(row) ? 'Installed' : [sizeText(steam ? row.download : row.size), minutesText(row.seconds)].filter(Boolean).join(', '),
    on: busy(row) || there(row) || chosen.has(row.code), disabled: busy(row) || there(row) })) })).filter(group => group.rows.length) : [];
  const { bytes = 0, have = 0, raw = false, other = false, shared = steam, freeBytes, keptBytes } = info.steam ?? {}, more = have > 0 || !bytes, left = steam && raw && !running;
  const need = steam ? freeBytes : info.freeBytes, short = !none && Number.isFinite(info.diskFree) && need > info.diskFree;
  const room = Number.isFinite(info.diskFree) ? `, ${sizeText(info.diskFree)} free` : '';
  const withShared = `${names}, the common guns, one player for each side, sounds`;
  const from = bytes > 0 ? `About ${sizeText(bytes)} from Steam${have > 0 ? `, ${sizeText(have)} of it is here already` : ''}` : STEAM_HERE;
  const tools = info.bytes > 0 && !running ? `${more ? '. Also' : ', and'} ${sizeText(info.bytes)} of free tools` : '';
  const what = none ? 'None chosen' : info.maps.some(row => only && chosen.has(row.code) && row.extras) ? 'The pictures and sounds that are still missing' : shared ? withShared
    : !steam || running ? names : `${only ? `Only ${only}` : names}. The guns, players and sounds are here already`;
  const time = !(info.seconds > 0) ? '' : !steam ? durationText(info.seconds) : only ? `${durationText(info.seconds)} to make the map${bytes > 0 ? ' after the download' : ''}` : `${durationText(info.seconds)} to make the maps${bytes > 0 ? ', and the downloads on top' : ''}`;
  const facts = [
    { label: steam ? 'Files' : 'Maps', value: what, links: [...foldable ? [{ id: 'more', label: unfolded ? 'Hide the list' : 'More maps' }] : [], ...unfolded && free.length > 1 ? [{ id: 'all', label: allOn ? 'Pick none' : 'Pick all' }] : []] },
    ...none ? [] : [{ label: 'Download', value: !steam ? info.bytes > 0 && !running ? `${sizeText(info.bytes)} of free tools that make the maps` : '' : `${from}${tools}${left && other ? `. What came for something else goes when ${only ? 'this one is' : 'these are'} ready` : ''}`,
      links: left ? [{ id: 'discard', label: other ? 'Delete it now' : 'Delete what is here' }] : [] },
    { label: 'Disk space', value: !(need >= 0) ? '' : steam ? `${sizeText(need)} while it works, ${sizeText(keptBytes)} afterwards${room}` : `${sizeText(need)} needed${room}`, warn: short },
    { label: 'Time', value: time && `${time}, longer on a slower computer` }],
  ].filter(fact => fact.value);
  const title = `${info.maps.some(row => row.installed) || running ? 'Add' : 'Set up'} ${only || 'maps'}`;
  const beside = unfolded ? steam ? 'Beside each map is its download and about how long it takes to make.' : 'Beside each map is the room it takes and about how long it takes to make.' : '';
  // Steam may have it ready soon, or its drive only has to be connected.
  const again = mode === 'steam' && ['updating', 'missing-files', 'away'].includes(found?.reason);
  const why = ['no-steam', 'no-cs2'].includes(found?.reason) || !found?.message ? 'CS2 was not found on this computer.' : found.message;
  const text = running ? '' : steam ? `${why} ${again ? 'Or ' : ''}cs-sim can download the files it needs from Steam, without an account. They come from Valve's servers and stay on this PC.`
    : lost.length ? `CS2 was found in ${found.folder}, but this version of it does not have ${listText(lost.map(code => nameOf(info, code)))}.`
    : `CS2 was found in ${found.folder}. ${info.bytes > 0 ? 'Nothing of the game' : 'Nothing'} has to be downloaded. cs-sim only reads the folder and changes nothing in it.`;
  // The way to the weapons is here too, for a library that can take them.
  const toGuns = !running && missingGuns(info, state).length ? [{ id: 'weapons', label: 'Add weapons instead' }] : [];
  const main = (id, label) => ({ id, label: waiting === 'start' ? 'Starting' : label, primary: true, disabled: none || waiting === 'start' }), close = label => ({ id: 'close', label });
  return { key: `${mode} ${facts.map(fact => [fact.label, fact.links?.map(link => link.id)])} ${groups.map(group => group.rows.map(row => [row.code, row.disabled]))} ${other} ${again} ${toGuns.length}`, title,
    text: [text, beside].filter(Boolean).join(' '), facts, ...(unfolded && { groups }), warn: short,
    after: short ? NO_ROOM : none ? '' : running ? `${only ? 'It comes' : 'They come'} after what is being made now.` : steam && only ? LATER : `${AS_READY} ${LATER}`,
    actions: running ? [main('queue', only ? 'Add it too' : 'Add them too'), close('Back to the maps')]
      : steam ? [main('steam', raw && !other ? 'Continue' : 'Download from Steam'), { id: 'folder', label: 'I have CS2, choose its folder' }, ...(again ? [{ id: 'look', label: 'Look again' }] : []), close('Cancel'), ...toGuns]
      : [main('start', title), { id: 'folder', label: 'Choose another folder' }, close('Cancel'), ...toGuns] };
}

/** The weapons that are not there, to tick several. */
function weaponsView({ info, found, state, waiting, guns, inBuy, kinds = [{ label: 'Weapons', has: () => true }] }) {
  const running = isRunning(state), steam = running ? state.steam : !found?.ok, rows = missingGuns(info, state), picked = rows.filter(row => guns.has(row.slot)).map(row => row.slot);
  const groups = kinds.map(({ label, has }) => ({ label, rows: rows.filter(row => has(row.slot)).map(({ slot, name, download, size }) => {
    const step = state?.weapons?.[slot], busy = running && ['waiting', 'building'].includes(step);
    return { slot, name, note: busy ? GUN_WORDS[step] : sizeText(steam ? download : size), on: busy || guns.has(slot), disabled: busy };
  }) })).filter(group => group.rows.length);
  // What the ticked ones take is asked for after each tick. Until the answer is here the last one stands, and nothing can begin.
  const counted = !info.guns || info.guns.length === picked.length && picked.every(slot => info.guns.includes(slot));
  const { bytes = 0, have = 0, raw = false, other = false, keptBytes, freeBytes } = info.steam ?? {}, some = picked.length > 0 && (counted || info.guns.length > 0), need = steam ? freeBytes : info.freeBytes;
  const short = some && Number.isFinite(info.diskFree) && need > info.diskFree, only = picked.length === 1 && gunNames(info, picked)[0];
  const tools = info.bytes > 0 ? `${sizeText(info.bytes)} of free tools` : '', from = bytes > 0 ? `About ${sizeText(bytes)} from Steam${have > 0 ? `, ${sizeText(have)} of it is here already` : ''}` : STEAM_HERE;
  const left = !running && steam && raw, room = Number.isFinite(info.diskFree) ? `, ${sizeText(info.diskFree)} free` : '';
  // An empty value is not drawn. The rows stay the same, so that the box that was just ticked is not drawn anew under the keyboard.
  const facts = [
    { label: 'Weapons', value: picked.length ? gunText(info, picked) : '' },
    { label: 'Download', value: !some ? '' : steam ? `${from}${tools && `. Also ${tools}`}${left && other ? '. What came for something else goes when this is ready' : ''}` : tools,
      ...(left && { links: [{ id: 'discard', label: other ? 'Delete it now' : 'Delete what is here' }] }) },
    { label: 'Disk space', value: some && need >= 0 ? `${sizeText(need)} while it works, ${sizeText(keptBytes)} afterwards${room}` : '', warn: short },
    { label: 'Time', value: some && info.seconds > 0 ? `${durationText(info.seconds)} to make ${only ? 'it' : 'them'}, longer on a slower computer` : '' },
  ];
  const why = ['no-steam', 'no-cs2'].includes(found?.reason) || !found?.message ? 'CS2 was not found on this computer.' : found.message;
  const again = !running && ['updating', 'missing-files', 'away'].includes(found?.reason);
  const text = steam ? `${running ? '' : `${why} cs-sim can download the files it needs from Steam, without an account. `}The sizes are the downloads.`
    : `${running ? '' : `They are made from CS2 in ${found.folder}. Nothing of the game has to be downloaded. `}The sizes are the room each takes on this drive.`;
  const label = waiting === 'start' ? 'Starting' : running ? only ? 'Add it too' : 'Add them too' : !steam ? only ? `Add ${only}` : 'Add weapons' : left && !other ? 'Continue' : 'Download from Steam';
  return { key: `weapons ${groups.map(group => group.rows.map(row => row.slot))} ${left} ${other} ${running} ${steam} ${again} ${inBuy}`, title: 'More weapons', text, groups, facts,
    after: short ? NO_ROOM : !some ? '' : running ? `${only ? 'It comes' : 'They come'} after what is being made now.` : inBuy ? `${steam && bytes > 0 ? 'The download starts now and goes on while you play. ' : ''}${WHEN}` : `${only ? 'It is in the buy menu when it is' : 'They are in the buy menu when they are'} ready. ${WAITS}`, warn: short,
    actions: [{ id: 'guns', label, primary: true, disabled: !some || !counted || waiting === 'start' }, ...(steam && !running ? [{ id: 'folder', label: 'I have CS2, choose its folder' }] : []),
      ...(again ? [{ id: 'look', label: 'Look again' }] : []), { id: 'close', label: inBuy ? 'Back to your weapons' : 'Back to the maps' }] };
}

/** What stands beside "More weapons" in the buy menu, or ''. */
export function buyNote({ info, state }) {
  const left = gunsOf(state, 'waiting', 'building');
  if (!left.length) return '';
  if (isStopped(state)) return state.phase === 'failed' ? 'Adding weapons did not finish.' : 'Adding weapons was stopped.';
  if (!isRunning(state)) return '';
  if (state.held) return `${gunText(info, left)}: made when you are back in the lobby.`;
  return `${stepDetail(state)}, ${Math.floor(fraction(state) * 100)}%.`;
}

/** The line above the maps while the panel is closed, or null: { text, actions }. */
export function setupLine({ info, state }) {
  // Begun before the app was started again. A map that was begun then is gone on with alone, so the weapons are named again when it is ready.
  const begun = ['idle', 'done'].includes(state?.phase) ? (info?.weapons ?? []).filter(row => row.unfinished && !state.weapons?.[row.slot]).map(row => row.slot) : [];
  const open = (info?.maps ?? []).filter(row => row.unfinished).map(row => row.name);
  const half = state?.phase === 'idle' ? [...open.length > 3 ? [mapText(open)] : open, ...begun.length > 3 ? [gunText(info, begun)] : gunNames(info, begun)] : [];
  if (half.length) return { text: `${listText(half)} ${open.length + begun.length > 1 ? 'are' : 'is'} not finished yet.`, actions: [{ id: 'resume', label: 'Continue' }] };
  if (state?.phase === 'idle' && info?.maps.some(row => row.extras)) return { text: 'Some pictures and sounds of the maps are not finished yet.', actions: [{ id: 'resume', label: 'Continue' }] };
  const ready = mapText(readyNames(info, state));
  if (isRunning(state)) {
    return { text: `${doing(state)}. ${stepText(state)}, ${progressText(`${Math.floor(fraction(state) * 100)}%`, timeLeftText(state.secondsLeft))}.`, actions: [{ id: 'show', label: 'Show' }] };
  }
  if (isStopped(state)) return { text: `${doing(state)} ${state.phase === 'failed' ? 'did not finish' : 'was stopped'}.`, actions: [{ id: 'show', label: 'Show' }] };
  const guns = gunsOf(state, 'done'), lost = gunsOf(state, 'failed').length > 0;
  if (state?.phase !== 'done' || !ready && !guns.length && !lost) return null;
  const text = [ready && `${ready} ${readyNames(info, state).length > 1 ? 'are' : 'is'} ready to play.`, guns.length && `${gunText(info, guns)} ${guns.length > 1 ? 'are' : 'is'} in the buy menu now.`, lost && state.message].filter(Boolean).join(' ');
  if (ready && !lost && begun.length) return { text: `${text} ${gunText(info, begun)} ${begun.length > 1 ? 'are' : 'is'} not finished yet.`, actions: [{ id: 'resume', label: 'Continue' }, { id: 'dismiss', label: 'Close' }] };
  if (!ready || lost) return { text, actions: [...(lost && state.log ? [{ id: 'log', label: 'Open log' }] : []), { id: 'dismiss', label: 'Close' }] };
  const next = nextMap(info, state), size = next && state.steam && info.wanted?.join() === next.code ? ` (${sizeText(info.steam?.bytes)})` : '';
  return { text, actions: [...(next ? [{ id: 'add', label: `Add ${next.name}${size}` }] : info.maps.some(row => isMissing(row, state)) ? [{ id: 'list', label: 'Add another map' }] : []), { id: 'dismiss', label: 'Close' }] };
}

/** What a screen reader is told between two states: a finished map or an end comes before a mere step. */
export function spokenChange(before, after, info) {
  const news = newlyReady(before, after);
  if (news.length) return { text: `${listText(news.map(code => nameOf(info, code)))} ${news.length > 1 ? 'are' : 'is'} ready to play.`, important: true };
  const guns = newGuns(before, after);
  if (guns.length) return { text: `${gunText(info, guns)} ${guns.length > 1 ? 'are' : 'is'} ready.`, important: true };
  if (isStopped(after) && before?.phase !== after.phase) {
    return { text: after.phase === 'failed' ? `${doing(after)} did not finish. ${after.message ?? ''}`.trim() : `${doing(after)} was stopped.`, important: true };
  }
  if (isRunning(after) && (stepText(after) !== (isRunning(before) ? stepText(before) : null))) return { text: `${stepText(after)}.`, important: false };
  return null;
}

/** Says at most one thing every `every` ms: the newest, but an important one is not replaced by a step. */
export function createSpeaker(say, { every = SPEAK_EVERY_MS, now = () => performance.now(), later = setTimeout } = {}) {
  let last = -Infinity;
  let pending = null;
  let timer = false;
  const flush = () => {
    timer = false;
    if (!pending) return;
    last = now();
    say(pending.text);
    pending = null;
  };
  return change => {
    if (!change || (pending?.important && !change.important)) return;
    pending = change;
    const wait = last + every - now();
    if (wait <= 0) flush();
    else if (!timer) { timer = true; later(flush, wait); }
  };
}

// ── DOM ──

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

/**
 * Mounts the panel on the lobby's elements.
 *   api          window.studio.setup, or undefined where there is none (then nothing is ever shown)
 *   root, line   the panel's and the line's box; `live` is a role=status element only a screen reader notices
 *   onChange()   the panel opened or closed, or the job began or ended: lay the lobby out again
 *   onLeave()    the panel closed with the keyboard on it: put it on the maps
 *   onBegin()    a job has just begun
 *   onReady()    a map has just been finished: look for it
 *   onFiles()    pictures and sounds every map shares were added after the first map, or weapons: the page has to read them
 *   onList()     the player wants to pick a map that is not installed: list those too
 *   kinds        how the weapons are grouped, as setupView takes it
 */
export function createSetupPanel({ api, root, line, live, onChange = () => {}, onLeave = () => {}, onBegin = () => {}, onReady = () => {}, onFiles = () => {}, onList = () => {}, kinds, speaker = createSpeaker }) {
  let info = null;
  let state = { phase: 'idle', maps: {} };
  let mode = null;
  let found = null;
  let chosen = new Set();
  let unfolded = false;
  // The panel is about weapons, and which are ticked.
  let arming = false;
  const guns = new Set();
  // Where it is drawn: in the lobby, or in the buy menu (attachBuy), which has a line of its own.
  let box = root;
  let buy = null;
  let playing = null;
  // Weapons were made that this page has not read.
  let unread = false;
  let waiting = '';
  let visible = false;
  let hasMaps = false;
  let dismissed = true;
  // Answers of an earlier look or an earlier choice of maps are dropped.
  let run = 0;
  let asked = 0;
  let drawnKey = '';
  let parts = null;
  const speak = speaker(text => { live.textContent = text; });
  const lineText = el('span'), lineButtons = [1, 2].map(() => {
    const node = el('button', 'setup-link');
    node.type = 'button';
    node.onclick = () => void actions[node.dataset.setup]();
    return node;
  });
  line.append(lineText, ...lineButtons);
  const shown = () => visible || box !== root;

  function build(view) {
    const nodes = [];
    parts = { facts: new Map(), rows: new Map(), notes: new Map(), actions: new Map() };
    const button = ({ id, label, primary }, className = '') => {
      const node = el('button', primary ? 'primary' : className, label);
      node.type = 'button';
      node.dataset.setup = id;
      node.onclick = () => void actions[id]();
      parts.actions.set(id, node);
      return node;
    };
    parts.title = el('h2', 'setup-title');
    parts.title.tabIndex = -1;
    nodes.push(parts.title, parts.text = el('p', 'setup-text'));
    if (view.bar) {
      const row = el('div', 'setup-step');
      row.append(parts.step = el('span'), parts.left = el('span'));
      parts.bar = el('div', 'loading-bar');
      for (const [name, value] of Object.entries({ role: 'progressbar', 'aria-label': 'Setting up maps', 'aria-valuemin': '0', 'aria-valuemax': '100' })) parts.bar.setAttribute(name, value);
      parts.bar.append(parts.fill = el('span'));
      nodes.push(row, parts.bar);
    }
    if (view.maps?.length) {
      // Many maps stand in two columns, or the bar and the buttons would be out of sight.
      const list = el('ul', view.maps.length > 4 ? 'setup-maps is-many' : 'setup-maps');
      list.setAttribute('aria-label', 'What is made');
      for (const { code, name } of view.maps) {
        const item = el('li');
        const note = el('span', 'setup-note');
        parts.notes.set(code, note);
        item.append(el('span', 'setup-map', name), note);
        list.append(item);
      }
      nodes.push(list);
    }
    if (view.groups) {
      const groups = el('div', 'setup-groups');
      for (const { label, rows } of view.groups) {
        // The note of a map has two parts, so there are two columns of them.
        const list = el('ul', rows[0].code ? 'setup-picks is-wide' : 'setup-picks');
        list.setAttribute('aria-label', label);
        for (const { slot, code, name } of rows) {
          const item = el('li'), row = el('label'), box = el('input'), note = el('span', 'setup-note'), ticked = code ? chosen : guns;
          box.type = 'checkbox';
          if (code) box.dataset.setupMap = code; else box.dataset.setupWeapon = String(slot);
          box.onchange = () => {
            if (box.checked) ticked.add(code ?? slot); else ticked.delete(code ?? slot);
            if (code) for (const lost of found?.absent ?? []) chosen.delete(lost);
            draw();
            void count();
          };
          parts.rows.set(String(code ?? slot), { box, note });
          row.append(box, el('span', 'setup-map', name), note);
          item.append(row);
          list.append(item);
        }
        groups.append(el('h3', 'setup-group', label), list);
      }
      nodes.push(groups);
    }
    if (view.facts) {
      const list = el('dl', 'setup-facts');
      for (const { label, links = [] } of view.facts) {
        const value = el('dd');
        const words = el('span');
        value.append(words);
        value.append(...links.map(link => button(link, 'setup-link')));
        const term = el('dt', '', label);
        parts.facts.set(label, { term, value, words });
        list.append(term, value);
      }
      nodes.push(list);
    }
    nodes.push(parts.after = el('p', 'setup-text'));
    const row = el('div', 'setup-actions');
    row.append(...view.actions.map(action => button(action)));
    nodes.push(row);
    if (view.groups) {
      // What the ticked ones take, and the buttons, stay in sight below a long list.
      const foot = el('div', 'setup-foot');
      foot.append(...nodes.splice(3));
      nodes.push(foot);
    }
    box.replaceChildren(...nodes);
  }

  function patch(view) {
    setText(parts.title, view.title);
    for (const [node, text] of [[parts.text, view.text], [parts.after, view.after]]) {
      setText(node, text ?? '');
      node.hidden = !text;
    }
    parts.after.classList.toggle('setup-warn', Boolean(view.warn));
    if (view.bar) {
      const percent = Math.floor(view.bar.value * 100);
      setText(parts.step, view.bar.label);
      setText(parts.left, view.bar.side);
      parts.fill.style.transform = `scaleX(${view.bar.value.toFixed(4)})`;
      parts.bar.setAttribute('aria-valuenow', String(percent));
      parts.bar.setAttribute('aria-valuetext', `${view.bar.label}. ${view.bar.side}`);
    }
    for (const { code, note } of view.maps ?? []) setText(parts.notes.get(code), note);
    for (const { slot, code, note, on, disabled } of view.groups?.flatMap(group => group.rows) ?? []) {
      const row = parts.rows.get(String(code ?? slot));
      setText(row.note, note);
      row.box.checked = on;
      row.box.disabled = disabled;
    }
    for (const { label, value, warn, links = [] } of view.facts ?? []) {
      for (const link of links) setText(parts.actions.get(link.id), link.label);
      const fact = parts.facts.get(label);
      setText(fact.words, value);
      fact.term.hidden = fact.value.hidden = !value;
      fact.value.classList.toggle('setup-warn', Boolean(warn));
    }
    for (const { id, label, disabled } of view.actions) {
      const node = parts.actions.get(id);
      setText(node, label);
      node.disabled = Boolean(disabled);
    }
  }

  function draw() {
    drawBuy();
    if (!shown()) return;
    root.hidden = !mode || box !== root;
    if (mode) {
      const view = setupView({ mode, info, found, chosen, unfolded, state, waiting, canClose: hasMaps, guns, inBuy: box !== root, kinds });
      if (view.key !== drawnKey) {
        const inside = box.contains(document.activeElement), { setupWeapon, setupMap } = inside ? document.activeElement.dataset : {};
        drawnKey = view.key;
        build(view);
        patch(view);
        // The pressed button is gone: the keyboard goes on from the new panel's title, or from the same box of the list.
        const same = parts.rows.get(setupMap ?? setupWeapon)?.box;
        if (inside) (same && !same.disabled ? same : parts.title).focus({ preventScroll: true });
      } else patch(view);
    }
    // An empty list has the button that goes on.
    const short = mode || (dismissed && !isRunning(state)) || (state.phase === 'idle' && !hasMaps) ? null : setupLine({ info, state });
    line.hidden = !short;
    if (short) {
      setText(lineText, short.text);
      lineButtons.forEach((node, index) => {
        const action = short.actions[index];
        node.hidden = !action;
        setText(node, action?.label ?? '');
        node.dataset.setup = action?.id ?? '';
      });
    }
  }

  /** The buy menu's line: the button, and how far the work on weapons is. */
  function drawBuy() {
    if (!buy) return;
    const own = buy.map && info?.maps.find(row => row.id === buy.map);
    const there = Boolean(own?.takes) && (missingGuns(info, state).length > 0 || Object.keys(state.weapons ?? {}).length > 0);
    buy.row.hidden = !there || box !== root;
    if (there) setText(buy.note, buyNote({ info, state }));
  }

  function show(next) {
    const turned = Boolean(next) !== Boolean(mode);
    const inside = box.contains(document.activeElement);
    mode = next;
    if (!mode && box !== root) { leaveBuy(); return; }
    if (turned) onChange();
    draw();
    if (visible && inside && !mode) onLeave();
  }
  /** The buy menu shows its weapons again. */
  function leaveBuy() {
    if (box === root) return;
    const inside = box.contains(document.activeElement);
    run += 1;
    mode = null;
    box.replaceChildren();
    box = root;
    drawnKey = '';
    buy.open(false);
    drawBuy();
    if (inside) buy.button.focus({ preventScroll: true });
  }
  const focusTitle = () => { if (shown() && mode) parts.title.focus({ preventScroll: true }); };

  // What it takes for the ticked maps, or for those that are missing.
  async function count(maps = [...chosen]) {
    const mine = ++asked;
    const next = await (arming && maps ? api.info([], [...guns]) : api.info(maps ?? undefined)).catch(() => null);
    if (mine === asked && next?.available) { info = next; draw(); }
  }
  /** The game was found or not. */
  async function decide(next, still = () => true) {
    found = next;
    await count();
    if (still() && mode) show(arming ? 'weapons' : next.ok ? 'offer' : 'steam');
  }
  async function answer(ask) {
    const mine = ++run;
    let next;
    try { next = await ask(); } catch (error) { next = { ok: false, message: cleanMessage(error) }; }
    if (mine !== run || !mode || !next) return;
    // From a job that stopped, it goes on with its maps.
    if (mode === 'job') resumeWith();
    await decide(next, () => mine === run);
  }
  const unmade = () => Object.keys(state.maps ?? {}).filter(code => state.maps[code] !== 'done');
  const unmadeGuns = () => gunsOf(state, 'waiting', 'building', 'failed');
  function resumeWith() {
    chosen = new Set(unmade());
    arming = !chosen.size && unmadeGuns().length > 0;
    guns.clear();
    if (arming) for (const slot of unmadeGuns()) guns.add(slot);
  }
  const look = () => { show('looking'); return answer(() => api.find()); };
  async function start(details) {
    if (waiting) return;
    waiting = 'start';
    draw();
    try {
      const reply = await api.start(details);
      if (reply && !reply.ok) { waiting = ''; if (mode === 'job') resumeWith(); await decide(reply); }
      else {
        take(await api.state());
        dismissed = false;
        if (!isRunning(state)) show(isStopped(state) ? 'job' : null);
        else if (mode === 'weapons') show('job');
        else if (mode === 'add') { show('job'); onChange(); }
        guns.clear();
        if (state.phase === 'done') onReady();
      }
    } catch (error) {
      waiting = '';
      await decide({ ok: false, message: cleanMessage(error) });
    } finally { waiting = ''; draw(); }
  }

  /** A state of the job, from the main process. */
  function take(next) {
    if (!next) return;
    const before = state;
    state = next;
    const began = isRunning(state) && !isRunning(before);
    const ended = isRunning(before) && !isRunning(state);
    const made = newlyReady(before, state).length > 0;
    if (newGuns(before, state).length) unread = true;
    if (began) { dismissed = false; if (waiting === 'start') waiting = ''; onBegin(); }
    if (ended) waiting = '';
    if (began && mode && mode !== 'job') { run += 1; mode = 'job'; }
    speak(spokenChange(before, state, info));
    // A finished map makes way for itself: the maps come back, and the line tells about the rest.
    if (box !== root) { if (ended && mode === 'weapons') show('job'); }
    // The maps that were just being picked for it are a work of their own now.
    else if (ended && mode === 'add') void look();
    else if ((made && mode === 'job') || (ended && state.phase === 'done')) show(null);
    if (began || ended) onChange();
    // What is installed now, and what the next map takes.
    if (ended && state.phase === 'done') void count(null);
    draw();
    if (made) onReady();
    // Pictures and sounds that all maps share are made after the first one.
    if (before.extras && !state.extras) onFiles();
    if (ended) readAgain();
  }
  /** The page has to start again to see new weapons. Once for all of them, and at the latest when the player is back in the lobby. */
  function readAgain() {
    if (!unread) return;
    unread = false;
    onFiles();
  }

  const actions = {
    close() { run += 1; if (!isRunning(state)) dismissed = true; show(null); },
    folder: () => answer(async () => {
      const next = await api.chooseFolder();
      // Nothing was picked: what stood there stays.
      return next ?? null;
    }),
    look,
    start: () => start({ folder: found.folder, maps: [...chosen].filter(code => !found.absent?.includes(code)) }),
    more() { unfolded = !unfolded; draw(); parts.actions.get('more')?.focus({ preventScroll: true }); },
    all() {
      const free = [...parts.rows].filter(([, { box }]) => !box.disabled).map(([code]) => code);
      chosen = new Set(free.every(code => chosen.has(code)) ? [] : free);
      draw();
      parts.actions.get('all')?.focus({ preventScroll: true });
      void count();
    },
    list() { actions.close(); onList(); },
    maps() { chosen = new Set(); arming = false; unfolded = true; show('add'); focusTitle(); void count(); },
    queue: () => start({ maps: [...chosen] }),
    weapons: () => openGuns(),
    guns: () => start({ ...(isRunning(state) ? {} : found?.ok ? { folder: found.folder } : { steam: true }), weapons: [...guns] }),
    steam: () => start({ steam: true, maps: [...chosen] }),
    continue: () => start({ maps: Object.keys(state.maps ?? {}).length ? Object.keys(state.maps) : unmadeGuns().length ? [] : [...chosen], ...(unmadeGuns().length && { weapons: unmadeGuns() }) }),
    cancel() { waiting = 'cancel'; draw(); api.cancel().catch(() => { waiting = ''; draw(); }); },
    log: () => api.openLog().catch(error => { live.textContent = cleanMessage(error); }),
    show() { show('job'); focusTitle(); },
    resume: () => info.maps.some(row => row.unfinished || row.extras) ? open(row => row.unfinished || row.extras) : openGuns(info.weapons.filter(row => row.unfinished).map(row => row.slot)),
    add() { const next = nextMap(info, state); if (next) return open(row => row === next); },
    async discard() {
      try {
        await api.discard();
        state = await api.state();
        if (mode === 'job') { dismissed = true; show(null); }
        await count(mode ? undefined : null);
        onChange();
      } catch (error) { live.textContent = cleanMessage(error); }
    },
    dismiss() { dismissed = true; draw(); },
  };
  const onKey = event => {
    if (event.key !== 'Escape' || !(mode === 'job' ? hasMaps : mode)) return;
    event.preventDefault();
    event.stopPropagation();
    actions.close();
  };
  root.addEventListener('keydown', onKey);

  async function open(wanted) {
    if (!info) return;
    arming = false;
    const rows = info.maps.filter(row => (!row.installed || row.extras) && wanted(row));
    if (isRunning(state)) {
      // One that is not among those of the job can be added to it.
      const fresh = rows.filter(row => ['failed', undefined].includes(state.maps?.[row.code]));
      if (fresh.length) { run += 1; chosen = new Set(fresh.map(row => row.code)); unfolded = false; }
      show(fresh.length ? 'add' : 'job');
      focusTitle();
      if (fresh.length) await count();
      return;
    }
    chosen = new Set(rows.map(row => row.code));
    unfolded = false;
    const looked = look();
    focusTitle();
    await looked;
  }
  /** The list of weapons, with these ticked. While something is made they are added to it, from the same files. */
  async function openGuns(slots = []) {
    if (!info) return;
    arming = true;
    guns.clear();
    for (const slot of slots) guns.add(slot);
    const looked = isRunning(state) ? (run += 1, show('weapons'), count()) : look();
    focusTitle();
    await looked;
  }
  return {
    /** Asks what can be made and how far a running job is. */
    async begin() {
      if (!api) return;
      info = await api.info().catch(() => null);
      if (!info?.available) { info = null; return; }
      api.onState(take);
      void api.playing?.(Boolean(playing))?.catch?.(() => {});
      state = await api.state().catch(() => state);
      dismissed = state.phase === 'idle' && !info.maps.some(row => row.unfinished || row.extras) && !info.weapons?.some(row => row.unfinished);
    },
    get open() { return Boolean(mode) && box === root; },
    /** The button that starts it belongs in the empty list: it is possible here, and not already under way. */
    get offered() { return Boolean(info) && !isRunning(state); },
    /** Maps can be made here at all, also while one is. */
    get available() { return Boolean(info); },
    /** A map is being made, or was when the job stopped: its pack is not whole yet. `id` is the catalogue's. */
    making: id => (info?.maps ?? []).some(row => row.id === id && (state.maps?.[row.code] ?? (row.unfinished ? 'building' : 'done')) !== 'done'),
    makes: id => (info?.maps ?? []).some(row => row.id === id),
    /** Something is being picked: starting the page again would lose it. */
    get picking() { return ['offer', 'steam', 'add', 'weapons'].includes(mode); },
    /** Opens the panel for one map code. Without one for the maps that were begun, or the first that is missing: a new player starts with one and picks more when they want them. */
    show: code => open(row => code ? row.code === code : info.maps.some(other => other.unfinished) ? row.unfinished : row === info.maps.find(other => !other.installed)),
    /** The buy menu's places: { row, button, note } is its line, `host` where the list is drawn, open(on) makes room for it. */
    attachBuy(places) {
      buy = { ...places, map: null };
      buy.button.onclick = () => {
        if (box !== root) return;
        box = buy.host;
        drawnKey = '';
        buy.open(true);
        const own = Object.keys(state.weapons ?? {}).length > 0 && (isRunning(state) || isStopped(state));
        if (own) { show('job'); focusTitle(); } else void openGuns();
      };
    },
    /** Called whenever the buy menu is drawn, with the map that is open. */
    updateBuy(map) { if (buy) { buy.map = map; drawBuy(); } },
    /** The buy menu closed, or shows another category. */
    closeBuy: leaveBuy,
    /** Escape in the buy menu goes back to its weapons first. False when they are what it shows. The page asks, because it hears the key before the list does. */
    escapeBuy() {
      if (box === root) return false;
      actions.close();
      return true;
    },
    /** Called with the lobby's state on every page refresh. `playing`: a map or a take is open. */
    update(next) {
      if (playing !== Boolean(next.playing)) {
        playing = Boolean(next.playing);
        if (info) void api.playing?.(playing)?.catch?.(() => {});
        if (!playing) readAgain();
      }
      const opened = next.visible && !visible;
      ({ visible, hasMaps } = next);
      // With nothing else to see, a running or stopped job is shown whole.
      if (opened && !mode && !hasMaps && !dismissed && state.phase !== 'idle') mode = 'job';
      draw();
    },
  };
}
