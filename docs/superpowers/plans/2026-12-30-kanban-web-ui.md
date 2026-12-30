# Kanban board web UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A browser view of the kanban board that can move cards, served by a standalone zero-dependency Node server on its own port (4002), separate from the Hearthstone app.

**Architecture:** A small `node:http` server (`scripts/kanban/serve.js`) serves a self-contained HTML page (`scripts/kanban/board.html`) plus a tiny JSON API. The server reuses the existing `board.js` (load/save/STATUSES) and `move.js` (moveCard) so `board.json` stays the single source of truth. The page is plain HTML + vanilla JS with inline CSS — no build step, no dependencies.

**Tech Stack:** Node.js built-ins only (`node:http`, `node:fs`, `node:path`); CommonJS; `node:test` + `node:assert` for tests.

**Spec:** `docs/superpowers/specs/2026-12-30-kanban-web-ui-design.md`

## Global Constraints

- Zero dependencies — Node built-ins only (`node:http`, `node:fs`, `node:path`). No packages, nothing to install.
- CommonJS (`require`/`module.exports`), matching the rest of `scripts/kanban/`.
- Must NOT change the CLI scripts' behavior (`list.js`/`add.js`/`move.js`/`seed.js`/`board.js`) — the web UI **reuses** them; do not edit them.
- `board.json` stays the committed source of truth; the UI never invents state.
- Server port **4002**, override via `PORT` env. Bound to **`127.0.0.1`** (localhost-only) by default; LAN exposure is a deliberate opt-in via a `HOST` env var, never the default.
- No auth, no multi-user, no tenancy — local dev tooling.
- No drag-and-drop — click-to-move (a status `<select>` per card).
- No build step / bundler — plain HTML + vanilla JS, nothing to compile.
- Tests use the built-in `node:test` + `node:assert` (NOT the app's Jest), with temp `board.json` paths for isolation, run via the glob form `node --test scripts/kanban/tests/*.test.js`.

## Review Focus

The spec implies these failure modes; each is pinned by a test in the task that owns the code:

1. **Malformed JSON body on `POST /api/move`** — a client sends a body that isn't valid JSON. Expected: `400` with `{ ok: false, error }`, server stays up. → pinned in Task 1.
2. **`POST /api/move` with an unknown id or invalid status** — `moveCard` throws. Expected: `400` with `{ ok: false, error }`, and `board.json` unchanged (move.js validates before writing). → pinned in Task 1.
3. **Wrong method on a known route** (e.g. `POST /api/board`, `GET /api/move`) — Expected: `400` (per spec), not a crash or a hang. → pinned in Task 1.
4. **Unknown route** (e.g. `GET /nope`) — Expected: `404`. → pinned in Task 1.
5. **Concurrent moves racing on `board.json`** — two `POST /api/move` in flight could interleave read-modify-write and lose an update. Expected: moves serialized so each completes before the next starts. → pinned in Task 1 (a simple in-process queue; single-request behavior is unchanged).

---

### Task 1: HTTP server + JSON API (`serve.js`)

**Files:**

- Create: `scripts/kanban/serve.js`
- Test: `scripts/kanban/tests/serve.test.js`

**Interfaces:**

- Consumes (from existing, unmodified modules):
  - `board.js` → `STATUSES` (array of six status strings), `BOARD_PATH` (default board.json path), `loadBoard(filePath = BOARD_PATH)` → card array.
  - `move.js` → `moveCard(id, status, boardPath = BOARD_PATH)` → updated card; throws `Error('invalid status: …')` or `Error('card not found: …')`.
- Produces (used by Task 2's page and by this task's tests):
  - `createHandler(boardPath = BOARD_PATH)` → `async function handler(req, res)` — the request router, with the board path injected so tests can point it at a temp file.
  - `createServer(boardPath = BOARD_PATH)` → an `http.Server` wired to `createHandler(boardPath)` (used by the bootstrap and by tests that need a real server object).
  - When run directly (`node scripts/kanban/serve.js`), starts an `http.Server` on `process.env.PORT || 4002`, host `process.env.HOST || '127.0.0.1'`.

- [ ] **Step 1: Write the failing tests**

Create `scripts/kanban/tests/serve.test.js`. Use fake `req`/`res` (no real network) for the handler tests, and a real ephemeral-port server for the concurrency test. Fake helpers:

```js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createHandler, createServer } = require('../serve');
const { loadBoard, saveBoard, makeCard } = require('../board');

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

// Fake POST request with a JSON string body (a minimal readable stream).
function postReq(url, body) {
  const { Readable } = require('node:stream');
  const req = Readable.from([body]);
  req.method = 'POST';
  req.url = url;
  return req;
}
```

Tests to write (each uses its own temp `boardPath` via `createHandler(p)`):

1. `GET /api/board returns { statuses, cards }` — seed the temp board with two cards; `await handler(getReq('/api/board'), res)`; assert `res.statusCode === 200`, `res.headers['content-type']` includes `application/json`, and `JSON.parse(res.body)` deep-equals `{ statuses: STATUSES, cards: <the two cards> }` (statuses equal the six-status array from `board.js`).
2. `POST /api/move moves a card and returns { ok: true, card }` — seed one `backlog` card; `await handler(postReq('/api/move', JSON.stringify({ id: 'US-001', status: 'done' })), res)`; assert `res.statusCode === 200`, `JSON.parse(res.body).ok === true`, `.card.status === 'done'`, and `loadBoard(p)[0].status === 'done'`.
3. `POST /api/move with an invalid status returns 400 and does not write` — seed one `backlog` card; post `{ id: 'US-001', status: 'nope' }`; assert `res.statusCode === 400`, `JSON.parse(res.body).ok === false`, and `loadBoard(p)[0].status === 'backlog'` (unchanged).
4. `POST /api/move with an unknown id returns 400` — seed an empty board; post `{ id: 'US-999', status: 'done' }`; assert `res.statusCode === 400`, `ok === false`.
5. `POST /api/move with a malformed body returns 400` — post the literal string `not json`; assert `res.statusCode === 400`, `ok === false`, and the server does not throw.
6. `unknown route returns 404` — `await handler(getReq('/nope'), res)`; assert `res.statusCode === 404`.
7. `wrong method on a known route returns 400` — `await handler({ method: 'POST', url: '/api/board' }, res)` (a POST to the board route); assert `res.statusCode === 400`.
8. `concurrent moves are serialized` — seed one `backlog` card; fire two `POST /api/move` requests **without awaiting** the first (e.g. via `createServer(p)` on an ephemeral port, two `http.request`s in flight); assert both complete and the final `loadBoard(p)[0].status` is one of the two requested statuses with no corruption (the board still parses and has exactly one card). Keep this assertion simple: both responses are `ok: true` and the board has one card.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/kanban/tests/serve.test.js`
Expected: FAIL — `Cannot find module '../serve'` (serve.js does not exist yet).

- [ ] **Step 3: Implement `serve.js`**

Structure (signatures fixed; write the bodies):

```js
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { STATUSES, BOARD_PATH, loadBoard } = require('./board');
const { moveCard } = require('./move');

const HTML_PATH = path.join(__dirname, 'board.html');

function readBody(req) {
  // Resolve with the full request body as a string; reject on stream error.
}

function sendJson(res, statusCode, obj) {
  // Set content-type application/json, end with JSON.stringify(obj).
}

function createHandler(boardPath = BOARD_PATH) {
  // Returns an async (req, res) handler.
  // Serialize moves so concurrent POSTs cannot interleave read-modify-write:
  //   let queue = Promise.resolve();  // per-handler closure, so tests are isolated
  //   queue = queue.catch(() => {}).then(() => doMove(...));
  // Routes on req.method + the pathname of req.url:
  //   GET  /            -> read HTML_PATH, 200 text/html (404 if the file is missing)
  //   GET  /api/board   -> sendJson(res, 200, { statuses: STATUSES, cards: loadBoard(boardPath) })
  //   POST /api/move    -> readBody, JSON.parse (400 on parse error), expect { id, status };
  //                        run moveCard(id, status, boardPath) through the queue;
  //                        200 { ok: true, card } on success;
  //                        400 { ok: false, error: err.message } on invalid status / unknown id.
  //   <known route, wrong method> -> 400
  //   anything else      -> 404
}

function createServer(boardPath = BOARD_PATH) {
  // return http.createServer(createHandler(boardPath));
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 4002;
  const host = process.env.HOST || '127.0.0.1';
  createServer().listen(port, host, () => {
    console.log(`kanban board on http://${host}:${port}`);
  });
}

module.exports = { createHandler, createServer };
```

Notes for the implementer:

- Parse the pathname from `req.url` with `new URL(req.url, 'http://localhost')` (or split on `?`) so query strings don't break routing.
- The move queue lives in the `createHandler` closure (not module scope) so each test's handler has an isolated queue.
- `moveCard` already validates status-before-write and id-before-mutation, so the board is unchanged on error — the handler just catches and reports.
- Do NOT edit `board.js`, `move.js`, or any other existing script.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test scripts/kanban/tests/serve.test.js`
Expected: PASS (8 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/kanban/serve.js scripts/kanban/tests/serve.test.js
git commit -m "feat(kanban): add zero-dep web server with board JSON API"
```

---

### Task 2: Board page (`board.html`) + docs

**Files:**

- Create: `scripts/kanban/board.html`
- Modify: `scripts/kanban/README.md` (add the web UI command; refresh the test count)

**Interfaces:**

- Consumes: `GET /api/board` → `{ statuses, cards }` and `POST /api/move` → `{ ok, card }` / `{ ok, error }` (from Task 1). Each card has `id`, `title`, `description`, `status`, `labels` (array), `notes`.
- Produces: a static page served at `GET /`. No exports.

- [ ] **Step 1: Create `board.html`**

A single self-contained file: inline `<style>` + inline `<script>`, no external assets, no build.

Behavior (vanilla JS):

- On load and after every move: `fetch('/api/board')`, then render one column per status **in the order given by `statuses`** (do not hardcode the column order — read it from the response), each headed by the status name and a card count.
- Each card shows its `id`, `title`, `labels` (comma-joined, if any), and `notes` (if non-empty).
- Each card has a `<select>` listing the six statuses (from `statuses`); its current value is the card's `status`. On `change`, `POST /api/move` with `{ id, status }` (JSON body, `content-type: application/json`), then re-fetch and re-render.
- If a move returns `{ ok: false, error }` (or the fetch rejects), show the error inline (e.g. a banner or per-card message) and re-render from the server so the UI never drifts from `board.json`.
- A "Refresh" button that re-fetches and re-renders.
- Keep styling simple and neutral (readable columns); optionally echo a dark theme, but do not over-engineer.

- [ ] **Step 2: Verify the page is served**

Start the server on a test port and confirm `GET /` returns the HTML:

```bash
PORT=4099 node scripts/kanban/serve.js &
SRV=$!
sleep 1
curl -s -o /dev/null -w "%{http_code} %{content_type}\n" http://127.0.0.1:4099/
curl -s http://127.0.0.1:4099/api/board | head -c 120
kill $SRV
```

Expected: `200 text/html` for `/`, and a JSON body starting `{"statuses":["backlog",...` for `/api/board`. (Full browser interaction is verified manually / via the `/run` skill, not in this task's automated tests.)

- [ ] **Step 3: Update `README.md`**

- Add a **Web UI** row to the Commands table: `node scripts/kanban/serve.js` → "Serves the board at http://localhost:4002 (override with `PORT`/`HOST`); view and move cards in the browser."
- In the Tests section, update the test count to the actual number after adding `serve.test.js` (run `node --test scripts/kanban/tests/*.test.js` and count; the previous "16 tests across 5 files" line is stale — the suite is now larger and spans 6 files).

- [ ] **Step 4: Commit**

```bash
git add scripts/kanban/board.html scripts/kanban/README.md
git commit -m "feat(kanban): add browser board page with click-to-move"
```
