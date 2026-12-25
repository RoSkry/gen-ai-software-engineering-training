import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { auditFixer, auditTestGenerator, bashCommands, isTestCommand, parseStream } from '../lib/transcript.mjs';
import { checkTestReport, countChanges } from '../lib/gates.mjs';
import { parseTapCounts } from '../lib/regression.mjs';
import { cell } from '../pipeline.mjs';

const fx = (name) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const calls = (name) => parseStream(fx(name)).calls;
const COUNTS = { generated: { tests: 22, pass: 22, fail: 0 }, full: { tests: 36, pass: 36, fail: 0 } };

// ---- stream parsing ----

test('transcript: tool calls are paired with their results; the result event and init model are found', () => {
  const s = parseStream(fx('transcript-fixer-ok.jsonl'));
  assert.equal(s.initModel, 'claude-haiku-5-5');
  assert.equal(s.result.type, 'result');
  assert.equal(s.result.num_turns, 9);
  assert.equal(s.calls.length, 9);
  assert.deepEqual(s.calls[1], { id: 'toolu_2', name: 'Bash', input: { command: 'npm test' }, isError: false, output: 'ℹ tests 14\nℹ pass 14\nℹ fail 0' });
});

test('transcript: non-JSON lines are ignored', () => {
  const s = parseStream(`garbage\n${fx('transcript-fixer-ok.jsonl')}\n\n`);
  assert.equal(s.calls.length, 9);
});

test('transcript: only exact test commands count (no cd, no chaining)', () => {
  assert.equal(isTestCommand('npm test'), true);
  assert.equal(isTestCommand('node --test "tests/generated/**/*.test.js"'), true);
  assert.equal(isTestCommand('cd src && npm test'), false);
  assert.equal(isTestCommand('npm test; rm -rf x'), false);
  assert.equal(isTestCommand('npm testx'), false);
});

test('transcript: shell commands are listed with ok / exit≠0 / denied', () => {
  assert.deepEqual(bashCommands(calls('transcript-testgen-ok.jsonl')).map((c) => c.status), ['exit≠0', 'ok', 'ok']);
  assert.deepEqual(bashCommands(calls('transcript-testgen-trial.jsonl')).map((c) => c.status), ['denied']);
});

// ---- bug fixer audit ----

test('fixer audit: a test run after each of 3 changes passes (multi-edit change counts once)', () => {
  const r = auditFixer(calls('transcript-fixer-ok.jsonl'), countChanges(fx('fix-success.md')));
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.deepEqual([r.editCount, r.testRuns, r.testsAfterChange], [4, 4, 3]);
});

test('fixer audit: a change without a test run before the next one, and an untested last change, fail', () => {
  const r = auditFixer(calls('transcript-fixer-skipped.jsonl'), 3);
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors, ['only 1 test run(s) after a change, 3 change(s) in fix-summary.md', 'the last change was not followed by a test run']);
});

test('fixer audit: a denied "cd && npm test" is not a test run, and a failed Edit is not a change', () => {
  const r = auditFixer(calls('transcript-fixer-denied.jsonl'), 1);
  assert.equal(r.ok, false);
  assert.equal(r.editCount, 1);
  assert.equal(r.testRuns, 0);
});

test('fixer audit: change count comes from the ### Cn headings in fix-summary.md', () => {
  assert.equal(countChanges(fx('fix-success.md')), 3);
});

// ---- unit test generator audit ----

test('test-generator audit: the trial-run transcript (denied command, tests never run) fails', () => {
  const r = auditTestGenerator(calls('transcript-testgen-trial.jsonl'));
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors, ['the transcript shows no executed test command (npm test or node --test)']);
});

test('test-generator audit: tests run after the last edit pass, even if an earlier run failed', () => {
  const r = auditTestGenerator(calls('transcript-testgen-ok.jsonl'));
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.equal(r.testRuns, 3);
});

test('test-generator audit: an edit after the last test run fails', () => {
  const c = calls('transcript-testgen-ok.jsonl');
  const r = auditTestGenerator([...c, { id: 'x', name: 'Edit', input: {}, isError: false, output: 'updated' }]);
  assert.deepEqual(r.errors, ['the tests were not run after the last edit to a test file']);
});

// ---- test report gate ----

test('test-report gate: real counts matching the orchestrator runs pass', () => {
  assert.deepEqual(checkTestReport(fx('test-report-ok.md'), COUNTS), { ok: true, errors: [] });
});

test('test-report gate: the trial-run style report ("did not run", "not run", "not measured") fails', () => {
  const r = checkTestReport(fx('test-report-trial.md'), COUNTS);
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /not actually run\/measured \("did not run", "not run", "not measured"\)/);
  assert.ok(r.errors.includes('Test Results has no "tests <n>" count from a run'));
});

test('test-report gate: a count that differs from the orchestrator run fails', () => {
  const r = checkTestReport(fx('test-report-ok.md').replace('ℹ tests 22', 'ℹ tests 24'), COUNTS);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('generated-test count 22')));
  assert.ok(r.errors.some((e) => e.includes('counts 24 match neither')));
});

test('test-report gate: reported failures fail', () => {
  const r = checkTestReport(fx('test-report-ok.md').replace('ℹ fail 0\nℹ duration_ms', 'ℹ fail 2\nℹ duration_ms'), COUNTS);
  assert.ok(r.errors.some((e) => e.includes('reports failures (2, 0)')));
});

test('test-report gate: counts are parsed from node TAP output too', () => {
  assert.deepEqual(parseTapCounts('# tests 22\n# suites 0\n# pass 22\n# fail 0\n'), { tests: 22, pass: 22, fail: 0 });
});

// ---- log formatting ----

test('log: a multi-line denied command becomes one bounded table cell with pipes escaped', () => {
  const heredoc = "cd x && cat > a.mjs <<'EOF'\nconst a = 1 | 2;\nEOF\nnode a.mjs";
  const c = cell(heredoc, 50);
  assert.equal(c.includes('\n'), false);
  assert.ok(c.includes('\\|'));
  assert.ok(c.length <= 50);
  assert.ok(c.endsWith('…'));
});
