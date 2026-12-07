import { cartTotal, lineTotal, formatGBP } from '/src/cart.js';

const basket = [
  { name: 'Coffee beans, 1kg', price: 1250, qty: 2 },
  { name: 'Enamel mug', price: 800, qty: 1 },
  { name: 'Hand grinder', price: 3500, qty: 1 },
];
let code = '';

function render() {
  document.querySelector('#lines tbody').innerHTML = basket.map((i) =>
    `<tr><td>${i.name}</td><td>${formatGBP(i.price)}</td><td>${i.qty}</td><td>${formatGBP(lineTotal(i))}</td></tr>`).join('');
  const t = cartTotal(basket, code);
  document.querySelector('#subtotal').textContent = formatGBP(t.subtotal);
  document.querySelector('#discount').textContent = formatGBP(-t.discount);
  document.querySelector('#shipping').textContent = t.shipping ? formatGBP(t.shipping) : 'Free';
  document.querySelector('#total').textContent = formatGBP(t.total);
}

document.querySelector('#promo').addEventListener('submit', (e) => {
  e.preventDefault();
  code = document.querySelector('#code').value;
  const applied = cartTotal(basket, code).discount > 0;
  document.querySelector('#message').textContent = applied ? `Code ${code.toUpperCase()} applied.` : 'That code is not valid.';
  render();
});

render();
