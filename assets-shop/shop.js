// Cigar Connection — the shop page: read the humidor, filter it, add to the cart.
import { addToCart, api, money, showError } from './store.js';

const grid = document.getElementById('grid');
const msg = document.getElementById('grid-msg');
const q = document.getElementById('q');
const brandSel = document.getElementById('brand');
const sizeSel = document.getElementById('size');
const strengthSel = document.getElementById('strength');
const priceSel = document.getElementById('price');
const clearBtn = document.getElementById('clear-filters');
const sortSel = document.getElementById('sort');
const countEl = document.getElementById('count');
const notice = document.getElementById('shop-notice');

let products = [];
let cfg = null;

const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const strengthRank = { Mild: 1, 'Mild-Medium': 2, Medium: 3, 'Medium-Full': 4, Full: 5 };

// A size like "5 x 54" sorts by its first number (the length), then the gauge.
function sizeKey(s) {
  const m = String(s || '').match(/(\d+(?:\.\d+)?)\D+(\d+)/);
  return m ? [Number(m[1]), Number(m[2])] : [999, 999];
}

function filtered() {
  const term = q.value.trim().toLowerCase();
  const brand = brandSel.value;
  const size = sizeSel.value;
  const strength = strengthSel.value;
  const priceCap = Number(priceSel.value || 0);
  let list = products.filter((p) => {
    if (brand && p.brand !== brand) return false;
    if (size && p.size !== size) return false;
    if (strength && p.strength !== strength) return false;
    if (priceCap && !(Number(p.price) < priceCap)) return false;
    if (!term) return true;
    return `${p.brand} ${p.name} ${p.vitola} ${p.size} ${p.strength} ${p.country} ${p.description || ''}`.toLowerCase().includes(term);
  });
  const s = sortSel.value;
  if (s === 'price-asc') list.sort((a, b) => a.price - b.price);
  else if (s === 'price-desc') list.sort((a, b) => b.price - a.price);
  else if (s === 'strength') list.sort((a, b) => (strengthRank[a.strength] || 9) - (strengthRank[b.strength] || 9));
  else list.sort((a, b) => a.brand.localeCompare(b.brand) || a.name.localeCompare(b.name));
  return list;
}

function card(p) {
  const soldOut = Number(p.stock) <= 0;
  const low = !soldOut && Number(p.stock) <= 4;
  const monogram = esc((p.brand || '?').slice(0, 2));
  const media = p.image
    ? `<button type="button" class="card-zoom" data-zoom="${esc(p.image)}" data-zoom-alt="${esc(
        `${p.brand} ${p.name}`
      )}" aria-label="See a larger photo of ${esc(p.brand)} ${esc(p.name)}"><img src="${esc(p.image)}" alt="${esc(
        p.brand
      )} ${esc(p.name)}" loading="lazy" /></button>`
    : `<span class="monogram" aria-hidden="true">${monogram}</span>`;
  const boxBtn =
    p.box_price && p.box_of
      ? `<button class="btn btn--ghost btn--small" data-add="${esc(p.id)}" data-option="box" ${soldOut ? 'disabled' : ''}>
           Box of ${esc(p.box_of)} — ${money(p.box_price)}
         </button>`
      : '';
  return `
  <article class="card">
    <div class="card-media">
      ${media}
      ${soldOut ? '<div class="card-sold">Sold out</div>' : ''}
    </div>
    <div class="card-body">
      <span class="card-brand">${esc(p.brand)}</span>
      <h2 class="card-name">${esc(p.name)}</h2>
      <p class="card-meta">${esc(p.size || '')}${p.strength ? ' · ' + esc(p.strength) : ''}${p.country ? ' · ' + esc(p.country) : ''}</p>
      ${p.description ? `<p class="card-desc">${esc(p.description)}</p>` : ''}
      ${low ? `<span class="tag-low">Only ${esc(p.stock)} left</span>` : ''}
      <div class="card-price">
        <span class="now">${money(p.price)}</span>
        <span class="each">per cigar</span>
      </div>
      <div class="card-actions">
        <button class="btn btn--small btn--wide ${soldOut ? 'btn--sold' : ''}"
                data-add="${esc(p.id)}" data-option="single" ${soldOut ? 'disabled' : ''}>
          ${soldOut ? 'Sold out' : 'Add to cart'}
        </button>
      </div>
      ${boxBtn ? `<div class="card-actions">${boxBtn}</div>` : ''}
    </div>
  </article>`;
}

function render() {
  const list = filtered();
  countEl.textContent = `${list.length} cigar${list.length === 1 ? '' : 's'}`;
  grid.innerHTML = list.map(card).join('');
  const filterOn = !!(q.value.trim() || brandSel.value || sizeSel.value || strengthSel.value || priceSel.value);
  if (clearBtn) clearBtn.hidden = !filterOn;
  if (!list.length) {
    grid.innerHTML = '';
    msg.hidden = false;
    msg.textContent = products.length
      ? 'Nothing in the humidor matches those filters. Try a different search, or clear a filter.'
      : 'The humidor is empty right now. Please check back soon.';
  } else {
    msg.hidden = true;
  }
}

// Adding is deliberately unmissable: the button confirms in place, and the cart
// badge in the header goes up. No toast to chase across the screen.
grid.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-add]');
  if (!btn) return;
  const p = products.find((x) => String(x.id) === btn.dataset.add);
  if (!p) return;
  addToCart(p, btn.dataset.option || 'single', 1);
  const original = btn.dataset.label || btn.textContent;
  btn.dataset.label = original;
  btn.textContent = 'Added ✓';
  btn.disabled = true;
  setTimeout(() => {
    btn.textContent = original;
    btn.disabled = false;
  }, 1200);
});

[q, brandSel, sizeSel, strengthSel, priceSel, sortSel].forEach((el) => el.addEventListener('input', render));
if (clearBtn) {
  clearBtn.addEventListener('click', () => {
    q.value = '';
    brandSel.value = '';
    sizeSel.value = '';
    strengthSel.value = '';
    priceSel.value = '';
    render();
    q.focus();
  });
}

// ── the photo lightbox ──────────────────────────────────────────────────────
// The card shows the whole photo. Click it to see it on its own, then click the
// photo to magnify in steps: fit, 2x, 3x, back to fit.
const lb = document.getElementById('lightbox');
const lbImg = document.getElementById('lightbox-img');
const lbStage = document.getElementById('lightbox-stage');
let lbZoom = 0;
let lbOpener = null;

function lbSetZoom(step) {
  lbZoom = step;
  lb.classList.toggle('is-zoomed', lbZoom > 0);
  lbImg.style.width = lbZoom ? `${lbZoom * 100}%` : '';
  if (lbZoom) {
    requestAnimationFrame(() => {
      lbStage.scrollLeft = (lbStage.scrollWidth - lbStage.clientWidth) / 2;
      lbStage.scrollTop = (lbStage.scrollHeight - lbStage.clientHeight) / 2;
    });
  }
}

function lbOpen(src, alt, opener) {
  if (!lb || !lbImg) return;
  lbOpener = opener || null;
  lbImg.src = src;
  lbImg.alt = alt || 'Cigar photo';
  lb.hidden = false;
  document.body.classList.add('lightbox-open');
  lbSetZoom(0);
  const close = document.getElementById('lightbox-close');
  if (close) close.focus();
}

function lbClose() {
  if (!lb || lb.hidden) return;
  lb.hidden = true;
  lbImg.removeAttribute('src');
  document.body.classList.remove('lightbox-open');
  lbSetZoom(0);
  if (lbOpener) lbOpener.focus();
}

if (lb) {
  lb.addEventListener('click', (e) => {
    if (e.target.closest('#lightbox-close')) return lbClose();
    if (e.target === lbImg) return lbSetZoom(lbZoom >= 3 ? 0 : lbZoom === 0 ? 2 : lbZoom + 1);
    if (e.target === lbStage || e.target === lb) lbClose();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !lb.hidden) lbClose();
  });
}

grid.addEventListener('click', (e) => {
  const zoom = e.target.closest('[data-zoom]');
  if (zoom) lbOpen(zoom.dataset.zoom, zoom.dataset.zoomAlt, zoom);
});

(async function start() {
  // The humidor comes from the API and nowhere else: it is the only place the
  // live prices and the live stock are. A copy of the list kept in the page
  // would be a second truth, and a stale one the day the real humidor goes in.
  notice.innerHTML = '<div class="notice">Loading the humidor…</div>';
  try {
    const [p, c] = await Promise.all([api('products'), api('config')]);
    products = p.products || [];
    cfg = c;
    drawBrands();
    paintNotice();
    render();
  } catch (err) {
    notice.innerHTML = '';
    showError(msg, err.message || 'The humidor could not be loaded. Please try again.');
  }

  // Every filter list is drawn from the humidor itself: a size or strength that
  // is not stocked is not offered.
  function drawBrands() {
    const brands = [...new Set(products.map((x) => x.brand).filter(Boolean))].sort();
    brandSel.innerHTML =
      '<option value="">All brands</option>' +
      brands.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join('');
    const sizes = [...new Set(products.map((x) => x.size).filter(Boolean))].sort(
      (a, b) => sizeKey(a)[0] - sizeKey(b)[0] || sizeKey(a)[1] - sizeKey(b)[1] || a.localeCompare(b)
    );
    sizeSel.innerHTML =
      '<option value="">Any size</option>' +
      sizes.map((z) => `<option value="${esc(z)}">${esc(z)}</option>`).join('');
    const strengths = [...new Set(products.map((x) => x.strength).filter(Boolean))].sort(
      (a, b) => (strengthRank[a] || 9) - (strengthRank[b] || 9) || a.localeCompare(b)
    );
    strengthSel.innerHTML =
      '<option value="">Any strength</option>' +
      strengths.map((z) => `<option value="${esc(z)}">${esc(z)}</option>`).join('');
  }

  function paintNotice() {
    const min = money(cfg?.minOrder ?? 25);
    const feeIn = Number(cfg?.deliveryFee ?? 3);
    const feeOut = Number(cfg?.outsideFee ?? 7);
    const km = cfg?.maxKm ?? 15;
    const freeOver = money(cfg?.freeDeliveryOver ?? 99);
    const parts = [
      `Minimum order ${min} · delivery in Phnom Penh ${money(feeIn)} within ${km} km, outside Phnom Penh ${money(feeOut)}, both free on orders over ${freeOver} · pick up at the lounge free · pay by QR.`,
    ];
    if (products.some((x) => x.placeholder)) {
      parts.push(
        '<strong>Placeholder catalogue.</strong> These are example cigars and example prices so the shop can be built and tested. The real humidor list replaces them before the shop opens.'
      );
    }
    if (cfg && cfg.payment && !cfg.payment.configured) {
      parts.push('<strong>Payment QR not connected yet</strong> — an order placed today is recorded and the lounge will call you to arrange payment.');
    }
    notice.innerHTML = `<div class="notice notice--warn">${parts.join('<br />')}</div>`;
  }
})();
