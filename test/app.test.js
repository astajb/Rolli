// End to end: start Rolli on a scratch database, upload files through the real form, import them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rolli-test-'));
const app = require('../src/server');

let base;
let server;
let cookie = '';

test.before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

async function req(method, url, body, headers = {}) {
  const res = await fetch(base + url, { method, body, headers: { cookie, ...headers }, redirect: 'manual' });
  for (const c of res.headers.getSetCookie()) if (c.startsWith('rolli_user=')) cookie = c.split(';')[0];
  return res;
}
const form = (o) => new URLSearchParams(o);
const envline = (html) => ((html.match(/id="envline">([^<]*)</) || [])[1] || '').replace(/&amp;/g, '&');
const envrest = (html) => ((html.match(/id="envrest">(.*?)<\/div>/s) || [])[1] || '');
const fx = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name));

async function upload(name, buf, type = 'text/csv') {
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type }), name);
  return req('POST', '/import', fd);
}

test('pick a name', async () => {
  const r = await req('POST', '/users?next=/', form({ name: 'Jon' }));
  assert.equal(r.status, 302);
  assert.match(cookie, /rolli_user=\d+/);
});

test('upload a Google Contacts CSV, preview it, import it', async () => {
  const up = await upload('contacts.csv', fx('google-contacts.csv'));
  assert.equal(up.status, 302, await up.clone().text());
  const where = up.headers.get('location');
  assert.match(where, /^\/import\/\d+$/);

  const preview = await (await req('GET', where)).text();
  assert.match(preview, /Frank Aiello/);
  assert.match(preview, /Mr\. Frank Aiello/);
  assert.match(preview, /4 new/);
  assert.match(preview, /1 skipped/);
  assert.match(preview, /Import 4 contacts/);

  const done = await req('POST', where, form({ tag_all: 'Imported 2026' }));
  assert.equal(done.status, 302);
  const list = await (await req('GET', '/')).text();
  for (const n of ['Frank Aiello', 'Lucia Greco', 'Ana Martinez', 'Holbrook Pizza']) assert.match(list, new RegExp(n));
});

test('uploading the same file again finds the duplicates', async () => {
  const up = await upload('contacts.csv', fx('google-contacts.csv'));
  const preview = await (await req('GET', up.headers.get('location'))).text();
  assert.match(preview, /0 new/);
  assert.match(preview, /4 possible duplicates/);
  assert.match(preview, /Import 0 contacts/);
});

test('Excel semicolon CSV and a vCard import cleanly', async () => {
  for (const [name, type] of [['excel-semicolon.csv', 'text/csv'], ['contacts.vcf', 'text/vcard']]) {
    const up = await upload(name, fx(name), type);
    assert.equal(up.status, 302);
    const where = up.headers.get('location');
    await req('GET', where);
    assert.equal((await req('POST', where, form({}))).status, 302);
  }
  const list = await (await req('GET', '/')).text();
  assert.match(list, /Kate &amp; Tom Delaney/);
  assert.match(list, /Dominic Caruso/);
});

test('a bad file shows a clear message instead of crashing', async () => {
  const r = await upload('junk.csv', Buffer.from('foo,bar\n1,2\n'));
  assert.equal(r.status, 400);
  assert.match(await r.text(), /couldn(&#39;|')t find a name or address column/);
  const empty = await upload('empty.csv', Buffer.from(''));
  assert.equal(empty.status, 400);
});

test('envelopes and mail merge render for a tag; print log records it', async () => {
  const env = await (await req('GET', '/envelopes?tag=Imported%202026')).text();
  assert.match(env, /22 Larch Rd<br>Sayville, NY 11782/);
  assert.match(env, /Via Roma 31<br>Agrigento, AG 92100<br>ITALY/);
  assert.match(env, /Left out, no mailing address: .*Holbrook Pizza/);
  assert.match(env, /@page\{size:9\.5in 4\.125in/);

  const merge = await (await req('GET', '/merge?tag=Imported%202026')).text();
  assert.match(merge, /id="mergedata"/);
  assert.match(merge, /Holiday letter/);

  const ids = [...env.matchAll(/data-ids="([\d,]+)"/g)][0][1].split(',').map(Number);
  const log = await req('POST', '/print-log', JSON.stringify({ kind: 'envelope', ids }), { 'content-type': 'application/json' });
  assert.deepEqual(await log.json(), { logged: ids.length });
});

test('exports: Rolli CSV round-trips through the importer, Word CSV has fields', async () => {
  const out = await (await req('GET', '/export.csv')).text();
  assert.match(out, /^\uFEFF?Display Name,Contact Type,Title,First Name/);
  const { parseFile } = require('../src/importer');
  const back = parseFile(Buffer.from(out)).contacts;
  const aiello = back.find((c) => c.display_name === 'Frank Aiello');
  assert.equal(aiello.envelope_name, 'Mr. Frank Aiello');
  assert.equal(aiello.postal_code, '11782');
  assert.ok(aiello.tags.includes('Holiday cards'));

  const word = await (await req('GET', '/merge.csv?tag=Family')).text();
  assert.match(word, /EnvelopeName,Greeting,Title,FirstName,LastName,Suffix,Address1/);
  assert.match(word, /Mr\. Frank Aiello,Frank,Mr\.,Frank,Aiello,,22 Larch Rd/);
});

test('add, edit and delete a contact by hand', async () => {
  const r = await req('POST', '/c', form({ display_name: 'Kate & Tom Byrne', address_1: '1 Elm St', city: 'Holbrook', region: 'NY', postal_code: '11741', tags: 'Neighbors, Holiday cards' }));
  assert.equal(r.status, 302);
  const id = r.headers.get('location').match(/c=(\d+)/)[1];
  const page = await (await req('GET', `/?c=${id}`)).text();
  assert.equal(envline(page), 'Kate and Tom Byrne');
  assert.equal(envrest(page), '1 Elm St<br>Holbrook, NY 11741');
  assert.match(page, /Dear Kate and Tom,<\/span>/); // greeting filled in
  await req('POST', `/c/${id}`, form({ display_name: 'Kate & Tom Byrne', envelope_custom: '1', envelope_name: 'The Byrne Family', address_1: '1 Elm St', city: 'Holbrook', region: 'NY', postal_code: '11741', tags: 'Neighbors' }));
  assert.equal(envline(await (await req('GET', `/?c=${id}`)).text()), 'The Byrne Family');
  assert.equal((await req('POST', `/c/${id}/delete`)).status, 302);
  assert.equal((await req('GET', `/?c=${id}`)).status, 200);
});

test('v0.3: couple with titles, ultra formal style, landline and fax, own envelope line', async () => {
  const body = { kind: 'couple', p1_title: 'Mr.', p1_first: 'Robert', p1_last: 'Lopez', p2_title: 'Mrs.', p2_first: 'Kathy', p2_last: 'Lopez',
    couple_style: 'formal', envelope_custom: '0', address_1: '9 Oak St', city: 'Holbrook', region: 'NY', postal_code: '11741',
    phone: '(631) 555-3000', landline: '(631) 555-3001', fax: '(631) 555-3002', tags: 'Family' };
  const r = await req('POST', '/c', form(body));
  const id = r.headers.get('location').match(/c=(\d+)/)[1];
  let page = await (await req('GET', `/?c=${id}`)).text();
  assert.equal(envline(page), 'Mr. Robert and Mrs. Kathy Lopez');
  assert.match(page, /Robert &amp; Kathy Lopez/);
  assert.match(page, /555-3001/);
  assert.match(page, /555-3002/);
  await req('POST', `/c/${id}`, form({ ...body, couple_style: 'trad' }));
  assert.equal(envline(await (await req('GET', `/?c=${id}`)).text()), 'Mr. and Mrs. Robert Lopez');
  await req('POST', `/c/${id}`, form({ ...body, envelope_custom: '1', envelope_name: 'Mr. Robert and Kathy Lopez' }));
  assert.equal(envline(await (await req('GET', `/?c=${id}`)).text()), 'Mr. Robert and Kathy Lopez');
  // Switch styles from the card; the hand-written line comes back under "Your own".
  const sw = async (style) => (await req('POST', `/c/${id}/style`, JSON.stringify({ style }), { 'content-type': 'application/json', accept: 'application/json' })).json();
  assert.equal((await sw('trad')).envelope, 'Mr. and Mrs. Robert Lopez');
  assert.equal((await sw('casual')).greeting, 'Robert and Kathy');
  assert.equal((await sw('family')).envelope, 'The Lopez Family');
  const back = await sw('own');
  assert.equal(back.envelope, 'Mr. Robert and Kathy Lopez');
  assert.equal(back.style, 'own');
  assert.match(await (await req('GET', `/?c=${id}`)).text(), /data-style="own" class="on"/);
  const formPage = await (await req('GET', `/c/${id}/edit`)).text();
  assert.match(formPage, /name="envelope_custom" value="1" id="envcustom" checked/);
  // One widowed woman: title stays as chosen, marital status is kept.
  const w = await req('POST', '/c', form({ kind: 'person', p1_title: 'Mrs.', p1_first: 'Rose', p1_last: 'Greco', p1_marital: 'widowed', address_1: '1 A St', city: 'Holbrook', region: 'NY', postal_code: '11741' }));
  const wid = w.headers.get('location').match(/c=(\d+)/)[1];
  assert.equal(envline(await (await req('GET', `/?c=${wid}`)).text()), 'Mrs. Rose Greco');
});

test('v0.4: a couple with no last name borrows it, and Mr./Mrs., from a hand-written line', async () => {
  const { q } = require('../src/db');
  const id = q.create({ kind: 'couple', p1_first: 'Bridget', p2_first: 'Aaron', envelope_custom: '1', envelope_name: 'Mr. & Mrs. Aaron Schiavoni', address_1: '1 Lowell Rd', city: 'Sayville', region: 'NY', postal_code: '11782' }, [], null);
  const c = q.contact(id);
  assert.equal(c.p1_last, 'Schiavoni');
  assert.equal(c.p2_title, 'Mr.');
  assert.equal(c.p1_title, 'Mrs.');
  assert.equal(c.display_name, 'Bridget & Aaron Schiavoni');
  assert.equal(c.envelope_name, 'Mr. & Mrs. Aaron Schiavoni');
  assert.equal(q.setStyle(id, 'trad', null).envelope_name, 'Mr. and Mrs. Aaron Schiavoni');
  assert.equal(q.setStyle(id, 'formal', null).envelope_name, 'Mr. Aaron and Mrs. Bridget Schiavoni');
  const own = q.setStyle(id, 'own', null);
  assert.equal(own.envelope_name, 'Mr. & Mrs. Aaron Schiavoni');
  assert.equal(own.greeting, 'Aaron and Bridget');
});

test('backup downloads a real SQLite file', async () => {
  const r = await req('GET', '/data/backup');
  const buf = Buffer.from(await r.arrayBuffer());
  assert.equal(buf.subarray(0, 15).toString(), 'SQLite format 3');
});

test('v0.2: map data, rolodex, card sent, dark mode', async () => {
  const { q } = require('../src/db');
  q.setOrigin('Holbrook, NY 11741');
  q.setOriginGeo({ lat: 40.812, lng: -73.078, status: 'ok' });
  for (const c of q.mapRows()) {
    if (c.display_name === 'Frank Aiello') q.setGeo(c.id, ['22 Larch Rd', 'Sayville', 'NY', '11782', ''].join('|').toLowerCase(), { lat: 40.736, lng: -73.082, status: 'ok' });
    if (c.display_name === 'Lucia Greco') q.setGeo(c.id, ['Via Roma 31', 'Agrigento', 'AG', '92100', 'Italy'].join('|').toLowerCase(), { lat: 37.31, lng: 13.58, status: 'ok' });
  }
  const page = await (await req('GET', '/map')).text();
  const data = JSON.parse(page.match(/<script type="application\/json" id="mapdata">(.*?)<\/script>/s)[1]);
  assert.equal(data.origin.line, 'Holbrook, NY 11741');
  const aiello = data.contacts.find((c) => c.name === 'Frank Aiello');
  assert.equal(aiello.est.usps.max, 2);
  assert.equal(aiello.est.ups.max, 1);
  const greco = data.contacts.find((c) => c.name === 'Lucia Greco');
  assert.equal(greco.intl, true);
  assert.equal(greco.est.ups, null);

  assert.match(await (await req('GET', '/rolodex')).text(), /Allow 2 days for cards/);
  // A changed address goes back to the map queue.
  const id = aiello.id;
  const before = q.contact(id);
  await req('POST', `/c/${id}`, form({ ...before, tags: before.tags.join(', '), address_1: '23 Larch Rd' }));
  assert.equal(q.contact(id).geo_status, '');

  const rolo = await (await req('GET', `/rolodex?c=${id}`)).text();
  assert.match(rolo, /class="icard"/);
  assert.match(rolo, /Frank Aiello/);
  assert.match(rolo, /Holiday cards \d{4}/);
  await req('POST', `/sent/${id}`, form({ on: '1', next: '/rolodex' }));
  assert.match(await (await req('GET', `/rolodex?c=${id}`)).text(), /class="stamp-sent"/);
  await req('POST', `/sent/${id}`, form({ on: '0', next: '/rolodex' }));
  assert.doesNotMatch(await (await req('GET', `/rolodex?c=${id}`)).text(), /class="stamp-sent"/);

  const found = await req('GET', '/rolodex?q=greco');
  assert.match(found.headers.get('location'), /^\/rolodex\?c=\d+$/);

  const dark = await (await fetch(base + '/', { headers: { cookie: `${cookie}; rolli_theme=dark` } })).text();
  assert.match(dark, /data-theme="dark"/);
  for (const f of ['/vendor/leaflet/leaflet.js', '/fonts/fraunces-latin-700-normal.woff2', '/fonts/courier-prime-latin-400-normal.woff2', '/map.js']) {
    assert.equal((await req('GET', f)).status, 200, f);
  }
});

test('v0.4.1: two surnames in a hand-written line stay two surnames; old display names are rebuilt', async () => {
  const { q } = require('../src/db');
  const id = q.create({ kind: 'couple', p1_first: 'Albert', p2_first: 'Abby', envelope_custom: '1', envelope_name: 'Mr. Albert Mazliah & Ms. Abby LeCleir', address_1: '777 NW 2nd Ave', city: 'Miami', region: 'FL', postal_code: '33136' }, [], null);
  let c = q.contact(id);
  assert.equal(c.p1_last, 'Mazliah');
  assert.equal(c.p2_last, 'LeCleir');
  assert.equal(c.p1_title, 'Mr.');
  assert.equal(c.p2_title, 'Ms.');
  assert.equal(c.display_name, 'Albert Mazliah & Abby LeCleir');
  assert.equal(q.setStyle(id, 'formal', null).envelope_name, 'Mr. Albert Mazliah and Ms. Abby LeCleir');
  assert.equal(q.setStyle(id, 'casual', null).envelope_name, 'Albert Mazliah and Abby LeCleir');
  assert.equal(q.setStyle(id, 'family', null).envelope_name, 'The Mazliah and LeCleir Family');
  assert.equal(q.setStyle(id, 'own', null).envelope_name, 'Mr. Albert Mazliah & Ms. Abby LeCleir');
});
