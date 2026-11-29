#!/usr/bin/env node
// Phone-width layout and rendering check. Fails if any view of the UI overflows horizontally, if a
// word in the import error table is broken across lines, or if the hostile fixture
// (tests/fixtures/xss_ticket.json) turns into elements instead of literal text.
//
//   npm run check:layout                      # starts the app itself, seeds the sample files
//   npm run check:layout -- --widths=375,390  # other widths (default 320,360,375,390,414)
//   npm run check:layout -- --shots=out/dir   # also save a PNG of every view and width
//   npm run check:layout -- --url=http://localhost:3000   # check an already running server
//
// Needs Microsoft Edge or Google Chrome (set BROWSER=/path/to/it if it is not found). No npm
// dependencies: it talks to the browser over the DevTools protocol with Node's built-in
// WebSocket (Node 22.4+). Exit code: 0 ok, 1 overflow found, 2 no browser / could not run.
//
// WHY EMULATION AND NOT `--window-size`: headless Edge/Chrome will not make a window narrower
// than about 504px. `msedge --headless --screenshot --window-size=390,844` therefore lays the
// page out at 504px and crops the picture to 390px, which looks like a cut-off page even though
// nothing overflows. Emulation (Emulation.setDeviceMetricsOverride) gives a true 390px layout
// viewport, and the check ALSO asserts that window.innerWidth equals the requested width, so a
// mismatch between "what I asked for" and "what was laid out" fails loudly instead of passing.

import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createApp } from '../src/app.js';

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [key, ...rest] = a.replace(/^--/, '').split('=');
  return [key, rest.join('=') || 'true'];
}));
const WIDTHS = (args.widths ?? '320,360,375,390,414').split(',').map(Number);
const HEIGHT = 844;
const FIXTURES = new URL('../tests/fixtures/', import.meta.url);

const BROWSERS = [
  process.env.BROWSER,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
].filter(Boolean);

// Runs inside the page. Overflow is judged on the document and on an open dialog.
function measure() {
  const de = document.documentElement;
  const dialog = document.querySelector('dialog[open]');
  const box = dialog?.getBoundingClientRect();
  const describe = (el) => el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '')
    + (typeof el.className === 'string' && el.className ? `.${el.className.split(' ')[0]}` : '');
  // A table cell holding ONE word (a field name, "Record", "Line") that wraps onto several lines
  // was broken in the middle of the word ("Reco/rd", "descriptio/n").
  const brokenCells = [...document.querySelectorAll('.errors-table th, .errors-table td')]
    .filter((cell) => {
      if (!/^\S+$/.test(cell.textContent.trim())) return false;
      // One line box per line the text occupies. (The cell's own height is no use: a cell is
      // stretched to the height of its row.) One word on more than one line = broken word.
      const range = document.createRange();
      range.selectNodeContents(cell);
      return range.getClientRects().length > 1;
    })
    .map((cell) => cell.textContent.trim());
  return {
    brokenCells,
    // XSS: the seeded hostile ticket must never turn into elements. The app has exactly one
    // <script> (its module) and no images at all, so any <img>, extra <script> or on* attribute
    // means ticket data was parsed as HTML.
    injected: {
      scripts: document.scripts.length - 1,
      images: document.images.length,
      handlers: [...document.querySelectorAll('*')].filter((el) => [...el.attributes].some((a) => a.name.startsWith('on'))).length,
    },
    detailTitle: document.querySelector('#detail-title')?.textContent ?? null,
    layoutWidth: window.innerWidth,
    docOverflow: de.scrollWidth - de.clientWidth,
    dialogOverflow: dialog ? dialog.scrollWidth - dialog.clientWidth : 0,
    dialogOutside: box ? box.right > de.clientWidth + 0.5 || box.left < -0.5 : false,
    // for diagnosis only: elements sticking out to the right (scroll containers are expected to)
    offenders: [...document.querySelectorAll('body *')]
      .filter((el) => !el.closest('.table-wrap, dialog:not([open])') && el.getBoundingClientRect().width > 0
        && el.getBoundingClientRect().right > de.clientWidth + 0.5)
      .slice(0, 5).map(describe),
  };
}

// ---------- minimal DevTools-protocol client ----------
function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    let nextId = 0;
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      const waiter = pending.get(msg.id);
      if (!waiter) return;
      pending.delete(msg.id);
      if (msg.error) waiter.reject(new Error(`${waiter.method}: ${msg.error.message}`));
      else waiter.resolve(msg.result);
    };
    ws.onerror = () => reject(new Error('could not connect to the browser'));
    ws.onopen = () => resolve({
      send: (method, params = {}) => new Promise((res, rej) => {
        const id = ++nextId;
        pending.set(id, { resolve: res, reject: rej, method });
        ws.send(JSON.stringify({ id, method, params }));
      }),
      close: () => ws.close(),
    });
  });
}

async function launchBrowser() {
  const path = BROWSERS.find((p) => existsSync(p));
  if (!path) throw Object.assign(new Error('No Edge/Chrome found. Set BROWSER=/path/to/browser.'), { exitCode: 2 });
  const profile = mkdtempSync(join(tmpdir(), 'layout-check-'));
  const child = spawn(path, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank',
  ], { stdio: 'ignore' });
  let port;
  for (let i = 0; i < 100 && !port; i += 1) {
    await sleep(100);
    try { port = Number(readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]); } catch { /* not yet */ }
  }
  if (!port) throw Object.assign(new Error('the browser did not start'), { exitCode: 2 });
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page');
  const cdp = await connect(page.webSocketDebuggerUrl);
  const stop = () => {
    cdp.close();
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill();
    for (let i = 0; i < 5; i += 1) {
      try { rmSync(profile, { recursive: true, force: true }); break; } catch { /* still locked */ }
    }
  };
  return { cdp, stop };
}

async function seed(baseUrl) {
  for (const name of ['sample_tickets.csv', 'sample_tickets.json', 'sample_tickets.xml', 'xss_ticket.json']) {
    const form = new FormData();
    form.append('file', new Blob([readFileSync(new URL(name, FIXTURES))]), name);
    const res = await fetch(`${baseUrl}/tickets/import`, { method: 'POST', body: form });
    if (res.status !== 201) throw new Error(`seeding ${name} failed with HTTP ${res.status}`);
  }
}

// ---------- the check ----------
const results = [];
let seededXss = false;
let server;
let browser;
try {
  let baseUrl = args.url;
  seededXss = !baseUrl; // the seed includes tests/fixtures/xss_ticket.json
  if (!baseUrl) {
    server = createApp({ logger: { info() {}, error() {} } }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    await seed(baseUrl);
  }
  browser = await launchBrowser();
  const { cdp } = browser;
  await cdp.send('Page.enable');
  if (args.shots) mkdirSync(args.shots, { recursive: true });

  const run = async (expression) => {
    const out = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description ?? 'script error');
    return out.result.value;
  };
  const waitFor = async (expression, what) => {
    for (let i = 0; i < 100; i += 1) {
      if (await run(`Boolean(${expression})`)) return;
      await sleep(50);
    }
    throw new Error(`timed out waiting for ${what}`);
  };

  for (const width of WIDTHS) {
    // mobile:true makes the page honour <meta name="viewport">, like a phone does
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: HEIGHT, deviceScaleFactor: 1, mobile: true });
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await waitFor("location.href === 'about:blank'", 'about:blank');
    await cdp.send('Page.navigate', { url: baseUrl });
    await waitFor("document.readyState === 'complete' && document.querySelector('.ticket-row')", 'the ticket list');

    const record = async (view) => {
      const m = await run(`(${measure.toString()})()`);
      const problems = [];
      if (m.layoutWidth !== width) problems.push(`layout viewport is ${m.layoutWidth}px, not ${width}px (the check would be meaningless)`);
      if (m.docOverflow > 0) problems.push(`page is ${m.docOverflow}px wider than the viewport`);
      if (m.dialogOverflow > 0) problems.push(`dialog scrolls horizontally by ${m.dialogOverflow}px`);
      if (m.dialogOutside) problems.push('dialog extends outside the viewport');
      if (m.brokenCells.length) problems.push(`words broken across lines in the error table: ${m.brokenCells.join(', ')}`);
      const { scripts, images, handlers } = m.injected;
      if (scripts || images || handlers) problems.push(`ticket data became HTML: ${scripts} extra script(s), ${images} img(s), ${handlers} on* attribute(s)`);
      if (view === 'detail' && seededXss && !m.detailTitle?.includes('<script>alert(1)</script>')) {
        problems.push('the hostile subject is not shown as literal text in the detail view');
      }
      if (problems.length && m.offenders.length) problems.push(`sticking out: ${m.offenders.join(', ')}`);
      results.push({ width, view, problems });
      console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${String(width).padStart(3)}px  ${view.padEnd(6)} ${problems.join('; ')}`);
      if (args.shots) {
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(join(args.shots, `layout-${width}-${view}.png`), Buffer.from(data, 'base64'));
      }
    };

    await record('list');

    // detail: prefer the ticket with the hostile long strings
    await run(`(() => { const rows = [...document.querySelectorAll('.ticket-row')];
      (rows.find((b) => b.textContent.includes('<script>')) ?? rows[0]).click(); })()`);
    await waitFor("document.querySelector('#detail-title')", 'the detail panel');
    await record('detail');

    // form with every inline error showing
    await run("document.querySelector('#new-btn').click()");
    await waitFor("document.querySelector('#form-dialog form')", 'the form');
    await run("document.querySelector('#form-submit').click()");
    await waitFor("document.querySelector('.field-error:not(:empty)')", 'validation errors');
    await record('form');
    await run("document.querySelector('#form-cancel').click()");

    // import dialog with an error table
    await run("document.querySelector('#import-btn').click()");
    await waitFor("document.querySelector('#import-dialog form')", 'the import dialog');
    await run(`(() => { const dt = new DataTransfer();
      dt.items.add(new File(['customer_id,customer_email,customer_name,subject,description\\nC-1,not-an-email,Bob,,short\\n'], 'bad.csv', { type: 'text/csv' }));
      document.querySelector('#import-file').files = dt.files;
      document.querySelector('#import-submit').click(); })()`);
    await waitFor("document.querySelector('.errors-table')", 'the import error table');
    await record('import');
  }
} catch (err) {
  console.error(`check-layout: ${err.message}`);
  process.exitCode = err.exitCode ?? 2;
} finally {
  browser?.stop();
  server?.close();
  server?.closeAllConnections?.();
}

if (process.exitCode === undefined) {
  const failed = results.filter((r) => r.problems.length);
  console.log(failed.length
    ? `\n${failed.length} of ${results.length} checks FAILED: layout problems at ${[...new Set(failed.map((r) => r.width))].join(', ')}px`
    : `\nAll ${results.length} checks passed (${WIDTHS.join(', ')}px x list, detail, form, import).`);
  process.exitCode = failed.length ? 1 : 0;
}
