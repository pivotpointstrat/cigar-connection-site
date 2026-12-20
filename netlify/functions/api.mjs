// Cigar Connection — shop API.
//
// One function serves everything the shop needs: the catalogue, the delivery
// fee, placing an order, and the admin. Keeping it together means the price a
// customer sees, the price they are charged and the price in the admin are all
// computed by the same code.
//
// Rules this file holds to:
//  · The browser never dictates a price. Every line is re-priced here from the
//    catalogue, so a tampered cart cannot buy a $28 cigar for $1.
//  · No order is ever lost. An order is written down BEFORE payment is offered,
//    so a customer who cannot pay still appears in the admin.
//  · An unconfigured payment shows an honest notice, never a borrowed or invented
//    QR code. Paying the wrong person is worse than a visible gap.
import { getStore } from '@netlify/blobs';

// ── settings ────────────────────────────────────────────────────────────────
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const escHtml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const digits = (s) => String(s == null ? '' : s).replace(/\D/g, '');
// A placeholder payload is set on purpose so the QR screen can be tested before
// the lounge's real KHQR exists. It must never read as a live payment code.
const isLivePayload = (p) => !!p && !/placeholder|not[-_ ]?live|dummy/i.test(String(p));
const phoneMatches = (stored, given) => {
  const a = digits(stored);
  const b = digits(given);
  if (a.length < 6 || b.length < 6) return false;
  if (a === b) return true;
  return a.length >= 8 && b.length >= 8 && (a.endsWith(b) || b.endsWith(a));
};
// Cambodian numbers arrive as 012 345 678, +855 12 345 678 or 85512345678.
// They are stored in one shape, +855XXXXXXXX, so a customer matches their own
// order whichever way they typed it.
const normalisePhone = (raw) => {
  let d = digits(raw);
  if (!d) return '';
  if (d.startsWith('855') && d.length > 9) d = d.slice(3);
  else if (d.startsWith('0')) d = d.slice(1);
  return `+855${d}`;
};
const phoneOk = (raw) => /^\+855\d{8,9}$/.test(normalisePhone(raw));

const CFG = {
  // The pickup point: the lounge upstairs at Paparazzi, Riverside.
  shopLat: num(process.env.SHOP_LAT, 11.5657),
  shopLon: num(process.env.SHOP_LON, 104.928),
  // Phnom Penh delivery is one flat fee for any address up to maxKm from the
  // lounge. Outside Phnom Penh is another flat fee, wherever it is going.
  deliveryFee: num(process.env.DELIVERY_FEE, 3.0),
  outsideFee: num(process.env.OUTSIDE_FEE, 7.0),
  maxKm: num(process.env.DELIVERY_MAX_KM, 15),
  minOrder: num(process.env.MIN_ORDER, 20),
  currency: process.env.CURRENCY || 'USD',
  // How long an unpaid order holds its cigars, and the opening hours when no
  // setting has been saved in the admin yet (Phnom Penh time). The site's
  // structured data says the lounge keeps 11:00 to 23:00 Monday to Saturday.
  holdMinutes: num(process.env.HOLD_MINUTES, 30),
  orderRateMax: num(process.env.ORDER_RATE_MAX, 10),
  openHour: num(process.env.OPEN_HOUR, 11),
  closeHour: num(process.env.CLOSE_HOUR, 23),
};

const STORE = 'cc-shop';
// Strong consistency matters here: a list() that misses the order placed two
// seconds ago looks exactly like an order that was never saved. The admin must
// never tell the lounge there are no orders when there is one waiting.
const shopStore = () => getStore({ name: STORE, consistency: 'strong' });
const money = (n) => Math.round(n * 100) / 100;

const json = (code, body) =>
  new Response(JSON.stringify(body), {
    status: code,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

// ── catalogue ───────────────────────────────────────────────────────────────
// The seed file is placeholders. Once the lounge's real humidor list is added
// through the admin, the saved copy in Blobs becomes the catalogue and the seed
// is only a fallback for a fresh deploy.
async function catalogue() {
  const store = shopStore();
  const saved = await store.get('products', { type: 'json' }).catch(() => null);
  // An empty saved list is a real answer (the lounge cleared the placeholders):
  // falling back to the seed there would put 131 fake cigars back on the shop.
  if (saved && Array.isArray(saved.products)) return saved;
  const { default: seed } = await import('../../data/cigars.mjs');
  // A copy, not the module object: an admin adjust or an order deduction
  // edits the records in place, and the seed must stay as written on disk.
  return structuredClone(seed);
}

// ── delivery fee ────────────────────────────────────────────────────────────
// Phnom Penh house numbers and street names are largely absent from open maps,
// so a typed address is tried from the most specific form to the broadest
// (the borey is usually the part that resolves), exactly as the cigar shop does.
function geocodeCandidates(address) {
  const parts = String(address || '').split(',').map((p) => p.trim()).filter(Boolean);
  const out = [parts.join(', ')];
  if (parts.length > 1) out.push(parts.slice(1).join(', '));
  const local = parts.find((p) => /borey|phum|sangkat|khan|khum|village|commune/i.test(p));
  if (local) out.push(local);
  for (const n of [3, 2]) if (parts.length > n) out.push(parts.slice(-n).join(', '));
  return [...new Set(out.filter((c) => c.length >= 3))].slice(0, 4);
}

async function geocode(address) {
  for (const candidate of geocodeCandidates(address)) {
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=kh&q=${encodeURIComponent(candidate)}`;
      const r = await fetch(url, {
        headers: { 'user-agent': 'CigarConnectionShop/1.0 (cigarconnectionpp.com)' },
      });
      if (!r.ok) continue;
      const hits = await r.json();
      if (Array.isArray(hits) && hits.length) {
        return { lat: Number(hits[0].lat), lon: Number(hits[0].lon), matched: candidate };
      }
    } catch {
      /* try the next, broader candidate */
    }
    await new Promise((res) => setTimeout(res, 1100)); // Nominatim: max 1 request/second
  }
  return null;
}

async function drivingKm(lat, lon) {
  const url =
    `https://router.project-osrm.org/route/v1/driving/` +
    `${CFG.shopLon},${CFG.shopLat};${lon},${lat}?overview=false`;
  const r = await fetch(url);
  if (!r.ok) throw new Error('route lookup failed');
  const d = await r.json();
  const meters = d?.routes?.[0]?.distance;
  const seconds = d?.routes?.[0]?.duration;
  if (!Number.isFinite(meters)) throw new Error('no route');
  return { km: meters / 1000, minutes: Math.max(1, Math.round((seconds || 0) / 60)) };
}

async function quote({ address, lat, lon }) {
  let point = Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon, matched: 'pin' } : null;
  if (!point && address) point = await geocode(address);
  if (!point) {
    return { ok: false, reason: 'address_not_found', message: 'We could not find that address. Please add your sangkat or borey.' };
  }
  const route = await drivingKm(point.lat, point.lon);
  if (route.km > CFG.maxKm) {
    return {
      ok: false,
      reason: 'outside_area',
      km: money(route.km),
      message: `That address is ${route.km.toFixed(1)} km from the lounge, past our ${CFG.maxKm} km Phnom Penh delivery area. Choose Outside Phnom Penh for flat $${CFG.outsideFee.toFixed(2)}, or call the lounge.`,
    };
  }
  const fee = money(CFG.deliveryFee);
  return {
    ok: true,
    fee,
    km: money(route.km),
    minutes: route.minutes,
    lat: point.lat,
    lon: point.lon,
    note: `Flat $${CFG.deliveryFee.toFixed(2)} delivery in Phnom Penh, for addresses up to ${CFG.maxKm} km from the lounge.`,
  };
}

// ── orders ──────────────────────────────────────────────────────────────────
function orderId() {
  const d = new Date();
  const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `CC-${stamp}-${rand}`;
}

// Re-price the cart from the catalogue. Anything unknown is refused rather than
// guessed, and a line for a sold-out cigar is refused too.
function priceCart(cart, products, holds) {
  const byId = new Map(products.map((p) => [String(p.id), p]));
  const items = [];
  for (const line of Array.isArray(cart) ? cart : []) {
    const p = byId.get(String(line.id));
    if (!p) return { error: 'One of those cigars is no longer in the catalogue. Please refresh the shop.' };
    if (p.hidden) return { error: `${p.brand} ${p.name} is no longer available. Please remove it from your cart.` };
    const qty = Math.max(1, Math.min(20, Math.floor(Number(line.qty) || 1)));
    const unit = line.option === 'box' && p.box_price ? Number(p.box_price) : Number(p.price);
    const isBox = line.option === 'box' && !!p.box_price;
    const perCigar = isBox ? Math.round((unit / (p.box_of || 25)) * 100) / 100 : unit;
    // Cigars held by other unpaid orders are not available to this one.
    const onHand = Math.max(0, Number(p.stock || 0) - heldCigars(holds, p));
    const available = isBox ? Math.floor(onHand / (p.box_of || 25)) : onHand;
    if (available < qty) {
      return { error: `${p.brand} ${p.name} — only ${available} left in the humidor.` };
    }
    items.push({
      id: String(p.id),
      brand: p.brand,
      name: p.name,
      size: p.size,
      option: isBox ? 'box' : 'single',
      optionLabel: isBox ? `Box of ${p.box_of || 25}` : 'Single',
      unit: money(unit),
      perCigar,
      qty,
      lineTotal: money(unit * qty),
    });
  }
  if (!items.length) return { error: 'Your cart is empty.' };
  const subtotal = money(items.reduce((s, i) => s + i.lineTotal, 0));
  return { items, subtotal };
}

// The same re-pricing, but forgiving: what the cart page asks for. Lines that
// cannot be fulfilled are dropped (and said so), quantities are cut to the stock
// on hand, and every price is today's price from the catalogue.
function repriceCart(cart, products, holds) {
  const byId = new Map(products.map((p) => [String(p.id), p]));
  const lines = [];
  const removed = [];
  const notes = [];
  for (const raw of Array.isArray(cart) ? cart : []) {
    const id = String(raw.id || '');
    const option = raw.option === 'box' ? 'box' : 'single';
    let qty = Math.max(1, Math.min(20, Math.floor(Number(raw.qty) || 1)));
    const p = byId.get(id);
    const label = p ? `${p.brand} ${p.name}` : String(raw.name || 'An item');
    if (!p || p.hidden) {
      removed.push({ id, option });
      notes.push(`${label} is no longer available and was taken out of your cart.`);
      continue;
    }
    const isBox = option === 'box' && !!p.box_price;
    const unit = isBox ? Number(p.box_price) : Number(p.price);
    const left = Math.max(0, Number(p.stock || 0) - heldCigars(holds, p));
    const onHand = isBox ? Math.floor(left / (p.box_of || 25)) : left;
    if (onHand <= 0) {
      removed.push({ id, option });
      notes.push(`${label} is sold out and was taken out of your cart.`);
      continue;
    }
    if (qty > onHand) {
      notes.push(
        isBox
          ? `${label}: only ${onHand} box${onHand === 1 ? '' : 'es'} left, so the quantity is now ${onHand}.`
          : `${label}: only ${onHand} left, so the quantity is now ${onHand}.`
      );
      qty = onHand;
    }
    lines.push({
      id,
      brand: p.brand,
      name: p.name,
      size: p.size,
      option: isBox ? 'box' : 'single',
      optionLabel: isBox ? `Box of ${p.box_of || 25}` : 'Single',
      unit: money(unit),
      qty,
      lineTotal: money(unit * qty),
    });
  }
  const subtotal = money(lines.reduce((s, l) => s + l.lineTotal, 0));
  return { lines, subtotal, removed, notes };
}

function telegramText(order) {
  const pickup = order.fulfilment === 'pickup';
  const outside = order.fulfilment === 'outside';
  const lines = order.items
    .map(
      (i) =>
        `• ${i.qty} × ${escHtml(i.brand)} ${escHtml(i.name)} (${escHtml(i.size)}, ${escHtml(i.optionLabel)}) — $${i.lineTotal.toFixed(2)}`
    )
    .join('\n');
  return [
    `🥃 <b>NEW ORDER ${escHtml(order.id)}</b>${pickup ? ' · PICK UP' : outside ? ' · OUTSIDE PHNOM PENH' : ''}`,
    `${escHtml(order.customer.given)} ${escHtml(order.customer.family)} · ${escHtml(order.customer.phone)}`,
    ``,
    lines,
    ``,
    `Subtotal: $${order.subtotal.toFixed(2)}`,
    pickup
      ? `Pick up at the lounge, no delivery fee`
      : outside
        ? `Delivery outside Phnom Penh: $${order.delivery.fee.toFixed(2)} flat`
        : `Delivery in Phnom Penh: $${order.delivery.fee.toFixed(2)} flat (${order.delivery.km} km)`,
    `<b>Total: $${order.total.toFixed(2)}</b>`,
    ``,
    pickup
      ? `🏪 <b>PICK UP AT THE LOUNGE</b>`
      : `📍 <b>${escHtml(order.delivery.address)}</b>${outside ? '\nOutside Phnom Penh' : ''}`,
    pickup
      ? ''
      : order.delivery.lat
        ? `Pin: ${order.delivery.lat.toFixed(6)}, ${order.delivery.lon.toFixed(6)} — drop this pin in GrabMaps`
        : `No pin — use the address above`,
    !pickup && order.delivery.landmark ? `Landmark: ${escHtml(order.delivery.landmark)}` : '',
    order.note ? `📝 ${escHtml(order.note)}` : '',
    ``,
    order.payment.configured
      ? `Payment: QR shown to the customer. Mark it paid in the admin once the money lands.`
      : `⚠️ No payment QR configured — call the customer to arrange payment.`,
  ]
    .filter(Boolean)
    .join('\n');
}

// One place that talks to Telegram. A failed send is logged, never thrown: the
// order is already written down and must not be lost because a message failed.
async function sendTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  // One or more chats: a person and a group, separated by commas.
  const chats = String(process.env.TELEGRAM_CHAT_ID || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!token || !chats.length) return false;
  let sent = false;
  for (const chat of chats) {
    try {
      const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chat, text, parse_mode: 'HTML' }),
      });
      if (!r.ok) console.error('telegram send failed', chat, r.status, (await r.text()).slice(0, 200));
      sent = sent || r.ok;
    } catch (err) {
      console.error('telegram send error', chat, err && err.message);
    }
  }
  return sent;
}

function notifyOwner(order) {
  return sendTelegram(telegramText(order));
}

// ── customer email ──────────────────────────────────────────────────────────
// A courtesy, never a dependency. The order is written down and the lounge is
// told before any of this runs; a failed send is logged and the order stands.
const MAIL_KEY = process.env.RESEND_API_KEY;
const MAIL_FROM = process.env.RESEND_FROM || 'Cigar Connection <orders@cigarconnectionpp.com>';
const LOUNGE_PHONE = process.env.LOUNGE_PHONE || '+855 31 777 2840';
const LOUNGE_ADDRESS = '179 E0 Preah Sisowath Quay, Phnom Penh';
const SITE_URL = 'https://cigarconnectionpp.com';
const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(String(v || '').trim());

function orderLines(order) {
  const rows = order.items.map(
    (i) => `  ${i.qty} x ${i.brand} ${i.name} (${i.size || ''}${i.optionLabel ? ', ' + i.optionLabel : ''})   $${i.lineTotal.toFixed(2)}`
  );
  const out = [...rows, '', `Subtotal: $${order.subtotal.toFixed(2)}`];
  if (order.fulfilment === 'pickup') out.push('Pick up at the lounge: free');
  else if (order.fulfilment === 'outside') out.push(`Delivery outside Phnom Penh: $${order.delivery.fee.toFixed(2)}`);
  else out.push(`Delivery in Phnom Penh: $${order.delivery.fee.toFixed(2)} (${order.delivery.km} km)`);
  out.push(`Total: $${order.total.toFixed(2)}`);
  return out.join('\n');
}

function whereText(order) {
  if (order.fulfilment === 'pickup') return `Pick up at: ${order.delivery.address}`;
  const bits = [`Deliver to${order.fulfilment === 'outside' ? ' (outside Phnom Penh)' : ''}: ${order.delivery.address}`];
  if (order.delivery.landmark) bits.push(`Landmark: ${order.delivery.landmark}`);
  return bits.join('\n');
}

function signOff() {
  return `\nCigar Connection\n${LOUNGE_ADDRESS}\nLounge: ${LOUNGE_PHONE}`;
}

function receiptEmail(order) {
  return {
    subject: `Order ${order.id} received`,
    text: [
      `Thanks ${order.customer.given},`,
      ``,
      `We have your order ${order.id}. It is held for payment.`,
      ``,
      orderLines(order),
      ``,
      whereText(order),
      ``,
      `To pay, open the checkout on the same phone that placed the order and scan the QR:`,
      `${SITE_URL}/checkout.html`,
      ``,
      `If the QR has gone, call the lounge on ${LOUNGE_PHONE} and quote ${order.id}.`,
      ``,
      `We will email you when the payment lands and when the order is on its way.`,
      signOff(),
    ].join('\n'),
  };
}

function statusEmail(order, status) {
  const pickup = order.fulfilment === 'pickup';
  const who = order.customer.given;
  switch (status) {
    case 'paid':
      return {
        subject: `Payment received for ${order.id}`,
        text: [
          `Thanks ${who},`,
          ``,
          pickup
            ? `We have your payment. The lounge is packing your order and will call you on ${order.customer.phone} when it is ready to collect at ${order.delivery.address}.`
            : `We have your payment. The lounge is packing your order now and will call you on ${order.customer.phone} to confirm the delivery.`,
          ``,
          `Total paid: $${order.total.toFixed(2)}`,
          signOff(),
        ].join('\n'),
      };
    case 'delivering':
      return {
        subject: `Your order ${order.id} is on its way`,
        text: [
          `Thanks ${who},`,
          ``,
          order.fulfilment === 'outside' ? `Your order has left the lounge.` : `Your order is with the driver.`,
          order.delivery.km ? `About ${order.delivery.km} km, roughly ${order.delivery.minutes} min by Grab.` : '',
          whereText(order),
          ``,
          order.fulfilment === 'outside'
            ? `The lounge will call ${order.customer.phone} to confirm how it is sent.`
            : `The driver will call ${order.customer.phone}.`,
          signOff(),
        ].join('\n'),
      };
    case 'delivered':
      return {
        subject: `Your order ${order.id} has arrived`,
        text: [
          `Thanks ${who},`,
          ``,
          `Order ${order.id} has been delivered. Enjoy it.`,
          ``,
          `If anything is not right, call the lounge on ${LOUNGE_PHONE} and quote ${order.id}.`,
          signOff(),
        ].join('\n'),
      };
    case 'cancelled':
      return {
        subject: `Your order ${order.id} was cancelled`,
        text: [
          `Thanks ${who},`,
          ``,
          `Order ${order.id} was cancelled and nothing is owed.`,
          `If this was not expected, call the lounge on ${LOUNGE_PHONE}.`,
          signOff(),
        ].join('\n'),
      };
    case 'refunded': {
      const bits = [`Thanks ${who},`, ``, `We have sent the money for order ${order.id} back to you.`];
      if (order.refund && order.refund.note) bits.push(``, `Note from the lounge: ${order.refund.note}`);
      bits.push(``, `If it has not arrived within a few days, call the lounge on ${LOUNGE_PHONE} and quote ${order.id}.`, signOff());
      return { subject: `Your order ${order.id} was refunded`, text: bits.join('\n') };
    }
    default:
      return null;
  }
}

async function sendEmail(to, subject, text) {
  if (!MAIL_KEY || !isEmail(to) || !subject) return false;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${MAIL_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: MAIL_FROM,
        to: [String(to).trim()],
        subject,
        text,
        html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1b1b1b">${escHtml(text).replace(/\n/g, '<br />')}</div>`,
      }),
    });
    if (!r.ok) {
      console.error('email send failed', r.status, (await r.text()).slice(0, 200));
      return false;
    }
    return true;
  } catch (err) {
    console.error('email send error', err && err.message);
    return false;
  }
}

// The customer pressed "I have paid". Nothing is confirmed by this on its own:
// it wakes the lounge up so someone looks at the bank and marks the order paid.
function claimText(order) {
  const c = (order.payment && order.payment.claimed) || {};
  return [
    `💰 <b>${escHtml(order.id)}</b> — the customer says they have paid`,
    `Ref: ${c.reference ? escHtml(c.reference) : 'none given'}`,
    `${escHtml(order.customer.given)} ${escHtml(order.customer.family)} · ${escHtml(order.customer.phone)}`,
    `<b>Total: $${order.total.toFixed(2)}</b>`,
    ``,
    `Check the bank, then mark it paid in the admin.`,
  ].join('\n');
}

// What a customer may see about their own order (never the full record).
function publicOrder(o) {
  return {
    id: o.id,
    createdAt: o.createdAt,
    status: o.status,
    fulfilment: o.fulfilment || 'delivery',
    items: (o.items || []).map((i) => ({
      brand: i.brand,
      name: i.name,
      size: i.size,
      optionLabel: i.optionLabel,
      qty: i.qty,
      lineTotal: i.lineTotal,
    })),
    subtotal: o.subtotal,
    delivery: { fee: o.delivery.fee, km: o.delivery.km, minutes: o.delivery.minutes },
    total: o.total,
    customer: { given: o.customer.given, email: o.customer.email || '' },
    ageConfirmed: !!o.ageConfirmed,
    payment: {
      configured: !!(o.payment && o.payment.configured),
      claimed: (o.payment && o.payment.claimed) || null,
    },
  };
}

// ── admin gate ──────────────────────────────────────────────────────────────
async function adminToken() {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) return null;
  const { createHmac } = await import('node:crypto');
  return createHmac('sha256', pw).update('cc-admin-v1').digest('hex');
}

async function isAdmin(req) {
  const expected = await adminToken();
  if (!expected) return false;
  const cookie = req.headers.get('cookie') || '';
  const m = cookie.match(/(?:^|;\s*)cc_admin=([^;]+)/);
  if (!m) return false;
  const { timingSafeEqual } = await import('node:crypto');
  const a = Buffer.from(m[1]);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Stock moves with the money: an order marked paid takes its cigars out of the
// humidor; cancelled (or put back to awaiting payment) puts them back. The
// stockDeducted flag on the order means a double click can never take them twice.
async function moveStockForOrder(order, sign) {
  const cat = await catalogue();
  const products = cat.products.slice();
  let touched = false;
  for (const item of order.items || []) {
    const i = products.findIndex((p) => String(p.id) === String(item.id));
    if (i < 0) continue;
    const p = products[i];
    const qty = Math.max(1, Number(item.qty) || 1);
    const units = item.option === 'box' ? qty * Number(p.box_of || 25) : qty;
    p.stock = Math.max(0, (Number(p.stock) || 0) + sign * units);
    touched = true;
  }
  if (touched) {
    await shopStore().setJSON('products', { note: 'Edited in the admin', currency: CFG.currency, products });
  }
}

// ── shop state ──────────────────────────────────────────────────────────────
// Whether orders are being taken right now: a pause switch the lounge can flip,
// inside the hours the shop keeps (Phnom Penh time).
async function getSettings() {
  const s = (await shopStore().get('settings', { type: 'json' }).catch(() => null)) || {};
  return {
    paused: !!s.paused,
    openHour: num(s.openHour, CFG.openHour),
    closeHour: num(s.closeHour, CFG.closeHour),
  };
}

function phnomHour() {
  const h = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Phnom_Penh', hour: 'numeric', hour12: false }).format(new Date());
  return Number(h) % 24;
}

function openState(s) {
  const hh = (n) => `${String(n).padStart(2, '0')}:00`;
  const hour = phnomHour();
  const inHours = hour >= Number(s.openHour) && hour < Number(s.closeHour);
  const isOpen = !s.paused && inHours;
  return {
    isOpen,
    paused: !!s.paused,
    openHour: Number(s.openHour),
    closeHour: Number(s.closeHour),
    hours: `${hh(s.openHour)} - ${hh(s.closeHour)}`,
    message: s.paused
      ? 'The shop is paused right now. Please come back a little later or call the lounge.'
      : inHours
        ? ''
        : `The shop takes orders from ${hh(s.openHour)} to ${hh(s.closeHour)} Phnom Penh time. Please order again after ${hh(s.openHour)}.`,
  };
}

// Stock is only moved when the money lands, so an order still waiting for
// payment holds its cigars for a while: otherwise two customers could both pay
// for the last one. A hold older than CFG.holdMinutes stops counting.
async function activeHolds() {
  const holds = new Map();
  const cutoff = Date.now() - CFG.holdMinutes * 60 * 1000;
  const list = await shopStore().list({ prefix: 'order:' });
  for (const blob of list.blobs || []) {
    const o = await shopStore().get(blob.key, { type: 'json' }).catch(() => null);
    if (!o || o.status !== 'awaiting_payment') continue;
    if (new Date(o.createdAt).getTime() < cutoff) continue;
    for (const i of o.items || []) {
      const key = `${String(i.id)}::${i.option === 'box' ? 'box' : 'single'}`;
      holds.set(key, (holds.get(key) || 0) + Number(i.qty || 0));
    }
  }
  return holds;
}

// A box holds box_of cigars, so holds are counted in singles either way.
function heldCigars(holds, p) {
  if (!holds) return 0;
  const singles = holds.get(`${String(p.id)}::single`) || 0;
  const boxes = holds.get(`${String(p.id)}::box`) || 0;
  return singles + boxes * (Number(p.box_of) || 25);
}

// Ten new orders from one connection in ten minutes: enough for a household,
// enough to stop a script filling the admin with made up orders.
function clientIp(req) {
  const h = req.headers.get('x-nf-client-connection-ip') || req.headers.get('x-forwarded-for') || '';
  return String(h).split(',')[0].trim() || 'unknown';
}

async function overRate(req) {
  const bucket = Math.floor(Date.now() / (10 * 60 * 1000));
  const key = `rl:${clientIp(req)}:${bucket}`;
  const cur = (await shopStore().get(key, { type: 'json' }).catch(() => null)) || { n: 0 };
  cur.n = Number(cur.n || 0) + 1;
  await shopStore().setJSON(key, cur);
  return cur.n > CFG.orderRateMax;
}

// The shape of an order as the browser sees it after placing it.
function orderResponse(o) {
  return {
    id: o.id,
    createdAt: o.createdAt,
    status: o.status,
    fulfilment: o.fulfilment || 'delivery',
    total: o.total,
    subtotal: o.subtotal,
    delivery: { fee: o.delivery.fee, km: o.delivery.km, minutes: o.delivery.minutes },
    items: (o.items || []).map((i) => ({ brand: i.brand, name: i.name, size: i.size, optionLabel: i.optionLabel, qty: i.qty, lineTotal: i.lineTotal })),
  };
}

// ── routes ──────────────────────────────────────────────────────────────────
export default async (req) => {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');
  const method = req.method.toUpperCase();
  const store = shopStore();

  try {
    // Shop settings the pages need before anyone signs in.
    if (path === 'config' && method === 'GET') {
      return json(200, {
        currency: CFG.currency,
        minOrder: CFG.minOrder,
        maxKm: CFG.maxKm,
        deliveryFee: CFG.deliveryFee,
        outsideFee: CFG.outsideFee,
        payment: {
          configured: !!process.env.KHQR_STATIC_PAYLOAD,
          live: isLivePayload(process.env.KHQR_STATIC_PAYLOAD),
          payee: process.env.KHQR_PAYEE_NAME || 'Cigar Connection',
        },
        pickup: {
          label: process.env.PICKUP_LABEL || 'Cigar Connection, upstairs at Paparazzi, Riverside',
          lat: CFG.shopLat,
          lon: CFG.shopLon,
        },
        open: openState(await getSettings()),
      });
    }

    // The payment payload lives in the site's environment, never in the code:
    // a copied payload would route this lounge's money into another client's
    // account. Absent config returns an honest 503 the page turns into a notice.
    if (path === 'payment' && method === 'GET') {
      const payload = process.env.KHQR_STATIC_PAYLOAD || '';
      if (!payload) return json(503, { error: 'No payment QR is configured on this site yet.' });
      return json(200, {
        payload,
        payee: process.env.KHQR_PAYEE_NAME || 'Cigar Connection',
        currency: CFG.currency,
        live: isLivePayload(payload),
      });
    }

    // Cigar photos live in the same store, under image:<key>. The address never
    // changes for a given key, so the browser and any CDN may cache it forever.
    if (path.startsWith('image/') && method === 'GET') {
      const key = decodeURIComponent(path.slice('image/'.length));
      if (!/^[a-z0-9-]{6,90}$/i.test(key)) return json(400, { error: 'Bad image key.' });
      const got = await store.getWithMetadata(`image:${key}`, { type: 'arrayBuffer' }).catch(() => null);
      if (!got || !got.data) return json(404, { error: 'Image not found.' });
      const type = (got.metadata && got.metadata.contentType) || 'image/jpeg';
      return new Response(got.data, {
        status: 200,
        headers: { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable' },
      });
    }

    // Temporary diagnostic. Every shop page load leaves one mark here, so if
    // an owner says "the link does not work" I can tell whether the request
    // ever arrived at the site — instead of arguing about it.
    if (path === 'hit' && (method === 'GET' || method === 'POST')) {
      const ua = String(req.headers.get('user-agent') || '').slice(0, 180);
      const where = String(url.searchParams.get('p') || 'shop').slice(0, 24);
      const day = new Date().toISOString().slice(0, 10);
      const key = `diag:hits:${day}`;
      const prev = (await store.get(key, { type: 'json' }).catch(() => null)) || { count: 0, recent: [] };
      prev.count = Number(prev.count || 0) + 1;
      prev.recent = [{ t: new Date().toISOString(), where, ua }, ...(prev.recent || [])].slice(0, 25);
      await store.setJSON(key, prev);
      return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
    }

    if (path === 'hits' && method === 'GET') {
      if (!(await isAdmin(req))) return json(401, { error: 'Sign in first.' });
      const day = new Date().toISOString().slice(0, 10);
      const today = (await store.get(`diag:hits:${day}`, { type: 'json' }).catch(() => null)) || { count: 0, recent: [] };
      return json(200, { day, ...today });
    }

    if (path === 'products' && method === 'GET') {
      const cat = await catalogue();
      return json(200, { ...cat, products: cat.products.filter((p) => !p.hidden) });
    }

    if (path === 'fee' && method === 'POST') {
      const body = await req.json().catch(() => ({}));
      const lat = body.lat == null ? NaN : Number(body.lat);
      const lon = body.lon == null ? NaN : Number(body.lon);
      const q = await quote({ address: String(body.address || ''), lat, lon });
      return json(q.ok ? 200 : 422, q);
    }

    // What the cart is worth right now. The cart page and the checkout both ask
    // this before showing a total, so a price edited in the admin appears before
    // the order is placed and the page cannot disagree with the charge.
    if (path === 'cart' && method === 'POST') {
      const body = await req.json().catch(() => ({}));
      const cat = await catalogue();
      return json(200, repriceCart(body.cart, cat.products, await activeHolds()));
    }

    if (path === 'checkout' && method === 'POST') {
      const body = await req.json().catch(() => ({}));

      // A double tap on "Place order" must not make two orders: the browser
      // sends a key with the form, and the same key answers with the same order.
      const idemKey = String(body.idemKey || '').trim().slice(0, 64);
      if (idemKey) {
        const seen = await store.get(`idem:${idemKey}`, { type: 'json' }).catch(() => null);
        if (seen && seen.id) {
          const existing = await store.get(`order:${seen.id}`, { type: 'json' }).catch(() => null);
          if (existing) {
            return json(200, {
              order: orderResponse(existing),
              notified: false,
              receiptEmailed: !!existing.receiptEmailed,
              payment: existing.payment,
              duplicate: true,
            });
          }
        }
      }

      if (await overRate(req)) {
        return json(429, { error: 'Too many orders from this connection just now. Please call the lounge.' });
      }

      const open = openState(await getSettings());
      if (!open.isOpen) return json(409, { error: open.message, closed: true });

      const given = String(body.given || '').trim();
      const family = String(body.family || '').trim();
      const phone = normalisePhone(body.phone);
      const email = String(body.email || '').trim();
      const fulfilment = ['pickup', 'outside'].includes(body.fulfilment) ? body.fulfilment : 'delivery';
      const address = String(body.address || '').trim();
      const landmark = String(body.landmark || '').trim();
      const note = String(body.note || '').trim().slice(0, 300);
      if (!given || !family) return json(400, { error: 'Please enter your first and last name.' });
      if (!phoneOk(body.phone)) return json(400, { error: 'Please enter a Cambodian phone number, e.g. 012 345 678.' });
      if (email && !isEmail(email)) return json(400, { error: 'That email address does not look right.' });
      if (fulfilment !== 'pickup' && address.length < 6) return json(400, { error: 'Please enter your delivery address.' });
      if (body.ageConfirmed !== true) return json(400, { error: 'Please confirm you are 18 or older.' });

      const cat = await catalogue();
      const priced = priceCart(body.cart, cat.products, await activeHolds());
      if (priced.error) return json(400, { error: priced.error });
      if (priced.subtotal < CFG.minOrder) {
        return json(400, {
          error: `The minimum order is $${CFG.minOrder.toFixed(2)}. You are $${(CFG.minOrder - priced.subtotal).toFixed(2)} away.`,
        });
      }

      // Pickup has no fare to quote: the order is collected at the lounge.
      // Outside Phnom Penh is one flat fee wherever the address is, so there
      // is no distance to measure and no pin to look up.
      const pickupLabel = process.env.PICKUP_LABEL || 'Cigar Connection, upstairs at Paparazzi, Riverside';
      let q;
      if (fulfilment === 'pickup') {
        q = { ok: true, fee: 0, km: 0, minutes: 0, lat: CFG.shopLat, lon: CFG.shopLon };
      } else if (fulfilment === 'outside') {
        q = { ok: true, fee: money(CFG.outsideFee), km: 0, minutes: 0, lat: null, lon: null };
      } else {
        const lat = body.lat == null ? NaN : Number(body.lat);
        const lon = body.lon == null ? NaN : Number(body.lon);
        q = await quote({ address, lat, lon });
        if (!q.ok) return json(422, { error: q.message, reason: q.reason });
      }

      const order = {
        id: orderId(),
        createdAt: new Date().toISOString(),
        status: 'awaiting_payment',
        fulfilment,
        ageConfirmed: true,
        customer: { given, family, phone, email },
        note,
        delivery:
          fulfilment === 'pickup'
            ? { address: pickupLabel, landmark, lat: CFG.shopLat, lon: CFG.shopLon, km: 0, minutes: 0, fee: 0 }
            : { address, landmark, lat: q.lat, lon: q.lon, km: q.km, minutes: q.minutes, fee: q.fee },
        items: priced.items,
        subtotal: priced.subtotal,
        total: money(priced.subtotal + q.fee),
        payment: { method: 'khqr', configured: !!process.env.KHQR_STATIC_PAYLOAD },
      };

      await store.setJSON(`order:${order.id}`, order);
      if (idemKey) await store.setJSON(`idem:${idemKey}`, { id: order.id, at: order.createdAt });
      const notified = await notifyOwner(order);

      // The receipt goes out only if the customer gave an address, and a bounce
      // never stops the order from standing.
      let receiptEmailed = false;
      if (order.customer.email) {
        const mail = receiptEmail(order);
        receiptEmailed = await sendEmail(order.customer.email, mail.subject, mail.text);
        if (receiptEmailed) {
          order.receiptEmailed = true;
          await store.setJSON(`order:${order.id}`, order);
        }
      }

      return json(200, {
        order: orderResponse(order),
        notified,
        receiptEmailed,
        payment: order.payment,
      });
    }

    // The customer's own view of one order, so the confirmation screen can be
    // restored after a refresh and can follow the status without a login. The
    // order id alone is not enough: the phone number on the order must match.
    if (path === 'order' && method === 'GET') {
      const id = String(url.searchParams.get('id') || '').trim();
      const phone = String(url.searchParams.get('phone') || '');
      if (!id || !phone) return json(400, { error: 'An order id and phone number are needed.' });
      const o = await store.get(`order:${id}`, { type: 'json' }).catch(() => null);
      if (!o || !phoneMatches(o.customer.phone, phone)) return json(404, { error: 'That order was not found.' });
      return json(200, { order: publicOrder(o) });
    }

    // "I have paid". This only notes the claim and wakes the lounge; the order
    // stays awaiting_payment until someone sees the money and marks it paid.
    if (path === 'order/paid' && method === 'POST') {
      const body = await req.json().catch(() => ({}));
      const id = String(body.id || '').trim();
      const phone = String(body.phone || '');
      const reference = String(body.reference || '').trim().slice(0, 60);
      const o = await store.get(`order:${id}`, { type: 'json' }).catch(() => null);
      if (!o || !phoneMatches(o.customer.phone, phone)) return json(404, { error: 'That order was not found.' });
      if (o.status === 'cancelled') return json(409, { error: 'This order was cancelled. Please call the lounge.' });
      if (o.status !== 'awaiting_payment') return json(200, { ok: true, order: publicOrder(o) });
      const firstClaim = !(o.payment && o.payment.claimed);
      o.payment = o.payment || {};
      o.payment.claimed = { at: new Date().toISOString(), reference };
      o.updatedAt = o.payment.claimed.at;
      await store.setJSON(`order:${id}`, o);
      if (firstClaim) await sendTelegram(claimText(o));
      return json(200, { ok: true, order: publicOrder(o) });
    }

    // ── admin ──
    if (path === 'admin/login' && method === 'POST') {
      const expected = process.env.ADMIN_PASSWORD;
      if (!expected) return json(503, { error: 'No admin password is set on this site yet.' });
      const body = await req.json().catch(() => ({}));
      if (String(body.password || '') !== expected) return json(401, { error: 'That password is not right.' });
      const token = await adminToken();
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'set-cookie': `cc_admin=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`,
        },
      });
    }

    if (path.startsWith('admin/') && !(await isAdmin(req))) {
      return json(401, { error: 'Not signed in.' });
    }

    if (path === 'admin/orders' && method === 'GET') {
      const list = await store.list({ prefix: 'order:' });
      const orders = [];
      for (const key of list.blobs || []) {
        const o = await store.get(key.key, { type: 'json' }).catch(() => null);
        if (o) orders.push(o);
      }
      orders.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      const counts = orders.reduce((acc, o) => ((acc[o.status] = (acc[o.status] || 0) + 1), acc), {});
      return json(200, { orders, counts, paymentConfigured: !!process.env.KHQR_STATIC_PAYLOAD });
    }

    if (path === 'admin/order' && method === 'POST') {
      const body = await req.json().catch(() => ({}));
      const id = String(body.id || '');
      const status = String(body.status || '');
      const allowed = ['awaiting_payment', 'paid', 'delivering', 'delivered', 'cancelled', 'refunded'];
      if (!allowed.includes(status)) return json(400, { error: 'Unknown status.' });
      const order = await store.get(`order:${id}`, { type: 'json' }).catch(() => null);
      if (!order) return json(404, { error: 'Order not found.' });
      const before = order.status;
      order.status = status;
      order.updatedAt = new Date().toISOString();
      if (status === 'refunded') {
        order.refund = { at: order.updatedAt, note: String(body.note || '').trim().slice(0, 200) };
      }
      if (status === 'paid' && !order.stockDeducted) {
        await moveStockForOrder(order, -1);
        order.stockDeducted = true;
      } else if (status !== 'paid' && order.stockDeducted && ['cancelled', 'awaiting_payment', 'refunded'].includes(status)) {
        await moveStockForOrder(order, 1);
        order.stockDeducted = false;
      }
      await store.setJSON(`order:${id}`, order);

      // The customer hears about it only when the status really moved.
      let emailed = false;
      const mail = before !== status ? statusEmail(order, status) : null;
      if (mail && order.customer && order.customer.email) {
        emailed = await sendEmail(order.customer.email, mail.subject, mail.text);
      }
      return json(200, { ok: true, order, emailed });
    }

    // The shop's own switches: pause orders, and the hours it takes them.
    if (path === 'admin/settings' && method === 'GET') {
      const s = await getSettings();
      return json(200, { settings: s, state: openState(s) });
    }

    if (path === 'admin/settings' && method === 'POST') {
      const body = await req.json().catch(() => ({}));
      const openHour = Math.round(Number(body.openHour));
      const closeHour = Math.round(Number(body.closeHour));
      if (!(openHour >= 0 && openHour <= 23) || !(closeHour >= 1 && closeHour <= 24)) {
        return json(400, { error: 'Hours must be whole hours, 0 to 24.' });
      }
      const settings = { paused: !!body.paused, openHour, closeHour };
      await store.setJSON('settings', settings);
      return json(200, { ok: true, settings, state: openState(settings) });
    }

    // The humidor as the admin sees it — hidden rows included, so a cigar that
    // is switched off in the shop can still be found and switched back on.
    if (path === 'admin/products' && method === 'GET') {
      const cat = await catalogue();
      const products = cat.products
        .slice()
        .sort((a, b) => String(a.brand).localeCompare(String(b.brand)) || String(a.name).localeCompare(String(b.name)));
      return json(200, {
        products,
        total: products.length,
        placeholderCount: products.filter((p) => p.placeholder).length,
      });
    }

    // A photo comes in as a data URL, already shrunk in the browser. It is kept
    // in the same blob store as the catalogue and served back from /api/image.
    if (path === 'admin/upload' && method === 'POST') {
      const body = await req.json().catch(() => ({}));
      const m = String(body.dataUrl || '').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
      if (!m) return json(400, { error: 'Send a JPEG, PNG or WebP photo.' });
      const bytes = Buffer.from(m[2], 'base64');
      if (bytes.length > 3.5 * 1024 * 1024) {
        return json(413, { error: 'That photo is too large. Please use one under 3 MB.' });
      }
      const key = `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      await store.set(`image:${key}`, bytes, { metadata: { contentType: m[1] } });
      return json(200, { ok: true, url: `/api/image/${key}`, key });
    }

    if (path === 'admin/products' && method === 'POST') {
      const body = await req.json().catch(() => ({}));
      const cat = await catalogue();
      const products = cat.products.slice();
      const saveAll = () =>
        store.setJSON('products', { note: 'Edited in the admin', currency: CFG.currency, products });

      if (body.action === 'reset') {
        await store.delete('products').catch(() => {});
        const fresh = await catalogue();
        return json(200, { ok: true, products: fresh.products.length });
      }

      // Start from a clean sheet: the placeholders go, anything already entered stays.
      if (body.action === 'clear-placeholders') {
        const keep = products.filter((p) => !p.placeholder);
        products.length = 0;
        products.push(...keep);
        await saveAll();
        return json(200, { ok: true, remaining: products.length });
      }

      if (body.action === 'delete') {
        const id = String(body.id || '');
        const i = products.findIndex((x) => String(x.id) === id);
        if (i < 0) return json(404, { error: 'That cigar is not in the list.' });
        const [gone] = products.splice(i, 1);
        await saveAll();
        if (gone && typeof gone.image === 'string' && gone.image.startsWith('/api/image/')) {
          await store.delete(`image:${gone.image.slice('/api/image/'.length)}`).catch(() => {});
        }
        return json(200, { ok: true, count: products.length });
      }

      // The manual stock move: either a step (+1 / -1, or any delta) or an exact
      // count typed in. Never below zero — the shop reads "sold out" from this.
      if (body.action === 'adjust') {
        const id = String(body.id || '');
        const idx = products.findIndex((x) => String(x.id) === id);
        if (idx < 0) return json(404, { error: 'That cigar is not in the list.' });
        const p = products[idx];
        const current = Number(p.stock) || 0;
        const next = body.stock != null ? Math.floor(Number(body.stock)) : current + Math.floor(Number(body.delta) || 0);
        if (!Number.isFinite(next)) return json(400, { error: 'That is not a stock number.' });
        p.stock = Math.max(0, next);
        p.updatedAt = new Date().toISOString();
        await saveAll();
        return json(200, { ok: true, product: p });
      }

      if (body.action !== 'save') return json(400, { error: 'Unknown action.' });
      const p = body.product || {};
      if (!String(p.brand || '').trim() || !String(p.name || '').trim() || !(Number(p.price) > 0)) {
        return json(400, { error: 'A cigar needs a brand, a name and a price.' });
      }
      const record = {
        id: p.id || `cc-${Date.now().toString(36)}`,
        brand: String(p.brand).trim().toUpperCase(),
        name: String(p.name).trim(),
        description: String(p.description || '').trim().slice(0, 600),
        vitola: String(p.vitola || '').trim(),
        size: String(p.size || '').trim(),
        strength: String(p.strength || '').trim(),
        country: String(p.country || '').trim(),
        price: money(Number(p.price)),
        box_of: Number(p.box_of) || null,
        box_price: p.box_price ? money(Number(p.box_price)) : null,
        stock: Math.max(0, Math.floor(Number(p.stock) || 0)),
        image: p.image ? String(p.image) : null,
        hidden: !!p.hidden,
        placeholder: false,
        updatedAt: new Date().toISOString(),
      };
      const idx = products.findIndex((x) => String(x.id) === String(record.id));
      if (idx >= 0) products[idx] = record;
      else products.push(record);
      await saveAll();
      return json(200, { ok: true, product: record, count: products.length });
    }

    return json(404, { error: 'Unknown endpoint.' });
  } catch (err) {
    console.error('shop api error', path, err);
    return json(500, { error: 'Something went wrong. Please try again, or call the lounge.' });
  }
};
