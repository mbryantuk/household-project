# Application Surfaces

Definitive inventory of all user-facing surfaces in the Hearthstone/Totem app.

## Pre-Authentication Pages

- `/login` — Login page (email/password + passkey) — `pages/Login.jsx`
- `/register` — Registration page (household + user creation) — `pages/Register.jsx`
- `/forgot-password` — Password reset request — `pages/ForgotPassword.jsx`
- `/reset-password` — Password reset with token — `pages/ResetPassword.jsx`
- `/guest/:token` — Guest portal (WiFi, emergency contacts, house rules) — `pages/GuestPortal.jsx`

## Post-Authentication Pages

### Household Selection

- `/select-household` — Household selector (grid of household cards + create new) — `pages/HouseholdSelector.jsx`

### Popout Windows (UtilityBar)

Opened via `window.open()` from UtilityBar buttons (UtilityBar.jsx:159), 450×600px windows.

- `/calculator` — Calculator popout (FloatingCalculator.jsx in isPopout mode)
- `/note-window` — Post-it note popout (PostItNote.jsx)
- `/savings-window` — Savings tracker popout (FloatingSavings.jsx)
- `/investments-window` — Investments tracker popout (FloatingInvestments.jsx)
- `/pensions-window` — Pensions tracker popout (FloatingPensions.jsx)
- `/calendar-window` — Calendar popout (FloatingCalendar.jsx)

**Note**: PopoutWindows.jsx wraps each in PopoutFrame (fills window, no drag). UtilityBar.jsx:213,276,295,314,414 define the popout buttons.

## Household Routes (`/household/:id/*`)

All routes below are nested under `/household/:id/` and rendered inside `HouseholdLayout`.

### Core Views

- `dashboard` — Home dashboard (react-grid-layout with widgets) — `features/HomeView.jsx`
- `calendar` — Calendar view (events, chores, meals) — `features/CalendarView.jsx`
- `people` — People/Members list — `features/PeopleView.jsx`
- `people/:personId` — Individual person detail — `features/PeopleView.jsx`
- `pets` — Pets list — `features/PetsView.jsx`
- `pets/:petId` — Individual pet detail — `features/PetsView.jsx`
- `vehicles` — Vehicles list — `features/VehiclesView.jsx`
- `vehicles/:vehicleId` — Individual vehicle detail — `features/VehiclesView.jsx`
- `profile` — User profile view — `features/ProfileView.jsx`
- `meals` — Meal planner — `features/MealPlannerView.jsx`
- `shopping` — Shopping list — `features/ShoppingListView.jsx`
- `chores` — Chores management — `features/ChoresView.jsx`
- `finance` — Finance hub (see Finance sub-views below) — `features/FinanceView.jsx`
- `onboarding` — Onboarding wizard (5-step xstate machine):
  - Step 1: **Household** (welcome state) — household overview, confirm details
  - Step 2: **Residents** (householdSetup state) — add people/family members via modal
  - Step 3: **Vehicles** (memberSync state) — add vehicles via modal (make/model/year)
  - Step 4: **Assets** (financeImport state) — add assets/inventory via modal
  - Step 5: **Finish** (complete state) — "You're all set!" + Go to Dashboard button

  **Note**: OnboardingWizard.jsx:46 defines stepConfig; uses xstate for state management. Add-modals post FormData to `/households/:id/{members,vehicles,assets}`.

- `settings` — Settings hub (see Settings sub-views below) — `features/SettingsView.jsx`

### House Section (`house/*`)

- `house` — House overview (default) — `features/HouseView.jsx`
- `house/assets` — Assets & inventory list — `features/AssetsView.jsx`
- `house/assets/:assetId` — Individual asset detail — `features/AssetsView.jsx`
- `house/details` — Household details (address, config) — `features/HouseholdDetailsView.jsx`
- `house/energy` — Energy monitoring — `features/EnergyView.jsx`
- `house/water` — Water monitoring — `features/WaterView.jsx`
- `house/waste` — Waste management — `features/WasteView.jsx`
- `house/council` — Council/tax information — `features/CouncilView.jsx`
- `house/security` — Security audit log — `features/SecurityAuditView.jsx`
- `house/notifications` — Notification history — `features/NotificationHistoryView.jsx`

### Finance Sub-Views (`finance/*`)

Finance is a tab-based view with financial profile selector, controlled by `?tab=KEY&financial_profile_id=ID` query params.

**Default view** (no `?tab` param):

- `finance` — **Finance Overview** (dashboard with wealth projection chart, anomalies, quick stats)

**Tab views** (via `?tab=KEY`; keys are the exact strings in FinanceView.jsx renderContent, line ~456):

- `finance?tab=budget` — **Budget** (BudgetView.jsx: budget categories, allocations)
- `finance?tab=ledger` — **Transaction Ledger** (TransactionLedger.jsx: full transaction history, filters)
- `finance?tab=charges` — **Recurring Charges** (ChargesView.jsx: subscription tracking, bills)
- `finance?tab=income` — **Income** (IncomeView.jsx: income sources, amounts, frequency)
- `finance?tab=banking` — **Banking** (BankingView.jsx: connected accounts, Plaid integration)
- `finance?tab=savings` — **Savings** (SavingsView.jsx: savings accounts, balances)
- `finance?tab=invest` — **Investments** (InvestmentsView.jsx: investment accounts, holdings)
- `finance?tab=pensions` — **Pensions** (PensionsView.jsx: pension accounts, contributions)
- `finance?tab=credit` — **Credit Cards** (CreditCardsView.jsx: card accounts, balances, payments)
- `finance?tab=loans` — **Loans** (LoansView.jsx: loan tracking, payoffs)
- `finance?tab=mortgage` — **Mortgages** (MortgagesView.jsx: mortgage accounts, schedules)
- `finance?tab=car` — **Vehicle Finance** (VehicleFinanceView.jsx: car loans, leases)
- `finance?tab=goals` — **Savings Goals** (SavingsGoalsView.jsx: goal tracking, progress)
- `finance?tab=plaid` — **Plaid Sandbox** (PlaidSandbox.jsx: test environment for Plaid integration)

**Note**: Tabs require `financial_profile_id` — an effect (FinanceView.jsx:169-175) auto-appends the default profile when missing; with zero profiles the tab renders null (blank). Financial profile selector (FinancialProfileSelector.jsx) appears in the header when profiles exist.

### Settings Sub-Views (`settings/*`)

Settings ("Control Center") is a tab-based view (vertical tab list on desktop, stacked on mobile), controlled by `?tab=N` query param. Tab order = TabList order = TabPanel value order (SettingsView.jsx:111-242).

- `settings?tab=0` — **Profile** (ProfileSettings.jsx: name, email, avatar, emoji picker)
- `settings?tab=1` — **Security** (SecuritySettings.jsx: password, MFA setup/verify, active sessions)
- `settings?tab=2` — **Engagement** (ActivityAnalytics.jsx: usage charts, engagement metrics)
- `settings?tab=3` — **Appearance** (ThemeSettings.jsx: light/dark/system, custom theme preview)
- `settings?tab=4` — **API & Webhooks** (DeveloperSettings.jsx: API keys, webhooks, debug tools)
- `settings?tab=5` — **Admin Tools** (AdminSettings.jsx: user management, roles — **system-admin only**, tab gated by `systemRole === 'admin'` at SettingsView.jsx:44, but direct `?tab=5` visit still mounts the panel — security note: should redirect non-admins)

**Note**: Household settings live under `house/details` (HouseholdDetailsView.jsx), not in Settings. FinanceSchemaEditor is mounted inside `house/details` (HouseholdDetailsView.jsx:418), not a settings tab.

## Global Modals & Overlays

### App-Level Modals

- **Confirm dialog** — Destructive action confirmation (delete household, etc)
- **Idle warning** — Session expiry warning (60 min idle)
- **Lock screen** — App lock overlay (when locked)
- **Offline overlay** — Network offline indicator

### Feature Modals (examples, not exhaustive)

- Add/Edit person modal (name, type, relationships)
- Add/Edit vehicle modal (make, model, year, etc)
- Add/Edit asset modal (name, category, value)
- Add/Edit chore modal (task, assignee, schedule)
- Add/Edit event modal (calendar event details)
- Add/Edit transaction modal (finance transaction)
- Emoji picker (avatar selection)
- Import wizards (CSV/Plaid mapping)

## Floating Windows (UtilityBar widgets)

These appear as floating panels in the main app (not popout windows). Each has both inline and popout modes.

- **FloatingCalculator** (`components/FloatingCalculator.jsx`) — Quick calculator with history
- **FloatingCalendar** (`components/FloatingCalendar.jsx`) — Mini calendar with event display
- **FloatingSavings** (`components/FloatingSavings.jsx`) — Savings account tracker
- **FloatingInvestments** (`components/FloatingInvestments.jsx`) — Investment portfolio tracker
- **FloatingPensions** (`components/FloatingPensions.jsx`) — Pension account tracker
- **PostItNote** (`components/PostItNote.jsx`) — Sticky note widget (persisted to user profile)

**Note**: These are toggled from UtilityBar and render as floating panels with drag/resize. Each accepts `isPopout` prop to fill the popout window instead of floating.

## Component Surfaces (reusable across views)

### Object Views

- **GenericObjectView** — Generic detail view for entities (people, pets, vehicles, assets)
- **DashboardWidget** — Dashboard widget container (draggable/resizable)

### Data Display

- **DataGrid** (MUI X) — Tabular data display (transactions, history, etc)
- **Charts** — Energy/water/finance visualizations

### Input Components

- **BarcodeScanner** — Shopping list barcode input
- **ReceiptImporter** — Receipt photo → item extraction
- **FinancialProfileSelector** — Finance profile picker

## Test Coverage Status

### ✅ Covered by mobile tests

- `/register` — Registration flow (preauth_mobile_layout.spec.js)
- `/login` — Login flow (preauth_mobile_layout.spec.js)
- `/forgot-password` — Password reset (preauth_mobile_layout.spec.js)
- `/household/:id/onboarding` — Onboarding wizard (mobile_onboarding_flow.spec.js)
- `/household/:id/dashboard` — Dashboard (mobile_onboarding_flow.spec.js)

### ⚠️ Partially covered

- `/select-household` — Household selector (mobile_new_household_audit.spec.js, but not mobile-viewport-specific)

### ❌ Not yet covered (priority order for mobile testing)

**High-traffic core views**:

- `household/:id/calendar` — Calendar view
- `household/:id/people` — People/Members list
- `household/:id/chores` — Chores management
- `household/:id/shopping` — Shopping list
- `household/:id/finance` — Finance hub + all sub-views
- `household/:id/settings` — Settings + all sub-views

**Secondary views**:

- `household/:id/pets` — Pets list
- `household/:id/vehicles` — Vehicles list
- `household/:id/meals` — Meal planner
- `household/:id/profile` — User profile
- `household/:id/house/*` — House section (assets, energy, water, waste, council, security, notifications)

**Popout/floating windows**:

- All 6 popout routes (calculator, note, savings, investments, pensions, calendar)
- All 6 floating widgets (same components, inline mode)

**Edge cases**:

- `/guest/:token` — Guest portal
- Global modals (confirm, idle warning, lock screen)
- Error boundaries, offline overlay

---

## Orphaned Surfaces (dead code — exist but unreachable from the UI)

- `features/finance/AgreementsView.jsx` — imported nowhere (was intended as a finance tab; not in renderContent)
- `features/finance/components/ImportMappingWizard.jsx` — imported nowhere (CSV/Plaid import wizard, unreachable)
- `features/settings/HouseholdSettings.jsx` — imported nowhere (household editing lives in HouseView/HouseholdDetailsView instead)

These render nothing in the running app; they are candidates for deletion or re-wiring (user decision).

## Known Issues & Notes

### Security

- **SettingsView.jsx:44** — Admin tab gated on system role, but direct `?tab=4` visit still mounts AdminSettings panel (should redirect non-admins)
- **SecuritySettings.jsx:26,42-43** — Dead code: unused `useColorScheme` import + `mode`/`isDark` variables (cleanup candidate)

### Layout

- **HomeView.jsx:349-361** — react-grid-layout `ResponsiveGridLayout` with breakpoints `{lg:1200, md:996, sm:768, xs:480, xxs:0}`, cols `{lg:12, md:10, sm:6, xs:4, xxs:2}`. WidthProvider measures async; grid briefly renders at stale width on first mount (settles within ~2s).
- **Popout windows** — FloatingSavings/Investments/Pensions lack internal scroll (Calendar/Calculator/PostItNote have it). 450×600px windows with `overflow: hidden` on PopoutFrame.

### Mobile-Specific

- **App.jsx:134-141** — Global scroll lock: `html, body, #root` all `height: 100dvh, overflow: hidden`. Pre-auth full-page routes must be their own scroll containers (safe-centering pattern: `height: 100dvh, overflowY: auto, display: flex` + child `margin: auto`).
- **Register.jsx** — Fixed P0: API_URL was bare `/auth/register` (404), now `${origin}/api/auth/register`. Name row stacks on xs breakpoint to prevent horizontal overflow.

---

**Last updated**: 2026-12-29  
**Total surfaces**: ~50 distinct routes + ~20 modal/widget surfaces  
**Mobile test coverage**: 5 routes (10%)
