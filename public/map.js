(() => {
  const D = JSON.parse(document.getElementById('mapdata').textContent);
  const el = document.getElementById('map');
  if (!window.L || !el) return;

  const map = L.map(el, { zoomControl: true, worldCopyJump: true }).setView([39.5, -98.35], 4);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const band = (n) => (n == null ? 'dn' : n <= 1 ? 'd1' : n === 2 ? 'd2' : n === 3 ? 'd3' : n <= 5 ? 'd4' : 'd6');
  let layer = (document.querySelector('input[name=layer]:checked') || {}).value || 'usps';
  let picked = D.focus || null;

  // Home pin
  if (D.origin) {
    L.marker([D.origin.lat, D.origin.lng], {
      icon: L.divIcon({ className: '', html: '<span class="homepin" title="Shipping from"><svg viewBox="0 0 24 24"><path d="M3 11l9-7 9 7v9H3z"/></svg></span>', iconSize: [26, 26], iconAnchor: [13, 13] }),
      keyboard: false, zIndexOffset: 1000,
    }).addTo(map).bindTooltip('Shipping from: ' + D.origin.line);
  }

  const markers = new Map();
  function iconFor(c) {
    const e = c.est && layer !== 'none' ? c.est[layer] : null;
    const n = e ? e.max : null;
    const text = layer === 'none' || !c.est ? '' : !e ? '–' : e.max >= 7 ? 'wk' : String(e.max);
    const cls = layer === 'none' || !c.est ? 'dplain' : band(n);
    const size = c.id === picked ? 34 : 28;
    return L.divIcon({
      className: '',
      html: `<span class="pin ${cls}${c.id === picked ? ' on' : ''}${c.approx ? ' approx' : ''}">${text}</span>`,
      iconSize: [size, size], iconAnchor: [size / 2, size / 2],
    });
  }
  for (const c of D.contacts) {
    const m = L.marker([c.lat, c.lng], { icon: iconFor(c), title: c.name, riseOnHover: true }).addTo(map);
    m.on('click', () => pick(c.id));
    markers.set(c.id, m);
  }

  const card = document.getElementById('mapcard');
  function showCard() {
    const c = D.contacts.find((x) => x.id === picked);
    if (!c) { card.hidden = true; return; }
    const rows = D.carriers.map((k) => {
      const e = c.est && c.est[k.id];
      const val = !c.est ? 'Set your address' : e ? e.label : (c.intl ? 'International service only' : '—');
      return `<div class="mrow${k.id === layer ? ' on' : ''}"><span>${esc(k.name)}</span><b>${esc(val)}</b></div>`;
    }).join('');
    card.innerHTML = `
      <button class="x" aria-label="Close">×</button>
      <b class="serif mname">${esc(c.name)}</b>
      <span class="muted small">${esc(c.town)}${c.miles != null ? ` · ${c.miles.toLocaleString()} mi` : ''}${c.approx ? ' · town only' : ''}</span>
      <div class="mrows">${rows}</div>
      <div class="row"><a class="btn small" href="/rolodex?c=${c.id}">Open card</a><a class="btn small ghost" href="/envelopes?ids=${c.id}">Envelope</a></div>`;
    card.hidden = false;
    card.querySelector('.x').onclick = () => { picked = null; refresh(); };
  }
  function refresh() {
    for (const c of D.contacts) markers.get(c.id).setIcon(iconFor(c));
    showCard();
    planner();
  }
  function pick(id) {
    picked = id;
    refresh();
  }
  document.querySelectorAll('input[name=layer]').forEach((r) => r.addEventListener('change', () => { layer = r.value; refresh(); }));

  // Start on the U.S. contacts and home; far-away ones are one zoom-out away.
  const near = D.contacts.filter((c) => !c.intl).map((c) => [c.lat, c.lng]);
  if (D.origin) near.push([D.origin.lat, D.origin.lng]);
  const pts = near.length ? near : D.contacts.map((c) => [c.lat, c.lng]);
  if (pts.length === 1) map.setView(pts[0], 11);
  else if (pts.length) map.fitBounds(pts, { padding: [50, 50], maxZoom: 12 });
  if (picked && markers.get(picked)) map.setView(markers.get(picked).getLatLng(), 12);

  const Fit = L.Control.extend({
    onAdd() {
      const b = L.DomUtil.create('button', 'fitbtn');
      b.type = 'button'; b.title = 'Show everyone'; b.setAttribute('aria-label', 'Show everyone on the map');
      b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
      L.DomEvent.on(b, 'click', (e) => { L.DomEvent.stop(e); const all = D.contacts.map((c) => [c.lat, c.lng]); if (D.origin) all.push([D.origin.lat, D.origin.lng]); if (all.length) map.fitBounds(all, { padding: [40, 40] }); });
      return b;
    },
  });
  new Fit({ position: 'topleft' }).addTo(map);

  // --- mail-by planner (same rules as the server: USPS Mon–Sat, UPS/FedEx Mon–Fri) ---------
  const arrive = document.getElementById('arrive');
  const out = document.getElementById('mailby');
  const outText = document.getElementById('mailby-text');
  const note = document.getElementById('mailby-note');
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const isHoliday = (d) => [`${d.getFullYear()}-01-01`, `${d.getFullYear()}-07-04`, `${d.getFullYear()}-12-25`].includes(iso(d));
  function mailBy(dt, days, week) {
    const d = new Date(dt);
    let left = days;
    while (left > 0) {
      d.setDate(d.getDate() - 1);
      const wd = d.getDay();
      if (wd !== 0 && (week === 6 || wd !== 6) && !isHoliday(d)) left--;
    }
    while (d.getDay() === 0 || (week === 5 && d.getDay() === 6) || isHoliday(d)) d.setDate(d.getDate() - 1);
    return d;
  }
  const fmt = (d) => d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  (function defaultDate() {
    const t = new Date();
    const xmas = new Date(t.getFullYear(), 11, 22);
    const d = t.getMonth() >= 10 && t < xmas ? xmas : new Date(t.getFullYear(), t.getMonth(), t.getDate() + 14);
    arrive.value = iso(d);
  })();
  function planner() {
    if (!arrive) return;
    const k = D.carriers.find((x) => x.id === (layer === 'none' ? 'usps' : layer));
    if (!D.origin) { out.textContent = '—'; note.textContent = 'Set where you ship from first.'; return; }
    const [y, m, d] = arrive.value.split('-').map(Number);
    if (!y) return;
    const target = new Date(y, m - 1, d);
    const domestic = D.contacts.filter((c) => !c.intl && c.est && c.est[k.id]);
    const intl = D.contacts.filter((c) => c.intl && c.est && c.est[k.id]);
    outText.textContent = `Send ${k.short} by`;
    if (!domestic.length && !intl.length) { out.textContent = '—'; note.textContent = 'No contacts on the map yet.'; return; }
    const worst = domestic.length ? Math.max(...domestic.map((c) => c.est[k.id].max)) : 0;
    const when = mailBy(target, worst, k.weekdays);
    out.textContent = domestic.length ? fmt(when) : '—';
    const today = new Date(); today.setHours(0, 0, 0, 0);
    let msg = domestic.length ? `Slowest U.S. contact: ${worst} day${worst === 1 ? '' : 's'}.` : '';
    if (domestic.length && when < today) msg += ' That date has passed, so some may arrive late.';
    if (intl.length) {
      const iw = mailBy(target, Math.max(...intl.map((c) => c.est[k.id].max)), k.weekdays);
      msg += ` International (${intl.length}): allow up to 4 weeks, so mail by ${fmt(iw)}.`;
    }
    note.textContent = msg.trim();
  }
  arrive && arrive.addEventListener('change', planner);
  refresh();
})();
