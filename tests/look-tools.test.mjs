// The Look page's special effects at work on the editor itself, against a stand-in page (fake-dom.mjs).
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createPage } from './fake-dom.mjs';

const first = createPage();
const { createReplayEditor } = await import('../src/replay-editor.mjs');
const { createLookTools } = await import('../src/look-tools.mjs');
const { SHADER_EXAMPLES } = await import('../src/look-shader.mjs');
after(() => first.restore());

let refused = false;
function openLook() {
  const page = createPage(), { element, document } = page, said = [], panels = new Map();
  const camera = element('camera');
  camera.value = 'pov';
  element('ed-graph').hidden = true;
  document.body.classList.add('screen-review');
  const editor = createReplayEditor({ $: element, stage: element('stage'), cameraSelect: camera, enabled: () => true, currentTime: () => 0, seek() {}, duration: () => 10,
    view: () => ({ cameraState: () => ({ x: 0, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90 }), setLook() {} }), changed() {}, notify: text => said.push(text), subjectAt: () => null });
  const add = editor.registry.panels.add;
  editor.registry.panels.add = panel => { panels.set(panel.id, panel); return add.call(editor.registry.panels, panel); };
  editor.loadTake();
  createLookTools({ editor, shell: { openPage() {}, showTrack() {}, searchRows: { add() {} } }, actors: () => [{ id: undefined, name: 'The player' }], subjectAt: () => null, camera: () => null,
    sun: () => null, testShader: () => refused ? [{ line: 1, text: 'no' }] : [], meter: () => null, hold: async run => run(), redraw() {}, kills: () => [] });
  const host = document.createElement('div');
  panels.get('specialEffect').build(host);
  const pick = host.children[0].querySelector('select');
  return { editor, said, host, pick, choose(id) { pick.value = id; pick.dispatchEvent({ type: 'change' }); }, choices: () => pick.children.map(option => option.textContent) };
}

const { editor, said, host, pick, choose, choices } = openLook();

test('a special effect is picked from a list, brings its own sliders and goes again', () => {
  assert.equal(host.querySelectorAll('textarea').length, 0);
  assert.equal(host.querySelectorAll('button').some(button => /file|remove/i.test(button.textContent)), false);
  assert.deepEqual(choices(), ['None', 'Heat view', 'Halftone print', 'Kill ripple']);
  for (const [id, { code }] of Object.entries(SHADER_EXAMPLES)) {
    choose(id);
    assert.equal(editor.film.look.shader, code);
    assert.equal(pick.value, id);
    const shown = host.children.slice(2).filter(row => !row.hidden).map(row => row.querySelector('span').textContent);
    assert.ok(shown.length > 0 && shown.every(Boolean), id);
  }
  choose('');
  assert.equal(editor.film.look.shader, '');
  assert.ok(host.children.slice(2).every(row => row.hidden));
});

test("an older film's own effect stays until it is taken off, and one the graphics card refuses changes nothing", () => {
  editor.updateLook('Own', { shader: 'vec3 final(vec2 uv) { return scene(uv).bgr; }' });
  assert.deepEqual([pick.value, choices().at(-1)], ['film', "This film's own"]);
  choose('film');
  assert.match(editor.film.look.shader, /bgr/);
  choose('');
  assert.equal(editor.film.look.shader, '');
  assert.equal(choices().includes("This film's own"), false);
  refused = true;
  const before = said.length;
  choose('heat');
  assert.deepEqual([editor.film.look.shader, pick.value, said.length - before], ['', '', 1]);
});
