// The developer console (`~`): its log and its commands. The app hands in what each command does; every command must have an
// action when the console is made, so a missing one shows up at startup and in the tests instead of when it is typed.

const MAX_LINES = 600;

/** [names, action, help]. The first name is the one help lists. */
export const CONSOLE_COMMANDS = Object.freeze([
  [['help'], null, 'list the commands'],
  [['clear'], null, 'empty this log'],
  [['cp', 'checkpoint'], 'saveCheckpoint', 'save a checkpoint'],
  [['tp', 'teleport', 'gocheck'], 'loadCheckpoint', 'teleport to the checkpoint'],
  [['prev'], 'previousCheckpoint', 'previous checkpoint'],
  [['next'], 'nextCheckpoint', 'next checkpoint'],
  [['undo'], 'undoTeleport', 'undo the last teleport'],
  [['pause'], 'pause', 'pause or resume (movement maps)'],
  [['r', 'restart'], 'restart', 'restart from the start'],
  [['noclip'], 'noclip', 'fly through walls'],
  [['rethrow', 'sv_rethrow_last_grenade'], 'rethrow', 'throw the last grenade again (Practice)'],
  [['cleargrenades'], 'clearGrenades', 'remove smoke, fire and landing marks'],
  [['crosshair', 'apply_crosshair_code'], 'crosshair', 'crosshair <share code> uses a code, crosshair alone prints yours'],
  [['status'], 'status', 'map, mode and tick rate'],
].map(([names, action, help]) => Object.freeze({ names: Object.freeze(names), action, help })));

/**
 * `actions` maps an action name to a function that gets the command's arguments; a string or list of strings it returns is
 * printed. `log` is the element that shows the lines.
 */
export function createDevConsole({ log = null, actions, commands = CONSOLE_COMMANDS }) {
  const lines = [];
  const byName = new Map();
  for (const command of commands) {
    if (command.action && typeof actions?.[command.action] !== 'function') throw new Error(`The console command ${command.names[0]} has no action.`);
    for (const name of command.names) byName.set(name, command);
  }

  function show() {
    if (!log) return;
    log.textContent = lines.join('\n');
    log.scrollTop = log.scrollHeight;
  }
  function print(entry) {
    lines.push(...(Array.isArray(entry) ? entry : String(entry).split('\n')));
    if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
    show();
  }
  function clear() {
    lines.length = 0;
    show();
  }

  return {
    print, clear, show,
    get lines() { return [...lines]; },
    /** Runs one typed line. */
    run(raw) {
      const text = String(raw ?? '').trim();
      if (!text) return false;
      print(`] ${text}`);
      const [typed, ...args] = text.split(/\s+/);
      const command = byName.get(typed.toLowerCase());
      if (!command) {
        print(`Unknown command "${typed}" (type "help" for commands)`);
        return false;
      }
      if (command.names[0] === 'clear') clear();
      else if (command.names[0] === 'help') print(['Commands:', ...commands.map(({ names, help }) => `  ${names.join(' / ').padEnd(34)} ${help}`)]);
      else {
        const answer = actions[command.action](args);
        if (answer) print(answer);
      }
      return true;
    },
  };
}
