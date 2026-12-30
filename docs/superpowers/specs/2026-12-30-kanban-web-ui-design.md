# Kanban board web UI — Design

**Date:** 2026-12-30
**Status:** Draft — awaiting approval
**Size:** Small change (tooling)

## Intent & why

The kanban board is currently a text CLI (`list.js`) over a committed `board.json`.
The user wants a browser view of the board that can also **move cards**, on a port
separate from the Hearthstone app (4001). This makes the board easier to glance at
and to drive without the terminal.

## Goals

- A browser view of the board: one column per status, cards grouped under it.
- Move cards from the browser (change a card's status), writing to `board.json`.
- Run on its own port (**4002**), separate from the app (4001).
- Zero dependencies, consistent with the existing `scripts/kanban/` tooling.

## Non-goals / anti-goals

- **Not** part of the Hearthstone React app, and **not** on 4001.
- **No auth, no multi-user, no tenancy** — this is local dev tooling.
- **No drag-and-drop** — the user chose click-to-move (a status dropdown per card).
- **No database** — `board.json` remains the single source of truth.
- **No build step / bundler** — plain HTML + vanilla JS, nothing to compile.

## Constraints

- Zero dependencies — Node built-ins only (`node:http`, `node:fs`), reusing
  `scripts/kanban/board.js` and `scripts/kanban/move.js`.
- CommonJS, matching the rest of `scripts/kanban/`.
- Must not change the CLI scripts' behavior — the web UI **reuses** them.
- `board.json` stays the committed source of truth; the UI never invents state.

## Approaches considered

- **A. Standalone zero-dep `node:http` server (chosen).** A small `serve.js` in
  `scripts/kanban/` serving a self-contained HTML page plus a tiny JSON API on
  port 4002. Nothing to install, reuses the existing board/move logic, and runs on
  a different port as requested. Trade-off: hand-rolled HTTP routing (small and
  well-understood for three routes).
- **B. A page inside the Hearthstone React app.** Rejected: it would run on 4001
  (same port — contradicts "different port"), needs the Vite build pipeline, and
  mixes dev tooling into the multi-tenant product app.
- **C. Static HTML file, no server.** Rejected: no write path (can't move cards),
  and it isn't "on a port".

## Design

**Server — `scripts/kanban/serve.js`:**

- `node:http` server on port **4002** (override via `PORT` env), bound to
  `127.0.0.1` by default (localhost-only; LAN exposure is a deliberate opt-in via a
  `HOST` env var, not the default).
- Routes:
  - `GET /` → serve `scripts/kanban/board.html`.
  - `GET /api/board` → `{ statuses: STATUSES, cards: loadBoard() }`. Statuses come
    from the server so the UI never hardcodes the column order (single source of
    truth = `board.js`).
  - `POST /api/move` → JSON body `{ id, status }` → `moveCard(id, status)` →
    `{ ok: true, card }`, or `{ ok: false, error }` on invalid status / unknown id
    (reuses move.js's validate-before-write, so the board is unchanged on error).
- Unknown route → 404; malformed body / wrong method → 400.

**UI — `scripts/kanban/board.html`:**

- Self-contained: inline CSS + vanilla JS, no build, no deps.
- On load: `fetch('/api/board')`, render one column per status (in `statuses`
  order) with a count; each card shows `id`, `title`, labels, and notes.
- Each card has a status `<select>` listing the six statuses; changing it
  `POST /api/move`, then re-fetches and re-renders. Move errors are shown inline.
- A "Refresh" button plus re-render after each move keeps it current.

**Tests — `scripts/kanban/tests/serve.test.js`:**

- Built-in `node:test` + `node:assert` (consistent with the other kanban tests —
  _not_ the app's Jest).
- Unit-test the request handlers with fake `req`/`res` objects (no real network):
  `GET /api/board` shape; `POST /api/move` for a valid move, an invalid status, and
  an unknown id (asserting the board is unchanged on error).
- Temp `board.json` paths for isolation, like the existing kanban tests.
- Run via `node --test scripts/kanban/tests/*.test.js` (glob form).

## What's left to the builder

- Exact styling — readable columns; optionally echo Hearthstone's dark theme, but
  keep it simple/neutral if unsure.
- Whether to add auto-refresh polling or rely on manual / after-move refresh.
- A `HOST=0.0.0.0` opt-in for LAN exposure if the user later wants it off-box.
- Concurrency: serialize move requests (a simple in-process queue) to avoid
  read-modify-write races on `board.json` — low risk for single-user localhost,
  but cheap to add.
