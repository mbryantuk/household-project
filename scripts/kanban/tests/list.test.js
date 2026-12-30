const test = require('node:test');
const assert = require('node:assert');
const { renderBoard } = require('../list');
const { makeCard } = require('../board');

const cards = [
  makeCard({
    id: 'US-001',
    title: 'Alpha',
    description: '',
    status: 'backlog',
    labels: ['X'],
    source: '',
  }),
  makeCard({
    id: 'US-002',
    title: 'Beta',
    description: '',
    status: 'done',
    labels: [],
    source: '',
  }),
];

test('renderBoard groups by status with counts and a total', () => {
  const out = renderBoard(cards);
  assert.match(out, /backlog \(1\)/);
  assert.match(out, /done \(1\)/);
  assert.match(out, /US-001 Alpha/);
  assert.match(out, /total: 2/);
});

test('renderBoard on an empty board shows zero counts', () => {
  assert.match(renderBoard([]), /total: 0/);
});

test('renderBoard appends labels to a card line when present', () => {
  const out = renderBoard(cards);
  assert.match(out, /US-001 Alpha \[X\]/);
  assert.doesNotMatch(out, /US-002 Beta \[/);
});

test('renderBoard prints all six statuses with counts on a non-empty board', () => {
  const out = renderBoard(cards);
  for (const status of ['backlog', 'planning', 'in-progress', 'qa', 'done', 'cancelled']) {
    assert.match(out, new RegExp(`^${status} \\(\\d+\\)$`, 'm'));
  }
});
