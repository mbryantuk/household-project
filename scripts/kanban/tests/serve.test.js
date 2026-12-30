const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createHandler, createServer } = require('../serve');
const { STATUSES, loadBoard, saveBoard, makeCard } = require('../board');

const tmp = () => path.join(os.tmpdir(), 'kb-serve-' + Date.now() + '-' + Math.random() + '.json');

// Minimal fake response that records status/headers/body.
function fakeRes() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    end(body) {
      this.body = body;
      this.ended = true;
    },
  };
}

// Fake GET request.
function getReq(url) {
  return { method: 'GET', url };
}

// Fake POST request with a string body (a minimal readable stream).
function postReq(url, body) {
  const { Readable } = require('node:stream');
  const req = Readable.from([body]);
  req.method = 'POST';
  req.url = url;
  return req;
}

function card(id, status) {
  return makeCard({
    id,
    title: 'T ' + id,
    description: '',
    status,
    labels: [],
    source: '',
  });
}

test('GET /api/board returns { statuses, cards }', async () => {
  const p = tmp();
  const cards = [card('US-001', 'backlog'), card('US-002', 'done')];
  saveBoard(cards, p);
  const handler = createHandler(p);
  const res = fakeRes();
  await handler(getReq('/api/board'), res);
  assert.strictEqual(res.statusCode, 200);
  assert.ok(res.headers['content-type'].includes('application/json'));
  assert.deepStrictEqual(JSON.parse(res.body), { statuses: STATUSES, cards });
  fs.unlinkSync(p);
});

test('POST /api/move moves a card and returns { ok: true, card }', async () => {
  const p = tmp();
  saveBoard([card('US-001', 'backlog')], p);
  const handler = createHandler(p);
  const res = fakeRes();
  await handler(postReq('/api/move', JSON.stringify({ id: 'US-001', status: 'done' })), res);
  assert.strictEqual(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.strictEqual(body.ok, true);
  assert.strictEqual(body.card.status, 'done');
  assert.strictEqual(loadBoard(p)[0].status, 'done');
  fs.unlinkSync(p);
});

test('POST /api/move with an invalid status returns 400 and does not write', async () => {
  const p = tmp();
  saveBoard([card('US-001', 'backlog')], p);
  const handler = createHandler(p);
  const res = fakeRes();
  await handler(postReq('/api/move', JSON.stringify({ id: 'US-001', status: 'nope' })), res);
  assert.strictEqual(res.statusCode, 400);
  assert.strictEqual(JSON.parse(res.body).ok, false);
  assert.strictEqual(loadBoard(p)[0].status, 'backlog'); // unchanged
  fs.unlinkSync(p);
});

test('POST /api/move with an unknown id returns 400', async () => {
  const p = tmp();
  saveBoard([], p);
  const handler = createHandler(p);
  const res = fakeRes();
  await handler(postReq('/api/move', JSON.stringify({ id: 'US-999', status: 'done' })), res);
  assert.strictEqual(res.statusCode, 400);
  assert.strictEqual(JSON.parse(res.body).ok, false);
  fs.unlinkSync(p);
});

test('POST /api/move with a malformed body returns 400', async () => {
  const p = tmp();
  saveBoard([card('US-001', 'backlog')], p);
  const handler = createHandler(p);
  const res = fakeRes();
  await handler(postReq('/api/move', 'not json'), res);
  assert.strictEqual(res.statusCode, 400);
  assert.strictEqual(JSON.parse(res.body).ok, false);
  fs.unlinkSync(p);
});

test('unknown route returns 404', async () => {
  const p = tmp();
  saveBoard([], p);
  const handler = createHandler(p);
  const res = fakeRes();
  await handler(getReq('/nope'), res);
  assert.strictEqual(res.statusCode, 404);
  fs.unlinkSync(p);
});

test('wrong method on a known route returns 400', async () => {
  const p = tmp();
  saveBoard([], p);
  const handler = createHandler(p);
  const res = fakeRes();
  await handler({ method: 'POST', url: '/api/board' }, res);
  assert.strictEqual(res.statusCode, 400);
  fs.unlinkSync(p);
});

test('concurrent moves are serialized', async () => {
  const p = tmp();
  saveBoard([card('US-001', 'backlog'), card('US-002', 'backlog')], p);
  const server = createServer(p);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const post = (id, status) =>
    new Promise((resolve, reject) => {
      const req = http.request(
        {
          port,
          host: '127.0.0.1',
          method: 'POST',
          path: '/api/move',
          headers: { 'content-type': 'application/json' },
        },
        (res) => {
          let data = '';
          res.on('data', (c) => (data += c));
          res.on('end', () => resolve(JSON.parse(data)));
        }
      );
      req.on('error', reject);
      req.end(JSON.stringify({ id, status }));
    });
  const [r1, r2] = await Promise.all([post('US-001', 'done'), post('US-002', 'qa')]);
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r2.ok, true);
  const board = loadBoard(p);
  assert.strictEqual(board.length, 2);
  assert.strictEqual(board.find((c) => c.id === 'US-001').status, 'done');
  assert.strictEqual(board.find((c) => c.id === 'US-002').status, 'qa');
  server.close();
  fs.unlinkSync(p);
});
