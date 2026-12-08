// Turns an uploaded CSV or vCard file into Rolli contacts, and flags duplicates.
const csv = require('./csv');
const N = require('../public/names.js');

const FIELDS = [
  'display_name', 'envelope_name', 'greeting', 'address_1', 'address_2',
  'city', 'region', 'postal_code', 'country', 'phone', 'landline', 'fax', 'email', 'birthday', 'notes',
];

// Header spellings from Google Contacts (old and new), Outlook, Apple, Excel lists and Rolli's own
// export. Headers are compared lower-case with everything but letters and digits removed, so
// "E-mail 1 - Value", "email1value" and "Email 1 Value" are the same. Earlier names win.
const ALIASES = {
  display_name: ['displayname', 'name', 'fullname', 'contactname', 'contact', 'household', 'family'],
  first: ['firstname', 'givenname', 'first', 'fname', 'forename'],
  middle: ['middlename', 'additionalname'],
  last: ['lastname', 'familyname', 'surname', 'last', 'lname'],
  prefix: ['nameprefix', 'prefix', 'title', 'honorific', 'salutationtitle'],
  suffix: ['namesuffix', 'suffix'],
  kind: ['contacttype', 'type', 'kind'],
  couple_style: ['envelopestyle', 'couplestyle'],
  marital: ['maritalstatus', 'marital'],
  p2_title: ['partnertitle', 'spousetitle', 'partnerprefix', 'spouseprefix'],
  p2_first: ['partnerfirstname', 'spousefirstname', 'partnerfirst', 'spouse', 'partner', 'spousename', 'partnername'],
  p2_middle: ['partnermiddlename', 'spousemiddlename'],
  p2_last: ['partnerlastname', 'spouselastname', 'partnerlast'],
  p2_suffix: ['partnersuffix', 'spousesuffix'],
  nickname: ['nickname'],
  company: ['organizationname', 'organization1name', 'company', 'organization', 'businessname'],
  envelope_name: ['envelopename', 'envelopenameline', 'mailingname', 'addressee', 'addressname'],
  greeting: ['greeting', 'greetingname', 'salutation', 'dearname'],
  street: ['address1street', 'street', 'streetaddress', 'address', 'address1', 'addressline1', 'homestreet',
    'homeaddress', 'mailingstreet', 'otherstreet', 'businessstreet', 'workstreet'],
  address_2: ['address2', 'addressline2', 'address1extendedaddress', 'extendedaddress', 'apt', 'unit',
    'suite', 'aptsuite', 'homestreet2'],
  pobox: ['address1pobox', 'pobox', 'homepobox'],
  city: ['address1city', 'city', 'town', 'homecity', 'mailingcity', 'othercity', 'businesscity', 'workcity'],
  region: ['address1region', 'state', 'region', 'province', 'stateprovince', 'county', 'homestate',
    'mailingstate', 'otherstate', 'businessstate', 'workstate'],
  postal_code: ['address1postalcode', 'zip', 'zipcode', 'postalcode', 'postcode', 'homepostalcode',
    'homezip', 'mailingzip', 'mailingpostalcode', 'otherpostalcode', 'businesspostalcode', 'workpostalcode'],
  country: ['address1country', 'country', 'countryregion', 'homecountryregion', 'homecountry',
    'mailingcountry', 'othercountryregion', 'businesscountryregion'],
  formatted: ['address1formatted', 'formattedaddress', 'fulladdress'],
  phone: ['mobilephone', 'mobile', 'cell', 'cellphone', 'mobilenumber', 'cellnumber', 'phone', 'phonenumber',
    'telephone', 'tel', 'primaryphone', 'businessphone', 'otherphone'],
  landline: ['landline', 'landlinephone', 'homephone', 'home', 'housephone', 'homephone2', 'homenumber'],
  fax: ['fax', 'faxnumber', 'homefax', 'businessfax', 'otherfax', 'fax1'],
  email: ['email1value', 'email', 'emailaddress', 'mail', 'email2value', 'email2address', 'primaryemail'],
  birthday: ['birthday', 'birthdate', 'dateofbirth', 'dob', 'bday'],
  notes: ['notes', 'note', 'comments', 'comment', 'memo'],
  tags: ['tags', 'labels', 'groupmembership', 'categories', 'groups', 'group', 'list'],
};

const norm = (h) => String(h).toLowerCase().replace(/[^a-z0-9]/g, '');
const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const firstOf = (s) => tidy(String(s ?? '').split(':::')[0]);

const US = new Set(['us', 'usa', 'u.s.', 'u.s.a.', 'united states', 'united states of america', 'america']);
const cleanCountry = (c) => (US.has(tidy(c).toLowerCase()) ? '' : tidy(c));

const SKIP_TAGS = new Set(['mycontacts', 'starred', 'otherscontacts', 'other contacts', 'imported']);
function cleanTags(s) {
  return [...new Set(String(s ?? '')
    .split(/:::|;|,|\|/)
    .map((t) => tidy(t.replace(/^\*\s*/, '')))
    .filter((t) => t && !SKIP_TAGS.has(t.toLowerCase()) && !/^imported on /i.test(t))
    .map((t) => t.slice(0, 40)))];
}

function cleanBirthday(s) {
  const b = tidy(s);
  const m = b.match(/^(?:--|\d{4}-)?(\d{2})-(\d{2})$/);
  if (!m) return b.slice(0, 40);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mo = months[Number(m[1]) - 1];
  return mo ? `${mo} ${Number(m[2])}` : b;
}

// Build the lookup "field -> original header" for one file.
function headerMap(headers) {
  const byNorm = new Map();
  for (const h of headers) if (h && !byNorm.has(norm(h))) byNorm.set(norm(h), h);
  const map = {};
  for (const [field, names] of Object.entries(ALIASES)) {
    map[field] = names.map((n) => byNorm.get(n)).filter(Boolean);
  }
  return map;
}

function pick(rec, cols) {
  for (const c of cols) {
    const v = rec[c];
    if (v != null && String(v).trim() !== '') return String(v);
  }
  return '';
}

// One parsed source row -> a Rolli contact (or a reason it can't be one).
function toContact(raw) {
  const first = tidy(raw.first);
  const last = tidy(raw.last);
  const typed = tidy(raw.display_name);

  let street = String(raw.street || '');
  let address2 = tidy(raw.address_2);
  if (!tidy(street) && raw.pobox) street = `PO Box ${tidy(raw.pobox).replace(/^p\.?\s*o\.?\s*box\s*/i, '')}`;
  let lines = street.split(/\r?\n/).map(tidy).filter(Boolean);
  // Some exports only have the whole address in one "formatted" cell.
  if (!lines.length && !tidy(raw.city) && raw.formatted) {
    const f = String(raw.formatted).split(/\r?\n/).map(tidy).filter(Boolean);
    lines = f.slice(0, 1);
    if (f.length > 1) address2 = address2 || f.slice(1).join(', ');
  }
  const address1 = lines[0] || '';
  if (lines.length > 1) address2 = [lines.slice(1).join(', '), address2].filter(Boolean).join(', ');

  // Name parts: from separate columns when the file has them, else guessed from one Name column.
  let parts = {};
  if (first || last) {
    parts = { kind: 'person', p1_title: raw.prefix, p1_first: first, p1_middle: raw.middle, p1_last: last, p1_suffix: raw.suffix };
  } else if (typed) {
    parts = N.split(typed);
    if (raw.prefix && !parts.p1_title) parts.p1_title = raw.prefix;
    if (raw.suffix && !parts.p1_suffix) parts.p1_suffix = raw.suffix;
  } else if (tidy(raw.nickname) || tidy(raw.company)) {
    parts = N.split(tidy(raw.nickname) || tidy(raw.company));
    if (parts.kind !== 'family' && !tidy(raw.nickname)) parts = { kind: 'family' };
  }
  if (raw.p2_first || raw.p2_last) {
    Object.assign(parts, { kind: 'couple', p2_title: raw.p2_title, p2_first: raw.p2_first, p2_middle: raw.p2_middle, p2_last: raw.p2_last || parts.p1_last, p2_suffix: raw.p2_suffix });
  }
  const kindRaw = tidy(raw.kind).toLowerCase();
  if (['person', 'couple', 'family'].includes(kindRaw)) parts.kind = kindRaw;
  const style = tidy(raw.couple_style).toLowerCase();
  const styleId = Object.keys(N.STYLES).find((k) => k === style || N.STYLES[k].toLowerCase() === style);
  if (styleId) parts.couple_style = styleId;
  else if (parts.kind === 'couple') parts.couple_style = 'casual';
  const marital = tidy(raw.marital).toLowerCase().replace(/\s+/g, '');
  const maritalId = { married: 'married', widowed: 'widowed', widow: 'widowed', divorced: 'divorced', single: 'never', nevermarried: 'never', never: 'never' }[marital];

  const contact = { ...Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, tidy(v).slice(0, 80)])) };
  if (maritalId) contact.p1_marital = maritalId;
  contact.display_name = (contact.kind === 'family' ? (typed || tidy(raw.company) || N.display(contact)) : (N.display(contact) || typed)).slice(0, 120);
  const envAuto = N.envelope(contact) || contact.display_name;
  Object.assign(contact, {
    envelope_name: (tidy(raw.envelope_name) || envAuto).slice(0, 120),
    greeting: (tidy(raw.greeting) || N.greeting(contact) || tidy(raw.nickname)).slice(0, 80),
    address_1: address1.slice(0, 160),
    address_2: address2.slice(0, 160),
    city: tidy(raw.city).slice(0, 80),
    region: tidy(raw.region).slice(0, 80),
    postal_code: tidy(raw.postal_code).slice(0, 20),
    country: cleanCountry(raw.country).slice(0, 60),
    phone: firstOf(raw.phone).slice(0, 40),
    landline: firstOf(raw.landline).slice(0, 40),
    fax: firstOf(raw.fax).slice(0, 40),
    email: firstOf(raw.email).slice(0, 120),
    birthday: cleanBirthday(raw.birthday),
    notes: String(raw.notes || '').trim().slice(0, 2000),
    tags: cleanTags(raw.tags),
  });
  return contact;
}

// Google Contacts puts every number in "Phone N - Value" with a "Phone N - Label" (or "- Type") beside it.
function labelledPhones(rec, headers, raw) {
  for (const h of headers) {
    const m = h.match(/^Phone (\d+) - Value$/i);
    if (!m) continue;
    const value = firstOf(rec[h]);
    if (!value) continue;
    const label = String(rec[`Phone ${m[1]} - Label`] || rec[`Phone ${m[1]} - Type`] || '').toLowerCase();
    const slot = /fax/.test(label) ? 'fax' : /home|landline|main|house/.test(label) ? 'landline' : /mobile|cell|iphone/.test(label) ? 'phone' : null;
    if (slot && !raw[slot]) raw[slot] = value;
    else if (!slot && !raw.phone) raw.phone = value;
  }
}

function fromCsv(input) {
  const rows = csv.parse(input);
  const { headers, records } = csv.toObjects(rows);
  const map = headerMap(headers);
  const known = Object.values(map).some((cols) => cols.length);
  if (!headers.length) throw new Error('That file is empty.');
  if (!known) {
    throw new Error("Rolli couldn't find a name or address column. The first row of the file should hold column names such as Name, Address, City, State and ZIP.");
  }
  const googlePhones = headers.some((h) => /^Phone \d+ - Value$/i.test(h));
  const contacts = records.map((rec) => {
    const raw = {};
    for (const field of Object.keys(ALIASES)) raw[field] = pick(rec, map[field].filter((h) => !/^Phone \d+ - Value$/i.test(h)));
    if (googlePhones) labelledPhones(rec, headers, raw);
    return toContact(raw);
  });
  const matched = Object.entries(map).filter(([, c]) => c.length).map(([f, c]) => `${f} ← ${c[0]}`);
  return { contacts, format: 'csv', columns: headers.length, matched };
}

// --- vCard (.vcf) ------------------------------------------------------------

function unescapeV(s) {
  return String(s).replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
}
function splitV(s) {
  const out = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && i + 1 < s.length) { cur += s[i] + s[i + 1]; i++; continue; }
    if (s[i] === ';') { out.push(unescapeV(cur)); cur = ''; continue; }
    cur += s[i];
  }
  out.push(unescapeV(cur));
  return out;
}
function decodeQP(s) {
  const bytes = [];
  const t = s.replace(/=\r?\n/g, '');
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '=' && /^[0-9A-F]{2}$/i.test(t.slice(i + 1, i + 3))) { bytes.push(parseInt(t.slice(i + 1, i + 3), 16)); i += 2; }
    else bytes.push(t.charCodeAt(i));
  }
  return Buffer.from(bytes).toString('utf8');
}

function fromVcard(input) {
  const text = csv.decode(input).replace(/\r\n[ \t]|\n[ \t]/g, ''); // unfold continued lines
  const cards = text.split(/BEGIN:VCARD/i).slice(1);
  const contacts = cards.map((card) => {
    const raw = {};
    let adrPref = null;
    for (const line of card.split(/\r?\n/)) {
      const idx = line.indexOf(':');
      if (idx < 1) continue;
      const head = line.slice(0, idx);
      let value = line.slice(idx + 1);
      const [nameWithGroup, ...params] = head.split(';');
      const name = nameWithGroup.split('.').pop().toUpperCase();
      const p = params.join(';').toUpperCase();
      if (p.includes('QUOTED-PRINTABLE')) value = decodeQP(value);
      if (name === 'FN') raw.display_name = unescapeV(value);
      else if (name === 'X-SPOUSE' || name === 'X-ABRELATEDNAMES') raw.p2_first = raw.p2_first || unescapeV(value).split(' ')[0];
      else if (name === 'N') {
        const [last, first, middle, prefix, suffix] = splitV(value);
        Object.assign(raw, { last, first, middle, prefix, suffix });
      } else if (name === 'NICKNAME') raw.nickname = unescapeV(value);
      else if (name === 'ORG') raw.company = splitV(value)[0];
      else if (name === 'ADR') {
        const isHome = /HOME|PREF/.test(p);
        if (adrPref && !isHome) continue;
        const [pobox, ext, street, city, region, postal, country] = splitV(value);
        Object.assign(raw, { pobox, address_2: ext, street, city, region, postal_code: postal, country });
        adrPref = adrPref || isHome || 'any';
      } else if (name === 'TEL') {
        const slot = /FAX/.test(p) ? 'fax' : /CELL|MOBILE|IPHONE/.test(p) ? 'phone' : /HOME|VOICE|LANDLINE/.test(p) ? 'landline' : 'phone';
        if (!raw[slot]) raw[slot] = value;
        else if (!raw.phone) raw.phone = value;
      }
      else if (name === 'EMAIL' && !raw.email) raw.email = value;
      else if (name === 'BDAY') raw.birthday = value.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
      else if (name === 'NOTE') raw.notes = unescapeV(value);
      else if (name === 'CATEGORIES') raw.tags = unescapeV(value);
    }
    // vCard keeps the parts in N; FN is only the fallback.
    if (raw.first || raw.last) raw.display_name = '';
    return toContact(raw);
  });
  return { contacts, format: 'vcard', columns: null, matched: [] };
}

// --- detect, parse, compare ---------------------------------------------------

function parseFile(buf, filename = '') {
  const head = csv.decode(buf.slice(0, 2000)).trimStart();
  if (/\.vcf$/i.test(filename) || /^BEGIN:VCARD/i.test(head)) return fromVcard(buf);
  return fromCsv(buf);
}

const nameKey = (s) => String(s || '').toLowerCase().replace(/&|\band\b/g, ' ').replace(/[^a-z0-9]/g, '');
const addrKey = (c) => {
  const street = String(c.address_1 || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').split(' ').slice(0, 2).join('');
  const zip = String(c.postal_code || '').replace(/\s/g, '').slice(0, 5).toLowerCase();
  return street && zip ? `${street}|${zip}` : '';
};
// Last-name match at the same address ("Joe Russo" vs "Nina & Joe Russo").
const lastWord = (s) => String(s || '').toLowerCase().replace(/[^a-z ]/g, '').trim().split(/\s+/).pop() || '';

// Decide what to do with each incoming contact: new, a possible duplicate of an existing
// contact (or of an earlier row in the same file), or skipped because it has no name.
function review(contacts, existing) {
  const byName = new Map();
  const byAddr = new Map();
  const remember = (c, ref) => {
    if (nameKey(c.display_name)) byName.set(nameKey(c.display_name), ref);
    const a = addrKey(c);
    if (a) byAddr.set(`${a}|${lastWord(c.display_name)}`, ref);
  };
  for (const e of existing) remember(e, { id: e.id, name: e.display_name, contact: e });

  return contacts.map((c, i) => {
    if (!c.display_name) return { i, contact: c, status: 'skip', reason: 'No name', action: 'skip' };
    const a = addrKey(c);
    const match = byName.get(nameKey(c.display_name)) || (a && byAddr.get(`${a}|${lastWord(c.display_name)}`));
    let row;
    if (match) {
      const fills = match.contact
        ? FIELDS.filter((f) => c[f] && !match.contact[f])
        : [];
      row = {
        i, contact: c, status: 'duplicate',
        reason: match.id ? `Same as ${match.name}` : `Repeats row ${match.row + 1}`,
        matchId: match.id || null,
        fills,
        action: match.id && fills.length ? 'merge' : 'skip',
      };
    } else {
      row = { i, contact: c, status: 'new', action: 'add' };
    }
    if (row.status === 'new') remember(c, { row: i, name: c.display_name });
    return row;
  });
}

module.exports = { parseFile, fromCsv, fromVcard, review, toContact, FIELDS, headerMap, cleanTags };
