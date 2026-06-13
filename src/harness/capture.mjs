#!/usr/bin/env node
// CLI: capture a component and print the Phase 1 sanity-check facts.
//   node src/harness/capture.mjs --component <id>
//   node src/harness/capture.mjs --component <id> --json   (dump facts as JSON)
// <id> is a folder name under components/ — the harness stays component-agnostic.

import { runCapture } from './runner.mjs';
import { deriveFacts, formatFacts } from './analyze.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : null;
}

const id = arg('component');
if (!id) {
  console.error('usage: capture.mjs --component <id> [--json]');
  process.exit(1);
}

const componentDir = path.join(ROOT, 'components', id);
const outDir = path.join(ROOT, 'captures', id);

const t = Date.now();
const capture = await runCapture(componentDir, outDir);
const facts = deriveFacts(capture);

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(facts, null, 2));
} else {
  console.log(`\n=== capture: ${id} (${((Date.now() - t) / 1000).toFixed(1)}s) ===\n`);
  console.log(formatFacts(facts));
  console.log(`\ncapture.json + frames -> captures/${id}/`);
}
