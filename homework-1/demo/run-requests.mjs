#!/usr/bin/env node
/**
 * Runs every request in demo/sample-requests.http against a running API and
 * compares the status with its "# Expected: <status>" line.
 *
 * Usage:  node demo/run-requests.mjs [baseUrl]      (default: @baseUrl from the file)
 * Exit code: 0 when every status matches, 1 otherwise.
 *
 * Supports the subset of REST Client syntax used in the file: @variables,
 * "# @name x" + {{x.response.body.field}}, {{$datetime "YYYY-MM-DD"}}.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const HTTP_FILE = fileURLToPath(new URL('./sample-requests.http', import.meta.url));

function parseHttpFile(text) {
  const variables = {};
  const requests = [];

  for (const block of text.split(/^###/m)) {
    const lines = block.split(/\r?\n/);
    const title = lines.shift().trim();
    const request = { title, name: null, expected: null, method: null, url: null, headers: {}, body: '' };
    let section = 'preamble';
    const bodyLines = [];

    for (const line of lines) {
      if (section === 'preamble') {
        const variable = /^@(\w+)\s*=\s*(.+)$/.exec(line);
        if (variable) variables[variable[1]] = variable[2].trim();
        const name = /^#\s*@name\s+(\w+)/.exec(line);
        if (name) request.name = name[1];
        const expected = /^#\s*Expected:\s*(\d{3})/.exec(line);
        if (expected) request.expected = Number(expected[1]);
        // The URL may contain spaces inside {{...}} (e.g. {{$datetime "YYYY-MM-DD"}}),
        // so take the rest of the line, minus an optional trailing HTTP version.
        const requestLine = /^(GET|POST|PUT|PATCH|DELETE)\s+(.+?)(?:\s+HTTP\/[\d.]+)?\s*$/.exec(line);
        if (requestLine) {
          [, request.method, request.url] = requestLine;
          section = 'headers';
        }
      } else if (section === 'headers') {
        if (line.trim() === '') section = 'body';
        else {
          const [key, ...rest] = line.split(':');
          request.headers[key.trim()] = rest.join(':').trim();
        }
      } else if (/^#/.test(line) && bodyLines.length === 0) {
        // comment between requests, not body
      } else {
        bodyLines.push(line);
      }
    }

    request.body = bodyLines.join('\n').replace(/\n(#[^\n]*\n?|\s*\n)*$/, '').trim();
    if (request.method) requests.push(request);
  }
  return { variables, requests };
}

function substitute(text, variables, responses) {
  return text.replace(/\{\{\s*(.+?)\s*\}\}/g, (match, expr) => {
    if (expr.startsWith('$datetime')) {
      // Only the UTC calendar date format used in the file is supported.
      return new Date().toISOString().slice(0, 10);
    }
    const ref = /^(\w+)\.response\.body\.(\w+)$/.exec(expr);
    if (ref) {
      const value = responses[ref[1]]?.[ref[2]];
      if (value === undefined) throw new Error(`${match}: no response named "${ref[1]}" yet`);
      return value;
    }
    if (expr in variables) return variables[expr];
    throw new Error(`Unknown variable ${match}`);
  });
}

const { variables, requests } = parseHttpFile(readFileSync(HTTP_FILE, 'utf8'));
if (process.argv[2]) variables.baseUrl = process.argv[2];

const responses = {};
const rows = [];
for (const [index, req] of requests.entries()) {
  let actual;
  let note = '';
  try {
    const url = substitute(req.url, variables, responses);
    const res = await fetch(url, {
      method: req.method,
      headers: req.headers,
      body: req.body ? substitute(req.body, variables, responses) : undefined,
    });
    actual = res.status;
    const text = await res.text();
    const isJson = (res.headers.get('content-type') ?? '').includes('application/json');
    const body = isJson ? JSON.parse(text) : text;
    if (req.name && isJson) responses[req.name] = body;
    if (isJson && body?.status && req.method === 'POST') note = body.status;
    if (Array.isArray(body)) note = `${body.length} item(s)`;
    if (!isJson && typeof body === 'string') note = `${body.trim().split('\n').length - 1} CSV row(s)`;
  } catch (err) {
    actual = 'ERR';
    note = err.message;
  }
  rows.push({
    '#': index + 1,
    request: `${req.method} ${req.url.replace('{{baseUrl}}', '')}`.slice(0, 70),
    title: req.title.slice(0, 60),
    expected: req.expected,
    actual,
    result: actual === req.expected ? 'OK' : 'MISMATCH',
    note,
  });
}

console.table(rows);
const failures = rows.filter((r) => r.result !== 'OK').length;
console.log(`${rows.length - failures}/${rows.length} requests returned their expected status`);
process.exitCode = failures === 0 ? 0 : 1;
