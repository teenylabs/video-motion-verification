// In-page instrumentation. This whole function is serialized and injected into the
// browser via page.addInitScript, so it must be self-contained (no outer references).
//
// It installs PerformanceObserver buffers (layout-shift, long-animation-frame, longtask)
// at document-start, and exposes window.__cap with start()/markTrigger()/stop() to drive
// an rAF telemetry loop over a set of tracked elements (passed as data — no component logic).

export function instrument(track) {
  function decompose(transformStr) {
    if (!transformStr || transformStr === 'none') return { tx: 0, ty: 0, sx: 1, sy: 1 };
    const m = transformStr.match(/matrix(3d)?\(([^)]+)\)/);
    if (!m) return { tx: 0, ty: 0, sx: 1, sy: 1 };
    const v = m[2].split(',').map(Number);
    if (m[1] === '3d') {
      // matrix3d: tx=v[12], ty=v[13]; scale from first two basis vectors
      const sx = Math.hypot(v[0], v[1], v[2]);
      const sy = Math.hypot(v[4], v[5], v[6]);
      return { tx: v[12], ty: v[13], sx, sy };
    }
    // matrix(a,b,c,d,e,f)
    const [a, b, c, d, e, f] = v;
    return { tx: e, ty: f, sx: Math.hypot(a, b), sy: Math.hypot(c, d) };
  }

  function readEl(el) {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const t = decompose(cs.transform);
    return {
      x: +r.x.toFixed(2), y: +r.y.toFixed(2),
      w: +r.width.toFixed(2), h: +r.height.toFixed(2),
      tx: +t.tx.toFixed(2), ty: +t.ty.toFixed(2),
      sx: +t.sx.toFixed(4), sy: +t.sy.toFixed(4),
      opacity: +parseFloat(cs.opacity).toFixed(4),
    };
  }

  const ls = [], loaf = [], longtask = [];
  function observe(type, sink, map) {
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) sink.push(map(e));
      }).observe({ type, buffered: true });
    } catch (_) { /* type unsupported in this browser */ }
  }
  observe('layout-shift', ls, (e) => ({ value: e.value, time: e.startTime, hadRecentInput: e.hadRecentInput }));
  observe('long-animation-frame', loaf, (e) => ({ duration: e.duration, time: e.startTime }));
  observe('longtask', longtask, (e) => ({ duration: e.duration, time: e.startTime }));

  let running = false, t0 = 0, lastT = 0, triggerT = null;
  const samples = [];
  let els = [];

  function loop() {
    if (!running) return;
    const now = performance.now();
    const t = now - t0;
    const dt = now - lastT;
    lastT = now;
    const elData = {};
    for (const { name, el } of els) elData[name] = readEl(el);
    samples.push({ t: +t.toFixed(2), dt: +dt.toFixed(2), els: elData });
    requestAnimationFrame(loop);
  }

  // Map a trigger type to the DOM event that actually fires, so triggerT is the
  // real interaction moment — not when the orchestrator *asked* for it (Playwright's
  // click does actionability checks + mouse travel first, inflating onset by ~100ms).
  const EVENT_FOR = { click: 'click', hover: 'pointerenter', focus: 'focusin' };

  window.__cap = {
    start() {
      els = track.map(({ name, selector }) => ({ name, el: document.querySelector(selector) }));
      samples.length = 0;
      t0 = performance.now();
      lastT = t0;
      triggerT = null;
      running = true;
      requestAnimationFrame(loop);
    },
    // Attach a one-shot listener so triggerT is stamped at the true event time.
    arm(trigger) {
      const type = EVENT_FOR[trigger.type] ?? trigger.type;
      const target = document.querySelector(trigger.selector) ?? document;
      target.addEventListener(type, () => { triggerT = performance.now() - t0; }, { once: true, capture: true });
    },
    stop() {
      running = false;
      const frameIntervals = samples.slice(1).map((s) => s.dt);
      return {
        t0,
        triggerT,
        samples,
        frameIntervals,
        perf: {
          layoutShift: ls.map((e) => ({ ...e, t: +(e.time - t0).toFixed(2) })),
          longAnimationFrame: loaf.map((e) => ({ ...e, t: +(e.time - t0).toFixed(2) })),
          longTask: longtask.map((e) => ({ ...e, t: +(e.time - t0).toFixed(2) })),
        },
        tracked: track.map((t) => t.name),
      };
    },
  };
}
