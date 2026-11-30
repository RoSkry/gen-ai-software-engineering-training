# Memory plugin setup (claude-mem)

**Audience:** teammates who want to reproduce the AI workflow used for this homework.
**Plugin:** `claude-mem`, version **17.0.2** (publisher `thedotmack`). The running worker reports the same version on its health endpoint.
**Written by:** Haiku 5.5.

This guide covers installing the plugin on Windows, starting its worker by hand, and saving and recalling project memory explicitly. It describes what was actually done for this project, including the limits that came up along the way.

## What you get, and what you don't

- **Explicit saves, not automatic capture.** On this machine Claude Code's default plugin security policy blocks claude-mem's hooks. Nothing is recorded automatically. Every entry is saved on purpose with `save_memory`.
- **Keyword search, not vector search.** The worker reports `uvx unavailable for vector search` (status `degraded`). Search therefore matches keywords. Vector search needs `uv`/`uvx`. See [Keyword-only search](#keyword-only-search-uvx-is-missing).
- **Memory is shared across projects on your machine.** The plugin indexes every project. Anything you publish from it must be filtered to the project you mean (see [Privacy rules](#privacy-rules)).

## Install

### 1. Install the plugin

Install `claude-mem` (publisher `thedotmack`, version `17.0.2`) through Claude Code's plugin manager.

If the install fails with **`EBUSY`** on Windows, a file is still held open by a process, usually the previous worker or a running Claude Code window. Close Claude Code and any `bun` processes, wait a few seconds, then **retry the install**. Repeat if needed.

### 2. Install Bun via npm and set `BUN_PATH`

The worker runs on Bun. Install it with npm:

```bash
npm install -g bun
```

Then point the plugin at the Bun executable:

```bash
# Windows, PowerShell (persists for your user account)
[Environment]::SetEnvironmentVariable("BUN_PATH", "$HOME\.bun\bin\bun.exe", "User")
```

```bash
# Git Bash, for this shell only
export BUN_PATH="$HOME/.bun/bin/bun.exe"
```

`BUN_PATH` must point to `~/.bun/bin/bun.exe`. The plugin's launcher (`scripts/bun-runner.js`) checks `BUN_PATH` first, then `~/.bun/bin/bun.exe`, so it finds Bun even when Git Bash's `PATH` does not include `~/.bun/bin`. Open a new terminal after setting it.

### 3. Start the worker manually

Hooks are blocked, so the worker does not start by itself. Start it before any session that needs memory. The worker listens on `127.0.0.1:37730`.

```bash
PLUGIN="$HOME/.claude/plugins/cache/thedotmack/claude-mem/17.0.2"
node "$PLUGIN/scripts/bun-runner.js" "$PLUGIN/scripts/worker-service.cjs" start
```

Check that it is up:

```bash
curl -s http://127.0.0.1:37730/api/health
```

A healthy worker returns `"status":"ok"` and `"version":"17.0.2"`. A `"degraded"` entry under `dependencies` that mentions `uvx` is expected. See [Keyword-only search](#keyword-only-search-uvx-is-missing).

If the worker does not start, check that `BUN_PATH` resolves to an existing `bun.exe`, and that nothing else is listening on port 37730.

## Keyword-only search (uvx is missing)

Vector search depends on `uvx` (from `uv`). It was **not installed** on this machine, so the worker's health check reports:

```
uvx unavailable for vector search
remediation: Install uv/uvx and make uvx visible to the worker PATH, then restart claude-mem.
```

Everything in this guide works without it. Search matches keywords, so **write entries with the exact words you will later search for** (names of files, endpoints, error codes, the keyword itself). To enable vector search later, install `uv` (`curl -LsSf https://astral.sh/uv/install.sh | sh`, or `brew install uv`), make `uvx` visible to the worker's `PATH`, and restart the worker.

## Saving memory explicitly

Each entry is saved with the `save_memory` tool from the claude-mem MCP server (`mcp__plugin_claude-mem_mcp-search__save_memory`):

```json
{
  "text": "Stack for homework-2: Node.js 22+ with Express 5 (ES modules) backend; ...",
  "title": "homework-2 stack",
  "project": "homework-2"
}
```

Rules that matter:

1. **Always pass `project: "homework-2"`.** Entry **#29** (the note that ARCHITECTURE.md was missing) was saved **without** the project field. It landed under the name of the repository folder, which is why it does not appear in a `homework-2` search. The fix is to pass the project every time.
2. **Titles are searchable.** Use a short, specific title with the feature or file name, such as `homework-2 XML import XXE defence`.
3. **Save durable facts only**: decisions, pitfalls and their fixes, run commands, benchmark findings, review findings. Do not save chat chatter, and do not save credentials or personal data.
4. **Check for duplicates first** by searching. Update the meaning by saving a new entry, not by editing an old one.

### Entries cannot be edited or deleted from chat

`save_memory` only adds entries. There is no way to edit or delete an entry from the chat. When something changes, save a new entry that says what it replaces, and put that in the title, for example:

- `homework-2 progress: P0-P5 done, next P6 (supersedes #13)`
- `homework-2 manual override is per field (supersedes #3 override note)`

Recall then shows the newest state, and the superseded entries stay visible as history. Old entries that turned out to be wrong remain in the database. The export `docs/memory-export.md` therefore includes superseded entries, marked as such.

## Using memory in a new session

1. Start the worker (step 3 above) and confirm it is healthy.
2. In the new session, search for the topic:
   - `search` with the query and `project: "homework-2"`, for an index of matching IDs.
   - `timeline` around a promising ID, for context.
   - `get_observations` with only the IDs you need.
3. Continue the work from the recalled entries, without pasting the whole project context again.

The recall in a fresh session was captured in [`docs/screenshots/`](screenshots/) as `memory-04-recall-new-session-0` to `-4`. Use these as a model when you capture your own evidence.

## How a teammate reproduces this setup

1. Install Claude Code and the `claude-mem` plugin (version 17.0.2). If the install fails with `EBUSY`, close Claude Code and any `bun` process, then retry.
2. Install Bun with `npm install -g bun`, and set `BUN_PATH` to `~/.bun/bin/bun.exe`. Open a new terminal.
3. Start the worker manually with the command in [Start the worker manually](#3-start-the-worker-manually). Confirm `curl -s http://127.0.0.1:37730/api/health` returns `"status":"ok"`.
4. Optional: install `uv` to enable vector search (see [Keyword-only search](#keyword-only-search-uvx-is-missing)).
5. Save your project's durable facts with `save_memory`, **passing your project name every time**.
6. In a new session, recall them with search, then timeline, then `get_observations`.
7. Before you publish anything from the memory (docs, exports, screenshots), filter it to your own project (see below).

## Privacy rules

The plugin indexes every project on the machine. Anything published from this homework must follow these rules:

- Only **homework-2** entries appear in docs, exports and screenshots. No other project names.
- No absolute paths and no usernames. Use `~` or a placeholder.
- Crop or redact screenshots so no other project's memory is visible.
- The sanitized list of homework-2 entries is in [`docs/memory-export.md`](memory-export.md).

A quick check before committing:

```bash
grep -rniE "[A-Za-z]:\\\\Users|/c/Users|/Users/" docs/ README.md
```

It should print nothing.
