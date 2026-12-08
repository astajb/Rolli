const path = require('path');
const fs = require('fs');
const os = require('os');
const express = require('express');
const multer = require('multer');
const { q, FIELDS, backupTo, restoreFrom, purge } = require('./db');
const { parseFile, review } = require('./importer');
const geo = require('./geo');
const transit = require('./transit');
const { upcoming } = require('./dates');
const csv = require('./csv');
const v = require('./views');

const PORT = Number(process.env.PORT) || 3000;
const COOKIE = 'rolli_user';
const MAX_IMPORT = Number(process.env.MAX_IMPORT_MB || 10) * 1024 * 1024;

const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');
app.use(express.urlencoded({ extended: false, limit: '100kb', parameterLimit: 5000 }));
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h' }));
// Map library and fonts are served from the app itself, so nothing loads from a CDN.
const mod = (p) => path.join(path.dirname(require.resolve(`${p}/package.json`)));
app.use('/vendor/leaflet', express.static(path.join(mod('leaflet'), 'dist'), { maxAge: '7d' }));
app.use('/fonts', express.static(path.join(mod('@fontsource/fraunces'), 'files'), { maxAge: '30d' }));
app.use('/fonts', express.static(path.join(mod('@fontsource/courier-prime'), 'files'), { maxAge: '30d' }));

// Light or dark, remembered per browser.
app.use((req, res, next) => {
  const theme = /(?:^|;\s*)rolli_theme=dark/.test(req.headers.cookie || '') ? 'dark' : 'light';
  const send = res.send.bind(res);
  res.send = (body) => send(typeof body === 'string' && theme === 'dark' && body.startsWith('<!doctype html>')
    ? body.replace('data-theme="light"', 'data-theme="dark"').replace('content="#ffffff"', 'content="#14171C"')
    : body);
  next();
});

const uploadImport = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_IMPORT, files: 1 } }).single('file');
const uploadBackup = multer({ dest: os.tmpdir(), limits: { fileSize: 500 * 1024 * 1024, files: 1 } }).single('file');

// --- helpers ---------------------------------------------------------------------

const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanML = (s, max) => String(s ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const safeNext = (n) => (typeof n === 'string' && n.startsWith('/') && !n.startsWith('//') ? n : '/');
const asList = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);

function readCookie(req, name) {
  const m = (req.headers.cookie || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
}

// One-shot message shown after a redirect.
function flash(res, text, kind = 'good') {
  res.append('Set-Cookie', `rolli_flash=${encodeURIComponent(JSON.stringify({ text, kind }))}; Path=/; Max-Age=30; SameSite=Lax`);
}
function takeFlash(req, res) {
  const raw = readCookie(req, 'rolli_flash');
  if (!raw) return null;
  res.append('Set-Cookie', 'rolli_flash=; Path=/; Max-Age=0; SameSite=Lax');
  try { return JSON.parse(raw); } catch { return null; }
}

const tagList = (s) => [...new Set(String(s || '').split(',').map((t) => clean(t, 40)).filter(Boolean))].slice(0, 30);

function contactFromBody(b) {
  const c = {};
  const one = (v) => (Array.isArray(v) ? v.at(-1) : v);
  for (const f of FIELDS) c[f] = f === 'notes' ? cleanML(one(b[f]), 2000) : clean(one(b[f]), f === 'address_1' || f === 'address_2' ? 160 : 120);
  // Let Rolli decide (auto-detect) when the form didn't say.
  c.envelope_custom = b.envelope_custom === undefined ? undefined : one(b.envelope_custom);
  c.greeting_custom = undefined;
  if (c.envelope_custom === '1' && !c.envelope_name) c.envelope_custom = '0';
  const clear = (n) => { for (const k of ['title', 'first', 'middle', 'last', 'suffix']) c[`p${n}_${k}`] = ''; };
  if (c.kind === 'family') {
    clear(1); clear(2); c.p1_marital = '';
    c.p1_last = clean(b.family_last, 60);
  } else if (c.kind === 'person') {
    clear(2);
  } else if (c.kind === 'couple') {
    c.p1_marital = '';
  }
  // A form that only sent a name (older clients, tests): let Rolli split it.
  if (b.kind === undefined) for (const f of ['kind', 'couple_style']) delete c[f];
  return c;
}
const hasName = (c) => Boolean(c.display_name || c.p1_first || c.p1_last || c.p2_first);

// Which contacts a print or merge is for: ticked ids, or else everyone in the current filter.
function selection(req) {
  const ids = asList(req.query.ids).flatMap((x) => String(x).split(',')).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const tag = clean(req.query.tag, 40);
  const search = clean(req.query.q, 100);
  const contacts = ids.length ? q.byIds(ids) : q.byIds(q.list({ search, tag }).map((c) => c.id));
  return { ids, tag, search, contacts };
}

app.use((req, res, next) => {
  const id = Number(readCookie(req, COOKIE));
  req.user = id ? q.user(id) || null : null;
  next();
});

const needUser = (req, res, next) => {
  if (req.user) return next();
  const back = req.method === 'GET' ? req.originalUrl : (req.get('referer') ? new URL(req.get('referer')).pathname : '/');
  if (req.is('json')) return res.status(401).json({ error: 'Pick your name first.' });
  res.redirect(`/who?next=${encodeURIComponent(back)}`);
};

app.get('/healthz', (req, res) => res.type('text').send('ok'));

// --- who -----------------------------------------------------------------------------

app.get('/who', (req, res) => res.send(v.who({ users: q.users(), next: safeNext(req.query.next) })));

function signIn(res, user, next) {
  res.append('Set-Cookie', `${COOKIE}=${user.id}; Path=/; Max-Age=${60 * 60 * 24 * 400}; SameSite=Lax; HttpOnly`);
  res.redirect(safeNext(next));
}
app.post('/who/:id', (req, res) => {
  const u = q.user(Number(req.params.id));
  if (!u) return res.redirect('/who');
  signIn(res, u, req.query.next);
});
app.post('/users', (req, res) => {
  const name = clean(req.body.name, 40);
  if (!name) return res.redirect('/who');
  signIn(res, q.addUser(name), req.query.next);
});

app.post('/theme', (req, res) => {
  const dark = !/(?:^|;\s*)rolli_theme=dark/.test(req.headers.cookie || '');
  res.append('Set-Cookie', `rolli_theme=${dark ? 'dark' : 'light'}; Path=/; Max-Age=${60 * 60 * 24 * 400}; SameSite=Lax`);
  res.redirect(safeNext(req.body.next));
});

// --- contacts ---------------------------------------------------------------------------

app.get('/', (req, res) => {
  const search = clean(req.query.q, 100);
  const tag = clean(req.query.tag, 40);
  const cid = Number(req.query.c);
  res.send(v.home({
    user: req.user,
    contacts: q.list({ search, tag }),
    total: q.count(),
    tags: q.tags(),
    search, tag,
    current: cid ? q.contact(cid) : null,
    flash: takeFlash(req, res),
    selfUrl: req.originalUrl,
  }));
});

app.get('/c/new', needUser, (req, res) => res.send(v.contactForm({ user: req.user, contact: null, allTags: q.tags() })));

app.post('/c', needUser, (req, res) => {
  const c = contactFromBody(req.body);
  if (!hasName(c)) return res.status(400).send(v.contactForm({ user: req.user, contact: { ...c, tags: tagList(req.body.tags) }, allTags: q.tags(), error: 'Give the contact a name.' }));
  const id = q.create(c, tagList(req.body.tags), req.user.id);
  flash(res, `Added ${c.display_name}.`);
  res.redirect(`/?c=${id}`);
});

app.get('/c/:id/edit', needUser, (req, res) => {
  const c = q.contact(Number(req.params.id));
  if (!c) return res.status(404).send(v.notFound({ user: req.user }));
  res.send(v.contactForm({ user: req.user, contact: c, allTags: q.tags() }));
});

app.post('/c/:id', needUser, (req, res) => {
  const id = Number(req.params.id);
  if (!q.contact(id)) return res.status(404).send(v.notFound({ user: req.user }));
  const c = contactFromBody(req.body);
  if (!hasName(c)) return res.status(400).send(v.contactForm({ user: req.user, contact: { ...c, id, tags: tagList(req.body.tags) }, allTags: q.tags(), error: 'Give the contact a name.' }));
  q.update(id, c, tagList(req.body.tags), req.user.id);
  flash(res, 'Saved.');
  res.redirect(`/?c=${id}`);
});

app.post('/c/:id/style', needUser, (req, res) => {
  const c = q.setStyle(Number(req.params.id), String(req.body.style || ''), req.user.id);
  if (!c) return res.status(404).json({ error: 'Not found' });
  if (req.is('json') || req.get('accept') === 'application/json') {
    return res.json({ envelope: c.envelope_name, greeting: c.greeting, style: c.envelope_custom ? 'own' : c.couple_style, display: c.display_name, lines: v.addressLines(c) });
  }
  res.redirect(`/?c=${c.id}`);
});

app.post('/c/:id/delete', needUser, (req, res) => {
  const c = q.contact(Number(req.params.id));
  if (c) { q.remove(c.id); flash(res, `Deleted ${c.display_name}.`); }
  res.redirect('/');
});

// --- envelopes, mail merge, print log ------------------------------------------------

app.get('/envelopes', (req, res) => {
  const sel = selection(req);
  const size = v.SIZES[req.query.size] ? req.query.size : q.setting('envelope_size', '10');
  const font = v.FONTS[req.query.font] ? req.query.font : q.setting('envelope_font', 'serif');
  const retParam = asList(req.query.ret).at(-1);
  const showReturn = retParam != null ? retParam === '1' : q.setting('envelope_return', '1') === '1';
  // Remember the last choices so the next batch starts the same way.
  if (req.query.size || req.query.font || retParam != null) {
    q.setSetting('envelope_size', size); q.setSetting('envelope_font', font); q.setSetting('envelope_return', showReturn ? '1' : '0');
  }
  res.send(v.envelopes({
    user: req.user,
    contacts: sel.contacts.filter(v.hasAddress),
    missing: sel.contacts.filter((c) => !v.hasAddress(c)),
    sel, size, font, showReturn,
    returnAddress: q.setting('return_address', ''),
    selfUrl: req.originalUrl,
  }));
});

app.post('/settings/return', (req, res) => {
  q.setSetting('return_address', cleanML(req.body.return_address, 300));
  res.redirect(safeNext(req.body.next || '/envelopes'));
});

app.get('/merge', (req, res) => {
  const sel = selection(req);
  const templates = q.templates();
  const template = q.template(Number(req.query.t)) || templates[0] || null;
  res.send(v.merge({ user: req.user, contacts: sel.contacts, sel, templates, template, selfUrl: req.originalUrl, flash: takeFlash(req, res) }));
});

app.post('/templates/:id?', needUser, (req, res) => {
  const name = clean(req.body.name, 80) || 'Letter';
  const body = cleanML(req.body.body, 20000);
  const id = Number(req.params.id);
  const next = new URL(safeNext(req.body.next), 'http://x');
  let tid = id;
  if (req.body.as === 'new' || !id || !q.template(id)) tid = q.addTemplate(name, body).id;
  else q.saveTemplate(id, name, body);
  next.searchParams.set('t', tid);
  flash(res, 'Template saved.');
  res.redirect(next.pathname + next.search);
});

app.post('/print-log', (req, res) => {
  const kind = req.body.kind === 'letter' ? 'letter' : 'envelope';
  const ids = asList(req.body.ids).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 2000);
  const real = q.byIds(ids).map((c) => c.id);
  q.logPrint(real, kind, req.user ? req.user.id : null);
  res.json({ logged: real.length });
});

// --- rolodex, cards sent, birthdays ------------------------------------------------------

const season = () => String(new Date().getFullYear());
const letterOf = (c) => ((c.sort_name || '')[0] || '#').toUpperCase().replace(/[^A-Z]/, '#');

app.get('/rolodex', (req, res) => {
  const all = q.list({});
  let idx = 0;
  const want = Number(req.query.c);
  const term = clean(req.query.q, 100).toLowerCase();
  if (want) idx = Math.max(0, all.findIndex((c) => c.id === want));
  else if (term) {
    const hit = all.findIndex((c) => c.display_name.toLowerCase().includes(term));
    if (hit >= 0) return res.redirect(`/rolodex?c=${all[hit].id}`);
  }
  const n = all.length;
  const card = n ? q.contact(all[idx].id) : null;
  if (card) card.sort_letter = letterOf(all[idx]);
  const letters = new Map();
  for (const c of all) if (!letters.has(letterOf(c))) letters.set(letterOf(c), c.id);
  if (n) {
    letters.nextLetter1 = letterOf(all[(idx + 1) % n]);
    letters.nextLetter2 = letterOf(all[(idx + 2) % n]);
  }
  const yr = season();
  const sent = q.sentMap(yr);
  const cardTag = q.setting('card_tag', 'Holiday cards');
  const checklist = q.list({ tag: cardTag }).map((c) => ({ ...c, sent: sent.get(c.id) || null }));
  const origin = q.origin();
  let mailHint = null;
  if (origin.lat != null) {
    const days = q.mapRows().filter((c) => c.lat != null && !c.country)
      .map((c) => transit.estimate(origin, c)).filter(Boolean).map((e) => e.est.usps && e.est.usps.max).filter(Boolean);
    if (days.length) {
      const worst = Math.max(...days);
      mailHint = { title: `Allow ${worst} day${worst === 1 ? '' : 's'} for cards`, sub: 'Slowest U.S. contact by First-Class Mail. Plan it on the map.' };
    }
  }
  res.send(v.rolodex({
    user: req.user, card,
    prevId: n ? all[(idx - 1 + n) % n].id : 0, nextId: n ? all[(idx + 1) % n].id : 0,
    pos: idx + 1, count: n, letters, season: yr, cardTag,
    checklist, sentCount: checklist.filter((c) => c.sent).length,
    birthdays: upcoming(q.birthdays(), new Date(), 60).slice(0, 6),
    sentAt: card ? sent.get(card.id) || null : null,
    selfUrl: req.originalUrl, mailHint,
  }));
});

app.post('/sent/:id', needUser, (req, res) => {
  const id = Number(req.params.id);
  if (q.contact(id)) q.setSent(id, season(), req.body.on !== '0', req.user.id);
  if (req.get('accept') === 'application/json') return res.json({ ok: true });
  res.redirect(safeNext(req.body.next || `/rolodex?c=${id}`));
});

// --- map --------------------------------------------------------------------------------

app.get('/map', (req, res) => {
  const origin = q.origin();
  const data = q.mapRows().filter((c) => c.lat != null).map((c) => {
    const e = origin.lat != null ? transit.estimate(origin, c) : null;
    return {
      id: c.id, name: c.display_name, town: [c.city, c.region, c.country].filter(Boolean).join(', '),
      lat: c.lat, lng: c.lng, approx: c.geo_status === 'approx',
      miles: e ? e.miles : null, intl: e ? e.intl : Boolean(c.country),
      est: e ? e.est : null,
    };
  });
  res.send(v.mapPage({
    user: req.user, origin,
    carriers: transit.CARRIERS.map(({ id, name, short, what, weekdays }) => ({ id, name, short, what, weekdays })),
    data, counts: q.geoCounts(), selfUrl: req.originalUrl, focus: Number(req.query.c) || null,
  }));
});

app.post('/origin', (req, res) => {
  q.setOrigin(clean(req.body.origin, 200));
  res.redirect('/map');
});

app.post('/map/retry', (req, res) => {
  q.retryFailedGeo();
  res.redirect('/map');
});

// --- import ------------------------------------------------------------------------------

app.get('/import', needUser, (req, res) => res.send(v.importPage({ user: req.user })));

app.post('/import', needUser, (req, res) => {
  uploadImport(req, res, (err) => {
    const fail = (msg) => res.status(400).send(v.importPage({ user: req.user, error: msg }));
    if (err) return fail(err.code === 'LIMIT_FILE_SIZE' ? `That file is too big. The limit is ${MAX_IMPORT / 1048576} MB.` : 'The upload did not finish. Try again.');
    if (!req.file || !req.file.size) return fail('Choose a file first.');
    let parsed;
    try {
      parsed = parseFile(req.file.buffer, req.file.originalname);
    } catch (e) {
      return fail(e.message || "Rolli couldn't read that file.");
    }
    if (!parsed.contacts.length) return fail('No contacts found in that file. Is the first row the column names?');
    const rows = review(parsed.contacts, q.all());
    const id = q.saveImport(clean(req.file.originalname, 120) || 'upload', { rows, matched: parsed.matched, format: parsed.format });
    res.redirect(`/import/${id}`);
  });
});

app.get('/import/:id', needUser, (req, res) => {
  const imp = q.getImport(Number(req.params.id));
  if (!imp) return res.redirect('/import');
  res.send(v.importPreview({ user: req.user, imp, existingTags: q.tags() }));
});

app.post('/import/:id', needUser, (req, res) => {
  const imp = q.getImport(Number(req.params.id));
  if (!imp) return res.redirect('/import');
  const extra = clean(req.body.tag_all, 40);
  let added = 0;
  let merged = 0;
  for (const r of imp.payload.rows) {
    if (r.status === 'skip') continue;
    const action = req.body[`a${r.i}`] || r.action;
    const tags = [...r.contact.tags, ...(extra ? [extra] : [])];
    if (action === 'add') { q.create(r.contact, tags, req.user.id); added++; }
    else if (action === 'merge' && r.matchId && q.contact(r.matchId)) { q.merge(r.matchId, r.contact, tags, req.user.id); merged++; }
  }
  q.dropImport(imp.id);
  flash(res, `Imported ${added} new contact${added === 1 ? '' : 's'}${merged ? `, updated ${merged}` : ''}.`);
  res.redirect(extra ? `/?tag=${encodeURIComponent(extra)}` : '/');
});

// --- export --------------------------------------------------------------------------------

const EXPORT_COLS = [
  ['Display Name', 'display_name'], ['Contact Type', 'kind'],
  ['Title', 'p1_title'], ['First Name', 'p1_first'], ['Middle Name', 'p1_middle'], ['Last Name', 'p1_last'], ['Suffix', 'p1_suffix'],
  ['Marital Status', 'p1_marital'],
  ['Partner Title', 'p2_title'], ['Partner First Name', 'p2_first'], ['Partner Middle Name', 'p2_middle'],
  ['Partner Last Name', 'p2_last'], ['Partner Suffix', 'p2_suffix'], ['Envelope Style', 'couple_style'],
  ['Envelope Name', 'envelope_name'], ['Greeting', 'greeting'],
  ['Address 1', 'address_1'], ['Address 2', 'address_2'], ['City', 'city'], ['State', 'region'],
  ['ZIP', 'postal_code'], ['Country', 'country'], ['Mobile', 'phone'], ['Landline', 'landline'], ['Fax', 'fax'],
  ['Email', 'email'], ['Birthday', 'birthday'], ['Notes', 'notes'],
];
const day = () => new Date().toISOString().slice(0, 10);

function sendCsv(res, name, headers, records) {
  res.type('text/csv; charset=utf-8').attachment(name).send(csv.stringify(headers, records));
}

app.get('/export.csv', (req, res) => {
  const { contacts } = selection(req);
  const headers = [...EXPORT_COLS.map(([h]) => h), 'Tags'];
  const records = contacts.map((c) => ({ ...Object.fromEntries(EXPORT_COLS.map(([h, f]) => [h, c[f]])), Tags: c.tags.join(', ') }));
  sendCsv(res, `rolli-contacts-${day()}.csv`, headers, records);
});

// Laid out for Word / LibreOffice mail merge: one column per field, plain names.
app.get('/merge.csv', (req, res) => {
  const { contacts } = selection(req);
  const headers = ['EnvelopeName', 'Greeting', 'Title', 'FirstName', 'LastName', 'Suffix', 'Address1', 'Address2', 'City', 'State', 'ZIP', 'Country', 'AddressBlock', 'Email', 'Phone', 'Landline', 'Fax'];
  const records = contacts.map((c) => ({
    EnvelopeName: c.envelope_name || c.display_name, Greeting: c.greeting,
    Title: c.p1_title, FirstName: c.p1_first, LastName: c.p1_last || c.p2_last, Suffix: c.p1_suffix, Landline: c.landline, Fax: c.fax,
    Address1: c.address_1, Address2: c.address_2,
    City: c.city, State: c.region, ZIP: c.postal_code, Country: c.country,
    AddressBlock: v.addressLines(c, { name: false }).join('\n'), Email: c.email, Phone: c.phone,
  }));
  sendCsv(res, `rolli-mail-merge-${day()}.csv`, headers, records);
});

app.get('/export.vcf', (req, res) => {
  const { contacts } = selection(req);
  const e = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
  const cards = contacts.map((c) => [
    'BEGIN:VCARD', 'VERSION:3.0', `FN:${e(c.display_name)}`,
    c.kind === 'family' ? `N:;${e(c.display_name)};;;` : `N:${e(c.p1_last)};${e(c.p1_first)};${e(c.p1_middle)};${e(c.p1_title)};${e(c.p1_suffix)}`,
    c.kind === 'family' && 'ORG:' + e(c.display_name),
    c.kind === 'couple' && c.p2_first && `X-SPOUSE:${e([c.p2_first, c.p2_last].filter(Boolean).join(' '))}`,
    (c.address_1 || c.city) && `ADR;TYPE=HOME:;${e(c.address_2)};${e(c.address_1)};${e(c.city)};${e(c.region)};${e(c.postal_code)};${e(c.country)}`,
    c.phone && `TEL;TYPE=CELL:${e(c.phone)}`, c.landline && `TEL;TYPE=HOME,VOICE:${e(c.landline)}`, c.fax && `TEL;TYPE=FAX:${e(c.fax)}`,
    c.email && `EMAIL:${e(c.email)}`,
    c.notes && `NOTE:${e(c.notes)}`, c.tags.length && `CATEGORIES:${c.tags.map(e).join(',')}`, 'END:VCARD',
  ].filter(Boolean).join('\r\n'));
  res.type('text/vcard; charset=utf-8').attachment(`rolli-contacts-${day()}.vcf`).send(cards.join('\r\n') + '\r\n');
});

// --- backup, restore, purge ---------------------------------------------------------------

app.get('/data', needUser, (req, res) => res.send(v.dataPage({ user: req.user, count: q.count(), flash: takeFlash(req, res) })));

app.get('/data/backup', needUser, wrap(async (req, res) => {
  const file = path.join(os.tmpdir(), `rolli-backup-${process.pid}-${Date.now()}.db`);
  await backupTo(file);
  res.download(file, `rolli-backup-${day()}.db`, () => fs.rm(file, { force: true }, () => {}));
}));

app.post('/data/restore', needUser, (req, res, next) => {
  uploadBackup(req, res, async (err) => {
    const file = req.file && req.file.path;
    try {
      if (err || !file) throw new Error('Choose a backup file first.');
      const counts = await restoreFrom(file);
      flash(res, `Restored ${counts.contacts} contacts.`);
    } catch (e) {
      flash(res, e.message, 'bad');
    } finally {
      if (file) fs.rm(file, { force: true }, () => {});
    }
    res.redirect('/data');
  });
});

app.post('/data/purge', needUser, wrap(async (req, res) => {
  await purge(false);
  flash(res, 'All contacts deleted. A safety copy was kept in the backups folder.');
  res.redirect('/data');
}));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).type('text').send('Something went wrong. Check the container log.');
});

if (require.main === module) {
  app.listen(PORT, () => console.log(`Rolli listening on :${PORT}`));
  geo.startQueue({ q });
}

module.exports = app;
