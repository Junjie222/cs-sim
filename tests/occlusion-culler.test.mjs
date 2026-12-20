import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Frustum, Matrix4, Mesh, PerspectiveCamera, Vector3 } from 'three';
import { buildOcclusionClusters, createOcclusionCuller, CUBE_INDICES, CUBE_VERTICES, queryBudget } from '../src/occlusion-culler.mjs';

function makeMockWebGL2(queryResultFn) {
  let nextQuery = 1;
  const queryMap = new Map();
  let deleted = 0;
  let boxMin = null;
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    ARRAY_BUFFER: 5, ELEMENT_ARRAY_BUFFER: 6, STATIC_DRAW: 7, FLOAT: 8,
    TRIANGLES: 9, UNSIGNED_SHORT: 10, DEPTH_TEST: 11, LEQUAL: 12, CULL_FACE: 13,
    ANY_SAMPLES_PASSED_CONSERVATIVE: 14, QUERY_RESULT_AVAILABLE: 15, QUERY_RESULT: 16,
    createShader: () => ({}),
    shaderSource() {},
    compileShader() {},
    getShaderParameter: () => true,
    deleteShader() {},
    createProgram: () => ({}),
    attachShader() {},
    linkProgram() {},
    getProgramParameter: () => true,
    deleteProgram() {},
    getUniformLocation: (_p, name) => name,
    createVertexArray: () => ({}),
    bindVertexArray() {},
    deleteVertexArray() {},
    createBuffer: () => ({}),
    bindBuffer() {},
    bufferData() {},
    deleteBuffer() {},
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    useProgram() {},
    uniformMatrix4fv() {},
    uniform3f(name, x, y, z) {
      if (name === 'uMin') boxMin = [x, y, z];
    },
    colorMask() {},
    depthMask() {},
    enable() {},
    disable() {},
    depthFunc() {},
    cullFace() {},
    frontFace() {},
    drawElements() {},
    createQuery: () => {
      const q = { id: nextQuery++ };
      queryMap.set(q, 1);
      return q;
    },
    beginQuery(_target, q) {
      queryMap.set(q, queryResultFn(q, boxMin));
    },
    endQuery() {},
    getQueryParameter(q, pname) {
      if (pname === gl.QUERY_RESULT_AVAILABLE) return true;
      if (pname === gl.QUERY_RESULT) return queryMap.get(q) ?? 1;
      return 0;
    },
    deleteQuery() { deleted += 1; },
  };
  const renderer = {
    getContext: () => gl,
    state: { reset() {} },
  };
  return { gl, renderer, getDeleted: () => deleted };
}

test('buildOcclusionClusters groups room-sized meshes and keeps huge structural meshes always frustum-only', () => {
  const smallBox = new Box3(new Vector3(0, 0, -25), new Vector3(4, 3, -21));
  const hugeBox = new Box3(new Vector3(-40, 0, -40), new Vector3(40, 20, 40));
  const entries = [
    { mesh: new Mesh(), boxes: [smallBox], unionBox: smallBox },
    { mesh: new Mesh(), boxes: [hugeBox], unionBox: hugeBox },
  ];
  const { clusters, alwaysEntries } = buildOcclusionClusters(entries);
  assert.equal(clusters.length, 1);
  assert.equal(alwaysEntries.length, 1);
  assert.equal(alwaysEntries[0], entries[1]);
});

test('defer later queries while GPU is busy and discard stale results when disabled', () => {
  const entries = [-12, 12].map(x => {
    const box = new Box3(new Vector3(x, 0, -30), new Vector3(x + 2, 3, -26));
    return { mesh: new Mesh(), boxes: [box], unionBox: box };
  });
  const culler = createOcclusionCuller(entries);
  const camera = new PerspectiveCamera(70, 1, 0.1, 200);
  camera.updateMatrixWorld();
  const frustum = new Frustum().setFromProjectionMatrix(camera.projectionMatrix);
  const { gl, renderer } = makeMockWebGL2(() => false);
  const begin = (enabled = true) => culler.beginFrame(renderer, camera, frustum, enabled);
  begin();
  begin();
  culler.issueQueries(renderer, camera);
  const issued = culler.stats().issuedQueries;
  assert.ok(issued >= 2);
  const read = gl.getQueryParameter;
  let polls = 0;
  let ready = false;
  gl.getQueryParameter = (q, param) => {
    if (param === gl.QUERY_RESULT_AVAILABLE) {
      polls++;
      return ready;
    }
    return read(q, param);
  };
  begin();
  assert.equal(polls, 1);
  begin(false);
  ready = true;
  const { clusters } = begin();
  assert.equal(polls, 1 + issued);
  assert.ok(clusters.every(c => !c.occluded && c.children.every(child => !child.occluded)));
  culler.dispose();
});

test('createOcclusionCuller culls occluded sub-clusters and restores visibility when samples pass', () => {
  const box = new Box3(new Vector3(-2, 0, -30), new Vector3(2, 3, -26));
  const entry = { mesh: new Mesh(), boxes: [box], unionBox: box };
  const culler = createOcclusionCuller([entry]);
  const camera = new PerspectiveCamera(70, 1, 0.1, 200);
  camera.position.set(0, 1.5, 0);
  camera.updateMatrixWorld();
  const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));

  let passSamples = false;
  const { renderer, getDeleted } = makeMockWebGL2(() => passSamples);

  // Frame 1: not yet queried -> visible, and tested at once because it just came into view
  let state = culler.beginFrame(renderer, camera, frustum, true);
  assert.equal(state.enabled, true);
  assert.equal(state.clusters[0].children[0].occluded, false);
  culler.issueQueries(renderer, camera);
  assert.equal(culler.stats().issuedQueries, 1);

  // Frame 2: one empty answer is not enough: a passing smoke or player must not hide the room behind it
  state = culler.beginFrame(renderer, camera, frustum, true);
  assert.equal(state.clusters[0].children[0].occluded, false);
  culler.issueQueries(renderer, camera);

  // Frame 3: the second empty answer in a row hides it
  state = culler.beginFrame(renderer, camera, frustum, true);
  assert.equal(state.clusters[0].children[0].occluded, true);
  assert.equal(culler.stats().totalClusters, 1);

  // Now samples pass -> re-querying restores visibility
  passSamples = true;
  culler.issueQueries(renderer, camera);
  state = culler.beginFrame(renderer, camera, frustum, true);
  assert.equal(state.clusters[0].children[0].occluded, false);

  culler.dispose();
  assert.ok(getDeleted() >= 1);
});

test('every test-box face winds counter-clockwise seen from outside, so drawing front faces only is safe', () => {
  const corner = i => new Vector3(CUBE_VERTICES[i * 3], CUBE_VERTICES[i * 3 + 1], CUBE_VERTICES[i * 3 + 2]);
  const centre = new Vector3(0.5, 0.5, 0.5);
  assert.equal(CUBE_INDICES.length, 36);
  for (let t = 0; t < CUBE_INDICES.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map(k => corner(CUBE_INDICES[t + k]));
    const normal = b.clone().sub(a).cross(c.clone().sub(a));
    const outward = a.clone().add(b).add(c).divideScalar(3).sub(centre);
    assert.ok(normal.dot(outward) > 0, `triangle ${t / 3} faces inward`);
  }
});

test('the query budget grows with the nodes in view, within fixed bounds', () => {
  assert.equal(queryBudget(0), 72);
  assert.equal(queryBudget(400), 100);
  assert.equal(queryBudget(5000), 192);
});

// One node per coarse cluster on a 20 m grid in front of a distant camera, all in view.
function gridEntries(columns, rows) {
  const entries = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const x = column * 20 + 5, z = -row * 20 - 5;
      const box = new Box3(new Vector3(x, 0, z - 2), new Vector3(x + 2, 3, z));
      entries.push({ mesh: new Mesh(), boxes: [box], unionBox: box });
    }
  }
  return entries;
}

test('hidden nodes beyond one frame of budget are all retested, not only the first ones in the list', () => {
  const entries = gridEntries(20, 15);
  const culler = createOcclusionCuller(entries);
  const camera = new PerspectiveCamera(90, 1, 0.1, 3000);
  camera.position.set(200, 1.5, 400);
  camera.updateMatrixWorld();
  const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  // The first 200 nodes stay hidden behind something; the last 100 come into plain view once `opened`.
  let opened = false;
  const lateRow = -10 * 20 - 5;
  const { renderer } = makeMockWebGL2((_q, min) => opened && min[2] + 2 < lateRow + 1);
  const frame = () => {
    const state = culler.beginFrame(renderer, camera, frustum, true);
    culler.issueQueries(renderer, camera);
    return state;
  };
  let state = frame();
  assert.ok(culler.stats().issuedQueries > 72, 'the budget follows the 600 nodes in view');
  // Start from everything hidden, as after walking past a wall: more hidden nodes than one frame can retest.
  state = frame();
  const children = state.clusters.map(c => c.children[0]);
  for (const child of children) Object.assign(child, { occluded: true, emptyAnswers: 2, fresh: false });

  opened = true;
  const late = children.slice(200);
  let frames = 0;
  while (late.some(child => child.occluded) && frames < 20) { state = frame(); frames += 1; }
  assert.ok(late.every(child => !child.occluded), 'every node in view comes back');
  assert.ok(frames <= 4, `came back after ${frames} frames`);
  assert.ok(children.slice(0, 200).every(child => child.occluded));
  culler.dispose();
});

test('a fast turn keeps nodes hidden that were wholly on screen and resets those seen only in part', () => {
  const box = (x0, x1) => new Box3(new Vector3(x0, 0, -42), new Vector3(x1, 3, -38));
  const whole = box(-1, 1);
  const edge = box(21, 30);
  const culler = createOcclusionCuller([whole, edge].map(b => ({ mesh: new Mesh(), boxes: [b], unionBox: b })));
  const camera = new PerspectiveCamera(60, 1, 0.1, 200);
  camera.position.set(0, 1.5, 0);
  const frustum = new Frustum();
  const aim = yaw => {
    camera.rotation.set(0, yaw, 0);
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  };
  const { renderer } = makeMockWebGL2(() => false);
  aim(0);
  let state;
  for (let i = 0; i < 4; i += 1) {
    state = culler.beginFrame(renderer, camera, frustum, true);
    culler.issueQueries(renderer, camera);
  }
  const [wholeNode, edgeNode] = state.clusters.map(c => c.children[0]);
  assert.equal(wholeNode.occluded, true);
  assert.equal(edgeNode.occluded, true);

  // 25 degrees to the right in one frame: both stay in view.
  aim(THREE_DEG * -25);
  culler.beginFrame(renderer, camera, frustum, true);
  assert.equal(wholeNode.inFrustum && edgeNode.inFrustum, true);
  assert.equal(wholeNode.occluded, true, 'turning on the spot cannot reveal a box that was hidden whole');
  assert.equal(edgeNode.occluded, false, 'the part that was off screen may be in view now');
  culler.dispose();
});
const THREE_DEG = Math.PI / 180;
