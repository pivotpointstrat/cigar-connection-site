// Cigar Connection — the cart page.
//
// The cart in the browser is only a list of choices. What each cigar costs, and
// how many are left, is asked of the server on every visit and every change, so
// this page cannot show a price the checkout will not charge.
import { api, cartSubtotal, getCart, money, removeLine, replaceCart, setQty } from './store.js';

const panel = document.getElementById('cart-panel');
const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let cfg = { minOrder: 25 };
let notes = [];

function render(cart) {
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
  const freeOver = Number(cfg.freeDeliveryOver ?? 99);
  const freeDelivery = subtotal > freeOver;
  panel.innerHTML = `
    ${notes.map((n) => `<div class="notice notice--warn">${esc(n)}</div>`).join('')}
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
      <div class="row"><span>Delivery</span><span>${
        freeDelivery
          ? 'Free on this order'
          : `${money(cfg?.deliveryFee ?? 3)} in Phnom Penh · ${money(cfg?.outsideFee ?? 7)} outside · pick up free`
      }</span></div>
      <div class="row total"><span>Total so far</span><span>${money(subtotal)}</span></div>
    </div>
    ${
      short > 0
        ? `<div class="notice notice--warn">Minimum order is ${money(cfg.minOrder)} of cigars (delivery not counted). You are ${money(short)} away.</div>`
        : !freeDelivery
          ? `<p class="hint">Delivery is free once the cigars come to more than ${money(freeOver)}.</p>`
          : ''
    }
    <p style="margin-top:18px;display:flex;gap:10px;flex-wrap:wrap">
      <a class="btn" href="shop.html" style="flex:1 1 160px">Keep browsing</a>
      <a class="btn ${short > 0 ? 'btn--ghost' : ''}" href="checkout.html" style="flex:2 1 220px"
         ${short > 0 ? 'aria-disabled="true"' : ''}>Continue to checkout</a>
    </p>`;
}

// Ask the server what this cart is worth right now, then redraw from its answer.
async function reprice() {
  const cart = getCart();
  if (!cart.length) {
    notes = [];
    render([]);
    return;
  }
  try {
    const res = await api('cart', {
      method: 'POST',
      body: JSON.stringify({ cart: cart.map((l) => ({ id: l.id, qty: l.qty, option: l.option, name: l.name })) }),
    });
    notes = res.notes || [];
    render(replaceCart(res.lines));
  } catch (err) {
    notes = [err.message || 'We could not check today’s prices just now. Please try again.'];
    render(cart);
  }
}

panel.addEventListener('click', async (e) => {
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
  } else {
    return;
  }
  await reprice();
});

(async function start() {
  try {
    cfg = await api('config');
  } catch {
    /* the cart still works with the default minimum order */
  }
  await reprice();
})();
