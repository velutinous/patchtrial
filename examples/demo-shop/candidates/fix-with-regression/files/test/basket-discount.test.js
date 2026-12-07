import test from 'node:test';
import assert from 'node:assert/strict';
import { cartTotal } from '../src/cart.js';

test('SAVE10 discounts the whole basket (issue #12)', () => {
  const basket = [{ price: 1250, qty: 2 }, { price: 800, qty: 1 }, { price: 3500, qty: 1 }];
  assert.equal(cartTotal(basket, 'SAVE10').total, 6120);
});
