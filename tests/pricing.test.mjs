// The pricing and stock rules, tested without the network.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { priceCart, repriceCart, itemUnits, normalisePhone, phoneMatches, normaliseTelegram, khqrTag, khqrCurrency, deliveryFee, cleanOffer } from '../netlify/functions/api.mjs';

const single = { id: 'c1', brand: 'Test', name: 'Single Only', price: 10, stock: 6, box_of: 25, box_price: null };
const boxed = { id: 'c2', brand: 'Test', name: 'Boxed', price: 10, stock: 6, box_of: 25, box_price: 220 };
const plenty = { id: 'c3', brand: 'Test', name: 'Plenty', price: 10, stock: 100, box_of: 25, box_price: 220 };
const products = [single, boxed, plenty];
const none = new Map();

test('two lines of the same cigar add up before the stock is checked', () => {
  const out = priceCart(
    [
      { id: 'c1', qty: 4, option: 'single' },
      { id: 'c1', qty: 4, option: 'single' },
    ],
    products,
    none
  );
  assert.match(out.error, /only 6 left/);
});

test('a box and singles on the same cigar add up', () => {
  const out = priceCart(
    [
      { id: 'c3', qty: 3, option: 'single' },
      { id: 'c3', qty: 1, option: 'box' }, // 25 more = 28, over 100? no: 3 + 25 = 28 of 100
    ],
    products,
    none
  );
  assert.equal(out.error, undefined);
  assert.equal(out.items.length, 2);

  const over = priceCart(
    [
      { id: 'c3', qty: 4, option: 'single' },
      { id: 'c3', qty: 4, option: 'box' }, // 4 + 100 > 100
    ],
    products,
    none
  );
  assert.match(over.error, /only 100 left/);
});

test('a box is stock, not one cigar', () => {
  const out = priceCart([{ id: 'c2', qty: 1, option: 'box' }], products, none);
  assert.match(out.error, /only 6 left/);
});

test('a box request for a cigar sold only as singles is refused', () => {
  const out = priceCart([{ id: 'c1', qty: 1, option: 'box' }], products, none);
  assert.match(out.error, /no longer sold by the box/);
});

test('cigars held by unpaid orders are not available', () => {
  const holds = new Map([['c1', 4]]);
  const out = priceCart([{ id: 'c1', qty: 3, option: 'single' }], products, holds);
  assert.match(out.error, /only 2 left/);
});

test('priced lines carry the box size and the cigar count', () => {
  const out = priceCart([{ id: 'c3', qty: 2, option: 'box' }], products, none);
  assert.equal(out.items[0].boxOf, 25);
  assert.equal(out.items[0].units, 50);
  assert.equal(out.items[0].unit, 220);
  assert.equal(out.items[0].perCigar, 8.8);
});

test('the cart page merges duplicate lines and cuts the quantity to stock', () => {
  const out = repriceCart(
    [
      { id: 'c1', qty: 4, option: 'single' },
      { id: 'c1', qty: 4, option: 'single' },
    ],
    products,
    none
  );
  assert.equal(out.lines.length, 1);
  assert.equal(out.lines[0].qty, 6);
  assert.match(out.notes[0], /only 6 left, so the quantity is now 6/);
});

test('the cart page drops a box that no longer fits and says why', () => {
  const out = repriceCart([{ id: 'c2', qty: 1, option: 'box' }], products, none);
  assert.equal(out.lines.length, 0);
  assert.match(out.notes[0], /only 6 cigars left, not a full box/);
  assert.deepEqual(out.removed, [{ id: 'c2', option: 'box' }]);
});

test('the cart page keeps a box when the stock covers it', () => {
  const out = repriceCart([{ id: 'c3', qty: 2, option: 'box' }], products, none);
  assert.equal(out.lines[0].qty, 2);
  assert.equal(out.lines[0].units, 50);
});

test('an old order without units counts boxes at the box size it stored', () => {
  assert.equal(itemUnits({ qty: 2, option: 'box', boxOf: 20 }), 40);
  assert.equal(itemUnits({ qty: 2, option: 'box' }), 50);
  assert.equal(itemUnits({ qty: 2, option: 'single' }), 2);
  assert.equal(itemUnits({ qty: 2, units: 3, option: 'single' }), 3);
});

test('phone numbers match the way a customer might type them', () => {
  assert.equal(normalisePhone('012 345 678'), '+85512345678');
  assert.equal(normalisePhone('+855 12 345 678'), '+85512345678');
  assert.equal(phoneMatches('+85512345678', '12 345 678'), true);
  assert.equal(phoneMatches('+85512345678', '012 345 678'), true);
  assert.equal(phoneMatches('+85512345678', '855 12 345 678'), true);
  assert.equal(phoneMatches('+85512345678', '+855 12 345 678'), true);
  assert.equal(phoneMatches('+85512345678', '012 345'), false);
  assert.equal(phoneMatches('+85512345678', '012 999 999'), false);
});

test('a KHQR payload is read by its tags', () => {
  // A made-up payload in the same shape: tag, two-digit length, value.
  const payload = '00020101021153031165802KH5904TEST6304ABCD';
  assert.equal(khqrTag(payload, '53'), '116');
  assert.equal(khqrTag(payload, '59'), 'TEST');
  assert.equal(khqrTag(payload, '58'), 'KH');
  assert.equal(khqrTag(payload, '54'), null);
  assert.equal(khqrTag('', '53'), null);
});

test('the QR currency is read from the payload, not assumed', () => {
  assert.equal(khqrCurrency('00020101021153031165802KH5904TEST6304ABCD'), 'KHR');
  assert.equal(khqrCurrency('00020101021153038405802KH5904TEST6304ABCD'), 'USD');
  assert.equal(khqrCurrency(''), 'USD');
});

test('delivery is free once the cigars pass $99, not at $99 itself', () => {
  assert.equal(deliveryFee(99, 3), 3);
  assert.equal(deliveryFee(99.01, 3), 0);
  assert.equal(deliveryFee(120, 7), 0);
  assert.equal(deliveryFee(40, 3), 3);
});

test('a pick up is never charged, whatever the subtotal', () => {
  assert.equal(deliveryFee(40, 0), 0);
  assert.equal(deliveryFee(120, 0), 0);
});

test('phone numbers are accepted however they are written', () => {
  const base = normalisePhone('012 345 678');
  assert.equal(normalisePhone('+855 012 345 678'), base);
  assert.equal(normalisePhone('855 12 345 678'), base);
  assert.equal(normalisePhone('12 345 678'), base);
  assert.equal(normalisePhone('012-345-678'), base);
  assert.equal(phoneMatches(base, '+855 012 345 678'), true);
});

test('a Telegram ID is tidied to @name', () => {
  assert.equal(normaliseTelegram('@cigarfan'), '@cigarfan');
  assert.equal(normaliseTelegram('cigarfan'), '@cigarfan');
  assert.equal(normaliseTelegram('https://t.me/cigarfan'), '@cigarfan');
  assert.equal(normaliseTelegram(' t.me/cigarfan/ '), '@cigarfan');
  assert.equal(normaliseTelegram(''), '');
});


test('an offer keeps its id and trims its fields', () => {
  const o = cleanOffer({ id: 'of-1', title: '  Weekly specials  ', when: ' Monday – Sunday ', price: ' from $4.99 ', order: '2' });
  assert.equal(o.id, 'of-1');
  assert.equal(o.title, 'Weekly specials');
  assert.equal(o.when, 'Monday – Sunday');
  assert.equal(o.order, 2);
  assert.equal(o.active, true);
});

test('a new offer gets an id and is on the site unless told otherwise', () => {
  const a = cleanOffer({ title: 'New' });
  assert.match(a.id, /^of-/);
  assert.equal(a.active, true);
  const b = cleanOffer({ title: 'Draft', active: false });
  assert.equal(b.active, false);
});

test('an offer image is null when empty', () => {
  assert.equal(cleanOffer({ title: 'x', image: '' }).image, null);
  assert.equal(cleanOffer({ title: 'x', image: '/images/x.jpg' }).image, '/images/x.jpg');
});
