// A small, strict-enough CSV reader and writer (RFC 4180 plus the quirks real exports have):
// a UTF-8 or UTF-16 byte-order mark, CRLF or LF line ends, quoted fields with commas,
// doubled quotes and line breaks inside them, and comma, semicolon or tab separators.

function decode(buf) {
  if (typeof buf === 'string') return buf.replace(/^﻿/, '');
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.slice(2).toString('utf16le');
  if (buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.slice(2));
    swapped.swap16();
    return swapped.toString('utf16le');
  }
  let text = buf.toString('utf8').replace(/^﻿/, '');
  // Excel on Windows often saves "CSV" as Windows-1252. Invalid UTF-8 shows up as U+FFFD.
  if (text.includes('�')) text = buf.toString('latin1');
  return text;
}

// Pick the separator that splits the header line into the most columns (outside quotes).
function sniff(text) {
  let line = '';
  let inQ = false;
  for (const ch of text) {
    if (ch === '"') inQ = !inQ;
    else if ((ch === '\n' || ch === '\r') && !inQ) break;
    line += inQ ? '' : ch;
  }
  let best = ',';
  let most = 0;
  for (const d of [',', ';', '\t']) {
    const n = line.split(d).length - 1;
    if (n > most) { most = n; best = d; }
  }
  return best;
}

function parse(input, delimiter) {
  const text = decode(input);
  const d = delimiter || sniff(text);
  const rows = [];
  let row = [];
  let field = '';
  let inQ = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQ = false; i++; continue;
      }
      field += ch; i++; continue;
    }
    if (ch === '"' && field === '') { inQ = true; i++; continue; }
    if (ch === d) { row.push(field); field = ''; i++; continue; }
    if (ch === '\r' || ch === '\n') {
      row.push(field); field = '';
      rows.push(row); row = [];
      if (ch === '\r' && text[i + 1] === '\n') i++;
      i++; continue;
    }
    field += ch; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  // Drop lines that are completely empty.
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

// Rows of arrays -> array of objects keyed by the header row.
function toObjects(rows) {
  if (!rows.length) return { headers: [], records: [] };
  const headers = rows[0].map((h) => h.trim());
  const records = rows.slice(1).map((r) => {
    const o = {};
    headers.forEach((h, idx) => { if (h) o[h] = (r[idx] ?? '').trim(); });
    return o;
  });
  return { headers, records };
}

const cell = (v) => {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function stringify(headers, records) {
  const lines = [headers.map(cell).join(',')];
  for (const r of records) lines.push(headers.map((h) => cell(r[h])).join(','));
  // BOM so Excel and Word read accents correctly.
  return '﻿' + lines.join('\r\n') + '\r\n';
}

module.exports = { parse, toObjects, stringify, decode, sniff };
