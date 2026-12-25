// Regression proof: the generated [Dn] tests must FAIL on the code before the fix and PASS on the fixed code.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { git } from './git.mjs';

export const GENERATED_GLOB = 'tests/generated/**/*.test.js';
const TAG = /^\[(D\d+)\]/;

// Parse node:test TAP output into Map<testName, 'pass'|'fail'> (a name seen twice fails if any run failed).
export function parseTap(output) {
  const results = new Map();
  for (const line of String(output).replace(/\r\n/g, '\n').split('\n')) {
    const m = line.match(/^\s*(not ok|ok)\s+\d+(?:\s+-\s+(.*?))?(?:\s+#\s*(SKIP|TODO)\b.*)?$/i);
    if (!m || !m[2]) continue;
    if (m[3]) continue; // skipped or todo tests prove nothing
    const name = m[2].replace(/\\#/g, '#').replace(/\\\\/g, '\\').trim();
    const verdict = m[1].toLowerCase() === 'ok' ? 'pass' : 'fail';
    if (results.get(name) !== 'fail') results.set(name, verdict);
  }
  return results;
}

// Summary counts from node:test TAP output ("# tests 22", "# pass 22", "# fail 0").
export function parseTapCounts(output) {
  const get = (k) => Number(String(output).match(new RegExp(`^# ${k} (\\d+)`, 'm'))?.[1] ?? NaN);
  return { tests: get('tests'), pass: get('pass'), fail: get('fail') };
}

// defects: ['D1', 'D2', ...]; before/after: Maps from parseTap.
export function evaluateRegression(defects, before, after) {
  const rows = defects.map((defect) => {
    const names = [...after.keys()].filter((n) => n.match(TAG)?.[1] === defect);
    const failedBefore = names.filter((n) => before.get(n) !== 'pass').length; // missing = could not run = fails
    const passedAfter = names.filter((n) => after.get(n) === 'pass').length;
    let verdict = 'PASS';
    if (names.length === 0) verdict = 'FAIL: no [Dn]-tagged test';
    else if (failedBefore === 0) verdict = 'FAIL: no tagged test fails before the fix';
    else if (passedAfter !== names.length) verdict = 'FAIL: tagged test fails after the fix';
    return { defect, tests: names.length, failedBefore, passedAfter, verdict, names };
  });
  const untaggedFailing = [...after.entries()]
    .filter(([n, v]) => !TAG.test(n) && v === 'fail')
    .map(([n]) => n);
  const ok = rows.length > 0 && rows.every((r) => r.verdict === 'PASS') && untaggedFailing.length === 0;
  return { ok, rows, untaggedFailing };
}

export function formatRegressionTable({ ok, rows, untaggedFailing }, ref) {
  const lines = [
    `Generated tests were run against \`${ref}\` (a temporary git worktree) and against the fixed working tree.`,
    '',
    '| Defect | Tagged tests | Failed before fix | Passed after fix | Verdict |',
    '|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.defect} | ${r.tests} | ${r.failedBefore} | ${r.passedAfter} | ${r.verdict} |`),
    '',
  ];
  if (untaggedFailing.length) lines.push(`Untagged tests failing after the fix: ${untaggedFailing.join(', ')}`, '');
  lines.push(`**Regression proof: ${ok ? 'PASSED' : 'FAILED'}**`);
  return lines.join('\n');
}

// A child test run must not inherit the parent's node:test context, or it silently skips its files.
export function cleanTestEnv(env = process.env) {
  const { NODE_TEST_CONTEXT, ...rest } = env;
  return rest;
}

export function runGeneratedTests(cwd) {
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', GENERATED_GLOB], {
    cwd, env: cleanTestEnv(), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 120000,
  });
  return { status: r.status, output: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

// Never modifies the working tree: the old code is checked out into a temporary worktree outside the repo.
export function runRegressionProof({ root, appRel, appDir, ref, defects }) {
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'hw4-before-'));
  try {
    git(['worktree', 'add', '--detach', wt, ref], root);
    const wtApp = path.join(wt, appRel);
    fs.cpSync(path.join(appDir, 'tests', 'generated'), path.join(wtApp, 'tests', 'generated'), { recursive: true });
    const beforeRun = runGeneratedTests(wtApp);
    const afterRun = runGeneratedTests(appDir);
    const result = evaluateRegression(defects, parseTap(beforeRun.output), parseTap(afterRun.output));
    return { ...result, beforeOutput: beforeRun.output, afterOutput: afterRun.output };
  } finally {
    git(['worktree', 'remove', '--force', wt], root, { allowFail: true });
    git(['worktree', 'prune'], root, { allowFail: true });
    fs.rmSync(wt, { recursive: true, force: true });
  }
}
