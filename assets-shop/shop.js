// Cigar Connection — the shop page: read the humidor, filter it, add to the cart.
import { addToCart, api, money, showError } from './store.js';

const grid = document.getElementById('grid');
const msg = document.getElementById('grid-msg');
const q = document.getElementById('q');
const brandSel = document.getElementById('brand');
const sortSel = document.getElementById('sort');
const countEl = document.getElementById('count');
const notice = document.getElementById('shop-notice');

let products = [];
let cfg = null;

const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const strengthRank = { Mild: 1, 'Mild-Medium': 2, Medium: 3, 'Medium-Full': 4, Full: 5 };

function filtered() {
  const term = q.value.trim().toLowerCase();
  const brand = brandSel.value;
  let list = products.filter((p) => {
    if (brand && p.brand !== brand) return false;
    if (!term) return true;
    return `${p.brand} ${p.name} ${p.vitola} ${p.strength} ${p.country} ${p.description || ''}`.toLowerCase().includes(term);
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
    ? `<img src="${esc(p.image)}" alt="${esc(p.brand)} ${esc(p.name)}" loading="lazy" />`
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
  if (!list.length) {
    grid.innerHTML = '';
    msg.hidden = false;
    msg.textContent = 'Nothing in the humidor matches that. Try a brand name, or clear the search.';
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

[q, brandSel, sortSel].forEach((el) => el.addEventListener('input', render));

(async function start() {
  // The cigars are drawn from a static file that sits next to the page, then
  // corrected from the API. A slow or blocked API must never leave a customer
  // staring at an empty humidor — the worst case is now a list a few minutes
  // out of date, not a blank page.
  let warning = '';
  try {
    const stat = await fetch('assets-shop/catalogue.json', { cache: 'no-cache' }).then((r) => r.json());
    products = stat.products || [];
    drawBrands();
    notice.innerHTML = '<div class="notice">Loading prices…</div>';
    render();
  } catch {
    // fall through to the API below
  }

  try {
    const [p, c] = await Promise.all([api('products'), api('config')]);
    products = p.products || [];
    cfg = c;
    drawBrands();
    paintNotice();
    render();
  } catch (err) {
    if (products.length) {
      // The list is on screen; say plainly that the prices are the saved ones.
      warning = 'Live prices are unreachable from this connection, so this is the saved price list. Add to cart still works — we confirm the price with you before you pay.';
      paintNotice();
      render();
    } else {
      showError(msg, err.message || 'The humidor could not be loaded.');
      msg.hidden = false;
    }
  }

  function drawBrands() {
    const brands = [...new Set(products.map((x) => x.brand))].sort();
    brandSel.innerHTML =
      '<option value="">All brands</option>' +
      brands.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join('');
  }

  function paintNotice() {
    const min = money(cfg?.minOrder ?? 20);
    const parts = [`Minimum order ${min} · delivery by Grab, fee shown at checkout · pay by QR.`];
    if (products.some((x) => x.placeholder)) {
      parts.push(
        '<strong>Placeholder catalogue.</strong> These are example cigars and example prices so the shop can be built and tested. The real humidor list replaces them before the shop opens.'
      );
    }
    if (cfg && cfg.payment && !cfg.payment.configured) {
      parts.push('<strong>Payment QR not connected yet</strong> — an order placed today is recorded and the lounge will call you to arrange payment.');
    }
    if (warning) parts.push(warning);
    notice.innerHTML = `<div class="notice notice--warn">${parts.join('<br />')}</div>`;
  }
})();
