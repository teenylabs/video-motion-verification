# Animation Verifier — Master Spec

A motion-aware verification harness for agent-generated animation. It instruments a running component, turns motion into numbers a model can read, judges it in two lanes (motion + appearance) and two modes (spec-match + anomaly-detect), zooms in where the numbers look suspicious, and closes a generate → verify → fix loop — so a human isn't the QA loop for things that move.

This is the single source of truth. It supersedes the separate brief, eval-set, and grading-prompt files.

---

## 1. Brief

**Problem.** Agents generate animations, render them, and verify with screenshots — but motion lives *between* frames (timing, easing, jank, layout shift, "did it even animate"). Screenshots are blind to all of it, so a human becomes the QA loop every iteration. Fix: don't show the verifier the video. Instrument the running animation, record what moved as a time-series, and assert on the numbers.

**Who it's for.** Anyone building UI with agents (me first). Proof set: common web components. Same machine generalizes to any code-driven animation, including 3D characters (the penguin).

**Done means.**
1. A harness that runs any animated component headless, triggers its interaction, and captures motion telemetry + a performance trace + sampled frames.
2. A verifier that reads a capture plus an intent (or signature catalog) and returns structured pass/fail naming specific defects, and can request a zoomed re-sample where it's unsure.
3. A scorer that proves the verifier against a labeled eval set and reports accuracy.
4. A closed generate → verify → fix loop that runs until the calibrated verifier passes.
5. A live demo: a naive frame-only checker passes a janky component; this verifier catches it and the agent fixes it.

**Architecture constraints.**
- Harness is **generic** — no component-specific logic in code. Components, intents, and catalogs are data. (Grep the harness for a component name = bug.)
- Web: Playwright drives a real headless browser. Reuse platform primitives — `PerformanceObserver` for `layout-shift` and long-animation-frame entries, `requestAnimationFrame` timestamps for frame cadence. Don't reinvent jank measurement.
- Render must be **deterministic / replayable** (driven by a controlled clock), so a flagged window reproduces exactly on a second pass. Penguin already has this via `audioTime`; web gets it via clock control.
- Two **modes**, selectable per component: spec-match (compare to a stated intent) and anomaly-detect (flag known failure signatures + outliers, no ideal).
- Generator/mutator and verifier run in **separate contexts**. The verifier sees only the capture + intent/catalog — never answer keys, defect labels, or generator reasoning.

**Process.** Keep `NOTES.md` as running memory (decisions, dead ends, defect→signal mappings). The verifier grades against the rubric in §6; the scorer decides "done," not a human. If an intent is ambiguous, ask — don't invent "correct."

---

## 2. The system (six parts)

1. **Generator + mutator** — produces the eval set: clean components, then one injected defect per copy, labeled (§4).
2. **Harness/runner** — Playwright loads a component, triggers the interaction, records three streams: motion telemetry (per-frame position/transform/opacity of tracked elements via in-page rAF loop), a perf trace (layout-shift + long-animation-frame + frame intervals), and sampled screenshots (start/25/50/75/end). Emits one structured `capture`.
3. **Verifier** — reads capture + intent/catalog, derives motion facts from the numbers, judges in two lanes, returns `{verdict, defects[], uncertain[], zoom_request[]}`. Separate context (§5).
4. **Targeted zoom (coarse-to-fine)** — when the verifier returns a `zoom_request` window, the harness re-renders just that window at high frame density and re-invokes the verifier with the extra frames. The motion lane reuses the existing full-res telemetry sliced to the window; the dense re-render is for the appearance lane. Requires the deterministic render above.
5. **Scorer** — runs the verifier across the labeled eval set, compares to known labels, outputs recall + false-positive rate per defect type and a confusion matrix.
6. **Fix loop** — generate → capture → verify (with zoom as needed) → if fail, hand defects back → fix → re-run, until pass.

---

## 3. Build order (phases — Claude Code executes these)

These are the phases for Claude Code to build, in order. You do not hand-build any of them; the few things that are yours are in §9.

- **Phase 0 — Scaffold (Claude Code's first job).** Create the repo structure, install Playwright, and get one hello-world component rendering headless with a screenshot captured. This is setup — Claude Code does it. You only need a folder, Claude Code pointed at it, and API access in place first.
- **Phase 1 — Harness.** Instrument a modal. Capture telemetry + perf + frames. Sanity-check the numbers against the known animation (~300ms, decelerating curve). Load-bearing — get it solid first.
- **Phase 2 — Eval set(s).** Build the web-UI set (~15 clean components + injected defects, §4), and separately the small penguin set (real bugs from the session log as known-bad + a couple of clean clips). Produce labeled manifests with answer keys quarantined. Two sets, because they exercise different verifier modes (§4).
- **Phase 3 — Verifier.** Build the checker (separate context), spec-match mode first, structured output (§5).
- **Phase 4 — Calibrate (CALIBRATION GOAL).** Run the scorer; iterate the verifier until it clears the bar (§6, §7).
- **Phase 4.5 — Targeted zoom.** Add the `zoom_request` second pass for transient/uncertain cases. Optional but high-value for distortion-type bugs.
- **Phase 5 — Close the loop (GENERATION GOAL).** On new components, wire generate → verify → fix gated by the trusted verifier.
- **Phase 6 — Demo.** Naive frame-only checker passes a janky component; the real verifier catches it; the agent fixes it.

---

## 4. Eval set generation

**Two eval sets, one per verifier mode — scored separately.** The *web-UI set* (below) is synthetic and exercises spec-match mode; it's the main calibration target. The *penguin set* is small and real — seed it from the actual bugs in the session log (dead beak, smear, seam pop, stuck mouth, lip-sync drift) as labeled known-bad, plus a couple of clean clips as known-good — and it exercises anomaly-detect mode. Don't merge them; mixing modes muddies the confusion matrix. Each mode is proven against its own set before it's trusted; the penguin set just needs to show the anomaly verifier catches the real failures.

**Building the penguin set (recreate, don't hunt).** The render is deterministic — a pure function of `audioTime` — so the clean clips and their channel data come back by re-running the existing render setup (the Three.js scene, rig, and clock-driven `dbg-render-voice.mjs`). The lost output data is cheap to regenerate, not gone. The labeled bad clips are produced the same way the web-UI defects are: take the good render and inject one known fault per signature — animate the jaw without opening the mouth-gap (dead beak), hold the mouth open (stuck), desync mouth from audio (lip-sync drift), force a jump at a chunk boundary (seam pop), let body verts drift (smear) — each labeled. **Confirm first:** the render setup itself still runs. If only the output data was lost, you're fine. If the render setup is gone too, that's the expensive piece — decide whether to reconstruct it or lead with the web-UI side and keep the penguin as the origin story.

The web-UI set: author correct components once, then mechanically inject **one** known defect per copy. One clean component → many labeled variants, each with a correct counterpart.

**Clean set (~15):** modal slide-in, toast, dropdown, accordion, skeleton→content, tooltip, button press, route transition, carousel, tabs cross-fade, drawer, progress bar, spinner, like/heart toggle, staggered list. Each gets a one-line intent.

**Defect catalog (mutations):**

| # | Defect | Lane | Mutation | Detection signal |
|---|--------|------|----------|------------------|
| 1 | Animation missing | motion | `transition: none` / duration 0 | Property jumps instantly; no intermediate samples |
| 2 | Wrong easing | motion | linear or bad cubic-bezier | Velocity constant instead of decelerating |
| 3 | Wrong duration | motion | 0.5× or 3× | Completes at wrong timestamp |
| 4 | Stuck / never completes | motion | end state never reached / loops | Property never settles within timeout |
| 5 | Wrong end state | motion | wrong final position/opacity | Final value ≠ intended |
| 6 | Layout shift | motion | animate `top`/`height`/`margin` not `transform` | layout-shift entries exceed threshold |
| 7 | Jank / dropped frames | motion | block main thread during animation | frame intervals >16.7ms; long-frame entries |
| 8 | Premature/late trigger | motion | starts before/after interaction | onset timestamp misaligned with trigger |
| 9 | Wrong direction | motion | animates the wrong way | sign of property delta reversed |
| 10 | Occlusion / z-index | appearance | element hidden behind sibling | frame shows it hidden though telemetry "moved" |
| 11 | Visual glitch mid-animation | appearance | flicker/overlap/wrong color at frames | a sampled frame looks wrong |
| 12 | Off-screen / cut off | appearance | animates outside viewport/container | frame shows it clipped |
| 13 | Stale render (sanity) | delivery | unchanged output on re-render | content checksum unchanged when it should differ |

**Instrumentation per test:** drive with Playwright; capture DOM telemetry (rAF loop), perf trace (layout-shift + long-frame + frame intervals), and 5 sampled screenshots.

**Manifest (one record per test):**
```json
{ "test_id":"modal__wrong_easing", "component":"modal-slide-in", "variant":"wrong_easing",
  "lane":"motion", "intent":"Slides up ~300ms ease-out, opacity 0→1, no layout shift, lands centered.",
  "expected_signal":"velocity constant instead of decelerating" }
```
`variant`, `lane`, `expected_signal` are answer keys — the verifier never sees them.

---

## 5. Verifier grading prompt

Runs in its own context. Inputs: the capture (+ frames) and an intent (spec-match) or signature catalog (anomaly-detect). No answer keys.

```
You are a motion verifier. You judge whether an animation behaved correctly, using recorded data — NOT by watching it. You did not see it play. Inputs:

1. MOTION TELEMETRY — per-frame: timestamp, and for each tracked element its position, transform, scale, opacity.
2. PERFORMANCE TRACE — layout-shift entries (value, time), long-animation-frame/long-task entries (duration, time), frame intervals.
3. FRAMES — a few still screenshots with timestamps.

Critical: motion facts come from the TELEMETRY and TRACE numbers. The FRAMES are stills — use them only for appearance, never to judge smoothness or timing. Do not claim to perceive motion you did not measure.

Derive motion facts numerically first:
- Did it move: total change above a small threshold.
- Duration: first change → settle (last meaningful change).
- Easing: velocity (delta between samples) over time — decelerating to zero = ease-out; constant = linear; rising = ease-in.
- Final state: last stable value. Overshoot: passed the final value and returned.
- Onset: motion start vs trigger time.
- Jank: frame intervals above ~16.7ms; long-frame entries.
- Layout shift: sum of layout-shift values; flag above threshold.

MODE (told per run):
— SPEC-MATCH — Given an INTENT. Judge ONLY against it. Do not invent requirements; if the intent is silent on something, do not fail it for that.
— ANOMALY-DETECT — Given a SIGNATURE CATALOG. No ideal to match. Flag only catalogued signatures or clear statistical outliers per the rules; name which fired.

Appearance lane (both modes): use frames to flag occlusion, clipping, off-screen, overlap, wrong color, visibly broken/distorted rendering.

Zoom: if a defect or uncertainty is localized to a time window and you need a closer look (e.g., suspected transient distortion), return it in zoom_request with the window and reason. You will be re-invoked with dense frames for that window.

Rules: every defect cites specific numbers as evidence; one entry per distinct defect; if data is insufficient, list under uncertain — don't guess; "pass" only if zero defects.

Output strict JSON only:
{
  "verdict": "pass" | "fail",
  "mode": "spec-match" | "anomaly-detect",
  "defects": [ { "type":"", "lane":"motion"|"appearance", "severity":"high"|"medium"|"low", "evidence":"" } ],
  "uncertain": [ "" ],
  "zoom_request": [ { "start_t":0, "end_t":0, "reason":"" } ],
  "summary": ""
}
```

**Intent template (spec-match):**
```
INTENT (modal-slide-in):
- Trigger: click the button.
- Motion: modal moves from below viewport to vertically centered.
- Duration: ~300ms (accept 250–350ms).
- Easing: ease-out, no overshoot.
- Opacity: 0 → 1 over the same window.
- Performance: no layout shift; no dropped frames.
- Onset: begins within ~50ms of the click.
```

**Signature catalog template (anomaly-detect) — seed from real bugs:**
```
SIGNATURE CATALOG (talking-character):
- dead_part: a part that should articulate stays ~constant while its driver varies (jaw angle changes but mouth-gap flat).
- stuck_open: a property that should cycle never returns near rest.
- lipsync_drift: correlation(mouth-open series, audio envelope) < 0.7.
- seam_pop: bone/vertex series jumps at a chunk boundary (per-frame delta > ε).
- distortion_smear: a region expected stable (body) shows per-vertex displacement above threshold, OR surface-stretch (edge length/vertex spread) exceeds baseline.
- jerk: frame-to-frame acceleration spikes above threshold = non-smooth.
Outlier rule: anything moving > N std beyond its own per-clip baseline is a candidate; report as "outlier" with numbers.
```

**Wiring notes:** pass the verifier compact JSON (downsample to one sample per rendered frame + summary stats) plus frame images — never thousands of raw rows. Same prompt for every component; only mode + intent/catalog change. Never pass the answer key.

---

## 5b. Expressing "good" — format, growth, generalization, and the interview

The verifier never decides "good" on its own. You supply the standard; it measures and compares. This section is how that standard is written, and how it grows.

### How "good" is expressed
Every intent line must be something a number can confirm or deny. Translate the vibe into observable properties by walking the dimensions: what moves (and which property); trigger; start → end state; duration + tolerance; easing shape (and overshoot yes/no); timing (onset, stagger); negatives (no layout shift, no dropped frames); and explicit don't-cares.

The test for each line: *could I point at the measurement and say yes or no?* If not, make it concrete, push it to the appearance lane, or drop it.

Worked example — a vibe becomes an intent:
- **Vibe:** "a smooth modal that slides up and feels natural."
- **Expressed:** Click the button → the modal moves from below the viewport to vertically centered, over ~300ms (accept 250–350), decelerating to a stop with no overshoot, opacity 0→1 across the same window, no layout shift, no dropped frames, motion starts within ~50ms of the click. *Don't care:* exact pixel start position, color.

"Smooth" became "decelerating, no dropped frames." "Natural" became "ease-out, no overshoot, prompt onset." The taste is preserved, just made measurable.

For anomaly mode, express the *failure* plus a signal plus a threshold — and read the threshold off data (a clean clip's normal range, or the gap between a known-good and known-bad clip), never guessed.

### It grows over time
You do not define all of "good" up front. Start with a first-pass intent (or catalog), then **every time an error escapes** — the verifier missed it, or a human caught something — add a new line or a new signature. The standard accretes from experience. This is the memory/outer loop: fail → investigate → verify → distill → record. Intents and the signature catalog are living files, versioned in the repo, that grow run over run.

### Generalize, don't patch
When an error is found, push the fix up to the most general correct level so the whole *type* can't recur. The ladder:
- **Instance:** "this modal overshot on this run."
- **Local:** tighten this modal's intent.
- **Generalized rule:** "entrance transitions must not overshoot unless the intent explicitly allows it" — now applies to every entrance component.
- **Shared library:** the generalized rule joins a default check-set every component inherits unless it opts out.

So "good" lives in two layers: per-component intents (specific) plus a shared library of generalized checks and signatures (broad defaults). Add each new error at the highest correct layer. This is also what lets the verifier catch failures in components it has never seen — the generalized checks apply to new work automatically.

### The interview (the authoring UX)
Writing a complete, checkable intent is the hard, human-judgment part — so the system should guide it rather than ask the user to author cold. The interview elicits the standard:
- The user describes the animation in plain English (the vibe).
- The interviewer walks the dimensions and asks only the questions the description left ambiguous: "Should the exit be as slow as the entrance? Is overshoot okay here? Do you care about the exact start position?"
- It proposes defaults from the shared library ("entrances are usually ease-out ~300ms, no overshoot — keep these?"), so the user confirms or edits rather than authors.
- Output: a structured intent the user approves.
- For anomaly mode, it asks the user to point at or describe a failure they've seen, turns it into a signature, and suggests where to read the threshold from a clean clip.
- It also fires at the **generalize moment**: when a new error is caught, the interview asks "Add a check for this? Just this component, or all of this type?" — turning generalize-don't-patch into a one-tap decision.

The interview is the UX over both authoring and the grow/generalize loop, and it's what makes expressing "good" tractable for someone who isn't a motion engineer. Scope note: build it after the core loop works — it's the product surface, not needed to prove the thesis — but it's the natural front door and a strong demo of its own ("describe it in plain English, get a checkable spec").

---

## 6. RUBRIC.md (verifiable)

1. Harness captures, for any component: per-frame telemetry, a perf trace with layout-shift + long-frame entries, ≥5 frames. A known modal's capture shows the expected ~300ms decelerating motion.
2. Verifier returns structured `{verdict, defects[], uncertain[], zoom_request[]}` with a specific evidence string per defect.
3. Scorer on the labeled eval set: ≥90% recall on motion-lane defects, ≥80% on appearance-lane, <10% false positives on clean. Outputs a confusion matrix.
4. Generator/mutator and verifier never share a context; verifier inputs contain no answer keys (grep gate).
5. Harness contains no component-specific identifiers (grep gate).
6. Closed loop: a deliberately broken new component reaches "verifier passes" without human edits to the component code.

---

## 7. Goal statements

**Calibration:**
`/goal The verifier classifies the labeled eval set at ≥90% recall on motion-lane defects and ≥80% on appearance-lane, with <10% false positives on clean components. Output a confusion matrix each run. Iterate the verifier (prompt, ingested telemetry, thresholds) until the bar is met three runs running. Never let the verifier see answer keys.`

**Generation loop:**
`/goal Given a component intent, generate the component, then loop generate → capture → verify → fix until the calibrated verifier reports zero defects across both lanes. Use the calibrated verifier unchanged; honor zoom_requests.`

---

## 8. Orchestration rules
- Verifier is a separate agent / separate context from the generator. Independent grading beats self-critique.
- `RUBRIC.md` is the gate; the scorer decides "done."
- The eval set is ground truth — the verifier earns trust by score, not assertion.
- `NOTES.md` is outer-loop memory: fail → investigate → verify → distill into a rule.
- Save the workflow scripts — the "rerun on any animation" proof.

---

## 8b. Orchestration setup — the wiring (Claude Code does this; you just type the prompts)

You will not write any of this. This section tells Claude Code how to wire the orchestration, and gives you the plain-English prompts to type. Four tools, each doing a different job:

- **Subagents** = the workers: a *generator*, a *mutator*, and a *verifier*. Claude Code spawns them.
- **Skill** = the verifier grading prompt (§5). The verifier subagent follows it, unchanged, every run.
- **Dynamic workflow** = a script that fans work out to many agents in the background. Used for the two big parallel jobs: building the eval set, and scoring the verifier. The orchestration is saved as a reusable `/command`, so you can rerun the whole setup on a new set of components later.
- **`/goal`** = a hill-climbing loop toward a condition. Used for calibration and the per-component fix loop. Different from a workflow: `/goal` climbs toward a target; a workflow fans out. They nest — each calibration step runs the scoring workflow.

**Order Claude Code should build it in:** primitives first, orchestration second. The harness (Phase 1) and verifier (Phase 3) must exist before the workflows, because the workflows just call them. So: harness → verifier → eval-gen workflow → scoring workflow → calibration `/goal` → generation `/goal`.

**The wiring, piece by piece:**
- *Eval-gen workflow* — fans out: for each clean component, a generator agent makes the clean version; a mutator agent makes one variant per defect in the §4 catalog; the harness captures telemetry + trace + frames for each; the script writes the labeled manifest, with the answer keys (`variant`, `lane`, `expected_signal`) in a separate file the verifier is never given.
- *Scoring workflow* — fans out: a verifier agent (separate context, fed only the capture + intent) runs on every capture; the script compares each verdict to the manifest answer key and emits a confusion matrix with per-defect recall and false-positive rate. The generator and verifier being separate agents here is what enforces no-leakage structurally.
- *Calibration `/goal`* — target is the accuracy bar in §6/§7. Each iteration runs the scoring workflow; Claude iterates the verifier (its prompt, ingested telemetry, thresholds) until the bar holds three runs running.
- *Generation `/goal`* — target is "verifier passes." Loops generate → capture → verify → fix on a new component.

**The prompts you actually type** (in your own words; "use a workflow" or `ultracode` triggers one):

- Build the eval set:
  > use a workflow to build the eval set: for each component in my list, generate a clean version and one variant per defect in the catalog, capture telemetry + performance trace + frames for each, and write a labeled manifest — keep the answer keys in a separate file the verifier never sees.

- Score the verifier:
  > use a workflow to run the verifier over every capture, comparing each verdict to the manifest answer key, and output a confusion matrix with recall and false-positive rate per defect type. The verifier runs as a separate agent that only receives the capture and the intent.

- Calibrate: paste the calibration `/goal` from §7.
- Save a workflow to reuse: run `/workflows`, select the run, press `s` (saves it as a `/command`).

**Practical notes for Claude Code and you:**
- Requires Claude Code v2.1.154+. On Pro, enable Dynamic workflows in `/config`.
- Gauge cost on a slice first: run eval-gen on 2–3 components before all ~15.
- Workflows run in the background — watch with `/workflows`. In auto mode / headless (`claude -p`) they run unattended with no prompts, which is how you let the eval-gen and scoring run while you work on intents and thresholds.
- Caps: 16 agents concurrent, 1,000 per run — enough headroom for the full eval set.

---

## 9. Who does what

**Claude Code does (hand it this spec and let it work):**
- Phases 0–6 above: scaffold, build the harness, generate the eval sets, build and calibrate the verifier, add zoom, close the loop, prep the demo.
- Runs the eval-gen and scoring as background workflows, and the calibration/generation loops as goals (§8b).
- Let it self-correct against the rubric rather than hand-editing its code. The verifier catching and fixing its own misses is the point, and the run's log should reflect the system working, not you patching it.

**You do (the parts no tool can):**
1. **Set up the environment first:** a repo/folder, Claude Code installed and pointed at it, API access in place. Then Claude Code runs Phase 0.
2. **Write the intents and the anomaly signatures + thresholds.** Highest-leverage work and the only genuinely-yours part, because it's where "good" gets defined (§5b). Seed the penguin signatures and thresholds from the real bugs in your session log. You don't have to finish these before Claude Code starts — they only need to be ready by the time the verifier runs (Phase 3–4), so write them while the harness and penguin run.
3. **Kick off the penguin as a background job early** (anomaly mode, using the channels your session already dumps), so it makes progress while you write intents and Claude Code builds the harness.
4. **Answer Claude Code's questions** as they come up — that's the main way you steer.
5. **Check the calibration score** before trusting the verifier. When it honestly catches the known defects, let it add zoom and close the loop.
6. **Review the demo** at the end.

The shape is parallel, not a relay: Claude Code scaffolds and builds the harness while you write intents and the penguin runs. The intents converge with the verifier exactly when it needs them.

---

## 10. Cut order (if scope gets tight)
1. Cut the generation loop (Phase 5) — the harness, verifier, and a passing eval already demonstrate the core idea.
2. Cut targeted zoom (4.5).
3. Cut the appearance lane to a single end-frame check (keep motion telemetry — the novel part).
4. Shrink the eval set, never below ~30 labeled examples.
5. Never cut: the harness capturing real motion telemetry, and the demo showing the naive checker miss what yours catches.

## 11. Demo (90 seconds)
1. "Agents check UIs with screenshots. Screenshots can't see motion." Show a janky modal; naive checker says fine.
2. Real verifier on the same component: reports the exact defect (constant-velocity slide, 4 dropped frames).
3. Agent reads it, fixes it; re-run; passes — visibly smooth.
4. "Proven, not trusted" — show the confusion matrix.
5. Close: "Everyone closing the agentic design loop did it with screenshots. This is the half they can't see."

## 12. Submission checklist
- [ ] Live URL / runnable harness
- [ ] This spec (brief + rubric)
- [ ] Workflow scripts
- [ ] Session log (untouched)
- [ ] NOTES.md
- [ ] Confusion matrix from the scorer
