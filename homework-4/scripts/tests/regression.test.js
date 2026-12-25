import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evaluateRegression, formatRegressionTable, parseTap, runRegressionProof } from '../lib/regression.mjs';

const fx = (name) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

test('tap: names are unescaped, nested tests are read, skipped tests are ignored', () => {
  const r = parseTap(fx('tap-sample.txt'));
  assert.equal(r.get('[D1] page # two'), 'pass');
  assert.equal(r.get('[D2] fails'), 'fail');
  assert.equal(r.get('[D3] nested ok'), 'pass');
  assert.equal(r.has('[D1] skipped'), false);
  assert.equal(r.get('tests\\generated\\b.test.js'), 'fail');
});

test('regression: each defect needs a tagged test that fails before and passes after', () => {
  const before = new Map([['[D1] a', 'fail'], ['[D1] b', 'pass'], ['[D2] c', 'fail']]);
  const after = new Map([['[D1] a', 'pass'], ['[D1] b', 'pass'], ['[D2] c', 'pass'], ['helper ok', 'pass']]);
  const r = evaluateRegression(['D1', 'D2'], before, after);
  assert.equal(r.ok, true);
  assert.deepEqual(r.rows.map((x) => [x.defect, x.tests, x.failedBefore, x.passedAfter]), [['D1', 2, 1, 2], ['D2', 1, 1, 1]]);
});

test('regression: a test that already passed before the fix proves nothing', () => {
  const r = evaluateRegression(['D1'], new Map([['[D1] a', 'pass']]), new Map([['[D1] a', 'pass']]));
  assert.equal(r.ok, false);
  assert.equal(r.rows[0].verdict, 'FAIL: no tagged test fails before the fix');
});

test('regression: a defect without a tagged test fails', () => {
  const r = evaluateRegression(['D1', 'D3'], new Map([['[D1] a', 'fail']]), new Map([['[D1] a', 'pass']]));
  assert.equal(r.ok, false);
  assert.equal(r.rows[1].verdict, 'FAIL: no [Dn]-tagged test');
});

test('regression: a tagged test failing after the fix fails', () => {
  const r = evaluateRegression(['D1'], new Map([['[D1] a', 'fail']]), new Map([['[D1] a', 'fail']]));
  assert.equal(r.rows[0].verdict, 'FAIL: tagged test fails after the fix');
});

test('regression: a test missing before the fix (load error) counts as failing before', () => {
  const r = evaluateRegression(['D1'], new Map([['tests\\generated\\x.test.js', 'fail']]), new Map([['[D1] a', 'pass']]));
  assert.equal(r.ok, true);
});

test('regression: an untagged failure after the fix fails the proof', () => {
  const r = evaluateRegression(['D1'], new Map([['[D1] a', 'fail']]), new Map([['[D1] a', 'pass'], ['other', 'fail']]));
  assert.equal(r.ok, false);
  assert.deepEqual(r.untaggedFailing, ['other']);
  assert.match(formatRegressionTable(r, 'before-pipeline'), /Regression proof: FAILED/);
});

// End-to-end on a throwaway git repo: tag the old code, fix it in the working tree, run the proof.
function makeRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hw4-gate-repo-'));
  const g = (...args) => {
    const r = spawnSync('git', ['-c', 'user.email=gate@test', '-c', 'user.name=gate', '-c', 'core.autocrlf=false', ...args], { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const app = path.join(root, 'app');
  fs.mkdirSync(path.join(app, 'src'), { recursive: true });
  fs.writeFileSync(path.join(app, 'package.json'), '{"type":"module"}\n');
  fs.writeFileSync(path.join(app, 'src', 'sum.js'), 'export const sum = (a, b) => a - b;\n');
  g('init', '-q');
  g('add', '.');
  g('commit', '-q', '-m', 'old code');
  g('tag', 'before-pipeline');
  fs.writeFileSync(path.join(app, 'src', 'sum.js'), 'export const sum = (a, b) => a + b;\n');
  fs.mkdirSync(path.join(app, 'tests', 'generated'), { recursive: true });
  return { root, app, g };
}

test('regression proof: the tagged test fails on the tag worktree, passes on the fix, and leaves no trace', () => {
  const { root, app, g } = makeRepo();
  try {
    fs.writeFileSync(path.join(app, 'tests', 'generated', 'sum.test.js'), [
      "import { test } from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { sum } from '../../src/sum.js';",
      "test('[D1] sum adds', () => assert.equal(sum(2, 3), 5));",
      "test('sum of zeros', () => assert.equal(sum(0, 0), 0));",
      '',
    ].join('\n'));
    const statusBefore = g('status', '--porcelain', '-uall');
    const proof = runRegressionProof({ root, appRel: 'app', appDir: app, ref: 'before-pipeline', defects: ['D1'] });
    assert.equal(proof.ok, true, proof.beforeOutput + proof.afterOutput);
    assert.deepEqual(proof.rows.map((r) => [r.defect, r.tests, r.failedBefore, r.passedAfter]), [['D1', 1, 1, 1]]);
    assert.equal(g('status', '--porcelain', '-uall'), statusBefore, 'working tree unchanged');
    assert.equal(g('worktree', 'list').trim().split('\n').length, 1, 'temporary worktree removed');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('regression proof: a test that passes on the old code fails the gate', () => {
  const { root, app } = makeRepo();
  try {
    fs.writeFileSync(path.join(app, 'tests', 'generated', 'sum.test.js'), [
      "import { test } from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { sum } from '../../src/sum.js';",
      "test('[D1] sum of zeros', () => assert.equal(sum(0, 0), 0));",
      '',
    ].join('\n'));
    const proof = runRegressionProof({ root, appRel: 'app', appDir: app, ref: 'before-pipeline', defects: ['D1'] });
    assert.equal(proof.ok, false);
    assert.equal(proof.rows[0].verdict, 'FAIL: no tagged test fails before the fix');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
