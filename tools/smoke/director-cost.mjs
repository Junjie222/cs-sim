// What a frame of the replay editor asks of WebGL while no director feature is used: draw calls, render target switches and uploads at a few
// moments and while playing, in an off-screen, unfocusable window. Run it with two builds to compare them. Counts, not frame rates.
// Needs a page built for these checks.  usage: node tools/smoke/director-cost.mjs <take.json> <output dir>
import { openKit } from './film-kit.mjs';
const [takePath, outDir] = process.argv.slice(2);
const kit = await openKit(takePath, outDir);
const { evaluate, check, go, sleep } = kit;
try {
  await evaluate(`(() => { const proto = WebGL2RenderingContext.prototype, count = window.__gl = {};
    for (const [kind, names] of Object.entries({ draws: ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced'], targets: ['bindFramebuffer'], uploads: ['bufferSubData', 'bufferData', 'texSubImage2D', 'texImage2D', 'texSubImage3D'], programs: ['useProgram'], clears: ['clear'], blits: ['blitFramebuffer'], uniforms: ['uniform1f', 'uniform1i', 'uniform2f', 'uniform3f', 'uniform4f', 'uniform1fv', 'uniform2fv', 'uniform3fv', 'uniform4fv', 'uniformMatrix3fv', 'uniformMatrix4fv'] })) {
      count[kind] = 0; for (const name of names) { const real = proto[name]; proto[name] = function (...args) { count[kind]++; return real.apply(this, args); }; } }
    const view = window.__rv.view, draw = view.draw; count.frames = 0; view.draw = function (...args) { count.frames++; return draw.apply(this, args); };
    return true; })()`);
  const measure = frames => evaluate(`(async () => { const next = () => new Promise(done => requestAnimationFrame(done)), gl = window.__gl; await next();
    for (const kind in gl) gl[kind] = 0; const from = performance.now(); for (let i = 0; i < ${frames}; i++) { window.__rv.draw(); await next(); }
    return Object.fromEntries(Object.entries(gl).map(([kind, n]) => [kind, Math.round(n / (kind === 'frames' ? 1 : Math.max(1, gl.frames)) * 10) / 10]).concat([['ms', Math.round((performance.now() - from) / ${frames} * 10) / 10]])); })()`);
  await check('stills', async () => { const rows = {}; for (const t of [0.3, 5, 12, 30, 40]) { await go(t); await sleep(900); rows[t] = await measure(12); } return rows; });
  await check('what', async () => { const rows = {}; for (const t of [0.3, 12]) { await go(t); await sleep(700); rows[t] = await evaluate(`(async () => { const r = window.__rv.renderer, real = r.renderBufferDirect, seen = []; await new Promise(done => requestAnimationFrame(done));
    r.renderBufferDirect = (camera, scene, geometry, material, object, group) => { let node = object, path = []; for (; node && path.length < 4; node = node.parent) path.push(node.name || node.type); seen.push([path.join('<'), material.name || material.type, geometry.index?.count ?? geometry.attributes.position?.count].join(' ')); return real.call(r, camera, scene, geometry, material, object, group); };
    window.__rv.draw(); await new Promise(done => requestAnimationFrame(done)); await new Promise(done => requestAnimationFrame(done)); r.renderBufferDirect = real; return seen; })()`); } return rows; });
  await check('playing', async () => { await go(10); await kit.click('#play'); await sleep(600); const row = await measure(120); await kit.click('#play'); return row; });
  await check('memory', () => evaluate(`JSON.stringify([window.__rv.renderer.info.memory, window.__rv.renderer.info.programs.length])`));
} finally { await kit.close(); }
