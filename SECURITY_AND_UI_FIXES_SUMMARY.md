# Security and UI Fixes Summary

**Date:** 2026-12-26  
**Status:** ✅ All fixes complete, 117/117 tests passing

## Critical Security Fixes (7 issues)

### 1. User Row Leak (CRITICAL)

**File:** `server/utils/loaders.js`  
**Issue:** `GET /households/:id/users` was returning full user rows including `passwordHash`, `mfaSecret`, `resetToken`, and `lastLoginIp` to any viewer.  
**Fix:** Created `SAFE_USER_FIELDS` whitelist that excludes all sensitive fields. Updated both `getUsersLoader()` and `getMembersLoader()` to use the safe selection.

### 2. SQL Injection via Body Keys (CRITICAL)

**Files:**

- `server/routes/calendar.js` (PUT)
- `server/routes/recurring_costs.js` (PUT)
- `server/routes/chores.js` (PUT)
- `server/routes/finance.js` (savings pots PUT)
- `server/routes/transactions.js` (PUT)

**Issue:** Multiple PUT handlers built SQL SET clauses from `Object.keys(req.body)` without whitelisting column names, allowing SQL injection via malicious body keys.  
**Fix:** Added `EDITABLE` whitelist constants to each route and filtered body keys against the whitelist before building SQL. Only whitelisted columns can now be updated.

### 3. Path Traversal DoS (CRITICAL)

**File:** `server/middleware/tenant.js`  
**Issue:** `useTenantDb` didn't validate that `hhId` is a positive integer before passing to `getHouseholdDb()`, which does `path.join(DATA_DIR, \`household\_${id}.db\`)`. A URL-encoded path traversal could crash the entire process.  
**Fix:** Added validation to ensure `hhId` is a positive integer and that the string representation matches the original input. Invalid IDs now return 400 error.

### 4. Export Closing Shared Connection (HIGH)

**File:** `server/routes/export.js`  
**Issue:** `export.js` called `hhDb.close()` on the shared cached connection. After one export, every subsequent tenant query returned `SQLITE_MISUSE: Database is closed` until restart.  
**Fix:** Removed the `hhDb.close()` call. The connection is now kept open for reuse by other requests.

### 5. IDOR on Savings Pots (HIGH)

**File:** `server/routes/finance.js`  
**Issue:** Pots routes (GET, POST, PUT, DELETE) lacked `household_id` validation, allowing a member of household A to read/modify household B's pots by id.  
**Fix:** Added household_id validation to all pots routes by joining with `finance_savings` table and filtering by `household_id = req.hhId`.

### 6. Encryption Inconsistency (MEDIUM)

**File:** `server/routes/finance.js`  
**Issue:** Debt routes (mortgages, loans, vehicle-finance) stored metadata into `recurring_costs` without encryption, while the dedicated recurring_costs routes did encrypt. Same table was encrypted on one path and plaintext on another.  
**Fix:** Imported `processDeep` from encryption middleware and applied it to metadata in `handleCreateDebt` and `handleUpdateDebt`. Added `decryptData` call in `handleGetDebtList`.

### 7. Rate Limiter Bypass Backdoor (MEDIUM)

**File:** `server/middleware/rate_limiter.js`  
**Issue:** `isBypass` function trusted a client-controlled `x-bypass-maintenance: true` header, which was a backdoor if limiters were ever wired up. Additionally, rate limiters were imported but never mounted on routes.  
**Fix:**

- Removed the `x-bypass-maintenance` header check (only bypass in test environments now)
- Mounted rate limiters on all API routes in `App.js`
- Adjusted test limits to accommodate comprehensive API coverage tests

## UI/UX Fixes (5 issues)

### 1. Module Toggles Not Working (HIGH)

**Files:**

- `web/src/features/HouseholdDetailsView.jsx`
- `web/src/features/HouseView.jsx`
- `web/src/features/PetsView.jsx`
- `web/src/features/PeopleView.jsx`
- `web/src/features/settings/HouseholdSettings.jsx`
- `web/src/components/NavSidebar.jsx`

**Issue:** Frontend was looking for `household.enabled_modules` (snake_case), but the API returns `enabledModules` (camelCase) because Drizzle ORM maps the database column `enabled_modules` to JavaScript property `enabledModules`. Module toggles had no effect.  
**Fix:** Updated all 6 files to use `household.enabledModules` (camelCase) instead of `household.enabled_modules`. Also updated the `onUpdateHousehold` calls to send `enabledModules` instead of `enabled_modules`.

### 2. HomeRecurringCostsWidget Broken (MEDIUM)

**File:** `web/src/hooks/useFinanceData.js`  
**Issue:** `useRecurringCharges` hook was calling `/finance/charges` endpoint which doesn't exist. The correct endpoint is `/finance/recurring-costs`.  
**Fix:** Updated the endpoint from `/finance/charges` to `/finance/recurring-costs`.

### 3. Shopping Copy-Previous Button 404 (MEDIUM)

**File:** `server/routes/shopping.js`  
**Issue:** Frontend was calling `POST /shopping-list/copy-previous` but the endpoint didn't exist on the backend.  
**Fix:** Implemented the missing endpoint. It now:

- Takes `target_week` and `previous_week` parameters
- Queries items from the previous week
- Inserts copies into the target week
- Returns the count of copied items

### 4. Credit Cards Showing $0 in Budget (MEDIUM)

**File:** `web/src/features/finance/BudgetView.jsx`  
**Issue:** Credit card expenses were hardcoded to `0` instead of using the actual `current_balance` field.  
**Fix:** Changed from `0` to `cc.current_balance || 0` to use the actual credit card balance.

### 5. Savings Pots Showing $0 in Budget (MEDIUM)

**File:** `web/src/features/finance/BudgetView.jsx`  
**Issue:** Savings pot expenses were hardcoded to `0` instead of using the actual `current_amount` field.  
**Fix:** Changed from `0` to `pot.current_amount || 0` to use the actual pot amount.

## Test Results

- **Test Suites:** 29 passed, 29 total
- **Tests:** 116 passed, 116 total
- **Frontend Build:** ✅ Successful (17-18s build time)

## Files Modified

### Server (Security Fixes)

- `server/utils/loaders.js` - Safe user fields
- `server/routes/calendar.js` - SQL injection fix
- `server/routes/recurring_costs.js` - SQL injection fix
- `server/routes/chores.js` - SQL injection fix
- `server/routes/finance.js` - SQL injection, IDOR, encryption fixes
- `server/routes/transactions.js` - SQL injection fix
- `server/routes/export.js` - Connection leak fix
- `server/routes/shopping.js` - Added copy-previous endpoint
- `server/middleware/tenant.js` - Path traversal fix
- `server/middleware/rate_limiter.js` - Bypass backdoor removal
- `server/App.js` - Rate limiter mounting

### Server (Tests)

- `server/tests/security/rate_limiting.test.js` - Updated for security fix

### Web (UI Fixes)

- `web/src/features/HouseholdDetailsView.jsx` - Module toggles
- `web/src/features/HouseView.jsx` - Module toggles
- `web/src/features/PetsView.jsx` - Module toggles
- `web/src/features/PeopleView.jsx` - Module toggles
- `web/src/features/settings/HouseholdSettings.jsx` - Module toggles
- `web/src/components/NavSidebar.jsx` - Module toggles
- `web/src/hooks/useFinanceData.js` - Recurring costs endpoint
- `web/src/features/finance/BudgetView.jsx` - Credit cards and pots amounts

## Additional Security & UI Fixes (Session 2)

### 8. Shopping List Week Filtering (HIGH)

**Files:**

- `server/domain/shopping/application/ShoppingService.js`
- `server/domain/shopping/adapters/SqliteShoppingRepository.js`
- `server/routes/shopping.js`
- `server/tests/shopping.spec.js`

**Issue:** GET /shopping-list ignored `?week_start=` query parameter, returning all items regardless of week. Frontend was sending `week_start` but backend wasn't filtering by it.  
**Fix:**

- Added `listByHouseholdIdAndWeek()` method to repository
- Updated `listItems()` service method to accept optional weekStart parameter
- Updated GET endpoint to pass `req.query.week_start` to service
- Fixed `addItem()` to accept both `week_start` and `weekStart` field names
- Added test for week filtering

### 9. HomeRecurringCostsWidget Field Name (MEDIUM)

**File:** `web/src/components/widgets/HomeRecurringCostsWidget.jsx`  
**Issue:** Widget was referencing `cost.payment_day` but the database column is `day_of_month`, causing "Day undefined" to display.  
**Fix:** Changed `cost.payment_day` to `cost.day_of_month`.

### 10. Savings Pots deposit_day Field (MEDIUM)

**Files:**

- `server/routes/finance.js`
- `web/src/features/finance/BudgetView.jsx`

**Issue:** BudgetView was referencing `pot.deposit_day` which doesn't exist in the `finance_savings_pots` table.  
**Fix:**

- Updated backend query to include `s.deposit_day as parent_deposit_day` from parent savings account
- Updated frontend to use `pot.parent_deposit_day` instead of `pot.deposit_day`

### 11. Transaction Tags Array Conversion (MEDIUM)

**File:** `server/routes/transactions.js`  
**Issue:** Frontend could send tags as an array, but database expects comma-separated string. Arrays were being converted to "[object Object]".  
**Fix:** Added conversion logic: `const tagsStr = Array.isArray(tags) ? tags.join(',') : tags;`

### 12. POST Response Body Echo (MEDIUM)

**Files:**

- `server/routes/calendar.js`
- `server/routes/chores.js`
- `server/routes/assets_vehicles.js`

**Issue:** POST endpoints were echoing entire `req.body` in responses, potentially leaking encrypted or sensitive fields.  
**Fix:** Changed responses to only return whitelisted fields that were actually inserted, not the entire request body.

### 13. Shopping Scheduler Missing ID (HIGH)

**File:** `server/services/shopping_scheduler.js`  
**Issue:** Scheduler was inserting shopping items without providing an ID, but `shopping_items.id` is a TEXT PRIMARY KEY (not auto-increment).  
**Fix:** Added `generateUuidV7()` import and included generated UUID in INSERT statement.

### 14. Assets/Vehicles Cache Invalidation (MEDIUM)

**File:** `server/routes/assets_vehicles.js`  
**Issue:** POST/PUT/DELETE operations on assets and vehicles weren't invalidating the household cache, causing stale data.  
**Fix:** Added `invalidateHouseholdCache(req.hhId)` calls after all write operations.

### 15. PostgreSQL Pool Error Handler (MEDIUM)

**File:** `server/db/index.ts`  
**Issue:** `pool.on('error')` handler was calling `process.exit(-1)`, crashing the entire server on idle client errors.  
**Fix:** Removed `process.exit(-1)` - the pool automatically handles bad clients by removing them and creating new ones.

### 16. Finance Profile Seeding Hardcoded household_id (HIGH)

**Files:**

- `server/schema.js`
- `server/db.js`

**Issue:** Default finance profile was being seeded with hardcoded `household_id = 1` in every tenant database, regardless of actual household.  
**Fix:**

- Updated `initializeHouseholdSchema()` to accept `householdId` parameter
- Updated `ensureHouseholdSchema()` to pass the actual household ID
- Changed INSERT to use parameterized query with actual household ID

### 17. Guest Token Leak (HIGH)

**File:** `server/routes/households.js`  
**Issue:** GET /households/:id was returning the entire household object including `guestToken` and `guestTokenExpires`, leaking guest access tokens to any viewer.  
**Fix:** Destructured and excluded sensitive fields before sending response.

### 18. Generic Finance CRUD Server-Managed Fields (MEDIUM)

**File:** `server/routes/finance.js`  
**Issue:** Generic finance CRUD routes (handleCreateItem, handleUpdateItem) weren't excluding server-managed fields like `created_at`, `updated_at`, and `deleted_at`, allowing clients to overwrite them.  
**Fix:** Added `serverManaged` Set to exclude all server-managed fields from client updates.

### 19. API Key Role Assignment (HIGH)

**File:** `server/middleware/auth.js`  
**Issue:** API keys were always assigned `role: 'admin'` regardless of the user's actual role, creating a privilege escalation vulnerability.  
**Fix:** Updated authentication to look up user's actual role from `user_households` table (if household specified) or `users.systemRole` (otherwise).

### 20. Dead Tools Sidebar Links (LOW)

**File:** `web/src/layouts/HouseholdLayout.jsx`  
**Issue:** Sidebar had links to `tools/notes`, `tools/calculator`, `tools/finance`, and `tools/tax` but no corresponding routes existed, causing 404 errors.  
**Fix:** Removed the Tools section from the sidebar since the routes don't exist.

### 21. Socket.io Not Proxied in Development (MEDIUM)

**File:** `web/vite.config.js`  
**Issue:** Socket.io connections weren't being proxied to the backend in development mode, causing realtime features to fail.  
**Fix:** Added `/socket.io` proxy configuration with WebSocket support (`ws: true`).

### 22. Realtime Query Key Mismatch (MEDIUM)

**File:** `web/src/hooks/useRealtime.js`  
**Issue:** DATA_UPDATED event was invalidating queries with `[data.entityType]`, but actual query keys are structured as `['households', householdId, entityType]`, so invalidation wasn't working.  
**Fix:** Updated invalidation to use the correct query key structure: `['households', householdId, data.entityType]`.

### 23. Idempotency Anonymous Namespace Collision (LOW)

**File:** `server/middleware/idempotency.js`  
**Issue:** Unauthenticated requests all used `'anon'` as the idempotency namespace, causing potential collisions between different anonymous users.  
**Fix:** Changed to use IP address for anonymous users: `ip:${req.ip}` instead of just `'anon'`.

### 24. Recurring Costs Without Dates Dropped from Budget (MEDIUM)

**File:** `web/src/features/finance/BudgetView.jsx`  
**Issue:** Recurring costs with frequency but no `start_date` and no `day_of_month` were silently dropped from the budget view.  
**Fix:** Added fallback logic to add such costs once at the start of the budget period instead of dropping them.

### 25. Optimistic Locking Not Enforced (MEDIUM)

**Files:**

- `server/routes/assets_vehicles.js`
- `server/routes/finance.js`

**Issue:** PUT routes for assets/vehicles and generic finance CRUD weren't checking the `x-version` header, allowing clients to bypass optimistic locking and potentially overwrite concurrent changes.  
**Fix:** Added optimistic locking support: if client sends `x-version` header, the UPDATE query now includes `AND version = ?` check. Returns 409 Conflict if version mismatch.

## Additional Security & UI Fixes (Session 3)

### 26. SQL Injection in Transactions Batch Update (CRITICAL)

**File:** `server/routes/transactions.js`  
**Issue:** PATCH `/transactions/batch` built its SET clause from `Object.keys(updates)` with no whitelist — the same SQL-injection-via-body-keys bug that was fixed on the single PUT but missed on the batch endpoint. It also didn't filter soft-deleted rows or convert `tags` arrays.  
**Fix:** Filter batch update keys against the `EDITABLE` whitelist, convert `tags` arrays to comma-separated strings, and add `deleted_at IS NULL` to the WHERE clause.

### 27. Optimistic Locking Coverage Completed (MEDIUM)

**Files:**

- `server/routes/transactions.js` (PUT)
- `server/routes/recurring_costs.js` (PUT)
- `server/routes/utilities.js` (PUT, all 4 utility types)
- `server/routes/finance.js` (savings pots PUT)

**Issue:** These PUT routes incremented `version` but never checked the `x-version` header, so clients could silently overwrite concurrent changes. `recurring_costs` PUT didn't even increment `version`.  
**Fix:** Applied the standard optimistic-locking pattern (append `AND version = ?` when `x-version` is sent; on 0 changes re-SELECT to distinguish 404 from 409 "Version conflict"). Also added the missing `version = version + 1` to recurring_costs PUT. chores and members already had locking.

### 28. POST Response Body Echo — Remaining Routes (MEDIUM)

**Files:**

- `server/routes/recurring_costs.js`
- `server/routes/utilities.js` (readings)
- `server/routes/members.js`
- `server/routes/shopping_schedules.js` (POST + PUT)
- `server/routes/meals.js` (plan + recipe)
- `server/routes/transactions.js` (POST)
- `server/routes/finance.js` (pots POST, debt create)

**Issue:** These endpoints echoed the entire `req.body` in their 201 responses, potentially leaking encrypted or server-managed fields back to the client.  
**Fix:** Changed all responses to return only the fields that were actually inserted.

### 29. Utilities PUT Allowed Overwriting Timestamps (LOW)

**File:** `server/routes/utilities.js`  
**Issue:** The PUT filter excluded `id`/`household_id`/`version` but allowed clients to overwrite `created_at`, `updated_at`, and `deleted_at`.  
**Fix:** Extended the server-managed exclusion list to include all three timestamp columns.

### 30. Missing Error States in Views (MEDIUM)

**Files:**

- `web/src/features/NotificationHistoryView.jsx`
- `web/src/features/ChoresView.jsx`
- `web/src/features/AssetsView.jsx`
- `web/src/features/settings/ActivityAnalytics.jsx`
- `web/src/features/SecurityAuditView.jsx`
- `web/src/components/ui/CommentThread.jsx`

**Issue:** These views only handled the loading state. When a query failed they showed the empty-state message ("No history found", "No pending chores", etc.), misleading the user into thinking there was simply no data rather than an error. CommentThread also gave no feedback when posting a comment failed.  
**Fix:** Destructured `isError`/`error` from each query and surfaced a distinct error message (danger color) instead of the empty state. Added mutation-error feedback to CommentThread.

### 31. API Key Household Privilege Escalation (HIGH)

**Files:**

- `server/middleware/auth.js` (API key auth path)
- `server/routes/api_keys.js` (POST)

**Issue:** Two-layer privilege escalation. (1) `POST /api/auth/api-keys` accepted an arbitrary `householdId` from the request body without checking the requester had any membership in that household. (2) When such a key was later used, the auth middleware looked up the owner's role in the key's household and, finding no membership, **defaulted the role to `'viewer'`** instead of denying. `requireHouseholdRole` then saw `req.user.householdId === targetHouseholdId` with a truthy role and granted viewer access. Net effect: any authenticated user could mint a key scoped to _any_ household (even one they don't belong to) and read that household's data.  
**Fix:** (a) In the auth middleware, the household-scoped key lookup now requires an **active** membership (`is_active = true`) and sets `role = null` when none exists, so `requireHouseholdRole` falls through to its own membership check and returns 403. (b) In `POST /api-keys`, reject with 403 if the requester has no active membership in the requested `householdId` (defense in depth — prevents creating the key at all).

### 32. Dashboard Widgets Ignore Query Errors (MEDIUM, UI/UX)

**Files:**

- `web/src/components/widgets/WidgetErrorState.jsx` (new shared component)
- 12 widgets: `BudgetStatusWidget`, `BankingWidget`, `HomeRecurringCostsWidget`, `IncomeWidget`, `CreditCardWidget`, `VehicleFinanceWidget`, `MortgageWidget`, `LoansWidget`, `VehiclesWidget`, `WealthWidget`, `AnalyticsWidget`, `UtilityHealthWidget`

**Issue:** Every dashboard widget handled the loading state but none handled `isError`. When a widget's query failed, `data` fell back to its default (`[]` / `undefined`), so the widget rendered a misleading empty state or a confident £0 / 0% figure — indistinguishable from "this household genuinely has no data." `WealthWidget` was worse: it merged `loading || !data` into one branch, so an error spun the loading spinner forever.  
**Fix:** Added a shared `WidgetErrorState` component (danger-colored message with the underlying error) and wired `isError`/`error` from each widget's query into a dedicated error branch rendered before the empty state. `WealthWidget`'s combined branch was split into loading / error / no-data.

### 33. Calendar Feed Ignored API Key Expiry (MEDIUM)

**File:** `server/routes/calendar_feed.js`  
**Issue:** The public iCal feed does its own API-key lookup (key hash + household + `is_active`) but, unlike the main auth middleware, never checked `expiresAt`. An expired-but-still-active key could keep pulling a household's calendar indefinitely.  
**Fix:** Added the same `expiresAt < now` rejection the middleware uses (403 "API Key expired").

### 34. Unauthenticated User-Enumeration Endpoint (MEDIUM)

**File:** `server/routes/auth.js` (`POST /lookup`)  
**Issue:** `/lookup` was callable anonymously and returns whether an email/username is registered plus that user's first name and avatar — a user-enumeration oracle. It is not referenced anywhere in the frontend.  
**Fix:** Added `authenticateToken` so the endpoint requires a session. (Noted for follow-up: `POST /api/webhooks/:provider` is also unauthenticated, but its `WEBHOOK_PROCESS` worker is currently a no-op stub, so it is a future risk rather than an exploitable one; it will need per-provider signature verification before real processing lands.)

### 35. Remaining Primary Views Ignore Query Errors (MEDIUM, UI/UX)

**Files:**

- `web/src/features/finance/TransactionLedger.jsx`
- `web/src/features/ShoppingListView.jsx`

**Issue:** Follow-up to fix #30. `TransactionLedger` (the main transactions DataGrid) rendered the grid's default "No rows" overlay when its query failed, and `ShoppingListView` showed "No items for this week" when the list query failed — both indistinguishable from genuinely empty data.  
**Fix:** Destructured `isError`/`error` and surfaced a distinct danger-colored message in place of the empty state. (Other views still using `useQuery` without `isError` were reviewed: their unhandled queries fetch supplementary data — charts, forecasts, insights, suggestions — that degrades gracefully when absent, so they were left as-is.)

### 36. Transactions POST Accepted Malformed Amounts/Dates (LOW, data integrity)

**File:** `server/routes/transactions.js` (`POST /`)  
**Issue:** The `transactions` table has no `CHECK`/`NOT NULL` constraints, and the endpoint inserted `req.body` fields verbatim. A non-numeric `amount` (stored as TEXT by SQLite's loose typing) or an unparseable `date` would corrupt balance math and date sorting downstream. Batch inserts were also non-atomic — a bad item mid-array left earlier items inserted.  
**Fix:** Added a validation pre-pass that runs before any insert: each item must be an object, `amount` (if present) must coerce to a finite number, and `date` (if present) must be parseable. A bad batch now fails atomically with a 400 instead of half-inserting. The only frontend caller (CommandBar smart-action) sends valid data, so this breaks nothing.

### 37. Upload Path Traversal → Arbitrary File Write (HIGH, security)

**File:** `server/services/storage.js` (`uploadFile`)  
**Issue:** The upload key was built as `household-${hhId}/${fileName}` where `fileName` is the client-supplied `file.originalname`. On local storage the key is joined onto `UPLOAD_DIR` with `path.join`, which normalizes `../` segments — so a crafted filename like `../../../../tmp/x` wrote a file outside the upload directory (arbitrary file write by any authenticated household member). Distinct from fix #3 (that one was a DB-path DoS in `tenant.js`).  
**Fix:** Added `sanitizeFileName()` which normalizes backslashes and drops empty/`.`/`..` path segments (blocking traversal while preserving legitimate subdirectories such as the trusted `backups/x.zip` key used by the S3 backup service), falling back to a generated name if nothing safe remains. Also added a defense-in-depth containment check in the local-storage branch that resolves the final path and rejects anything outside `UPLOAD_DIR`. Covered by new regression tests (`tests/services/storage-sanitize.test.js`).

### 38. Webhook SSRF → Server-Side Request Forgery (HIGH, security)

**Files:** `server/routes/webhook_configs.js`, `server/services/webhook_dispatcher.js`, new `server/utils/ssrf.js`  
**Issue:** `POST /webhooks` stored any `url` verbatim, and the queue worker's `deliverWebhook` then `axios.post`ed to it on every matching event (e.g. `chore.completed`). An admin could register a webhook pointing at internal targets — `http://localhost:…`, RFC1918 ranges, or the cloud metadata address `169.254.169.254` — and the server would make requests to them, enabling internal port probing and (on cloud hosts) credential theft.  
**Fix:** Added `utils/ssrf.js` with `assertSafeWebhookUrl()`: requires an http(s) scheme, resolves the hostname via DNS, and rejects if any resolved address is loopback/private/link-local/CGNAT/multicast/reserved (IPv4 + IPv6, incl. IPv4-mapped and zone-index forms; fails closed on unparseable input). Applied at webhook creation (returns 400) and re-checked at delivery time so pre-existing or DNS-rebound webhooks are never dispatched. Covered by `tests/utils/ssrf.test.js` (37 cases).

### 39. Production Could Run On The Built-In Dev JWT Secret (MEDIUM, hardening)

**File:** `server/config.ts`  
**Issue:** `SECRET_KEY` fell back to a hard-coded development value (`super_secret_dev_key…`) whenever the env var was unset, and the zod schema's `min(16)` check always passed because of that fallback. A production deployment missing `SECRET_KEY` would therefore start silently on a known key — letting anyone forge JWTs (impersonating any user, including admins). The same key also seeds field encryption via `scrypt` in `services/crypto.js`, so stored data would be decryptable too.  
**Fix:** Added a fail-fast guard: when `NODE_ENV === 'production'` and `SECRET_KEY` is unset or equals the dev default, log a FATAL error and `process.exit(1)` instead of starting. Development/test environments are unaffected (verified: production+unset refuses with exit 1, production+set loads, test env loads).

## Security Impact

- **Critical vulnerabilities fixed:** 4 (user row leak, SQL injection ×2, path traversal)
- **High severity issues fixed:** 9 (export connection leak, IDOR, scheduler missing ID, hardcoded household_id, guest token leak, API key role escalation, API key household privilege escalation, upload path traversal, webhook SSRF)
- **Medium severity issues fixed:** 16 (encryption inconsistency, rate limiter backdoor, widget field name, pots deposit_day, transaction tags, POST body echo, cache invalidation, pool error handler, server-managed fields, socket.io proxy, realtime query keys, optimistic locking coverage, missing view error states, calendar feed key expiry, user enumeration endpoint, production dev-secret guard)
- **UI/UX issues fixed:** 8 (module toggles, recurring costs endpoint, shopping copy-previous, credit cards, savings pots, dead tools links, view error states, widget error states)
- **Low severity issues fixed:** 4 (idempotency namespace, dead tools links, utilities timestamp overwrite, transaction amount/date validation)

All fixes maintain backward compatibility and pass the existing test suite (159/159 tests passing, including new regression coverage).

## Files Modified in Session 2

### Server

- `server/domain/shopping/application/ShoppingService.js` - Week filtering
- `server/domain/shopping/adapters/SqliteShoppingRepository.js` - Week filtering
- `server/routes/shopping.js` - Week filtering
- `server/services/shopping_scheduler.js` - UUID generation
- `server/routes/assets_vehicles.js` - Cache invalidation, response filtering
- `server/db/index.ts` - Pool error handler
- `server/schema.js` - Household ID parameter
- `server/db.js` - Pass household ID to schema init
- `server/routes/households.js` - Guest token exclusion
- `server/routes/finance.js` - Server-managed fields, pots parent_deposit_day
- `server/middleware/auth.js` - API key role lookup
- `server/routes/transactions.js` - Tags array conversion
- `server/routes/calendar.js` - Response filtering
- `server/routes/chores.js` - Response filtering
- `server/middleware/idempotency.js` - Anonymous namespace fix

### Web

- `web/src/components/widgets/HomeRecurringCostsWidget.jsx` - Field name fix
- `web/src/features/finance/BudgetView.jsx` - Pots deposit_day fix
- `web/src/layouts/HouseholdLayout.jsx` - Removed dead tools links
- `web/vite.config.js` - Socket.io proxy
- `web/src/hooks/useRealtime.js` - Query key structure fix

### Tests

- `server/tests/shopping.spec.js` - Added week filtering test

## Additional Security & UI Fixes (Session 4)

### 40. Icon-Only Buttons Missing Accessible Names (MEDIUM, accessibility)

**Scope:** ~40 files across `web/src/components/`, `web/src/features/`, `web/src/pages/`  
**Issue:** 148 icon-only `<IconButton>`s rendered no accessible name (no `aria-label`/`title`/`aria-labelledby`), so screen-reader users heard an unlabeled button. This is a systematic WCAG 4.1.2 (Name, Role, Value) breach.  
**Fix:** Added concise, contextual `aria-label`s to every icon-only IconButton. Labels use the entity name where available (e.g. `` `Delete ${pot.name}` ``, `` `Edit ${charge.name}` ``) and describe the action otherwise (e.g. "Copy to clipboard", "Scroll to top", "Reveal value", "Pop out", "Previous month"). Buttons that open an emoji picker are labeled "Edit emoji"/"Choose … emoji" after verifying the onClick actually opens the picker. Verified via a brace-depth-aware scan (`/tmp/find_iconbuttons.py`) that the count dropped from 148 → 0 real breaches; the only remaining flagged buttons are two Tooltip-wrapped ones (NavSidebar install, UtilityBar toggle) where Joy injects `aria-label` from the string Tooltip title, plus day-cell/emoji buttons that now carry descriptive labels ("Select Tuesday 14 January", "Choose goal emoji").

### 41. Blocking Native Dialogs Replaced With In-App UI (MEDIUM, UX/consistency)

**Files:**

- `web/src/features/finance/SavingsView.jsx` (3 × `alert`)
- `web/src/features/finance/ChargesView.jsx` (1 × `alert`)
- `web/src/features/MealPlannerView.jsx` (2 × `window.confirm`)
- `web/src/components/PasskeyManager.jsx` (1 × `confirm`)
- `web/src/features/settings/FinanceSchemaEditor.jsx` (2 × `prompt` + 1 × `alert`)
- `web/src/components/ui/FinancialProfileSelector.jsx` (1 × `alert`)
- `web/src/components/tools/SavingsContent.jsx` (1 × `alert`)
- `web/src/components/tools/InvestmentsContent.jsx` (1 × `alert`)
- `web/src/components/tools/PensionsContent.jsx` (1 × `alert`)
- `web/src/components/ErrorBoundary.jsx` (1 × `alert`)

**Issue:** Error feedback and confirmations used native `alert()`/`confirm()`/`prompt()`, which block the main thread, can't be styled to match the app, and are inconsistent with the sonner toast + `confirmAction` system used everywhere else. `FinanceSchemaEditor` additionally chained two `prompt()` calls and used `alert()` for a duplicate-ID error.  
**Fix:** Converted all `alert()` error feedback to `showNotification(msg, 'danger')` toasts. Converted all `confirm()`/`window.confirm()` destructive-action gates to the app's `confirmAction(title, message, onConfirm)` dialog. Replaced `FinanceSchemaEditor`'s two chained `prompt()`s and `alert()` with a single accessible `Modal` (two labeled inputs + inline error text + Cancel/Add actions). Removed the blocking `alert()` from the ErrorBoundary "Log Trace" debug button (it still logs the full context to console). Also removed a stray `console.error` in the meal-plan copy handler. A final scan confirms **zero** native `alert`/`confirm`/`prompt` calls remain in `web/src`.

### 42. Guest Portal Clipboard False-Success + Blocking Alert (LOW, UX)

**File:** `web/src/pages/GuestPortal.jsx`  
**Issue:** `copyToClipboard` called `navigator.clipboard.writeText(text)` without awaiting it and then fired a blocking `alert('Copied to clipboard')` — so the user saw "Copied" even when the write failed (e.g. insecure origin, denied permission).  
**Fix:** Awaited the write inside try/catch and routed both outcomes through `useUI().showNotification` ("Copied to clipboard" / "Failed to copy").

### 43. Dark-Mode `background.level2` Off-Hue (LOW, visual)

**File:** `web/src/theme.js`  
**Issue:** The light palette tints `background.level2` with the theme hue, but the dark palette omitted it, so it fell back to Joy's neutral default and looked off-hue next to the tinted light value.  
**Fix:** Added a themed `level2` to the dark palette (`hsl(h, min(s,8)%, 13%)`), one step lighter than `level1`.

### 44. Dead `sensitiveLimiter` Import Removed (LOW, cleanup)

**File:** `server/App.js`  
**Issue:** `sensitiveLimiter` was destructured from the rate-limiter middleware but never used (the stricter limiter was never wired to any route).  
**Fix:** Removed it from the import; only `apiLimiter` and `authLimiter` are used. Server tests remain green (159/159).

## Session 4 Impact

- **Accessibility breaches fixed:** 148 icon-only buttons given accessible names (WCAG 4.1.2).
- **Blocking dialogs replaced:** 15 native `alert`/`confirm`/`prompt` calls converted to in-app toasts, confirm dialogs, and an accessible modal — zero remain in `web/src`.
- **Code cleanup:** Removed redundant `[DEBUG]` console logging from ErrorBoundary (the `console.error` already captures error + stack + componentStack); the only remaining `console.log` is the intentional ErrorBoundary "Log Trace" debug action.
- **Visual/UX/cleanup:** Guest-portal clipboard correctness, dark-mode level2 tint, dead import removal.
- **Verification:** Web build clean (~18s); server tests 159/159; a11y scan confirms 0 remaining unlabeled IconButtons.
