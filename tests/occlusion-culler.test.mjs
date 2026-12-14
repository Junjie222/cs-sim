import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Frustum, Matrix4, Mesh, PerspectiveCamera, Vector3 } from 'three';
import { buildOcclusionClusters, createOcclusionCuller } from '../src/occlusion-culler.mjs';

function makeMockWebGL2(queryResultFn) {
  let nextQuery = 1;
  const queryMap = new Map();
  let deleted = 0;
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
    uniform3f() {},
    colorMask() {},
    depthMask() {},
    enable() {},
    disable() {},
    depthFunc() {},
    drawElements() {},
    createQuery: () => {
      const q = { id: nextQuery++ };
      queryMap.set(q, 1);
      return q;
    },
    beginQuery(_target, q) {
      queryMap.set(q, queryResultFn(q));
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

  // Frame 1: not yet queried -> visible
  let state = culler.beginFrame(renderer, camera, frustum, true);
  assert.equal(state.enabled, true);
  assert.equal(state.clusters[0].children[0].occluded, false);
  culler.issueQueries(renderer, camera);

  // Frame 2: query issues on even frameIndex -> polls on Frame 3
  culler.beginFrame(renderer, camera, frustum, true);
  culler.issueQueries(renderer, camera);

  // Frame 3: query returned 0 samples -> sub-cluster is occluded
  state = culler.beginFrame(renderer, camera, frustum, true);
  assert.equal(state.clusters[0].children[0].occluded, true);
  assert.equal(culler.stats().totalClusters, 1);

  // Now samples pass -> re-querying restores visibility
  passSamples = true;
  culler.beginFrame(renderer, camera, frustum, true);
  culler.issueQueries(renderer, camera);
  state = culler.beginFrame(renderer, camera, frustum, true);
  assert.equal(state.clusters[0].children[0].occluded, false);

  culler.dispose();
  assert.ok(getDeleted() >= 1);
});
