// Builds and runs one headless Claude Code call (`claude -p`) for an agent.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseStream } from './transcript.mjs';

// Folders and files no agent may read: docs (plan), demo (repro script), scripts (orchestrator and gate
// fixtures), skills/agents (skills are injected per agent), .pipeline (other agents' prompts), project docs.
export const DENY_READ = [
  'Read(./docs/**)', 'Read(./demo/**)', 'Read(./scripts/**)', 'Read(./skills/**)', 'Read(./agents/**)',
  'Read(./.pipeline/**)', 'Read(./.git/**)', 'Read(./README.md)', 'Read(./HOWTORUN.md)', 'Read(./CLAUDE.md)',
];
const WRITE_TOOLS = ['Bash', 'Edit', 'Write'];

export const DEFAULTS = {
  maxTurns: Number(process.env.PIPELINE_MAX_TURNS ?? 40),
  maxBudgetUsd: Number(process.env.PIPELINE_MAX_BUDGET_USD ?? 5),
  timeoutMs: Number(process.env.PIPELINE_STEP_TIMEOUT_MS ?? 20 * 60 * 1000),
};

export function buildClaudeArgs(meta, systemFile, opts = DEFAULTS) {
  const removed = WRITE_TOOLS.filter((t) => !meta.tools.includes(t));
  const args = [
    '-p',
    '--model', meta.model,
    '--tools', meta.tools.join(','),
  ];
  if (meta.allow.length) args.push('--allowedTools', ...meta.allow);
  args.push(
    '--disallowedTools', ...DENY_READ, ...removed,
    '--permission-mode', 'dontAsk',
    '--append-system-prompt-file', systemFile,
    '--output-format', 'stream-json',
    '--verbose',
    '--no-session-persistence',
    '--safe-mode',
    '--strict-mcp-config',
    '--max-turns', String(opts.maxTurns),
    '--max-budget-usd', String(opts.maxBudgetUsd),
  );
  return args;
}

// claude.cmd cannot be spawned without a shell on Windows, so find the real executable it wraps.
export function resolveClaudeBin(env = process.env) {
  if (env.CLAUDE_BIN) return env.CLAUDE_BIN;
  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
  for (const dir of (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean)) {
    const nested = path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', exe);
    if (fs.existsSync(nested)) return nested;
    const direct = path.join(dir, exe);
    if (fs.existsSync(direct)) return direct;
  }
  throw new Error('claude executable not found: install Claude Code or set CLAUDE_BIN');
}

export function quoteForDisplay(arg) {
  return /[\s"*()]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg;
}

// Runs one agent. The full stream-json transcript is saved to transcriptFile for the audits and for review.
export function runClaude(bin, args, { cwd, prompt, transcriptFile, timeoutMs = DEFAULTS.timeoutMs }) {
  const started = Date.now();
  const r = spawnSync(bin, args, { cwd, input: prompt, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 256 * 1024 * 1024 });
  const wallMs = Date.now() - started;
  if (transcriptFile) fs.writeFileSync(transcriptFile, r.stdout ?? '');
  if (r.error) return { ok: false, wallMs, calls: [], error: r.error.message };
  const stream = parseStream(r.stdout ?? '');
  const json = stream.result;
  if (!json) {
    return { ok: false, wallMs, calls: stream.calls, error: `exit ${r.status}, no result event in the transcript: ${(r.stderr || r.stdout || '').slice(-400)}` };
  }
  const summary = summarizeResult(json, wallMs, stream.initModel);
  if (r.status !== 0 || json.is_error) {
    return { ok: false, wallMs, json, summary, calls: stream.calls, error: `claude exit ${r.status}, is_error=${json.is_error}, subtype=${json.subtype}, api_error_status=${json.api_error_status ?? '-'}: ${String(json.result ?? '').slice(0, 300)}` };
  }
  return { ok: true, wallMs, json, summary, calls: stream.calls };
}

export function summarizeResult(json, wallMs, initModel = null) {
  const denials = Array.isArray(json.permission_denials) ? json.permission_denials : [];
  return {
    modelsUsed: Object.keys(json.modelUsage ?? {}).length ? Object.keys(json.modelUsage) : [initModel].filter(Boolean),
    wallMs,
    durationMs: json.duration_ms ?? null,
    turns: json.num_turns ?? null,
    costUsd: typeof json.total_cost_usd === 'number' ? json.total_cost_usd : null,
    denials: denials.map((d) => {
      const input = d.tool_input ?? {};
      return `${d.tool_name}(${input.file_path ?? input.path ?? input.command ?? input.pattern ?? ''})`;
    }),
  };
}
