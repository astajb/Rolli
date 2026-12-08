const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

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

const now = () => new Date().toISOString();
const ADDR = ['address_1', 'city', 'region', 'postal_code', 'country'];
const addrKey = (c) => ADDR.map((f) => String(c[f] || '').trim().toLowerCase()).join('|');

const FIELDS = [
  'display_name', 'envelope_name', 'greeting', 'address_1', 'address_2', 'city', 'region',
  'postal_code', 'country', 'phone', 'email', 'birthday', 'notes',
];

// "Frank & Marie Aiello" sorts under A; "The Delaney Family" under D.
function sortName(c) {
  const words = String(c.display_name || '')
    .replace(/\b(family|household|the)\b/gi, ' ')
    .replace(/[^\p{L}\p{N}'\- ]/gu, ' ')
    .trim().split(/\s+/).filter(Boolean);
  const last = (words.at(-1) || '').replace(/^['-]+/, '');
  return `${last} ${c.display_name}`.toLowerCase();
}

// Fill in what a person didn't type: the envelope line and the greeting.
function withDefaults(c) {
  const out = {};
  for (const f of FIELDS) out[f] = String(c[f] ?? '').trim();
  if (!out.envelope_name) out.envelope_name = out.display_name;
  if (!out.greeting) {
    const words = out.display_name.replace(/^the\s+/i, '').split(/\s+/);
    out.greeting = words.length > 1 ? words.slice(0, -1).join(' ') : out.display_name;
  }
  return out;
}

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
  insert: db.prepare(`INSERT INTO contacts (${FIELDS.join(', ')}, sort_name, created_by, created_at, updated_by, updated_at)
    VALUES (${FIELDS.map((f) => '@' + f).join(', ')}, @sort_name, @by, @at, @by, @at)`),
  update: db.prepare(`UPDATE contacts SET ${FIELDS.map((f) => `${f} = @${f}`).join(', ')},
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
      where.push(`(${['display_name', 'envelope_name', 'address_1', 'address_2', 'city', 'region', 'postal_code', 'country', 'email', 'phone', 'notes']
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
    const c = withDefaults(data);
    st.update.run({ ...c, id, sort_name: sortName(c), by, at: now() });
    if (before && addrKey(before) !== addrKey(c)) st.resetGeo.run(id);
    if (tags) setTags(id, tags);
  }),

  // Fill only the empty fields of an existing contact, and add any new tags.
  merge: db.transaction((id, data, tags, by) => {
    const cur = q.contact(id);
    if (!cur) return;
    const next = { ...cur };
    for (const f of FIELDS) if (!String(cur[f] || '').trim() && data[f]) next[f] = data[f];
    st.update.run({ ...withDefaults(next), id, sort_name: sortName(next), by, at: now() });
    if (addrKey(cur) !== addrKey(next)) st.resetGeo.run(id);
    setTags(id, [...new Set([...cur.tags, ...(tags || [])])]);
  }),

  remove: (id) => st.remove.run(id),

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

module.exports = { db, q, FIELDS, backupTo, restoreFrom, purge, DATA_DIR, withDefaults };
