const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const N = require('../public/names.js');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'rolli.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS contacts (
    id INTEGER PRIMARY KEY,
    display_name TEXT NOT NULL,
    sort_name TEXT NOT NULL DEFAULT '',
    envelope_name TEXT NOT NULL DEFAULT '',
    greeting TEXT NOT NULL DEFAULT '',
    address_1 TEXT NOT NULL DEFAULT '',
    address_2 TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    region TEXT NOT NULL DEFAULT '',
    postal_code TEXT NOT NULL DEFAULT '',
    country TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    birthday TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tags (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE
  );
  CREATE TABLE IF NOT EXISTS contact_tags (
    contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (contact_id, tag_id)
  );
  CREATE TABLE IF NOT EXISTS print_log (
    id INTEGER PRIMARY KEY,
    contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    printed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    printed_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS templates (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'letter',
    body TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS imports (
    id INTEGER PRIMARY KEY,
    filename TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS card_sent (
    contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    season TEXT NOT NULL,
    sent_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    sent_at TEXT NOT NULL,
    PRIMARY KEY (contact_id, season)
  );
  CREATE INDEX IF NOT EXISTS idx_contacts_sort ON contacts(sort_name, display_name);
  CREATE INDEX IF NOT EXISTS idx_print_contact ON print_log(contact_id, printed_at);
`);

// v0.2.0: map coordinates. geo_status: '' = waiting, ok, approx (town only), fail.
const contactCols = db.prepare('PRAGMA table_info(contacts)').all().map((c) => c.name);
for (const [col, def] of [['lat', 'REAL'], ['lng', 'REAL'], ['geo_status', "TEXT NOT NULL DEFAULT ''"], ['geo_at', 'TEXT']]) {
  if (!contactCols.includes(col)) db.exec(`ALTER TABLE contacts ADD COLUMN ${col} ${def}`);
}

// v0.3.0: names in parts (title, first, middle, last, suffix) for one person or a couple,
// how a couple is written, and landline + fax.
const NAME_COLS = [
  ['kind', "TEXT NOT NULL DEFAULT 'person'"], ['couple_style', "TEXT NOT NULL DEFAULT 'formal'"],
  ['p1_title', "TEXT NOT NULL DEFAULT ''"], ['p1_first', "TEXT NOT NULL DEFAULT ''"], ['p1_middle', "TEXT NOT NULL DEFAULT ''"],
  ['p1_last', "TEXT NOT NULL DEFAULT ''"], ['p1_suffix', "TEXT NOT NULL DEFAULT ''"], ['p1_marital', "TEXT NOT NULL DEFAULT ''"],
  ['p2_title', "TEXT NOT NULL DEFAULT ''"], ['p2_first', "TEXT NOT NULL DEFAULT ''"], ['p2_middle', "TEXT NOT NULL DEFAULT ''"],
  ['p2_last', "TEXT NOT NULL DEFAULT ''"], ['p2_suffix', "TEXT NOT NULL DEFAULT ''"],
  ['envelope_custom', 'INTEGER NOT NULL DEFAULT 0'], ['greeting_custom', 'INTEGER NOT NULL DEFAULT 0'],
  ['landline', "TEXT NOT NULL DEFAULT ''"], ['fax', "TEXT NOT NULL DEFAULT ''"],
  // v0.4.0: a hand-written envelope line is kept here, so switching styles never loses it.
  ['envelope_own', "TEXT NOT NULL DEFAULT ''"],
];
const hadNames = db.prepare('PRAGMA table_info(contacts)').all().some((c) => c.name === 'kind');
for (const [col, def] of NAME_COLS) {
  if (!db.prepare('PRAGMA table_info(contacts)').all().some((c) => c.name === col)) db.exec(`ALTER TABLE contacts ADD COLUMN ${col} ${def}`);
}

const now = () => new Date().toISOString();
const ADDR = ['address_1', 'city', 'region', 'postal_code', 'country'];
const addrKey = (c) => ADDR.map((f) => String(c[f] || '').trim().toLowerCase()).join('|');

const PARTS = NAME_COLS.map(([c]) => c).filter((c) => !['envelope_custom', 'greeting_custom', 'landline', 'fax', 'envelope_own'].includes(c));
const FIELDS = [
  'display_name', 'envelope_name', 'greeting', 'address_1', 'address_2', 'city', 'region',
  'postal_code', 'country', 'phone', 'landline', 'fax', 'email', 'birthday', 'notes',
  ...PARTS, 'envelope_custom', 'greeting_custom',
];
const KINDS = ['person', 'couple', 'family'];

// "Frank & Marie Aiello" sorts under A; "The Delaney Family" under D.
function sortName(c) {
  const lastName = c.p1_last || c.p2_last;
  if (lastName) return `${lastName} ${c.display_name}`.toLowerCase();
  const words = String(c.display_name || '')
    .replace(/\b(family|household|the)\b/gi, ' ')
    .replace(/[^\p{L}\p{N}'\- ]/gu, ' ')
    .trim().split(/\s+/).filter(Boolean);
  const last = (words.at(-1) || '').replace(/^['-]+/, '');
  return `${last} ${c.display_name}`.toLowerCase();
}

// A contact whose name parts have no last name, but whose hand-written envelope line does
// ("Mr. & Mrs. Aaron Schiavoni"): take the last name, and Mr./Mrs. for a couple, from that line.
function fillFromEnvelope(out, env, { force = false } = {}) {
  const line = String(env || '').trim();
  if (!line || out.kind === 'family') return;
  if (!force && (out.p1_last || out.p2_last)) return;
  const fam = line.match(/^the\s+(.+?)\s+family$/i);
  if (fam) { out.p1_last = fam[1]; if (out.kind === 'couple') out.p2_last = fam[1]; return; }

  // Two people written out in full: "Mr. Albert Mazliah & Ms. Abby LeCleir". Each keeps their own name.
  const halves = line.split(/\s+(?:&|and)\s+/i);
  if (out.kind === 'couple' && halves.length === 2) {
    const a = N.split(halves[0]);
    const b = N.split(halves[1]);
    if (a.kind === 'person' && b.kind === 'person' && a.p1_last && b.p1_last && a.p1_first && b.p1_first) {
      for (const half of [a, b]) {
        const n = [1, 2].find((k) => out[`p${k}_first`] && out[`p${k}_first`].toLowerCase() === half.p1_first.toLowerCase());
        if (!n) continue;
        out[`p${n}_last`] = half.p1_last;
        if (half.p1_title && !out[`p${n}_title`]) out[`p${n}_title`] = half.p1_title;
        if (half.p1_suffix && !out[`p${n}_suffix`]) out[`p${n}_suffix`] = half.p1_suffix;
      }
      if (out.p1_last || out.p2_last) return;
    }
  }
  if (force) return; // a repair only fixes the two-surname case
  // One shared last name: "Mr. & Mrs. Aaron Schiavoni".
  const words = line.replace(/,?\s+(jr\.?|sr\.?|ii|iii|iv|esq\.?)$/i, '').split(/\s+/);
  const last = words.length > 1 ? words[words.length - 1].replace(/[^\p{L}'-]/gu, '') : '';
  if (!last || /^(mr|mrs|ms|miss|dr)$/i.test(last)) return;
  out.p1_last = last;
  if (out.kind === 'couple') {
    out.p2_last = last;
    const m = line.match(/^mr\.?\s+(?:&|and)\s+mrs\.?\s+(\S+)/i);
    if (m) {
      const his = m[1].toLowerCase();
      for (const [a, b] of [[1, 2], [2, 1]]) {
        if (out[`p${a}_first`].toLowerCase() === his) {
          if (!out[`p${a}_title`]) out[`p${a}_title`] = 'Mr.';
          if (!out[`p${b}_title`]) out[`p${b}_title`] = 'Mrs.';
        }
      }
    }
  }
}

// Fill in what a person didn't type. The display name, envelope line and greeting are built from
// the name parts, unless someone wrote their own envelope line or greeting.
function withDefaults(c) {
  const out = {};
  for (const f of FIELDS) out[f] = String(c[f] ?? '').trim();
  const hasParts = ['p1_first', 'p1_last', 'p2_first', 'p2_last'].some((f) => out[f]);
  if (!hasParts && out.display_name) {
    const guess = N.split(out.display_name);
    for (const [k, v] of Object.entries(guess)) out[k] = v || '';
  }
  if (!KINDS.includes(out.kind)) out.kind = 'person';
  if (!N.STYLES[out.couple_style]) out.couple_style = 'formal';
  fillFromEnvelope(out, out.envelope_name);
  if (!N.MARITAL[out.p1_marital]) out.p1_marital = '';
  for (const n of [1, 2]) {
    out[`p${n}_title`] = N.cleanTitle(out[`p${n}_title`]);
    out[`p${n}_suffix`] = N.cleanSuffix(out[`p${n}_suffix`]);
  }
  const typedDisplay = out.display_name;
  out.display_name = out.kind === 'family' ? (typedDisplay || N.display(out)) : (N.display(out) || typedDisplay);
  const autoEnv = N.envelope(out) || out.display_name;
  const autoGreet = N.greeting(out) || out.display_name;
  // An envelope line or greeting counts as "written by hand" when it was given and differs from Rolli's own.
  const envCustom = c.envelope_custom === undefined || c.envelope_custom === ''
    ? Boolean(out.envelope_name && out.envelope_name !== autoEnv)
    : Boolean(Number(c.envelope_custom)) && Boolean(out.envelope_name);
  const greetCustom = c.greeting_custom === undefined || c.greeting_custom === ''
    ? Boolean(out.greeting && out.greeting !== autoGreet)
    : Boolean(Number(c.greeting_custom)) && Boolean(out.greeting);
  out.envelope_custom = envCustom ? 1 : 0;
  out.greeting_custom = greetCustom ? 1 : 0;
  if (!envCustom) out.envelope_name = autoEnv;
  if (!greetCustom) out.greeting = autoGreet;
  out.envelope_own = envCustom ? out.envelope_name : String(c.envelope_own || '').trim();
  return out;
}

// Contacts from before v0.3 had one name field: split it into parts, and keep their
// envelope line and greeting exactly as they were.
if (!hadNames) {
  const rows = db.prepare('SELECT * FROM contacts').all();
  const upd = db.prepare(`UPDATE contacts SET ${PARTS.map((f) => `${f} = @${f}`).join(', ')}, envelope_custom = @envelope_custom,
    greeting_custom = @greeting_custom, envelope_name = @envelope_name, greeting = @greeting, sort_name = @sort_name WHERE id = @id`);
  // What v0.1/v0.2 filled in on their own: the display name, and its words minus the last one.
  const oldGreeting = (d) => {
    const w = String(d || '').replace(/^the\s+/i, '').split(/\s+/);
    return w.length > 1 ? w.slice(0, -1).join(' ') : String(d || '');
  };
  db.transaction(() => {
    for (const r of rows) {
      const parts = N.split(r.display_name);
      const merged = { ...r, ...Object.fromEntries(PARTS.map((f) => [f, ''])), kind: 'person', couple_style: 'casual', ...parts };
      // "Mr. Frank Aiello" on the envelope tells us his title.
      const env = N.split(r.envelope_name);
      if (merged.kind === 'person' && env.kind === 'person' && env.p1_title && env.p1_last === merged.p1_last) merged.p1_title = env.p1_title;
      if (merged.kind === 'couple' && /^the .+ family$/i.test(r.envelope_name || '')) merged.couple_style = 'family';
      const autoEnv = N.envelope(merged);
      const autoGreet = N.greeting(merged);
      const envCustom = Boolean(r.envelope_name && r.envelope_name !== autoEnv && r.envelope_name !== r.display_name);
      const greetCustom = Boolean(r.greeting && r.greeting !== autoGreet && r.greeting !== oldGreeting(r.display_name));
      upd.run({
        ...Object.fromEntries(PARTS.map((f) => [f, merged[f] || ''])),
        envelope_custom: envCustom ? 1 : 0, greeting_custom: greetCustom ? 1 : 0,
        envelope_name: envCustom ? r.envelope_name : autoEnv, greeting: greetCustom ? r.greeting : autoGreet,
        sort_name: sortName(merged), id: r.id,
      });
    }
  })();
}

db.exec("UPDATE contacts SET envelope_own = envelope_name WHERE envelope_custom = 1 AND envelope_own = ''");

if (!db.prepare('SELECT 1 FROM templates LIMIT 1').get()) {
  db.prepare('INSERT INTO templates (name, kind, body, updated_at) VALUES (?, ?, ?, ?)').run(
    'Holiday letter', 'letter',
    '{today}\n\nDear {greeting},\n\nMerry Christmas and a happy New Year from all of us! [Your news goes here.]\n\nWe hope to see you soon.\n\nWith love,\n[Your names]',
    now(),
  );
}

const st = {
  users: db.prepare('SELECT * FROM users ORDER BY name'),
  user: db.prepare('SELECT * FROM users WHERE id = ?'),
  addUser: db.prepare('INSERT INTO users (name, created_at) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET name = name RETURNING *'),
  contact: db.prepare(`SELECT c.*, cu.name AS created_by_name, uu.name AS updated_by_name
    FROM contacts c LEFT JOIN users cu ON cu.id = c.created_by LEFT JOIN users uu ON uu.id = c.updated_by
    WHERE c.id = ?`),
  tagsOf: db.prepare(`SELECT t.name FROM tags t JOIN contact_tags ct ON ct.tag_id = t.id
    WHERE ct.contact_id = ? ORDER BY t.name COLLATE NOCASE`),
  printsOf: db.prepare(`SELECT p.kind, p.printed_at, u.name AS by FROM print_log p
    LEFT JOIN users u ON u.id = p.printed_by WHERE p.contact_id = ? ORDER BY p.printed_at DESC LIMIT 20`),
  tags: db.prepare(`SELECT t.id, t.name, COUNT(ct.contact_id) AS n FROM tags t
    LEFT JOIN contact_tags ct ON ct.tag_id = t.id GROUP BY t.id HAVING n > 0 ORDER BY t.name COLLATE NOCASE`),
  tagId: db.prepare('INSERT INTO tags (name) VALUES (?) ON CONFLICT(name) DO UPDATE SET name = name RETURNING id'),
  clearTags: db.prepare('DELETE FROM contact_tags WHERE contact_id = ?'),
  addTag: db.prepare('INSERT OR IGNORE INTO contact_tags (contact_id, tag_id) VALUES (?, ?)'),
  insert: db.prepare(`INSERT INTO contacts (${FIELDS.join(', ')}, envelope_own, sort_name, created_by, created_at, updated_by, updated_at)
    VALUES (${FIELDS.map((f) => '@' + f).join(', ')}, @envelope_own, @sort_name, @by, @at, @by, @at)`),
  update: db.prepare(`UPDATE contacts SET ${FIELDS.map((f) => `${f} = @${f}`).join(', ')}, envelope_own = @envelope_own,
    sort_name = @sort_name, updated_by = @by, updated_at = @at WHERE id = @id`),
  remove: db.prepare('DELETE FROM contacts WHERE id = ?'),
  all: db.prepare('SELECT * FROM contacts'),
  count: db.prepare('SELECT COUNT(*) AS n FROM contacts'),
  log: db.prepare('INSERT INTO print_log (contact_id, kind, printed_by, printed_at) VALUES (?, ?, ?, ?)'),
  templates: db.prepare('SELECT * FROM templates ORDER BY name COLLATE NOCASE'),
  template: db.prepare('SELECT * FROM templates WHERE id = ?'),
  addTemplate: db.prepare("INSERT INTO templates (name, kind, body, updated_at) VALUES (?, 'letter', ?, ?) RETURNING *"),
  saveTemplate: db.prepare('UPDATE templates SET name = ?, body = ?, updated_at = ? WHERE id = ?'),
  deleteTemplate: db.prepare('DELETE FROM templates WHERE id = ?'),
  getSetting: db.prepare('SELECT value FROM settings WHERE key = ?'),
  setSetting: db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
  saveImport: db.prepare('INSERT INTO imports (filename, payload, created_at) VALUES (?, ?, ?) RETURNING id'),
  getImport: db.prepare('SELECT * FROM imports WHERE id = ?'),
  dropImport: db.prepare('DELETE FROM imports WHERE id = ?'),
  oldImports: db.prepare("DELETE FROM imports WHERE created_at < ?"),
  resetGeo: db.prepare("UPDATE contacts SET lat = NULL, lng = NULL, geo_status = '', geo_at = NULL WHERE id = ?"),
  nextGeo: db.prepare(`SELECT * FROM contacts WHERE geo_status = '' AND (address_1 != '' OR city != '' OR postal_code != '')
    ORDER BY id LIMIT 1`),
  noAddrGeo: db.prepare(`UPDATE contacts SET geo_status = 'fail' WHERE geo_status = '' AND address_1 = '' AND city = '' AND postal_code = ''`),
  setGeo: db.prepare('UPDATE contacts SET lat = ?, lng = ?, geo_status = ?, geo_at = ? WHERE id = ?'),
  geoCounts: db.prepare("SELECT geo_status AS s, COUNT(*) AS n FROM contacts GROUP BY geo_status"),
  mapRows: db.prepare(`SELECT id, display_name, address_1, city, region, postal_code, country, lat, lng, geo_status FROM contacts
    ORDER BY sort_name, display_name COLLATE NOCASE`),
  sent: db.prepare('SELECT contact_id, sent_at FROM card_sent WHERE season = ?'),
  markSent: db.prepare('INSERT OR REPLACE INTO card_sent (contact_id, season, sent_by, sent_at) VALUES (?, ?, ?, ?)'),
  unmarkSent: db.prepare('DELETE FROM card_sent WHERE contact_id = ? AND season = ?'),
  allBirthdays: db.prepare("SELECT id, display_name, greeting, birthday FROM contacts WHERE birthday != ''"),
};

const LIST_SQL = `
  SELECT c.id, c.display_name, c.sort_name, c.address_1, c.city, c.region, c.country, c.postal_code,
    (SELECT group_concat(t.name, '|') FROM tags t JOIN contact_tags ct ON ct.tag_id = t.id WHERE ct.contact_id = c.id) AS tag_list,
    (SELECT MAX(printed_at) FROM print_log p WHERE p.contact_id = c.id) AS last_printed
  FROM contacts c`;

function setTags(id, tags) {
  st.clearTags.run(id);
  for (const name of tags || []) {
    const t = String(name).trim().slice(0, 40);
    if (t) st.addTag.run(id, st.tagId.get(t).id);
  }
}

const q = {
  users: () => st.users.all(),
  user: (id) => st.user.get(id),
  addUser: (name) => st.addUser.get(name, now()),

  list({ search = '', tag = '' } = {}) {
    const where = [];
    const args = [];
    if (tag) {
      where.push('EXISTS (SELECT 1 FROM contact_tags ct JOIN tags t ON t.id = ct.tag_id WHERE ct.contact_id = c.id AND t.name = ? COLLATE NOCASE)');
      args.push(tag);
    }
    for (const word of search.trim().split(/\s+/).filter(Boolean).slice(0, 6)) {
      const like = `%${word.replace(/[%_\\]/g, '\\$&')}%`;
      where.push(`(${['display_name', 'envelope_name', 'address_1', 'city', 'postal_code', 'country', 'email', 'phone', 'landline', 'notes', 'p1_first']
        .map((f) => `c.${f} LIKE ? ESCAPE '\\'`).join(' OR ')}
        OR EXISTS (SELECT 1 FROM contact_tags ct JOIN tags t ON t.id = ct.tag_id WHERE ct.contact_id = c.id AND t.name LIKE ? ESCAPE '\\'))`);
      args.push(...Array(12).fill(like));
    }
    const sql = `${LIST_SQL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.sort_name, c.display_name COLLATE NOCASE`;
    return db.prepare(sql).all(...args).map((r) => ({ ...r, tags: r.tag_list ? r.tag_list.split('|') : [] }));
  },

  contact(id) {
    const c = st.contact.get(id);
    if (!c) return null;
    return { ...c, tags: st.tagsOf.all(id).map((t) => t.name), prints: st.printsOf.all(id) };
  },

  byIds(ids) {
    const list = [...new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 2000);
    if (!list.length) return [];
    const rows = db.prepare(`SELECT * FROM contacts WHERE id IN (${list.map(() => '?').join(',')})
      ORDER BY sort_name, display_name COLLATE NOCASE`).all(...list);
    return rows.map((c) => ({ ...c, tags: st.tagsOf.all(c.id).map((t) => t.name) }));
  },

  all: () => st.all.all(),
  count: () => st.count.get().n,
  tags: () => st.tags.all(),

  create: db.transaction((data, tags, by) => {
    const c = withDefaults(data);
    const { lastInsertRowid } = st.insert.run({ ...c, sort_name: sortName(c), by, at: now() });
    setTags(lastInsertRowid, tags);
    return Number(lastInsertRowid);
  }),

  update: db.transaction((id, data, tags, by) => {
    const before = st.contact.get(id);
    const c = withDefaults({ envelope_own: before ? before.envelope_own : '', ...data });
    st.update.run({ ...c, id, sort_name: sortName(c), by, at: now() });
    if (before && addrKey(before) !== addrKey(c)) st.resetGeo.run(id);
    if (tags) setTags(id, tags);
  }),

  // Fill only the empty fields of an existing contact, and add any new tags.
  merge: db.transaction((id, data, tags, by) => {
    const cur = q.contact(id);
    if (!cur) return;
    const next = { ...cur };
    const SAFE = FIELDS.filter((f) => !PARTS.includes(f) && !['display_name', 'envelope_name', 'greeting', 'envelope_custom', 'greeting_custom'].includes(f));
    for (const f of SAFE) if (!String(cur[f] || '').trim() && data[f]) next[f] = data[f];
    const merged = withDefaults({ ...next, envelope_custom: cur.envelope_custom, greeting_custom: cur.greeting_custom });
    st.update.run({ ...merged, id, sort_name: sortName(merged), by, at: now() });
    if (addrKey(cur) !== addrKey(next)) st.resetGeo.run(id);
    setTags(id, [...new Set([...cur.tags, ...(tags || [])])]);
  }),

  remove: (id) => st.remove.run(id),

  // Switch how the names are written, from the contact card. 'own' brings back the hand-written line.
  setStyle(id, style, by) {
    const cur = q.contact(id);
    if (!cur) return null;
    if (style === 'own') {
      if (!cur.envelope_own) return cur;
      // The greeting follows the wording: "The Lopez Family" -> family; anything else -> first names.
      const style2 = /^the\s.+\sfamily$/i.test(cur.envelope_own) ? 'family' : cur.couple_style === 'family' || cur.couple_style === 'trad' ? 'casual' : cur.couple_style;
      q.update(id, { ...cur, couple_style: style2, envelope_custom: '1', envelope_name: cur.envelope_own }, null, by);
    } else if (N.STYLES[style]) {
      q.update(id, { ...cur, couple_style: style, envelope_custom: '0' }, null, by);
    }
    return q.contact(id);
  },

  logPrint: db.transaction((ids, kind, by) => {
    const at = now();
    for (const id of ids) st.log.run(id, kind, by, at);
  }),

  templates: () => st.templates.all(),
  template: (id) => st.template.get(id),
  addTemplate: (name, body) => st.addTemplate.get(name, body, now()),
  saveTemplate: (id, name, body) => st.saveTemplate.run(name, body, now(), id),
  deleteTemplate: (id) => st.deleteTemplate.run(id),

  setting: (key, fallback = '') => st.getSetting.get(key)?.value ?? fallback,
  setSetting: (key, value) => st.setSetting.run(key, String(value)),

  saveImport(filename, payload) {
    st.oldImports.run(new Date(Date.now() - 2 * 86400e3).toISOString());
    return st.saveImport.get(filename, JSON.stringify(payload), now()).id;
  },
  getImport(id) {
    const r = st.getImport.get(id);
    return r ? { ...r, payload: JSON.parse(r.payload) } : null;
  },
  dropImport: (id) => st.dropImport.run(id),

  // --- map ---
  nextToGeocode() {
    st.noAddrGeo.run();
    return st.nextGeo.get() || null;
  },
  setGeo(id, key, r) {
    const cur = st.contact.get(id);
    if (!cur || addrKey(cur) !== key) return; // address changed while we were looking it up
    st.setGeo.run(r.lat ?? null, r.lng ?? null, r.status, now(), id);
  },
  geoCounts: () => Object.fromEntries(st.geoCounts.all().map((r) => [r.s || 'waiting', r.n])),
  mapRows: () => st.mapRows.all(),
  retryFailedGeo: () => db.exec("UPDATE contacts SET geo_status = '' WHERE geo_status = 'fail'"),
  origin() {
    const line = q.setting('origin_address', '');
    const lat = Number(q.setting('origin_lat', ''));
    const lng = Number(q.setting('origin_lng', ''));
    return { line, status: q.setting('origin_status', ''), ...(line && q.setting('origin_lat', '') !== '' ? { lat, lng } : {}) };
  },
  setOrigin(line) {
    q.setSetting('origin_address', line);
    q.setSetting('origin_status', line ? '' : 'fail');
    q.setSetting('origin_lat', ''); q.setSetting('origin_lng', '');
  },
  originNeedingGeocode() {
    const o = q.origin();
    return o.line && o.status === '' ? { line: o.line } : null;
  },
  setOriginGeo(r) {
    q.setSetting('origin_status', r.status);
    q.setSetting('origin_lat', r.lat ?? ''); q.setSetting('origin_lng', r.lng ?? '');
  },

  // --- holiday cards and birthdays ---
  sentMap: (season) => new Map(st.sent.all(season).map((r) => [r.contact_id, r.sent_at])),
  setSent(id, season, on, by) {
    if (on) st.markSent.run(id, season, by, now());
    else st.unmarkSent.run(id, season);
  },
  birthdays: () => st.allBirthdays.all(),
};

// Repairs for contacts from older versions. Each runs on start and only touches rows that need it.
{
  const save = (r, c) => st.update.run({ ...c, id: r.id, sort_name: sortName(c), by: r.updated_by, at: r.updated_at });
  // 1. No last name in the parts, but the hand-written envelope line has one.
  for (const r of db.prepare(`SELECT * FROM contacts WHERE kind != 'family' AND p1_last = '' AND p2_last = '' AND envelope_custom = 1`).all()) {
    const c = withDefaults({ ...r });
    if (c.p1_last) save(r, c);
  }
  // 2. v0.4.0 gave both people the same last name even when the line named two ("... Mazliah & Ms. Abby LeCleir").
  for (const r of db.prepare(`SELECT * FROM contacts WHERE kind = 'couple' AND envelope_own != '' AND p1_last = p2_last`).all()) {
    const fixed = { ...r };
    fillFromEnvelope(fixed, r.envelope_own, { force: true });
    if (fixed.p1_last !== r.p1_last || fixed.p2_last !== r.p2_last) save(r, withDefaults({ ...fixed, envelope_custom: r.envelope_custom, greeting_custom: r.greeting_custom }));
  }
  // 3. Display names carried over from v0.2 ("Mrs. Rosalie Hines") are rebuilt from the name parts.
  for (const r of db.prepare(`SELECT * FROM contacts WHERE kind != 'family'`).all()) {
    const want = N.display(r);
    if (want && want !== r.display_name) save(r, withDefaults({ ...r }));
  }
}

// --- backup, restore, purge ----------------------------------------------------

const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const TABLES = ['users', 'contacts', 'tags', 'contact_tags', 'print_log', 'templates', 'settings', 'card_sent'];
const OPTIONAL = new Set(['card_sent']); // not in v0.1 backups
const stamp = () => new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);

async function backupTo(file) {
  await db.backup(file);
  return file;
}

async function safetyCopy(reason) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const file = path.join(BACKUP_DIR, `before-${reason}-${stamp()}.db`);
  await backupTo(file);
  const old = fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.db')).sort().reverse().slice(10);
  for (const f of old) fs.rmSync(path.join(BACKUP_DIR, f), { force: true });
  return file;
}

function validateBackup(file) {
  const head = Buffer.alloc(16);
  const fd = fs.openSync(file, 'r');
  fs.readSync(fd, head, 0, 16, 0);
  fs.closeSync(fd);
  if (head.toString('latin1') !== 'SQLite format 3\0') throw new Error("That file isn't a Rolli backup.");
  const check = new Database(file, { readonly: true, fileMustExist: true });
  try {
    for (const t of TABLES) if (!OPTIONAL.has(t)) check.prepare(`SELECT * FROM ${t} LIMIT 1`).all();
    return { contacts: check.prepare('SELECT COUNT(*) AS n FROM contacts').get().n };
  } catch {
    throw new Error("That file isn't a Rolli backup.");
  } finally {
    check.close();
  }
}

function wipe(includeUsers) {
  for (const t of ['card_sent', 'print_log', 'contact_tags', 'contacts', 'tags', 'imports']) db.exec(`DELETE FROM ${t}`);
  if (includeUsers) for (const t of ['templates', 'settings', 'users']) db.exec(`DELETE FROM ${t}`);
}

async function restoreFrom(file) {
  const counts = validateBackup(file);
  await safetyCopy('restore');
  db.prepare('ATTACH DATABASE ? AS r').run(file);
  try {
    db.transaction(() => {
      wipe(true);
      for (const t of TABLES) {
        const cols = db.prepare(`PRAGMA main.table_info(${t})`).all().map((c) => c.name);
        const have = new Set(db.prepare(`PRAGMA r.table_info(${t})`).all().map((c) => c.name));
        if (!have.size) continue;
        const use = cols.filter((c) => have.has(c)).join(', ');
        db.exec(`INSERT INTO main.${t} (${use}) SELECT ${use} FROM r.${t}`);
      }
    })();
  } finally {
    db.exec('DETACH DATABASE r');
  }
  return counts;
}

async function purge(includeUsers) {
  await safetyCopy('purge');
  db.transaction(() => wipe(includeUsers))();
}

module.exports = { db, q, FIELDS, PARTS, backupTo, restoreFrom, purge, DATA_DIR, withDefaults };
