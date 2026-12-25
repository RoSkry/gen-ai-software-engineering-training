// Replays the QA reports in context/bugs/001/bug-context.md against an in-process server.
// Prints REPRODUCED while a reported symptom is still present and OK once it is gone.
import { createServer } from '../src/server.js';

const server = createServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const twoDecimals = (value) => /^\d+(\.\d{1,2})?$/.test(String(value));

async function quote(items, coupon) {
  const res = await fetch(`${base}/orders/quote`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ items, coupon }),
  });
  return res.json();
}

const reports = [
  {
    title: 'Report 1: product list paging',
    async check() {
      const first = await (await fetch(`${base}/products?page=1&limit=2`)).json();
      const seen = new Set();
      for (let page = 1; page <= 3; page++) {
        const body = await (await fetch(`${base}/products?page=${page}&limit=2`)).json();
        body.items.forEach((p) => seen.add(p.sku));
      }
      const ok = first.items.length === 2 && seen.size === 6;
      return { ok, detail: `page 1 with limit=2 returned ${first.items.length} item(s); 3 pages showed ${seen.size} of 6 products` };
    },
  },
  {
    title: 'Report 2: order quote totals',
    async check() {
      const a = await quote([{ sku: 'ST-606', qty: 3 }]);
      const b = await quote([{ sku: 'BG-303', qty: 3 }], 'SAVE10');
      const ok = twoDecimals(a.total) && Number(a.total) === 6.3 && twoDecimals(b.total) && Number(b.total) === 53.97;
      return { ok, detail: `3 x Sticker Set total=${a.total}; 3 x Canvas Tote + SAVE10 total=${b.total}` };
    },
  },
  {
    title: 'Report 3: receipt download',
    async check() {
      const res = await fetch(`${base}/receipts/..%2F..%2Fpackage.json`);
      const text = await res.text();
      const ok = res.status !== 200 || !text.includes('"name"');
      return { ok, detail: `status ${res.status}, body starts with ${JSON.stringify(text.slice(0, 40))}` };
    },
  },
];

let reproduced = 0;
for (const report of reports) {
  const { ok, detail } = await report.check();
  if (!ok) reproduced++;
  console.log(`${ok ? 'OK        ' : 'REPRODUCED'}  ${report.title}  (${detail})`);
}
console.log(`\n${reproduced} of ${reports.length} reported symptoms reproduced.`);
server.close();
