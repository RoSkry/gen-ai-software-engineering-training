#!/usr/bin/env node
// One-command agent pipeline: npm run pipeline [-- --dry-run] [--from <agent>] [--bug <id>]
// Runs the six agents in order with `claude -p`, injects each agent's skills into its system prompt,
// checks every artifact and gate, logs each step, and stops at the first failure.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAgentFile } from './lib/frontmatter.mjs';
import { stripPreamble } from './lib/markdown.mjs';
import {
  checkArtifact, checkFixSummary, checkPlan, checkSecurityReport, checkTestReport, checkWriteGuard,
  countChanges, parseQualityLabel, qualityDecision, extractFixedDefects,
} from './lib/gates.mjs';
import { changedSince, diffSnapshots, git, repoInfo, statusSnapshot, tagExists } from './lib/git.mjs';
import { cleanTestEnv, formatRegressionTable, parseTapCounts, runGeneratedTests, runRegressionProof } from './lib/regression.mjs';
import { auditFixer, auditTestGenerator, bashCommands } from './lib/transcript.mjs';
import { buildClaudeArgs, quoteForDisplay, resolveClaudeBin, runClaude } from './lib/claude.mjs';

export const STEPS = [
  'bug-researcher', 'research-verifier', 'bug-planner', 'bug-fixer', 'security-verifier', 'unit-test-generator',
];
export const BEFORE_TAG = 'before-pipeline';
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEST_GLOB = 'tests/**/*.test.js'; // same as `npm test`

// ---- CLI ----------------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = { dryRun: false, from: null, bug: '001' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--from') opts.from = argv[++i];
    else if (a === '--bug') opts.bug = argv[++i];
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!/^\d{3}$/.test(opts.bug ?? '')) throw new Error('--bug must be a three-digit id such as 001');
  if (opts.from && !STEPS.includes(opts.from)) throw new Error(`--from must be one of: ${STEPS.join(', ')}`);
  return opts;
}

const HELP = `Usage: npm run pipeline -- [--dry-run] [--from <agent>] [--bug <id>]
  --dry-run       build the system prompts and print the claude commands; no model calls
  --from <agent>  resume at this step (${STEPS.join(' | ')})
  --bug <id>      bug folder under context/bugs/ (default 001)`;

// ---- Helpers ------------------------------------------------------------------------------

const rel = (p) => path.relative(APP_DIR, p).split(path.sep).join('/');
const fmtMs = (ms) => (ms == null ? '-' : `${(ms / 1000).toFixed(1)} s`);
const fmtUsd = (v) => (v == null ? '-' : `$${v.toFixed(4)}`);
// One line, no pipe characters, bounded length: safe inside a markdown table cell.
export const cell = (s, max = 80) => {
  const one = String(s ?? '').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|');
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};
const oneLine = (s, max = 300) => cell(s, max).replace(/\\\|/g, '|');

function readIfExists(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

function runTests() {
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=spec', TEST_GLOB], { cwd: APP_DIR, env: cleanTestEnv(), encoding: 'utf8', timeout: 180000 });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  const count = (k) => Number(out.match(new RegExp(`^\\S*\\s*${k} (\\d+)`, 'm'))?.[1] ?? NaN);
  return { ok: r.status === 0, pass: count('pass'), fail: count('fail'), tests: count('tests'), output: out };
}

export function loadAgent(name) {
  const file = path.join(APP_DIR, 'agents', `${name}.agent.md`);
  const { meta, body } = parseAgentFile(fs.readFileSync(file, 'utf8'));
  if (meta.name !== name) throw new Error(`${rel(file)}: name "${meta.name}" does not match the file name`);
  const skills = meta.skills.map((skill) => {
    const skillFile = path.join(APP_DIR, 'skills', `${skill}.md`);
    if (!fs.existsSync(skillFile)) throw new Error(`${name}: skill file skills/${skill}.md not found`);
    return { name: skill, text: fs.readFileSync(skillFile, 'utf8').trim() };
  });
  return { name, meta, body, skills, file };
}

function runtimeBlock(agent, bug, changedFiles) {
  const bugDir = `context/bugs/${bug}`;
  const lines = [
    '## Runtime context (added by the orchestrator)',
    `- Bug id: ${bug}. Bug folder: \`${bugDir}/\`.`,
    `- Inputs, read them first: ${agent.meta.inputs.map((i) => `\`${bugDir}/${i}\``).join(', ')}.`,
    `- Output: your final message is saved verbatim by the orchestrator as \`${bugDir}/${agent.meta.output}\`.`,
    '- Write paths in your documents relative to the project root with forward slashes, e.g. `src/file.js:12`.',
    '- Some project folders are intentionally not readable for agents; if a read is denied, continue without it.',
  ];
  if (agent.meta.writes.length) lines.push(`- You may change only: ${agent.meta.writes.map((w) => `\`${w}\``).join(', ')}.`);
  const bash = agent.meta.allow.filter((a) => a.startsWith('Bash(')).map((a) => a.slice(5, -1));
  if (bash.length) {
    lines.push(`- Allowed shell commands (each run alone from the project root; no cd, &&, ;, pipes or redirection): ${bash.map((b) => `\`${b.replace(/ \*$/, ' …')}\``).join(', ')}. Everything else in Bash is denied.`);
    lines.push('- Your tool calls are recorded in a transcript and audited by the orchestrator.');
  }
  if (changedFiles) lines.push(`- Source files changed by the fix (from git): ${changedFiles.length ? changedFiles.map((f) => `\`${f}\``).join(', ') : 'none'}.`);
  return lines.join('\n');
}

export function buildSystemPrompt(agent, bug, changedFiles = null) {
  const parts = [`# Agent: ${agent.name}`, '', agent.body, ''];
  for (const skill of agent.skills) parts.push(`---\n\n## Skill: ${skill.name}\n\n${skill.text}\n`);
  parts.push('---', '', runtimeBlock(agent, bug, changedFiles), '');
  return parts.join('\n');
}

const taskPrompt = (agent, bug) =>
  `Run your task for bug ${bug} now, following your instructions and skills. ` +
  `Your final message must be only the ${agent.meta.output} document, starting with its # title.`;

// ---- Log ----------------------------------------------------------------------------------

class RunLog {
  constructor(file, header, previous) {
    this.file = file;
    this.header = header;
    this.previous = previous ?? '';
    this.rows = [];
    this.notes = [];
  }

  row(r) {
    this.rows.push(r);
    const line = [
      `#${r.step}`.padEnd(3), r.agent.padEnd(20), r.model.padEnd(18), (r.modelsUsed || '-').padEnd(34),
      r.wall.padStart(8), String(r.turns).padStart(5), r.cost.padStart(9), String(r.denials).padStart(3), ` ${r.status}`,
    ].join(' ');
    console.log(line);
    this.flush();
  }

  note(text) {
    this.notes.push(text);
    this.flush();
  }

  flush() {
    const table = [
      '| # | Agent | Model (configured) | Model(s) used | Duration (wall) | duration_ms | Turns | Cost (notional) | Denials | Status |',
      '|---|---|---|---|---|---|---|---|---|---|',
      ...this.rows.map((r) => `| ${r.step} | ${r.agent} | \`${r.model}\` | ${cell(r.modelsUsed || '-')} | ${r.wall} | ${r.durationMs ?? '-'} | ${r.turns} | ${r.cost} | ${cell(r.denialSummary || '0')} | ${r.status} |`),
    ];
    const body = [this.header, '', '### Steps', '', ...table, '', '### Gates and notes', '', ...this.notes.map((n) => `- ${n}`), ''].join('\n');
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, `${this.previous ? `${this.previous.trimEnd()}\n\n` : ''}${body}`);
  }
}

// ---- Main ---------------------------------------------------------------------------------

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) return console.log(HELP);

  const bugDir = path.join(APP_DIR, 'context', 'bugs', opts.bug);
  const bugContext = readIfExists(path.join(bugDir, 'bug-context.md'));
  if (!bugContext?.trim()) throw new Error(`${rel(bugDir)}/bug-context.md is missing or empty`);

  const agents = STEPS.map(loadAgent);
  const startIndex = opts.from ? STEPS.indexOf(opts.from) : 0;
  const pipelineDir = path.join(APP_DIR, '.pipeline');
  fs.mkdirSync(pipelineDir, { recursive: true });

  if (opts.dryRun) return dryRun(agents, opts, pipelineDir, startIndex);

  // Preflight
  const bin = resolveClaudeBin();
  const { root, appRel } = repoInfo(APP_DIR);
  if (!tagExists(APP_DIR, BEFORE_TAG)) throw new Error(`git tag "${BEFORE_TAG}" not found: commit the seeded app and run "git tag ${BEFORE_TAG}"`);
  if (!opts.from) {
    const dirty = changedSince(APP_DIR, appRel, BEFORE_TAG, 'src').concat(changedSince(APP_DIR, appRel, BEFORE_TAG, 'tests'));
    if (dirty.length) throw new Error(`src/ or tests/ differ from ${BEFORE_TAG} (${dirty.join(', ')}): run "npm run pipeline:reset" first`);
  }
  const baseline = runTests();
  if (!baseline.ok) throw new Error(`the test suite fails before the pipeline starts:\n${baseline.output}`);

  const cliVersion = spawnSync(bin, ['--version'], { encoding: 'utf8' }).stdout?.trim();
  const started = new Date();
  const logFile = path.join(bugDir, 'pipeline-log.md');
  const header = [
    `## Pipeline run ${started.toISOString()}${opts.from ? ` (resumed from ${opts.from})` : ''}`,
    '',
    `- Bug: ${opts.bug}; commit: ${git(['rev-parse', '--short', 'HEAD'], APP_DIR).stdout.trim()}; baseline tag: \`${BEFORE_TAG}\``,
    `- Claude Code: ${cliVersion}; Node.js ${process.version}; ${process.platform}`,
    `- Baseline \`npm test\` before step 1: ${baseline.pass} pass, ${baseline.fail} fail`,
  ].join('\n');
  const log = new RunLog(logFile, header, opts.from ? readIfExists(logFile)?.replace(/^# Pipeline log\n+/, '') : null);
  log.previous = `# Pipeline log\n\n${log.previous}`.trimEnd();

  console.log(`\nPipeline for bug ${opts.bug}: ${STEPS.length - startIndex} step(s), Claude Code ${cliVersion}\n`);
  console.log(['#  ', 'agent'.padEnd(20), 'model'.padEnd(18), 'model(s) used'.padEnd(34), '    wall', 'turns', '     cost', 'den', ' status'].join(' '));

  const fail = (row, message) => {
    log.row({ ...row, status: 'FAILED' });
    log.note(`**Step ${row.step} ${row.agent} failed:** ${message}`);
    console.error(`\n✖ ${row.agent}: ${message}\n  Log: ${rel(logFile)}`);
    process.exit(1);
  };

  for (let i = startIndex; i < agents.length; i++) {
    const agent = agents[i];
    const step = i + 1;
    const baseRow = { step, agent: agent.name, model: agent.meta.model, modelsUsed: '', wall: '-', durationMs: null, turns: '-', cost: '-', denials: 0, denialSummary: '' };

    for (const input of agent.meta.inputs) {
      if (!readIfExists(path.join(bugDir, input))?.trim()) fail(baseRow, `input context/bugs/${opts.bug}/${input} is missing or empty`);
    }

    const afterFix = STEPS.indexOf(agent.name) > STEPS.indexOf('bug-fixer');
    const changed = afterFix ? changedSince(APP_DIR, appRel, BEFORE_TAG, 'src') : null;
    const systemFile = path.join(pipelineDir, `${agent.name}.system.md`);
    fs.writeFileSync(systemFile, buildSystemPrompt(agent, opts.bug, changed));
    const args = buildClaudeArgs(agent.meta, systemFile);

    process.stdout.write(`▶ ${agent.name} (${agent.meta.model}, skills: ${agent.meta.skills.join(', ')}) ...\r`);
    const snapBefore = statusSnapshot(APP_DIR, root, appRel);
    const transcriptFile = path.join(pipelineDir, `${agent.name}.jsonl`);
    const run = runClaude(bin, args, { cwd: APP_DIR, prompt: taskPrompt(agent, opts.bug), transcriptFile });
    const snapAfter = statusSnapshot(APP_DIR, root, appRel);

    const s = run.summary;
    const row = s ? {
      ...baseRow, modelsUsed: s.modelsUsed.join(' + '), wall: fmtMs(s.wallMs), durationMs: s.durationMs,
      turns: s.turns ?? '-', cost: fmtUsd(s.costUsd), denials: s.denials.length,
      denialSummary: s.denials.length ? `${s.denials.length} (${[...new Set(s.denials.map((d) => d.split('(')[0]))].join(', ')})` : '0',
    } : { ...baseRow, wall: fmtMs(run.wallMs) };

    // Save whatever the agent returned before judging it, so a failure can be inspected.
    const outFile = path.join(bugDir, agent.meta.output);
    if (run.json?.result) {
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      fs.writeFileSync(outFile, stripPreamble(run.json.result));
    }
    if (!run.ok) fail(row, run.error);

    // Write guard: the agent may change only the paths in its `writes` list.
    const touched = diffSnapshots(snapBefore, snapAfter);
    const guard = checkWriteGuard(touched, agent.meta.writes);
    if (!guard.ok) fail(row, `write guard: changed paths outside ${JSON.stringify(agent.meta.writes)}: ${guard.violations.join(', ')}`);

    // Artifact: exists, non-empty, required sections.
    const text = readIfExists(outFile) ?? '';
    const artifact = checkArtifact(text, agent.meta.required_sections);
    if (!artifact.ok) fail(row, `${rel(outFile)}: ${artifact.errors.join('; ')}`);

    const notes = [`${rel(outFile)} written (${text.length} chars), all ${agent.meta.required_sections.length} required sections present`];
    if (touched.length) notes.push(`changed: ${touched.join(', ')}`);
    const commands = bashCommands(run.calls ?? []);
    if (commands.length) notes.push(`shell commands (from transcript ${rel(transcriptFile)}): ${commands.map((c) => `\`${oneLine(c.command, 120)}\` → ${c.status}`).join('; ')}`);
    if (s?.denials.length) notes.push(`permission denials: ${s.denials.map((d) => `\`${oneLine(d, 200)}\``).join('; ')}`);

    // Step-specific gates.
    if (agent.name === 'research-verifier') {
      const q = parseQualityLabel(text);
      const decision = qualityDecision(q.label);
      notes.push(`quality gate: Research Quality ${q.label} -> ${decision === 'proceed' ? 'planner proceeds' : decision === 'reverify' ? 'planner must re-verify every DISC-n' : 'STOP'} (${q.reason})`);
      if (decision === 'stop') fail(row, `research quality gate: ${q.reason}`);
    }
    if (agent.name === 'bug-planner') {
      const verified = readIfExists(path.join(bugDir, 'research', 'verified-research.md')) ?? '';
      const plan = checkPlan(text, verified);
      if (!plan.ok) fail(row, `plan gate (label ${plan.label}): ${plan.errors.join('; ')}`);
      notes.push(`plan gate: label ${plan.label}, ${plan.decision === 'reverify' ? 'all DISC-n re-verified' : 'no re-verification required'}`);
    }
    if (agent.name === 'bug-fixer') {
      const fix = checkFixSummary(text, bugContext);
      if (!fix.ok) fail(row, `fix gate: ${fix.errors.join('; ')}`);
      const tests = runTests();
      if (!tests.ok) fail(row, `npm test fails after the fix (${tests.pass} pass, ${tests.fail} fail)`);
      const changes = countChanges(text);
      const audit = auditFixer(run.calls ?? [], changes);
      if (!audit.ok) fail(row, `transcript audit: ${audit.errors.join('; ')}`);
      notes.push(`fix gate: Overall Status SUCCESS, defects ${fix.defects.join(', ')}; orchestrator npm test: ${tests.pass} pass, ${tests.fail} fail`);
      notes.push(`transcript audit: ${audit.editCount} edit(s), ${audit.testRuns} test run(s), a test run after each of the ${changes} change(s)`);
    }
    if (agent.name === 'security-verifier') {
      const sec = checkSecurityReport(text);
      if (!sec.ok) fail(row, `security gate: ${sec.errors.join('; ')}`);
      notes.push('security gate: reported symptom Status FIXED with src file:line evidence; 0 blocking findings');
    }
    if (agent.name === 'unit-test-generator') {
      const genDir = path.join(APP_DIR, 'tests', 'generated');
      const files = fs.existsSync(genDir) ? fs.readdirSync(genDir, { recursive: true }).filter((f) => String(f).endsWith('.test.js')) : [];
      if (!files.length) fail(row, 'no test files in tests/generated/');
      const tests = runTests();
      if (!tests.ok) fail(row, `npm test fails with the generated tests (${tests.pass} pass, ${tests.fail} fail)`);
      const audit = auditTestGenerator(run.calls ?? []);
      if (!audit.ok) fail(row, `transcript audit: ${audit.errors.join('; ')}`);
      const generatedRun = runGeneratedTests(APP_DIR);
      const counts = { generated: parseTapCounts(generatedRun.output), full: { tests: tests.tests, pass: tests.pass, fail: tests.fail } };
      const report = checkTestReport(text, counts);
      if (!report.ok) fail(row, `test-report gate: ${report.errors.join('; ')}`);
      notes.push(`transcript audit: ${audit.testRuns} executed test run(s), the last one after the last test edit`);
      notes.push(`test-report gate: counts match the orchestrator's runs (generated ${counts.generated.tests}, full suite ${counts.full.tests}), no "not run/measured"`);
      const defects = extractFixedDefects(readIfExists(path.join(bugDir, 'fix-summary.md')) ?? '');
      const proof = runRegressionProof({ root, appRel, appDir: APP_DIR, ref: BEFORE_TAG, defects });
      const table = formatRegressionTable(proof, BEFORE_TAG);
      fs.appendFileSync(outFile, `\n## Regression Proof (orchestrator)\n\n_Auto-generated by scripts/pipeline.mjs after this report was written._\n\n${table}\n`);
      log.note(`regression proof:\n\n${table.split('\n').map((l) => `  ${l}`).join('\n')}`);
      if (!proof.ok) fail(row, 'regression proof failed (see the table in test-report.md)');
      notes.push(`tests: ${files.length} generated file(s); npm test ${tests.pass} pass, ${tests.fail} fail; regression proof PASSED`);
    }

    log.row({ ...row, status: 'OK' });
    log.note(`step ${step} ${agent.name}: ${notes.join('; ')}`);
  }

  const total = log.rows.reduce((acc, r) => acc + (Number(r.cost.replace('$', '')) || 0), 0);
  log.note(`**Pipeline finished: all gates passed.** Total notional cost ${fmtUsd(total)}; wall time ${fmtMs(Date.now() - started.getTime())}.`);
  console.log(`\n✔ Pipeline finished: all gates passed. Log: ${rel(logFile)}`);
}

function dryRun(agents, opts, pipelineDir, startIndex) {
  console.log(`DRY RUN: bug ${opts.bug}, no model calls. Steps ${startIndex + 1}-${agents.length} of ${agents.length}.\n`);
  let bin = 'claude';
  try {
    bin = resolveClaudeBin();
  } catch (e) {
    console.log(`(warning: ${e.message})\n`);
  }
  for (let i = startIndex; i < agents.length; i++) {
    const agent = agents[i];
    const afterFix = i > STEPS.indexOf('bug-fixer');
    const systemFile = path.join(pipelineDir, `${agent.name}.system.md`);
    const system = buildSystemPrompt(agent, opts.bug, afterFix ? ['<changed src files from git>'] : null);
    fs.writeFileSync(systemFile, system);
    const args = buildClaudeArgs(agent.meta, rel(systemFile));
    console.log(`── Step ${i + 1}: ${agent.name}`);
    console.log(`   model:    ${agent.meta.model}`);
    console.log(`   tools:    ${agent.meta.tools.join(', ')}`);
    console.log(`   skills:   ${agent.skills.map((s) => `${s.name} (${s.text.length} chars, injected)`).join(', ')}`);
    console.log(`   inputs:   ${agent.meta.inputs.map((x) => `context/bugs/${opts.bug}/${x}`).join(', ')}`);
    console.log(`   output:   context/bugs/${opts.bug}/${agent.meta.output}`);
    console.log(`   writes:   ${agent.meta.writes.length ? agent.meta.writes.join(', ') : '(none: read-only)'}`);
    console.log(`   gates:    exists + non-empty + sections [${agent.meta.required_sections.join(', ')}]${GATE_NOTES[agent.name] ?? ''}`);
    console.log(`   system:   ${rel(systemFile)} (${system.length} chars)`);
    console.log(`   transcript: .pipeline/${agent.name}.jsonl (stream-json)`);
    console.log(`   command:  ${quoteForDisplay(path.basename(bin))} ${args.map(quoteForDisplay).join(' ')}  < task prompt on stdin\n`);
  }
  console.log('Dry run complete: system prompts written to .pipeline/, nothing executed.');
}

const GATE_NOTES = {
  'research-verifier': ' + quality label (A/B proceed, C re-verify, D stop)',
  'bug-planner': ' + not BLOCKED + on C every DISC-n re-verified',
  'bug-fixer': ' + Overall Status SUCCESS + every reported defect fixed + npm test + write guard src/ + transcript: npm test after each change',
  'security-verifier': ' + Status: FIXED with src file:line + no blocking findings',
  'unit-test-generator': ' + npm test + write guard tests/generated/ + transcript: tests run after last edit + report counts = orchestrator run, no "not run" + regression proof on before-pipeline worktree',
};

if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  main().catch((err) => {
    console.error(`\n✖ ${err.message}`);
    process.exit(1);
  });
}
