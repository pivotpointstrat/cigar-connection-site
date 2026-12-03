// Cigar Connection — shop admin. Orders on one tab, the humidor on the other.
import { api, money } from './store.js';

const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const $ = (id) => document.getElementById(id);
const loginPanel = $('login-panel');
const app = $('app');

const NEXT = {
  awaiting_payment: [['paid', 'Mark paid'], ['cancelled', 'Cancel']],
  paid: [['delivering', 'On its way'], ['cancelled', 'Cancel']],
  delivering: [['delivered', 'Delivered']],
  delivered: [],
  cancelled: [],
};

function showLogin(msg) {
  loginPanel.hidden = false;
  app.hidden = true;
  const box = $('login-error');
  if (msg) {
    box.textContent = msg;
    box.hidden = false;
  }
}

function showApp() {
  loginPanel.hidden = true;
  app.hidden = false;
}

// ── orders ──────────────────────────────────────────────────────────────────
function orderRow(o) {
  const when = new Date(o.createdAt);
  const stamp = `${when.getDate()}/${when.getMonth() + 1} ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`;
  const items = o.items
    .map((i) => `${i.qty} × ${esc(i.brand)} ${esc(i.name)} <span class="mono">${esc(i.size || '')} · ${esc(i.optionLabel)}</span> — ${money(i.lineTotal)}`)
    .join('<br />');
  const pin = o.delivery.lat ? `${o.delivery.lat.toFixed(6)}, ${o.delivery.lon.toFixed(6)}` : '';
  return `
  <tr>
    <td>
      <strong>${esc(o.id)}</strong><br />
      <span class="mono">${stamp}</span><br />
      <span class="status-pill" data-s="${esc(o.status)}">${esc(o.status.replace('_', ' '))}</span>
    </td>
    <td>${esc(o.customer.given)} ${esc(o.customer.family)}<br />
      <a href="tel:${esc(o.customer.phone)}">${esc(o.customer.phone)}</a></td>
    <td>${items}<br /><span class="mono">Subtotal ${money(o.subtotal)} · Delivery ${money(o.delivery.fee)} (${o.delivery.km} km) · <b>Total ${money(o.total)}</b></span></td>
    <td>
      ${esc(o.delivery.address)}
      ${o.delivery.landmark ? `<br /><span class="mono">Landmark: ${esc(o.delivery.landmark)}</span>` : ''}
      ${pin ? `<br /><span class="mono" id="pin-${esc(o.id)}">${pin}</span>
               <button class="btn btn--ghost btn--small" data-copy="${pin}">Copy pin</button>
               <br /><span class="mono">Drop this pin in GrabMaps</span>` : '<br /><span class="mono">No pin — use the address</span>'}
      <br /><button class="btn btn--ghost btn--small" data-copy="${esc(o.delivery.address.replace(/"/g, '&quot;'))}">Copy address</button>
    </td>
    <td>
      <div class="admin-actions">
        ${(NEXT[o.status] || []).map(([s, label]) => `<button class="btn btn--small" data-status="${s}" data-id="${esc(o.id)}">${label}</button>`).join('')}
      </div>
    </td>
  </tr>`;
}

async function loadOrders() {
  const view = $('view-orders');
  try {
    const data = await api('admin/orders');
    const orders = data.orders || [];
    document.querySelector('[data-order-count]').textContent = orders.length ? `(${orders.length})` : '';
    $('pay-warning').innerHTML = data.paymentConfigured
      ? ''
      : `<div class="notice notice--warn"><strong>No payment QR is connected.</strong> Orders arrive here and the customer is told
           you will call them. Add the lounge's KHQR before opening the shop.</div>`;
    if (!orders.length) {
      view.innerHTML = `<div class="notice">No orders yet. Place one from the shop to test the whole path.</div>`;
      return;
    }
    view.innerHTML = `
      <p class="hint" style="color:var(--muted);font-size:13px">
        ${Object.entries(data.counts || {}).map(([s, n]) => `${n} ${s.replace('_', ' ')}`).join(' · ')}
      </p>
      <div style="overflow-x:auto">
        <table class="admin-table">
          <thead><tr><th>Order</th><th>Customer</th><th>Cigars</th><th>Deliver to</th><th></th></tr></thead>
          <tbody>${orders.map(orderRow).join('')}</tbody>
        </table>
      </div>`;
  } catch (err) {
    if (err.status === 401) return showLogin();
    view.innerHTML = `<div class="form-error">${esc(err.message)}</div>`;
  }
}

$('view-orders').addEventListener('click', async (e) => {
  const copy = e.target.closest('[data-copy]');
  if (copy) {
    try {
      await navigator.clipboard.writeText(copy.dataset.copy);
      const old = copy.textContent;
      copy.textContent = 'Copied ✓';
      setTimeout(() => (copy.textContent = old), 1200);
    } catch {
      copy.textContent = 'Copy failed — select the text';
    }
    return;
  }
  const btn = e.target.closest('[data-status]');
  if (!btn) return;
  btn.disabled = true;
  try {
    await api('admin/order', { method: 'POST', body: JSON.stringify({ id: btn.dataset.id, status: btn.dataset.status }) });
    await loadOrders();
  } catch (err) {
    alert(err.message);
    btn.disabled = false;
  }
});

// ── humidor ─────────────────────────────────────────────────────────────────
function productRow(p) {
  return `
  <tr>
    <td><span class="mono">${esc(p.brand)}</span><br /><strong>${esc(p.name)}</strong></td>
    <td>${esc(p.size || '')}${p.strength ? `<br /><span class="mono">${esc(p.strength)}</span>` : ''}</td>
    <td>${money(p.price)}${p.box_price ? `<br /><span class="mono">box ${money(p.box_price)}</span>` : ''}</td>
    <td>${p.stock > 0 ? p.stock : '<span class="mono">sold out</span>'}</td>
    <td><button class="btn btn--ghost btn--small" data-edit="${esc(p.id)}">Edit</button></td>
  </tr>`;
}

let catalogue = [];

async function loadCatalogue() {
  const view = $('view-catalogue');
  try {
    const data = await api('products');
    catalogue = data.products || [];
    view.innerHTML = `
      <div class="notice">${catalogue.length} cigars in the humidor.${catalogue.some((p) => p.placeholder)
        ? ' <strong>These are placeholders</strong> — replace them with the lounge\'s real list.'
        : ''}</div>
      <details class="panel" style="margin-bottom:18px">
        <summary style="cursor:pointer;font-weight:600">Add or edit a cigar</summary>
        <form id="product-form" style="margin-top:14px">
          <input type="hidden" id="p-id" />
          <div class="field--row">
            <div class="field"><label for="p-brand">Brand</label><input id="p-brand" required /></div>
            <div class="field"><label for="p-name">Cigar name</label><input id="p-name" required /></div>
          </div>
          <div class="field--row">
            <div class="field"><label for="p-size">Size</label><input id="p-size" placeholder="5 x 50" /></div>
            <div class="field"><label for="p-strength">Strength</label><input id="p-strength" placeholder="Medium" /></div>
          </div>
          <div class="field--row">
            <div class="field"><label for="p-price">Price per cigar ($)</label><input id="p-price" inputmode="decimal" required /></div>
            <div class="field"><label for="p-stock">How many in the humidor</label><input id="p-stock" inputmode="numeric" /></div>
          </div>
          <div class="field--row">
            <div class="field"><label for="p-box">Box size (optional)</label><input id="p-box" inputmode="numeric" placeholder="25" /></div>
            <div class="field"><label for="p-boxprice">Box price ($, optional)</label><input id="p-boxprice" inputmode="decimal" /></div>
          </div>
          <div class="field"><label for="p-image">Photo URL (optional)</label><input id="p-image" placeholder="https://…" /></div>
          <button class="btn" type="submit">Save cigar</button>
        </form>
      </details>
      <div style="overflow-x:auto">
        <table class="admin-table">
          <thead><tr><th>Cigar</th><th>Size</th><th>Price</th><th>Stock</th><th></th></tr></thead>
          <tbody>${catalogue.map(productRow).join('')}</tbody>
        </table>
      </div>`;

    $('product-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const product = {
        id: $('p-id').value || undefined,
        brand: $('p-brand').value,
        name: $('p-name').value,
        size: $('p-size').value,
        strength: $('p-strength').value,
        price: Number($('p-price').value),
        stock: Number($('p-stock').value || 0),
        box_of: $('p-box').value ? Number($('p-box').value) : null,
        box_price: $('p-boxprice').value ? Number($('p-boxprice').value) : null,
        image: $('p-image').value || null,
      };
      try {
        await api('admin/products', { method: 'POST', body: JSON.stringify({ action: 'save', product }) });
        await loadCatalogue();
      } catch (err) {
        alert(err.message);
      }
    });
  } catch (err) {
    if (err.status === 401) return showLogin();
    view.innerHTML = `<div class="form-error">${esc(err.message)}</div>`;
  }
}

$('view-catalogue').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-edit]');
  if (!btn) return;
  const p = catalogue.find((x) => String(x.id) === btn.dataset.edit);
  if (!p) return;
  $('p-id').value = p.id;
  $('p-brand').value = p.brand || '';
  $('p-name').value = p.name || '';
  $('p-size').value = p.size || '';
  $('p-strength').value = p.strength || '';
  $('p-price').value = p.price ?? '';
  $('p-stock').value = p.stock ?? 0;
  $('p-box').value = p.box_of || '';
  $('p-boxprice').value = p.box_price || '';
  $('p-image').value = p.image || '';
  $('product-form').closest('details').open = true;
  $('p-brand').focus();
});

// ── tabs + sign-in ──────────────────────────────────────────────────────────
let tab = 'orders';
function setTab(next) {
  tab = next;
  $('tab-orders').setAttribute('aria-selected', String(next === 'orders'));
  $('tab-catalogue').setAttribute('aria-selected', String(next === 'catalogue'));
  $('view-orders').hidden = next !== 'orders';
  $('view-catalogue').hidden = next !== 'catalogue';
  $('admin-title').textContent = next === 'orders' ? 'Orders' : 'The humidor';
  $('admin-sub').textContent = next === 'orders'
    ? 'Newest first. Mark paid once the money lands, then hand the address and pin to the driver.'
    : 'What the shop sells. Prices here are what customers are charged.';
  if (next === 'orders') loadOrders();
  else loadCatalogue();
}

$('tab-orders').addEventListener('click', () => setTab('orders'));
$('tab-catalogue').addEventListener('click', () => setTab('catalogue'));

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const box = $('login-error');
  box.hidden = true;
  try {
    await api('admin/login', { method: 'POST', body: JSON.stringify({ password: $('password').value }) });
    $('password').value = '';
    showApp();
    setTab('orders');
  } catch (err) {
    box.textContent = err.message;
    box.hidden = false;
  }
});

(async function start() {
  // An existing admin cookie enters straight away; otherwise ask for the password.
  try {
    await api('admin/orders');
    showApp();
    setTab('orders');
  } catch {
    showLogin();
  }
})();
