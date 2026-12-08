// Turns addresses into map coordinates. U.S. addresses go to the U.S. Census Bureau geocoder;
// everything else, and anything Census can't place, goes to OpenStreetMap's Nominatim.
// Both are free and need no key. Nominatim asks for at most one request a second, so lookups
// run one at a time in the background.

const UA = 'Rolli/0.2 (self-hosted household rolodex; https://github.com/astajb/rolli)';
let fetcher = (...a) => fetch(...a);
const setFetch = (f) => { fetcher = f; };

const isUS = (c) => !String(c.country || '').trim();

function key(c) {
  return [c.address_1, c.city, c.region, c.postal_code, c.country].map((s) => String(s || '').trim().toLowerCase()).join('|');
}

async function getJson(url) {
  const res = await fetcher(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function census(line) {
  const u = new URL('https://geocoding.geo.census.gov/geocoder/locations/onelineaddress');
  u.search = new URLSearchParams({ address: line, benchmark: 'Public_AR_Current', format: 'json' });
  const j = await getJson(u);
  const m = j && j.result && j.result.addressMatches && j.result.addressMatches[0];
  return m ? { lat: Number(m.coordinates.y), lng: Number(m.coordinates.x) } : null;
}

async function nominatim(params) {
  const u = new URL('https://nominatim.openstreetmap.org/search');
  u.search = new URLSearchParams({ format: 'jsonv2', limit: '1', ...params });
  const j = await getJson(u);
  return Array.isArray(j) && j[0] ? { lat: Number(j[0].lat), lng: Number(j[0].lon) } : null;
}

// -> { lat, lng, status: 'ok' | 'approx' } or { status: 'fail' }
async function geocode(c) {
  if (c.line) {
    const line = String(c.line).trim();
    const hit = (/\b\d{5}\b/.test(line) || /,\s*[A-Z]{2}\b/.test(line) ? await census(line) : null) || await nominatim({ q: line });
    return hit ? { ...hit, status: 'ok' } : { status: 'fail' };
  }
  const street = [c.address_1].filter(Boolean).join(' ');
  const cityLine = [c.city, c.region, c.postal_code].filter(Boolean).join(' ');
  if (!street && !cityLine) return { status: 'fail' };
  if (isUS(c) && street) {
    const hit = await census(`${street}, ${cityLine}`);
    if (hit) return { ...hit, status: 'ok' };
  }
  const country = isUS(c) ? 'United States' : c.country;
  if (street) {
    const hit = await nominatim({ q: [street, c.city, c.region, c.postal_code, country].filter(Boolean).join(', ') });
    if (hit) return { ...hit, status: 'ok' };
  }
  // Street not found: settle for the town or ZIP, so the pin is at least in the right place.
  const town = await nominatim({ q: [c.city, c.region, c.postal_code, country].filter(Boolean).join(', ') });
  if (town) return { ...town, status: 'approx' };
  return { status: 'fail' };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Background worker: geocode one waiting contact (and the shipping origin) at a time.
function startQueue({ q, interval = 1200, log = console }) {
  if (process.env.GEOCODE === 'off') return { stop() {} };
  let stopped = false;
  let backoff = 0;
  (async function loop() {
    while (!stopped) {
      let did = false;
      try {
        const origin = q.originNeedingGeocode();
        if (origin) {
          const r = await geocode(origin);
          q.setOriginGeo(r);
          did = true;
        } else {
          const c = q.nextToGeocode();
          if (c) {
            const r = await geocode(c);
            q.setGeo(c.id, key(c), r);
            did = true;
          }
        }
        backoff = 0;
      } catch (e) {
        backoff = Math.min((backoff || 5000) * 2, 300000);
        log.warn(`Rolli: map lookup failed (${e.message}). Trying again in ${Math.round(backoff / 1000)}s.`);
      }
      await sleep(backoff || (did ? interval : 5000));
    }
  })();
  return { stop() { stopped = true; } };
}

module.exports = { geocode, startQueue, key, setFetch };
