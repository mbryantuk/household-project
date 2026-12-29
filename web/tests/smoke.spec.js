import { test, expect, request as apiRequest } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOG_FILE = path.resolve(__dirname, '../playwright-smoke.log');
const BASE_URL = process.env.BASE_URL || 'http://localhost:4001';
const BASE_HOST = new URL(BASE_URL).hostname;

// Self-contained test identity. A fresh household + user is registered via the
// API in beforeAll and fully removed in afterAll, so the suite never depends on
// (or pollutes) real accounts. The `smoke_` email prefix makes the server flag
// the account/household as test data.
const SMOKE_EMAIL = `smoke_${Date.now()}@example.com`;
const SMOKE_PASSWORD = 'SmokeTest123!';
const SMOKE_HOUSEHOLD = 'Smoke Test Household';

// Helper to log console messages
const logMessage = (msg) => {
  const timestamp = new Date().toISOString();
  const text = `[${timestamp}] [${msg.type()}] ${msg.text()}\n`;
  fs.appendFileSync(LOG_FILE, text);
};

// Best-effort: read the global DB connection string so afterAll can delete the
// orphaned user row (the household-delete API leaves the user behind). The value
// is never logged. Returns null if unavailable, in which case user cleanup is
// skipped (a single orphaned test user remains — harmless).
function getDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  try {
    const envPath = path.resolve(__dirname, '../../server/.env');
    if (fs.existsSync(envPath)) {
      const m = fs.readFileSync(envPath, 'utf8').match(/^\s*DATABASE_URL\s*=\s*(.+)\s*$/m);
      if (m) return m[1].trim().replace(/^["']|["']$/g, '');
    }
  } catch {
    /* ignore — cleanup is best-effort */
  }
  return null;
}

test.describe.serial('Hearth Frontend Smoke Test', () => {
  let householdId;
  let testUser = null; // { email, password, token, userId, householdId }
  let testHousehold = null; // full household object, seeded into localStorage so
  // pages render with real household data (exercises the data path)
  let apiContext = null;
  let currentPageErrors = []; // uncaught exceptions for the current test

  test.beforeAll(async () => {
    if (fs.existsSync(LOG_FILE)) fs.unlinkSync(LOG_FILE);
    fs.writeFileSync(LOG_FILE, '=== STARTING SMOKE TEST ===\n');

    apiContext = await apiRequest.newContext({ baseURL: BASE_URL });

    // 1. Register a fresh test household + user.
    const regRes = await apiContext.post('/api/auth/register', {
      data: {
        householdName: SMOKE_HOUSEHOLD,
        email: SMOKE_EMAIL,
        password: SMOKE_PASSWORD,
        firstName: 'Smoke',
        lastName: 'Test',
        is_test: 1,
      },
    });
    if (!regRes.ok()) {
      throw new Error(`Smoke registration failed (${regRes.status()}): ${await regRes.text()}`);
    }

    // 2. Log in via the API ONCE to obtain a session token + the household id.
    //    Every page test reuses this token by injecting the hearth_auth cookie
    //    (see beforeEach) rather than re-logging-in through the UI — 17 UI logins
    //    would exhaust the server's anti-brute-force rate limit (max 20/15min per
    //    IP) and 429 the suite. The real UI login form is still exercised once by
    //    the dedicated "Login Page" test below.
    const loginRes = await apiContext.post('/api/auth/login', {
      data: { email: SMOKE_EMAIL, password: SMOKE_PASSWORD },
    });
    if (!loginRes.ok()) {
      throw new Error(`Smoke API login failed (${loginRes.status()}): ${await loginRes.text()}`);
    }
    const loginBody = await loginRes.json();
    const data = loginBody.data || loginBody;
    testUser = {
      email: SMOKE_EMAIL,
      password: SMOKE_PASSWORD,
      token: data.token,
      userId: data.user?.id,
      householdId: data.user?.defaultHouseholdId,
    };
    householdId = testUser.householdId;
    if (!householdId) {
      throw new Error('Smoke login did not return a default household id.');
    }
    // Fetch the full household object (raw Drizzle row, camelCase) so each page
    // can be seeded with it via localStorage — this makes the suite exercise the
    // real data path (views rendering household data) instead of running with a
    // null household.
    const hhRes = await apiContext.get(`/api/households/${householdId}`);
    if (hhRes.ok()) {
      const hhBody = await hhRes.json();
      testHousehold = hhBody.data || hhBody;
    }
    console.log(`Smoke test account ready: ${SMOKE_EMAIL} (household ${householdId})`);
  });

  // Inject the API-issued session cookie so each test starts authenticated
  // without a fresh UI login (avoids the auth rate limiter).
  const injectSession = async (context) => {
    await context.addCookies([
      {
        name: 'hearth_auth',
        value: testUser.token,
        domain: BASE_HOST,
        path: '/',
        expires: -1,
        httpOnly: true,
        secure: false,
        sameSite: 'Lax',
      },
    ]);
    // Seed localStorage 'household' before any page script runs, so App.jsx's
    // initialHousehold is populated and views render with real household data.
    if (testHousehold) {
      await context.addInitScript((hh) => {
        try {
          localStorage.setItem('household', JSON.stringify(hh));
        } catch {
          /* ignore */
        }
      }, testHousehold);
    }
  };

  // Confirm the injected session is valid and the household dashboard renders,
  // handling the (unlikely) household-selector redirect. Returns the household id.
  const establishSession = async (page) => {
    await page.goto(`/household/${householdId}/dashboard`, { waitUntil: 'domcontentloaded' });

    // If the app bounced us to the household selector, open the household.
    if (page.url().includes('select-household')) {
      await page.waitForSelector('button:has-text("Open")', { timeout: 15000 });
      await page.click('button:has-text("Open")').first();
      await page.waitForURL(/.*(dashboard|onboarding)/, { timeout: 20000 });
    }

    await page.waitForFunction(
      () =>
        !!document.querySelector('[data-testid="dashboard-view"]') ||
        document.body.innerText.includes('Good'),
      { timeout: 30000 }
    );
    return householdId;
  };

  test.beforeEach(async ({ page, context }) => {
    currentPageErrors = [];
    page.on('console', logMessage);
    page.on('pageerror', (err) => {
      currentPageErrors.push(err.message);
      const timestamp = new Date().toISOString();
      fs.appendFileSync(LOG_FILE, `[${timestamp}] [PAGE ERROR] ${err.message}\n${err.stack}\n`);
    });

    await injectSession(context);
    const id = await establishSession(page);
    if (id) {
      householdId = id;
    } else {
      throw new Error('Failed to establish an authenticated session.');
    }
  });

  // Fail any test that produced an uncaught exception (a real crash). Console
  // warnings/errors stay log-only; only uncaught page errors are fatal.
  test.afterEach(async () => {
    expect(currentPageErrors, `Uncaught page error(s): ${currentPageErrors.join(' | ')}`).toEqual(
      []
    );
  });

  const getBaseUrl = () => `/household/${householdId}`;

  // Exercises the real UI login form end-to-end (the only test that submits
  // credentials through the browser). Runs first so it uses the initial
  // rate-limit budget; clears the injected cookie so the form is reachable.
  test('Login Page', async ({ page, context }) => {
    await context.clearCookies();
    await page.goto('/login', { waitUntil: 'networkidle' });

    const emailInput = page.getByPlaceholder('Email');
    await expect(emailInput).toBeVisible({ timeout: 15000 });
    await emailInput.fill(testUser.email);
    await page.getByPlaceholder('Password').fill(testUser.password);
    await page.getByRole('button', { name: 'Login', exact: true }).click();

    await page.waitForURL(/.*(select-household|dashboard|onboarding)/, { timeout: 30000 });
    const cookies = await context.cookies();
    expect(cookies.find((c) => c.name === 'hearth_auth')).toBeTruthy();
  });

  test('Dashboard Page', async ({ page }) => {
    await page.goto(`${getBaseUrl()}/dashboard`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('dashboard-view')).toBeVisible({ timeout: 20000 });
  });

  test('Calendar Page', async ({ page }) => {
    await page.goto(`${getBaseUrl()}/calendar`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('calendar-view')).toBeVisible({ timeout: 20000 });
  });

  test('People Page', async ({ page }) => {
    await page.goto(`${getBaseUrl()}/people`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('people-heading')).toBeVisible({ timeout: 20000 });
  });

  test('Pets Page', async ({ page }) => {
    await page.goto(`${getBaseUrl()}/pets`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('pets-heading')).toBeVisible({ timeout: 20000 });
  });

  // Regression for the member-detail 404 bug: the pet detail page (GenericObjectView)
  // loads an existing entity via GET /members/:id, which did not exist — the page
  // rendered "Failed to load pet." instead of the pet. Create a pet via the API,
  // open its detail page, and assert it renders rather than erroring.
  test('Pet detail view loads', async ({ page }) => {
    const res = await apiContext.post(`/api/households/${householdId}/members`, {
      headers: { Authorization: `Bearer ${testUser.token}` },
      data: { type: 'pet', name: 'Detail Pet', species: 'Dog', breed: 'Corgi' },
    });
    expect(res.ok()).toBeTruthy();
    const petId = (await res.json()).data.id;

    await page.goto(`${getBaseUrl()}/pets/${petId}`, { waitUntil: 'networkidle' });
    // After networkidle the entity fetch has settled, so the error state must be
    // absent and the detail view must be rendered.
    await expect(page.getByText(/Failed to load/i)).toHaveCount(0);
    await expect(page.getByTestId('generic-object-view')).toBeVisible({ timeout: 20000 });
  });

  test('Vehicles Page', async ({ page }) => {
    await page.goto(`${getBaseUrl()}/vehicles`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('vehicles-heading')).toBeVisible({ timeout: 20000 });
  });

  // Regression for the Assets page render crash: POST /assets only requires >=1
  // writable field, and both `name` and `category` are nullable columns, so a row
  // with a NULL category is storable. AssetsView.jsx's filter calls
  // a.name.toLowerCase() / a.category.toLowerCase() unguarded (only `location` is
  // guarded), so a single such row crashed the whole page with a TypeError on
  // render. Create a category-less asset via the API, open the Assets page, and
  // assert it renders and lists the asset.
  test('Assets Page renders with a category-less asset', async ({ page }) => {
    const res = await apiContext.post(`/api/households/${householdId}/assets`, {
      headers: { Authorization: `Bearer ${testUser.token}` },
      data: { name: 'Category-less Asset', location: 'Garage' },
    });
    expect(res.ok()).toBeTruthy();

    await page.goto(`${getBaseUrl()}/house/assets`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('assets-view')).toBeVisible({ timeout: 20000 });
    // With an EMPTY query the name check short-circuits to true (every string
    // includes ''), so the null category is never touched — the asset still lists.
    await expect(page.getByText('Category-less Asset', { exact: true }).first()).toBeVisible({
      timeout: 10000,
    });
    // Type a query that does NOT match the asset's name: the filter falls through
    // to a.category.toLowerCase() — NULL for this asset — which crashed the page
    // (unguarded, unlike `location`). This is what actually triggers the bug.
    await page.getByPlaceholder('Search assets...').fill('zzz-no-match');
    await expect(page.getByTestId('assets-view')).toBeVisible({ timeout: 10000 });
  });

  test('Meals Page', async ({ page }) => {
    await page.goto(`${getBaseUrl()}/meals`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('meals-heading')).toBeVisible({ timeout: 20000 });
  });

  test('Groceries Page', async ({ page }) => {
    await page.goto(`${getBaseUrl()}/shopping`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('shopping-heading')).toBeVisible({ timeout: 20000 });
  });

  // Regression for the shopping-schedules render crash: GET /shopping-list/
  // schedules returned `items` as a raw JSON string while ShoppingSchedules.jsx
  // calls s.items.reduce(...) in its render path (totals useMemo + the schedule
  // card map), so the page crashed with an uncaught TypeError whenever ANY
  // schedule existed. The Groceries Page test above only passes because the
  // household has no schedules yet. Create one via the API, open the shopping
  // page, and assert it renders and lists the schedule (items parsed to array).
  test('Shopping schedules render without crashing', async ({ page }) => {
    const res = await apiContext.post(`/api/households/${householdId}/shopping-list/schedules`, {
      headers: { Authorization: `Bearer ${testUser.token}` },
      data: {
        name: 'Weekly Shop',
        items: [{ name: 'milk', quantity: 2, estimated_cost: 1.5 }],
        frequency: 'weekly',
        day_of_week: 1,
      },
    });
    expect(res.ok()).toBeTruthy();

    await page.goto(`${getBaseUrl()}/shopping`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('shopping-heading')).toBeVisible({ timeout: 20000 });
    // The created schedule must be listed — proves items parsed to an array and
    // the card (which calls s.items.reduce) rendered. Old code crashed here.
    // exact:true avoids substring-matching the page subtitle ("...weekly shopping...").
    await expect(page.getByText('Weekly Shop', { exact: true })).toBeVisible({ timeout: 10000 });
  });

  test('Chores Page', async ({ page }) => {
    await page.goto(`${getBaseUrl()}/chores`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('chores-heading')).toBeVisible({ timeout: 20000 });
  });

  // Full mutation data path: create -> verify -> edit -> verify -> delete ->
  // verify. The navigation tests above only read; this exercises the write
  // endpoints (POST/PUT/DELETE) and the list re-render. A unique name keeps it
  // targeting only its own row. The test household is deleted in afterAll, so
  // no data is left behind.
  test('Chores CRUD (create, edit, delete)', async ({ page }) => {
    await page.goto(`${getBaseUrl()}/chores`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('chores-heading')).toBeVisible({ timeout: 20000 });

    const choreName = `E2E Chore ${Date.now()}`;
    const editedName = `${choreName} edited`;

    // --- CREATE ---
    await page.getByRole('button', { name: 'Add Chore' }).click();
    const nameInput = page.locator('input[name="name"]');
    await expect(nameInput).toBeVisible({ timeout: 10000 });
    await nameInput.fill(choreName);
    await page.getByRole('button', { name: 'Create Task' }).click();
    // Modal closes and the list refetches; the new chore should appear as a row.
    await expect(page.locator('tr', { hasText: choreName })).toBeVisible({ timeout: 15000 });

    // --- EDIT ---
    await page.locator('tr', { hasText: choreName }).getByLabel('Edit Chore').click();
    await expect(nameInput).toBeVisible({ timeout: 10000 });
    await nameInput.fill(editedName);
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.locator('tr', { hasText: editedName })).toBeVisible({ timeout: 15000 });

    // --- DELETE ---
    await page.locator('tr', { hasText: editedName }).getByLabel('Delete Chore').click();
    await page.getByRole('button', { name: 'Proceed' }).click();
    await expect(page.locator('tr', { hasText: editedName })).toBeHidden({ timeout: 15000 });
  });

  test('Finance Page', async ({ page }) => {
    await page.goto(`${getBaseUrl()}/finance`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('finance-view')).toBeVisible({ timeout: 20000 });
  });

  test('House Overview', async ({ page }) => {
    await page.goto(`${getBaseUrl()}/house`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('house-view')).toBeVisible({ timeout: 20000 });
  });

  test('User Profile', async ({ page }) => {
    await page.goto(`${getBaseUrl()}/profile`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('profile-view')).toBeVisible();
  });

  test('Settings Page', async ({ page }) => {
    await page.goto(`${getBaseUrl()}/settings?tab=0`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('settings-view')).toBeVisible();
  });

  test('Utility: Energy Page', async ({ page }) => {
    await page.goto(`${getBaseUrl()}/house/energy`, { waitUntil: 'networkidle' });
    await expect(page.getByText('Energy Accounts')).toBeVisible();
  });

  test('Utility: Water Page', async ({ page }) => {
    await page.goto(`${getBaseUrl()}/house/water`, { waitUntil: 'networkidle' });
    await expect(page.getByText('Water Supply')).toBeVisible();
  });

  test('Utility: Waste Page', async ({ page }) => {
    await page.goto(`${getBaseUrl()}/house/waste`, { waitUntil: 'networkidle' });
    await expect(page.getByText('Waste & Recycling')).toBeVisible();
  });

  test('Utility: Council Page', async ({ page }) => {
    await page.goto(`${getBaseUrl()}/house/council`, { waitUntil: 'networkidle' });
    await expect(page.getByText('Council Tax')).toBeVisible();
  });

  test.afterAll(async () => {
    // 1. Delete the test household via the API (also removes its SQLite file and
    //    membership links).
    if (apiContext && testUser?.householdId && testUser?.token) {
      try {
        const res = await apiContext.delete(`/api/households/${testUser.householdId}`, {
          headers: { Authorization: `Bearer ${testUser.token}` },
        });
        console.log(`Household cleanup: HTTP ${res.status()}`);
      } catch (e) {
        console.warn('Household cleanup failed:', e.message);
      }
    }

    // 2. Best-effort: delete the orphaned user row. All user-owned tables
    //    (profiles, sessions, memberships) cascade on user_id, so one delete is
    //    enough. Skipped silently if the DB connection string is unavailable.
    const dbUrl = getDatabaseUrl();
    if (dbUrl && testUser?.userId) {
      try {
        const pg = (await import('pg')).default;
        const pool = new pg.Pool({ connectionString: dbUrl, connectionTimeoutMillis: 5000 });
        await pool.query('DELETE FROM users WHERE id = $1', [testUser.userId]);
        await pool.end();
        console.log(`User cleanup: deleted user ${testUser.userId}`);
      } catch (e) {
        console.warn('User cleanup skipped:', e.message);
      }
    }

    if (apiContext) await apiContext.dispose();
    fs.appendFileSync(LOG_FILE, '=== SMOKE TEST COMPLETED ===\n');
  });
});
