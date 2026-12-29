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
  paid: [['delivering', 'On its way'], ['refunded', 'Refund'], ['cancelled', 'Cancel']],
  delivering: [['delivered', 'Delivered'], ['refunded', 'Refund']],
  delivered: [['refunded', 'Refund']],
  cancelled: [],
  refunded: [],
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
  const outside = o.fulfilment === 'outside';
  const pin = !pickup && o.delivery.lat ? `${o.delivery.lat.toFixed(6)}, ${o.delivery.lon.toFixed(6)}` : '';
  const search = `${o.id} ${o.customer.given} ${o.customer.family} ${o.customer.phone}`.toLowerCase();
  return `
  <tr data-status="${esc(o.status)}" data-search="${esc(search)}">
    <td>
      <strong>${esc(o.id)}</strong><br />
      <span class="mono">${stamp}</span><br />
      <span class="status-pill" data-s="${esc(o.status)}">${esc(o.status.replace('_', ' '))}</span>${pickup ? ' <span class="tag-low">pick up</span>' : outside ? ' <span class="tag-low">outside Phnom Penh</span>' : ''}${o.receiptEmailed ? ' <span class="tag-low">receipt sent</span>' : ''}${claimNote}
      ${o.note ? `<br /><span class="mono">Note: ${esc(o.note)}</span>` : ''}
      ${o.refund ? `<br /><span class="tag-low">refunded ${hhmm(o.refund.at)}${o.refund.note ? ' · ' + esc(o.refund.note) : ''}</span>` : ''}
    </td>
    <td>${esc(o.customer.given)} ${esc(o.customer.family)}<br />
      <a href="tel:${esc(o.customer.phone)}">${esc(o.customer.phone)}</a>${
        o.customer.telegram
          ? `<br /><a href="https://t.me/${esc(String(o.customer.telegram).replace(/^@/, ''))}" target="_blank" rel="noopener">Telegram ${esc(
              o.customer.telegram
            )}</a>`
          : ''
      }${o.customer.email ? `<br /><a href="mailto:${esc(o.customer.email)}">${esc(o.customer.email)}</a>` : ''}</td>
    <td>${items}<br /><span class="mono">Subtotal ${money(o.subtotal)} · ${pickup ? 'Pick up' : outside ? `Outside Phnom Penh ${o.delivery.fee === 0 ? 'Free' : money(o.delivery.fee)}` : `Delivery ${o.delivery.fee === 0 ? 'Free' : money(o.delivery.fee)} (${o.delivery.km} km)`} · <b>Total ${money(o.total)}</b></span></td>
    <td>
      ${pickup ? '<span class="tag-low">PICK UP AT THE LOUNGE</span><br />' : outside ? '<span class="tag-low">OUTSIDE PHNOM PENH</span><br />' : ''}${esc(o.delivery.address)}
      ${!pickup && o.delivery.landmark ? `<br /><span class="mono">Landmark: ${esc(o.delivery.landmark)}</span>` : ''}
      ${pickup ? '' : pin ? `<br /><span class="mono" id="pin-${esc(o.id)}">${pin}</span>
               <a class="pin-link" href="https://maps.google.com/?q=${o.delivery.lat.toFixed(6)},${o.delivery.lon.toFixed(6)}" target="_blank" rel="noopener">Open in Google Maps</a>
               <br /><button class="btn btn--small" data-grab="${esc(o.id)}">Copy for Grab</button>
               <button class="btn btn--ghost btn--small" data-copy="${pin}">Copy pin</button>` : '<br /><span class="mono">No pin — use the address</span>'}
      <br /><button class="btn btn--ghost btn--small" data-copy="${esc(o.delivery.address)}">Copy address</button>
    </td>
    <td>
      <div class="admin-actions">
        ${(NEXT[o.status] || []).map(([s, label]) => `<button class="btn btn--small" data-status="${s}" data-id="${esc(o.id)}">${label}</button>`).join('')}
      </div>
    </td>
  </tr>`;
}

// The block the lounge pastes into Grab: who, where, the pin as a link.
function grabTextFor(o) {
  const d = o.delivery || {};
  const lines = [`${o.customer.given} ${o.customer.family}`.trim(), o.customer.phone, d.address || ''];
  if (d.landmark) lines.push(`Landmark: ${d.landmark}`);
  if (d.lat != null) lines.push(`Pin: https://maps.google.com/?q=${Number(d.lat).toFixed(6)},${Number(d.lon).toFixed(6)}`);
  if (d.km) lines.push(`${d.km} km from the lounge`);
  if (o.note) lines.push(`Note: ${o.note}`);
  return lines.filter(Boolean).join('\n');
}

let ordersData = { orders: [], counts: {}, paymentConfigured: false };
let orderFilter = { status: '', q: '' };
const ORDER_STATUSES = ['awaiting_payment', 'paid', 'delivering', 'delivered', 'cancelled', 'refunded'];

async function loadOrders() {
  try {
    const data = await api('admin/orders');
    ordersData = {
      orders: data.orders || [],
      counts: data.counts || {},
      paymentConfigured: !!data.paymentConfigured,
    };
    document.querySelector('[data-order-count]').textContent = ordersData.orders.length ? `(${ordersData.orders.length})` : '';
    paintOrders();
  } catch (err) {
    if (err.status === 401) return showLogin();
    $('view-orders').innerHTML = `<div class="form-error">${esc(err.message)}</div>`;
  }
}

function paintOrders() {
  const view = $('view-orders');
  const { orders, counts, paymentConfigured } = ordersData;
  $('pay-warning').innerHTML = paymentConfigured
    ? ''
    : `<div class="notice notice--warn"><strong>No payment QR is connected.</strong> Orders arrive here and the customer is told
         you will call them. Add the lounge's KHQR before opening the shop.</div>`;
  if (!orders.length) {
    view.innerHTML = `<div class="notice">No orders yet. Place one from the shop to test the whole path.</div>`;
    return;
  }
  view.innerHTML = `
    <p class="hint" style="color:var(--muted);font-size:13px">
      ${Object.entries(counts).map(([s, n]) => `${n} ${s.replace('_', ' ')}`).join(' · ')}
    </p>
    <div class="ord-tools">
      <input id="o-search" type="search" placeholder="Search id, name or phone" value="${esc(orderFilter.q)}" aria-label="Search orders" />
      <select id="o-filter" aria-label="Filter orders">
        <option value="">All orders</option>
        ${ORDER_STATUSES.map((s) => `<option value="${s}"${orderFilter.status === s ? ' selected' : ''}>${s.replace('_', ' ')}</option>`).join('')}
      </select>
    </div>
    <div style="overflow-x:auto">
      <table class="admin-table">
        <thead><tr><th>Order</th><th>Customer</th><th>Cigars</th><th>Deliver to</th><th></th></tr></thead>
        <tbody>${orders.map(orderRow).join('')}</tbody>
      </table>
    </div>
    <div class="notice" id="o-empty" hidden>No orders match that search.</div>`;
  applyOrderFilter();
}

// The filter hides rows instead of redrawing the table, so typing in the
// search box never loses the caret.
function applyOrderFilter() {
  const q = orderFilter.q.trim().toLowerCase();
  const rows = [...document.querySelectorAll('#view-orders tbody tr')];
  let shown = 0;
  for (const tr of rows) {
    const okStatus = !orderFilter.status || tr.dataset.status === orderFilter.status;
    const okQ = !q || (tr.dataset.search || '').includes(q);
    tr.hidden = !(okStatus && okQ);
    if (!tr.hidden) shown += 1;
  }
  const empty = document.getElementById('o-empty');
  if (empty) empty.hidden = shown > 0;
}

$('view-orders').addEventListener('input', (e) => {
  if (e.target.id === 'o-search') {
    orderFilter.q = e.target.value;
    applyOrderFilter();
  }
});

$('view-orders').addEventListener('change', (e) => {
  if (e.target.id === 'o-filter') {
    orderFilter.status = e.target.value;
    applyOrderFilter();
  }
});

$('view-orders').addEventListener('click', async (e) => {
  const grab = e.target.closest('[data-grab]');
  if (grab) {
    const o = ordersData.orders.find((x) => x.id === grab.dataset.grab);
    if (o) {
      try {
        await navigator.clipboard.writeText(grabTextFor(o));
        const old = grab.textContent;
        grab.textContent = 'Copied ✓';
        setTimeout(() => (grab.textContent = old), 1200);
      } catch {
        grab.textContent = 'Copy failed — select the text';
      }
    }
    return;
  }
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
  let note;
  if (btn.dataset.status === 'refunded') {
    // A refund is worth a line in the record: what went back and how.
    note = window.prompt('Refund note (optional): what was sent back and how?');
    if (note === null) return;
  }
  btn.disabled = true;
  try {
    await api('admin/order', { method: 'POST', body: JSON.stringify({ id: btn.dataset.id, status: btn.dataset.status, note }) });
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

// ── offers ──────────────────────────────────────────────────────────────────
// The cards under "Current offers". Saving one here puts it on the home page
// and the cigars page straight away; switching it off takes it down.
const off = { all: [] };
let editingOfferId = null;
let offerPhoto = null;
let offerPhotoRemoved = false;

async function loadOffers() {
  try {
    const data = await api('admin/offers');
    off.all = data.offers || [];
    renderOffers();
  } catch (err) {
    if (err.status === 401) return showLogin();
    $('offers-list').innerHTML = `<div class="form-error">${esc(err.message)}</div>`;
  }
}

function offerRow(o) {
  const thumb = o.image
    ? `<img class="admin-thumb" src="${esc(o.image)}" alt="" loading="lazy" />`
    : `<span class="admin-thumb admin-thumb--none" aria-hidden="true">${esc((o.title || '?').slice(0, 2))}</span>`;
  return `
  <tr>
    <td>${thumb}</td>
    <td>
      <strong>${esc(o.title)}</strong>
      ${o.when ? `<br /><span class="mono">${esc(o.when)}</span>` : ''}
      ${o.price ? `<br /><span class="mono">${esc(o.price)}</span>` : ''}
      ${o.active ? '' : '<br /><span class="tag-low">hidden</span>'}
    </td>
    <td>${esc((o.body || '').split('\n')[0] || '')}</td>
    <td><button class="btn btn--ghost btn--small" type="button" data-offer="${esc(o.id)}">Edit</button></td>
  </tr>`;
}

function renderOffers() {
  $('offers-list').innerHTML = off.all.length
    ? `<div style="overflow-x:auto">
         <table class="admin-table">
           <thead><tr><th>Photo</th><th>Offer</th><th>Details</th><th></th></tr></thead>
           <tbody>${off.all.map(offerRow).join('')}</tbody>
         </table>
       </div>`
    : '<div class="notice">No offers yet. An offer saved here shows on the home page and the cigars page.</div>';
}

$('offers-list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-offer]');
  if (b) openOfferForm(b.getAttribute('data-offer'));
});

function paintOfferPhoto(src) {
  const img = $('o-photo-preview');
  if (src) {
    img.src = src;
    img.hidden = false;
    $('o-photo-clear').hidden = false;
  } else {
    img.removeAttribute('src');
    img.hidden = true;
    $('o-photo-clear').hidden = true;
  }
}

function openOfferForm(id) {
  editingOfferId = id || null;
  offerPhoto = null;
  offerPhotoRemoved = false;
  const o = id ? off.all.find((x) => String(x.id) === String(id)) : null;
  $('o-form-title').textContent = o ? 'Edit offer' : 'Add an offer';
  $('o-delete').hidden = !o;
  $('o-id').value = o ? o.id : '';
  $('o-title').value = o ? o.title || '' : '';
  $('o-when').value = o ? o.when || '' : '';
  $('o-price').value = o ? o.price || '' : '';
  $('o-body').value = o ? o.body || '' : '';
  $('o-fine').value = o ? o.fine || '' : '';
  $('o-alt').value = o ? o.alt || '' : '';
  $('o-order').value = o ? o.order ?? 0 : 0;
  $('o-active').checked = o ? o.active !== false : true;
  $('o-photo').value = '';
  paintOfferPhoto(o ? o.image : null);
  $('offer-form').hidden = false;
  $('offer-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('o-title').focus();
}

$('o-add').addEventListener('click', () => openOfferForm(null));
$('o-cancel').addEventListener('click', () => {
  $('offer-form').hidden = true;
  editingOfferId = null;
});

$('o-photo').addEventListener('change', async () => {
  const file = $('o-photo').files && $('o-photo').files[0];
  if (!file) return;
  try {
    offerPhoto = await shrinkImage(file, 1400);
    offerPhotoRemoved = false;
    paintOfferPhoto(offerPhoto);
  } catch {
    alert('That photo could not be read. Try another one.');
  }
});

$('o-photo-clear').addEventListener('click', () => {
  offerPhoto = null;
  offerPhotoRemoved = true;
  $('o-photo').value = '';
  paintOfferPhoto(null);
});

$('o-delete').addEventListener('click', async () => {
  if (!editingOfferId) return;
  if (!confirm('Delete this offer? It comes off the site straight away.')) return;
  try {
    await api('admin/offers', { method: 'POST', body: JSON.stringify({ action: 'delete', id: editingOfferId }) });
    $('offer-form').hidden = true;
    editingOfferId = null;
    await loadOffers();
  } catch (err) {
    alert(err.message);
  }
});

$('offer-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const submit = e.target.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    let image = null;
    if (offerPhoto) {
      const up = await api('admin/upload', { method: 'POST', body: JSON.stringify({ dataUrl: offerPhoto }) });
      image = up.url;
    } else if (offerPhotoRemoved) {
      image = null;
    } else if (editingOfferId) {
      image = (off.all.find((x) => String(x.id) === editingOfferId) || {}).image || null;
    }
    const offer = {
      id: editingOfferId || undefined,
      title: $('o-title').value,
      when: $('o-when').value,
      price: $('o-price').value,
      body: $('o-body').value,
      fine: $('o-fine').value,
      alt: $('o-alt').value,
      order: Number($('o-order').value || 0),
      image,
      active: $('o-active').checked,
    };
    if (!offer.title.trim()) {
      alert('An offer needs a title.');
      return;
    }
    await api('admin/offers', { method: 'POST', body: JSON.stringify({ action: 'save', offer }) });
    $('offer-form').hidden = true;
    editingOfferId = null;
    await loadOffers();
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
  $('tab-offers').setAttribute('aria-selected', String(next === 'offers'));
  $('tab-settings').setAttribute('aria-selected', String(next === 'settings'));
  $('view-orders').hidden = next !== 'orders';
  $('view-catalogue').hidden = next !== 'catalogue';
  $('view-offers').hidden = next !== 'offers';
  $('view-settings').hidden = next !== 'settings';
  $('admin-title').textContent = next === 'orders' ? 'Orders' : next === 'catalogue' ? 'The humidor' : next === 'offers' ? 'Offers' : 'Shop hours';
  $('admin-sub').textContent = next === 'orders'
    ? 'Newest first. Mark paid once the money lands, then hand the address and pin to the driver.'
    : next === 'catalogue'
      ? 'What the shop sells. Add a cigar, set its price, photo and count. The count moves down when an order is marked paid.'
      : next === 'offers'
        ? 'The cards under Current offers on the home page and the cigars page. Save one and it is on the site.'
        : 'Whether the shop takes orders, and the hours it does. Phnom Penh time.';
  if (next === 'orders') loadOrders();
  else if (next === 'catalogue') loadHumidor();
  else if (next === 'offers') loadOffers();
  else loadSettings();
}

// ── shop hours ──────────────────────────────────────────────────────────────
async function loadSettings() {
  try {
    const data = await api('admin/settings');
    const s = data.settings || {};
    const st = data.state || {};
    $('s-paused').checked = !!s.paused;
    $('s-open').value = s.openHour;
    $('s-close').value = s.closeHour;
    $('open-state').innerHTML = st.isOpen
      ? `<div class="notice">Open now. Taking orders until ${s.closeHour >= 24 ? 'midnight' : String(s.closeHour).padStart(2, '0') + ':00'}.</div>`
      : `<div class="notice notice--warn">${esc(st.message || 'Not taking orders right now.')}</div>`;
  } catch (err) {
    if (err.status === 401) return showLogin();
    $('open-state').innerHTML = `<div class="form-error">${esc(err.message)}</div>`;
  }
}

$('s-save').addEventListener('click', async () => {
  try {
    await api('admin/settings', {
      method: 'POST',
      body: JSON.stringify({
        paused: $('s-paused').checked,
        openHour: Number($('s-open').value),
        closeHour: Number($('s-close').value),
      }),
    });
    await loadSettings();
  } catch (err) {
    alert(err.message);
  }
});

$('tab-orders').addEventListener('click', () => setTab('orders'));
$('tab-catalogue').addEventListener('click', () => setTab('catalogue'));
$('tab-offers').addEventListener('click', () => setTab('offers'));
$('tab-settings').addEventListener('click', () => setTab('settings'));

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
