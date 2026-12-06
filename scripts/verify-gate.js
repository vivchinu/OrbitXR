#!/usr/bin/env node
// Scoped verification Stop hook for LaunchWindow XR.
//
// - No `.verify-active` marker → exit 0 immediately (ordinary tasks are never blocked).
// - Marker present → run `node verify.js` and `npm run build`.
//     both exit 0  → delete the marker, exit 0.
//     either fails → print diagnostics to stderr, exit 2 (blocks Claude from stopping).
//
// Only this script may delete `.verify-active` (see CLAUDE.md §6).

import { spawnSync } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MARKER = join(ROOT, '.verify-active');
const TAIL_LINES = 60;

if (!existsSync(MARKER)) {
  process.exit(0);
}

function run(label, command, args) {
  const started = Date.now();
  const result = spawnSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    shell: process.platform === 'win32', // npm is npm.cmd on Windows
    env: process.env,
    maxBuffer: 64 * 1024 * 1024,
  });
  const code = result.error ? -1 : result.status ?? -1;
  const output = [result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n').trim();
  return { label, code, output, ms: Date.now() - started };
}

function tail(text, n) {
  const lines = text.split(/\r?\n/);
  return lines.length > n ? ['…', ...lines.slice(-n)].join('\n') : text;
}

const results = [
  // Quote node's path under the Windows shell (e.g. "C:\Program Files\nodejs\node.exe").
  run('node verify.js', process.platform === 'win32' ? `"${process.execPath}"` : process.execPath, ['verify.js']),
  run('npm run build', 'npm', ['run', 'build']),
];

for (const r of results) {
  console.log(`[verify-gate] ${r.code === 0 ? 'PASS' : 'FAIL'} ${r.label} (exit ${r.code}, ${r.ms} ms)`);
}

const failed = results.filter((r) => r.code !== 0);

if (failed.length > 0) {
  const lines = ['[verify-gate] BLOCKED: verification gate is active (.verify-active) and checks failed.'];
  for (const r of failed) {
    lines.push('', `── ${r.label} exited ${r.code} ──`, tail(r.output || '(no output)', TAIL_LINES));
  }
  lines.push(
    '',
    'Fix the physics/build (do not loosen verify.js tolerances), then stop again.',
    'Do not delete .verify-active manually — this gate removes it once both checks exit 0.',
  );
  process.stderr.write(lines.join('\n') + '\n');
  process.exit(2);
}

unlinkSync(MARKER);
console.log('[verify-gate] All checks passed — .verify-active removed.');
process.exit(0);
