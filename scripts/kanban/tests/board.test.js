const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { STATUSES, loadBoard, saveBoard, nextId, makeCard, isValidStatus } = require('../board');

test('loadBoard returns [] when the file is missing', () => {
  const p = path.join(os.tmpdir(), 'kb-missing-' + Date.now() + '.json');
  assert.deepStrictEqual(loadBoard(p), []);
});

test('saveBoard/loadBoard round-trips cards', () => {
  const p = path.join(os.tmpdir(), 'kb-rt-' + Date.now() + '.json');
  const card = makeCard({
    id: 'US-001',
    title: 'T',
    description: 'D',
    status: 'backlog',
    labels: ['X'],
    source: 's',
  });
  saveBoard([card], p);
  assert.deepStrictEqual(loadBoard(p), [card]);
  fs.unlinkSync(p);
});

test('nextId pads to 3 digits and continues the sequence', () => {
  const cards = [
    makeCard({
      id: 'US-007',
      title: '',
      description: '',
      status: 'backlog',
      labels: [],
      source: '',
    }),
  ];
  assert.strictEqual(nextId('US', cards), 'US-008');
  assert.strictEqual(nextId('REQ', []), 'REQ-001');
});

test('isValidStatus accepts only the valid statuses', () => {
  assert.ok(STATUSES.every(isValidStatus));
  assert.ok(!isValidStatus('backlog '));
  assert.ok(!isValidStatus('done-ish'));
});
