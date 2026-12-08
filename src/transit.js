// Shipping-time estimates from distance, plus the "mail by" date for an arrive-by date.
// These follow the shape of each carrier's published service maps (days grow with distance from
// the origin). They are estimates, labelled as such in the app, and are replaced by a carrier's own
// answer when that carrier's API keys are added in Settings.

const CARRIERS = [
  { id: 'usps', name: 'USPS First-Class Mail', short: 'First-Class Mail', what: 'cards & letters', days: [[150, 2], [800, 3], [1700, 4], [Infinity, 5]], weekdays: 6 },
  { id: 'uspsga', name: 'USPS Ground Advantage', short: 'USPS Ground Advantage', what: 'packages', days: [[150, 2], [600, 3], [1400, 4], [Infinity, 5]], weekdays: 6 },
  { id: 'ups', name: 'UPS Ground', short: 'UPS Ground', what: 'packages', days: [[150, 1], [400, 2], [900, 3], [1700, 4], [Infinity, 5]], weekdays: 5 },
  { id: 'fedex', name: 'FedEx Ground', short: 'FedEx Ground', what: 'packages', days: [[150, 1], [400, 2], [900, 3], [1700, 4], [Infinity, 5]], weekdays: 5 },
];

const OFFSHORE = new Set(['AK', 'HI', 'PR', 'GU', 'VI', 'AS', 'MP', 'ALASKA', 'HAWAII', 'PUERTO RICO', 'GUAM']);

function miles(a, b) {
  const R = 3958.8;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// -> { miles, intl, est: { usps: {min,max,label} | null, ... } }
function estimate(origin, c) {
  if (!origin || c.lat == null || c.lng == null) return null;
  const dist = Math.round(miles(origin, c));
  const intl = Boolean(String(c.country || '').trim());
  const offshore = !intl && OFFSHORE.has(String(c.region || '').trim().toUpperCase());
  const est = {};
  for (const k of CARRIERS) {
    if (intl) {
      est[k.id] = k.id === 'usps' ? { min: 7, max: 28, label: '1–4 weeks' } : null;
      continue;
    }
    if (offshore) {
      est[k.id] = k.id.startsWith('usps') ? { min: 4, max: 6, label: '4–6 days' } : { min: 5, max: 8, label: '5–8 days' };
      continue;
    }
    const d = k.days.find(([max]) => dist <= max)[1];
    est[k.id] = { min: d, max: d, label: `${d} day${d === 1 ? '' : 's'}` };
  }
  return { miles: dist, intl, est };
}

// U.S. holidays when no carrier delivers ground mail (the ones that matter for cards).
function holidays(year) {
  return new Set([`${year}-01-01`, `${year}-07-04`, `${year}-12-25`]);
}
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Count back `days` delivery days from the arrive-by date. USPS delivers Monday to Saturday;
// UPS and FedEx Ground Monday to Friday. The day you drop it off doesn't count.
function mailBy(arrive, days, weekdays = 6) {
  const d = new Date(arrive.getFullYear(), arrive.getMonth(), arrive.getDate());
  let left = days;
  while (left > 0) {
    d.setDate(d.getDate() - 1);
    const wd = d.getDay();
    const works = wd !== 0 && (weekdays === 6 || wd !== 6) && !holidays(d.getFullYear()).has(iso(d));
    if (works) left--;
  }
  // You can't mail on a Sunday or holiday either: step back to the day before.
  while (d.getDay() === 0 || (weekdays === 5 && d.getDay() === 6) || holidays(d.getFullYear()).has(iso(d))) d.setDate(d.getDate() - 1);
  return d;
}

module.exports = { CARRIERS, estimate, miles, mailBy };
