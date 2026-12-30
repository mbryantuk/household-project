const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { STATUSES, BOARD_PATH, loadBoard } = require('./board');
const { moveCard } = require('./move');

const HTML_PATH = path.join(__dirname, 'board.html');

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, obj) {
  res.statusCode = statusCode;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(obj));
}

function createHandler(boardPath = BOARD_PATH) {
  // Serialize moves so concurrent POSTs cannot interleave read-modify-write on
  // board.json. The queue lives in this closure so each handler (and each test)
  // gets an isolated queue.
  let queue = Promise.resolve();

  return async function handler(req, res) {
    const pathname = new URL(req.url, 'http://localhost').pathname;

    if (pathname === '/') {
      if (req.method !== 'GET') {
        return sendJson(res, 400, { ok: false, error: 'method not allowed' });
      }
      try {
        const html = fs.readFileSync(HTML_PATH, 'utf8');
        res.setHeader('content-type', 'text/html; charset=utf-8');
        res.end(html);
      } catch {
        res.statusCode = 404;
        res.end('Not Found');
      }
      return;
    }

    if (pathname === '/api/board') {
      if (req.method !== 'GET') {
        return sendJson(res, 400, { ok: false, error: 'method not allowed' });
      }
      return sendJson(res, 200, {
        statuses: STATUSES,
        cards: loadBoard(boardPath),
      });
    }

    if (pathname === '/api/move') {
      if (req.method !== 'POST') {
        return sendJson(res, 400, { ok: false, error: 'method not allowed' });
      }
      let parsed;
      try {
        parsed = JSON.parse(await readBody(req));
      } catch {
        return sendJson(res, 400, { ok: false, error: 'invalid JSON body' });
      }
      const { id, status } = parsed || {};
      queue = queue
        .catch(() => {})
        .then(() => {
          try {
            const card = moveCard(id, status, boardPath);
            sendJson(res, 200, { ok: true, card });
          } catch (err) {
            sendJson(res, 400, { ok: false, error: err.message });
          }
        });
      return queue;
    }

    res.statusCode = 404;
    res.end('Not Found');
  };
}

function createServer(boardPath = BOARD_PATH) {
  return http.createServer(createHandler(boardPath));
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 4002;
  const host = process.env.HOST || '127.0.0.1';
  createServer().listen(port, host, () => {
    console.log(`kanban board on http://${host}:${port}`);
  });
}

module.exports = { createHandler, createServer };
