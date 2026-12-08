const test = require('node:test');
const assert = require('node:assert/strict');
const { estimate, mailBy, miles } = require('../src/transit');
const { parseBirthday, upcoming } = require('../src/dates');
const geo = require('../src/geo');

const HOLBROOK = { lat: 40.812, lng: -73.078 };

test('distance is sane', () => {
  const sayville = { lat: 40.736, lng: -73.082 };
  assert.ok(Math.abs(miles(HOLBROOK, sayville) - 5.2) < 1);
  assert.ok(Math.abs(miles(HOLBROOK, { lat: 32.715, lng: -117.161 }) - 2440) < 60);
});

test('estimates grow with distance and handle international and offshore', () => {
  const local = estimate(HOLBROOK, { lat: 40.736, lng: -73.082, country: '' });
  assert.equal(local.est.usps.max, 2);
  assert.equal(local.est.ups.max, 1);
  const sd = estimate(HOLBROOK, { lat: 32.715, lng: -117.161, country: '' });
  assert.equal(sd.est.usps.max, 5);
  assert.equal(sd.est.fedex.max, 5);
  const chicago = estimate(HOLBROOK, { lat: 41.878, lng: -87.63, country: '' });
  assert.equal(chicago.est.ups.max, 3);
  const italy = estimate(HOLBROOK, { lat: 37.31, lng: 13.58, country: 'Italy' });
  assert.equal(italy.intl, true);
  assert.equal(italy.est.usps.label, '1–4 weeks');
  assert.equal(italy.est.ups, null);
  const hi = estimate(HOLBROOK, { lat: 21.3, lng: -157.85, region: 'HI', country: '' });
  assert.equal(hi.est.usps.label, '4–6 days');
  assert.equal(estimate(null, { lat: 1, lng: 1 }), null);
});

test('mail-by counts back delivery days, skipping Sundays, Saturdays for ground, and Christmas', () => {
  const f = (d) => d.toISOString().slice(0, 10);
  // Arrive Fri Dec 18 2026, 2 USPS days -> mail Wed Dec 16
  assert.equal(f(mailBy(new Date(2026, 11, 18), 2, 6)), '2026-12-16');
  // Arrive Mon Dec 21, 2 USPS days -> Sat 19 counts, Fri 18 -> mail Fri Dec 18
  assert.equal(f(mailBy(new Date(2026, 11, 21), 2, 6)), '2026-12-18');
  // Arrive Mon Dec 21, 2 UPS days (Mon–Fri) -> Fri 18, Thu 17 -> mail Thu
  assert.equal(f(mailBy(new Date(2026, 11, 21), 2, 5)), '2026-12-17');
  // Arrive Sat Dec 26, 1 USPS day -> no delivery on Christmas, so mail Thu Dec 24
  assert.equal(f(mailBy(new Date(2026, 11, 26), 1, 6)), '2026-12-24');
  // Arrive Mon Dec 28, 1 UPS day -> mail Thu Dec 24 (Fri 25 holiday, weekend skipped)
  assert.equal(f(mailBy(new Date(2026, 11, 28), 1, 5)), '2026-12-24');
});

test('birthdays in every common shape', () => {
  assert.deepEqual(parseBirthday('Mar 14'), { month: 3, day: 14 });
  assert.deepEqual(parseBirthday('March 14, 1958'), { month: 3, day: 14 });
  assert.deepEqual(parseBirthday('1958-03-14'), { month: 3, day: 14 });
  assert.deepEqual(parseBirthday('--08-15'), { month: 8, day: 15 });
  assert.deepEqual(parseBirthday('3/17/1980'), { month: 3, day: 17 });
  assert.equal(parseBirthday('someday'), null);
  const list = upcoming([{ birthday: 'Dec 14' }, { birthday: 'Jan 3' }, { birthday: 'Jul 2' }], new Date(2026, 11, 8), 60);
  assert.deepEqual(list.map((b) => b.days), [6, 26]);
});

test('geocoding: Census first for U.S., Nominatim for abroad and as a fallback', async () => {
  const calls = [];
  geo.setFetch(async (url) => {
    calls.push(String(url));
    const u = new URL(url);
    if (u.host.includes('census')) {
      const hit = u.searchParams.get('address').includes('22 Larch');
      return { ok: true, json: async () => ({ result: { addressMatches: hit ? [{ coordinates: { x: -73.08, y: 40.73 } }] : [] } }) };
    }
    const q = u.searchParams.get('q');
    if (q.includes('Via Roma')) return { ok: true, json: async () => [{ lat: '37.31', lon: '13.58' }] };
    if (q.startsWith('1 Made Up')) return { ok: true, json: async () => [] };
    if (q.includes('Bohemia')) return { ok: true, json: async () => [{ lat: '40.77', lon: '-73.11' }] };
    return { ok: true, json: async () => [] };
  });
  assert.deepEqual(await geo.geocode({ address_1: '22 Larch Rd', city: 'Sayville', region: 'NY', postal_code: '11782' }), { lat: 40.73, lng: -73.08, status: 'ok' });
  assert.deepEqual(await geo.geocode({ address_1: 'Via Roma 31', city: 'Agrigento', country: 'Italy' }), { lat: 37.31, lng: 13.58, status: 'ok' });
  const approx = await geo.geocode({ address_1: '1 Made Up Ln', city: 'Bohemia', region: 'NY', postal_code: '11716' });
  assert.equal(approx.status, 'approx');
  assert.deepEqual(await geo.geocode({ address_1: '', city: '', postal_code: '' }), { status: 'fail' });
  assert.ok(calls.every((c) => c.startsWith('https://')));
});
