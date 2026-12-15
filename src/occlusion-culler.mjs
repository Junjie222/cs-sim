import * as THREE from 'three';

// Conservative 2-level hierarchical WebGL2 hardware occlusion culler for static map scenery.
// Level 1 groups static meshes into room/floor-sized coarse clusters (20m x 8m x 20m).
// Level 2 partitions each coarse cluster into tight sub-clusters (8m x 4m x 8m) so a room corner
// peeking into view does not un-cull every hidden prop behind the wall.
// Queries are strictly budgeted per frame (round-robin) so ANGLE/D3D11 never stalls on query IPC.

const COARSE_XZ = 20;
const COARSE_Y = 8;
const FINE_XZ = 8;
const FINE_Y = 4;
const MAX_OCCLUDABLE_EXTENT = 72;
const COARSE_PAD = 0.45;
const FINE_PAD = 0.30;
const CAMERA_SAFE_MARGIN = 1.4;
const FAST_MOVE_METERS = 1.5;
const FAST_TURN_COS = Math.cos(THREE.MathUtils.degToRad(22));
const VISIBLE_RETEST_FRAMES = 6;
const OCCLUDED_RETEST_FRAMES = 2;
const MAX_QUERIES_PER_FRAME = 72;
const QUERY_PASS_STRIDE = 2;

const CUBE_VERTICES = new Float32Array([
  0, 0, 0,  1, 0, 0,  1, 1, 0,  0, 1, 0,
  0, 0, 1,  1, 0, 1,  1, 1, 1,  0, 1, 1,
]);
const CUBE_INDICES = new Uint16Array([
  0, 2, 1,  0, 3, 2,
  4, 5, 6,  4, 6, 7,
  0, 1, 5,  0, 5, 4,
  2, 3, 7,  2, 7, 6,
  0, 4, 7,  0, 7, 3,
  1, 2, 6,  1, 6, 5,
]);

const VERT_SRC = `#version 300 es
layout(location = 0) in vec3 aPos;
uniform mat4 uViewProj;
uniform vec3 uMin;
uniform vec3 uSize;
void main() {
  gl_Position = uViewProj * vec4(uMin + aPos * uSize, 1.0);
}`;

const FRAG_SRC = `#version 300 es
precision lowp float;
out vec4 outColor;
void main() {
  outColor = vec4(0.0);
}`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createGlResources(gl) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) return null;
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  const ebo = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, CUBE_VERTICES, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, CUBE_INDICES, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
  return {
    gl,
    program,
    vao,
    vbo,
    ebo,
    uViewProj: gl.getUniformLocation(program, 'uViewProj'),
    uMin: gl.getUniformLocation(program, 'uMin'),
    uSize: gl.getUniformLocation(program, 'uSize'),
  };
}

function makeQueryNode(bounds, pad) {
  const paddedBox = bounds.clone().expandByScalar(pad);
  const cameraBox = paddedBox.clone().expandByScalar(CAMERA_SAFE_MARGIN);
  return {
    unionBox: bounds.clone(),
    paddedBox,
    cameraBox,
    min: [paddedBox.min.x, paddedBox.min.y, paddedBox.min.z],
    size: [
      Math.max(0.1, paddedBox.max.x - paddedBox.min.x),
      Math.max(0.1, paddedBox.max.y - paddedBox.min.y),
      Math.max(0.1, paddedBox.max.z - paddedBox.min.z),
    ],
    occluded: false,
    inFrustum: false,
    wasInFrustum: false,
    pending: false,
    query: null,
    lastTestedFrame: -100,
  };
}

/**
 * Builds 2-level spatial occlusion clusters (coarse 20x8x20 -> fine 8x4x8 sub-clusters)
 * from `cullEntries` (`[{ mesh, boxes, unionBox }]`).
 * Oversized structural meshes (> 56m) stay in `alwaysEntries` so they always write depth.
 */
export function buildOcclusionClusters(cullEntries) {
  const byCoarse = new Map();
  const alwaysEntries = [];
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();

  for (let i = 0; i < cullEntries.length; i += 1) {
    const entry = cullEntries[i];
    const bounds = entry.unionBox ?? entry.boxes[0];
    if (!bounds) { alwaysEntries.push(entry); continue; }
    bounds.getSize(size);
    const maxDim = Math.max(size.x, size.y, size.z);
    if (maxDim > MAX_OCCLUDABLE_EXTENT) {
      alwaysEntries.push(entry);
      continue;
    }
    bounds.getCenter(center);
    const coarseKey = `${Math.floor(center.x / COARSE_XZ)},${Math.floor(center.y / COARSE_Y)},${Math.floor(center.z / COARSE_XZ)}`;
    let coarse = byCoarse.get(coarseKey);
    if (!coarse) {
      coarse = { byFine: new Map(), unionBox: bounds.clone(), meshCount: 0 };
      byCoarse.set(coarseKey, coarse);
    } else {
      coarse.unionBox.union(bounds);
    }
    coarse.meshCount += 1;

    // Group meshes into tight 8x4x8 sub-clusters; keep large single meshes (> 14m) in their own sub-cluster
    // so they don't bloat a room sub-cluster's bounding box.
    const fineKey = maxDim > 14
      ? `big:${i}`
      : `${Math.floor(center.x / FINE_XZ)},${Math.floor(center.y / FINE_Y)},${Math.floor(center.z / FINE_XZ)}`;
    let fine = coarse.byFine.get(fineKey);
    if (!fine) {
      fine = { entries: [], unionBox: bounds.clone() };
      coarse.byFine.set(fineKey, fine);
    } else {
      fine.unionBox.union(bounds);
    }
    fine.entries.push(entry);
  }

  const clusters = [];
  for (const coarse of byCoarse.values()) {
    const node = makeQueryNode(coarse.unionBox, COARSE_PAD);
    node.meshCount = coarse.meshCount;
    node.children = [];
    for (const fine of coarse.byFine.values()) {
      const sub = makeQueryNode(fine.unionBox, FINE_PAD);
      sub.entries = fine.entries;
      node.children.push(sub);
    }
    clusters.push(node);
  }
  return { clusters, alwaysEntries };
}

export function createOcclusionCuller(cullEntries) {
  const { clusters, alwaysEntries } = buildOcclusionClusters(cullEntries);
  const viewProj = new THREE.Matrix4();
  const prevCamPos = new THREE.Vector3(NaN, NaN, NaN);
  const prevCamDir = new THREE.Vector3(0, 0, -1);
  const camDir = new THREE.Vector3();
  let resources = null;
  let glContext = null;
  let unsupported = false;
  let frameIndex = 0;
  let queryCursor = 0;
  const pendingQueries = [];
  let lastCulledClusters = 0;
  let lastCulledMeshes = 0;
  let lastIssuedQueries = 0;

  function ensureResources(renderer) {
    if (unsupported) return null;
    const gl = renderer?.getContext?.();
    if (!gl || typeof gl.createQuery !== 'function' || !gl.ANY_SAMPLES_PASSED_CONSERVATIVE) {
      unsupported = true;
      return null;
    }
    if (resources && glContext === gl) return resources;
    dispose();
    glContext = gl;
    resources = createGlResources(gl);
    if (!resources) unsupported = true;
    return resources;
  }

  function pollQueries(gl) {
    // Poll in submission order. When the GPU is behind, one availability
    // check suffices and later queries can keep their previous visibility.
    let done = 0;
    while (done < pendingQueries.length) {
      const node = pendingQueries[done];
      if (!gl.getQueryParameter(node.query, gl.QUERY_RESULT_AVAILABLE)) break;
      node.pending = false;
      if (!node.discard) {
        const passed = gl.getQueryParameter(node.query, gl.QUERY_RESULT);
        node.occluded = passed === false || passed === 0;
      }
      done++;
    }
    if (done) pendingQueries.splice(0, done);
  }

  function resetVisibility() {
    for (let i = 0; i < clusters.length; i += 1) {
      const c = clusters[i];
      c.discard = true;
      c.occluded = false;
      c.wasInFrustum = false;
      const children = c.children;
      for (let j = 0; j < children.length; j += 1) {
        children[j].discard = true;
        children[j].occluded = false;
        children[j].wasInFrustum = false;
      }
    }
  }

  function updateNodeFrustum(node, frustum, camPos, jumped, fastTurn) {
    node.wasInFrustum = node.inFrustum;
    node.inFrustum = frustum.intersectsBox(node.unionBox);
    if (!node.inFrustum) {
      node.discard = true;
      node.occluded = false;
      return false;
    }
    if (jumped || fastTurn || !node.wasInFrustum || node.cameraBox.containsPoint(camPos)) {
      node.discard = true;
      node.occluded = false;
    }
    return true;
  }

  function beginFrame(renderer, camera, frustum, enabled) {
    frameIndex += 1;
    lastCulledClusters = 0;
    lastCulledMeshes = 0;
    if (!enabled || !clusters.length) {
      resetVisibility();
      return { clusters, alwaysEntries, enabled: false };
    }
    const res = ensureResources(renderer);
    if (!res) return { clusters, alwaysEntries, enabled: false };
    pollQueries(res.gl);

    camera.getWorldDirection(camDir);
    const camPos = camera.position;
    const jumped = !Number.isFinite(prevCamPos.x) ||
      prevCamPos.distanceToSquared(camPos) > FAST_MOVE_METERS * FAST_MOVE_METERS;
    const fastTurn = prevCamDir.dot(camDir) < FAST_TURN_COS;
    prevCamPos.copy(camPos);
    prevCamDir.copy(camDir);

    for (let i = 0; i < clusters.length; i += 1) {
      const c = clusters[i];
      const inFrustum = updateNodeFrustum(c, frustum, camPos, jumped, fastTurn);
      if (!inFrustum || c.occluded) {
        const children = c.children;
        for (let j = 0; j < children.length; j += 1) {
          children[j].inFrustum = false;
          children[j].discard = true;
          children[j].occluded = false;
        }
        continue;
      }
      const children = c.children;
      for (let j = 0; j < children.length; j += 1) {
        updateNodeFrustum(children[j], frustum, camPos, jumped, fastTurn);
      }
    }
    return { clusters, alwaysEntries, enabled: true };
  }

  function recordCulledCluster(meshCount) {
    lastCulledClusters += 1;
    lastCulledMeshes += meshCount;
  }

  function recordCulledMesh(count = 1) {
    lastCulledMeshes += count;
  }

  // `target` is the render target the world was drawn into (the motion blur pass), else the canvas.
  function issueQueries(renderer, camera, target = null) {
    lastIssuedQueries = 0;
    if (!resources || !clusters.length || (frameIndex % QUERY_PASS_STRIDE) !== 0) return;
    const { gl, program, vao, uViewProj, uMin, uSize } = resources;
    const camPos = camera.position;
    viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);

    let issued = 0;
    const beginPass = () => {
      if (target) {
        // Test against the depth the world was drawn with: the multisampled buffer when the target has one.
        const properties = renderer.properties.get(target);
        gl.bindFramebuffer(gl.FRAMEBUFFER, properties.__webglMultisampledFramebuffer ?? properties.__webglFramebuffer ?? null);
        gl.viewport(0, 0, target.width, target.height);
      }
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.uniformMatrix4fv(uViewProj, false, viewProj.elements);
      gl.colorMask(false, false, false, false);
      gl.depthMask(false);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.CULL_FACE);
    };
    const testNode = node => {
      if (issued >= MAX_QUERIES_PER_FRAME) return false;
      if (!node.inFrustum || node.pending || node.cameraBox.containsPoint(camPos)) return true;
      const cadence = node.occluded ? OCCLUDED_RETEST_FRAMES : VISIBLE_RETEST_FRAMES;
      if (frameIndex - node.lastTestedFrame < cadence) return true;
      if (issued === 0) beginPass();
      if (!node.query) node.query = gl.createQuery();
      gl.uniform3f(uMin, node.min[0], node.min[1], node.min[2]);
      gl.uniform3f(uSize, node.size[0], node.size[1], node.size[2]);
      gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, node.query);
      gl.drawElements(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0);
      gl.endQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE);
      node.discard = false;
      node.pending = true;
      pendingQueries.push(node);
      node.lastTestedFrame = frameIndex;
      issued += 1;
      return issued < MAX_QUERIES_PER_FRAME;
    };

    const count = clusters.length;
    const start = queryCursor % count;
    let visited = 0;
    for (; visited < count && issued < MAX_QUERIES_PER_FRAME; visited += 1) {
      const c = clusters[(start + visited) % count];
      if (!c.inFrustum) continue;
      if (c.children.length > 1) {
        if (!testNode(c)) break;
      }
      if (c.occluded) continue;
      const children = c.children;
      for (let j = 0; j < children.length && issued < MAX_QUERIES_PER_FRAME; j += 1) {
        if (!testNode(children[j])) break;
      }
    }
    queryCursor = (start + Math.max(1, visited)) % count;
    lastIssuedQueries = issued;

    if (issued > 0) {
      gl.colorMask(true, true, true, true);
      gl.depthMask(true);
      gl.enable(gl.CULL_FACE);
      gl.bindVertexArray(null);
      gl.useProgram(null);
      renderer.state.reset();
    }
  }

  function stats() {
    let subClusters = 0;
    for (let i = 0; i < clusters.length; i += 1) subClusters += clusters[i].children.length;
    return {
      totalClusters: clusters.length,
      subClusters,
      alwaysEntries: alwaysEntries.length,
      culledClusters: lastCulledClusters,
      culledMeshes: lastCulledMeshes,
      issuedQueries: lastIssuedQueries,
    };
  }

  function dispose() {
    pendingQueries.length = 0;
    if (glContext) {
      const deleteNode = node => {
        if (node.query) {
          glContext.deleteQuery(node.query);
          node.query = null;
          node.pending = false;
        }
      };
      for (let i = 0; i < clusters.length; i += 1) {
        deleteNode(clusters[i]);
        const children = clusters[i].children;
        for (let j = 0; j < children.length; j += 1) deleteNode(children[j]);
      }
      if (resources) {
        glContext.deleteProgram(resources.program);
        glContext.deleteVertexArray(resources.vao);
        glContext.deleteBuffer(resources.vbo);
        glContext.deleteBuffer(resources.ebo);
      }
    }
    resources = null;
    glContext = null;
  }

  return { beginFrame, recordCulledCluster, recordCulledMesh, issueQueries, stats, dispose, clusters, alwaysEntries };
}
