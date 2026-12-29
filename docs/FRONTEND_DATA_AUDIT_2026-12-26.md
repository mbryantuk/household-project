# Frontend ↔ Data-Structure Audit — 2026-12-26

**Scope:** Audit every frontend surface (view/form) against the backend data
structures (tenant SQLite `server/schema.js`, global Postgres `server/db/schema.ts`);
verify **all fields are represented with the best-possible UI control** for managing
them; and assess **how data flows through to budgets**.

**Method:** Each table traced schema → route → view → form field. Four parallel
domain audits (finance/budget, household/home, chores/meals/shopping/pets,
utilities/security/settings), then the highest-impact claims independently
re-verified against source (see Appendix). Read-only — no files were modified.

**Envelope note:** the axios client (`web/src/context/AuthContext.jsx:38-45`)
unwraps `{success, data, meta}`, so views consume `res.data` = envelope `data`.

---

## Executive summary

The data model is largely sound and most tables have a managing view. But the audit
found **three classes of problem, in descending severity:**

1. **Broken / unreachable features (Tier 0).** Several whole features cannot work at
   all — not because fields are missing, but because of **route/path mismatches** and
   **field-name mismatches** between frontend and backend. Calendar, the meal planner,
   shopping schedules, asset creation, charge create/edit, and _every_
   create/edit/detail form for people, pets, assets and vehicles are currently
   non-functional. These are more urgent than any missing-field gap.
2. **Budget data flow is PARTIAL (the explicit question).** A substantial
   client-side projection exists, but **transactions never flow in**, several
   projected amounts are **hardcoded to £0**, debt rows are stored with
   `amount=0 / name='Debt'`, and budget-state persistence (un-pay, cycle reset,
   actual pay) is broken. See §Budget.
3. **Field-coverage gaps (Tier 2).** Many real columns have no form control
   (worst: `finance_investments` 7/13 missing, `assets` 4 missing, utility accounts'
   meter identifiers/payment details invisible after save). And several fields are
   _collected but silently dropped_ by server whitelists.

**Reference implementations to copy from:** `finance_current_accounts` (BankingView)
and `finance_savings_goals` (SavingsGoalsView) cover every column with appropriate
controls. `vehicles` and `chores` are near-complete.

---

## Tier 0 — Broken / unreachable features (fix first)

These are verified against source. Each makes a feature non-functional regardless of
field coverage.

### 0.1 No parameterized frontend routes → all detail/create/edit forms unreachable

`web/src/AppInner.jsx:229-264` defines only static leaf routes (`people`, `pets`,
`house/assets`, `vehicles`, …) — **no `:personId`/`:petId`/`:assetId`/`:vehicleId`
and no catch-all `*`**. Yet every one of those views reads `useParams().<id>`
(PeopleView.jsx:20, PetsView.jsx:17, AssetsView.jsx:36, VehiclesView.jsx:31) and
calls `navigate(String(id))` on click (PeopleView.jsx:103, PetsView.jsx:138,
AssetsView.jsx:279, VehiclesView.jsx:234). Because no route can ever set those
params, `selectedPerson/selectedPet/selectedAsset/selectedVehicle` are always
`undefined`, so the detail/edit form (rendered only when one is defined) **never
renders**. List views work; forms do not.
**Fix:** add `<Route path="people/:personId">`, `pets/:petId`, `house/assets/:assetId`,
`vehicles/:vehicleId` (or a shared `:objectId`), plus a catch-all.

### 0.2 Calendar CRUD 404s (path mismatch)

UI calls `/households/:id/dates` (CalendarView.jsx:194,330-331,350;
useHouseholdData.js:41; BudgetView.jsx:543) but the server mounts the dates router at
**`/households/:hhId/calendar`** (App.js:168). No `/dates` mount exists → every read
and write fails. Compounding bugs: `recurrence_end_date` form field is named
`recurrenceend_date` (CalendarView.jsx:624, read path :243) → POST stores NULL, PUT
throws `no such column`; `is_all_day` hardcoded to 1 (:326); type enum diverges from
schema; `showNotification` is rendered with no props (AppInner.jsx:242) → crash on save.

### 0.3 Meal planner 404s (path mismatch + missing route)

UI calls `/households/:id/meal-plans` (useHouseholdData.js:116; MealPlannerView.jsx:138,158,173)
but the server only exposes `/meals/plan`, `/meals/plan/:itemId` (meals.js) — and there
is **no `copy-previous` route at all**. Recipe edit `PUT /meals/:id` also doesn't exist
(the meals.js "catch-all" sits after `module.exports` and never registers). The planner
grid can never load plans; "Copy Prev" is non-functional.

### 0.4 Shopping schedules router is never mounted

`server/routes/shopping_schedules.js` is required at `App.js:42` but **absent from the
`apiRouters` mount list** (App.js:159-184) → every call 404s. Even if mounted, the file
lacks `PUT`/`DELETE /:id`, and its `toggle-complete` writes columns `is_completed` /
`last_completed_at` that **do not exist** on `shopping_schedules` (schema has
`is_active`, `last_generated_cycle`) → SQL error. The schedule-item builder also omits
`quantity`/`category` inputs (hardwired `'1'`/`'general'`).

### 0.5 Asset creation always fails (phantom columns + no whitelist)

`assets` has **no `manufacturer`/`model_number` columns** (schema.js:174-193, no
migration adds them), but AssetsView.jsx:149-150,198-199 always sends them, and
`assets_vehicles.js:64-69` builds `INSERT` directly from `Object.keys(req.body)` with
**no column whitelist** → `no such column: manufacturer` on every POST. (Editing fails
only if the user types into those fields.) The list also renders `row.manufacturer`
(:294) → always blank.

### 0.6 ChargesView create/edit broken (field-name mismatch)

ChargesView.jsx sends `category` (:245) and `payment_day` (:271); `recurring_costs.js`
destructuring/INSERT expects `category_id` (:74,92) and `day_of_month` (:76,100).
POST → both `undefined` → charge saved with NULL category/day. PUT → `recurring_costs.js:140-157`
builds the UPDATE from raw body keys with no validation → `SET category = ?` →
`no such column` → **editing any charge 500s**. Table displays blank category/day.
Category options (bill/insurance/subscription/tax) also don't match the schema
vocabulary (water/energy/council_tax/…).

---

## Budget data flow (the explicit question)

**Verdict: PARTIAL.** There is a substantial _client-side_ projection, but the
automatic flow from real financial data into the budget is incomplete and partly broken.

**What does flow in (BudgetView.jsx `cycleData`, :788-1305):** the cycle is anchored to
the primary income's `payment_day` (working-day adjusted), then projects:

- incomes (`finance_income`) — :959
- recurring costs honoring frequency/start_date/day_of_month/adjust_for_working_day/is_active — :1081-1173
- savings deposits via `deposit_amount`/`deposit_day` — :1189-1203
- pensions `monthly_contribution` — :1204-1215
- investments `monthly_contribution` — :1216-1227 (but uneditable in InvestmentsView, so usually 0)
- bank holidays, fixed celebrations, member birthdays, calendar dates

**What is broken or hollow:**

- **Transactions never flow in.** BudgetView does not fetch `transactions` (:505-576
  omit them); the empty-state text "Add recurring costs or transactions…" (:2938) is
  misleading. The TransactionLedger has **no create UI** (POST endpoint unused), **no
  delete** (no server route), and `account_id`/`tags`/`notes` are never exposed. The
  import pipeline (`finance_import.js`) returns _suggestions only_ and never writes
  transaction rows — so the ledger only fills if something else posts (nothing does).
- **Credit-card payments hardcoded £0** (:1175-1186) and **savings pots hardcoded £0**
  reading a **nonexistent `pot.deposit_day`** column (:1228-1239) → always day 1, £0.
- **Debt rows are `amount=0, name='Debt'`.** Loans/Mortgages/VehicleFinance never send
  `name`/`amount`; `handleCreateDebt`/`handleUpdateDebt` (finance.js:206-242) default
  them and **reset them on every edit**. Mortgages/vehicle-finance are fetched
  (BudgetView:544-545) but **never projected into the cycle** (dead `liabilities` state).
- **Budget-state persistence is broken:** progress un-pay/restore DELETEs a 2-segment
  path that matches no route (404) — BudgetView.jsx:1505-1515; cycle reset DELETEs via
  `WHERE id = ?` on **id-less tables** (`finance_budget_cycles`/`finance_budget_progress`
  have composite PKs, no `id`) → SQL error — BudgetView.jsx:1456-1468, finance.js:168;
  `finance_budget_cycles.actual_pay` has **no input control** anywhere.
- **`finance_budget_categories` has no management UI.** The only frontend touchpoint is
  the insights "Adjust to £X" limit button (FinanceView.jsx:137-147), while
  `server/services/budget_intelligence.js` matches transaction categories **by name**
  against this unmanageable table. BudgetView doesn't even fetch it.
- **`finance_pensions_history` is fully orphaned** — no route, no UI, no consumer
  anywhere outside schema.js. Pension value history can never be recorded.

**Bottom line:** budgets are driven by _manually-entered_ recurring costs + a few
projected sources, not by actual transactional data. To make budgets reflect real
spending, the transaction pipeline (import → ledger → budget) must be wired end-to-end,
and the hardcoded-£0 / debt-amount=0 / persistence defects fixed.

---

## Tier 2 — Field-coverage gaps (fields with no/best-possible control)

Condensed to **missing or mis-controlled fields** per table. "Create/Edit" = present
in the managing form. ✅ = fully covered (reference quality).

### Finance

| Table                       | Missing / mis-controlled fields                                                                                                                          |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `finance_income`            | `is_active` (no toggle; deactivate = delete only)                                                                                                        |
| `finance_savings`           | `currency`, `notes`                                                                                                                                      |
| `finance_savings_pots`      | `notes`; BudgetView reads nonexistent `deposit_day`                                                                                                      |
| `finance_savings_goals`     | ✅ fully covered                                                                                                                                         |
| `finance_investments`       | **7/13 missing:** `symbol`, `asset_type`, `units`, `currency`, `notes`, `monthly_contribution`, `payment_day` (last two drive BudgetView but uneditable) |
| `finance_pensions`          | `currency`, `notes`; `type` is free-text (should be enum)                                                                                                |
| `finance_pensions_history`  | **no UI, no API** (orphaned)                                                                                                                             |
| `finance_credit_cards`      | `currency`, `notes`, `parent_type`/`parent_id` (stuck as 'general')                                                                                      |
| `finance_current_accounts`  | ✅ fully covered                                                                                                                                         |
| `finance_profiles`          | `is_default` has no control                                                                                                                              |
| `finance_assignments`       | removal broken (3-segment DELETE vs `/:itemId` on id-less table)                                                                                         |
| `recurring_costs`           | ChargesView missing `start_date`/`emoji`/`notes`/`is_active`/object-linking; 4 writers, 3 buggy (§0.6, §Budget)                                          |
| `transactions`              | no create UI, no delete, `account_id`/`tags`/`notes` never exposed, date edited as plain text, hardcoded category list (4th vocabulary)                  |
| `finance_budget_categories` | **no create/edit/list UI**                                                                                                                               |
| `finance_budget_cycles`     | `actual_pay` no input; reset broken                                                                                                                      |
| `finance_budget_progress`   | un-pay/restore broken                                                                                                                                    |

### Household / People / Home / Assets / Vehicles

| Table              | Missing / mis-controlled fields                                                                                                                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `members`          | `name` never synced (stale display); `middle_name` + `notes` **collected but dropped** by API whitelist; `alias` dropped on POST; `color` no UI; `will_details`/`life_insurance_provider`/`birth_date` no UI |
| `house_details`    | `color` no UI; `property_type`/`council_tax_band` free-text (should be select); `emergency_contacts`/`notes` single-line (need textarea)                                                                     |
| `assets`           | **4 missing:** `purchase_date`, `replacement_cost`, `warranty_expiry`, `serial_number` (encrypted); phantom `manufacturer`/`model_number` break create (§0.5)                                                |
| `vehicles`         | `purchase_date`, `monthly_maintenance_cost` (else best-covered in domain)                                                                                                                                    |
| `vehicle_services` | **no UI, no API, no INSERT anywhere** (dead table; forecast depends on it)                                                                                                                                   |
| `mileage_logs`     | `notes` missing; no edit/delete UI (append-only)                                                                                                                                                             |
| `dates`            | `parent_type`/`parent_id`, `member_id`, `remind_days` no UI; `is_all_day` hardcoded; `recurrence_end_date` typo (§0.2)                                                                                       |
| `comments`         | only generic Discussion tab; no delete button; single-line input                                                                                                                                             |
| `notifications`    | `metadata` JSON never displayed; drawer deep-links broken (type enum mismatch, notification-id-as-vehicle-id)                                                                                                |
| `invitations`      | **no management UI**; active invite flow bypasses the table entirely; QR invites write placeholder email                                                                                                     |

### Utilities / Security / Settings

| Table              | Missing / mis-controlled fields                                                                                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `energy_accounts`  | card hides `payment_method`/`monthly_amount`/`payment_day`/`nearest_working_day`/all 4 meter IDs/`notes`; `payment_method` free-text; `nearest_working_day` can't be unchecked (§0 bug) |
| `water_accounts`   | card hides `meter_serial`/`payment_day`/`nearest_working_day`/`waste_account_number`/`notes`; **no readings UI** despite endpoint support                                               |
| `waste_accounts`   | `waste_type` free-text (should be enum); `nearest_working_day` can't be unchecked; `notes` single-line                                                                                  |
| `council_accounts` | card hides `payment_method`/`payment_day`/`notes`; `payment_method` free-text                                                                                                           |
| `utility_readings` | no `unit` control (Dual Fuel gas mislabeled kWh), no `notes`, **no edit/delete** (backend lacks PUT/DELETE too), chart aggregates across all accounts                                   |
| `passkeys`         | list **visually broken** — snake_case/camelCase mismatch → "Passkey (Unknown)"/"Invalid Date"/"Never"; `backed_up`/`transports` never surfaced                                          |
| `user_sessions`    | `expires_at` returned but not rendered; `user_agent` neither returned nor rendered                                                                                                      |
| `auditLogs`        | only latest 50 shown (cursor pagination ignored); `entityId`/`metadata`/`userAgent` not rendered; users shown as raw IDs                                                                |
| `apiKeys`          | `expiresAt` missing end-to-end (no date input, no column); `isActive` never surfaced                                                                                                    |
| `featureFlags`     | **no UI at all** (backend-only; writes need HMAC admin signature)                                                                                                                       |
| `versionHistory`   | ✅ complete read-only (matches backend)                                                                                                                                                 |

---

## Tier 3 — Cross-cutting data-integrity issues

- **Silent drops via server whitelists.** `members.js` POST/PUT whitelists drop
  `middle_name`/`notes` (and `alias` on POST); `details.js` PUT drops unknown keys via
  `PRAGMA table_info`; pets' `breed`/`microchip_number`/`gender` have no columns and are
  dropped. Users get no feedback that data was discarded.
- **Household global settings have no working write path.** `HouseholdContext.jsx:50`
  PUTs avatar/address/date_format/decimals/auto_backup/backup_retention/metadata_schema
  to `/details` (tenant), which drops them; the real `PUT /households/:id`
  (households.js:202-235) accepts only `name`+`currency`.
- **`enabled_modules` toggle writes the wrong table** — tenant `house_details.enabled_modules`
  (HouseholdDetailsView.jsx:59-76) while the UI reads global `households.enabled_modules`
  → reverts on reload.
- **`nearest_working_day` cannot be turned off** in EnergyView and WasteView (missing
  the `=== '1' ? 1 : 0` conversion that WaterView.jsx:72 / CouncilView.jsx:70 have) →
  unchecked sends nothing → PUT skips the column.
- **Optimistic locking unused.** `version` is maintained server-side (e.g.
  utilities.js:110) but no form sends or checks it.
- **Field-name / casing drift.** `week_start` vs `weekStart` (ShoppingService.addItem
  stores NULL); passkey snake/camel; `recurrenceend_date`; frequency enum casing varies
  across utility views (lowercase vs capitalized).

---

## Tier 4 — Orphaned tables & dead code

- **Orphaned tables (no UI, no API, or no writer):** `finance_pensions_history`,
  `shopping_cycle_progress` (no server reads/writes at all), `vehicle_services` (no
  INSERT; forecast depends on it).
- **Backend-only entities (no UI):** `featureFlags`, `invitations`.
- **Dead views (imported nowhere):** `AgreementsView.jsx` (552 lines, uses entity_types
  no other view produces), `MembersView.jsx` (offers invalid `gender`/`viewer`),
  `GeneralDetailView.jsx`.
- **PlaidSandbox.jsx pollutes real data.** `handleLink` fabricates an account from
  `MOCK_BANKS` with `current_balance: Math.floor(Math.random()*5000)+1000` and POSTs it
  to the **real** `/finance/current-accounts` (PlaidSandbox.jsx:46,55). It is labelled
  "Bank Sync (Mock)" with a disclosure Alert, but the fake rows land in a production
  table. (Confirms todo 271: the Plaid mock never existed as a real integration.)

---

## Tier 5 — UI quality & consistency

- **Utility views are copy-paste duplicates** (Energy/Water/Waste/Council each
  re-implement fetch/CRUD/cards/modal) → the drift above (0/1 conversion, enum casing,
  notes control, readings wiring, card subsets). A single parameterized
  `UtilityAccountView` would eliminate all five.
- **Free-text where enums belong:** `payment_method` (energy/council), `waste_type`,
  pensions `type`, assets `category` is fine but `property_type`/`council_tax_band`
  should be selects.
- **GenericObjectView has no `textarea` or `boolean`/switch field type** → `notes`,
  `emergency_contacts`, `description` are forced into single-line inputs wherever it
  renders them.
- **Query-key inconsistency:** `useEntity` uses `['households', hhId, type, id]` while
  `queryKeys.js` uses `['household', hhId, …]` — two patterns for the same data.
- **Four category vocabularies** for transactions/recurring costs (import keywords,
  ChargesView options, BudgetView options, TransactionLedger hardcoded list) that don't
  match each other or `finance_budget_categories` names.

---

## Prioritized remediation plan

**P0 — Make broken features work (Tier 0).**

1. Add parameterized routes + catch-all in AppInner.jsx (unblocks people/pets/assets/vehicles forms).
2. Fix path mismatches: calendar `/dates`→`/calendar` (or mount `/dates`); meal-plans
   `/meal-plans`→`/meals/plan` (+ add `copy-previous`); mount `shopping_schedules`
   (+ add PUT/DELETE, fix `toggle-complete` columns).
3. Fix field-name mismatches: ChargesView `category`/`payment_day`→`category_id`/`day_of_month`;
   calendar `recurrenceend_date`→`recurrence_end_date`; add column whitelist to
   `assets_vehicles.js` POST/PUT (and remove phantom asset fields).

**P1 — Make budgets reflect real data (the explicit question).** 4. Wire the transaction pipeline: import → ledger (add create/delete UI, `account_id`)
→ BudgetView fetches transactions. 5. Fix budget projections: credit-card/pots £0 hardcodes, debt `amount=0/name='Debt'`,
project mortgages/vehicle-finance, make investments `monthly_contribution` editable. 6. Fix budget persistence: un-pay/restore path, cycle-reset on id-less tables, `actual_pay` input. 7. Add a `finance_budget_categories` management UI (insights depend on it).

**P2 — Close field-coverage gaps (Tier 2).** 8. Add missing controls per table above (investments first — 7/13; assets 4; utility
meter IDs/payment details on cards; income `is_active`; etc.). 9. Replace free-text with enums; add textarea/boolean field types to GenericObjectView.

**P3 — Data integrity & cleanup (Tier 3/4).** 10. Fix silent drops (whitelists), household-settings write path, `enabled_modules`
table, `nearest_working_day` conversion, optimistic locking. 11. Decide fate of orphaned tables (build UI/API or remove); remove dead views;
stop PlaidSandbox writing to real tables (or gate behind a flag).

**P4 — Consistency (Tier 5).** 12. Consolidate utility views into one parameterized view; unify category vocabularies
and query-key patterns.

---

## Appendix — verification notes

Highest-impact claims independently re-verified against source (not taken on trust):

- No parameterized routes / forms unreachable — AppInner.jsx:229-264 route list +
  `useParams`/`navigate` in all four views. ✅
- Calendar `/dates` vs `/calendar` mount — App.js:168 + CalendarView.jsx:194. ✅
- Meal-plans `/meal-plans` vs `/meals` mount; no `copy-previous` — App.js mount list + meals.js. ✅
- `shopping_schedules` required but not mounted — App.js:42 vs :159-184. ✅
- Asset phantom columns + whitelist-less POST — schema.js (no columns) + AssetsView.jsx:149-150 + assets_vehicles.js:64-69. ✅
- ChargesView `category`/`payment_day` vs `category_id`/`day_of_month` — ChargesView.jsx:245,271 + recurring_costs.js:74,76,92. ✅
- Debt `amount=0/name='Debt'` — finance.js:212,228 + LoansView payload. ✅
- PlaidSandbox writes random-balance account to real endpoint — PlaidSandbox.jsx:46,55. ✅
- Household settings PUT to `/details`, real PUT accepts only name+currency — HouseholdContext.jsx:50 + households.js:202-235. ✅
- Passkey snake/camel mismatch — PasskeyManager.jsx:110-116 vs auth_passkeys.js:272-277. ✅
- `nearest_working_day` conversion present in Water (:72) absent in Energy — WaterView.jsx:72 vs EnergyView.jsx. ✅

No files were modified during the audit.
