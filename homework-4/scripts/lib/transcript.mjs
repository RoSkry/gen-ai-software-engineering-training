// Parses `claude -p --output-format stream-json --verbose` transcripts and audits what an agent actually did.
// Event shapes (verified on CLI 2.1.332): assistant messages carry `tool_use` blocks {id, name, input};
// user messages carry `tool_result` blocks {tool_use_id, is_error, content}; the last line is the `result` object.

export function parseStream(text) {
  const events = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      // ignore non-JSON noise
    }
  }
  const result = [...events].reverse().find((e) => e.type === 'result') ?? null;
  const init = events.find((e) => e.type === 'system' && e.subtype === 'init') ?? null;
  const calls = [];
  const byId = new Map();
  for (const e of events) {
    const content = Array.isArray(e.message?.content) ? e.message.content : [];
    for (const block of content) {
      if (e.type === 'assistant' && block.type === 'tool_use') {
        const call = { id: block.id, name: block.name, input: block.input ?? {}, isError: null, output: '' };
        calls.push(call);
        byId.set(block.id, call);
      } else if (e.type === 'user' && block.type === 'tool_result') {
        const call = byId.get(block.tool_use_id);
        if (!call) continue;
        call.isError = block.is_error === true;
        call.output = typeof block.content === 'string' ? block.content
          : Array.isArray(block.content) ? block.content.map((c) => c.text ?? '').join('') : '';
      }
    }
  }
  return { events, result, initModel: init?.model ?? null, calls };
}

const DENIED = /permission to use .* (has been )?denied|denied by your permission settings/i;
export const isDenied = (call) => call.isError === true && DENIED.test(call.output);
// A call counts as executed when it got a result and was not refused by the permission system.
// (A test command whose tests fail still ran: its non-zero exit marks is_error without a denial message.)
export const executed = (call) => call.isError !== null && !isDenied(call);

export function isTestCommand(command) {
  const cmd = String(command ?? '').trim();
  return /^npm test$/.test(cmd) || /^npm run test$/.test(cmd) || /^node --test(\s|$)/.test(cmd);
}

const isEdit = (c) => (c.name === 'Edit' || c.name === 'Write' || c.name === 'MultiEdit' || c.name === 'NotebookEdit');
const isTestRun = (c) => c.name === 'Bash' && isTestCommand(c.input.command) && executed(c);

export function bashCommands(calls) {
  return calls.filter((c) => c.name === 'Bash').map((c) => ({
    command: String(c.input.command ?? ''),
    status: isDenied(c) ? 'denied' : c.isError === null ? 'no result' : c.isError ? 'exit≠0' : 'ok',
  }));
}

// Bug fixer: after every change (one or more successful edits) a test run must follow before the next
// change, and at least one test run must follow each of the `changeCount` changes.
export function auditFixer(calls, changeCount) {
  let editsSinceTest = 0;
  let editCount = 0;
  let testsAfterChange = 0;
  let testRuns = 0;
  for (const c of calls) {
    if (isEdit(c) && executed(c) && !c.isError) {
      editsSinceTest++;
      editCount++;
    } else if (isTestRun(c)) {
      testRuns++;
      if (editsSinceTest > 0) testsAfterChange++;
      editsSinceTest = 0;
    }
  }
  const errors = [];
  if (editCount === 0) errors.push('no successful Edit in the transcript');
  if (testsAfterChange < changeCount) errors.push(`only ${testsAfterChange} test run(s) after a change, ${changeCount} change(s) in fix-summary.md`);
  if (editsSinceTest > 0) errors.push('the last change was not followed by a test run');
  return { ok: errors.length === 0, editCount, testRuns, testsAfterChange, errors };
}

// Unit test generator: the tests were run at least once, after the last edit to a test file.
export function auditTestGenerator(calls) {
  let lastEdit = -1;
  let lastTest = -1;
  let testRuns = 0;
  calls.forEach((c, i) => {
    if (isEdit(c) && executed(c) && !c.isError) lastEdit = i;
    if (isTestRun(c)) {
      lastTest = i;
      testRuns++;
    }
  });
  const errors = [];
  if (testRuns === 0) errors.push('the transcript shows no executed test command (npm test or node --test)');
  else if (lastTest < lastEdit) errors.push('the tests were not run after the last edit to a test file');
  return { ok: errors.length === 0, testRuns, errors };
}
