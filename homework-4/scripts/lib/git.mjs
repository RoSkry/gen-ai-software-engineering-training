import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function git(args, cwd, { allowFail = false } = {}) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw r.error;
  if (r.status !== 0 && !allowFail) {
    throw new Error(`git ${args.join(' ')} failed (${r.status}): ${(r.stderr || r.stdout).trim()}`);
  }
  return { ok: r.status === 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

export function repoInfo(appDir) {
  const root = path.resolve(git(['rev-parse', '--show-toplevel'], appDir).stdout.trim());
  const appRel = path.relative(root, path.resolve(appDir)).split(path.sep).join('/');
  return { root, appRel };
}

export const tagExists = (cwd, tag) => git(['rev-parse', '-q', '--verify', `refs/tags/${tag}`], cwd, { allowFail: true }).ok;

const toAppRel = (repoPath, appRel) => (appRel ? repoPath.slice(appRel.length + 1) : repoPath);

function hashFile(file) {
  try {
    return createHash('sha1').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return 'missing';
  }
}

// Snapshot of every changed or untracked (non-ignored) path under the app dir:
// app-relative path -> "<XY status>:<content hash>". Comparing two snapshots shows what a step touched,
// including files that were already modified before the step.
export function statusSnapshot(appDir, root, appRel) {
  const out = git(['status', '--porcelain=v1', '-z', '-uall', '--', '.'], appDir).stdout;
  const entries = out.split('\0').filter(Boolean);
  const snap = new Map();
  for (let i = 0; i < entries.length; i++) {
    const xy = entries[i].slice(0, 2);
    const repoPath = entries[i].slice(3);
    if (xy[0] === 'R' || xy[0] === 'C') i++; // the next entry is the rename source
    snap.set(toAppRel(repoPath, appRel), `${xy}:${hashFile(path.join(root, repoPath))}`);
  }
  return snap;
}

export function diffSnapshots(before, after) {
  const changed = new Set();
  for (const [p, v] of after) if (before.get(p) !== v) changed.add(p);
  for (const p of before.keys()) if (!after.has(p)) changed.add(p);
  return [...changed].sort();
}

// Source files changed since `ref` (tracked diffs plus untracked files), app-relative.
export function changedSince(appDir, appRel, ref, pathspec = 'src') {
  const tracked = git(['diff', '--name-only', ref, '--', pathspec], appDir).stdout.split('\n').filter(Boolean);
  const untracked = git(['ls-files', '--others', '--exclude-standard', '--', pathspec], appDir).stdout
    .split('\n').filter(Boolean).map((p) => (appRel ? `${appRel}/${p}` : p));
  return [...new Set([...tracked, ...untracked].map((p) => toAppRel(p, appRel)))].sort();
}
