import assert from 'node:assert/strict';
import test from 'node:test';
import { CONSOLE_COMMANDS, createDevConsole } from '../src/dev-console.mjs';

function setup(answers = {}) {
  const calls = [];
  const actions = Object.fromEntries(CONSOLE_COMMANDS.filter(command => command.action)
    .map(({ action }) => [action, args => { calls.push([action, ...args]); return answers[action]; }]));
  const log = { textContent: '', scrollTop: 0, scrollHeight: 90 };
  return { calls, log, console: createDevConsole({ log, actions }) };
}

test('every command and its other names run their action', () => {
  const { calls, console } = setup();
  for (const { names, action } of CONSOLE_COMMANDS) {
    for (const name of names) {
      assert.equal(console.run(`  ${name.toUpperCase()} `), true, name);
      if (action) assert.deepEqual(calls.at(-1), [action]);
    }
  }
});

test('an answer is printed, so a refused command says why', () => {
  const { console, log } = setup({ pause: 'Pause works on movement maps.', status: ['map: Mirage', 'tickrate: 128'] });
  console.run('pause');
  console.run('status');
  console.run('noclip');
  assert.deepEqual(console.lines, ['] pause', 'Pause works on movement maps.', '] status', 'map: Mirage', 'tickrate: 128', '] noclip']);
  assert.equal(log.textContent, console.lines.join('\n'));
  assert.equal(log.scrollTop, 90);
});

test('arguments reach the action, help lists every command, clear empties the log', () => {
  const { calls, console } = setup();
  console.run('crosshair CSGO-a-b');
  assert.deepEqual(calls, [['crosshair', 'CSGO-a-b']]);
  console.run('help');
  const help = console.lines.join('\n');
  for (const { names } of CONSOLE_COMMANDS) assert.ok(help.includes(names[0]), names[0]);
  console.run('clear');
  assert.deepEqual(console.lines, []);
  assert.equal(console.run('sv_cheats 1'), false);
  assert.match(console.lines[1], /Unknown command "sv_cheats"/);
  assert.equal(console.run('   '), false);
});

test('a command without an action is caught when the console is made, and the log does not grow for ever', () => {
  assert.throws(() => createDevConsole({ actions: {} }), /has no action/);
  const { console } = setup();
  for (let i = 0; i < 700; i++) console.print(`line ${i}`);
  assert.equal(console.lines.length, 600);
  assert.equal(console.lines.at(-1), 'line 699');
});
