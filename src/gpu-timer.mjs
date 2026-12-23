// How long the GPU works on a frame, from timer queries. A result arrives a few frames later and is only ever asked for once
// the driver says it is there, so timing never makes the CPU wait for the GPU. Frames are timed only while something uses
// the answer (dynamic resolution).

/**
 * `begin(gl, tag)` starts timing the frame about to be drawn and returns false when it is not timed (no driver support, or
 * the last few results are still outstanding), `end()` stops, and `poll(result)` calls result(ms, tag) for each finished one.
 */
export function createGpuTimer({ frames = 4 } = {}) {
  let gl = null;
  let extension = null;
  const free = [];
  const waiting = [];
  let running = null;

  function forget() {
    gl = extension = running = null;
    free.length = waiting.length = 0;
  }

  return {
    /** False once a context was asked and has no timer queries; true before that. */
    supported: () => !gl || Boolean(extension),
    begin(context, tag) {
      // A lost context takes its queries and extensions with it.
      if (context.isContextLost()) { forget(); return false; }
      if (gl !== context) {
        forget();
        gl = context;
        extension = context.getExtension('EXT_disjoint_timer_query_webgl2');
      }
      if (!extension || running || waiting.length >= frames) return false;
      running = free.pop() ?? { query: gl.createQuery(), tag: null };
      running.tag = tag;
      gl.beginQuery(extension.TIME_ELAPSED_EXT, running.query);
      return true;
    },
    end() {
      if (!running) return;
      if (!gl.isContextLost()) {
        gl.endQuery(extension.TIME_ELAPSED_EXT);
        waiting.push(running);
      }
      running = null;
    },
    poll(result) {
      // First, also with nothing waiting: a restored context would be handed the old one's free queries.
      if (gl?.isContextLost()) { forget(); return; }
      if (!waiting.length || running) return;
      while (waiting.length && gl.getQueryParameter(waiting[0].query, gl.QUERY_RESULT_AVAILABLE)) {
        const timed = waiting.shift();
        // The GPU changed its clock in between (a power state change): the time means nothing.
        const broken = gl.getParameter(extension.GPU_DISJOINT_EXT);
        const ms = gl.getQueryParameter(timed.query, gl.QUERY_RESULT) / 1e6;
        free.push(timed);
        if (!broken && ms > 0) result(ms, timed.tag);
      }
    },
    dispose() {
      if (gl && !gl.isContextLost()) for (const { query } of [...free, ...waiting]) gl.deleteQuery(query);
      forget();
    },
  };
}
