# Kanban board

A zero-dependency, CommonJS kanban board for tracking Hearthstone work. The board is a single JSON file, `scripts/kanban/board.json`, managed by a handful of small scripts in this directory. No packages, no build step — just `node`. Optionally, `serve.js` serves a browser UI for viewing and moving cards.

> **Caveat:** many of the seeded `US-###` stories describe features that are **already built**. The board is the full delivery backlog; treat already-shipped items as reference until triaged, not as open work.

## Commands

Run all commands from the repo root.

| Command | Usage                                                                  | What it does                                                                                                            |
| ------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Seed    | `node scripts/kanban/seed.js`                                          | Imports `docs/USER_STORIES.csv` into the board as `US-###` cards. Idempotent — re-running skips ids that already exist. |
| List    | `node scripts/kanban/list.js`                                          | Prints the board grouped by status with counts and a `total:` line.                                                     |
| Add     | `node scripts/kanban/add.js "<title>" [--desc "..."] [--labels "a,b"]` | Adds a new `REQ-###` card in `backlog`. Prints the new id.                                                              |
| Move    | `node scripts/kanban/move.js <id> <status>`                            | Moves a card to a new status. Errors on an unknown id or invalid status.                                                |
| Web UI  | `node scripts/kanban/serve.js`                                         | Serves the board at http://localhost:4002 (override with `PORT`/`HOST`); view and move cards in the browser.            |

## Statuses (delivery lifecycle)

```
backlog | planning | in-progress | qa | done | cancelled
```

**`done` means shipped**, not "code written": the work is pushed to GitHub, the Docker image is rebuilt, and it is deployed via `./scripts/deploy/redeploy.sh`. Per the repo's golden rules, a push/deploy only happens with the user's explicit approval — so a card reaches `done` only after an actual deploy.

## Card ids

- `US-001`, `US-002`, … — user stories seeded from `docs/USER_STORIES.csv` (row order).
- `REQ-001`, `REQ-002`, … — ad-hoc requests added via `add.js`.

Ids are zero-padded to three digits and assigned as max-existing + 1 per prefix.

## Tests

```bash
node --test scripts/kanban/tests/*.test.js
```

Use the glob form — bare directories are not expanded by Node. 25 tests across 6 files must pass.

## Workflow

**This lifecycle is the standard for every request going forward.** Nothing is built ad-hoc outside the board: each request is captured as a card and worked through to `done`. A card is not `done` until the work is **verified working** — tests pass _and_ the behaviour is confirmed (endpoint exercised, feature seen to function) — not just code-written.

1. **Capture:** the request becomes a card (`add.js`, or a seeded `US-###` story). New requests start in `backlog`.
2. **Scope:** scoped items move to `planning`.
3. **Pick up:** with the user's approval, a card moves to `in-progress`.
4. **Build:** test-first, per the repo's testing gates (Definition of Done).
5. **QA:** the card moves to `qa` once tests pass — and the feature is verified working, not merely implemented.
6. **Ship:** the card moves to `done` only after the work is pushed, the image is rebuilt, and `redeploy.sh` has run — which requires the user's explicit deploy approval.

Cards that are dropped or superseded move to `cancelled`.
