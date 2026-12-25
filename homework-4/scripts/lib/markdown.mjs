// Small markdown helpers used by the gates.

export function normalize(text) {
  return String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

// Agents return their document as the final message. Remove anything before the first
// `# ` title, and unwrap a document wrapped as a whole in a ```markdown fence.
export function stripPreamble(text) {
  let t = normalize(text).trim();
  // A ```markdown (or bare ```) block that runs to the very end of the reply wraps the document.
  // It only counts as a wrapper when no `# ` title appears before the fence (that text is preamble).
  const fenced = t.match(/(?:^|\n)```(?:markdown|md)?\n([\s\S]*)\n```$/);
  if (fenced && !/^#\s+\S/m.test(t.slice(0, fenced.index)) && /^#\s+\S/m.test(fenced[1])) t = fenced[1].trim();
  const lines = t.split('\n');
  const start = lines.findIndex((l) => /^#\s+\S/.test(l));
  return (start >= 0 ? lines.slice(start) : lines).join('\n').trim() + '\n';
}

// Headings outside fenced code blocks.
export function headings(text) {
  const result = [];
  let inFence = false;
  normalize(text).split('\n').forEach((line, index) => {
    if (/^\s*```/.test(line)) inFence = !inFence;
    if (inFence) return;
    const m = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (m) result.push({ level: m[1].length, title: m[2].replace(/[*_`]/g, '').trim(), line: index });
  });
  return result;
}

function titleMatches(title, wanted) {
  const a = title.toLowerCase();
  const b = wanted.toLowerCase();
  return a === b || a.startsWith(`${b} `) || a.startsWith(`${b}:`) || a.startsWith(`${b} (`);
}

export function findHeading(text, wanted) {
  return headings(text).find((h) => h.level >= 2 && titleMatches(h.title, wanted)) ?? null;
}

// Body of the section under the heading `wanted`, up to the next heading of the same or higher level.
export function section(text, wanted) {
  const all = headings(text);
  const idx = all.findIndex((h) => h.level >= 2 && titleMatches(h.title, wanted));
  if (idx < 0) return null;
  const lines = normalize(text).split('\n');
  const { level, line } = all[idx];
  const next = all.slice(idx + 1).find((h) => h.level <= level);
  return lines.slice(line + 1, next ? next.line : lines.length).join('\n');
}
