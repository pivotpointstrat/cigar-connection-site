// Cigar Connection — checkout.
//
// The order the code takes matters, and it is deliberate:
//   1. details and address  →  2. the delivery fee is quoted and shown  →
//   3. the order is placed (and written down)  →  4. payment is offered.
// The order is never waiting on a payment step that might fail, and a customer
// who cannot pay still exists in the admin.
//
// After the order is placed the id and phone are kept in sessionStorage, so a
// refresh or a phone call in between does not lose the confirmation screen, and
// the screen follows the order's status on its own.
import { api, cartSubtotal, clearCart, getCart, money, replaceCart, showError, hideError } from './store.js';

const root = document.getElementById('checkout-root');
const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const LAST_ORDER_KEY = 'cc_last_order';

const state = {
  cfg: null,
  cart: getCart(),
  pin: null,
  quote: null,
  quoteFor: '',
  quoting: false,
  placing: false,
  values: {},
  fulfilment: 'delivery', // 'delivery' by Grab, or 'pickup' at the lounge
  notes: [], // what the last re-price changed, said plainly to the customer
  idem: null, // one key per placed order, so a double tap cannot make two
  done: null, // { order, payment: { configured }, notified }
  phone: null, // the number given on the order, needed to read it back
  telegram: null,
  poll: null,
};

const paidStatus = (s) => ['paid', 'delivering', 'delivered'].includes(s);

function rememberOrder(id, phone) {
  try {
    sessionStorage.setItem(LAST_ORDER_KEY, JSON.stringify({ id, phone }));
  } catch {
    /* a browser that blocks sessionStorage still has the screen on page */
  }
}

function recalledOrder() {
  try {
    return JSON.parse(sessionStorage.getItem(LAST_ORDER_KEY) || 'null');
  } catch {
    return null;
  }
}

function summaryHtml(extra = '') {
  const subtotal = cartSubtotal(state.cart);
  const pickup = state.fulfilment === 'pickup';
  const outside = state.fulfilment === 'outside';
  const fee = feeNow();
  const total = fee == null ? subtotal : Math.round((subtotal + fee) * 100) / 100;
  const label = pickup
    ? 'Pick up at the lounge'
    : outside
      ? 'Delivery outside Phnom Penh'
      : `Delivery in Phnom Penh${state.quote ? ` <span class="mono">${state.quote.km} km</span>` : ''}`;
  const value = pickup ? 'Free' : fee === 0 ? 'Free' : money(fee);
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
      <div class="summary-line"><span>${label}</span>
        <span>${value}</span></div>
      <div class="summary-line total"><span>Total</span><span>${money(total)}</span></div>
      ${!pickup && fee === 0 && isFreeDelivery() ? `<p class="hint" style="font-size:12px;color:var(--muted)">Free delivery: your cigars come to more than ${money(freeOver())}.</p>` : ''}
      ${!pickup && !outside && state.quote && fee > 0 ? `<p class="hint" style="font-size:12px;color:var(--muted)">${esc(state.quote.note || '')}</p>` : ''}
      ${extra}
    </div>`;
}

// The two flat delivery prices, and pick up which is free. All three are
// known before the order, so the button can always show the full number.
const feeIn = () => Number(state.cfg?.deliveryFee ?? 3);
const feeOut = () => Number(state.cfg?.outsideFee ?? 7);
const freeOver = () => Number(state.cfg?.freeDeliveryOver ?? 99);
// Delivery is free once the cigars alone pass $99, in Phnom Penh and outside.
const isFreeDelivery = () => cartSubtotal(state.cart) > freeOver();
function feeNow() {
  if (state.fulfilment === 'pickup') return 0;
  if (isFreeDelivery()) return 0;
  if (state.fulfilment === 'outside') return feeOut();
  return feeIn(); // flat, the same for every Phnom Penh address; the quote only checks the 15 km
}

// What the button says: the number the customer is about to agree to.
function placeLabel() {
  const subtotal = cartSubtotal(state.cart);
  const fee = feeNow();
  return fee == null ? 'Place order' : `Place order · ${money(subtotal + fee)}`;
}

// The address block for either delivery: inside Phnom Penh (with a pin, so the
// 15 km can be checked) or outside Phnom Penh (flat fee, no distance).
function addressFields() {
  const outside = state.fulfilment === 'outside';
  return `
      <div class="field">
        <label for="address">${outside ? 'Delivery address (outside Phnom Penh)' : 'Delivery address'}</label>
        <textarea id="address" name="address" required
          placeholder="${outside ? 'e.g. Street 4, Trapeang Kong, Kampong Speu' : 'e.g. N28, Street 01, Borey Sambath Meanheng 3, Niroth, Chbar Ampov'}"></textarea>
        <span class="hint">${
          outside
            ? 'Street, sangkat and province, so the lounge knows where it goes.'
            : 'Type it exactly as your delivery app (Grab) shows it. The lounge sends this wording and the pin to the driver.'
        }</span>
      </div>

      <div class="field">
        <label for="landmark">Landmark (helps the driver)</label>
        <input id="landmark" name="landmark" placeholder="e.g. blue gate, next to Lucky Market, 3rd floor" />
      </div>

      ${
        outside
          ? `<div class="notice" id="outside-note">Flat ${money(feeOut())} shipping outside Phnom Penh. The lounge will call you to confirm how it is sent.</div>`
          : `<div class="field">
        <span class="field-label">Exact spot (optional)</span>
        <div id="pin-box">${pinBoxHtml()}</div>
      </div>`
      }`;
}

// The pin and what Grab needs. A pin on its own is two numbers, so its street
// (looked up by the server), a maps link and a copy button sit beside it.
function pinBoxHtml() {
  const useBtn = '<button type="button" class="btn btn--ghost" id="use-location">Use my current location</button>';
  const pin = state.pin;
  if (!pin) {
    return `<div class="pin-row">${useBtn}<span class="pin-value" id="pin-value">No pin yet — the address is enough</span></div>
      <span class="hint">Use your current location to drop a pin. A pin plus the street name is what a Grab driver needs.</span>`;
  }
  const lat = pin.lat.toFixed(6);
  const lon = pin.lon.toFixed(6);
  const map = `https://maps.google.com/?q=${lat},${lon}`;
  const q = state.quote && state.quote.ok ? state.quote : null;
  const km = q && q.km != null ? ` · ${q.km} km from the lounge` : '';
  const near = q && q.pinAddress ? `<span class="pin-near" id="pin-near">Nearest address: ${esc(q.pinAddress)}</span>` : '';
  return `<div class="pin-row">${useBtn}<span class="pin-value" id="pin-value">Pin at ${lat}, ${lon}${km}</span></div>
    ${near}
    <div class="pin-tools">
      <a class="pin-link" href="${map}" target="_blank" rel="noopener">Open the pin in Google Maps</a>
      <button type="button" class="btn btn--ghost btn--small" id="copy-grab">Copy for Grab</button>
    </div>
    <span class="hint">Copy for Grab gives the driver name, phone, address, landmark and the pin link.</span>`;
}

function refreshPinBox() {
  const box = document.getElementById('pin-box');
  if (box) box.innerHTML = pinBoxHtml();
}

// The block a driver needs, ready to paste into the Grab note or the chat.
function grabBlock() {
  const v = (id) => (document.getElementById(id)?.value || '').trim();
  const pin = state.pin;
  const name = `${v('given')} ${v('family')}`.trim();
  const address = v('address') || (state.quote && state.quote.pinAddress) || '';
  return [
    name,
    v('phone'),
    address,
    v('landmark') ? `Landmark: ${v('landmark')}` : '',
    pin ? `Pin: https://maps.google.com/?q=${pin.lat.toFixed(6)},${pin.lon.toFixed(6)}` : '',
    state.quote && state.quote.ok && state.quote.km != null ? `${state.quote.km} km from Cigar Connection` : '',
    v('note') ? `Note: ${v('note')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function useLocation() {
  const pinEl = document.getElementById('pin-value');
  if (!navigator.geolocation) {
    if (pinEl) pinEl.textContent = 'This phone cannot share a location. The address is enough.';
    return;
  }
  if (pinEl) pinEl.textContent = 'Getting your location…';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.pin = { lat: pos.coords.latitude, lon: pos.coords.longitude };
      refreshPinBox();
      quoteFee();
    },
    () => {
      const el = document.getElementById('pin-value');
      if (el) el.textContent = 'Location not shared — the address is enough.';
    },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
  );
}

async function copyGrab(btn) {
  try {
    await navigator.clipboard.writeText(grabBlock());
    const old = btn.textContent;
    btn.textContent = 'Copied ✓';
    setTimeout(() => {
      btn.textContent = old;
    }, 1500);
  } catch {
    btn.textContent = 'Copy failed — select the text';
  }
}

function formHtml() {
  const subtotal = cartSubtotal(state.cart);
  const short = Math.max(0, (state.cfg?.minOrder || 25) - subtotal);
  const freeDelivery = subtotal > freeOver();
  const pickup = state.fulfilment === 'pickup';
  const delivery = state.fulfilment === 'delivery';
  const outside = state.fulfilment === 'outside';
  return `
  <div class="checkout-grid">
    <form class="panel" id="details-form" novalidate>
      <h2>Your details</h2>
      <div id="form-error" class="form-error" hidden></div>
      ${(state.notes || []).map((n) => `<div class="notice notice--warn">${esc(n)}</div>`).join('')}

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
               placeholder="012 345 678" required />
        <span class="hint">Any way you write it: 012 345 678, 12 345 678 or +855 12 345 678. The driver will call it, and it is how you read this order back.</span>
      </div>

      <div class="field">
        <label for="telegram">Telegram ID (optional)</label>
        <input id="telegram" name="telegram" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="@yourname" />
        <span class="hint">So the lounge can message you on Telegram about this order.</span>
      </div>

      <div class="field">
        <label for="note">Note for the lounge (optional)</label>
        <textarea id="note" name="note" maxlength="300" rows="2" placeholder="e.g. call when you are at the gate, leave with the guard, a gift, cutter and lighter please"></textarea>
      </div>

      <div class="field">
        <label>Delivery or pickup</label>
        <div class="fulfil-row">
          <button type="button" class="fulfil-btn ${delivery ? 'is-on' : ''}" data-fulfil="delivery" aria-pressed="${delivery}">In Phnom Penh · ${freeDelivery ? 'Free' : money(feeIn())}</button>
          <button type="button" class="fulfil-btn ${outside ? 'is-on' : ''}" data-fulfil="outside" aria-pressed="${outside}">Outside Phnom Penh · ${freeDelivery ? 'Free' : money(feeOut())}</button>
          <button type="button" class="fulfil-btn ${pickup ? 'is-on' : ''}" data-fulfil="pickup" aria-pressed="${pickup}">Pick up · Free</button>
        </div>
        <span class="hint">${freeDelivery ? `Delivery is free on this order: the cigars come to more than ${money(freeOver())}.` : `Delivery in Phnom Penh is a flat ${money(feeIn())} up to ${state.cfg?.maxKm || 15} km. Outside Phnom Penh it is a flat ${money(feeOut())}. Pick up at the lounge is free. Free delivery on orders over ${money(freeOver())}.`}</span>
      </div>

      ${
        pickup
          ? `<div class="notice" id="pickup-note">
              <strong>Pick up at the lounge:</strong> ${esc(state.cfg?.pickup?.label || 'Cigar Connection, upstairs at Paparazzi, Riverside')}
              <br /><span class="hint">We will call you on the number above when the order is packed.</span>
            </div>`
          : addressFields()
      }

      ${
        short > 0
          ? `<div class="notice notice--warn">Minimum order is ${money(state.cfg.minOrder)} of cigars, delivery not counted.
               You are ${money(short)} away — <a href="shop.html">add another cigar</a>.</div>`
          : ''
      }

      <div class="field field--check">
        <label for="age">I confirm I am 18 or older</label>
        <input id="age" name="age" type="checkbox" required />
      </div>

      <button class="btn btn--wide" type="submit" id="place" ${short > 0 ? 'disabled' : ''}>
        ${placeLabel()}
      </button>
      <p class="hint" style="margin-top:10px">Nothing is charged until you scan the QR on the next screen.</p>
      <p class="hint" style="margin-top:6px">By placing this order you agree to the <a href="legal.html#terms">terms of sale</a>, <a href="legal.html#delivery">delivery and returns</a> and <a href="legal.html#privacy">privacy policy</a>.</p>
    </form>
    ${summaryHtml()}
  </div>`;
}

// The delivery line for a placed order: pick up, outside Phnom Penh, or in the city.
function fulfilLine(o) {
  if (o.fulfilment === 'pickup') return '<span>Pick up at the lounge</span><span>Free</span>';
  const fee = o.delivery.fee === 0 ? 'Free' : money(o.delivery.fee);
  if (o.fulfilment === 'outside') return `<span>Delivery outside Phnom Penh</span><span>${fee}</span>`;
  return `<span>Delivery in Phnom Penh${o.delivery.km ? ` <span class="mono">${o.delivery.km} km</span>` : ''}</span><span>${fee}</span>`;
}

function statusBanner(o) {
  switch (o.status) {
    case 'paid':
      return o.fulfilment === 'pickup'
        ? `<div class="notice" id="status-banner">✅ <strong>Payment received.</strong> The lounge is packing your order and will call you when it is ready to collect.</div>`
        : `<div class="notice" id="status-banner">✅ <strong>Payment received.</strong> The lounge is packing your order now.</div>`;
    case 'delivering':
      return `<div class="notice" id="status-banner">🛵 <strong>On its way.</strong> The driver will call the number you gave.</div>`;
    case 'delivered':
      return `<div class="notice" id="status-banner">✅ <strong>Delivered.</strong> Thank you for smoking with us.</div>`;
    case 'refunded':
      return `<div class="notice" id="status-banner">↩️ <strong>Refunded.</strong> The lounge has sent your money back. Call them if it has not arrived in a few days.</div>`;
    case 'cancelled':
      return `<div class="notice notice--warn" id="status-banner"><strong>This order was cancelled.</strong> Please call the lounge if that is a surprise.</div>`;
    default:
      return '';
  }
}

function paymentHtml() {
  const o = state.done.order;
  const items = o.items
    .map((i) => `<li><span>${esc(i.qty)} × ${esc(i.brand)} ${esc(i.name)} <span class="sub">${esc(i.size || '')} · ${esc(i.optionLabel)}</span></span><span>${money(i.lineTotal)}</span></li>`)
    .join('');
  const configured = !!(state.done.payment && state.done.payment.configured);
  const paid = paidStatus(o.status);
  const claimed = o.payment && o.payment.claimed;
  const payee = (state.cfg && state.cfg.payment && state.cfg.payment.payee) || 'Cigar Connection';
  const payCur = (state.cfg && state.cfg.payment && state.cfg.payment.currency) || 'USD';
  const khrRate = Number((state.cfg && state.cfg.payment && state.cfg.payment.khrRate) || 4000);
  const accountName = (state.cfg && state.cfg.payment && state.cfg.payment.accountName) || '';
  // A QR can carry its own currency: a riel QR cannot be paid in dollars, so
  // the amount to type is the riel one. The dollar total is still shown.
  const riel = Math.round(o.total * khrRate);
  const rielText = riel.toLocaleString('en-US');
  const typeAmount = payCur === 'KHR' ? `${rielText} riel` : money(o.total);

  let payBlock = '';
  if (!paid && o.status !== 'cancelled') {
    if (configured) {
      const live = !(state.cfg && state.cfg.payment && state.cfg.payment.live === false);
      payBlock = `
        ${
          live
            ? ''
            : `<div class="notice notice--warn" id="placeholder-note"><strong>Placeholder QR.</strong>
                 This is a test code, not a live payment code yet. Do not send money.</div>`
        }
        <div class="pay-amount">
          <span>${payCur === 'KHR' ? 'Enter this exact amount in your banking app, in riel' : 'Enter this exact amount in your banking app'}</span>
          <strong>${payCur === 'KHR' ? `${rielText}៛` : money(o.total)}</strong>
          ${
            payCur === 'KHR'
              ? `<span class="sub">${money(o.total)} at ${khrRate.toLocaleString('en-US')} riel to the dollar</span>`
              : ''
          }
        </div>
        <div class="qr-box" id="qr-box"></div>
        <p class="hint" style="text-align:center">Scan with the ABA mobile app (or any Bakong app), pay
          <b>${esc(payee)}</b>, then type the amount ${typeAmount}.</p>
        ${
          accountName && accountName.toUpperCase() !== 'CIGAR CONNECTION'
            ? `<p class="hint" style="text-align:center">The account is in the name of <b>${esc(accountName)}</b>, the bar the lounge is in. That is the name you will see in your banking app.</p>`
            : ''
        }
        ${
          claimed
            ? `<div class="notice" id="paid-notice">
                 <strong>Thank you.</strong> We have your note${claimed.reference ? ` (ref ${esc(claimed.reference)})` : ''}.
                 The lounge is checking the transfer; this page updates on its own.
               </div>`
            : `<form id="paid-form" class="pay-confirm">
                 <label for="ref">Transfer reference (optional)</label>
                 <input id="ref" name="ref" maxlength="60" placeholder="e.g. the last digits of the transfer" />
                 <button class="btn btn--wide" type="submit" id="paid-btn">I have paid</button>
                 <p class="hint">Tapping this does not charge you. The lounge checks the transfer and marks the order paid.</p>
               </form>`
        }
      `;
    } else {
      payBlock = `<div class="notice notice--warn">
          <strong>Payment is not connected yet.</strong> Your order is recorded and the lounge
          will call you on the number you gave to take payment. Nothing has been charged.
        </div>`;
    }
  }

  return `
  <div class="checkout-grid">
    <div class="panel">
      <h2>${paid ? 'Paid' : configured ? 'Pay by QR' : 'Order received'}</h2>
      ${statusBanner(o)}
      ${payBlock}
      <p style="margin-top:16px"><a class="btn btn--ghost btn--wide" href="shop.html">Back to the humidor</a></p>
    </div>
    <div class="panel">
      <h2>Order ${esc(o.id)}</h2>
      <ul class="summary-items">${items}</ul>
      <div class="summary-line"><span>Subtotal</span><span>${money(o.subtotal)}</span></div>
      <div class="summary-line">${fulfilLine(o)}</div>
      <div class="summary-line total"><span>Total</span><span>${money(o.total)}</span></div>
      <p class="hint" style="margin-top:14px">Keep this number: <b>${esc(o.id)}</b>.
        ${state.done.notified === false ? 'The lounge has not been messaged automatically — please call if you have not heard back shortly.' : 'The lounge has been notified.'}</p>
      ${receiptLine(o)}
    </div>
  </div>`;
}

// Says where the lounge will reach the customer, when a Telegram ID was given.
function receiptLine(o) {
  const raw = ((o.customer && o.customer.telegram) || state.telegram || '').trim();
  if (!raw) return '';
  const tg = raw.startsWith('@') ? raw : `@${raw}`;
  return `<p class="hint">Your Telegram: <b>${esc(tg)}</b>. The lounge will message you there about this order.</p>`;
}

function render() {
  if (state.done) {
    root.innerHTML = paymentHtml();
    if (document.getElementById('qr-box')) drawQr();
    const paidForm = document.getElementById('paid-form');
    if (paidForm) bindPaidForm(paidForm);
    return;
  }
  if (!state.cart.length) {
    root.innerHTML = `<div class="cart-empty"><p>Your cart is empty.</p>
      <p><a class="btn" href="shop.html">Browse the humidor</a></p></div>${lookupHtml()}`;
    bindLookup();
    return;
  }
  // The lounge can pause the shop, and the shop keeps hours. Say so plainly
  // rather than letting the customer fill in a form the server will refuse.
  if (state.cfg && state.cfg.open && state.cfg.open.isOpen === false) {
    root.innerHTML = `
      <div class="panel" id="closed-panel">
        <h2>The shop is not taking orders right now</h2>
        <div class="notice notice--warn">${esc(state.cfg.open.message || 'Please come back a little later.')}</div>
        <p class="hint">${state.cfg.open.paused ? 'The lounge has paused online orders.' : `Opening hours: ${esc(state.cfg.open.hours)} Phnom Penh time.`}</p>
        <p style="margin-top:16px"><a class="btn btn--ghost" href="shop.html">Back to the humidor</a></p>
      </div>${lookupHtml()}`;
    bindLookup();
    return;
  }
  root.innerHTML = formHtml();
  // restore anything already typed (the page redraws on a quote error)
  Object.entries(state.values || {}).forEach(([id, v]) => {
    const el = document.getElementById(id);
    if (el && !el.value) el.value = v;
  });
  if (state.values.age) {
    const age = document.getElementById('age');
    if (age) age.checked = true;
  }
  bindForm();
}

async function drawQr() {
  try {
    const { payload } = await api('payment');
    const box = document.getElementById('qr-box');
    if (!box) return;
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

function bindPaidForm(form) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('paid-btn');
    const refEl = document.getElementById('ref');
    btn.disabled = true;
    btn.textContent = 'Telling the lounge…';
    try {
      const res = await api('order/paid', {
        method: 'POST',
        body: JSON.stringify({
          id: state.done.order.id,
          phone: state.phone,
          reference: refEl ? refEl.value : '',
        }),
      });
      state.done.order = res.order;
      render();
    } catch (err) {
      alert(err.message);
      btn.disabled = false;
      btn.textContent = 'I have paid';
    }
  });
}

// ── following the order ─────────────────────────────────────────────────────
function orderSignature(o) {
  return JSON.stringify([o.status, o.payment && o.payment.claimed]);
}

async function refreshOrder() {
  if (!state.done || !state.phone) return;
  const id = state.done.order.id;
  try {
    const res = await api(`order?id=${encodeURIComponent(id)}&phone=${encodeURIComponent(state.phone)}`);
    const changed = orderSignature(res.order) !== orderSignature(state.done.order);
    state.done.order = res.order;
    if (!state.done.payment) state.done.payment = { configured: res.order.payment.configured };
    if (changed) render();
    if (['delivered', 'cancelled', 'refunded'].includes(res.order.status)) stopPolling();
  } catch {
    /* a missed poll is harmless; the next one tries again */
  }
}

function startPolling() {
  stopPolling();
  state.poll = setInterval(refreshOrder, 12000);
}

function stopPolling() {
  if (state.poll) clearInterval(state.poll);
  state.poll = null;
}

function bindForm() {
  const form = document.getElementById('details-form');
  const address = document.getElementById('address');
  const errEl = document.getElementById('form-error');
  const ageEl = document.getElementById('age');

  // Delivery or pickup: the form is redrawn from state, so what was typed stays.
  document.querySelectorAll('[data-fulfil]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = ['delivery', 'outside', 'pickup'].includes(btn.dataset.fulfil) ? btn.dataset.fulfil : 'delivery';
      if (next === state.fulfilment) return;
      state.fulfilment = next;
      render();
    });
  });

  // The pin box is redrawn after a lookup, so its buttons are handled from the
  // form rather than bound to the elements themselves.
  form.addEventListener('click', (e) => {
    if (e.target.closest('#use-location')) return useLocation();
    const grab = e.target.closest('#copy-grab');
    if (grab) copyGrab(grab);
  });

  // Quote the delivery as soon as we can — on leaving the address field, or when
  // a pin arrives. Debounced so typing does not fire a lookup per letter.
  let timer = null;
  if (address) {
    address.addEventListener('blur', () => quoteFee());
    address.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (address.value.trim().length > 10) quoteFee();
      }, 900);
    });
  }

  ['given','family','phone','telegram','address','landmark','note'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', () => { state.values[id] = el.value; });
  });
  ageEl.addEventListener('change', () => { state.values.age = ageEl.checked; });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideError(errEl);
    if (state.placing) return;
    const given = document.getElementById('given').value.trim();
    const family = document.getElementById('family').value.trim();
    const phone = document.getElementById('phone').value.trim();
    const telegramRaw = (document.getElementById('telegram')?.value || '').trim();
    const note = (document.getElementById('note')?.value || '').trim();
    const pickup = state.fulfilment === 'pickup';
    const addr = address ? address.value.trim() : '';
    const landmarkEl = document.getElementById('landmark');
    const landmark = landmarkEl ? landmarkEl.value.trim() : '';
    if (!given || !family) return showError(errEl, 'Please enter your first and last name.');
    if (phone.replace(/\D/g, '').length < 8) return showError(errEl, 'Please enter a phone number we can reach you on.');
    if (telegramRaw && !/^(@|(https?:\/\/)?(www\.)?(t\.me|telegram\.me)\/)?[A-Za-z0-9_]{3,32}$/i.test(telegramRaw))
      return showError(errEl, 'That Telegram ID does not look right. Use your username, like @yourname.');
    if (!pickup && addr.length < 6) return showError(errEl, 'Please enter your delivery address.');
    if (!ageEl.checked) return showError(errEl, 'Please confirm you are 18 or older.');

    const btn = document.getElementById('place');
    state.placing = true;
    // One key per placed order: a double tap sends the same key twice and the
    // server answers with the first order rather than making a second.
    state.idem = state.idem || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    btn.disabled = true;
    btn.textContent = 'Placing your order…';
    // The number on the button. If a price or the delivery fee moved since the
    // page loaded the server says so instead of charging a total never shown.
    const dueNow = feeNow();
    const expectedTotal = dueNow == null ? null : Math.round((cartSubtotal(state.cart) + dueNow) * 100) / 100;
    try {
      const res = await api('checkout', {
        method: 'POST',
        body: JSON.stringify({
          given,
          family,
          phone,
          telegram: telegramRaw,
          note,
          idemKey: state.idem,
          fulfilment: state.fulfilment,
          address: addr,
          landmark,
          lat: state.fulfilment === 'delivery' ? state.pin?.lat : undefined,
          lon: state.fulfilment === 'delivery' ? state.pin?.lon : undefined,
          ageConfirmed: true,
          expectedTotal,
          cart: state.cart.map((l) => ({ id: l.id, qty: l.qty, option: l.option })),
        }),
      });
      state.placing = false;
      state.idem = null;
      state.done = res;
      state.phone = phone;
      state.telegram = telegramRaw || null;
      rememberOrder(res.order.id, phone);
      clearCart();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      render();
      startPolling();
    } catch (err) {
      state.placing = false;
      btn.disabled = false;
      btn.textContent = placeLabel();
      if (err.status === 409 && err.body && err.body.total != null) {
        // A price or the delivery fee moved while the page was open. Redraw the
        // cart at today's prices and let the customer look again before paying.
        state.idem = null;
        try {
          const refreshed = await api('cart', {
            method: 'POST',
            body: JSON.stringify({ cart: state.cart.map((l) => ({ id: l.id, qty: l.qty, option: l.option })) }),
          });
          state.cart = replaceCart(refreshed.lines);
          state.notes = refreshed.notes || [];
        } catch {
          /* the message still tells them the total changed */
        }
        render();
        showError(document.getElementById('form-error'), err.message);
        return;
      }
      showError(errEl, err.message || 'The order could not be placed.');
    }
  });
}

// The order number and the phone number are enough to come back to an order
// after the tab was closed: sessionStorage does not survive that.
function lookupHtml() {
  return `
    <div class="panel" id="lookup-panel">
      <h2>Already ordered?</h2>
      <p class="hint">Put in the order number and the phone number you gave us, and your order comes back.</p>
      <form id="lookup-form" novalidate>
        <div class="field">
          <label for="lookup-id">Order number</label>
          <input id="lookup-id" name="lookup-id" autocomplete="off" placeholder="CC-20261221-AB12" />
        </div>
        <div class="field">
          <label for="lookup-phone">Phone number</label>
          <input id="lookup-phone" name="lookup-phone" type="tel" inputmode="tel" placeholder="012 345 678" />
        </div>
        <button class="btn" type="submit">Find my order</button>
        <div class="form-error" id="lookup-error" hidden></div>
      </form>
    </div>`;
}

function bindLookup() {
  const form = document.getElementById('lookup-form');
  if (!form) return;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('lookup-error');
    hideError(errEl);
    const id = document.getElementById('lookup-id').value.trim();
    const phone = document.getElementById('lookup-phone').value.trim();
    if (!id || phone.replace(/\D/g, '').length < 8) {
      return showError(errEl, 'Enter the order number and the phone number on the order.');
    }
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const res = await api(`order?id=${encodeURIComponent(id)}&phone=${encodeURIComponent(phone)}`);
      state.done = { order: res.order, payment: res.order.payment };
      state.phone = phone;
      rememberOrder(res.order.id, phone);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      render();
      startPolling();
    } catch (err) {
      btn.disabled = false;
      showError(errEl, err.message || 'That order was not found.');
    }
  });
}

async function quoteFee() {
  if (state.fulfilment !== 'delivery') return; // pick up and outside Phnom Penh are flat, nothing to look up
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
    if (state.pin) {
      // The pin now knows its street: put it in the address box when the
      // customer has not typed one, and redraw the pin line with the distance.
      const field = document.getElementById('address');
      if (field && !field.value.trim() && q.pinAddress) field.value = q.pinAddress;
      refreshPinBox();
    }
    // Refresh only the numbers. Re-rendering the form here would erase what the
    // customer has already typed — the fee arrives while they are mid-form.
    const panel = document.getElementById('summary-panel');
    if (panel) panel.outerHTML = summaryHtml();
    const btn = document.getElementById('place');
    if (btn) {
      const short = Math.max(0, (state.cfg?.minOrder || 25) - cartSubtotal(state.cart));
      btn.textContent = short > 0 ? 'Place order' : placeLabel();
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
    state.cfg = { minOrder: 25 };
  }

  // Prices and stock come from the server before the form is drawn: a price
  // changed in the admin since the cigar was added shows up here, before the
  // order, not after it.
  if (state.cart.length) {
    try {
      const res = await api('cart', {
        method: 'POST',
        body: JSON.stringify({ cart: state.cart.map((l) => ({ id: l.id, qty: l.qty, option: l.option, name: l.name })) }),
      });
      state.cart = replaceCart(res.lines);
      state.notes = res.notes || [];
    } catch {
      /* keep the cart as it is — the server prices it again when the order is placed */
    }
  }
  // A refreshed or reopened tab with an empty cart: if there is an order from
  // this session, bring its confirmation screen back.
  const last = recalledOrder();
  if (!state.cart.length && last && last.id && last.phone) {
    try {
      const res = await api(`order?id=${encodeURIComponent(last.id)}&phone=${encodeURIComponent(last.phone)}`);
      state.done = { order: res.order, payment: { configured: res.order.payment.configured } };
      state.phone = last.phone;
      render();
      if (!['delivered', 'cancelled', 'refunded'].includes(res.order.status)) startPolling();
      return;
    } catch {
      /* the order is gone or the phone no longer matches: show the normal page */
    }
  }
  render();
})();
