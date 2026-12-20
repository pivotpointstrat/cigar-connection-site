// Cigar Connection — shared shop state.
// The cart lives in the browser (nothing to sign up for, nothing to lose), and
// every price shown on the site is checked against the server before an order
// is placed. This file is the only place the cart is written.

const CART_KEY = 'cc_cart_v1';

export const money = (n) => `$${Number(n || 0).toFixed(2)}`;

export function getCart() {
  try {
    const raw = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((l) => l && l.id) : [];
  } catch {
    return [];
  }
}

function save(cart) {
  localStorage.setItem(CART_KEY, JSON.stringify(cart));
  paintBadge();
  window.dispatchEvent(new CustomEvent('cc:cart', { detail: cart }));
}

export function addToCart(product, option = 'single', qty = 1) {
  const cart = getCart();
  const key = `${product.id}::${option}`;
  const existing = cart.find((l) => l.key === key);
  if (existing) {
    existing.qty = Math.min(20, existing.qty + qty);
  } else {
    cart.push({
      key,
      id: String(product.id),
      brand: product.brand,
      name: product.name,
      size: product.size,
      option,
      optionLabel: option === 'box' ? `Box of ${product.box_of || 25}` : 'Single',
      unit: option === 'box' && product.box_price ? Number(product.box_price) : Number(product.price),
      qty,
    });
  }
  save(cart);
  return cart;
}

export function setQty(key, qty) {
  const cart = getCart();
  const line = cart.find((l) => l.key === key);
  if (!line) return cart;
  line.qty = Math.max(1, Math.min(20, Math.floor(qty) || 1));
  save(cart);
  return cart;
}

export function removeLine(key) {
  const cart = getCart().filter((l) => l.key !== key);
  save(cart);
  return cart;
}

export function clearCart() {
  save([]);
}

// Replace the cart with what the server has just priced: today's prices,
// quantities cut to the stock on hand, gone lines already dropped. The cart page
// calls this after a re-price so the browser never shows an old price.
export function replaceCart(lines) {
  const cart = (Array.isArray(lines) ? lines : []).map((l) => ({
    key: `${l.id}::${l.option}`,
    id: String(l.id),
    brand: l.brand,
    name: l.name,
    size: l.size,
    option: l.option,
    optionLabel: l.optionLabel,
    unit: Number(l.unit),
    qty: Number(l.qty) || 1,
  }));
  save(cart);
  return cart;
}

export function cartSubtotal(cart = getCart()) {
  return Math.round(cart.reduce((s, l) => s + Number(l.unit) * Number(l.qty), 0) * 100) / 100;
}

export function cartCount(cart = getCart()) {
  return cart.reduce((s, l) => s + Number(l.qty), 0);
}

export function paintBadge() {
  const n = cartCount();
  document.querySelectorAll('[data-cart-count]').forEach((el) => {
    el.textContent = String(n);
    el.style.display = n ? '' : 'none';
  });
}

// Small helper so every page talks to the API the same way and shows the same
// message when something is wrong.
export async function api(path, options = {}) {
  const res = await fetch(`/api/${path}`, {
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    ...options,
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = { error: 'The shop did not answer. Please try again.' };
  }
  if (!res.ok) {
    const err = new Error(body?.error || 'Something went wrong.');
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

export function showError(el, message) {
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
}

export function hideError(el) {
  if (!el) return;
  el.hidden = true;
  el.textContent = '';
}

document.addEventListener('DOMContentLoaded', paintBadge);
window.addEventListener('cc:cart', paintBadge);
