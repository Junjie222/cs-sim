const columns = [
  ['seconds', 'seconds'], ['mode', 'mode'], ['fps', 'fps'], ['p95_frame_ms', 'p95FrameMs'],
  ['worst_frame_ms', 'worstFrameMs'], ['mean_render_cpu_ms', 'meanRenderCpuMs'],
  ['mean_simulation_cpu_ms', 'meanSimulationCpuMs'], ['worst_simulation_ticks', 'worstSimulationTicks'],
  ['mean_draw_calls', 'meanDrawCalls'], ['mean_triangles', 'meanTriangles'],
  ['width', 'width'], ['height', 'height'], ['render_scale', 'scale'], ['samples', 'samples'], ['graphics_renderer', 'graphics'],
];

function csvCell(value) {
  if (typeof value === 'number') return String(Math.round(value * 1000) / 1000);
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function createFrameLog({ windowMs = 1000, maxRows = 900 } = {}) {
  const rows = [];
  let window;

  function pause() {
    if (!window) return;
    const { frameTimes, frameMs, ...totals } = window;
    const sorted = frameTimes.sort((a, b) => a - b);
    const samples = sorted.length;
    rows.push({
      seconds: totals.nowMs / 1000, mode: totals.mode, fps: samples * 1000 / frameMs,
      p95FrameMs: sorted[Math.ceil(samples * 0.95) - 1], worstFrameMs: sorted.at(-1),
      meanRenderCpuMs: totals.renderMs / samples, meanSimulationCpuMs: totals.simulationMs / samples,
      worstSimulationTicks: totals.ticks, meanDrawCalls: totals.draws / samples, meanTriangles: totals.triangles / samples,
      width: totals.width, height: totals.height, scale: totals.scale, samples, graphics: totals.graphics,
    });
    if (rows.length > maxRows) rows.shift();
    window = undefined;
  }

  function addFrame(frame) {
    if (!Number.isFinite(frame.frameMs) || frame.frameMs <= 0) return;
    if (window && ['width', 'height', 'scale', 'mode'].some(key => window[key] !== frame[key])) pause();
    if (!window) window = { ...frame, frameTimes: [frame.frameMs] };
    else {
      window.nowMs = frame.nowMs;
      window.frameTimes.push(frame.frameMs);
      for (const key of ['frameMs', 'renderMs', 'simulationMs', 'draws', 'triangles']) window[key] += frame[key];
      window.ticks = Math.max(frame.ticks, window.ticks);
    }
    if (window.frameMs >= windowMs) pause();
  }

  function csv() {
    pause();
    const header = columns.map(([name]) => name).join(',');
    const lines = rows.map(row => columns.map(([, key]) => csvCell(row[key])).join(','));
    return `${[header, ...lines].join('\n')}\n`;
  }

  return { addFrame, pause, latest: () => rows.at(-1), csv };
}
