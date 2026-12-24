# Cigar Connection — status and launch checklist

Updated 21 December 2026. Live: https://cigarconnectionpp.com · Shop: /shop (and /shop.html)

## Where the build stands

- 23 cigars in the humidor, all with a photo and a description. 20 in stock, 3 at zero (Excalibur Robusto Grande, Skull 77 Unico, D8 Pirámides Palo Alto).
- Prices, sizes, strengths, origins and notes loaded from the cards. Two box prices are set: D8 (box of 20, $459) and Excalibur (box of 10, $139).
- Checkout: name, phone (any format), Telegram ID, delivery by pin or outside Phnom Penh or pickup, note, age confirmation. Minimum $25 of cigars, delivery free over $99, $3 in Phnom Penh (15 km), $7 outside, pickup free.
- Payment: live KHQR in USD (payload currency tag switched from KHR 116 to USD 840, CRC recomputed), pay screen shows dollars only, payee PAPARAZZI BAR AND KITCHEN.
- Admin: orders list, status flow (paid → delivering → delivered, refund with note), humidor editor (add, edit, hide, delete, stock adjust), shop hours and pause, Copy for Grab per order, map link.
- Telegram alert to the lounge on every new order; both the checkout and the admin have Copy for Grab with the pin link.
- Print pieces: A4 poster, A5 table card, vector QR and 1240px PNG in `print/`, all pointing to https://cigarconnectionpp.com/shop; both previews decode so.
- Shop page is parchment on 4 pages (shop, cart, checkout, admin), cart pill radiates with a count bubble, standing cart bar, photo lightbox at 100/200/300%.
- Tests: 17/17 (`npm test`).

## Live data right now

- Orders: 1. CC-20261221-XWND, Paul Jaemsen, $44.45, Enclave Habano + Hemingway Classic, delivery 1.11 km. Status awaiting_payment, "I have paid" tapped 08:12:52 UTC. Placed before the USD switch, so it was presented in riel (177,800 riel at 4000).
- Shop hours: 12:00–22:00, not paused. Payment: live USD. Min order $25, free delivery over $99.
- Shop is indexed now, in the nav (Order Online pill) and in the sitemap; the legal page is live.

## Checklist

### P0 — do before the shop link is promoted

- [ ] **Test the USD KHQR with a real payment.** The payload was changed to currency 840; nobody has paid with it yet. Do one small order, scan with ABA, confirm the money lands and the name matches. If ABA rejects it, generate a USD static QR in the ABA app and send it; the swap is one env var.
- [ ] **Work order CC-20261221-XWND (Paul Jaemsen, $44.45).** Check the bank for the riel payment, then mark paid in admin (stock decrements) or call him. It is sitting in awaiting_payment with a paid claim.
- [ ] **Rotate the Cigar Connection bot token** (it was pasted in chat on 20 Dec). BotFather /revoke or /token, set it in Netlify env, redeploy, place a test order and confirm the alert still arrives.
- [ ] **Add the lounge to the Telegram alert.** TELEGRAM_CHAT_ID is only 8531617023 (yours). The manager or lounge group has to press Start on @cigar_connection_bot (or add it to a group), then read getUpdates and set the chat id(s) comma-separated.
- [ ] **Fix the public bot links.** Every page and the JSON-LD link t.me/cigarconnectionpp_bot (a real bot named "Cigar Connection"), but nothing answers it. Either wire it (hours, order status, "talk to the lounge") or point the links to @cigar_connection_bot and drop the rest.
- [x] **Legal pages built** (`legal.html`): terms of sale, delivery and returns, privacy, age policy. Linked from every footer. Still to do: add a short "By placing this order you agree to the terms" line and a legal link at checkout.
- [x] **Shop unhidden:** noindex removed from shop.html (cart/checkout stay noindex), Order Online pill in the nav on all 8 pages, in the footer and on cigars.html, /shop and legal.html in sitemap.xml. Still to do: submit the sitemap in Search Console.

### P1 — before real traffic

- [ ] **Analytics.** Nothing measures the funnel today. Add GA4 or Plausible, with add-to-cart, checkout start, order placed and claimed paid events.
- [ ] **Confirm the three sold-out items** (Excalibur, Skull 77, D8) are really at zero.
- [ ] **Box prices missing:** Skull 77 shows a box at $341 and White Label $429 (member $308.95) on the cards but the box count is not printed. Give me the counts (15? 20?) and I will add them.
- [ ] **Confirm the strength dots** read off the hand-written cards: Taino Corona Gorda (Medium) vs Toro (Medium-Full), Warped Isla del Cocodrilo (Medium), Hemingway Classic (Medium), White Label (Medium), Skull 77 (Medium), D8 (Medium-Full), Enclave (Medium-Full). These are the least reliable field on the site.
- [ ] **Excalibur size.** The card only says "Robusto Grande"; no inch x ring. Confirm or leave as is.
- [ ] **Checkout has no email any more.** Decide how the customer gets a receipt: the confirmation page shows the order number, and the lounge messages them on Telegram. Do you want a WhatsApp/Telegram receipt from the lounge, or a printable receipt?
- [ ] **Confirm shop hours.** The admin now says 12:00–22:00 (it was 11:00–23:00); the site says Mon–Sat 11am–11pm. Which is right for online orders?
- [ ] **Exercise the full status flow once** on a test order: paid → delivering → delivered → refund, and confirm stock, Telegram and refund behaviour after the recent changes.
- [ ] **Client facts still marked TBC in the HTML** (9 comments): do the two offers run daily; the entrance route; lounge hours vs Paparazzi; private-hire capacity and notice; walk-ins vs booking; dress code; brand list on cigars.html; original logo file; Instagram.
- [ ] **Admin order list loads every order.** Fine at one order; add paging or an archive when it reaches a couple of hundred.
- [ ] **Order retention policy.** cleanup.mjs never deletes orders today; decide a rule (for example unpaid 90 days, paid kept for the accountant) and I will apply it.
- [ ] **CSV export for orders.** No download today. Add a "Download orders CSV" button to the admin for the accountant.
- [ ] **Admin login.** One shared password and no named users. Add per-user logins before anyone other than you gets the admin.

### P2 — after launch

- [ ] Khmer and Chinese for the shop copy (the audience is expats plus locals).
- [ ] Collection and brand pages for search (today the shop is one page and noindex).
- [ ] Automatic Grab booking (today it is Copy for Grab and a manual booking).
- [ ] Gift note and gift wrap option.
- [ ] Re-order reminder for a customer who bought before.
- [ ] Remove the unused Resend email plumbing from the function, or repurpose it (for example a daily digest to the lounge).

## Verify commands

```
cd /opt/data/projects/pivot-point/cigar-connection
npm test                                            # 17/17
curl -s https://cigarconnectionpp.com/api/config    # minOrder 25, freeDeliveryOver 99, payment.currency USD
```
