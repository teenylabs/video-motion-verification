// Generic harness runner. Reads a component's config (data) and drives the page.
// No component-specific logic lives here — selectors, trigger, window, and frame
// sample points all come from component.json. (Grep gate: no component names.)

import { chromium } from 'playwright';
import { instrument } from './instrument.mjs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export async function runCapture(componentDir, outDir) {
  const cfg = JSON.parse(await fs.readFile(path.join(componentDir, 'component.json'), 'utf8'));
  const entryUrl = pathToFileURL(path.join(componentDir, cfg.entry)).href;
  const viewport = cfg.viewport ?? { width: 800, height: 600 };
  const framesDir = path.join(outDir, 'frames');
  await fs.mkdir(framesDir, { recursive: true });

  const browser = await chromium.launch();
  try {
    // ---- Pass 1: real-time telemetry + perf trace ----
    const telemetry = await realtimePass(browser, { entryUrl, viewport, cfg });

    // ---- Pass 2: deterministic frames (timeline-stepped) ----
    const frames = await framesPass(browser, { entryUrl, viewport, cfg, framesDir });

    const capture = {
      component: cfg.id,
      capturedAt: new Date().toISOString(),
      viewport,
      trigger: cfg.trigger ?? null,
      tracked: telemetry.tracked,
      triggerT: telemetry.triggerT,
      telemetry: { samples: telemetry.samples, frameIntervals: telemetry.frameIntervals },
      perf: telemetry.perf,
      frames,
    };
    await fs.writeFile(path.join(outDir, 'capture.json'), JSON.stringify(capture, null, 2));
    return capture;
  } finally {
    await browser.close();
  }
}

async function realtimePass(browser, { entryUrl, viewport, cfg }) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  await page.addInitScript(instrument, cfg.track);
  await page.goto(entryUrl, { waitUntil: 'load' });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

  await page.evaluate(() => window.__cap.start());
  if (cfg.trigger) {
    await page.evaluate((trigger) => window.__cap.arm(trigger), cfg.trigger);
    await dispatchTrigger(page, cfg.trigger);
  }
  await page.waitForTimeout(cfg.captureWindowMs ?? 1000);
  const telemetry = await page.evaluate(() => window.__cap.stop());
  await ctx.close();
  return telemetry;
}

async function framesPass(browser, { entryUrl, viewport, cfg, framesDir }) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  await page.goto(entryUrl, { waitUntil: 'load' });

  const fractions = cfg.frameSamples ?? [0, 0.25, 0.5, 0.75, 1.0];
  const frames = [];

  if (!cfg.trigger) {
    // Nothing to animate — best-effort single state, screenshot at each requested fraction.
    for (let i = 0; i < fractions.length; i++) {
      const file = path.join(framesDir, `frame_${i}_${pct(fractions[i])}.png`);
      await page.screenshot({ path: file });
      frames.push({ fraction: fractions[i], t: null, file: path.basename(file), mode: 'static' });
    }
    await ctx.close();
    return frames;
  }

  // Trigger, let CSS transitions register, then take control of the timeline.
  await dispatchTrigger(page, cfg.trigger);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const maxEnd = await page.evaluate(() => {
    const anims = document.getAnimations();
    anims.forEach((a) => a.pause());
    let m = 0;
    for (const a of anims) {
      const ct = a.effect.getComputedTiming();
      const end = ct.endTime ?? ((ct.delay ?? 0) + (ct.activeDuration ?? 0));
      if (end > m) m = end;
    }
    return m;
  });

  const stepped = maxEnd > 0;
  for (let i = 0; i < fractions.length; i++) {
    const t = stepped ? fractions[i] * maxEnd : null;
    if (stepped) {
      await page.evaluate((time) => {
        document.getAnimations().forEach((a) => { a.currentTime = time; });
      }, t);
    }
    const file = path.join(framesDir, `frame_${i}_${pct(fractions[i])}.png`);
    await page.screenshot({ path: file });
    frames.push({
      fraction: fractions[i],
      t: t === null ? null : +t.toFixed(2),
      file: path.basename(file),
      mode: stepped ? 'timeline-stepped' : 'static-fallback',
    });
  }
  await ctx.close();
  return frames;
}

async function dispatchTrigger(page, trigger) {
  switch (trigger.type) {
    case 'click': return page.click(trigger.selector);
    case 'hover': return page.hover(trigger.selector);
    case 'focus': return page.focus(trigger.selector);
    default: throw new Error(`unknown trigger type: ${trigger.type}`);
  }
}

const pct = (f) => String(Math.round(f * 100)).padStart(3, '0');
