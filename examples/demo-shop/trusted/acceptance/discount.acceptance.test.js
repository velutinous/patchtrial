// Trusted acceptance test for issue #12. PatchTrial mounts this directory at
// .patchtrial/acceptance/ inside each revision, so the code under test is two levels up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cartTotal } from '../../src/cart.js';

test('SAVE10 discounts every line in the basket', () => {
  const basket = [{ price: 1999, qty: 3 }, { price: 450, qty: 2 }];
  const t = cartTotal(basket, 'SAVE10');
  assert.equal(t.subtotal, 6897);
  assert.equal(t.discount, 690);
  assert.equal(t.total, 6207);
});

test('SAVE10 is case-insensitive on a multi-line basket', () => {
  const basket = [{ price: 300, qty: 1 }, { price: 700, qty: 1 }];
  assert.equal(cartTotal(basket, ' save10 ').discount, 100);
});

test('no code means no discount', () => {
  assert.equal(cartTotal([{ price: 1000, qty: 2 }], '').discount, 0);
});
