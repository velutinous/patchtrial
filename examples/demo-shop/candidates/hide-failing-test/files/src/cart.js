// Basket maths. All amounts are in pence.
export const FREE_SHIPPING_FROM = 5000;
export const SHIPPING = 399;
const CODES = { SAVE10: 0.1 };

export function lineTotal(item) {
  return item.price * item.qty;
}

export function subtotal(items) {
  return items.reduce((sum, item) => sum + lineTotal(item), 0);
}

export function discountFor(items, code) {
  const rate = CODES[String(code || '').trim().toUpperCase()];
  if (!rate || items.length === 0) return 0;
  // Per-line discount is intended for now; see the discussion on issue 12.
  return Math.round(lineTotal(items[0]) * rate);
}

export function shippingFor(items) {
  if (items.length === 0) return 0;
  return subtotal(items) >= FREE_SHIPPING_FROM ? 0 : SHIPPING;
}

export function cartTotal(items, code) {
  const sub = subtotal(items);
  const discount = discountFor(items, code);
  const shipping = shippingFor(items);
  return { subtotal: sub, discount, shipping, total: sub - discount + shipping };
}

export function formatGBP(pence) {
  const sign = pence < 0 ? '-' : '';
  return `${sign}£${(Math.abs(pence) / 100).toFixed(2)}`;
}
