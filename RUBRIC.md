# RUBRIC.md — the gate (verifiable)

The scorer decides "done," not a human. Each item is a concrete, checkable condition.

1. **Harness completeness.** For any component, the capture contains: per-frame motion telemetry, a perf trace with `layout-shift` + long-frame entries, and ≥5 sampled frames. A known modal's capture shows the expected **~300 ms decelerating** motion. _(Phase 1 target.)_
2. **Verifier structure.** Verifier returns `{verdict, defects[], uncertain[], zoom_request[]}` with a specific evidence string (citing numbers) per defect.
3. **Scorer bar.** On the labeled eval set: **≥90% recall** on motion-lane defects, **≥80%** on appearance-lane, **<10% false positives** on clean. Outputs a confusion matrix.
4. **No leakage (grep gate).** Generator/mutator and verifier never share a context; verifier inputs contain no answer keys (`variant`, `lane`, `expected_signal`).
5. **Generic harness (grep gate).** Harness source contains no component-specific identifiers. `grep` the harness for any component name = bug.
6. **Closed loop.** A deliberately broken new component reaches "verifier passes" without human edits to the component code.

## Phase 1 acceptance (this milestone)

- [ ] `node src/harness/capture.mjs --component modal-slide-in` produces a structured `capture.json` + ≥5 frames.
- [ ] Telemetry shows the modal moving (transform/position delta above threshold).
- [ ] Derived duration is ~300 ms (within the 250–350 ms band).
- [ ] Velocity profile is decelerating (ease-out), not constant.
- [ ] Perf trace present: layout-shift entries, long-frame entries, frame intervals.
- [ ] `grep` of `src/harness/` for `modal` returns nothing (no component-specific code).
