// Birthdays are stored as typed ("Mar 14", "3/14", "1958-03-14", "March 14, 1958").
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function parseBirthday(s) {
  const t = String(s || '').trim().toLowerCase();
  if (!t) return null;
  let m;
  if ((m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)) || (m = t.match(/^--(\d{1,2})-(\d{1,2})$/))) {
    const [mo, d] = m.length === 4 ? [m[2], m[3]] : [m[1], m[2]];
    return valid(Number(mo), Number(d));
  }
  if ((m = t.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-]\d{2,4})?$/))) return valid(Number(m[1]), Number(m[2]));
  if ((m = t.match(/^([a-z]{3})[a-z]*\.?\s+(\d{1,2})/))) return valid(MONTHS.indexOf(m[1]) + 1, Number(m[2]));
  if ((m = t.match(/^(\d{1,2})\s+([a-z]{3})/))) return valid(MONTHS.indexOf(m[2]) + 1, Number(m[1]));
  return null;
}
const valid = (month, day) => (month >= 1 && month <= 12 && day >= 1 && day <= 31 ? { month, day } : null);

// Contacts whose birthday falls within `within` days of `today`, soonest first.
function upcoming(contacts, today = new Date(), within = 60) {
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const out = [];
  for (const c of contacts) {
    const b = parseBirthday(c.birthday);
    if (!b) continue;
    let next = new Date(t0.getFullYear(), b.month - 1, b.day);
    if (next < t0) next = new Date(t0.getFullYear() + 1, b.month - 1, b.day);
    const days = Math.round((next - t0) / 86400000);
    if (days <= within) out.push({ contact: c, date: next, days });
  }
  return out.sort((a, b) => a.days - b.days);
}

module.exports = { parseBirthday, upcoming };
