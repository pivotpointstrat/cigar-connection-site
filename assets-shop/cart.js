// Cigar Connection — the cart page.
import { api, cartSubtotal, getCart, money, removeLine, setQty } from './store.js';

const panel = document.getElementById('cart-panel');
const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let cfg = { minOrder: 20 };

function render() {
  const cart = getCart();
  if (!cart.length) {
    panel.innerHTML = `
      <div class="cart-empty">
        <p>Your cart is empty.</p>
        <p><a class="btn" href="shop.html">Browse the humidor</a></p>
      </div>`;
    return;
  }
  const subtotal = cartSubtotal(cart);
  const short = Math.max(0, cfg.minOrder - subtotal);
  panel.innerHTML = `
    <ul class="cart-list">
      ${cart
        .map(
          (l) => `
        <li class="cart-line">
          <div>
            <span class="line-brand">${esc(l.brand)}</span>
            <h3>${esc(l.name)}</h3>
            <p class="line-meta">${esc(l.size || '')} · ${esc(l.optionLabel)} · ${money(l.unit)} each</p>
            <div class="qty">
              <button type="button" data-dec="${esc(l.key)}" aria-label="One fewer">−</button>
              <span>${l.qty}</span>
              <button type="button" data-inc="${esc(l.key)}" aria-label="One more">+</button>
              <button type="button" class="btn btn--ghost btn--small" data-del="${esc(l.key)}" style="margin-left:8px">Remove</button>
            </div>
          </div>
          <div class="line-total">${money(l.unit * l.qty)}</div>
        </li>`
        )
        .join('')}
    </ul>
    <div class="cart-totals">
      <div class="row"><span>Subtotal</span><span>${money(subtotal)}</span></div>
      <div class="row"><span>Delivery</span><span>Calculated at checkout — by Grab</span></div>
      <div class="row total"><span>Total so far</span><span>${money(subtotal)}</span></div>
    </div>
    ${
      short > 0
        ? `<div class="notice notice--warn">Minimum order is ${money(cfg.minOrder)} of cigars (delivery not counted). You are ${money(short)} away.</div>`
        : ''
    }
    <p style="margin-top:18px;display:flex;gap:10px;flex-wrap:wrap">
      <a class="btn" href="shop.html" style="flex:1 1 160px">Keep browsing</a>
      <a class="btn ${short > 0 ? 'btn--ghost' : ''}" href="checkout.html" style="flex:2 1 220px"
         ${short > 0 ? 'aria-disabled="true"' : ''}>Continue to checkout</a>
    </p>`;
}

panel.addEventListener('click', (e) => {
  const inc = e.target.closest('[data-inc]');
  const dec = e.target.closest('[data-dec]');
  const del = e.target.closest('[data-del]');
  const cart = getCart();
  if (inc) {
    const line = cart.find((l) => l.key === inc.dataset.inc);
    if (line) setQty(line.key, line.qty + 1);
  } else if (dec) {
    const line = cart.find((l) => l.key === dec.dataset.dec);
    if (line) setQty(line.key, Math.max(1, line.qty - 1));
  } else if (del) {
    removeLine(del.dataset.del);
  } else return;
  render();
});

(async function start() {
  try {
    cfg = await api('config');
  } catch {
    /* the cart still works with the default minimum order */
  }
  render();
})();
