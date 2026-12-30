const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseCsv, seed } = require('../seed');

const CSV =
  'Summary,Description,Status,Labels\n' +
  '"Register","As a user, I want to register.","Backlog","Authentication & Onboarding"\n' +
  '"Log in","As a user, I want to log in.","Backlog","Authentication & Onboarding"\n';

test('parseCsv splits quoted fields and keeps commas inside them', () => {
  const rows = parseCsv(CSV);
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[0].summary, 'Register');
  assert.strictEqual(rows[0].description, 'As a user, I want to register.');
  assert.deepStrictEqual(rows[0].labels, ['Authentication & Onboarding']);
});

test('parseCsv handles a field containing a comma', () => {
  const rows = parseCsv(
    'Summary,Description,Status,Labels\n"Buy, store","desc","Backlog","Food & Meals"\n'
  );
  assert.strictEqual(rows[0].summary, 'Buy, store');
});

test('parseCsv unescapes doubled quotes inside quoted fields', () => {
  const rows = parseCsv(
    'Summary,Description,Status,Labels\n' +
      '"He said ""hi"" loudly","A ""quoted"" dashboard (""HomeView"")","Backlog","Test"\n'
  );
  assert.strictEqual(rows[0].summary, 'He said "hi" loudly');
  assert.strictEqual(rows[0].description, 'A "quoted" dashboard ("HomeView")');
  assert.strictEqual(rows[0].status, 'Backlog');
  assert.deepStrictEqual(rows[0].labels, ['Test']);
});

test('seed creates US-### cards and is idempotent', () => {
  const p = path.join(os.tmpdir(), 'kb-seed-' + Date.now() + '.json');
  const first = seed(CSV, p);
  assert.strictEqual(first.added, 2);
  assert.strictEqual(first.skipped, 0);
  const second = seed(CSV, p);
  assert.strictEqual(second.added, 0);
  assert.strictEqual(second.skipped, 2);
  fs.unlinkSync(p);
});
