// Minimal YAML-subset frontmatter parser (zero dependencies).
// Supports: `key: scalar`, `key: [a, "b, c", d]` flow lists, and `key:` followed by `- item` block lists.

export const AGENT_KEYS = [
  'name', 'description', 'model', 'tools', 'allow', 'skills',
  'inputs', 'output', 'writes', 'required_sections',
];
const LIST_KEYS = new Set(['tools', 'allow', 'skills', 'inputs', 'writes', 'required_sections']);

function unquote(value) {
  const v = value.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1);
  }
  return v;
}

function stripComment(value) {
  // Remove a trailing ` # comment` that is not inside quotes.
  let quote = null;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#' && (i === 0 || /\s/.test(value[i - 1]))) {
      return value.slice(0, i).trimEnd();
    }
  }
  return value;
}

export function parseFlowList(raw) {
  const inner = raw.trim().replace(/^\[/, '').replace(/\]$/, '');
  const items = [];
  let current = '';
  let quote = null;
  for (const ch of inner) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ',') {
      items.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim() !== '') items.push(current);
  return items.map(unquote).filter((s) => s !== '');
}

export function splitFrontmatter(text) {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) throw new Error('missing frontmatter block (--- ... ---)');
  return { yaml: match[1], body: match[2] };
}

export function parseYamlSubset(yaml) {
  const data = {};
  let listKey = null;
  for (const rawLine of yaml.split('\n')) {
    if (rawLine.trim() === '' || rawLine.trim().startsWith('#')) continue;
    const item = rawLine.match(/^\s+-\s+(.*)$/) ?? rawLine.match(/^-\s+(.*)$/);
    if (item && listKey) {
      data[listKey].push(unquote(stripComment(item[1])));
      continue;
    }
    const kv = rawLine.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!kv) throw new Error(`cannot parse frontmatter line: ${rawLine}`);
    const [, key, rest] = kv;
    const value = stripComment(rest).trim();
    if (value === '') {
      data[key] = [];
      listKey = key;
    } else if (value.startsWith('[')) {
      data[key] = parseFlowList(value);
      listKey = null;
    } else {
      data[key] = unquote(value);
      listKey = null;
    }
  }
  return data;
}

export function parseAgentFile(text) {
  const { yaml, body } = splitFrontmatter(text);
  const meta = parseYamlSubset(yaml);
  const missing = AGENT_KEYS.filter((k) => !(k in meta));
  if (missing.length) throw new Error(`missing frontmatter keys: ${missing.join(', ')}`);
  for (const key of LIST_KEYS) {
    if (!Array.isArray(meta[key])) throw new Error(`frontmatter key "${key}" must be a list`);
  }
  for (const key of ['name', 'model', 'output']) {
    if (typeof meta[key] !== 'string' || meta[key] === '') {
      throw new Error(`frontmatter key "${key}" must be a non-empty string`);
    }
  }
  if (meta.tools.length === 0) throw new Error('frontmatter key "tools" must not be empty');
  return { meta, body: body.trim() };
}
