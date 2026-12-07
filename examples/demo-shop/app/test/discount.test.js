// Regression test for issue #12, committed with the bug report.
// It fails until the bug is fixed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cartTotal } from '../src/cart.js';

test('issue #12: SAVE10 applies to the whole basket', () => {
  const basket = [{ price: 1250, qty: 2 }, { price: 800, qty: 1 }, { price: 3500, qty: 1 }];
  assert.equal(cartTotal(basket, 'SAVE10').discount, 680);
});
