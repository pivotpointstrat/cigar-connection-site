// Cigar Connection — checkout.
//
// The order the code takes matters, and it is deliberate:
//   1. details and address  →  2. the delivery fee is quoted and shown  →
//   3. the order is placed (and written down)  →  4. payment is offered.
// The order is never waiting on a payment step that might fail, and a customer
// who cannot pay still exists in the admin.
import { api, cartSubtotal, clearCart, getCart, money, showError, hideError } from './store.js';

const root = document.getElementById('checkout-root');
const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const state = {
  cfg: null,
  cart: getCart(),
  pin: null,
  quote: null,
  quoteFor: '',
  quoting: false,
  placing: false,
  values: {},
  done: null,
};

function summaryHtml(extra = '') {
  const subtotal = cartSubtotal(state.cart);
  const fee = state.quote ? state.quote.fee : null;
  const total = fee == null ? subtotal : Math.round((subtotal + fee) * 100) / 100;
  return `
    <div class="panel" id="summary-panel">
      <h2>Your order</h2>
      <ul class="summary-items">
        ${state.cart
          .map(
            (l) => `<li><span>${esc(l.qty)} × ${esc(l.brand)} ${esc(l.name)}
              <span class="sub">${esc(l.size || '')} · ${esc(l.optionLabel)}</span></span>
              <span>${money(l.unit * l.qty)}</span></li>`
          )
          .join('')}
      </ul>
      <div class="summary-line"><span>Subtotal</span><span>${money(subtotal)}</span></div>
      <div class="summary-line"><span>Delivery${state.quote ? ` <span class="mono">${state.quote.km} km · ~${state.quote.minutes} min</span>` : ''}</span>
        <span>${fee == null ? 'Told when we know your address' : money(fee)}</span></div>
      <div class="summary-line total"><span>Total</span><span>${money(total)}</span></div>
      ${state.quote ? `<p class="hint" style="font-size:12px;color:var(--muted)">${esc(state.quote.note || '')}</p>` : ''}
      ${extra}
    </div>`;
}

function formHtml() {
  const subtotal = cartSubtotal(state.cart);
  const short = Math.max(0, (state.cfg?.minOrder || 20) - subtotal);
  return `
  <div class="checkout-grid">
    <form class="panel" id="details-form" novalidate>
      <h2>Your details</h2>
      <div id="form-error" class="form-error" hidden></div>

      <div class="field--row">
        <div class="field">
          <label for="given">First name</label>
          <input id="given" name="given" autocomplete="given-name" required />
        </div>
        <div class="field">
          <label for="family">Last name</label>
          <input id="family" name="family" autocomplete="family-name" required />
        </div>
      </div>

      <div class="field">
        <label for="phone">Phone number</label>
        <input id="phone" name="phone" type="tel" inputmode="tel" autocomplete="tel"
               placeholder="+855 …" required />
        <span class="hint">The driver will call this number.</span>
      </div>

      <div class="field">
        <label for="address">Delivery address</label>
        <textarea id="address" name="address" required
          placeholder="e.g. N28, Street 01, Borey Sambath Meanheng 3, Niroth, Chbar Ampov"></textarea>
        <span class="hint">Type it exactly as your delivery app (Grab) shows it — we pass this wording
          and the pin to the driver.</span>
      </div>

      <div class="field">
        <label for="landmark">Landmark (helps the driver)</label>
        <input id="landmark" name="landmark" placeholder="e.g. blue gate, next to Lucky Market, 3rd floor" />
      </div>

      <div class="field">
        <label for="pin">Exact spot (optional)</label>
        <div class="pin-row">
          <button type="button" class="btn btn--ghost" id="use-location">Use my current location</button>
          <span class="pin-value" id="pin-value">No pin yet — the address is enough</span>
        </div>
        <span class="hint">A pin makes the delivery quicker and the fare more exact.</span>
      </div>

      ${
        short > 0
          ? `<div class="notice notice--warn">Minimum order is ${money(state.cfg.minOrder)} of cigars, delivery not counted.
               You are ${money(short)} away — <a href="shop.html">add another cigar</a>.</div>`
          : ''
      }

      <button class="btn btn--wide" type="submit" id="place" ${short > 0 ? 'disabled' : ''}>
        Place order ${state.quote ? '· ' + money(cartSubtotal(state.cart) + state.quote.fee) : ''}
      </button>
      <p class="hint" style="margin-top:10px">Nothing is charged until you scan the QR on the next screen.</p>
    </form>
    ${summaryHtml()}
  </div>`;
}

function paymentHtml() {
  const o = state.done.order;
  const items = o.items
    .map((i) => `<li><span>${esc(i.qty)} × ${esc(i.brand)} ${esc(i.name)} <span class="sub">${esc(i.size || '')} · ${esc(i.optionLabel)}</span></span><span>${money(i.lineTotal)}</span></li>`)
    .join('');
  const configured = state.done.payment?.configured;
  return `
  <div class="checkout-grid">
    <div class="panel">
      <h2>${configured ? 'Pay by QR' : 'Order received'}</h2>
      <div class="pay-amount">
        <span>${configured ? 'Enter this exact amount in your banking app' : 'Amount due'}</span>
        <strong>${money(o.total)}</strong>
      </div>
      ${
        configured
          ? `<div class="qr-box" id="qr-box"></div>
             <p class="hint" style="text-align:center">Scan with the ABA mobile app (or any Bakong app),
                then type the amount shown above.</p>`
          : `<div class="notice notice--warn">
               <strong>Payment is not connected yet.</strong> Your order is recorded and the lounge
               will call you on the number you gave to take payment. Nothing has been charged.
             </div>`
      }
      <p style="margin-top:16px"><a class="btn btn--ghost btn--wide" href="shop.html">Back to the humidor</a></p>
    </div>
    <div class="panel">
      <h2>Order ${esc(o.id)}</h2>
      <ul class="summary-items">${items}</ul>
      <div class="summary-line"><span>Subtotal</span><span>${money(o.subtotal)}</span></div>
      <div class="summary-line"><span>Delivery <span class="mono">${o.delivery.km} km · ~${o.delivery.minutes} min</span></span><span>${money(o.delivery.fee)}</span></div>
      <div class="summary-line total"><span>Total</span><span>${money(o.total)}</span></div>
      <p class="hint" style="margin-top:14px">Keep this number: <b>${esc(o.id)}</b>.
        ${state.done.notified === false ? 'The lounge has not been messaged automatically — please call if you have not heard back shortly.' : 'The lounge has been notified.'}</p>
    </div>
  </div>`;
}

function render() {
  if (state.done) {
    root.innerHTML = paymentHtml();
    if (state.done.payment?.configured) drawQr();
    return;
  }
  if (!state.cart.length) {
    root.innerHTML = `<div class="cart-empty"><p>Your cart is empty.</p>
      <p><a class="btn" href="shop.html">Browse the humidor</a></p></div>`;
    return;
  }
  root.innerHTML = formHtml();
  // restore anything already typed (the page redraws on a quote error)
  Object.entries(state.values || {}).forEach(([id, v]) => {
    const el = document.getElementById(id);
    if (el && !el.value) el.value = v;
  });
  bindForm();
}

async function drawQr() {
  try {
    const { payload } = await api('payment');
    const box = document.getElementById('qr-box');
    // qrcode-generator (vendored, MIT) — typeNumber 0 lets it size itself.
    const qr = window.qrcode(0, 'M');
    qr.addData(payload);
    qr.make();
    box.innerHTML = qr.createImgTag(6, 8);
    const img = box.querySelector('img');
    if (img) {
      img.alt = 'Payment QR code';
      img.style.width = '100%';
      img.style.height = 'auto';
    }
  } catch (err) {
    const box = document.getElementById('qr-box');
    if (box) box.innerHTML = `<p class="hint">The QR could not be drawn: ${esc(err.message)}. Please call the lounge.</p>`;
  }
}

function bindForm() {
  const form = document.getElementById('details-form');
  const address = document.getElementById('address');
  const errEl = document.getElementById('form-error');
  const pinEl = document.getElementById('pin-value');

  document.getElementById('use-location').addEventListener('click', () => {
    if (!navigator.geolocation) {
      pinEl.textContent = 'This phone cannot share a location. The address is enough.';
      return;
    }
    pinEl.textContent = 'Getting your location…';
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        state.pin = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        pinEl.textContent = `Pin at ${state.pin.lat.toFixed(6)}, ${state.pin.lon.toFixed(6)}`;
        quoteFee();
      },
      () => {
        pinEl.textContent = 'Location not shared — the address is enough.';
      },
      { enableHighAccuracy: true, timeout: 12000 }
    );
  });

  // Quote the delivery as soon as we can — on leaving the address field, or when
  // a pin arrives. Debounced so typing does not fire a lookup per letter.
  let timer = null;
  address.addEventListener('blur', () => quoteFee());
  address.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (address.value.trim().length > 10) quoteFee();
    }, 900);
  });

  ['given','family','phone','address','landmark'].forEach((id) => {
    const el = document.getElementById(id);
    el.addEventListener('input', () => { state.values[id] = el.value; });
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideError(errEl);
    const given = document.getElementById('given').value.trim();
    const family = document.getElementById('family').value.trim();
    const phone = document.getElementById('phone').value.trim();
    const addr = address.value.trim();
    const landmark = document.getElementById('landmark').value.trim();
    if (!given || !family) return showError(errEl, 'Please enter your first and last name.');
    if (phone.replace(/\D/g, '').length < 8) return showError(errEl, 'Please enter a phone number we can reach you on.');
    if (addr.length < 6) return showError(errEl, 'Please enter your delivery address.');

    const btn = document.getElementById('place');
    btn.disabled = true;
    btn.textContent = 'Placing your order…';
    try {
      const res = await api('checkout', {
        method: 'POST',
        body: JSON.stringify({
          given,
          family,
          phone,
          address: addr,
          landmark,
          lat: state.pin?.lat,
          lon: state.pin?.lon,
          cart: state.cart.map((l) => ({ id: l.id, qty: l.qty, option: l.option })),
        }),
      });
      state.done = res;
      clearCart();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      render();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = 'Place order';
      showError(errEl, err.message || 'The order could not be placed.');
    }
  });
}

async function quoteFee() {
  const address = document.getElementById('address')?.value.trim() || '';
  const key = `${address}|${state.pin?.lat || ''}|${state.pin?.lon || ''}`;
  if (state.quoting || (state.quote && state.quoteFor === key)) return;
  if (!address && !state.pin) return;
  state.quoting = true;
  try {
    const q = await api('fee', {
      method: 'POST',
      body: JSON.stringify({ address, lat: state.pin?.lat, lon: state.pin?.lon }),
    });
    state.quote = q;
    state.quoteFor = key;
    // Refresh only the numbers. Re-rendering the form here would erase what the
    // customer has already typed — the fee arrives while they are mid-form.
    const panel = document.getElementById('summary-panel');
    if (panel) panel.outerHTML = summaryHtml();
    const btn = document.getElementById('place');
    if (btn) {
      const short = Math.max(0, (state.cfg?.minOrder || 20) - cartSubtotal(state.cart));
      btn.textContent = short > 0 ? 'Place order' : `Place order · ${money(cartSubtotal(state.cart) + q.fee)}`;
    }
  } catch (err) {
    state.quote = null;
    state.quoteFor = '';
    render();
    const errEl = document.getElementById('form-error');
    showError(errEl, err.body?.message || err.message || 'We could not work out the delivery for that address.');
  } finally {
    state.quoting = false;
  }
}

(async function start() {
  try {
    state.cfg = await api('config');
  } catch {
    state.cfg = { minOrder: 20 };
  }
  render();
})();
