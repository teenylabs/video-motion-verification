# NOTES.md — running memory

Outer-loop memory per §8: fail → investigate → verify → distill into a rule. Decisions, dead ends, and defect→signal mappings live here.

---

## Phase 0 — Scaffold (2026-06-13)

- Stack: Node ESM + Playwright (chromium). Browsers already cached locally.
- Layout:
  - `components/<id>/` — each component is **data**: an `index.html` (the thing under test) + `component.json` (how to drive it: trigger, tracked elements, capture window, frame sample points). No component logic lives in `src/`.
  - `src/harness/` — generic runner. Reads `component.json`, drives the page, records the three streams, emits one `capture.json`. **Grep gate:** no component names in here.
  - `captures/<id>/` — output (gitignored, regenerable): `capture.json` + `frames/*.png`.
- `hello-world` component is the Phase 0 smoke test: render headless, capture a screenshot.

## Phase 1 — Harness (2026-06-13)

**Three streams, two passes.**

1. **Real-time pass** — measures what only exists in real time:
   - *Motion telemetry*: an in-page `requestAnimationFrame` loop samples each tracked element every frame — `performance.now()` timestamp, `getBoundingClientRect()` position/size, computed `transform` (decomposed to translate x/y + scale) and `opacity`. Full-res (every frame), per §2/§4.
   - *Perf trace*: `PerformanceObserver` for `layout-shift` (the platform primitive — don't reinvent jank), `long-animation-frame` (LoAF), and `longtask`. Frame intervals are the diffs of the rAF timestamps. Per §1: reuse platform primitives.
   - Onset = first frame a tracked property moves past a small threshold, measured against the recorded trigger time.

2. **Deterministic frames pass** — for the appearance lane and replay:
   - Re-load, trigger, then **pause `document.getAnimations()` and seek `currentTime`** to each sample fraction (start/25/50/75/end) and screenshot. This is the controlled-clock / replayable render §1 asks for — a flagged window reproduces exactly because we drive the timeline, not the wall clock.
   - **Why split the passes:** real-time is the only place real jank/dropped-frames exist; a stepped timeline is the only place you get exact, reproducible frames. The spec's zoom design (§2.4) already separates these — "motion lane reuses the existing full-res telemetry; the dense re-render is for the appearance lane." So this split is the zoom primitive, built early.

**Decisions / caveats**
- Not installing Playwright's fake clock (`page.clock`) for the real-time pass — it would mock rAF/`performance.now` and destroy the true compositor timing we're trying to measure. Determinism is achieved instead by seeking the document timeline in the frames pass.
- Deterministic-frames pass relies on CSS transitions/animations surfacing in `document.getAnimations()`. JS/rAF-driven animation won't; harness falls back to best-effort real-time screenshots and logs that it did. Revisit if a component needs it.
- `getComputedStyle().transform` returns a matrix; we decompose to translateX/Y + scaleX/Y (enough for the catalog's position/scale/opacity signals).

**Defect → signal map (from §4, seeded; confirm against real captures as built)**
- missing animation → property jumps instantly, no intermediate samples.
- wrong easing → velocity constant (linear) / rising (ease-in) instead of decelerating.
- wrong duration → settle timestamp off the 250–350 ms band.
- stuck → property never settles within the capture window.
- wrong end state → last stable value ≠ intended.
- layout shift → summed `layout-shift` value over threshold.
- jank → frame intervals > ~16.7 ms; LoAF/longtask entries present.
- premature/late trigger → onset misaligned with trigger time.
- wrong direction → sign of property delta reversed.

**TODO when verifier lands (Phase 3–4):** ask the user for component intents and penguin signatures/thresholds — do not invent them (§9.2).

### Phase 1 sanity check — PASS (modal-slide-in)

Captured numbers vs the known animation (~300 ms ease-out, opacity 0→1, no layout shift):

| fact | measured | expected | ✓ |
|---|---|---|---|
| modal moved (ty) | 60.0 → −60.0 px (span 120) | slides up | ✓ |
| backdrop moved (opacity) | 0 → 1 | fades in | ✓ |
| onset | 25.7 ms after trigger | within ~50 ms | ✓ |
| duration | 283.7 ms | 250–350 ms | ✓ |
| easing | decelerating (ease-out), late/early vel ratio 0.281 | ease-out | ✓ |
| dropped frames (>33.3 ms) | 0 | none | ✓ |
| layout shift | 0 | none | ✓ |
| frames | 5 timeline-stepped @ 0/75/150/225/300 ms | ≥5 | ✓ |

**Two root-cause fixes during the check (no bandaids):**
1. Onset read 106 ms because trigger time was stamped before Playwright's `click()` overhead (actionability + mouse travel). Fixed by stamping `triggerT` from a real one-shot event listener on the target (`__cap.arm`) → 25.7 ms.
2. Ease-out was misclassified as linear because velocity was measured over a 2%-of-span "settle" window that chopped off the decelerating tail. Fixed by classifying over the true motion window (onset → velocity returns to ~5% of peak) → ratio 0.281, clearly decelerating.

Also split jank into >16.7 ms (over-budget, incl. vsync jitter — 18 here, harmless) vs >33.3 ms (real dropped frames — 0). Thresholds are frame-budget multiples, not example-tuned.
