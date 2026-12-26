# Hearthstone Health Audit — 2026-12-26

Deep-dive audit performed after source recovery (repo reset to `origin/main` @ 92f57ab0 + 2 bug-fix commits).
Method: three parallel read-only audits (server contracts, frontend data layer, docs/infra/CI), cross-referenced and spot-verified by the session lead. Critical findings independently confirmed by reading the code.

---

## Executive summary

**The app is fundamentally healthy**: tenant architecture is clean, the response envelope is consistent at 156 server call sites, 22/22 test suites (80 tests) pass, the web frontend builds from source, and 12 of 14 spot-checked roadmap items are genuinely implemented.

**But the "data objects not aligning" problem is real**, and it localizes to three places:

1. **Hollow server stubs** — `analyzeTransactions()` lost its logic to `// ... existing code ...` placeholders during a refactor and returns `undefined`; the UI's `|| []` coercion masks it as "no data"
2. **An unmounted route** — `shopping_import.js` exists but nothing mounts it; the receipt-import UI 404s permanently
3. **No shared API client** — the envelope-unwrapping convention lives inside `AuthContext` and is unenforced; `res.data` means different things depending on which client a page uses

Plus: CI has never validated `main` (lint gate structurally broken), 52 critical/high dependency vulns, and declared-but-unenforced encryption on `recurring_costs.metadata`.

---

## The data-alignment verdict (user question)

The remembered issue is **confirmed real**. It is NOT the envelope system itself — `{success, data, meta}` is consistent server-side. The misalignment is:

### Active breakage (silent failures)

| Where                                        | What happens                                                                                                                                                                                                                                         |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/routes/finance_import.js:118-156`    | `analyzeTransactions()` initializes `groups = {}`, iterates it empty, has **no return statement** → always `undefined`. Placeholders at lines 119/139/155 show logic was stripped in a refactor.                                                     |
| `finance_import.js:206` `/process-statement` | `res.json(undefined)` → empty 200 body                                                                                                                                                                                                               |
| `finance_import.js:42` `/analyze-receipt`    | `{...undefined, total}` → `{total}` only, no suggestions                                                                                                                                                                                             |
| `web/.../BankingView.jsx:275`                | `(res.data.suggestions \|\| [])` masks undefined as "no suggestions found" — user sees success with zero results                                                                                                                                     |
| `server/routes/shopping_import.js`           | **Never mounted** (App.js mounts shopping.js + shopping_schedules.js only)                                                                                                                                                                           |
| `web/.../ReceiptImporter.jsx:72,97`          | POSTs to `/shopping-list/import/analyze-receipt` → permanent 404                                                                                                                                                                                     |
| **The fix is nearly free**                   | A complete working copy of the analysis logic exists inline in `/analyze-statement` (`finance_import.js:216-384`) — groups transactions, dedupes against existing recurring_costs, matches members/vehicles/categories. The frontend never calls it. |

### Latent architectural trap (no current bug, but fragile)

- The **only** axios instance is created inside `AuthContext.jsx:19-61`. Its interceptor unwraps the envelope (`res.data` → inner payload, original kept as `_envelope`).
- **Raw axios** (no interceptor) is used by `GuestPortal.jsx:31` (`res.data.data` — correct for raw) and `AuthContext`'s own calls (`res.data.success ? res.data.data : res.data` hedge).
- Context-instance consumers (`HouseView.jsx:224`, `FinanceView.jsx:94`) read `res.data` — correct for the unwrapped client.
- **Every call site is currently correct for its client** — but nothing enforces the convention. `res.data` silently means different things in different files; the next developer will copy the wrong pattern. 3 files also use raw `fetch`.
- `@hearth/shared` generated types (`api-types.ts`) are imported by **exactly one file** (`features/shopping/hooks.js`) — type drift is undetected everywhere else.

### Spec-vs-reality drift

- `swagger.json` documents **6 endpoints that don't exist** (single-item GETs: members, chores, shopping-list, mortgages, loans, vehicle-finance). The repo's own `api-coverage.json` records these 6 as FAIL (69/75) — known drift, committed anyway.
- swagger documents **zero import endpoints** (process-statement, analyze-statement, analyze-receipt, shopping import).
- The seed-script crash fixed during recovery (envelope `.data.data` drift) was another instance of this class.

---

## Consolidated findings (all three audits)

### Critical

1. `analyzeTransactions()` hollow stub → bank-statement & receipt import silently return nothing (`finance_import.js:118-156`) — **verified by reading code**
2. `shopping_import.js` unmounted → ReceiptImporter always 404s — **verified: grep shows zero mount references**

### High

3. CI lint gate structurally broken: `totem-server` workspace has no `lint` script → `npm run lint -ws` always fails. **CI has never run on a push to main** (0 push events in repo history); the only 3 runs were dependabot PRs, all failed at lint. Backend tests were green in CI as of May 12.
4. `npm start` broken: `server.js:7` does `require('./config')` but config exists only as `config.ts` → MODULE_NOT_FOUND on plain Node. Dockerfile correctly uses `npx tsx server.js`; `docs/DEVELOPMENT_GUIDE.md:40` claims "npm start (uses tsx)". One-line fix.
5. `recurring_costs` encryption declared but not enforced: `ENCRYPTED_FIELDS` lists `metadata`, but `recurring_costs.js:86` inserts `JSON.stringify(metadata)` directly with no encryption middleware.
6. Zero test coverage for encryption at rest (10 encrypted-field tables + SENSITIVE_JSON_KEYS deep processing — no round-trip tests).
7. 52 critical+high dependency vulns (lockfile frozen May 2026): `cross-spawn` (critical), `dompurify` (high — XSS defense), `axios`, `body-parser`, `compression`, `engine.io`, `drizzle-orm`, `adm-zip` (tenant export), `fast-xml-parser` (S3). Most non-breaking fixes.
8. Express 4 (not 5 — README lies) doesn't auto-catch async rejections: `finance_profiles.js` has unguarded async handlers; `App.js:192,199` (`/api/system/status`, metrics) await DB with no try/catch → **request hangs forever if Postgres is down** — and that endpoint is the deploy script's health-check cutover target.
9. swagger.json documents 6 phantom endpoints (known via api-coverage.json, committed anyway).

### Medium

10. Email delivery is a stub: `queue.js:136` SEND_EMAIL logs "📧 [EMAIL] To:..." then simulates success. Invite tokens generate; emails never deliver (todo.md item 241 half-real).
11. todo.md item 271 "Mock Plaid Integration" checked but **zero Plaid code exists anywhere** (claim drift — checkmarks were largely AI-driven per GEMINI.md / Feb audit provenance).
12. `.dockerignore` doesn't exclude `server/data`, `server/backups`, `test.db`, `test-results`, `server/.expo` → a local `docker build` bakes `.secret.key`, tenant SQLite DBs, and 131 backup zips into the production image (CI builds safe; local builds leak secrets).
13. `finance_import.js:45,209` error responses missing `success: false` (breaks envelope contract; frontend's conditional interceptor happens to absorb it).
14. Stale docs: `docs/SECURITY.md` §2 + `ARCHITECTURE.md:53` still advertise Clerk (removed Phase 14); CHANGELOG stops at 3.3.0 (Feb 2026).
15. No shared API client module (see verdict above) — root architectural cause of alignment fragility.
16. `@hearth/shared` types used by 1 file only.

### Low

17. Committed junk that dirties the tree on every test run: `server/test-report.json` (2,158 lines), `server/api-coverage.json`, root `test.db` + `test-db.js`, `web/test-results/smoke.json`, `web/lint_log.txt`, `server/.expo/`, `fix-imports.js`.
18. `finance_profiles.js:46` echoes unvalidated `...req.body` into the success response.
19. `routes/uploads.js` hand-rolls its envelope instead of using `utils/response.js`.
20. `test:tidy` cleanup fails outside CI (SASL "client password must be a string" — expects testcontainer creds); exits 0 so `npm test` still passes.
21. `docker-compose.yml` (prod) hardcodes DB creds, no healthcheck on `hearth-app`; `terraform/` is a representative 3-resource config, not real infra.
22. Branch hygiene: 29 unmerged `vk/*` + 8 unmerged dependabot branches (all `feature/*` merged).
23. No TODO/FIXME/HACK markers anywhere in `web/src` — clean, but means stubs are unflagged.

---

## What's working (verified)

- **Tests**: 22/22 suites, 80/80 pass locally; green in CI as of May 12; no skipped tests
- **Tenant architecture**: TENANT_SCHEMA (38 tables) has no identity-table duplicates; GLOBAL_SCHEMA (13 tables) legacy-only; `authenticateToken → requireHouseholdRole → useTenantDb` applied consistently
- **Envelope**: 156 `success()` calls across 24 route files via `utils/response.js`; outliers are import/uploads files only
- **Frontend**: builds clean from source (19s); web + shared lint pass; most traffic via axios (3 raw-fetch files)
- **Docker**: proper multi-stage Dockerfile, Node 22.14 matches `.nvmrc`, tsx in production deps so image CMD works
- **Deploy**: `deploy.sh` scale-2 healthcheck cutover + rollback matches current compose layout
- **Roadmap reality**: 12/14 spot-checked todo.md items genuinely implemented (PDF scraping, OCR, voice commands partial, monthly reports, S3 backups, heartbeat, geo-login, API keys, webhooks, calendar feed, barcode, comments)
- **Feb security audit remediations landed**: nightly_suite lock-file fix; vite/eslint upgraded past flagged versions
- **Clerk fully excised** from code; tenancy isolation + field-level encryption intact
- **`/analyze-statement`** (`finance_import.js:216-384`) is a complete, correct implementation — the fix source for critical #1

---

## TODO list

### P0 — Broken user-facing features (the alignment cluster)

- [ ] **Restore `analyzeTransactions()`** — extract the working logic from `/analyze-statement` (`finance_import.js:216-384`) into the shared function, or point BankingView at `/analyze-statement`. Bank-statement import currently silently does nothing. _(finance_import.js:118-156)_
- [ ] **Mount `shopping_import.js`** in App.js (or delete it + ReceiptImporter.jsx). Receipt import currently always 404s. _(App.js:171 area)_
- [ ] **Make stub endpoints fail loudly** — return 501 or a typed empty-with-flag instead of `undefined` that the UI coerces via `|| []`. Remove the masking in BankingView.jsx:275 / FinanceView.jsx:94 once endpoints are real.
- [ ] **Extract a shared API client** (`web/src/utils/api.js`) that owns envelope unwrapping (return inner `data` once, consistently); migrate GuestPortal + AuthContext raw-axios usage; delete per-page `res.data.data` / `res.data.success ?` hedges; adopt in all features.

### P1 — Security & correctness

- [ ] **Enforce `recurring_costs` metadata encryption** — wire the encryption middleware into the route (declared in ENCRYPTED_FIELDS, not applied). _(recurring_costs.js:86)_
- [ ] **Add encryption round-trip tests** for all 10 ENCRYPTED_FIELDS tables + SENSITIVE_JSON_KEYS deep processing (currently zero coverage).
- [ ] **Fix Express 4 async-rejection hangs** — try/catch in `finance_profiles.js` handlers + `App.js:192,199` (status/metrics hang when Postgres is down → deploy healthcheck cutover breaks).
- [ ] **Remove `...req.body` echo** in `finance_profiles.js:46`.
- [ ] **`npm audit fix`** — 52 critical+high vulns; prioritize dompurify (XSS defense), cross-spawn, axios, body-parser, engine.io, adm-zip. Review majors separately (@infisical/sdk, otel stack).
- [ ] **Fix `.dockerignore`** — exclude `server/data`, `server/backups`, `test.db`, `test-results`, `server/.expo` (local builds currently bake secrets + tenant DBs into the image).

### P2 — CI & repo health

- [ ] **Add `lint` script to `server/package.json`** — the CI lint gate is structurally broken and main has never been push-validated. Then trigger a CI run on main to establish a green baseline.
- [ ] **Fix `npm start`** — `"start": "tsx server.js"` (plain `node server.js` can't resolve `config.ts`).
- [ ] **Gitignore + remove committed junk** — `server/test-report.json`, `server/api-coverage.json`, `test.db`, `test-db.js`, `web/lint_log.txt`, `web/test-results/`, `server/.expo/`, `fix-imports.js`.
- [ ] **Fix `test:tidy` outside CI** — `cleanup_test_data.js` should read DATABASE_URL or skip gracefully (currently SASL error).
- [ ] **Branch cleanup** — 29 unmerged `vk/*` + 8 dependabot branches.

### P3 — Contracts & docs

- [ ] **Regenerate `swagger.json`** — remove the 6 phantom endpoints, document all import endpoints; then `npm run generate:types` to refresh `api-types.ts`.
- [ ] **Update stale docs** — SECURITY.md + ARCHITECTURE.md Clerk references (removed Phase 14), README "Express 5" claim (actual ^4.18.2), CHANGELOG (stuck at 3.3.0).
- [ ] **Correct todo.md claims** — uncheck item 271 (Plaid mock: doesn't exist), mark item 241 partial (email delivery stubbed).
- [ ] **Implement or drop email delivery** — `queue.js:136` SEND_EMAIL simulates success; invites never deliver. Wire nodemailer/Resend or mark invites as admin-shared-link only.

### P4 — Feature decisions (need owner input)

- [ ] **Plaid mock integration** (item 271): build the sandbox, or remove the claim.
- [ ] **Voice commands**: currently CommandBar-only (Web Speech API) — expand or document scope.
- [ ] **Adopt `@hearth/shared` types across the frontend** (currently 1 file) so type drift becomes detectable.

---

## Appendix: dev environment state (2026-12-26)

- Repo: `/home/matt/household-project-recovered`, `main` = origin/main + fix commits (seed envelope, scheduler Postgres)
- Server: `cd server && npx tsx --env-file=.env server.js` → :4001 (serves SPA from web/dist)
- Infra: `docker compose -f docker-compose.dev.yml up -d` (hearth-db-dev postgres:16, hearth-redis-dev)
- **Build-order gotcha**: upstream gitignores `**/dist/` — after a fresh clone run `cd packages/shared && npm run build` (server imports @hearth/shared) and `cd web && npm run build` (server tests + SPA serving need web/dist) BEFORE server tests
- Tests: `cd server && npm test` (22 suites / 80 tests)
- Seed: `npm run seed:deterministic` (SEED=n for more households)
