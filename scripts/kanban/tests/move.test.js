const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { moveCard } = require('../move');
const { loadBoard, saveBoard, makeCard } = require('../board');

const tmp = () => path.join(os.tmpdir(), 'kb-move-' + Date.now() + '-' + Math.random() + '.json');

test('moveCard updates status and leaves other cards untouched', () => {
  const p = tmp();
  saveBoard(
    [
      makeCard({
        id: 'US-001',
        title: 'A',
        description: '',
        status: 'backlog',
        labels: [],
        source: '',
      }),
      makeCard({
        id: 'US-002',
        title: 'B',
        description: '',
        status: 'backlog',
        labels: [],
        source: '',
      }),
    ],
    p
  );
  const card = moveCard('US-001', 'in-progress', p);
  assert.strictEqual(card.status, 'in-progress');
  assert.strictEqual(loadBoard(p).find((c) => c.id === 'US-002').status, 'backlog');
  fs.unlinkSync(p);
});

test('moveCard throws on an invalid status and does not write', () => {
  const p = tmp();
  saveBoard(
    [
      makeCard({
        id: 'US-001',
        title: 'A',
        description: '',
        status: 'backlog',
        labels: [],
        source: '',
      }),
    ],
    p
  );
  assert.throws(() => moveCard('US-001', 'nope', p), /invalid status/i);
  assert.strictEqual(loadBoard(p)[0].status, 'backlog'); // unchanged
  fs.unlinkSync(p);
});

test('moveCard throws on an unknown id', () => {
  const p = tmp();
  saveBoard([], p);
  assert.throws(() => moveCard('US-999', 'done', p), /not found/i);
  fs.unlinkSync(p);
});
