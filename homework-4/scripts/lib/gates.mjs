// Pure gate logic: every function takes text (or plain data) and returns a verdict.
// The orchestrator decides what to do with the verdict; these functions never touch the disk.
import { findHeading, normalize, section } from './markdown.mjs';

const uniq = (arr) => [...new Set(arr)];
// Tolerates markdown emphasis around the key and the value, e.g. `**Status:** FIXED`.
const field = (name, value) => new RegExp(`${name}\\s*\\**\\s*:\\s*\\**\\s*${value}`, 'gi');

// ---- Generic artifact checks -------------------------------------------------------------

export function checkArtifact(text, requiredSections) {
  const errors = [];
  if (normalize(text).trim() === '') errors.push('artifact is empty');
  else {
    for (const name of requiredSections) {
      if (!findHeading(text, name)) errors.push(`missing required section "## ${name}"`);
    }
  }
  return { ok: errors.length === 0, errors };
}

// ---- Research quality gate (skill: research-quality-measurement) -----------------------

export function parseQualityLabel(verifiedText) {
  const scope = section(verifiedText, 'Verification Summary') ?? '';
  const labels = uniq([...scope.matchAll(field('Research Quality', '([ABCD])\\b'))].map((m) => m[1].toUpperCase()));
  if (labels.length === 1) return { label: labels[0], reason: `label ${labels[0]} found in Verification Summary` };
  if (labels.length === 0) return { label: 'D', reason: 'no "Research Quality: <A|B|C|D>" line in Verification Summary (treated as D)' };
  return { label: 'D', reason: `conflicting labels ${labels.join(', ')} in Verification Summary (treated as D)` };
}

// A/B proceed, C proceeds with mandatory re-verification by the planner, D stops.
export function qualityDecision(label) {
  if (label === 'A' || label === 'B') return 'proceed';
  if (label === 'C') return 'reverify';
  return 'stop';
}

export function extractDiscIds(verifiedText) {
  const scope = section(verifiedText, 'Discrepancies Found') ?? verifiedText;
  return uniq([...normalize(scope).matchAll(/\bDISC-(\d+)\b/g)].map((m) => `DISC-${m[1]}`));
}

export function checkPlan(planText, verifiedText) {
  const errors = [];
  const summary = section(planText, 'Summary') ?? '';
  if (/\bBLOCKED\b/.test(summary)) errors.push('planner reported BLOCKED');
  const { label } = parseQualityLabel(verifiedText);
  const decision = qualityDecision(label);
  if (decision === 'stop') errors.push(`research quality ${label}: the planner must not run`);
  if (decision === 'reverify') {
    const discIds = extractDiscIds(verifiedText);
    const reverify = section(planText, 'Re-verification of Discrepancies');
    if (discIds.length === 0) errors.push('label C but verified-research.md lists no DISC-n ids');
    if (reverify === null) errors.push('label C but plan has no "## Re-verification of Discrepancies" section');
    else {
      if (/not required/i.test(reverify)) errors.push('label C but re-verification section says "not required"');
      const missing = discIds.filter((id) => !new RegExp(`\\b${id}\\b`).test(reverify));
      if (missing.length) errors.push(`re-verification section does not cover ${missing.join(', ')}`);
    }
  }
  return { ok: errors.length === 0, label, decision, errors };
}

// ---- Fix summary gate --------------------------------------------------------------------

export function parseOverallStatus(fixText) {
  const statuses = uniq([...normalize(fixText).matchAll(field('Overall Status', '(SUCCESS|FAILED|PARTIAL)\\b'))]
    .map((m) => m[1].toUpperCase()));
  if (statuses.length === 1) return statuses[0];
  return statuses.length === 0 ? null : 'CONFLICT';
}

// Defect IDs from the "### C1 (D1): ..." headings under "## Changes Made".
export function extractFixedDefects(fixText) {
  const scope = section(fixText, 'Changes Made') ?? '';
  const ids = [];
  for (const line of scope.split('\n')) {
    if (/^#{3,6}\s/.test(line)) ids.push(...[...line.matchAll(/\bD(\d+)\b/g)].map((m) => `D${m[1]}`));
  }
  return uniq(ids).sort();
}

export function reportIdsFromBugContext(bugText) {
  return uniq([...normalize(bugText).matchAll(/^##\s+Report\s+(\d+)\b/gm)].map((m) => `D${m[1]}`)).sort();
}

export function checkFixSummary(fixText, bugText) {
  const errors = [];
  const status = parseOverallStatus(fixText);
  if (status !== 'SUCCESS') errors.push(`Overall Status is ${status ?? 'missing'} (SUCCESS required)`);
  const fixed = extractFixedDefects(fixText);
  const reported = reportIdsFromBugContext(bugText);
  const uncovered = reported.filter((id) => !fixed.includes(id));
  if (uncovered.length) errors.push(`no change addresses ${uncovered.join(', ')}`);
  return { ok: errors.length === 0, status, defects: fixed, errors };
}

// ---- Security report gate (skill: security-review-checklist) ----------------------------

export function checkSecurityReport(reportText) {
  const errors = [];
  const symptom = section(reportText, 'Reported Symptom Verification');
  let status = null;
  if (symptom === null) errors.push('missing "## Reported Symptom Verification" section');
  else {
    // One status line with exactly one value; a copied template line such as "FIXED | NOT FIXED" is ambiguous.
    const statusLines = symptom.split('\n').filter((l) => /\bStatus\s*\**\s*:/i.test(l));
    const statuses = statusLines.map((l) => {
      const values = [...l.split(/:(.*)/s)[1].matchAll(/\b(NOT FIXED|FIXED)\b/gi)].map((m) => m[1].toUpperCase());
      return values.length === 1 ? values[0] : 'AMBIGUOUS';
    });
    if (statuses.length !== 1 || statuses[0] === 'AMBIGUOUS') errors.push(`expected exactly one "Status: FIXED" or "Status: NOT FIXED" line, found ${statusLines.length} line(s): ${statuses.join(', ') || 'none'}`);
    else status = statuses[0];
    if (status === 'NOT FIXED') errors.push('reported security symptom is NOT FIXED');
    if (!/\bsrc\/[\w./-]+\.m?js:\d+/.test(symptom)) errors.push('no src/<file>.js:<line> evidence in the symptom verification');
  }

  const blocking = [];
  const findings = section(reportText, 'Findings') ?? '';
  for (const block of findings.split(/\n(?=#{3,6}\s)/)) {
    const title = block.match(/^#{3,6}\s+(.*)$/m)?.[1]?.trim();
    const severity = [...block.matchAll(field('Severity', '(CRITICAL|HIGH|MEDIUM|LOW|INFO)\\b'))][0]?.[1]?.toUpperCase();
    const inChanged = [...block.matchAll(field('In changed code', '(yes|no)\\b'))][0]?.[1]?.toLowerCase();
    if (title && (severity === 'CRITICAL' || severity === 'HIGH') && inChanged === 'yes') blocking.push(`${title} (${severity})`);
  }
  const declared = Number([...normalize(reportText).matchAll(field('Blocking findings', '(\\d+)'))][0]?.[1] ?? 0);
  if (blocking.length) errors.push(`blocking findings in changed code: ${blocking.join('; ')}`);
  else if (declared > 0) errors.push(`report declares ${declared} blocking finding(s)`);
  return { ok: errors.length === 0, status, blocking, errors };
}

// Number of changes (### C1, ### C2 …) listed under "## Changes Made".
export function countChanges(fixText) {
  const scope = section(fixText, 'Changes Made') ?? '';
  return uniq([...scope.matchAll(/^#{3,6}\s+(C\d+)\b/gm)].map((m) => m[1])).length;
}

// ---- Test report gate (skill: unit-tests-FIRST) -------------------------------------------

// counts: { generated: {tests, pass, fail}, full: {tests, pass, fail} } from the orchestrator's own runs.
export function checkTestReport(reportText, counts) {
  const errors = [];
  const text = normalize(reportText);
  const evasions = [...text.matchAll(/\bnot\s+(run|measured|executed)\b|\bdid not run\b|\bcould not run\b|\bexpected rather than measured\b/gi)].map((m) => m[0]);
  if (evasions.length) errors.push(`report says the tests were not actually run/measured ("${uniq(evasions.map((e) => e.toLowerCase())).join('", "')}")`);
  const results = section(text, 'Test Results') ?? '';
  const nums = (key) => [...results.matchAll(new RegExp(`\\b${key}\\s*[:=]?\\s*(\\d+)\\b`, 'gi'))].map((m) => Number(m[1]));
  const tests = nums('tests');
  const fails = nums('fail');
  if (tests.length === 0) errors.push('Test Results has no "tests <n>" count from a run');
  if (fails.length === 0) errors.push('Test Results has no "fail <n>" count from a run');
  if (fails.some((n) => n !== 0)) errors.push(`Test Results reports failures (${fails.join(', ')})`);
  const valid = [counts.generated.tests, counts.full.tests];
  const wrong = tests.filter((n) => !valid.includes(n));
  if (tests.length && !tests.includes(counts.generated.tests)) {
    errors.push(`Test Results does not report the generated-test count ${counts.generated.tests} measured by the orchestrator`);
  }
  if (wrong.length) errors.push(`Test Results counts ${wrong.join(', ')} match neither the orchestrator's generated (${counts.generated.tests}) nor full (${counts.full.tests}) run`);
  return { ok: errors.length === 0, errors };
}

// ---- Write guard -------------------------------------------------------------------------

// changedPaths are app-relative with forward slashes; writes are allowed prefixes such as "src/".
export function checkWriteGuard(changedPaths, writes) {
  const allowed = (p) => writes.some((w) => (w.endsWith('/') ? p.startsWith(w) : p === w || p.startsWith(`${w}/`)));
  const violations = changedPaths.filter((p) => !allowed(p));
  return { ok: violations.length === 0, violations };
}
