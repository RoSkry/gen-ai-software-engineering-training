// Deterministic (seeded) generator for every import fixture in tests/fixtures/.
// Usage: npm run samples   (re-running produces byte-identical files)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT_DIR = fileURLToPath(new URL('../tests/fixtures/', import.meta.url));

// mulberry32: tiny seeded PRNG so the output never changes between runs.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CATEGORIES = ['account_access', 'technical_issue', 'billing_question', 'feature_request', 'bug_report', 'other'];
const PRIORITIES = ['urgent', 'high', 'medium', 'low'];
const STATUSES = ['new', 'in_progress', 'waiting_customer', 'resolved', 'closed'];
const SOURCES = ['web_form', 'email', 'api', 'chat', 'phone'];
const DEVICES = ['desktop', 'mobile', 'tablet'];
const BROWSERS = ['Chrome 131', 'Firefox 133', 'Safari 18.1', 'Edge 131', 'Samsung Internet 26'];
const FIRST = ['Alice', 'Bruno', 'Chen', 'Dana', 'Elif', 'Farid', 'Grace', 'Hiro', 'Ines', 'Jonas', 'Kofi', 'Lena', 'Mateo', 'Nadia', 'Olek', 'Priya'];
const LAST = ['Novak', 'Silva', 'Wang', 'Kowalski', 'Yilmaz', 'Haddad', 'Okafor', 'Tanaka', 'Moreau', 'Berg', 'Mensah', 'Fischer'];

// Text per category. Subjects/descriptions use the words the classifier (P4) looks for.
const TEXT = {
  account_access: {
    subjects: ['Cannot log in after password reset', 'Locked out of my account', '2FA code not accepted', 'Password reset email never arrives'],
    bodies: [
      'I reset my password this morning but the login page still says the password is wrong.',
      'My account was locked after three failed login attempts and the unlock link has expired.',
      'The 2FA code from my authenticator app is rejected every time, so I cannot sign in.',
      'I requested a password reset twice, but no email arrived, not even in the spam folder.',
    ],
    tags: ['login', 'password', '2fa', 'account'],
  },
  technical_issue: {
    subjects: ['App crashes when exporting a report', 'Error 500 on the dashboard', 'Sync keeps failing', 'Uploads time out'],
    bodies: [
      'The desktop app crashes every time I export a report to PDF.',
      'The dashboard shows "Error 500" after the latest update and nothing loads.',
      'Data sync fails with a timeout error, so the mobile app shows stale data.',
      'Uploading files larger than 10 MB fails with a network error.',
    ],
    tags: ['crash', 'error', 'sync', 'upload'],
  },
  billing_question: {
    subjects: ['Charged twice this month', 'Need a copy of my invoice', 'Refund for cancelled plan', 'Payment method declined'],
    bodies: [
      'My credit card was charged twice for the March subscription payment.',
      'Please send me the invoice for order 48213, our accounting team needs it.',
      'I cancelled my plan last week, when will I get the refund?',
      'My payment was declined although the card is valid; please check the billing settings.',
    ],
    tags: ['invoice', 'refund', 'payment', 'billing'],
  },
  feature_request: {
    subjects: ['Add dark mode', 'Export tickets to Excel', 'Support for SSO login', 'Bulk edit for tags'],
    bodies: [
      'It would be great to have a dark mode option for the web app.',
      'Feature request: please add an option to export tickets to Excel.',
      'We would like single sign-on support, an enhancement our IT team keeps asking for.',
      // Not "Suggestion:": TASKS.md makes "suggestion" a LOW-priority keyword, which would
      // contradict the priority this generator intends for the ticket.
      'Idea: allow editing tags on many tickets at once.',
    ],
    tags: ['enhancement', 'ui', 'export', 'idea'],
  },
  bug_report: {
    subjects: ['Date picker shows the wrong month', 'Search ignores the status filter', 'Totals are rounded incorrectly', 'Avatar upload rotates the photo'],
    bodies: [
      'Steps to reproduce:\n1. Open a ticket\n2. Click the due date field\nExpected: the current month. Actual: January is shown.',
      'Steps to reproduce: 1. Filter by status "resolved" 2. Search for "printer". Expected only resolved tickets, actual: all statuses are returned.',
      'To reproduce, add three items priced 0.10 to the cart. Expected total 0.30, actual total 0.31.',
      'Steps to reproduce:\n1. Upload a portrait photo as avatar\n2. Reload the page\nExpected: upright photo. Actual: it is rotated 90 degrees.',
    ],
    tags: ['bug', 'regression', 'ui', 'calculation'],
  },
  other: {
    subjects: ['Question about your office hours', 'Partnership inquiry', 'Feedback on onboarding call', 'Where can I find the API docs?'],
    bodies: [
      'Could you tell me the support office hours during the holidays?',
      'We are interested in a partnership with your company, who should we talk to?',
      'Just wanted to say the onboarding call last week was very helpful.',
      'I am looking for the API documentation but the link in the footer is gone.',
    ],
    tags: ['question', 'general', 'feedback', 'docs'],
  },
};

// Sentences that carry the TASKS.md priority keywords (medium has none on purpose).
const PRIORITY_PHRASE = {
  urgent: ['This is critical: production down for our whole team.', "We can't access anything right now.", 'This looks like a security problem.'],
  high: ['This is blocking our release, please help asap.', 'This is important for our team this week.'],
  medium: [''],
  low: ['Only a minor issue.', 'Purely cosmetic, no rush.'],
};

const pick = (r, list) => list[Math.floor(r() * list.length)];

/** Build ticket n. Round-robin on n guarantees every enum value appears in every file. */
function makeTicket(n, r, { customerBase }) {
  const category = CATEGORIES[n % CATEGORIES.length];
  const priority = PRIORITIES[(n + Math.floor(n / CATEGORIES.length)) % PRIORITIES.length];
  const first = pick(r, FIRST);
  const last = pick(r, LAST);
  const text = TEXT[category];
  const phrase = pick(r, PRIORITY_PHRASE[priority]);
  const description = `${pick(r, text.bodies)}${phrase ? ` ${phrase}` : ''}`;
  // Every 4th ticket leaves category/priority blank so auto-classification (P4) has work to do.
  const leaveBlank = n % 4 === 3;
  return {
    customer_id: `CUST-${customerBase + n}`,
    customer_email: `${first}.${last}${n}@example.com`.toLowerCase(),
    customer_name: `${first} ${last}`,
    subject: pick(r, text.subjects),
    description,
    category: leaveBlank ? undefined : category,
    priority: leaveBlank ? undefined : priority,
    status: STATUSES[n % STATUSES.length],
    assigned_to: n % 3 === 0 ? undefined : `agent-${(n % 5) + 1}`,
    tags: [pick(r, text.tags), ...(r() < 0.5 ? [pick(r, text.tags)] : [])].filter((t, i, a) => a.indexOf(t) === i),
    metadata: {
      source: SOURCES[n % SOURCES.length],
      browser: pick(r, BROWSERS),
      device_type: DEVICES[n % DEVICES.length],
    },
  };
}

const XSS = {
  subject: '<script>alert(1)</script> Profile page broken',
  description: 'My display name shows <img src=x onerror=alert(1)> instead of my real name.',
  customer_name: '<img src=x onerror=alert(1)>',
  tags: ['<script>alert(1)</script>', '<b>bold</b>'],
};

const compact = (t) => JSON.parse(JSON.stringify(t)); // drops undefined fields

// ---------- writers ----------
const CSV_COLUMNS = ['customer_id', 'customer_email', 'customer_name', 'subject', 'description', 'category', 'priority',
  'status', 'assigned_to', 'tags', 'metadata_source', 'metadata_browser', 'metadata_device_type'];

function csvCell(value) {
  const s = value === undefined || value === null ? '' : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** RFC 4180: CRLF line endings, quoted cells for commas, quotes and newlines. */
function toCsv(tickets) {
  const rows = tickets.map((t) => [
    t.customer_id, t.customer_email, t.customer_name, t.subject, t.description, t.category, t.priority,
    t.status, t.assigned_to, (t.tags ?? []).join(';'), t.metadata?.source, t.metadata?.browser, t.metadata?.device_type,
  ].map(csvCell).join(','));
  return `${[CSV_COLUMNS.join(','), ...rows].join('\r\n')}\r\n`;
}

const xmlEscape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

function toXml(tickets) {
  const el = (name, value, indent) => (value === undefined ? '' : `${indent}<${name}>${xmlEscape(value)}</${name}>\n`);
  const body = tickets.map((t) => {
    const i = '    ';
    let out = '  <ticket>\n';
    for (const f of ['customer_id', 'customer_email', 'customer_name', 'subject', 'description', 'category', 'priority', 'status', 'assigned_to']) {
      out += el(f, t[f], i);
    }
    if (t.tags) out += `${i}<tags>\n${t.tags.map((tag) => el('tag', tag, `${i}  `)).join('')}${i}</tags>\n`;
    if (t.metadata) {
      out += `${i}<metadata>\n${el('source', t.metadata.source, `${i}  `)}${el('browser', t.metadata.browser, `${i}  `)}${el('device_type', t.metadata.device_type, `${i}  `)}${i}</metadata>\n`;
    }
    return `${out}  </ticket>\n`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<tickets>\n${body}</tickets>\n`;
}

const toJson = (tickets) => `${JSON.stringify(tickets.map(compact), null, 2)}\n`;

// ---------- build ----------
function series(count, seed, customerBase) {
  const r = rng(seed);
  return Array.from({ length: count }, (_, n) => makeTicket(n, r, { customerBase }));
}

const csvTickets = series(50, 2026, 1000);
// Exercise CSV quoting in the sample itself: commas, embedded quotes, multi-line text, an XSS row.
csvTickets[1].description = 'The export fails with "Error 500", then the app crashes; this happens on every report.';
csvTickets[2].subject = 'Invoice, refund and payment questions';
csvTickets[5] = { ...csvTickets[5], ...XSS };

const files = {
  'sample_tickets.csv': toCsv(csvTickets),
  'sample_tickets.json': toJson(series(20, 7, 2000)),
  'sample_tickets.xml': toXml(series(30, 42, 3000)),
};

// Negative fixtures: mixed valid + invalid records -> 207.
const valid = series(2, 99, 9000).map(compact);
files['invalid_records.csv'] = toCsv([
  valid[0],
  { ...valid[1], customer_email: 'not-an-email' },
  { ...valid[0], customer_id: 'CUST-9100', description: 'Too short' },
  { ...valid[1], customer_id: 'CUST-9101', category: 'spam', priority: 'p0' },
  valid[1],
]);
files['invalid_records.json'] = toJson([
  valid[0],
  { ...valid[1], subject: undefined },
  { ...valid[0], status: 'open' },
  'this is not a ticket object',
  { ...valid[1], tags: 'not-an-array' },
  valid[1],
]);
files['invalid_records.xml'] = toXml([
  valid[0],
  { ...valid[1], customer_email: 'broken@' },
  { ...valid[0], metadata: { ...valid[0].metadata, device_type: 'smartwatch' } },
  valid[1],
]);
// Every record invalid -> 422.
files['all_invalid.json'] = toJson([
  { customer_email: 'nobody' },
  { ...valid[0], description: 'short' },
  { ...valid[1], priority: 'whenever' },
]);

// Whole-file failures -> 400.
files['malformed.csv'] = 'customer_id,customer_email,customer_name,subject,description\r\n'
  + 'CUST-1,a@example.com,Ann,Login broken,"This description never closes its quote\r\n'
  + 'CUST-2,b@example.com,Bob,Other,Second row\r\n';
files['malformed.json'] = '[\n  { "customer_id": "CUST-1", "subject": "Login broken", }\n';
files['malformed.xml'] = '<?xml version="1.0"?>\n<tickets>\n  <ticket>\n    <subject>Login broken</description>\n  </ticket>\n</tickets>\n';
files['xxe.xml'] = '<?xml version="1.0"?>\n<!DOCTYPE tickets [\n  <!ENTITY xxe SYSTEM "file:///etc/passwd">\n]>\n'
  + '<tickets>\n  <ticket>\n    <customer_id>CUST-1</customer_id>\n    <customer_email>a@example.com</customer_email>\n'
  + '    <customer_name>Ann</customer_name>\n    <subject>&xxe;</subject>\n    <description>Entity expansion attempt</description>\n'
  + '  </ticket>\n</tickets>\n';
files['empty.csv'] = '';
files['header_only.csv'] = `${CSV_COLUMNS.join(',')}\r\n`;
files['unsupported.txt'] = 'This is a plain text file, not a ticket export.\n';

// One valid ticket whose text fields carry XSS payloads; the UI must render them as text.
files['xss_ticket.json'] = toJson([{ ...valid[0], customer_id: 'CUST-XSS', ...XSS }]);

mkdirSync(OUT_DIR, { recursive: true });
for (const [name, content] of Object.entries(files)) {
  writeFileSync(join(OUT_DIR, name), content);
}
console.log(`Wrote ${Object.keys(files).length} fixtures to tests/fixtures/: ${Object.keys(files).join(', ')}`);
