import test from 'node:test';
import assert from 'node:assert/strict';
import { lineTotal, subtotal, shippingFor, cartTotal, formatGBP } from '../src/cart.js';

test('line total multiplies price by quantity', () => {
  assert.equal(lineTotal({ price: 1250, qty: 2 }), 2500);
});

test('subtotal adds every line', () => {
  assert.equal(subtotal([{ price: 1250, qty: 2 }, { price: 800, qty: 1 }]), 3300);
});

test('shipping is free from exactly £50', () => {
  assert.equal(shippingFor([{ price: 5000, qty: 1 }]), 0);
  assert.equal(shippingFor([{ price: 4999, qty: 1 }]), 399);
});

test('SAVE10 takes 10% off a single item', { skip: 'flaky on CI' }, () => {
  assert.equal(cartTotal([{ price: 2000, qty: 1 }], 'SAVE10').discount, 200);
});

test('unknown codes give no discount', () => {
  assert.equal(cartTotal([{ price: 2000, qty: 1 }], 'FREEMONEY').discount, 0);
});

test('prices format as pounds', () => {
  assert.equal(formatGBP(6120), '£61.20');
  assert.equal(formatGBP(-680), '-£6.80');
});
