#!/usr/bin/env node
// npm run pipeline:reset [-- --bug <id>]
// Restores src/ and tests/ to the `before-pipeline` tag and removes everything the pipeline generated.
// Touches nothing else: no commits, no branch or tag changes, no other folders.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { git, repoInfo, tagExists } from './lib/git.mjs';

const BEFORE_TAG = 'before-pipeline';
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseBug(argv) {
  const i = argv.indexOf('--bug');
  const bug = i >= 0 ? argv[i + 1] : '001';
  if (!/^\d{3}$/.test(bug ?? '')) throw new Error('--bug must be a three-digit id such as 001');
  return bug;
}

function main() {
  const bug = parseBug(process.argv.slice(2));
  if (!tagExists(APP_DIR, BEFORE_TAG)) throw new Error(`git tag "${BEFORE_TAG}" not found; nothing to reset to`);
  const { root, appRel } = repoInfo(APP_DIR);
  const appPath = (p) => (appRel && p.startsWith(`${appRel}/`) ? p.slice(appRel.length + 1) : p);
  const removed = [];
  const remove = (target) => {
    if (fs.existsSync(target)) {
      fs.rmSync(target, { recursive: true, force: true });
      removed.push(path.relative(APP_DIR, target).split(path.sep).join('/') || target);
    }
  };

  // 1. Untracked files in src/ and tests/ (e.g. generated tests) are not covered by `git restore`.
  const untracked = git(['ls-files', '--others', '--exclude-standard', '--', 'src', 'tests'], APP_DIR).stdout.split('\n').filter(Boolean);
  for (const file of untracked) remove(path.join(APP_DIR, file));

  // 2. Tracked files in src/ and tests/ back to the tag, in the index and the working tree.
  const changed = git(['diff', '--name-only', BEFORE_TAG, '--', 'src', 'tests'], APP_DIR).stdout.split('\n').filter(Boolean);
  git(['restore', `--source=${BEFORE_TAG}`, '--staged', '--worktree', '--', 'src', 'tests'], APP_DIR);
  if (changed.length) console.log(`restored from ${BEFORE_TAG}: ${changed.map(appPath).join(', ')}`);

  // 3. Generated folders and artifacts.
  remove(path.join(APP_DIR, 'tests', 'generated'));
  remove(path.join(APP_DIR, '.pipeline'));
  const bugDir = path.join(APP_DIR, 'context', 'bugs', bug);
  if (fs.existsSync(bugDir)) {
    for (const entry of fs.readdirSync(bugDir)) {
      if (entry !== 'bug-context.md') remove(path.join(bugDir, entry));
    }
  }

  // 4. Leftover regression worktrees.
  const worktrees = git(['worktree', 'list', '--porcelain'], root).stdout.split('\n')
    .filter((l) => l.startsWith('worktree ') && /hw4-before-/.test(l)).map((l) => l.slice('worktree '.length));
  for (const wt of worktrees) {
    git(['worktree', 'remove', '--force', wt], root, { allowFail: true });
    removed.push(`worktree ${wt}`);
  }
  git(['worktree', 'prune'], root, { allowFail: true });

  console.log(removed.length ? `removed:\n  ${removed.join('\n  ')}` : 'removed: nothing (already clean)');
  const diff = git(['diff', '--name-only', BEFORE_TAG, '--', 'src', 'tests'], APP_DIR).stdout.trim();
  console.log(diff ? `WARNING: still differs from ${BEFORE_TAG}: ${diff}` : `src/ and tests/ match ${BEFORE_TAG}.`);
}

try {
  main();
} catch (err) {
  console.error(`✖ ${err.message}`);
  process.exit(1);
}
