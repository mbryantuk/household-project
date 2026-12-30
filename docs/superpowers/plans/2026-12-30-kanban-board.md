# Kanban Board Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An in-repo, zero-dependency kanban board (`scripts/kanban/`) that tracks app feature requests as cards moved through statuses, seeded from the existing 87-story `docs/USER_STORIES.csv` backlog, driven by Claude Code on user approval.

**Architecture:** A committed `board.json` array of cards is the single source of truth. A shared `board.js` module owns load/save/id-generation/status-validation; four thin CLI scripts (`seed`, `list`, `add`, `move`) are the only interface. Every script exports a testable function plus a `require.main` CLI wrapper, and every function takes an optional board path so tests run against temp files, never the real board.

**Tech Stack:** Plain Node (CommonJS), **zero dependencies**. Tests use Node's built-in runner (`node:test` + `node:assert`), run via `node --test scripts/kanban/tests/`.

**Spec:** `docs/superpowers/specs/2026-12-29-kanban-board-design.md`

## Global Constraints

- **Zero dependencies** — no `npm install`, no packages beyond Node built-ins (`node:fs`, `node:path`, `node:test`, `node:assert`).
- **CommonJS** (`require`/`module.exports`), matching `server/scripts/`.
- **Statuses are exactly** `backlog | planning | in-progress | qa | done | cancelled` (lowercase, hyphenated). _Delivery lifecycle (revised 2026-12-30): `planning` added, `in-review` renamed to `qa`; `done` means shipped (pushed + built + deployed)._
- **Card ids:** `US-###` for seeded stories, `REQ-###` for new requests; 3-digit zero-padded.
- **Board state is a committed file** (`scripts/kanban/board.json`) — git-tracked, diffable.
- **Must not modify** `docs/USER_STORIES.csv` or `docs/USER_STORIES.md`.
- **No autonomous building** — the board tracks; Claude picks up a card only on user direction/approval.
- **Test isolation** — tests write to temp files, never the real `board.json`.

## Review Focus

Failure modes the spec implies but no single task's happy-path test exercises; each is pinned by a test in the owning task below.

1. **A CSV field containing a comma or quote** (future edits to `USER_STORIES.csv`) must not be split mid-field by the parser. → `parseCsv` test in Task 2.
2. **Re-running `seed` must not duplicate cards** (idempotency). → Task 2.
3. **`move` with an invalid status or unknown id must error clearly and leave the board unchanged.** → Task 5.
4. **Repeated `add` calls must produce unique, sequential `REQ-###` ids.** → Task 4.
5. **`loadBoard` on a missing or empty `board.json` must return `[]`, not crash** (first run before seeding). → Task 1.

---

### Task 1: Shared board module (`board.js`)

**Files:**

- Create: `scripts/kanban/board.js`
- Test: `scripts/kanban/tests/board.test.js`

**Interfaces:**

- Consumes: nothing (foundation).
- Produces (used by Tasks 2–5):
  - `STATUSES: string[]` — `['backlog','planning','in-progress','qa','done','cancelled']`
  - `BOARD_PATH: string` — absolute path to `scripts/kanban/board.json`
  - `todayISO(): string` — `'YYYY-MM-DD'`
  - `isValidStatus(s): boolean`
  - `loadBoard(path = BOARD_PATH): Card[]` — `[]` if file missing/unreadable
  - `saveBoard(cards: Card[], path = BOARD_PATH): void` — pretty JSON + trailing newline
  - `nextId(prefix: string, cards: Card[]): string` — e.g. `('US', cards)` → `'US-088'`
  - `makeCard({id, title, description, status, labels, source}): Card` — fills `notes:''`, `added`/`updated` = `todayISO()`
  - `Card` shape: `{ id, title, description, status, labels: string[], source, notes, added, updated }`

- [ ] **Step 1: Write the failing test**

```javascript
// scripts/kanban/tests/board.test.js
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/kanban/tests/board.test.js`
Expected: FAIL — `Cannot find module '../board'`

- [ ] **Step 3: Implement `scripts/kanban/board.js`**

Export the eight members above. `BOARD_PATH = path.join(__dirname, 'board.json')`. `loadBoard` wraps `fs.readFileSync`+`JSON.parse` in try/catch → `[]` on any error. `saveBoard` writes `JSON.stringify(cards, null, 2) + '\n'`. `nextId` scans `cards` for ids matching `^prefix-(\d+)$`, takes the max, adds 1, pads to 3 (`String(n).padStart(3,'0')`); returns `prefix + '-001'` when none match. `makeCard` spreads the input and adds `notes:''`, `added`/`updated` from `todayISO()`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test scripts/kanban/tests/board.test.js`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add scripts/kanban/board.js scripts/kanban/tests/board.test.js
git commit -m "feat(kanban): add shared board module with load/save/id helpers"
```

---

### Task 2: Seed script (`seed.js`)

**Files:**

- Create: `scripts/kanban/seed.js`
- Test: `scripts/kanban/tests/seed.test.js`

**Interfaces:**

- Consumes: `board.js` (`makeCard`, `loadBoard`, `saveBoard`, `isValidStatus`).
- Produces (used by Task 6):
  - `parseCsv(text): {summary, description, status, labels: string[]}[]`
  - `seed(csvText: string, boardPath = BOARD_PATH): {added: number, skipped: number}` — idempotent
  - CLI (`node seed.js`): reads `docs/USER_STORIES.csv`, calls `seed`, prints `Added N, skipped M`.

- [ ] **Step 1: Write the failing test**

```javascript
// scripts/kanban/tests/seed.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseCsv, seed } = require('../seed');

const CSV =
  'Summary,Description,Status,Labels\n' +
  '"Register","As a user, I want to register.","Backlog","Authentication & Onboarding"\n' +
  '"Log in","As a user, I want to log in.","Backlog","Authentication & Onboarding"\n';

test('parseCsv splits quoted fields and keeps commas inside them', () => {
  const rows = parseCsv(CSV);
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[0].summary, 'Register');
  assert.strictEqual(rows[0].description, 'As a user, I want to register.');
  assert.deepStrictEqual(rows[0].labels, ['Authentication & Onboarding']);
});

test('parseCsv handles a field containing a comma', () => {
  const rows = parseCsv(
    'Summary,Description,Status,Labels\n"Buy, store","desc","Backlog","Food & Meals"\n'
  );
  assert.strictEqual(rows[0].summary, 'Buy, store');
});

test('seed creates US-### cards and is idempotent', () => {
  const p = path.join(os.tmpdir(), 'kb-seed-' + Date.now() + '.json');
  const first = seed(CSV, p);
  assert.strictEqual(first.added, 2);
  assert.strictEqual(first.skipped, 0);
  const second = seed(CSV, p);
  assert.strictEqual(second.added, 0);
  assert.strictEqual(second.skipped, 2);
  fs.unlinkSync(p);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/kanban/tests/seed.test.js`
Expected: FAIL — `Cannot find module '../seed'`

- [ ] **Step 3: Implement `scripts/kanban/seed.js`**

`parseCsv`: drop the header line; for each remaining non-empty line, strip one leading and one trailing `"`, split on `","`, map to `{summary, description, status, labels}` where `labels = labelsField.split(',').map(s => s.trim()).filter(Boolean)`. (Verified: current CSV has no `","` inside fields, so this split is safe; the comma-in-field test pins the quoted-strip behaviour.) `seed`: `loadBoard(boardPath)`, build a `Set` of existing ids; for each CSV row at 1-based index `i`, id = `'US-' + String(i).padStart(3,'0')`, source = `'USER_STORIES.csv#' + i`, status = `row.status.trim().toLowerCase().replace(/\s+/g,'-')` — if `!isValidStatus(status)` fall back to `'backlog'`; skip if id already in the Set, else `makeCard` and push. `saveBoard`, return `{added, skipped}`. CLI wrapper: `if (require.main === module)` read `path.join(__dirname, '../../docs/USER_STORIES.csv')`, call `seed`, `console.log`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test scripts/kanban/tests/seed.test.js`
Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add scripts/kanban/seed.js scripts/kanban/tests/seed.test.js
git commit -m "feat(kanban): add idempotent seed script importing USER_STORIES.csv"
```

---

### Task 3: List command (`list.js`)

**Files:**

- Create: `scripts/kanban/list.js`
- Test: `scripts/kanban/tests/list.test.js`

**Interfaces:**

- Consumes: `board.js` (`STATUSES`, `loadBoard`).
- Produces:
  - `renderBoard(cards: Card[]): string` — grouped by status, in `STATUSES` order, with per-status counts and a total
  - CLI (`node list.js`): `loadBoard()` then print `renderBoard`

- [ ] **Step 1: Write the failing test**

```javascript
// scripts/kanban/tests/list.test.js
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/kanban/tests/list.test.js`
Expected: FAIL — `Cannot find module '../list'`

- [ ] **Step 3: Implement `scripts/kanban/list.js`**

`renderBoard`: for each status in `STATUSES`, filter cards by it; print a header line `` `${status} (${n})` `` then each card as `` `  ${card.id} ${card.title}` `` (append ` [${labels.join(', ')}]` when labels exist); skip statuses with zero cards only if the board is empty — otherwise print all statuses with their counts. End with `` `total: ${cards.length}` ``. CLI wrapper prints `renderBoard(loadBoard())`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test scripts/kanban/tests/list.test.js`
Expected: PASS (2 tests)

- [ ] **Step 5: Commit**

```bash
git add scripts/kanban/list.js scripts/kanban/tests/list.test.js
git commit -m "feat(kanban): add list command rendering board grouped by status"
```

---

### Task 4: Add command (`add.js`)

**Files:**

- Create: `scripts/kanban/add.js`
- Test: `scripts/kanban/tests/add.test.js`

**Interfaces:**

- Consumes: `board.js` (`loadBoard`, `saveBoard`, `nextId`, `makeCard`).
- Produces:
  - `addCard({title, description, labels}, boardPath = BOARD_PATH): Card` — id `REQ-###`, status `backlog`, source `''`
  - CLI (`node add.js "<title>" [--desc "..."] [--labels "a,b"]`): calls `addCard`, prints the new id

- [ ] **Step 1: Write the failing test**

```javascript
// scripts/kanban/tests/add.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { addCard } = require('../add');

test('addCard creates a REQ-### backlog card', () => {
  const p = path.join(os.tmpdir(), 'kb-add-' + Date.now() + '.json');
  const card = addCard({ title: 'New thing', description: 'd', labels: ['UX/UI'] }, p);
  assert.strictEqual(card.id, 'REQ-001');
  assert.strictEqual(card.status, 'backlog');
  assert.deepStrictEqual(card.labels, ['UX/UI']);
  fs.unlinkSync(p);
});

test('repeated addCard calls produce unique sequential ids', () => {
  const p = path.join(os.tmpdir(), 'kb-add2-' + Date.now() + '.json');
  assert.strictEqual(addCard({ title: 'A', description: '', labels: [] }, p).id, 'REQ-001');
  assert.strictEqual(addCard({ title: 'B', description: '', labels: [] }, p).id, 'REQ-002');
  fs.unlinkSync(p);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/kanban/tests/add.test.js`
Expected: FAIL — `Cannot find module '../add'`

- [ ] **Step 3: Implement `scripts/kanban/add.js`**

`addCard`: `loadBoard(boardPath)`, `id = nextId('REQ', cards)`, `makeCard({id, title, description, status:'backlog', labels, source:''})`, push, `saveBoard`, return the card. CLI wrapper: parse `process.argv` — first non-flag arg is `title`; `--desc` and `--labels` take the next arg; `--labels` splits on `,` and trims. Print `card.id`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test scripts/kanban/tests/add.test.js`
Expected: PASS (2 tests)

- [ ] **Step 5: Commit**

```bash
git add scripts/kanban/add.js scripts/kanban/tests/add.test.js
git commit -m "feat(kanban): add command creating new request cards"
```

---

### Task 5: Move command (`move.js`)

**Files:**

- Create: `scripts/kanban/move.js`
- Test: `scripts/kanban/tests/move.test.js`

**Interfaces:**

- Consumes: `board.js` (`loadBoard`, `saveBoard`, `isValidStatus`, `todayISO`).
- Produces:
  - `moveCard(id: string, status: string, boardPath = BOARD_PATH): Card` — throws on invalid status or unknown id
  - CLI (`node move.js <id> <status>`): calls `moveCard`, prints confirmation

- [ ] **Step 1: Write the failing test**

```javascript
// scripts/kanban/tests/move.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { moveCard } = require('../move');
const { saveBoard, makeCard } = require('../board');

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
```

(Add `const { loadBoard } = require('../board');` to the test's require line.)

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/kanban/tests/move.test.js`
Expected: FAIL — `Cannot find module '../move'`

- [ ] **Step 3: Implement `scripts/kanban/move.js`**

`moveCard`: validate `isValidStatus(status)` first — throw `Error('invalid status: ' + status)` if not (before any write, so the board is untouched). `loadBoard`, find card by id — throw `Error('card not found: ' + id)` if missing. Set `card.status = status`, `card.updated = todayISO()`, `saveBoard`, return the card. CLI wrapper: `moveCard(argv[2], argv[3])`, print `` `${id} -> ${status}` ``; wrap in try/catch to print the error and `process.exit(1)`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test scripts/kanban/tests/move.test.js`
Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add scripts/kanban/move.js scripts/kanban/tests/move.test.js
git commit -m "feat(kanban): move command with status/id validation"
```

---

### Task 6: Documentation + generate the real board

**Files:**

- Create: `scripts/kanban/README.md`
- Modify: `CLAUDE.md` (add a "Kanban board" section)
- Create: `scripts/kanban/board.json` (generated by running seed)

**Interfaces:**

- Consumes: all of Tasks 1–5.
- Produces: the committed `board.json` (87 `US-###` backlog cards) and docs.

- [ ] **Step 1: Generate the board**

Run: `node scripts/kanban/seed.js`
Expected: prints `Added 87, skipped 0`; `scripts/kanban/board.json` exists with 87 cards.

- [ ] **Step 2: Verify the board renders**

Run: `node scripts/kanban/list.js`
Expected: `backlog (87)` header and `total: 87`.

- [ ] **Step 3: Run the full test suite**

Run: `node --test scripts/kanban/tests/*.test.js` (glob form — Node v25.2.1 does NOT expand bare directories)
Expected: all tests pass (16 total across 5 files).

- [ ] **Step 4: Write `scripts/kanban/README.md`**

Cover: what the board is; the four commands with exact usage (`seed`, `list`, `add "<title>" [--desc] [--labels]`, `move <id> <status>`); the status list (`backlog | planning | in-progress | qa | done | cancelled` — delivery lifecycle, where `done` means shipped: pushed to GitHub + image rebuilt + deployed via `redeploy.sh`); the card id scheme; how to run tests (`node --test scripts/kanban/tests/*.test.js`); the workflow (Claude scopes → `planning`, picks up a card on user approval → `in-progress`, builds test-first, → `qa`, and only → `done` once actually shipped with the user's deploy approval).

- [ ] **Step 5: Add a "Kanban board" section to `CLAUDE.md`**

Short section: the board lives at `scripts/kanban/board.json`; view with `node scripts/kanban/list.js`; add requests with `add.js`; move with `move.js`. Statuses are the delivery lifecycle `backlog | planning | in-progress | qa | done | cancelled`, where `done` means **shipped** (pushed to GitHub + image rebuilt + deployed via `redeploy.sh`) — so a card only reaches `done` after an actual deploy, which per the golden rules needs the user's explicit approval. Claude drives it on user approval and builds test-first per the existing gates. Point at `scripts/kanban/README.md`.

- [ ] **Step 6: Commit**

```bash
git add scripts/kanban/board.json scripts/kanban/README.md CLAUDE.md
git commit -m "docs(kanban): add board README, CLAUDE.md section, and seeded board.json"
```

---

## Self-Review

**1. Spec coverage:** board.json schema ✓ (Task 1 `makeCard`/Card shape); statuses ✓ (Task 1 `STATUSES`); `list`/`add`/`move`/`seed` scripts ✓ (Tasks 2–5); seed from USER_STORIES.csv, idempotent ✓ (Task 2); README + CLAUDE.md ✓ (Task 6); zero deps / CJS ✓ (Global Constraints); no autonomous building ✓ (Global Constraints + Task 6 docs). The spec's "many stories describe already-built features" note is a user-facing caveat for Task 6's README, not a code task.

**2. Step scan:** each step is one action with a checkable result; test steps carry assertions, code steps carry signatures + the one non-obvious decision (id padding, CSV split, status normalization, validate-before-write). No step carries a full implementation body.

**3. Type consistency:** `makeCard`/`loadBoard`/`saveBoard`/`nextId`/`isValidStatus`/`todayISO`/`STATUSES`/`BOARD_PATH` are defined in Task 1 and used with identical names/signatures in Tasks 2–5. `Card` shape is consistent throughout.

**4. Review Focus:** all five listed failure modes have a pinning test — CSV comma-in-field (Task 2), idempotent re-seed (Task 2), invalid-status/unknown-id move (Task 5), sequential REQ ids (Task 4), missing-board loadBoard (Task 1).

**5. Proportion:** plan ≈ code size; bodies are replaced by signatures + test assertions, so the plan decides nothing the tests don't already pin.
