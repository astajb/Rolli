const N = require('../public/names.js');
const TZ = process.env.TZ || undefined;
const V = Date.now().toString(36);

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const json = (o) => JSON.stringify(o).replace(/</g, '\\u003c');

const fmt = (opts) => (iso) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, ...opts }).format(new Date(iso));
const fmtDate = fmt({ month: 'short', day: 'numeric', year: 'numeric' });
const fmtMonth = fmt({ month: 'short', year: 'numeric' });

const ICON = {
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>',
  env: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="1.5"/><path d="m3 7 9 6 9-6"/></svg>',
  letter: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h7M9 8h3"/></svg>',
  logo: '<svg viewBox="0 0 28 28" aria-hidden="true"><rect x="4" y="8" width="20" height="14" rx="2"/><path d="M9 8V5h10v3M4 13h20"/></svg>',
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>',
};

// One address block, as it prints on an envelope.
function addressLines(c, { name = true } = {}) {
  const cityLine = [c.city, [c.region, c.postal_code].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return [
    name ? c.envelope_name || c.display_name : null,
    c.address_1, c.address_2, cityLine,
    c.country ? c.country.toUpperCase() : null,
  ].filter(Boolean);
}
const hasAddress = (c) => Boolean(c.address_1 && (c.city || c.postal_code));

function layout({ title, user, body, page = '', head = '', theme = 'light' }) {
  return `<!doctype html>
<html lang="en" data-theme="${theme === 'dark' ? 'dark' : 'light'}"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="${theme === 'dark' ? '#14171C' : '#ffffff'}">
<title>${esc(title ? `${title} · Rolli` : 'Rolli')}</title>
<link rel="stylesheet" href="/style.css?v=${V}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
${head}
</head><body class="${esc(page)}">
${body}
<script src="/app.js?v=${V}" defer></script>
</body></html>`;
}

const COPY = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
const SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';

function viewTabs(active) {
  const t = (href, id, label) => `<a href="${href}"${active === id ? ' aria-current="page" class="on"' : ''}>${label}</a>`;
  return `<nav class="views" aria-label="Views">${t('/', 'list', 'List')}${t('/rolodex', 'rolodex', 'Rolodex')}${t('/map', 'map', 'Map')}</nav>`;
}

function themeToggle(next) {
  return `<form method="post" action="/theme" class="themeform">
    <input type="hidden" name="next" value="${esc(next || '/')}">
    <button class="iconbtn themebtn" data-theme-toggle aria-label="Switch between light and dark mode"><span class="when-light">${MOON}</span><span class="when-dark">${SUN}</span></button>
  </form>`;
}

function userChip(user, next = '') {
  const n = next ? `?next=${encodeURIComponent(next)}` : '';
  return user
    ? `<a class="chip" href="/who${n}" title="Switch user">${esc(user.name)}</a>`
    : `<a class="chip ghost" href="/who${n}">Pick your name</a>`;
}

function subHeader({ back = '/', backLabel = 'Back to contacts', title, sub = '', user, next, actions = '' }) {
  return `<div class="subhead">
    <div><a class="back" href="${esc(back)}">← ${esc(backLabel)}</a>
      <h1>${esc(title)}</h1>${sub ? `<p class="muted">${sub}</p>` : ''}</div>
    <div class="row">${actions}${userChip(user, next)}</div>
  </div>`;
}

const flashBox = (flash) => (flash ? `<div class="flash ${esc(flash.kind || '')}" role="status">${esc(flash.text)}</div>` : '');

// --- who --------------------------------------------------------------------------

function who({ users, next }) {
  const n = next ? `?next=${encodeURIComponent(next)}` : '';
  return layout({
    title: 'Who are you?',
    page: 'narrow',
    body: `<main class="wrap small">
    <a class="brand" href="/">${ICON.logo}Rolli</a>
    <h1>Who's here?</h1>
    <p class="muted">Tap your name. No passwords. Rolli notes who adds and changes contacts.</p>
    <div class="names">
      ${users.map((u) => `
        <form method="post" action="/who/${u.id}${n}">
          <button class="name"><span class="av">${esc(u.name[0].toUpperCase())}</span>${esc(u.name)}</button>
        </form>`).join('')}
      <form method="post" action="/users${n}" class="name add">
        <span class="av">+</span>
        <label class="sr" for="newname">Your first name</label>
        <input id="newname" name="name" placeholder="Add your first name" maxlength="40" autocomplete="off" required>
        <button class="link">Add</button>
      </form>
    </div></main>`,
  });
}

// --- home: list + detail ---------------------------------------------------------

function home({ user, contacts, total, tags, search, tag, current, flash, selfUrl }) {
  const letters = [];
  const groups = [];
  for (const c of contacts) {
    const L = (c.sort_name[0] || '#').toUpperCase().replace(/[^A-Z]/, '#');
    if (!groups.length || groups.at(-1).L !== L) { groups.push({ L, items: [] }); letters.push(L); }
    groups.at(-1).items.push(c);
  }
  const keep = (extra) => {
    const p = new URLSearchParams();
    if (search) p.set('q', search);
    if (tag) p.set('tag', tag);
    for (const [k, v] of Object.entries(extra)) v === null ? p.delete(k) : p.set(k, v);
    const s = p.toString();
    return '/' + (s ? `?${s}` : '');
  };
  const rail = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((L) => letters.includes(L)
    ? `<a href="#L-${L}">${L}</a>` : `<span aria-hidden="true">${L}</span>`).join('');

  const list = groups.map((g) => `
    <div class="group" id="L-${g.L}"><div class="lh">${g.L}</div>
    ${g.items.map((c) => `
      <div class="crow${current && current.id === c.id ? ' on' : ''}">
        <label class="tick"><input type="checkbox" name="ids" value="${c.id}" form="sel" aria-label="Select ${esc(c.display_name)}"></label>
        <a class="cname" href="${esc(keep({ c: c.id }))}">
          <b>${esc(c.display_name)}</b>
          <small>${esc([c.address_1, c.city].filter(Boolean).join(', ') || 'No address yet')}</small>
        </a>
      </div>`).join('')}
    </div>`).join('');

  const detail = current ? contactDetail(current, keep) : `
    <div class="empty-detail">
      ${total ? '<p>Pick a contact to see the details.</p>' : `<p><b>No contacts yet.</b></p><p>Add one, or import a CSV or vCard file from Google Contacts, Outlook or a spreadsheet.</p>
      <p class="row center"><a class="btn" href="/c/new">+ Add contact</a><a class="btn ghost" href="/import">Import a file</a></p>`}
    </div>`;

  return layout({
    title: current ? current.display_name : '',
    page: `home${current ? ' has-detail' : ''}`,
    body: `
<header class="top">
  <a class="brand" href="/">${ICON.logo}Rolli</a>
  ${viewTabs('list')}
  <form class="search" action="/" role="search">
    ${ICON.search}
    <label class="sr" for="q">Search contacts</label>
    <input id="q" type="search" name="q" value="${esc(search)}" placeholder="Search name, street, town, tag…">
    ${tag ? `<input type="hidden" name="tag" value="${esc(tag)}">` : ''}
  </form>
  <div class="row actions">
    <a class="btn ghost" href="/import">Import</a>
    <button class="btn ghost" form="sel" formaction="/envelopes" data-sel-label="Print envelopes" aria-label="Print envelopes">${ICON.env}<span>Print envelopes</span></button>
    <button class="btn ghost" form="sel" formaction="/merge" data-sel-label="Mail merge" aria-label="Mail merge">${ICON.letter}<span>Mail merge</span></button>
    <a class="btn" href="/c/new">+ Add contact</a>
    ${themeToggle(selfUrl)}
    ${userChip(user, selfUrl)}
  </div>
</header>
<form id="sel" method="get" action="/envelopes">
  ${search ? `<input type="hidden" name="q" value="${esc(search)}">` : ''}
  ${tag ? `<input type="hidden" name="tag" value="${esc(tag)}">` : ''}
</form>
${flashBox(flash)}
<div class="shell">
  <nav class="rail" aria-label="Jump to letter">${rail}</nav>
  <section class="list" aria-label="Contacts">
    <div class="listbar">
      <label class="tick all"><input type="checkbox" id="all" aria-label="Select all shown"></label>
      <span class="muted" id="count" data-total="${contacts.length}">${contacts.length} of ${total} contacts</span>
    </div>
    ${tags.length ? `<div class="tagbar">
      <a class="tag${!tag ? ' on' : ''}" href="${esc(keep({ tag: null, c: null }))}">All</a>
      ${tags.map((t) => `<a class="tag${tag && tag.toLowerCase() === t.name.toLowerCase() ? ' on' : ''}" href="${esc(keep({ tag: t.name, c: null }))}">${esc(t.name)} <small>${t.n}</small></a>`).join('')}
    </div>` : ''}
    <div class="items">${list || `<p class="empty">${search || tag ? 'Nothing matches.' : 'No contacts yet.'}</p>`}
      <p class="foot"><a href="/data">Backup &amp; data</a> · <a href="/export.csv">Export CSV</a></p></div>
  </section>
  <main class="detail">${detail}</main>
</div>`,
  });
}

function contactDetail(c, keep) {
  const lines = addressLines(c);
  const last = c.prints[0];
  return `
  <a class="back only-narrow" href="${esc(keep({ c: null }))}">← All contacts</a>
  <div class="dhead">
    <div>
      <h1 id="dname">${esc(c.display_name)}</h1>
      <div class="chips">${c.tags.map((t) => `<a class="pill" href="/?tag=${encodeURIComponent(t)}">${esc(t)}</a>`).join('')}</div>
    </div>
    <div class="row">
      <a class="btn ghost" href="/c/${c.id}/edit">Edit</a>
      <a class="btn ghost" href="/map?c=${c.id}">Map</a>
      <a class="btn dark" href="/envelopes?ids=${c.id}">Print this envelope</a>
    </div>
  </div>
  <div class="cards">
    <div class="card wide envcard" data-id="${c.id}">
      <div class="envhead">
        <span class="label">Envelope address</span>
        ${c.kind === 'couple' || c.envelope_own ? `<div class="seg stylechips" role="radiogroup" aria-label="How to write the names">
          ${(c.kind === 'couple' ? Object.entries(N.STYLES) : []).map(([k, l]) => [k, l.replace(', both names', '').replace('Both first names', 'Both names').replace('Whole family', 'Family')])
            .concat(c.envelope_own ? [['own', 'Your own']] : [])
            .map(([k, l]) => `<form method="post" action="/c/${c.id}/style"><input type="hidden" name="style" value="${k}"><button role="radio" aria-checked="${(c.envelope_custom ? 'own' : c.couple_style) === k}" data-style="${k}"${(c.envelope_custom ? 'own' : c.couple_style) === k ? ' class="on"' : ''}>${esc(l)}</button></form>`).join('')}
        </div>` : ''}
      </div>
      <div class="envbody">
        <div class="addr">
          <div class="nameline"><span id="envline">${esc(lines[0] || '')}</span>
            <button type="button" class="copybtn" data-copy="name" aria-label="Copy the name line">${COPY}<span>Copy</span></button></div>
          <div id="envrest">${hasAddress(c) ? lines.slice(1).map(esc).join('<br>') : '<span class="warn">No mailing address yet</span>'}</div>
        </div>
        <div class="envside">
          ${hasAddress(c) ? `<button type="button" class="copybtn big" data-copy="all">${COPY}<span>Copy whole address</span></button>` : ''}
          <span class="muted small">${last ? `Last printed ${esc(fmtMonth(last.printed_at))}` : 'Never printed'}</span>
        </div>
      </div>
      <p class="muted small envnote" id="envnote" hidden></p>
    </div>
    <div class="card">
      ${[['Mobile', c.phone, 'tel'], ['Landline', c.landline, 'tel'], ['Fax', c.fax, ''], ['Email', c.email, 'mail'], ['Birthday', c.birthday, ''], ['Greeting', c.greeting ? `Dear ${c.greeting},` : '', '']].filter(([k, v]) => v || ['Mobile', 'Email'].includes(k)).map(([k, v, link]) => `
        <div class="kv"><span class="label">${k}</span><span${k === 'Greeting' ? ' id="greetline"' : ''}>${v ? (link === 'mail' ? `<a href="mailto:${esc(v)}">${esc(v)}</a>` : link === 'tel' ? `<a href="tel:${esc(v.replace(/[^\d+]/g, ''))}">${esc(v)}</a>` : esc(v)) : '<span class="muted">—</span>'}</span></div>`).join('')}
    </div>
    <div class="card">
      <span class="label">Notes</span>
      <p class="notes">${c.notes ? esc(c.notes) : '<span class="muted">No notes yet.</span>'}</p>
    </div>
    ${c.prints.length ? `<div class="card wide"><span class="label">Print log</span>
      <ul class="log">${c.prints.map((p) => `<li>${esc(p.kind === 'letter' ? 'Letter' : 'Envelope')} · ${esc(fmtDate(p.printed_at))}${p.by ? ` · ${esc(p.by)}` : ''}</li>`).join('')}</ul></div>` : ''}
  </div>
  <p class="muted small">Added ${esc(fmtDate(c.created_at))}${c.created_by_name ? ` by ${esc(c.created_by_name)}` : ''}${c.updated_at !== c.created_at ? ` · changed ${esc(fmtDate(c.updated_at))}${c.updated_by_name ? ` by ${esc(c.updated_by_name)}` : ''}` : ''}</p>`;
}

// --- add / edit ---------------------------------------------------------------------

const GUIDE = [
  ['Any man', 'Mr.', 'Married or not.'],
  ['Married woman', 'Mrs.', 'Or Ms. if she prefers, or kept her own last name.'],
  ['Widowed woman', 'Mrs.', 'Stays Mrs. "Mrs. John Smith" is the traditional form.'],
  ['Divorced woman', 'Ms.', 'Or Mrs. with her own first name, if she kept Mrs.'],
  ['Never-married woman', 'Ms.', 'Miss for girls and young women.'],
  ['Woman, not sure', 'Ms.', 'Always correct, assumes nothing.'],
  ['Boy under 13', 'Master', 'Then Mr. Girls are Miss.'],
  ['Doctor, clergy, judge', 'Dr. · Rev. · Hon.', 'Their professional title comes first.'],
  ['Prefers neither', 'Mx.', 'A gender-neutral title.'],
];

function contactForm({ user, contact, allTags, error }) {
  const c = { kind: 'person', couple_style: 'formal', ...(contact || {}) };
  const isNew = !c.id;
  const f = (name, label, attrs = '', cls = '') => `
    <label class="f ${cls}">${label}
      <input name="${name}" value="${esc(c[name])}" ${attrs}>
    </label>`;
  const sel = (name, label, options, cls = '') => `
    <label class="f ${cls}">${label}
      <select name="${name}"><option value=""></option>${options.map((o) => `<option${o === c[name] ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>
    </label>`;
  const personRow = (n, firstLabel) => `
    <div class="namerow">
      ${sel(`p${n}_title`, 'Title', N.TITLES)}
      ${f(`p${n}_first`, firstLabel, 'maxlength="60" autocomplete="off"')}
      ${f(`p${n}_middle`, 'Middle', 'maxlength="60" autocomplete="off"')}
      ${f(`p${n}_last`, 'Last name', 'maxlength="60" autocomplete="off"')}
      ${sel(`p${n}_suffix`, 'Suffix', N.SUFFIXES)}
    </div>`;
  const kinds = [['person', 'One person'], ['couple', 'Couple'], ['family', 'Family or business']];
  return layout({
    title: isNew ? 'New contact' : `Edit ${c.display_name}`,
    page: 'page wide',
    body: `<main class="wrap">
    ${subHeader({ back: isNew ? '/' : `/?c=${c.id}`, title: isNew ? 'New contact' : 'Edit contact', user, next: isNew ? '/c/new' : `/c/${c.id}/edit` })}
    ${error ? `<div class="flash bad" role="alert">${esc(error)}</div>` : ''}
    <div class="formgrid">
    <form method="post" action="${isNew ? '/c' : `/c/${c.id}`}" class="cform" id="cform" data-kind="${esc(c.kind)}">
      <section class="formcard">
        <div class="span4 row between flexwrap">
          <h2>Who's on the envelope</h2>
          <div class="seg" role="radiogroup" aria-label="This contact is">
            ${kinds.map(([v, l]) => `<label><input type="radio" name="kind" value="${v}"${c.kind === v ? ' checked' : ''}><span>${l}</span></label>`).join('')}
          </div>
        </div>
        <div class="span4 only-family">
          <div class="namerow two">
            ${f('display_name', 'Family or business name', 'maxlength="120" autocomplete="off" placeholder="The Delaney Family, or Holbrook Pizza"')}
            ${f('family_last', 'Family last name (optional)', 'maxlength="60" autocomplete="off" placeholder="Delaney"').replace('name="family_last" value=""', `name="family_last" value="${esc(c.kind === 'family' ? c.p1_last : '')}"`)}
          </div>
        </div>
        <div class="span4 not-family">${personRow(1, 'First name')}</div>
        <div class="span4 only-person marital">
          <label class="f">Marital status <span class="hint">helps pick Mrs., Ms. or Miss</span>
            <select name="p1_marital" id="marital"><option value=""></option>${Object.entries(N.MARITAL).map(([k, m]) => `<option value="${k}"${c.p1_marital === k ? ' selected' : ''}>${esc(m.label)}</option>`).join('')}</select>
          </label>
          <p class="tip" id="maritaltip">${c.p1_marital && N.MARITAL[c.p1_marital] ? esc(N.MARITAL[c.p1_marital].tip) : 'Pick one and Rolli suggests the title. Her own preference always wins.'}</p>
        </div>
        <div class="span4 only-couple">${personRow(2, "Partner's first name")}</div>
        <fieldset class="span4 only-couple styles">
          <legend class="label">How to write it</legend>
          ${Object.entries(N.STYLES).map(([k, l]) => `<label class="stylepick"><input type="radio" name="couple_style" value="${k}"${c.couple_style === k ? ' checked' : ''}><small>${esc(l)}</small><span class="typedx" data-example="${k}">${esc(N.envelope({ ...c, kind: 'couple', couple_style: k }))}</span></label>`).join('')}
        </fieldset>
        <div class="span4 envprev">
          <div class="grow"><span class="label">Envelope line</span><span class="typedx big" id="envprev">${esc(c.envelope_name || N.envelope(c))}</span></div>
          <div><span class="label">Letters start</span><span class="typedx" id="greetprev">Dear ${esc(c.greeting || N.greeting(c))},</span></div>
        </div>
        <div class="span4 row flexwrap gap">
          <input type="hidden" name="envelope_custom" value="0">
          <label class="check"><input type="checkbox" name="envelope_custom" value="1" id="envcustom"${c.envelope_custom ? ' checked' : ''}> Write my own envelope line</label>
        </div>
        <label class="f span2 owner" id="envown"${c.envelope_custom ? '' : ' hidden'}>Envelope line
          <input name="envelope_name" value="${esc(c.envelope_custom ? c.envelope_name : '')}" maxlength="120" autocomplete="off">
        </label>
        <label class="f span2">Greeting <span class="hint">leave blank for Rolli's</span>
          <input name="greeting" value="${esc(c.greeting_custom ? c.greeting : '')}" maxlength="80" autocomplete="off" placeholder="${esc(N.greeting(c) || 'Frank and Marie')}">
        </label>
      </section>

      <section class="formcard">
        <h2 class="span4">Address</h2>
        ${f('address_1', 'Street address', 'maxlength="160" autocomplete="off"', 'span2')}
        ${f('address_2', 'Apt, suite, unit (optional)', 'maxlength="160" autocomplete="off"', 'span2')}
        ${f('city', 'City', 'maxlength="80"')}
        ${f('region', 'State / region', 'maxlength="80"')}
        ${f('postal_code', 'ZIP / postal code', 'maxlength="20"')}
        ${f('country', 'Country (blank = US)', 'maxlength="60" list="countries"')}
      </section>

      <section class="formcard">
        <h2 class="span4">Phone, fax and email</h2>
        ${f('phone', 'Mobile', 'maxlength="40" type="tel"')}
        ${f('landline', 'Landline', 'maxlength="40" type="tel"')}
        ${f('fax', 'Fax', 'maxlength="40" type="tel"')}
        ${f('email', 'Email', 'maxlength="120" type="email"')}
      </section>

      <section class="formcard">
        ${f('birthday', 'Birthday', 'maxlength="40" placeholder="Oct 9"')}
        <label class="f span3">Tags <span class="hint">separate with commas</span>
          <input name="tags" id="tags" value="${esc((c.tags || []).join(', '))}" maxlength="400" autocomplete="off" placeholder="Family, Holiday cards">
        </label>
        ${allTags.length ? `<div class="span4 chips" id="tagpick">${allTags.map((t) => `<button type="button" class="pill" data-tag="${esc(t.name)}">+ ${esc(t.name)}</button>`).join('')}</div>` : ''}
        <label class="f span4">Notes
          <textarea name="notes" rows="3" maxlength="2000">${esc(c.notes)}</textarea>
        </label>
      </section>

      <div class="row end flexwrap gap">
        ${isNew ? '' : `<button class="link red" form="delform">Delete contact</button><span class="grow"></span>`}
        <a class="btn ghost" href="${isNew ? '/' : `/?c=${c.id}`}">Cancel</a>
        <button class="btn">Save contact</button>
      </div>
    </form>
    <aside class="guide">
      <h2 class="serif">Which title?</h2>
      <p class="muted small">Rolli suggests one from these rules. The person's own preference always wins.</p>
      <dl class="guidelist">${GUIDE.map(([w, t, n]) => `<div><dt>${esc(w)}</dt><dd class="gt">${esc(t)}</dd><dd class="gn">${esc(n)}</dd></div>`).join('')}</dl>
      <div class="guidebox small">
        <b>Suffixes</b>
        <span>Jr., Sr., II and III go after the name: Mr. Frank Aiello Jr.</span>
        <span>Esq. replaces the title: Frank Aiello, Esq., never Mr. Frank Aiello, Esq.</span>
        <span>Use Dr. or MD, not both: Dr. Ana Martinez.</span>
        <b>Couples</b>
        <span>Traditional: Mr. and Mrs. Robert Lopez. Ultra formal: Mr. Robert and Mrs. Kathy Lopez, which names her too.</span>
      </div>
    </aside>
    </div>
    ${isNew ? '' : `<form id="delform" method="post" action="/c/${c.id}/delete" data-confirm="Delete ${esc(c.display_name)}? This can't be undone."></form>`}
    <datalist id="countries"><option value="Canada"><option value="Italy"><option value="Ireland"><option value="United Kingdom"><option value="Mexico"><option value="Germany"></datalist>
    </main>
    <script src="/names.js?v=${V}"></script>`,
  });
}

// --- envelopes ---------------------------------------------------------------------

const SIZES = {
  '10': { label: '#10 business (9.5 × 4.125 in)', w: 9.5, h: 4.125, to: { x: 4.1, y: 1.85 } },
  a7: { label: 'A7 card (7.25 × 5.25 in)', w: 7.25, h: 5.25, to: { x: 2.7, y: 2.4 } },
  a2: { label: 'A2 card (5.75 × 4.375 in)', w: 5.75, h: 4.375, to: { x: 2.0, y: 1.95 } },
  a9: { label: 'A9 card (8.75 × 5.75 in)', w: 8.75, h: 5.75, to: { x: 3.4, y: 2.6 } },
};
const FONTS = {
  serif: { label: 'Classic serif', css: 'Georgia, "Times New Roman", serif' },
  sans: { label: 'Clean sans', css: '"Helvetica Neue", Arial, sans-serif' },
  script: { label: 'Script (holiday)', css: '"Snell Roundhand", "Segoe Script", "Brush Script MT", cursive' },
};

function selectionBits(sel) {
  const hidden = sel.ids.length
    ? sel.ids.map((id) => `<input type="hidden" name="ids" value="${id}">`).join('')
    : `${sel.tag ? `<input type="hidden" name="tag" value="${esc(sel.tag)}">` : ''}${sel.search ? `<input type="hidden" name="q" value="${esc(sel.search)}">` : ''}`;
  const qs = new URLSearchParams();
  sel.ids.forEach((id) => qs.append('ids', id));
  if (!sel.ids.length && sel.tag) qs.set('tag', sel.tag);
  if (!sel.ids.length && sel.search) qs.set('q', sel.search);
  return { hidden, qs: qs.toString() };
}

function envelopes({ user, contacts, missing, sel, size, font, showReturn, returnAddress, selfUrl }) {
  const S = SIZES[size] || SIZES['10'];
  const F = FONTS[font] || FONTS.serif;
  const { hidden } = selectionBits(sel);
  const ret = returnAddress.split('\n').map((l) => l.trim()).filter(Boolean);
  const env = (c, i) => `
    <section class="envelope" aria-label="Envelope ${i + 1} of ${contacts.length}">
      ${showReturn && ret.length ? `<div class="ret">${ret.map(esc).join('<br>')}</div>` : ''}
      <div class="stamp" aria-hidden="true">Stamp</div>
      <div class="to">${addressLines(c).map(esc).join('<br>')}</div>
    </section>`;
  const pageCss = `<style>
    @page{size:${S.w}in ${S.h}in;margin:0}
    .envelope{width:${S.w}in;height:${S.h}in;font-family:${F.css}}
    .envelope .to{left:${S.to.x}in;top:${S.to.y}in;max-width:${(S.w - S.to.x - 0.3).toFixed(2)}in}
  </style>`;
  return layout({
    title: 'Print envelopes',
    page: 'tool',
    head: pageCss,
    body: `<div class="toolshell">
  <aside class="side no-print">
    ${subHeader({ title: 'Print envelopes', sub: `${contacts.length} envelope${contacts.length === 1 ? '' : 's'}${sel.tag ? ` · ${esc(sel.tag)}` : ''}`, user, next: selfUrl })}
    <form method="get" action="/envelopes" class="stack" data-autosubmit>
      ${hidden}
      <label class="f">Envelope size
        <select name="size">${Object.entries(SIZES).map(([k, v]) => `<option value="${k}"${k === size ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}</select>
      </label>
      <label class="f">Font
        <select name="font">${Object.entries(FONTS).map(([k, v]) => `<option value="${k}"${k === font ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}</select>
      </label>
      <input type="hidden" name="ret" value="0">
      <label class="check"><input type="checkbox" name="ret" value="1"${showReturn ? ' checked' : ''}> Print return address</label>
      <noscript><button class="btn ghost">Update preview</button></noscript>
    </form>
    <form method="post" action="/settings/return" class="stack">
      <input type="hidden" name="next" value="${esc(selfUrl)}">
      <label class="f">Return address
        <textarea name="return_address" rows="3" maxlength="300" placeholder="Your names&#10;Street&#10;Town, ST ZIP">${esc(returnAddress)}</textarea>
      </label>
      <button class="btn ghost small">Save return address</button>
    </form>
    ${missing.length ? `<div class="flash bad">Left out, no mailing address: ${missing.map((m) => `<a href="/c/${m.id}/edit">${esc(m.display_name)}</a>`).join(', ')}</div>` : ''}
    <div class="stack bottom">
      <button class="btn big" data-print="envelope" data-ids="${contacts.map((c) => c.id).join(',')}"${contacts.length ? '' : ' disabled'}>Print ${contacts.length} envelope${contacts.length === 1 ? '' : 's'}</button>
      <button class="btn ghost" data-print="test"${contacts.length ? '' : ' disabled'}>Print a test on plain paper</button>
      <p class="muted small">Pick <b>Save as PDF</b> as the printer to get a PDF instead. In the print dialog, set margins to <b>None</b> and scale to <b>100%</b>. Feed envelopes the way your printer's envelope icon shows.</p>
    </div>
  </aside>
  <main class="preview">
    <p class="muted no-print">${contacts.length ? 'Preview' : 'Nothing to print. Go back and tick some contacts, or pick a tag.'}</p>
    <div class="envelopes">${contacts.map(env).join('')}</div>
  </main>
</div>`,
  });
}

// --- mail merge -----------------------------------------------------------------------

const MERGE_FIELDS = [
  ['greeting', 'Greeting'], ['envelope_name', 'Envelope name'], ['title', 'Title'], ['first_name', 'First name'], ['last_name', 'Last name'],
  ['address', 'Address block'], ['street', 'Street'], ['city', 'City'], ['state', 'State'],
  ['zip', 'ZIP'], ['today', "Today's date"],
];

function merge({ user, contacts, sel, templates, template, selfUrl, flash }) {
  const { hidden, qs } = selectionBits(sel);
  const data = contacts.map((c) => ({
    id: c.id, greeting: c.greeting, envelope_name: c.envelope_name || c.display_name, display_name: c.display_name,
    title: c.p1_title, first_name: c.p1_first, last_name: c.p1_last || c.p2_last,
    address: addressLines(c).join('\n'), street: [c.address_1, c.address_2].filter(Boolean).join(', '),
    city: c.city, state: c.region, zip: c.postal_code, country: c.country,
  }));
  return layout({
    title: 'Mail merge',
    page: 'tool merge',
    head: '<style>@page{size:letter;margin:1in}</style>',
    body: `<div class="toolshell">
  <aside class="side no-print">
    ${subHeader({ title: 'Mail merge letter', sub: `${contacts.length} contact${contacts.length === 1 ? '' : 's'}${sel.tag ? ` · ${esc(sel.tag)}` : ''}`, user, next: selfUrl })}
    ${flashBox(flash)}
    <form method="get" action="/merge" class="stack" data-autosubmit>
      ${hidden}
      <label class="f">Template
        <select name="t">${templates.map((t) => `<option value="${t.id}"${template && t.id === template.id ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
      </label>
    </form>
    <div class="stack">
      <span class="label">Insert a field</span>
      <div class="chips">${MERGE_FIELDS.map(([k, l]) => `<button type="button" class="pill" data-field="${k}">${esc(l)}</button>`).join('')}</div>
    </div>
    <div class="stack bottom">
      <button class="btn big" data-print="letter" data-ids="${contacts.map((c) => c.id).join(',')}"${contacts.length ? '' : ' disabled'}>Print ${contacts.length} letter${contacts.length === 1 ? '' : 's'}</button>
      <button class="btn ghost dark-line" data-print="pdf" data-ids="${contacts.map((c) => c.id).join(',')}"${contacts.length ? '' : ' disabled'}>Save as one PDF</button>
      <a class="btn ghost" href="/merge.csv?${esc(qs)}">Download CSV for Word mail merge</a>
      <p class="muted small">For a PDF, pick <b>Save as PDF</b> as the printer. Every letter is its own page.</p>
    </div>
  </aside>
  <main class="mergemain">
    <form method="post" action="/templates${template ? `/${template.id}` : ''}" class="editor no-print" id="tform">
      <input type="hidden" name="next" value="${esc(selfUrl)}">
      <div class="row">
        <label class="sr" for="tname">Template name</label>
        <input id="tname" name="name" class="tname" value="${esc(template ? template.name : 'New letter')}" maxlength="80">
        <button class="btn ghost small" name="as" value="save">Save</button>
        <button class="btn ghost small" name="as" value="new">Save as new</button>
      </div>
      <label class="sr" for="body">Letter text</label>
      <textarea id="body" name="body" maxlength="20000">${esc(template ? template.body : '')}</textarea>
      <p class="muted small">Words in braces, like {greeting}, are filled in for each contact.</p>
    </form>
    <div class="letterwrap">
      <div class="row no-print between"><span class="label" id="lpos">Preview</span>
        <span class="row"><button type="button" class="iconbtn" data-step="-1" aria-label="Previous letter">${ICON.prev}</button><button type="button" class="iconbtn flip" data-step="1" aria-label="Next letter">${ICON.prev}</button></span></div>
      <div id="letters" class="letters"></div>
    </div>
  </main>
</div>
<script type="application/json" id="mergedata">${json({ contacts: data })}</script>`,
  });
}

// --- import ---------------------------------------------------------------------------

function importPage({ user, error }) {
  return layout({
    title: 'Import contacts',
    page: 'page',
    body: `<main class="wrap">
    ${subHeader({ title: 'Import contacts', sub: 'From Google Contacts, Outlook, iPhone, or any spreadsheet saved as CSV.', user, next: '/import' })}
    ${error ? `<div class="flash bad" role="alert">${esc(error)}</div>` : ''}
    <form method="post" action="/import" enctype="multipart/form-data" class="formcard drop" id="importform">
      <label class="dropzone span4">
        <input type="file" name="file" accept=".csv,.vcf,.txt,text/csv,text/vcard" required>
        <b>Choose a .csv or .vcf file</b>
        <span class="muted">or drag it here</span>
      </label>
      <div class="span4 row end"><button class="btn">Read file</button></div>
    </form>
    <div class="help">
      <h2>Where to get the file</h2>
      <ul>
        <li><b>Google Contacts:</b> contacts.google.com → Export → Google CSV.</li>
        <li><b>Outlook:</b> People → Manage contacts → Export contacts.</li>
        <li><b>iPhone / Mac:</b> select contacts in Contacts on a Mac or iCloud.com → Export vCard.</li>
        <li><b>Excel or Google Sheets:</b> save as CSV. Put column names in the first row: Name, Address, City, State, ZIP. Optional: Envelope name, Greeting, Phone, Email, Birthday, Notes, Tags.</li>
      </ul>
      <p class="muted">Nothing is saved until you check the preview and press Import.</p>
    </div>
    </main>`,
  });
}

function importPreview({ user, imp, existingTags }) {
  const rows = imp.payload.rows;
  const n = (s) => rows.filter((r) => r.status === s).length;
  const actions = (r) => {
    if (r.status === 'skip') return '<span class="muted">Skipped · no name</span>';
    const opts = r.status === 'new'
      ? [['add', 'Add'], ['skip', 'Skip']]
      : [...(r.matchId ? [['merge', `Merge into ${r.reason.replace(/^Same as /, '')}${r.fills.length ? ` · adds ${r.fills.map((f) => f.replace(/_/g, ' ').replace('address 1', 'address')).slice(0, 2).join(', ')}` : ''}`]] : []),
        ['skip', r.reason + ' · skip'], ['add', 'Add as new anyway']];
    return `<select name="a${r.i}" aria-label="What to do with ${esc(r.contact.display_name)}" data-act>${opts.map(([v, l]) => `<option value="${v}"${v === r.action ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  };
  const willAdd = rows.filter((r) => r.action === 'add' || r.action === 'merge').length;
  return layout({
    title: 'Import preview',
    page: 'page wide',
    body: `<main class="wrap">
    <form method="post" action="/import/${imp.id}">
    ${subHeader({ back: '/import', backLabel: 'Choose another file', title: 'Import preview', sub: `${esc(imp.filename)} · ${rows.length} row${rows.length === 1 ? '' : 's'} read · nothing saved yet`, user, next: `/import/${imp.id}`,
      actions: `<button class="btn" id="importbtn"${willAdd ? '' : ' disabled'}>Import ${willAdd} contact${willAdd === 1 ? '' : 's'}</button>` })}
    <div class="row flexwrap gap">
      <span class="pill good">${n('new')} new</span>
      <span class="pill warnp">${n('duplicate')} possible duplicate${n('duplicate') === 1 ? '' : 's'}</span>
      <span class="pill">${n('skip')} skipped · no name</span>
      <label class="row grow end small">Also tag everything imported as
        <input name="tag_all" list="taglist" maxlength="40" placeholder="No tag" class="mini">
        <datalist id="taglist">${existingTags.map((t) => `<option value="${esc(t.name)}">`).join('')}</datalist>
      </label>
    </div>
    ${imp.payload.matched && imp.payload.matched.length ? `<details class="muted small"><summary>Columns Rolli used</summary><p>${imp.payload.matched.map(esc).join(' · ')}</p></details>` : ''}
    <div class="tablebox"><table class="itable">
      <thead><tr><th>Name</th><th>Envelope address</th><th>Phone / email</th><th>Tags</th><th>What to do</th></tr></thead>
      <tbody>${rows.map((r) => {
        const c = r.contact;
        const a = addressLines(c, { name: false });
        return `<tr class="${r.status}">
          <td><b>${esc(c.display_name) || '<span class="muted">(no name)</span>'}</b>${c.envelope_name && c.envelope_name !== c.display_name ? `<br><small class="muted">${esc(c.envelope_name)}</small>` : ''}</td>
          <td>${a.length ? a.map(esc).join('<br>') : '<span class="warn">No address</span>'}</td>
          <td>${[c.phone, c.email].filter(Boolean).map(esc).join('<br>') || '<span class="muted">—</span>'}</td>
          <td>${c.tags.map(esc).join(', ') || '<span class="muted">—</span>'}</td>
          <td>${actions(r)}</td></tr>`;
      }).join('')}</tbody>
    </table></div>
    </form></main>`,
  });
}

// --- data -----------------------------------------------------------------------------

function dataPage({ user, count, flash }) {
  return layout({
    title: 'Backup & data',
    page: 'page',
    body: `<main class="wrap">
    ${subHeader({ title: 'Backup & data', sub: `${count} contact${count === 1 ? '' : 's'}`, user, next: '/data' })}
    ${flashBox(flash)}
    <div class="formcard">
      <div class="span4"><h2>Download</h2>
        <p class="row flexwrap gap"><a class="btn" href="/data/backup">Full backup (.db)</a><a class="btn ghost" href="/export.csv">All contacts as CSV</a><a class="btn ghost" href="/export.vcf">All contacts as vCard</a></p></div>
      <form class="span4" method="post" action="/data/restore" enctype="multipart/form-data" data-confirm="Restore replaces every contact with the ones in the backup. A safety copy is kept first. Go ahead?">
        <h2>Restore</h2>
        <p class="muted">Replaces everything with a Rolli backup file.</p>
        <p class="row flexwrap gap"><input type="file" name="file" accept=".db" required><button class="btn ghost">Restore</button></p>
      </form>
      <form class="span4" method="post" action="/data/purge" data-confirm="Delete every contact? A safety copy is kept first.">
        <h2>Purge</h2>
        <p class="muted">Deletes all contacts, tags and the print log. Names, templates and your return address stay.</p>
        <p><button class="link red">Delete all contacts</button></p>
      </form>
    </div></main>`,
  });
}


// --- rolodex --------------------------------------------------------------------------

const MONTH_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function rolodex({ user, card, prevId, nextId, pos, count, letters, season, cardTag, checklist, sentCount, birthdays, sentAt, selfUrl, mailHint }) {
  const tabs = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((L) => {
    const id = letters.get(L);
    const on = card && card.sort_letter === L;
    return id ? `<a class="ltab${on ? ' on' : ''}" href="/rolodex?c=${id}"${on ? ' aria-current="true"' : ''}>${L}</a>` : `<span class="ltab off" aria-hidden="true">${L}</span>`;
  }).join('');
  const lines = card ? addressLines(card) : [];
  const cardHtml = card ? `
    <div class="deck" data-prev="${prevId}" data-next="${nextId}">
      <div class="behind b2"><span class="btab">${esc(letters.nextLetter2 || '')}</span></div>
      <div class="behind b1"><span class="btab">${esc(letters.nextLetter1 || '')}</span></div>
      <article class="icard" aria-label="${esc(card.display_name)}">
        <span class="ftab">${esc(card.sort_letter)}</span>
        <div class="icard-head">
          <div>
            <h1>${esc(card.display_name)}</h1>
            <div class="icard-tags">${card.tags.map(esc).join(' · ') || '&nbsp;'}</div>
          </div>
          ${sentAt ? `<div class="stamp-sent">Card sent<br>${esc(fmt({ month: 'short', day: 'numeric' })(sentAt))}</div>` : ''}
        </div>
        <div class="icard-body">
          <div class="typed">${hasAddress(card) ? lines.map(esc).join('<br>') : `${esc(lines[0] || '')}<br><span class="warn">No mailing address</span>`}</div>
          <div class="typed">
            ${card.landline ? `<div>☎ <a href="tel:${esc(card.landline.replace(/[^\d+]/g, ''))}">${esc(card.landline)}</a></div>` : ''}
            ${card.phone ? `<div>✆ <a href="tel:${esc(card.phone.replace(/[^\d+]/g, ''))}">${esc(card.phone)}</a></div>` : ''}
            ${card.fax ? `<div>⎙ Fax ${esc(card.fax)}</div>` : ''}
            ${card.email ? `<div>✉ <a href="mailto:${esc(card.email)}">${esc(card.email)}</a></div>` : ''}
            ${card.birthday ? `<div>✦ Birthday ${esc(card.birthday)}</div>` : ''}
          </div>
        </div>
        ${card.notes ? `<p class="typed note">${esc(card.notes)}</p>` : ''}
        <div class="icard-actions">
          <form method="post" action="/sent/${card.id}" data-sent-form>
            <input type="hidden" name="next" value="${esc(selfUrl)}">
            <input type="hidden" name="on" value="${sentAt ? '0' : '1'}">
            <button class="btn small ${sentAt ? 'ghost' : ''}">${sentAt ? `Undo card sent` : `Mark ${season} card sent`}</button>
          </form>
          <a class="btn small ghost" href="/c/${card.id}/edit">Edit</a>
          <a class="btn small ghost" href="/envelopes?ids=${card.id}">Envelope</a>
          <a class="btn small ghost" href="/map?c=${card.id}">On the map</a>
        </div>
      </article>
    </div>
    <div class="flip">
      <a class="iconbtn round" href="/rolodex?c=${prevId}" aria-label="Previous card" data-key="ArrowLeft">${ICON.prev}</a>
      <span class="muted">Card ${pos} of ${count}</span>
      <a class="iconbtn round flipx" href="/rolodex?c=${nextId}" aria-label="Next card" data-key="ArrowRight">${ICON.prev}</a>
    </div>
    <nav class="ltabs" aria-label="Jump to letter">${tabs}</nav>
    <p class="muted small">Flip with the arrow keys or by swiping on your phone.</p>`
    : `<div class="empty-detail"><p><b>No contacts yet.</b></p><p><a class="btn" href="/import">Import a file</a></p></div>`;

  const pct = checklist.length ? Math.round((sentCount / checklist.length) * 100) : 0;
  return layout({
    title: card ? `${card.display_name} · Rolodex` : 'Rolodex',
    page: 'paper rolo',
    body: `
<header class="top">
  <a class="brand" href="/">${ICON.logo}Rolli</a>
  ${viewTabs('rolodex')}
  <form class="search" action="/rolodex" role="search">
    ${ICON.search}<label class="sr" for="rq">Find a card</label>
    <input id="rq" type="search" name="q" placeholder="Type a name to flip to it">
  </form>
  <div class="row actions">${themeToggle(selfUrl)}${userChip(user, selfUrl)}</div>
</header>
<div class="roloshell">
  <main class="rolomain">${cardHtml}</main>
  <aside class="roloside">
    <section>
      <div class="row between"><h2 class="serif">${esc(cardTag)} ${season}</h2><span class="muted small">${sentCount} of ${checklist.length} sent</span></div>
      <div class="bar"><span style="width:${pct}%"></span></div>
      ${checklist.length ? `<div class="checklist">${checklist.map((c) => `
        <form method="post" action="/sent/${c.id}" class="checkrow" data-sent-form>
          <input type="hidden" name="next" value="${esc(selfUrl)}">
          <input type="hidden" name="on" value="${c.sent ? '0' : '1'}">
          <button class="checkbtn${c.sent ? ' done' : ''}" aria-pressed="${c.sent ? 'true' : 'false'}"><span class="box" aria-hidden="true">${c.sent ? '✓' : ''}</span><span class="cn">${esc(c.display_name)}</span></button>
          <a class="muted small" href="/rolodex?c=${c.id}">${c.sent ? esc(fmt({ month: 'short', day: 'numeric' })(c.sent)) : 'not yet'}</a>
        </form>`).join('')}</div>
      ${checklist.length - sentCount ? `<a class="small strong" href="/envelopes?${checklist.filter((c) => !c.sent).map((c) => `ids=${c.id}`).join('&')}">Print envelopes for the ${checklist.length - sentCount} not sent →</a>` : '<p class="small strong">Everyone has a card. Nice work.</p>'}`
      : `<p class="muted small">Tag contacts <b>${esc(cardTag)}</b> to build this list.</p>`}
    </section>
    <section>
      <h2 class="serif">Birthdays coming up</h2>
      ${birthdays.length ? birthdays.map((b) => `
        <a class="bday" href="/rolodex?c=${b.contact.id}">
          <span class="cal"><small>${MONTH_SHORT[b.date.getMonth()]}</small>${b.date.getDate()}</span>
          <b>${esc(b.contact.display_name)}</b>
          <span class="muted small">${b.days === 0 ? 'today' : b.days === 1 ? 'tomorrow' : `in ${b.days} days`}</span>
        </a>`).join('') : '<p class="muted small">No birthdays in the next 60 days. Add them on each contact.</p>'}
    </section>
    ${mailHint ? `<a class="maplink" href="/map"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/></svg><span><b>${esc(mailHint.title)}</b><small>${esc(mailHint.sub)}</small></span></a>` : ''}
  </aside>
</div>`,
  });
}

// --- map ------------------------------------------------------------------------------

function mapPage({ user, origin, carriers, data, counts, selfUrl, focus }) {
  const waiting = counts.waiting || 0;
  const failed = counts.fail || 0;
  return layout({
    title: 'Map',
    page: 'mapview',
    head: '<link rel="stylesheet" href="/vendor/leaflet/leaflet.css">',
    body: `
<header class="top">
  <a class="brand" href="/">${ICON.logo}Rolli</a>
  ${viewTabs('map')}
  <div class="row actions">${themeToggle(selfUrl)}${userChip(user, selfUrl)}</div>
</header>
<div class="mapshell">
  <aside class="mapside">
    <section class="stack">
      <span class="label">Shipping from</span>
      <form method="post" action="/origin" class="origin">
        <label class="sr" for="origin">Your address or town</label>
        <input id="origin" name="origin" value="${esc(origin.line)}" placeholder="Street, town, state ZIP" maxlength="200" required>
        <button class="btn small">${origin.line ? 'Change' : 'Set'}</button>
      </form>
      <span class="small ${origin.status === 'fail' ? 'warn' : 'muted'}">${!origin.line ? 'Add where you mail from to see shipping times.' : origin.status === '' ? 'Finding it on the map…' : origin.status === 'fail' ? "Couldn't find that address. Try town, state and ZIP." : 'Found on the map.'}</span>
    </section>
    <fieldset class="layers">
      <legend class="label">Map layer</legend>
      ${carriers.map((k, i) => `<label class="layer"><input type="radio" name="layer" value="${k.id}"${i === 0 ? ' checked' : ''}><span class="sw sw-${k.id}"></span><span class="grow">${esc(k.name)}</span><small class="muted">${esc(k.what)}</small></label>`).join('')}
      <label class="layer"><input type="radio" name="layer" value="none"><span class="sw sw-none"></span><span class="grow">Just the contacts</span></label>
    </fieldset>
    <section class="planner">
      <span class="label">Mail-by planner</span>
      <label class="f">Needs to arrive by<input type="date" id="arrive"></label>
      <p id="mailby-text" class="small">Send by</p>
      <b id="mailby" class="big serif">—</b>
      <span id="mailby-note" class="muted small"></span>
    </section>
    <section class="legend">
      <span class="muted small">Days in transit</span>
      <div class="ramp"><span class="d1">1</span><span class="d2">2</span><span class="d3">3</span><span class="d4">4–5</span><span class="d6">6+</span></div>
      <span class="muted small">Estimates from distance and each carrier's published service maps. Not a guarantee.</span>
      ${waiting ? `<span class="small">Placing ${waiting} more address${waiting === 1 ? '' : 'es'} on the map…</span>` : ''}
      ${failed ? `<form method="post" action="/map/retry" class="small">${failed} couldn't be found. <button class="link small">Try again</button> or fix them in the list.</form>` : ''}
    </section>
  </aside>
  <main class="mapmain">
    <div id="map" aria-label="Map of contacts"></div>
    <div id="mapcard" class="mapcard" hidden></div>
    <noscript><p class="pad">The map needs JavaScript.</p></noscript>
  </main>
</div>
<script type="application/json" id="mapdata">${json({ origin: origin.lat != null ? origin : null, carriers, contacts: data, focus })}</script>
<script src="/vendor/leaflet/leaflet.js"></script>
<script src="/map.js?v=${V}" defer></script>`,
  });
}

const notFound = ({ user }) => layout({
  title: 'Not found', page: 'page',
  body: `<main class="wrap">${subHeader({ title: 'Not found', sub: 'That contact may have been deleted.', user })}</main>`,
});

module.exports = {
  esc, who, home, contactForm, envelopes, merge, importPage, importPreview, dataPage, notFound, rolodex, mapPage,
  addressLines, hasAddress, SIZES, FONTS,
};
