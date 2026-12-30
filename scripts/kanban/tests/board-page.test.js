const test = require('node:test');
const assert = require('node:assert');
const { createMoveHandler } = require('../board-page');

// Minimal fake response: { ok, body } where body is the parsed JSON the page sees.
const res = (ok, body) => ({ ok, json: async () => body });

test('move re-applies the server error after re-rendering the board', async () => {
  let rendered = 0;
  let shown = [];
  const deps = {
    fetchMove: async () => res(true, { ok: false, error: 'card not found: US-999' }),
    load: async () => {
      rendered += 1;
    },
    showError: (m) => shown.push(m),
  };
  const move = createMoveHandler(deps);
  await move('US-999', 'done');
  // The board is re-rendered from the server (UI never drifts)...
  assert.strictEqual(rendered, 1);
  // ...and the move error is still visible afterwards (not wiped by the re-render).
  assert.deepStrictEqual(shown, ['card not found: US-999']);
});

test('move shows nothing and re-renders on success', async () => {
  let rendered = 0;
  let shown = [];
  const deps = {
    fetchMove: async () => res(true, { ok: true, card: { id: 'US-001', status: 'done' } }),
    load: async () => {
      rendered += 1;
    },
    showError: (m) => shown.push(m),
  };
  const move = createMoveHandler(deps);
  await move('US-001', 'done');
  assert.strictEqual(rendered, 1);
  assert.deepStrictEqual(shown, []);
});

test('move shows a fetch-failure message and still re-renders', async () => {
  let rendered = 0;
  let shown = [];
  const deps = {
    fetchMove: async () => {
      throw new Error('network down');
    },
    load: async () => {
      rendered += 1;
    },
    showError: (m) => shown.push(m),
  };
  const move = createMoveHandler(deps);
  await move('US-001', 'done');
  assert.strictEqual(rendered, 1);
  assert.deepStrictEqual(shown, ['Move failed: network down']);
});
