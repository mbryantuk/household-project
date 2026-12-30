const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { addCard } = require('../add');

test('addCard creates a REQ-### backlog card', () => {
  const p = path.join(os.tmpdir(), 'kb-add-' + Date.now() + '.json');
  const card = addCard({ title: 'New thing', description: 'd', labels: ['UX/UI'] }, p);
  assert.strictEqual(card.id, 'REQ-001');
  assert.strictEqual(card.status, 'backlog');
  assert.deepStrictEqual(card.labels, ['UX/UI']);
  fs.unlinkSync(p);
});

test('repeated addCard calls produce unique sequential ids', () => {
  const p = path.join(os.tmpdir(), 'kb-add2-' + Date.now() + '.json');
  assert.strictEqual(addCard({ title: 'A', description: '', labels: [] }, p).id, 'REQ-001');
  assert.strictEqual(addCard({ title: 'B', description: '', labels: [] }, p).id, 'REQ-002');
  fs.unlinkSync(p);
});
