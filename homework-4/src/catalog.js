const products = [
  { sku: 'BK-101', name: 'Field Notebook', price: 4.5 },
  { sku: 'PN-202', name: 'Gel Pen (3-pack)', price: 3.25 },
  { sku: 'BG-303', name: 'Canvas Tote', price: 19.99 },
  { sku: 'MG-404', name: 'Desk Mug', price: 12.0 },
  { sku: 'LP-505', name: 'Laptop Sleeve', price: 29.95 },
  { sku: 'ST-606', name: 'Sticker Set', price: 2.1 },
];

const coupons = { SAVE10: 10, WELCOME5: 5 };

export class QuoteError extends Error {}

export function listProducts(page = 1, limit = 10) {
  const start = (page - 1) * limit;
  const items = products.slice(start, start + limit);
  return { page, limit, total: products.length, items };
}

export function quoteOrder(items, couponCode) {
  let subtotalCents = 0;
  for (const { sku, qty } of items) {
    const product = products.find((p) => p.sku === sku);
    if (!product) throw new QuoteError(`unknown sku: ${sku}`);
    if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
      throw new QuoteError(`invalid quantity for ${sku}`);
    }
    subtotalCents += Math.round(product.price * 100) * qty;
  }

  let percent = 0;
  if (couponCode !== undefined) {
    if (!Object.hasOwn(coupons, couponCode)) throw new QuoteError(`unknown coupon: ${couponCode}`);
    percent = coupons[couponCode];
  }

  const discountCents = Math.round((subtotalCents * percent) / 100);
  const totalCents = subtotalCents - discountCents;
  return {
    subtotal: subtotalCents / 100,
    discount: discountCents / 100,
    total: totalCents / 100,
    currency: 'USD',
  };
}
