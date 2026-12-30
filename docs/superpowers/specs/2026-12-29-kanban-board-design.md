# Kanban board for app requests & build progress — Design

**Date:** 2026-12-29
**Status:** Draft — awaiting approval
**Size:** Small change (tooling + workflow)

## Intent & why

Manage the app's feature requests and track build progress on a kanban board, with
Claude Code (the AI agent) doing the building. The project previously ran on an
external **Vibe Kanban** board with a `scripts/kanban/` CLI (list / move / monitor /
supervisor), but that lived on a branch that never landed in `main` — there is nothing
to "turn on" today. This re-creates the idea as a lightweight, in-repo board with no
external services.

## Goals

- A board where each card is an app request / user story, moved through statuses as
  work happens.
- Visible build progress (requested / in-progress / done) on demand.
- Claude Code drives it: picks up cards, builds them test-first (per `CLAUDE.md`),
  moves them to done.
- Seeded from the existing `docs/USER_STORIES.csv` backlog (87 stories).

## Non-goals / anti-goals

- **No external board service** (no Vibe Kanban, no GitHub Projects).
- **No drag-and-drop UI** — text board + a `list` view; an HTML render can be added
  later if wanted.
- **No autonomous building.** Claude picks up a card only on the user's direction or
  explicit approval. The board tracks; the user greenlights what gets built.
- Not a replacement for `todo.md` (the historical greenfield build roadmap, all
  phases complete) or for the test/CI gates in `CLAUDE.md`.

## Constraints

- Plain Node (CommonJS, matching `server/scripts/`), **zero dependencies** — nothing
  to install, nothing to keep running.
- Board state is a committed file, so progress is git-tracked and diffable.
- Must not disturb the existing `docs/USER_STORIES.csv` / `USER_STORIES.md` catalog.

## Approaches considered

- **A. In-repo lightweight board (chosen).** Zero external deps, nothing to operate,
  fully scriptable; Claude can drive it directly and print progress anytime. Trade-off:
  text, not a pretty board UI.
- **B. GitHub Projects.** Real visual board in the browser; native to the repo.
  Trade-off: fiddlier API/CLI setup, cards-as-issues is awkward for a curated backlog.
- **C. Re-establish Vibe Kanban.** Closest to the original, purpose-built for agent
  orchestration. Trade-off: a separate service to run, and maintenance unverified.

## Design

**Board data — `scripts/kanban/board.json`:** an array of cards:

```json
{
  "id": "US-001",
  "title": "...",
  "description": "...",
  "status": "backlog",
  "labels": ["Finance (The Core)"],
  "source": "USER_STORIES.csv#2",
  "notes": "",
  "added": "2026-12-29",
  "updated": "2026-12-29"
}
```

- `status` ∈ `backlog | planning | in-progress | qa | done | cancelled`
- `id` — stable short id (`US-###` for seeded stories, `REQ-###` for new requests)
- `source` — link back to the originating user story

**Scripts — `scripts/kanban/` (plain Node, CJS, no deps):**

- `list.js` — print the board grouped by status with counts (the "view").
- `add.js "<title>" [--desc "..."] [--labels "a,b"]` — add a new request card.
- `move.js <id> <status>` — move a card between columns.
- `seed.js` — one-time import of `docs/USER_STORIES.csv` into `board.json`
  (idempotent: skips ids already present).

**Seeding:** import all 87 `USER_STORIES.csv` rows as `backlog` cards, labels taken
from the CSV. _Note:_ many of these describe already-built features (the app is
rebuilt per `todo.md`), so the board will start over-representing "backlog". Mitigation:
mark already-implemented stories `done` as they are verified, or bulk-mark a known-done
set during seeding. Flagged for the user — not a blocker.

**Workflow (how Claude drives it):**

1. User adds a request (tells Claude, or runs `add.js`) → card enters `backlog`.
2. Claude scopes and designs the work → moves it `planning`.
3. Claude picks up a card **on user direction / approval** → moves it `in-progress`.
4. Claude builds it test-first per `CLAUDE.md` (TDD, lint, tests, conventional commit).
5. Claude moves it `qa` for verification (tests pass, review clean, ready to ship).
6. **`done` means shipped** — pushed to GitHub, image rebuilt, deployed via `redeploy.sh`. Per `CLAUDE.md` golden rule, deployment requires the user's explicit approval each time, so cards honestly sit in `qa` until shipped. `list.js` shows progress anytime.

**Documentation:** a short `scripts/kanban/README.md`, plus a "Kanban board" section in
`CLAUDE.md` pointing at the workflow and scripts.

## What's left to the builder

- Exact `list.js` output formatting (table vs grouped sections).
- Whether `add.js` is worth a script vs. editing `board.json` directly.
- HTML/markdown render of the board (optional, later).
