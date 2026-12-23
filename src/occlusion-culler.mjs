import * as THREE from 'three';

// Conservative 2-level hierarchical WebGL2 hardware occlusion culler for static map scenery.
// Level 1 groups static meshes into room/floor-sized coarse clusters (20m x 8m x 20m).
// Level 2 partitions each coarse cluster into tight sub-clusters (8m x 4m x 8m) so a room corner
// peeking into view does not un-cull every hidden prop behind the wall.
// Queries are strictly budgeted per frame (round-robin) so ANGLE/D3D11 never stalls on query IPC; the budget grows
// with the nodes in view, so Train and Nuke (300-700 nodes on screen) are not starved by a Mirage-sized cap.

const COARSE_XZ = 20;
const COARSE_Y = 8;
const FINE_XZ = 12;
const FINE_Y = 6;
const MAX_OCCLUDABLE_EXTENT = 72;
// Test boxes reach past their meshes, so geometry coming round a corner tests visible a few frames before it
// is on screen: the query answer arrives a frame or two late, and a late answer must never leave a hole.
const COARSE_PAD = 1.0;
const FINE_PAD = 0.75;
const CAMERA_SAFE_MARGIN = 1.4;
const FAST_MOVE_METERS = 1.5;
const FAST_TURN_COS = Math.cos(THREE.MathUtils.degToRad(22));
const STILL_MOVE_SQ = 0.03 * 0.03;
const STILL_TURN_COS = Math.cos(THREE.MathUtils.degToRad(0.35));
const VISIBLE_RETEST_FRAMES = 14;
const OCCLUDED_RETEST_FRAMES = 1;
// A node hides only after this many empty answers in a row: one frame blocked by a smoke, a player or the moving
// train must not cull the room behind it. A single visible answer shows it again.
const OCCLUDED_CONFIRMATIONS = 2;
const MIN_QUERIES_PER_FRAME = 32;
const MAX_QUERIES_PER_FRAME = 96;
const NODES_PER_QUERY = 8;

/** Queries one frame may issue with `inFrustum` nodes on screen. */
export function queryBudget(inFrustum) {
  return Math.min(MAX_QUERIES_PER_FRAME, Math.max(MIN_QUERIES_PER_FRAME, Math.round(inFrustum / NODES_PER_QUERY)));
}

// Every face winds counter-clockwise seen from outside, so the test boxes draw front faces only (the camera is never
// inside one: those are skipped). Back faces could only pass where the front face in front of them already did.
export const CUBE_VERTICES = new Float32Array([
  0, 0, 0,  1, 0, 0,  1, 1, 0,  0, 1, 0,
  0, 0, 1,  1, 0, 1,  1, 1, 1,  0, 1, 1,
]);
export const CUBE_INDICES = new Uint16Array([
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
    emptyAnswers: 0,
    // The latest empty answer, or the query in flight, saw only part of the box: the rest was off screen.
    partialAnswer: false,
    queryPartial: false,
    // In view with no answer since it came into view or was reset: tested before the round robin.
    fresh: false,
    inFrustum: false,
    wasInFrustum: false,
    pending: false,
    query: null,
    lastTestedFrame: -100,
  };
}

// Drop what the queries said about a node: it draws until it is tested again.
function forget(node) {
  node.discard = true;
  node.occluded = false;
  node.emptyAnswers = 0;
  node.partialAnswer = false;
}

const insideCorner = new THREE.Vector3();
/** Whether `box` lies wholly inside `frustum` (every corner on the inner side of all six planes). */
export function frustumContainsBox(frustum, box) {
  const planes = frustum.planes;
  for (let i = 0; i < 6; i += 1) {
    const normal = planes[i].normal;
    insideCorner.set(
      normal.x > 0 ? box.min.x : box.max.x,
      normal.y > 0 ? box.min.y : box.max.y,
      normal.z > 0 ? box.min.z : box.max.z,
    );
    if (planes[i].distanceToPoint(insideCorner) < 0) return false;
  }
  return true;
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
  const queryFrustum = new THREE.Frustum();
  const prevCamPos = new THREE.Vector3(NaN, NaN, NaN);
  const prevCamDir = new THREE.Vector3(0, 0, -1);
  const camDir = new THREE.Vector3();
  let resources = null;
  let glContext = null;
  let unsupported = false;
  let frameIndex = 0;
  let inFrustumNodes = 0;
  let cameraStill = false;
  // Each pass resumes where the budget last ran out, so no node waits behind the start of the list for ever.
  let urgentCursor = 0;
  let freshCursor = 0;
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
        const empty = passed === false || passed === 0;
        node.emptyAnswers = empty ? (node.emptyAnswers ?? 0) + 1 : 0;
        node.partialAnswer = empty && node.queryPartial;
        node.occluded = node.emptyAnswers >= OCCLUDED_CONFIRMATIONS;
      }
      done++;
    }
    if (done) pendingQueries.splice(0, done);
  }

  function resetVisibility() {
    for (let i = 0; i < clusters.length; i += 1) {
      const c = clusters[i];
      forget(c);
      c.wasInFrustum = false;
      const children = c.children;
      for (let j = 0; j < children.length; j += 1) {
        forget(children[j]);
        children[j].wasInFrustum = false;
      }
    }
  }

  function updateNodeFrustum(node, frustum, camPos, jumped, fastTurn) {
    node.wasInFrustum = node.inFrustum;
    node.inFrustum = frustum.intersectsBox(node.unionBox);
    if (!node.inFrustum) {
      forget(node);
      node.fresh = false;
      return false;
    }
    // Turning on the spot does not change what the eye can see, so a fast turn only distrusts answers that saw part
    // of the box: the rest of it, off screen then, may be on screen and in plain view now.
    const turnedIn = fastTurn && (node.partialAnswer || (node.pending && node.queryPartial));
    if (jumped || turnedIn || !node.wasInFrustum || node.cameraBox.containsPoint(camPos)) {
      forget(node);
      node.fresh = true;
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
    const distSq = Number.isFinite(prevCamPos.x) ? prevCamPos.distanceToSquared(camPos) : Infinity;
    const dirDot = prevCamDir.dot(camDir);
    const jumped = distSq > FAST_MOVE_METERS * FAST_MOVE_METERS;
    const fastTurn = dirDot < FAST_TURN_COS;
    cameraStill = !jumped && distSq <= STILL_MOVE_SQ && dirDot >= STILL_TURN_COS;
    prevCamPos.copy(camPos);
    prevCamDir.copy(camDir);

    inFrustumNodes = 0;
    for (let i = 0; i < clusters.length; i += 1) {
      const c = clusters[i];
      const inFrustum = updateNodeFrustum(c, frustum, camPos, jumped, fastTurn);
      if (!inFrustum || c.occluded) {
        const children = c.children;
        for (let j = 0; j < children.length; j += 1) {
          children[j].inFrustum = false;
          children[j].fresh = false;
          forget(children[j]);
        }
        if (inFrustum) inFrustumNodes += 1;
        continue;
      }
      inFrustumNodes += 1;
      const children = c.children;
      for (let j = 0; j < children.length; j += 1) {
        if (updateNodeFrustum(children[j], frustum, camPos, jumped, fastTurn)) inFrustumNodes += 1;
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
    if (!resources || !clusters.length) return;
    const { gl, program, vao, uViewProj, uMin, uSize } = resources;
    const camPos = camera.position;
    viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    queryFrustum.setFromProjectionMatrix(viewProj);
    const budget = queryBudget(inFrustumNodes);

    const state = renderer.state;
    const surgical = Boolean(state?.buffers && typeof state.useProgram === 'function');
    let prevVao = null;
    let issued = 0;
    const beginPass = () => {
      if (target) {
        // Test against the depth the world was drawn with: the multisampled buffer when the target has one.
        const properties = renderer.properties.get(target);
        const fbo = properties.__webglMultisampledFramebuffer ?? properties.__webglFramebuffer ?? null;
        if (surgical && typeof state.bindFramebuffer === 'function') state.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        else gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        // The part of the target the world was drawn into: dynamic resolution uses less than all of it.
        gl.viewport(0, 0, target.viewport?.z || target.width, target.viewport?.w || target.height);
      }
      if (surgical) {
        prevVao = typeof gl.getParameter === 'function' && gl.VERTEX_ARRAY_BINDING ? gl.getParameter(gl.VERTEX_ARRAY_BINDING) : null;
        state.useProgram(program);
        gl.bindVertexArray(vao);
        gl.uniformMatrix4fv(uViewProj, false, viewProj.elements);
        state.buffers.color.setMask(false);
        state.buffers.depth.setMask(false);
        state.buffers.depth.setTest(true);
        state.buffers.depth.setFunc(THREE.LessEqualDepth);
        state.setCullFace(THREE.CullFaceBack);
        state.setFlipSided(false);
      } else {
        gl.useProgram(program);
        gl.bindVertexArray(vao);
        gl.uniformMatrix4fv(uViewProj, false, viewProj.elements);
        gl.colorMask(false, false, false, false);
        gl.depthMask(false);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.BACK);
        gl.frontFace(gl.CCW);
      }
    };
    const testNode = node => {
      if (!node.inFrustum || node.pending || node.cameraBox.containsPoint(camPos)) return;
      // Confirm a single empty answer on the very next frame; retest confirmed occluded nodes every OCCLUDED_RETEST_FRAMES.
      const cadence = node.fresh || node.emptyAnswers === 1 ? 0
        : node.occluded ? OCCLUDED_RETEST_FRAMES : VISIBLE_RETEST_FRAMES;
      if (frameIndex - node.lastTestedFrame < cadence) return;
      if (issued === 0) beginPass();
      if (!node.query) node.query = gl.createQuery();
      gl.uniform3f(uMin, node.min[0], node.min[1], node.min[2]);
      gl.uniform3f(uSize, node.size[0], node.size[1], node.size[2]);
      gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, node.query);
      gl.drawElements(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0);
      gl.endQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE);
      node.discard = false;
      node.fresh = false;
      node.queryPartial = !frustumContainsBox(queryFrustum, node.paddedBox);
      node.pending = true;
      pendingQueries.push(node);
      node.lastTestedFrame = frameIndex;
      issued += 1;
    };
    // Walks the in-frustum clusters from `start`, testing the nodes the pass picks, and returns where it should
    // resume: the cluster the budget ran out in, so its untested children are next.
    const runPass = (start, pickCluster, pickChild) => {
      const count = clusters.length;
      for (let visited = 0; visited < count; visited += 1) {
        const index = (start + visited) % count;
        const c = clusters[index];
        if (!c.inFrustum) continue;
        if (pickCluster(c)) testNode(c);
        if (!c.occluded) {
          const children = c.children;
          for (let j = 0; j < children.length && issued < budget; j += 1) {
            if (pickChild(children[j])) testNode(children[j]);
          }
        }
        if (issued >= budget) return index;
      }
      return start % count;
    };

    // Hidden and suspect nodes first: a first empty answer is confirmed on the very next frame,
    // and culled rooms retest every OCCLUDED_RETEST_FRAMES.
    const urgent = node => node.occluded || node.emptyAnswers > 0;
    urgentCursor = runPass(urgentCursor, urgent, urgent);
    // Then what just came into view, so a turn or a jump re-culls quickly instead of drawing it all for many frames;
    // then the visible round robin. A cluster with one child is tested through that child alone.
    if (issued < budget) freshCursor = runPass(freshCursor, c => c.fresh && c.children.length > 1, node => node.fresh);
    if (issued < budget && !cameraStill) queryCursor = runPass(queryCursor, c => c.children.length > 1, () => true);
    lastIssuedQueries = issued;

    if (issued > 0) {
      if (surgical) {
        state.buffers.color.setMask(true);
        state.buffers.depth.setMask(true);
        gl.bindVertexArray(prevVao);
        state.useProgram(null);
      } else {
        gl.colorMask(true, true, true, true);
        gl.depthMask(true);
        gl.bindVertexArray(null);
        gl.useProgram(null);
        renderer.state.reset();
      }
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
