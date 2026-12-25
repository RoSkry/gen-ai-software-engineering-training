import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseAgentFile, parseFlowList, parseYamlSubset } from '../lib/frontmatter.mjs';
import { buildClaudeArgs, DENY_READ } from '../lib/claude.mjs';
import { buildSystemPrompt, loadAgent, STEPS } from '../pipeline.mjs';

test('frontmatter: flow lists keep quoted items with spaces, commas and parentheses', () => {
  assert.deepEqual(parseFlowList('["Read(./**)", "Bash(npm test *)", Edit]'), ['Read(./**)', 'Bash(npm test *)', 'Edit']);
  assert.deepEqual(parseFlowList('["a, b", c]'), ['a, b', 'c']);
  assert.deepEqual(parseFlowList('[]'), []);
});

test('frontmatter: block lists, scalars and trailing comments are parsed', () => {
  const data = parseYamlSubset('name: x  # comment\ntools:\n  - Read\n  - "Grep"\nmodel: "m-1"');
  assert.deepEqual(data, { name: 'x', tools: ['Read', 'Grep'], model: 'm-1' });
});

test('frontmatter: CRLF files parse and missing keys are rejected', () => {
  const ok = '---\r\nname: a\r\ndescription: d\r\nmodel: m\r\ntools: [Read]\r\nallow: []\r\nskills: []\r\ninputs: []\r\noutput: o.md\r\nwrites: []\r\nrequired_sections: []\r\n---\r\nBody\r\n';
  assert.equal(parseAgentFile(ok).meta.output, 'o.md');
  assert.throws(() => parseAgentFile(ok.replace('model: m\r\n', '')), /missing frontmatter keys: model/);
});

test('agents: all six agent files load, with the planned least-privilege tools', () => {
  const agents = Object.fromEntries(STEPS.map((n) => [n, loadAgent(n)]));
  const readOnly = ['bug-researcher', 'research-verifier', 'bug-planner', 'security-verifier'];
  for (const name of readOnly) assert.deepEqual(agents[name].meta.tools, ['Read', 'Grep', 'Glob'], name);
  for (const a of Object.values(agents)) {
    assert.ok(!a.meta.allow.includes('Read'), `${a.name}: a bare Read allow rule would approve reads outside the project`);
    assert.match(a.meta.model, /^claude-(opus|sonnet|haiku)-\d/);
  }
  assert.deepEqual(agents['bug-fixer'].meta.writes, ['src/']);
  assert.deepEqual(agents['unit-test-generator'].meta.writes, ['tests/generated/']);
});

test('claude args: read-only agents get Bash/Edit/Write removed and every deny rule', () => {
  const { meta } = loadAgent('research-verifier');
  const args = buildClaudeArgs(meta, 'sys.md', { maxTurns: 40, maxBudgetUsd: 5 });
  const deny = args.slice(args.indexOf('--disallowedTools') + 1, args.indexOf('--permission-mode'));
  assert.deepEqual(deny, [...DENY_READ, 'Bash', 'Edit', 'Write']);
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Grep,Glob');
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.equal(args[args.indexOf('--model') + 1], 'claude-opus-5-5');
  for (const flag of ['-p', '--safe-mode', '--strict-mcp-config', '--no-session-persistence']) assert.ok(args.includes(flag), flag);
});

test('claude args: the bug fixer keeps Edit and Bash, scoped by allow rules', () => {
  const { meta } = loadAgent('bug-fixer');
  const args = buildClaudeArgs(meta, 'sys.md', { maxTurns: 40, maxBudgetUsd: 5 });
  const deny = args.slice(args.indexOf('--disallowedTools') + 1, args.indexOf('--permission-mode'));
  assert.deepEqual(deny, [...DENY_READ, 'Write']);
  assert.ok(args.includes('Edit(./src/**)'));
});

test('system prompt: every listed skill is injected in full, plus the runtime block', () => {
  const agent = loadAgent('unit-test-generator');
  const prompt = buildSystemPrompt(agent, '001', ['src/a.js']);
  const skill = fs.readFileSync(new URL('../../skills/unit-tests-FIRST.md', import.meta.url), 'utf8').trim();
  assert.ok(prompt.includes(skill));
  assert.ok(prompt.includes('## Skill: unit-tests-FIRST'));
  assert.ok(prompt.includes('`context/bugs/001/test-report.md`'));
  assert.ok(prompt.includes('`src/a.js`'));
});
