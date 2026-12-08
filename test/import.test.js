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
  assert.equal(c.phone, '(631) 555-0121');
  assert.equal(c.notes, 'He said "call after 6"');
  assert.deepEqual(c.tags, ['Friends']);
});

test('Excel list: semicolons, BOM, blank lines, one Name column', () => {
  const { contacts } = parseFile(fx('excel-semicolon.csv'));
  assert.equal(contacts.length, 2);
  assert.equal(contacts[0].display_name, 'Kate & Tom Delaney');
  assert.equal(contacts[0].postal_code, '11741');
  assert.deepEqual(contacts[0].tags, ['Neighbors', 'Holiday cards']);
  assert.equal(contacts[1].display_name, 'Nina; Joe Russo');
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
