const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const csv = require('../src/csv');
const { parseFile, review } = require('../src/importer');

const fx = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name));

test('csv: quotes, doubled quotes, line breaks in fields, CRLF', () => {
  const rows = csv.parse('a,b,c\r\n"1, one","say ""hi""","x\ny"\r\n');
  assert.deepEqual(rows, [['a', 'b', 'c'], ['1, one', 'say "hi"', 'x\ny']]);
});

test('csv: write then read gives the same values back', () => {
  const recs = [{ A: 'plain', B: 'has, comma', C: 'has "quote"\nand line' }];
  const text = csv.stringify(['A', 'B', 'C'], recs);
  const { records } = csv.toObjects(csv.parse(text));
  assert.deepEqual(records, recs);
});

test('Google Contacts export (current format)', () => {
  const { contacts } = parseFile(fx('google-contacts.csv'), 'contacts.csv');
  assert.equal(contacts.length, 5);
  const [aiello, greco, martinez, pizza, blank] = contacts;
  assert.equal(aiello.display_name, 'Frank Aiello');
  assert.equal(aiello.envelope_name, 'Mr. Frank Aiello');
  assert.equal(aiello.greeting, 'Frank');
  assert.equal(aiello.address_1, '22 Larch Rd');
  assert.equal(aiello.city, 'Sayville');
  assert.equal(aiello.region, 'NY');
  assert.equal(aiello.postal_code, '11782');
  assert.equal(aiello.country, '');
  assert.equal(aiello.phone, '+1 631-555-0142');
  assert.equal(aiello.email, 'faiello@example.com');
  assert.equal(aiello.birthday, 'Mar 14');
  assert.deepEqual(aiello.tags, ['Family', 'Holiday cards']);
  assert.equal(greco.country, 'Italy');
  assert.equal(greco.birthday, 'Aug 15');
  assert.equal(martinez.address_1, '77 Main St');
  assert.equal(martinez.address_2, 'Apt 2B');
  assert.equal(martinez.country, '');
  assert.equal(pizza.display_name, 'Holbrook Pizza');
  assert.equal(blank.display_name, '');
});

test('Google Contacts export (older format)', () => {
  const { contacts } = parseFile(fx('google-old.csv'));
  assert.equal(contacts[0].display_name, 'Rosa Bellini');
  assert.equal(contacts[0].address_1, '8 Harbor View Dr');
  assert.equal(contacts[0].postal_code, '11772');
  assert.deepEqual(contacts[0].tags, ['Holiday cards']);
});

test('Outlook export', () => {
  const [c] = parseFile(fx('outlook.csv')).contacts;
  assert.equal(c.display_name, "Patrick O'Brien");
  assert.equal(c.envelope_name, "Mr. Patrick O'Brien");
  assert.equal(c.address_1, '9 Pine St');
  assert.equal(c.city, 'Lake Grove');
  assert.equal(c.country, '');
  assert.equal(c.landline, '(631) 555-0121');
  assert.equal(c.p1_title, 'Mr.');
  assert.equal(c.notes, 'He said "call after 6"');
  assert.deepEqual(c.tags, ['Friends']);
});

test('Excel list: semicolons, BOM, blank lines, one Name column', () => {
  const { contacts } = parseFile(fx('excel-semicolon.csv'));
  assert.equal(contacts.length, 2);
  assert.equal(contacts[0].display_name, 'Kate & Tom Delaney');
  assert.equal(contacts[0].postal_code, '11741');
  assert.deepEqual(contacts[0].tags, ['Neighbors', 'Holiday cards']);
  assert.equal(contacts[1].display_name, 'Nina & Joe Russo');
  assert.equal(contacts[0].kind, 'couple');
  assert.equal(contacts[0].envelope_name, 'Kate and Tom Delaney');
});

test('Excel list saved as Windows-1252 keeps accents', () => {
  const [c] = parseFile(fx('excel-latin1.csv')).contacts;
  assert.equal(c.display_name, 'José Peña');
  assert.equal(c.address_1, '10 Ocean Ave');
});

test('vCard 3.0 and 2.1', () => {
  const { contacts } = parseFile(fx('contacts.vcf'), 'contacts.vcf');
  assert.equal(contacts.length, 2);
  assert.equal(contacts[0].display_name, 'Dominic Caruso');
  assert.equal(contacts[0].address_1, '140 Ocean Avenue');
  assert.equal(contacts[0].country, '');
  assert.equal(contacts[0].notes, 'Line one\nLine two');
  assert.deepEqual(contacts[0].tags, ['Friends', 'Holiday cards']);
  assert.equal(contacts[1].display_name, 'Ben Walsh');
});

test('a file with no recognisable columns is refused with a clear message', () => {
  assert.throws(() => parseFile(Buffer.from('foo,bar\n1,2\n')), /couldn't find a name or address column/);
});

test('review: duplicates of existing contacts and of earlier rows, and nameless rows', () => {
  const existing = [{ id: 7, display_name: 'Frank Aiello', address_1: '22 Larch Rd', postal_code: '11782', phone: '', email: '' },
    { id: 9, display_name: 'Nina & Joe Russo', address_1: '60 Elm Place', postal_code: '11742', phone: '1', email: 'x' }];
  const incoming = [
    { display_name: 'Frank Aiello', address_1: '22 Larch Rd', postal_code: '11782', phone: '555', email: '', tags: [] },
    { display_name: 'Joe Russo', address_1: '60 Elm Place', postal_code: '11742', phone: '', email: '', tags: [] },
    { display_name: 'New Person', tags: [] },
    { display_name: 'new  person', tags: [] },
    { display_name: '', tags: [] },
  ];
  const rows = review(incoming, existing);
  assert.equal(rows[0].status, 'duplicate'); assert.equal(rows[0].matchId, 7); assert.equal(rows[0].action, 'merge');
  assert.equal(rows[1].status, 'duplicate'); assert.equal(rows[1].matchId, 9); assert.equal(rows[1].action, 'skip');
  assert.equal(rows[2].status, 'new');
  assert.equal(rows[3].status, 'duplicate'); assert.match(rows[3].reason, /Repeats row 3/);
  assert.equal(rows[4].status, 'skip');
});

test('names: titles, suffixes and the five ways to write a couple', () => {
  const N = require('../public/names.js');
  const lopez = { kind: 'couple', p1_title: 'Mr.', p1_first: 'Robert', p1_last: 'Lopez', p2_title: 'Mrs.', p2_first: 'Kathy', p2_last: 'Lopez' };
  assert.equal(N.envelope({ ...lopez, couple_style: 'trad' }), 'Mr. and Mrs. Robert Lopez');
  assert.equal(N.envelope({ ...lopez, couple_style: 'formal' }), 'Mr. Robert and Mrs. Kathy Lopez');
  assert.equal(N.envelope({ ...lopez, couple_style: 'both' }), 'Mr. and Mrs. Robert and Kathy Lopez');
  assert.equal(N.envelope({ ...lopez, couple_style: 'casual' }), 'Robert and Kathy Lopez');
  assert.equal(N.envelope({ ...lopez, couple_style: 'family' }), 'The Lopez Family');
  assert.equal(N.greeting({ ...lopez, couple_style: 'trad' }), 'Mr. and Mrs. Lopez');
  // A suffix keeps each name whole; a doctor goes first; different last names are written out.
  assert.equal(N.envelope({ ...lopez, p1_suffix: 'Jr.', couple_style: 'formal' }), 'Mr. Robert Lopez Jr. and Mrs. Kathy Lopez');
  assert.equal(N.envelope({ ...lopez, couple_style: 'formal', p2_title: 'Dr.' }), 'Dr. Kathy and Mr. Robert Lopez');
  assert.equal(N.envelope({ ...lopez, couple_style: 'trad', p2_title: 'Ms.', p2_last: 'Reyes' }), 'Mr. Robert Lopez and Ms. Kathy Reyes');
  // Esq. replaces the title; Dr. and MD aren't doubled; Jr. needs no comma.
  assert.equal(N.envelope({ p1_title: 'Mr.', p1_first: 'Joseph', p1_last: 'Asta', p1_suffix: 'Esq.' }), 'Joseph Asta, Esq.');
  assert.equal(N.envelope({ p1_title: 'Dr.', p1_first: 'Ana', p1_last: 'Martinez', p1_suffix: 'MD' }), 'Dr. Ana Martinez');
  assert.equal(N.envelope({ p1_title: 'Mr.', p1_first: 'Frank', p1_last: 'Aiello', p1_suffix: 'jr' }), 'Mr. Frank Aiello Jr.');
  assert.equal(N.MARITAL.widowed.title, 'Mrs.');
  assert.equal(N.MARITAL.divorced.title, 'Ms.');
  assert.equal(N.MARITAL.never.title, 'Ms.');
});

test('Google phone labels: mobile, home landline and fax land in the right fields', () => {
  const file = 'First Name,Last Name,Phone 1 - Label,Phone 1 - Value,Phone 2 - Label,Phone 2 - Value,Phone 3 - Label,Phone 3 - Value\n'
    + 'Rob,Lopez,Home,(631) 555-1000,Home Fax,(631) 555-1001,Mobile,(631) 555-1002\n';
  const [c] = parseFile(Buffer.from(file)).contacts;
  assert.equal(c.landline, '(631) 555-1000');
  assert.equal(c.fax, '(631) 555-1001');
  assert.equal(c.phone, '(631) 555-1002');
});

test('spreadsheet with partner columns becomes a couple', () => {
  const file = 'Title,First Name,Last Name,Suffix,Partner Title,Partner First Name,Envelope Style,Landline,Fax\n'
    + 'Mr.,Robert,Lopez,Jr.,Mrs.,Kathy,Traditional,(631) 555-2000,(631) 555-2001\n';
  const [c] = parseFile(Buffer.from(file)).contacts;
  assert.equal(c.kind, 'couple');
  assert.equal(c.envelope_name, 'Mr. and Mrs. Robert Lopez Jr.');
  assert.equal(c.display_name, 'Robert & Kathy Lopez');
  assert.equal(c.fax, '(631) 555-2001');
});
