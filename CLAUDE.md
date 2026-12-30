# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Hearthstone ("Totem") — a multi-tenant household-management SaaS. Express API (`server/`) + React web app (`web/`). Runs as a Docker container (`hearth-app`, port 4001) alongside PostgreSQL and Redis via `docker-compose.yml`.

## Read these first (source of truth)

This file is a quick reference and the rules that prevent mistakes. It does **not** replace the detailed docs:

- `docs/ARCHITECTURE.md`, `docs/SCHEMA.md` — system structure and data model
- `docs/DEVELOPMENT_GUIDE.md` — engineering standards, local workflow, coding conventions
- `docs/DEPLOYMENT.md` — deploy / backup / rollback playbook
- `docs/DEFINITION_OF_DONE.md`, `docs/QA.md` — test gates
- `GEMINI.md` — full agent directives (tenancy, theming, testing plan)
- `CONTRIBUTING.md` — branch / commit / PR process

## Golden rules (non-negotiable)

1. **Tenancy:** every data entity belongs to a `household_id`, and every query MUST filter by it (use the `useTenantDb` middleware). A leak across households is a security failure, not a bug.
2. **Data isolation is intentional — do not "fix" it.** PostgreSQL (`hearthstone`, container `hearth-db`) holds _global_ data (users, tenancy, sessions). Each household gets its **own SQLite file** (`server/data/household_<id>.db`) for tenant data. The per-household SQLite **is** the isolation boundary. **Do not propose consolidating tenant data into Postgres.**
3. **Push only with explicit user approval.** Never `git push`, and never run a script that pushes, unless the user has said so in this conversation.
4. **Never run `deploy_verify.sh`** (see Deploy below). It auto-commits and auto-pushes the entire working tree.

## Commands

| Task                                                             | Command                                                                                 |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| First-time setup (Postgres/Redis via Docker, Drizzle push, seed) | `npm run setup`                                                                         |
| Run API (dev, hot reload)                                        | `cd server && npm start` (uses `tsx`)                                                   |
| Run web (dev, Vite HMR)                                          | `cd web && npm run dev`                                                                 |
| Lint everything                                                  | `npm run lint` (workspaces) — or `cd web && npm run lint` / `cd server && npx eslint .` |
| Format                                                           | `npm run format` (prettier)                                                             |
| Backend tests (Jest)                                             | `npm test` (runs `server` jest, then `test:tidy` cleanup)                               |
| Frontend smoke (Playwright)                                      | `cd web && npm run test:smoke`                                                          |
| Build web                                                        | `cd web && npm run build`                                                               |
| Deploy (SAFE — see below)                                        | `./scripts/deploy/redeploy.sh`                                                          |

## Deploy

**Use `./scripts/deploy/redeploy.sh`.** It is git-free: rebuilds the `hearth-app` image from the current source tree, recreates the container (`--no-deps`, leaves db/redis untouched), polls `/api/system/status` for health, then prunes dangling images. Server code is **copied into the image at build time** — a code change requires a rebuild, not just a restart.

**Do NOT use `deploy_verify.sh`** (which `npm run deploy` also points at). It runs `git add . && git commit && git push origin` — an unconditional commit-and-push of the whole working tree, bypassing review. Only `redeploy.sh` is the sanctioned deploy path.

After a deploy that changes the Postgres (Drizzle) schema, run `docker exec hearth-app npm run db:push`. SQLite schema migrations (`server/schema.js`) run lazily on first DB access after restart.

Health check: `curl -sf http://localhost:4001/api/system/status` (expect HTTP 200).

## Commits

- **Conventional Commits** are enforced by a `commit-msg` hook (commitlint): `type: subject` where type ∈ build/chore/ci/docs/feat/fix/perf/refactor/revert/style/test. Subject lowercase, header ≤100 chars, body lines ≤100 chars, blank line after the header.
- A **pre-commit hook** runs `scripts/utils/check_secrets.sh` then `lint-staged` (eslint --fix + prettier on staged JS/TS; prettier on JSON/MD/CSS). eslint **errors** block the commit (warnings do not).
- Commit messages end with: `Co-Authored-By: Claude Code <noreply@anthropic.com>`.
- Git identity on this machine: `matthewbryant-8x8` / `matthewbryant-8x8@users.noreply.github.com`.

## Testing gates (Definition of Done)

A task is not "complete" until the relevant gates pass:

- **Backend** (any change to `server/routes`, `server/models`, schema): `npm test` must pass 100%, and `household_id` isolation must still hold (User A cannot see User B's data). Add/update a `*.spec.js` in `server/tests/`.
- **Frontend** (any change to `web/src/components` or `web/src/features`): lint clean; new pages get a routing check in `web/tests/smoke.spec.js`.
- **Regression mandate:** a bug fix must include a test that replicates the failure (fails on `main`, passes on the branch).
- Test cleanup (`test:tidy` → `server/scripts/cleanup_test_data.js`) runs automatically after test suites; it removes test users/households (keeping the most recent) and orphan `.db` files.

## Kanban board

Work is tracked on a zero-dependency kanban board at `scripts/kanban/board.json`. View it with `node scripts/kanban/list.js`, add requests with `node scripts/kanban/add.js "<title>"`, and move cards with `node scripts/kanban/move.js <id> <status>`. Statuses are the delivery lifecycle `backlog | planning | in-progress | qa | done | cancelled`, where **`done` means shipped** (pushed to GitHub + image rebuilt + deployed via `redeploy.sh`) — a card only reaches `done` after an actual deploy, which per the golden rules needs the user's explicit approval. Claude drives the board on user approval and builds test-first per the testing gates above. Details: `scripts/kanban/README.md`.

**This board is the standard process for every request going forward — no work is done ad-hoc outside it.** When a request comes in, capture it as a card (`add.js`), then work it through the lifecycle to `done`. A card is not `done` until the work is **verified working** — tests pass _and_ the behaviour is confirmed (e.g. an endpoint exercised, a feature seen to function) — not merely code-written. Verification is part of the definition of done, not an afterthought.

## Gotchas

- **`server/data/` and `server/backups/` are gitignored** (tenant SQLite + backups). Never commit them.
- **Orphaned WAL/SHM files:** when a household is deleted, its `household_<id>.db-wal`/`-shm` companions can be left behind (~1.2G accumulated before the first cleanup). `scripts/ops/clean_orphaned_wal.sh` is dry-run by default; `--force` deletes only files whose matching `.db` no longer exists (live households untouched).
- **Frontend is React 18 + Joy UI** (not Vue — `GEMINI.md` says Vue in one stale spot). Shared wrappers live in `web/src/components/ui/`; use theme tokens (`var(--joy-palette-...)`), never inline hex colors.
- **State:** TanStack Query for server state (no `useEffect` fetching); Zustand for complex client state.
- **Backups:** `scripts/ops/backup_db.sh` (SQLite ZIP export); Postgres via `pg_dump`. See `docs/DEPLOYMENT.md`.
