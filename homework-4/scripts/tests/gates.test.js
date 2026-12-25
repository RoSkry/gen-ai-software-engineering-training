import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  checkArtifact, checkFixSummary, checkPlan, checkSecurityReport, checkWriteGuard,
  extractDiscIds, extractFixedDefects, parseOverallStatus, parseQualityLabel, qualityDecision,
  reportIdsFromBugContext,
} from '../lib/gates.mjs';
import { stripPreamble } from '../lib/markdown.mjs';

const fx = (name) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const VERIFIED_SECTIONS = ['Verification Summary', 'Verified Claims', 'Discrepancies Found', 'Research Quality Assessment', 'References'];

// ---- artifact checks ----

test('artifact: preamble before the # title is stripped', () => {
  const doc = stripPreamble(fx('verified-A.md'));
  assert.ok(doc.startsWith('# Verified Research'));
});

test('artifact: a document wrapped in a ```markdown fence is unwrapped', () => {
  const doc = stripPreamble('Here you go:\n```markdown\n# Title\n\n## A\ntext\n```');
  assert.equal(doc, '# Title\n\n## A\ntext\n');
});

test('artifact: a normal document ending in a code block is left intact', () => {
  const doc = '# Title\n\n## Steps\n```js\nconst a = 1;\n```\n\n## Shell\n```bash\n# a comment\nnpm test\n```';
  assert.equal(stripPreamble(doc), `${doc}\n`);
});

test('artifact: all required sections present passes', () => {
  assert.deepEqual(checkArtifact(fx('verified-A.md'), VERIFIED_SECTIONS), { ok: true, errors: [] });
});

test('artifact: empty artifact fails', () => {
  const r = checkArtifact('  \n', VERIFIED_SECTIONS);
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors, ['artifact is empty']);
});

test('artifact: a missing required section is reported by name', () => {
  const r = checkArtifact(fx('verified-A.md').replace('## Discrepancies Found', '## Other'), VERIFIED_SECTIONS);
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors, ['missing required section "## Discrepancies Found"']);
});

test('artifact: a heading inside a code fence does not count', () => {
  const r = checkArtifact('# T\n```md\n## Summary\n```\n', ['Summary']);
  assert.equal(r.ok, false);
});

// ---- research quality gate ----

test('quality: label A is parsed from Verification Summary (bold key tolerated)', () => {
  assert.equal(parseQualityLabel(fx('verified-A.md')).label, 'A');
});

test('quality: decisions are A/B proceed, C reverify, D stop', () => {
  assert.equal(qualityDecision('A'), 'proceed');
  assert.equal(qualityDecision('B'), 'proceed');
  assert.equal(qualityDecision('C'), 'reverify');
  assert.equal(qualityDecision('D'), 'stop');
});

test('quality: label D stops the pipeline', () => {
  const r = parseQualityLabel(fx('verified-A.md').replace('A – Verified\n- Claims', 'D – Unreliable\n- Claims'));
  assert.equal(r.label, 'D');
  assert.equal(qualityDecision(r.label), 'stop');
});

test('quality: a missing label counts as D', () => {
  const r = parseQualityLabel(fx('verified-A.md').replace(/- \*\*Research Quality:\*\* A – Verified\n/, ''));
  assert.equal(r.label, 'D');
  assert.match(r.reason, /no "Research Quality/);
});

test('quality: conflicting labels count as D', () => {
  const text = fx('verified-A.md').replace('- Overall: PASS', '- Overall: PASS\n- Research Quality: B – Minor issues');
  assert.equal(parseQualityLabel(text).label, 'D');
});

test('quality: a label outside Verification Summary is ignored', () => {
  const text = '# V\n\n## Verification Summary\n- Overall: PASS\n\n## Research Quality Assessment\n- Research Quality: A\n';
  assert.equal(parseQualityLabel(text).label, 'D');
});

test('quality: DISC ids are collected from Discrepancies Found only', () => {
  assert.deepEqual(extractDiscIds(fx('verified-C.md')), ['DISC-1', 'DISC-2']);
});

// ---- plan gate ----

test('plan: label A/B with "not required" re-verification passes', () => {
  const r = checkPlan(fx('plan-AB.md'), fx('verified-A.md'));
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.equal(r.decision, 'proceed');
});

test('plan: label C with every DISC re-verified passes', () => {
  const r = checkPlan(fx('plan-C-complete.md'), fx('verified-C.md'));
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.equal(r.decision, 'reverify');
});

test('plan: label C without a re-verification section fails', () => {
  const plan = fx('plan-AB.md').replace(/## Re-verification of Discrepancies\nNot required \(label A\/B\)\.\n\n/, '');
  const r = checkPlan(plan, fx('verified-C.md'));
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('no "## Re-verification of Discrepancies" section')));
});

test('plan: label C with "not required" fails', () => {
  const r = checkPlan(fx('plan-AB.md'), fx('verified-C.md'));
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('not required')));
});

test('plan: label C with one DISC missing fails and names it', () => {
  const plan = fx('plan-C-complete.md').replace(/\| DISC-2 .*\n/, '');
  const r = checkPlan(plan, fx('verified-C.md'));
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors, ['re-verification section does not cover DISC-2']);
});

test('plan: a BLOCKED plan fails', () => {
  const plan = fx('plan-AB.md').replace('Three changes for D1-D3.', 'BLOCKED: research quality D');
  assert.equal(checkPlan(plan, fx('verified-A.md')).ok, false);
});

test('plan: label D fails even if a plan was produced', () => {
  const verified = fx('verified-A.md').replace('A – Verified\n- Claims', 'D – Unreliable\n- Claims');
  const r = checkPlan(fx('plan-AB.md'), verified);
  assert.equal(r.ok, false);
  assert.equal(r.decision, 'stop');
});

// ---- fix summary gate ----

test('fix: SUCCESS covering every reported defect passes', () => {
  const r = checkFixSummary(fx('fix-success.md'), fx('bug-context.md'));
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.deepEqual(r.defects, ['D1', 'D2', 'D3']);
});

test('fix: FAILED status stops the pipeline', () => {
  const r = checkFixSummary(fx('fix-success.md').replace('SUCCESS', 'FAILED'), fx('bug-context.md'));
  assert.equal(r.ok, false);
  assert.equal(r.status, 'FAILED');
});

test('fix: a missing or conflicting status fails', () => {
  assert.equal(parseOverallStatus('# F\n## Overall Status\nall good'), null);
  assert.equal(parseOverallStatus('Overall Status: SUCCESS\nOverall Status: FAILED'), 'CONFLICT');
});

test('fix: a reported defect without a change fails', () => {
  const fix = fx('fix-success.md').replace(/### C3 \(D3\).*\n.*\n/, '');
  const r = checkFixSummary(fix, fx('bug-context.md'));
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors, ['no change addresses D3']);
});

test('fix: defect ids come from the change headings, report ids from bug-context', () => {
  assert.deepEqual(extractFixedDefects(fx('fix-success.md')), ['D1', 'D2', 'D3']);
  assert.deepEqual(reportIdsFromBugContext(fx('bug-context.md')), ['D1', 'D2', 'D3']);
});

// ---- security gate ----

test('security: FIXED with src file:line evidence and no blocking finding passes', () => {
  const r = checkSecurityReport(fx('security-fixed.md'));
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.equal(r.status, 'FIXED');
});

test('security: NOT FIXED stops the pipeline', () => {
  const r = checkSecurityReport(fx('security-fixed.md').replace('**Status:** FIXED', '**Status:** NOT FIXED'));
  assert.equal(r.ok, false);
  assert.equal(r.status, 'NOT FIXED');
});

test('security: a template line with both statuses is rejected', () => {
  const r = checkSecurityReport(fx('security-fixed.md').replace('**Status:** FIXED', 'Status: FIXED | NOT FIXED'));
  assert.equal(r.ok, false);
  assert.ok(r.errors[0].includes('exactly one'));
});

test('security: missing file:line evidence fails', () => {
  const r = checkSecurityReport(fx('security-fixed.md').replace('`src/download.js:8`: ', ''));
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('evidence')));
});

test('security: a HIGH finding in changed code is blocking', () => {
  const r = checkSecurityReport(fx('security-fixed.md').replace('- Severity: MEDIUM', '- Severity: HIGH'));
  assert.equal(r.ok, false);
  assert.deepEqual(r.blocking, ['SEC-1: Unbounded page size (HIGH)']);
});

test('security: a HIGH finding outside the changed code is not blocking', () => {
  const text = fx('security-fixed.md').replace('- Severity: MEDIUM\n- Location: `src/table.js:4`\n- In changed code: yes', '- Severity: HIGH\n- Location: `src/table.js:4`\n- In changed code: no');
  assert.equal(checkSecurityReport(text).ok, true);
});

test('security: a missing symptom section fails', () => {
  const r = checkSecurityReport(fx('security-fixed.md').replace('## Reported Symptom Verification', '## Symptom'));
  assert.equal(r.ok, false);
});

// ---- write guard ----

test('write guard: changes inside the allowed prefix pass', () => {
  assert.deepEqual(checkWriteGuard(['src/a.js', 'src/lib/b.js'], ['src/']), { ok: true, violations: [] });
});

test('write guard: a read-only agent may change nothing', () => {
  assert.deepEqual(checkWriteGuard(['docs/x.md'], []), { ok: false, violations: ['docs/x.md'] });
});

test('write guard: paths outside the prefix are violations (no prefix tricks)', () => {
  const r = checkWriteGuard(['tests/generated/a.test.js', 'tests/api.test.js', 'tests/generated-evil.js'], ['tests/generated/']);
  assert.deepEqual(r.violations, ['tests/api.test.js', 'tests/generated-evil.js']);
});
