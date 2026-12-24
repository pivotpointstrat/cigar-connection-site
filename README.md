# Cigar Connection — website

Cigar lounge and walk-in humidor upstairs at Paparazzi Bar & Kitchen,
179 E0 Preah Sisowath Quay, Riverside, Phnom Penh.

Static site — plain HTML/CSS, no build step. Open `index.html` and it works.

## Pages
- `index.html` — home: hero, the humidor, the room, gallery, cigars, current offers, find us
- `the-lounge.html` — what the room is like
- `cigars.html` — the walk-in humidor and the houses we carry
- `private-hire.html` — reserving the lounge for a group
- `visit.html` — hours, address, how to find the stairs
- `shop.html`, `cart.html`, `checkout.html` — the online humidor, cart and checkout (see below)
- `admin.html` — the lounge's admin: orders, the humidor, shop hours
- `legal.html` — terms of sale, delivery and returns, privacy, age policy (linked from every footer)
- `404.html` — not-found page

## Deploying
Any static host. GitHub Pages serves `main` directly (this repo).
For form handling, Netlify would be the natural next step.

## Facts needing client confirmation
Items still pending are marked in the HTML as `<!-- TBC: ... -->` comments,
so they never show to a visitor. See `CLIENT-CONTENT-REQUEST.md`.

## Shop pages: the parchment theme
The shop, cart and checkout (`shop.html`, `cart.html`, `checkout.html`) wear a
cream parchment theme (`assets-shop/parchment.css`), scoped to `.shop-wrap` so
the dark header and footer keep their own colours. Approved by the client on
2026-12-21. The reason: the previous black-and-gold shop was too close to the
Sticks 'n' Smokes product pages (near-identical near-black background and gold
accents). The admin wears the same parchment (it has no header of its own); the
brochure pages stay in the dark theme. Product photos are shown whole: the card
media is square with `object-fit: contain`, and clicking a photo opens a
lightbox (`shop.html#lightbox`) that magnifies 2x and 3x on click, Esc or the X
to close.

## Shop API (`netlify/functions/api.mjs`)

One Netlify function serves the catalogue, the cart re-price, the fee, the
checkout, the order lookup and the admin. The shop reads the humidor only from
`/api/products`; there is no copy of the list in the page, so a stale catalogue
can never be shown.

### Rules the API holds to
- Stock is counted per product across the whole cart: two lines of the same
  cigar, or a box plus singles, add up before the stock is checked. Stock is
  counted in cigars, a box is `box_of` cigars, and the box size is stored on the
  order line so a later edit to `box_of` cannot change an old order.
- The minimum order is $25 of cigars (delivery not counted), `MIN_ORDER`.
  Delivery is free once the cigars alone pass $99 (`FREE_DELIVERY_OVER`), in
  Phnom Penh and outside; the fee becomes 0, the 15 km check still runs and the
  order line records `fee: 0, free: true`. `deliveryFee()` holds the rule and
  the unit tests cover the $99 boundary.
- A dropped pin is looked up in reverse (Nominatim) so the fee answer carries
  `pinAddress`, the nearest street, sangkat and khan. The checkout fills the
  address box from it when the customer has not typed one, shows the pin as a
  Google Maps link, and has a "Copy for Grab" block (name, phone, address,
  landmark, pin link, distance). The admin has the same block and map link on
  each order, and the Telegram alert carries the link.
- The checkout sends the total the customer saw (`expectedTotal`). If a price
  or the fee moved since the page loaded, the order is refused with 409 and the
  new total, and the page redraws the cart instead of charging it.
- The idempotency key is tied to the phone on the order: the same key with the
  same phone answers with the first order, with another phone it is refused.
- Status only moves along the steps the admin buttons show: awaiting_payment to
  paid or cancelled; paid to delivering, refunded or cancelled; delivering to
  delivered or refunded; delivered to refunded.
- Writes to the catalogue and the stock run under a blob lock (`withLock`), so
  two requests cannot both see the last cigar. A paid order that the humidor
  could not fully cover records `stockShort` on itself.
- Limits per connection: 10 accepted orders per 10 minutes, 10 wrong admin
  passwords per 15 minutes, 30 failed order lookups per 10 minutes. Only
  failures count for lookups, so the 12-second status poll is never throttled.
- `netlify/functions/cleanup.mjs` runs at 03:00 UTC daily: it deletes `rl:*`,
  stale `lock:*` and `idem:*` older than 7 days. Orders are never deleted.
- `netlify.toml` sets CSP, nosniff, Referrer-Policy, X-Frame-Options and
  Permissions-Policy on every page.
- The payment QR is a KHQR payload in the `KHQR_STATIC_PAYLOAD` environment
  variable, never in the code. The payload carries its own currency (tag 53):
  a riel QR (116) cannot be paid in dollars, so the checkout used to show the
  riel amount, converted at `KHQR_KHR_RATE` (default 4000). The shop now pays
  in dollars: `KHQR_STATIC_PAYLOAD` holds the same merchant QR with currency
  tag 53 set to 840 (USD) and the CRC tag 63 recomputed. The checkout reads the
  currency from the payload, so if a riel QR is ever put back the riel amount
  would come back with it. The payer name comes from `KHQR_PAYEE_NAME`, and the
  account name printed on the QR comes from the payload itself.

### Checkout fields
The checkout asks for a phone number and a Telegram ID. The Telegram ID is
optional, arrives as `@name`, `name` or a `t.me` link, and is stored as
`@name` on the order, shown on the admin row and added to the Telegram alert.
There is no email field: receipts are not emailed any more (the old
`customer.email` paths still run for any legacy order that has one).
Phone numbers are not strict: `012 345 678`, `12 345 678`, `+855 12 345 678`
and `+855 012 345 678` all land on the same stored number.

### Tests
`npm test` runs `tests/pricing.test.mjs`: duplicate cart lines, boxes over
stock, held stock, re-price notes, old order lines without `units`, phone
formats, Telegram IDs and the KHQR currency rules.

## Print pieces: the shop QR (`print/`)
`print/shop-qr.svg` and `shop-qr.png` encode https://cigarconnectionpp.com/shop
(Netlify serves the shop on /shop as well as /shop.html). The two print-ready
PDFs are rendered from the HTML beside them with Chromium print-to-PDF:
`shop-qr-poster-a4.pdf` (A4 poster) and `shop-qr-table-a5.pdf` (A5 landscape
table card). Both use the shop parchment palette; the QR is an SVG path, so it
stays sharp at any size. After editing the HTML, re-render by opening it and
calling Page.printToPDF with printBackground and preferCSSPageSize. Check a new
code with a decode (jsQR) before sending it to a printer.
