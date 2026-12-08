// How names go on envelopes and in letters. Shared by the server and the contact form,
// so the live preview and the printed envelope always agree.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RolliNames = factory();
})(typeof self !== 'undefined' ? self : this, () => {
  const TITLES = ['Mr.', 'Mrs.', 'Ms.', 'Miss', 'Mx.', 'Master', 'Dr.', 'Rev.', 'Fr.', 'Hon.', 'Prof.', 'Capt.', 'Lt.', 'Sgt.'];
  const SUFFIXES = ['Jr.', 'Sr.', 'II', 'III', 'IV', 'Esq.', 'MD', 'DO', 'PhD', 'DDS', 'RN', 'CPA'];
  // Generational suffixes follow the name directly; professional ones take a comma.
  const GENERATIONAL = new Set(['Jr.', 'Sr.', 'II', 'III', 'IV']);
  // Titles that outrank Mr./Mrs. and go first when a couple is written out.
  const RANKED = new Set(['Dr.', 'Rev.', 'Fr.', 'Hon.', 'Prof.', 'Capt.', 'Lt.', 'Sgt.']);

  const MARITAL = {
    married: { label: 'Married', title: 'Mrs.', tip: 'Married: Mrs. Use Ms. if she prefers it, for example if she kept her own last name.' },
    widowed: { label: 'Widowed', title: 'Mrs.', tip: "Widowed: she stays Mrs. Traditional mail uses her late husband's name (Mrs. John Smith); her own first name is just as correct today." },
    divorced: { label: 'Divorced', title: 'Ms.', tip: "Divorced: Ms. is the safe choice. If she kept Mrs., use her own first name, never her ex-husband's." },
    never: { label: 'Never married', title: 'Ms.', tip: 'Never married: Ms. for adults. Miss for girls and young women, or anyone who prefers it.' },
    unknown: { label: 'Not sure', title: 'Ms.', tip: 'Not sure: Ms. is always correct for a woman and never assumes anything.' },
  };

  const STYLES = {
    trad: 'Traditional',
    formal: 'Ultra formal, both names',
    both: 'Both first names',
    casual: 'Casual',
    family: 'Whole family',
  };

  const t = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const join = (...xs) => xs.map(t).filter(Boolean).join(' ');

  function cleanTitle(s) {
    const v = t(s).replace(/\.$/, '').toLowerCase();
    if (!v) return '';
    const hit = TITLES.find((x) => x.replace(/\.$/, '').toLowerCase() === v);
    if (hit) return hit;
    if (v === 'mister') return 'Mr.';
    if (v === 'doctor') return 'Dr.';
    if (v === 'reverend') return 'Rev.';
    return t(s);
  }
  function cleanSuffix(s) {
    const v = t(s).replace(/[.,]/g, '').toLowerCase();
    if (!v) return '';
    const hit = SUFFIXES.find((x) => x.replace(/\./g, '').toLowerCase() === v);
    if (hit) return hit;
    if (v === 'junior') return 'Jr.';
    if (v === 'senior') return 'Sr.';
    return t(s);
  }

  function person(c, n) {
    return {
      title: cleanTitle(c[`p${n}_title`]), first: t(c[`p${n}_first`]), middle: t(c[`p${n}_middle`]),
      last: t(c[`p${n}_last`]), suffix: cleanSuffix(c[`p${n}_suffix`]),
    };
  }

  // "Frank Aiello Jr." / "Frank Aiello, Esq."
  function nameWithSuffix(first, last, suffix) {
    const base = join(first, last);
    if (!suffix) return base;
    return GENERATIONAL.has(suffix) ? `${base} ${suffix}` : `${base}, ${suffix}`;
  }

  // One person, formally. Esq. replaces the title; Dr. and MD/DO/PhD are not doubled.
  function formalOne(p, { middle = true } = {}) {
    let title = p.title;
    let suffix = p.suffix;
    if (suffix === 'Esq.') title = '';
    if (title === 'Dr.' && ['MD', 'DO', 'PhD', 'DDS'].includes(suffix)) suffix = '';
    return join(title, nameWithSuffix(join(p.first, middle ? p.middle : ''), p.last, suffix));
  }

  // Who is written first in a couple: a ranked title first, else Mr., else person 1.
  function order(a, b) {
    const rank = (p) => (RANKED.has(p.title) ? 2 : p.title === 'Mr.' ? 1 : 0);
    return rank(b) > rank(a) ? [b, a] : [a, b];
  }

  function envelope(c) {
    const kind = c.kind || 'person';
    const p1 = person(c, 1);
    if (kind === 'family') {
      if (p1.last) return `The ${p1.last} Family`;
      return t(c.display_name);
    }
    if (kind !== 'couple') return formalOne(p1) || t(c.display_name);

    const p2 = person(c, 2);
    if (!p2.first && !p2.last) return formalOne(p1) || t(c.display_name);
    const style = STYLES[c.couple_style] ? c.couple_style : 'formal';
    const [a, b] = order(p1, p2);
    const sameLast = a.last && b.last && a.last.toLowerCase() === b.last.toLowerCase();
    const last = a.last || b.last;

    if (style === 'family') return `The ${sameLast || !b.last ? last : `${a.last} and ${b.last}`} Family`;
    if (style === 'casual') {
      return sameLast ? `${join(a.first, b.first && 'and', b.first)} ${last}` : `${join(a.first, a.last)} and ${join(b.first, b.last)}`;
    }
    const mrMrs = (a.title === 'Mr.' && b.title === 'Mrs.');
    if (!sameLast) return `${formalOne(a, { middle: false })} and ${formalOne(b, { middle: false })}`;
    if (style === 'trad' && mrMrs) return `Mr. and Mrs. ${nameWithSuffix(join(a.first, a.middle), last, a.suffix)}`;
    if (style === 'both' && mrMrs && !a.suffix && !b.suffix) return `Mr. and Mrs. ${a.first} and ${b.first} ${last}`;
    // Ultra formal, and the fallback when a style doesn't fit the titles.
    if (a.suffix || b.suffix) {
      return `${formalOne(a, { middle: false })} and ${formalOne(b, { middle: false })}`;
    }
    return `${join(a.title, a.first)} and ${join(b.title, b.first)} ${last}`;
  }

  function greeting(c) {
    const kind = c.kind || 'person';
    const p1 = person(c, 1);
    if (kind === 'family') return p1.last ? `${p1.last} Family` : t(c.display_name);
    if (kind !== 'couple') return p1.first || t(c.display_name);
    const p2 = person(c, 2);
    const [a, b] = order(p1, p2);
    if (c.couple_style === 'trad' && a.title === 'Mr.' && b.title === 'Mrs.' && (a.last || b.last)) return `Mr. and Mrs. ${a.last || b.last}`;
    if (c.couple_style === 'family' && (a.last || b.last)) return `${a.last || b.last} Family`;
    return [a.first, b.first].filter(Boolean).join(' and ') || t(c.display_name);
  }

  // The name shown in Rolli's own lists.
  function display(c) {
    const kind = c.kind || 'person';
    const p1 = person(c, 1);
    if (kind === 'family') return t(c.display_name) || (p1.last ? `The ${p1.last} Family` : '');
    if (kind === 'couple') {
      const p2 = person(c, 2);
      if (p2.first || p2.last) {
        const [a, b] = [p1, p2];
        const same = a.last && b.last && a.last.toLowerCase() === b.last.toLowerCase();
        if (same || !b.last) return `${join(a.first, '&', b.first)} ${a.last}`.trim();
        if (!a.last) return `${join(a.first, '&', b.first)} ${b.last}`.trim();
        return `${join(a.first, a.last)} & ${join(b.first, b.last)}`;
      }
    }
    return nameWithSuffix(p1.first, p1.last, GENERATIONAL.has(p1.suffix) ? p1.suffix : '') || t(c.display_name);
  }

  // Best guess at structured parts from a single typed name ("Kate & Tom Delaney", "The Delaney Family",
  // "Mr. Frank Aiello Jr."). Used for old contacts and spreadsheets that only have one Name column.
  function split(name) {
    const s = t(name);
    if (!s) return { kind: 'person' };
    const fam = s.match(/^the\s+(.+?)\s+(family|household)$/i);
    if (fam) return { kind: 'family', p1_last: fam[1] };
    if (/\b(inc|llc|ltd|co|corp|company|church|school|pizza|restaurant|office|parish|society|club)\b\.?/i.test(s)) return { kind: 'family' };
    const one = (txt) => {
      const words = txt.split(' ').filter(Boolean);
      const out = {};
      const ct = cleanTitle(words[0]);
      if (words.length > 1 && TITLES.includes(ct)) { out.title = ct; words.shift(); }
      if (words.length > 1) {
        const sx = cleanSuffix(words[words.length - 1].replace(/,$/, ''));
        if (SUFFIXES.includes(sx)) { out.suffix = sx; words.pop(); if (words.length) words[words.length - 1] = words[words.length - 1].replace(/,$/, ''); }
      }
      if (words.length === 1) out.first = words[0];
      else { out.last = words.pop(); out.first = words.shift() || ''; out.middle = words.join(' '); }
      return out;
    };
    const parts = s.split(/\s*(?:&|\band\b|;|\+)\s*/i).filter(Boolean);
    if (parts.length === 2) {
      const a = one(parts[0]);
      const b = one(parts[1]);
      if (!a.last && b.last) a.last = b.last; // "Kate & Tom Delaney"
      const r = { kind: 'couple' };
      for (const [k, v] of Object.entries(a)) r[`p1_${k}`] = v;
      for (const [k, v] of Object.entries(b)) r[`p2_${k}`] = v;
      return r;
    }
    const r = { kind: 'person' };
    for (const [k, v] of Object.entries(one(s))) r[`p1_${k}`] = v;
    return r;
  }

  return { TITLES, SUFFIXES, MARITAL, STYLES, envelope, greeting, display, split, cleanTitle, cleanSuffix, formalOne };
});
