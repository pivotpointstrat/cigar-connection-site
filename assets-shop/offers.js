// Cigar Connection — the "Current offers" cards.
//
// The offers are edited in the shop admin and served from /api/offers. The
// pages carry the same cards in their HTML as a fallback for no-JS readers;
// when an offer is added, changed or switched off in the admin this replaces
// them with what the store holds. No offers at all hides the section.
const grid = document.getElementById('offers-grid');
if (grid) {
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const body = (text) =>
    String(text || '')
      .split('\n')
      .filter((l) => l.trim())
      .map(esc)
      .join('<br />');

  const card = (o) => `
    <div class="offer">
      ${o.image ? `<img src="${esc(o.image)}" alt="${esc(o.alt || o.title || '')}" loading="lazy" decoding="async" />` : ''}
      <div class="offer-body">
        ${o.when ? `<p class="offer-when">${esc(o.when)}</p>` : ''}
        <h3>${esc(o.title)}</h3>
        ${o.price ? `<p class="offer-price">${esc(o.price)}</p>` : ''}
        ${o.body ? `<p>${body(o.body)}</p>` : ''}
        ${o.fine ? `<p class="offer-fine">${esc(o.fine)}</p>` : ''}
      </div>
    </div>`;

  fetch('/api/offers')
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error('offers unavailable'))))
    .then(({ offers }) => {
      if (!offers || !offers.length) {
        const section = grid.closest('section');
        if (section) section.hidden = true;
        return;
      }
      grid.innerHTML = offers.map(card).join('');
      // A tall poster is unreadable squeezed into the side column: give it the
      // full width on top of its own card.
      grid.querySelectorAll('.offer img').forEach((img) => {
        const fit = () => {
          if (img.naturalHeight && img.naturalHeight > img.naturalWidth * 1.05) {
            img.closest('.offer').classList.add('offer--stack');
          }
        };
        if (img.complete) fit();
        else img.addEventListener('load', fit);
      });
    })
    .catch(() => {
      // Keep the cards already in the page.
    });
}
