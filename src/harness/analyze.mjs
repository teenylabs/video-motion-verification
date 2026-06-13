// Sanity-check fact deriver for Phase 1. NOT the verifier (that's a separate LLM
// context in Phase 3) — this just turns a capture into numbers a human can eyeball:
// did it move, how long, what's the velocity shape, jank, layout shift.
//
// All thresholds are derived from each signal's own range (never a literal tuned to
// one input), so this stays generic across components.

const SIGNALS = ['ty', 'tx', 'y', 'x', 'opacity', 'sx', 'sy'];

function series(samples, elName, signal) {
  return samples
    .filter((s) => s.els[elName])
    .map((s) => ({ t: s.t, v: s.els[elName][signal] }));
}

function range(pts) {
  let lo = Infinity, hi = -Infinity;
  for (const p of pts) { if (p.v < lo) lo = p.v; if (p.v > hi) hi = p.v; }
  return { lo, hi, span: hi - lo };
}

// Pick the signal that changed the most for an element, scaled so opacity (0..1)
// and pixels are comparable: fraction of that signal's observed span is meaningless,
// so we rank by raw span but treat opacity on a px-equivalent (×100) footing.
function primarySignal(samples, elName) {
  let best = null;
  for (const sig of SIGNALS) {
    const pts = series(samples, elName, sig);
    if (!pts.length) continue;
    const { span } = range(pts);
    const weight = sig === 'opacity' ? 100 : 1;
    const score = Math.abs(span) * weight;
    if (!best || score > best.score) best = { sig, span, score, pts };
  }
  return best;
}

// Instantaneous |velocity| series from a point series, after onset.
function velocitySeries(pts, onsetT) {
  const vels = [];
  const after = pts.filter((p) => p.t >= onsetT);
  for (let i = 1; i < after.length; i++) {
    const dt = after[i].t - after[i - 1].t;
    if (dt <= 0) continue;
    vels.push({ t: after[i].t, v: Math.abs((after[i].v - after[i - 1].v) / dt) });
  }
  return vels;
}

// The true end of motion: last sample whose velocity is still a meaningful fraction
// of peak. Using this (not a 2%-of-span settle) keeps the decelerating tail in the
// window — the part that actually distinguishes ease-out from linear.
function motionEnd(vels) {
  if (!vels.length) return null;
  const peak = vels.reduce((m, x) => Math.max(m, x.v), 0);
  const floor = peak * 0.05;
  let end = vels[0].t;
  for (const x of vels) if (x.v > floor) end = x.t;
  return end;
}

function classifyVelocity(vels, onsetT, endT) {
  const active = vels.filter((x) => x.t >= onsetT && x.t <= endT);
  if (active.length < 4) return { shape: 'too-few-samples', samples: active.length };
  const third = Math.max(1, Math.floor(active.length / 3));
  const mean = (a) => (a.length ? a.reduce((s, x) => s + x.v, 0) / a.length : 0);
  const early = mean(active.slice(0, third));
  const late = mean(active.slice(-third));
  const peak = active.reduce((m, x) => (x.v > m.v ? x : m), { v: 0, t: null });
  let shape;
  if (early === 0 && late === 0) shape = 'no-motion';
  else if (late < early * 0.6) shape = 'decelerating (ease-out)';
  else if (early < late * 0.6) shape = 'accelerating (ease-in)';
  else shape = 'constant (linear)';
  return {
    shape,
    earlyVel: +early.toFixed(4),
    lateVel: +late.toFixed(4),
    ratioLateOverEarly: early ? +(late / early).toFixed(3) : null,
    peakVel: +peak.v.toFixed(4),
    peakAtMs: peak.t,
  };
}

export function deriveFacts(capture) {
  const { telemetry, perf, triggerT, tracked, frames } = capture;
  const samples = telemetry.samples;
  const t0Trigger = triggerT ?? 0;

  const elements = tracked.map((name) => {
    const prim = primarySignal(samples, name);
    if (!prim) return { element: name, moved: false };

    const { lo, hi, span } = range(prim.pts);
    const moveEps = Math.max(Math.abs(span) * 0.02, prim.sig === 'opacity' ? 0.01 : 0.5);
    const moved = Math.abs(span) > moveEps;

    const finalV = prim.pts[prim.pts.length - 1].v;
    const afterTrigger = prim.pts.filter((p) => p.t >= t0Trigger);
    const onset = afterTrigger.find((p) => Math.abs(p.v - afterTrigger[0].v) > moveEps);
    const onsetT = onset ? onset.t : null;

    const vels = onsetT != null ? velocitySeries(prim.pts, onsetT) : [];
    const endT = motionEnd(vels);
    const vel = onsetT != null && endT != null ? classifyVelocity(vels, onsetT, endT) : null;

    return {
      element: name,
      moved,
      primarySignal: prim.sig,
      from: +lo.toFixed(3), to: +hi.toFixed(3), span: +span.toFixed(3),
      initialValue: +afterTrigger[0]?.v.toFixed(3),
      finalValue: +finalV.toFixed(3),
      onsetMs: onsetT != null ? +(onsetT - t0Trigger).toFixed(1) : null,
      durationMs: onsetT != null && endT != null ? +(endT - onsetT).toFixed(1) : null,
      velocity: vel,
    };
  });

  // jank from frame cadence. 16.7ms = one 60fps budget (over-budget, includes vsync
  // jitter); 33.3ms = two budgets = a frame was actually dropped. Both reported because
  // near-16.7 jitter is normal and shouldn't read as jank — the 33.3 count is the real signal.
  const intervals = telemetry.frameIntervals.filter((d) => d > 0);
  const overBudget = intervals.filter((d) => d > 16.7);
  const droppedFrames = intervals.filter((d) => d > 33.3);
  const fps = intervals.length ? 1000 / (intervals.reduce((s, d) => s + d, 0) / intervals.length) : null;

  const lsAfter = perf.layoutShift.filter((e) => e.t >= t0Trigger && !e.hadRecentInput);
  const layoutShiftSum = +lsAfter.reduce((s, e) => s + e.value, 0).toFixed(5);

  return {
    component: capture.component,
    elements,
    performance: {
      frames: intervals.length + 1,
      meanFps: fps ? +fps.toFixed(1) : null,
      maxFrameIntervalMs: intervals.length ? +Math.max(...intervals).toFixed(1) : null,
      overBudgetCount: overBudget.length,
      droppedFrameCount: droppedFrames.length,
      longAnimationFrameEntries: perf.longAnimationFrame.length,
      longTaskEntries: perf.longTask.length,
      layoutShiftSum,
      layoutShiftEntriesAfterTrigger: lsAfter.length,
    },
    frameSamples: frames.length,
  };
}

export function formatFacts(facts) {
  const L = [];
  L.push(`Component: ${facts.component}`);
  L.push('');
  for (const e of facts.elements) {
    if (!e.moved) { L.push(`  ${e.element}: did NOT move (span below threshold)`); continue; }
    L.push(`  ${e.element}:`);
    L.push(`    primary signal : ${e.primarySignal}  (${e.initialValue} -> ${e.finalValue}, span ${e.span})`);
    L.push(`    onset          : ${e.onsetMs} ms after trigger`);
    L.push(`    duration       : ${e.durationMs} ms`);
    if (e.velocity) {
      L.push(`    easing/shape   : ${e.velocity.shape}`);
      L.push(`                     early vel ${e.velocity.earlyVel}, late vel ${e.velocity.lateVel} ` +
             `(late/early ${e.velocity.ratioLateOverEarly}), peak ${e.velocity.peakVel} @ ${e.velocity.peakAtMs}ms`);
    }
  }
  const p = facts.performance;
  L.push('');
  L.push('  performance:');
  L.push(`    frames captured: ${p.frames}  (~${p.meanFps} fps, max interval ${p.maxFrameIntervalMs} ms)`);
  L.push(`    over budget    : ${p.overBudgetCount} intervals > 16.7ms (incl. vsync jitter)`);
  L.push(`    dropped frames : ${p.droppedFrameCount} intervals > 33.3ms (real drops)`);
  L.push(`    LoAF / longtask: ${p.longAnimationFrameEntries} / ${p.longTaskEntries}`);
  L.push(`    layout shift   : sum ${p.layoutShiftSum} (${p.layoutShiftEntriesAfterTrigger} entries after trigger)`);
  L.push(`  frame screenshots: ${facts.frameSamples}`);
  return L.join('\n');
}
