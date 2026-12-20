// Cigar Connection — shop admin. Orders on one tab, the humidor on the other.
//
// The humidor tab is the inventory system: add a cigar, edit it, add its
// description and photo, and move the count up or down by hand. Marking an
// order paid takes its cigars out of the count automatically.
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
const hhmm = (iso) => {
  try {
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  } catch {
    return '';
  }
};

function orderRow(o) {
  const when = new Date(o.createdAt);
  const stamp = `${when.getDate()}/${when.getMonth() + 1} ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`;
  const claim = o.payment && o.payment.claimed;
  const claimNote = claim
    ? `<br /><span class="tag-low">says paid ${hhmm(claim.at)}${claim.reference ? ' · ref ' + esc(claim.reference) : ''}</span>`
    : '';
  const items = o.items
    .map((i) => `${i.qty} × ${esc(i.brand)} ${esc(i.name)} <span class="mono">${esc(i.size || '')} · ${esc(i.optionLabel)}</span> — ${money(i.lineTotal)}`)
    .join('<br />');
  const pickup = o.fulfilment === 'pickup';
  const pin = !pickup && o.delivery.lat ? `${o.delivery.lat.toFixed(6)}, ${o.delivery.lon.toFixed(6)}` : '';
  return `
  <tr>
    <td>
      <strong>${esc(o.id)}</strong><br />
      <span class="mono">${stamp}</span><br />
      <span class="status-pill" data-s="${esc(o.status)}">${esc(o.status.replace('_', ' '))}</span>${pickup ? ' <span class="tag-low">pick up</span>' : ''}${o.receiptEmailed ? ' <span class="tag-low">receipt sent</span>' : ''}${claimNote}
    </td>
    <td>${esc(o.customer.given)} ${esc(o.customer.family)}<br />
      <a href="tel:${esc(o.customer.phone)}">${esc(o.customer.phone)}</a>${
        o.customer.email ? `<br /><a href="mailto:${esc(o.customer.email)}">${esc(o.customer.email)}</a>` : ''
      }</td>
    <td>${items}<br /><span class="mono">Subtotal ${money(o.subtotal)} · ${pickup ? 'Pick up' : `Delivery ${money(o.delivery.fee)} (${o.delivery.km} km)`} · <b>Total ${money(o.total)}</b></span></td>
    <td>
      ${pickup ? '<span class="tag-low">PICK UP AT THE LOUNGE</span><br />' : ''}${esc(o.delivery.address)}
      ${!pickup && o.delivery.landmark ? `<br /><span class="mono">Landmark: ${esc(o.delivery.landmark)}</span>` : ''}
      ${pickup ? '' : pin ? `<br /><span class="mono" id="pin-${esc(o.id)}">${pin}</span>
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
const hum = { all: [], total: 0, placeholders: 0, q: '', filter: '' };
let editingId = null;
let pendingPhoto = null; // a new photo as a data URL, waiting to be uploaded
let photoRemoved = false;

async function loadHumidor() {
  try {
    const data = await api('admin/products');
    hum.all = data.products || [];
    hum.total = data.total || hum.all.length;
    hum.placeholders = data.placeholderCount || 0;
    paintBanner();
    renderHumidor();
  } catch (err) {
    if (err.status === 401) return showLogin();
    $('hum-table').innerHTML = `<div class="form-error">${esc(err.message)}</div>`;
  }
}

function paintBanner() {
  const el = $('hum-banner');
  if (hum.placeholders) {
    el.innerHTML = `
      <div class="notice notice--warn">
        <strong>${hum.placeholders} placeholder cigars are still in the list.</strong>
        They are example data so the shop could be built. Enter the lounge's real cigars, then remove these.
        <div style="margin-top:10px">
          <button class="btn btn--ghost btn--small" id="h-clear-placeholders" type="button">Remove the ${hum.placeholders} placeholders</button>
        </div>
      </div>`;
    return;
  }
  const hidden = hum.all.filter((p) => p.hidden).length;
  el.innerHTML = `<p class="hint" style="color:var(--muted);font-size:13px">${hum.total} cigars in the humidor${hidden ? ` · ${hidden} hidden from the shop` : ''}</p>`;
}

function visibleHumidor() {
  const term = hum.q.trim().toLowerCase();
  return hum.all.filter((p) => {
    const stock = Number(p.stock) || 0;
    if (hum.filter === 'in' && stock <= 0) return false;
    if (hum.filter === 'low' && !(stock > 0 && stock <= 4)) return false;
    if (hum.filter === 'out' && stock > 0) return false;
    if (hum.filter === 'hidden' && !p.hidden) return false;
    if (!term) return true;
    return `${p.brand} ${p.name} ${p.size} ${p.strength} ${p.description || ''}`.toLowerCase().includes(term);
  });
}

function humRow(p) {
  const stock = Number(p.stock) || 0;
  const thumb = p.image
    ? `<img class="admin-thumb" src="${esc(p.image)}" alt="" loading="lazy" />`
    : `<span class="admin-thumb admin-thumb--none" aria-hidden="true">${esc((p.brand || '?').slice(0, 2))}</span>`;
  return `
  <tr>
    <td>${thumb}</td>
    <td>
      <span class="mono">${esc(p.brand)}</span><br /><strong>${esc(p.name)}</strong>
      ${p.description ? `<br /><span class="hum-desc">${esc(p.description)}</span>` : ''}
      ${p.placeholder ? '<br /><span class="tag-low">placeholder</span>' : ''}
      ${p.hidden ? '<br /><span class="tag-low">hidden</span>' : ''}
    </td>
    <td>${p.size ? esc(p.size) + '<br />' : ''}${p.strength ? `<span class="mono">${esc(p.strength)}</span>` : ''}</td>
    <td>${money(p.price)}${p.box_price ? `<br /><span class="mono">box ${money(p.box_price)}</span>` : ''}</td>
    <td>
      <div class="stock-step">
        <button class="btn btn--ghost btn--small" type="button" data-step="-1" data-id="${esc(p.id)}" aria-label="One fewer">−</button>
        <strong class="stock-num">${stock}</strong>
        <button class="btn btn--ghost btn--small" type="button" data-step="1" data-id="${esc(p.id)}" aria-label="One more">+</button>
      </div>
      ${stock <= 0 ? '<span class="tag-low">sold out</span>' : stock <= 4 ? '<span class="tag-low">low</span>' : ''}
    </td>
    <td><button class="btn btn--ghost btn--small" type="button" data-edit="${esc(p.id)}">Edit</button></td>
  </tr>`;
}

function renderHumidor() {
  const list = visibleHumidor();
  $('hum-table').innerHTML = list.length
    ? `<div style="overflow-x:auto">
         <table class="admin-table">
           <thead><tr><th>Photo</th><th>Cigar</th><th>Size</th><th>Price</th><th>In the humidor</th><th></th></tr></thead>
           <tbody>${list.map(humRow).join('')}</tbody>
         </table>
       </div>`
    : `<div class="notice">${hum.all.length ? 'Nothing matches that search.' : 'The humidor is empty. Use “Add a cigar” to start.'}</div>`;
}

$('hum-table').addEventListener('click', async (e) => {
  const step = e.target.closest('[data-step]');
  if (step) {
    step.disabled = true;
    try {
      const res = await api('admin/products', {
        method: 'POST',
        body: JSON.stringify({ action: 'adjust', id: step.dataset.id, delta: Number(step.dataset.step) }),
      });
      const p = hum.all.find((x) => String(x.id) === String(step.dataset.id));
      if (p && res.product) p.stock = res.product.stock;
      renderHumidor();
    } catch (err) {
      alert(err.message);
      step.disabled = false;
    }
    return;
  }
  const edit = e.target.closest('[data-edit]');
  if (edit) openForm(edit.dataset.edit);
});

$('hum-banner').addEventListener('click', async (e) => {
  const btn = e.target.closest('#h-clear-placeholders');
  if (!btn) return;
  if (!confirm('Remove the placeholder cigars? Anything you have added stays.')) return;
  btn.disabled = true;
  try {
    await api('admin/products', { method: 'POST', body: JSON.stringify({ action: 'clear-placeholders' }) });
    await loadHumidor();
  } catch (err) {
    alert(err.message);
    btn.disabled = false;
  }
});

$('h-search').addEventListener('input', () => {
  hum.q = $('h-search').value;
  renderHumidor();
});
$('h-filter').addEventListener('change', () => {
  hum.filter = $('h-filter').value;
  renderHumidor();
});
$('h-add').addEventListener('click', () => openForm(null));

function paintPhoto(src) {
  const img = $('p-photo-preview');
  if (src) {
    img.src = src;
    img.hidden = false;
    $('p-photo-clear').hidden = false;
  } else {
    img.removeAttribute('src');
    img.hidden = true;
    $('p-photo-clear').hidden = true;
  }
}

function openForm(id) {
  editingId = id || null;
  pendingPhoto = null;
  photoRemoved = false;
  const p = id ? hum.all.find((x) => String(x.id) === id) : null;
  $('p-form-title').textContent = p ? 'Edit cigar' : 'Add a cigar';
  $('p-delete').hidden = !p;
  $('p-photo').value = '';
  $('p-id').value = p ? p.id : '';
  $('p-brand').value = p ? p.brand || '' : '';
  $('p-name').value = p ? p.name || '' : '';
  $('p-desc').value = p ? p.description || '' : '';
  $('p-size').value = p ? p.size || '' : '';
  $('p-strength').value = p ? p.strength || '' : '';
  $('p-country').value = p ? p.country || '' : '';
  $('p-price').value = p ? p.price ?? '' : '';
  $('p-stock').value = p ? p.stock ?? 0 : 0;
  $('p-box').value = p ? p.box_of || '' : '';
  $('p-boxprice').value = p ? p.box_price || '' : '';
  $('p-visible').checked = p ? !p.hidden : true;
  paintPhoto(p ? p.image : null);
  $('product-form').hidden = false;
  $('product-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('p-brand').focus();
}

// A phone photo can be 4 MB and 4000 px wide. Shrink it here first so the
// upload is fast and the blob store is not asked to hold a poster.
async function shrinkImage(file, max = 1200) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.82);
}

$('p-photo').addEventListener('change', async () => {
  const file = $('p-photo').files && $('p-photo').files[0];
  if (!file) return;
  try {
    pendingPhoto = await shrinkImage(file);
    photoRemoved = false;
    paintPhoto(pendingPhoto);
  } catch {
    alert('That photo could not be read. Try another one.');
  }
});

$('p-photo-clear').addEventListener('click', () => {
  pendingPhoto = null;
  photoRemoved = true;
  $('p-photo').value = '';
  paintPhoto(null);
});

$('p-cancel').addEventListener('click', () => {
  $('product-form').hidden = true;
  editingId = null;
});

$('p-delete').addEventListener('click', async () => {
  if (!editingId) return;
  if (!confirm('Delete this cigar from the humidor? This cannot be undone.')) return;
  try {
    await api('admin/products', { method: 'POST', body: JSON.stringify({ action: 'delete', id: editingId }) });
    $('product-form').hidden = true;
    editingId = null;
    await loadHumidor();
  } catch (err) {
    alert(err.message);
  }
});

$('product-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const submit = e.target.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    let image = null;
    if (pendingPhoto) {
      const up = await api('admin/upload', { method: 'POST', body: JSON.stringify({ dataUrl: pendingPhoto }) });
      image = up.url;
    } else if (photoRemoved) {
      image = null;
    } else if (editingId) {
      image = (hum.all.find((x) => String(x.id) === editingId) || {}).image || null;
    }

    const product = {
      id: editingId || undefined,
      brand: $('p-brand').value,
      name: $('p-name').value,
      description: $('p-desc').value,
      size: $('p-size').value,
      strength: $('p-strength').value,
      country: $('p-country').value,
      price: Number($('p-price').value),
      stock: Number($('p-stock').value || 0),
      box_of: $('p-box').value ? Number($('p-box').value) : null,
      box_price: $('p-boxprice').value ? Number($('p-boxprice').value) : null,
      image,
      hidden: !$('p-visible').checked,
    };
    if (!product.brand.trim() || !product.name.trim() || !(product.price > 0)) {
      alert('A cigar needs a brand, a name and a price.');
      return;
    }
    await api('admin/products', { method: 'POST', body: JSON.stringify({ action: 'save', product }) });
    $('product-form').hidden = true;
    editingId = null;
    await loadHumidor();
  } catch (err) {
    alert(err.message);
  } finally {
    submit.disabled = false;
  }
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
    : 'What the shop sells. Add a cigar, set its price, photo and count. The count moves down when an order is marked paid.';
  if (next === 'orders') loadOrders();
  else loadHumidor();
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
