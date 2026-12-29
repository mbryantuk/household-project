import { test, expect, devices, request as apiRequest } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.BASE_URL || 'http://localhost:4001';
const SHOT_DIR = path.resolve(__dirname, '../test-results/mobonb');

// Mobile-centric onboarding journey. The household audit (mobile_new_household_
// audit.spec.js) registers via API and only sweeps static views; this spec walks
// the REAL new-user path on a phone viewport:
//   register through the UI → log in → visit /household/:id/onboarding →
//   step the 5-step wizard (Household, Residents, Vehicles, Assets, Finish),
//   adding a person / vehicle / asset through the mobile add-modals, exercising
//   Back once, and finishing to the dashboard.
// Every step is swept for the mobile oddity classes this session has been
// fixing: elements past the right viewport edge (the "last name off the page"
// class), error boundaries, near-blank content, console/page errors.
// TDD: asserts the CORRECT behavior — fails wherever the flow is broken.

const STAMP = Date.now();
const TEST_EMAIL = `onb_${STAMP}@example.com`;
const TEST_PASSWORD = 'Onboard123!';
const TEST_HOUSEHOLD = `OnbHouse${STAMP}`;
const MEMBER_NAME = 'Test Child';
const VEHICLE_MAKE = 'Tesla';
const VEHICLE_MODEL = 'Model 3';
const ASSET_NAME = 'Living Room TV';

function attachErrorCapture(page) {
  const consoleErrors = [];
  const pageErrors = [];
  const onConsole = (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  };
  const onPageError = (err) => pageErrors.push(err.message);
  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  return {
    consoleErrors,
    pageErrors,
    detach() {
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
    },
    unexpected() {
      return consoleErrors.filter((t) => !/Failed to load resource/i.test(t));
    },
  };
}

// Sweep the current page for the mobile oddity classes. Per-element right-edge
// check (not just document scrollWidth): the app shell has internal scroll
// containers, so document-level checks can miss elements pushed past the edge.
async function sweepForOddities(page, label, oddities) {
  const diag = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const culprits = [];
    document.querySelectorAll('body *').forEach((el) => {
      const r = el.getBoundingClientRect();
      // Only PARTIALLY visible elements count: fully off-screen ones (left >=
      // vw) are off-canvas by design (the mobile nav drawer sits closed at
      // left=vw). Partially visible + past the right edge = the "last name off
      // the page" clipping class.
      if (r.width > 0 && r.height > 0 && r.left < vw && r.right > vw + 2) {
        culprits.push({
          tag: el.tagName,
          name: el.getAttribute('name') || '',
          cls: String(el.className).slice(0, 40) || '',
          left: Math.round(r.left),
          right: Math.round(r.right),
          vw,
        });
      }
    });
    const bodyText = document.body.innerText || '';
    return {
      culprits: culprits.slice(0, 5),
      errorBoundary: /Something went wrong|Reload Application/i.test(bodyText),
      textLength: bodyText.trim().length,
    };
  });
  if (diag.culprits.length)
    oddities.push(`${label}: elements past right edge ${JSON.stringify(diag.culprits)}`);
  if (diag.errorBoundary) oddities.push(`${label}: ERROR BOUNDARY SHOWN`);
  if (diag.textLength < 30) oddities.push(`${label}: near-blank (textLength ${diag.textLength})`);
  console.log(`[onb ${label}] textLength ${diag.textLength}, culprits ${diag.culprits.length}`);
}

// react-grid-layout's WidthProvider measures the container asynchronously, and
// the grid animates items into place on mount AND on data-driven reflows. A
// one-shot "fits viewport" check can pass mid-animation (or between animation
// phases), so the sweep then catches a later reflow in flight. The correct
// "settled" definition is STABILITY: item rects identical across two samples
// ~400ms apart, and all fitting the viewport. Poll from Node until stable; if
// it never stabilizes (real overflow bug), fall through and let the sweep flag
// it. No-op on non-grid pages (household selector: zero items → stable at once).
async function waitForGridSettle(page) {
  const snap = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.react-grid-item')]
        .map((el) => {
          const r = el.getBoundingClientRect();
          return `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`;
        })
        .join('|')
    );
  const fits = () =>
    page.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      return [...document.querySelectorAll('.react-grid-item')].every(
        (el) => el.getBoundingClientRect().right <= vw + 2
      );
    });
  const deadline = Date.now() + 10000;
  let prev = await snap();
  while (Date.now() < deadline) {
    await page.waitForTimeout(400);
    const cur = await snap();
    if (cur === prev && (await fits())) return; // stable and within viewport
    prev = cur;
  }
  // Timed out — leave it for the sweep to report.
}

test.describe('Mobile onboarding journey', () => {
  test.afterAll(async () => {
    // Clean up the test household (same pattern as the household audit).
    try {
      const api = await apiRequest.newContext({ baseURL: BASE_URL });
      const loginRes = await api.post('/api/auth/login', {
        data: { email: TEST_EMAIL, password: TEST_PASSWORD },
      });
      if (loginRes.ok()) {
        const loginData = await loginRes.json();
        const householdId = loginData.data?.household?.id;
        if (householdId) {
          await api.delete(`/api/households/${householdId}`, {
            headers: { Authorization: `Bearer ${loginData.data.token}` },
          });
        }
      }
      await api.dispose();
    } catch {
      /* best-effort cleanup */
    }
  });

  test('register → login → 5-step wizard → dashboard, all on mobile', async ({ browser }) => {
    test.setTimeout(240000);
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    const context = await browser.newContext({ ...devices['iPhone 13'] });
    const page = await context.newPage();
    const cap = attachErrorCapture(page);
    const oddities = [];

    // 1. Register through the UI on mobile — the real new-user path.
    await page.goto(`${BASE_URL}/register`, { waitUntil: 'networkidle' });
    await page.locator('input[name="firstName"]').fill('Onba');
    await page.locator('input[name="lastName"]').fill('rd');
    await page.locator('input[name="email"]').fill(TEST_EMAIL);
    await page.locator('input[name="householdName"]').fill(TEST_HOUSEHOLD);
    await page.locator('input[name="password"]').fill(TEST_PASSWORD);
    await page.locator('input[name="confirmPassword"]').fill(TEST_PASSWORD);
    await page.screenshot({ path: path.join(SHOT_DIR, '01-register.png') });
    await page.getByRole('button', { name: 'Register' }).click();

    // 2. Registration success routes to /login.
    await page.waitForURL('**/login', { timeout: 20000 });
    await page.waitForTimeout(500);
    await sweepForOddities(page, 'after-register', oddities);

    // 3. Log in via the UI on mobile.
    await page.getByPlaceholder('Email').fill(TEST_EMAIL);
    await page.getByPlaceholder('Password').fill(TEST_PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL(`**/household/**`, { timeout: 20000 });
    const householdId = new URL(page.url()).pathname.split('/')[2];
    expect(householdId, 'household id in URL after login').toBeTruthy();
    await waitForGridSettle(page);
    await sweepForOddities(page, 'post-login-landing', oddities);

    // 4. Visit the onboarding wizard.
    await page.goto(`${BASE_URL}/household/${householdId}/onboarding`, {
      waitUntil: 'domcontentloaded',
    });
    await page.waitForSelector('[data-testid="onboarding-view"]', { timeout: 20000 });
    await page.waitForTimeout(800);
    await expect(page.getByRole('heading', { name: /Welcome to/ })).toBeVisible();
    await sweepForOddities(page, 'wizard-welcome', oddities);
    await page.screenshot({ path: path.join(SHOT_DIR, '02-welcome.png') });

    // 5. Step 2 — Residents: add a person through the mobile modal.
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByText('Residents & Family')).toBeVisible();
    await page.getByRole('button', { name: 'Add Person' }).click();
    await page.locator('input[name="name"]').fill(MEMBER_NAME);
    // Exercise the Type select (Joy popover listbox) on mobile.
    await page.getByRole('combobox').click();
    await page.getByRole('option', { name: 'Child' }).click();
    await page.screenshot({ path: path.join(SHOT_DIR, '03-add-person-modal.png') });
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(MEMBER_NAME)).toBeVisible({ timeout: 10000 });
    await sweepForOddities(page, 'wizard-residents', oddities);
    await page.screenshot({ path: path.join(SHOT_DIR, '04-residents.png') });

    // 6. Step 3 — Vehicles: add a vehicle, then exercise Back → Residents.
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByText('Garage & Fleet')).toBeVisible();
    await page.getByRole('button', { name: 'Add Vehicle' }).click();
    await page.locator('input[name="make"]').fill(VEHICLE_MAKE);
    await page.locator('input[name="model"]').fill(VEHICLE_MODEL);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(`${VEHICLE_MAKE} ${VEHICLE_MODEL}`)).toBeVisible({
      timeout: 10000,
    });
    await sweepForOddities(page, 'wizard-vehicles', oddities);
    await page.screenshot({ path: path.join(SHOT_DIR, '05-vehicles.png') });

    // Scope to the wizard: the app shell also has a "Go back" nav button, and
    // getByRole name matching is substring-based by default.
    await page
      .getByTestId('onboarding-view')
      .getByRole('button', { name: 'Back', exact: true })
      .click();
    await expect(page.getByText('Residents & Family')).toBeVisible();
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByText('Garage & Fleet')).toBeVisible();

    // 7. Step 4 — Assets: add an asset.
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByText('Assets & Inventory')).toBeVisible();
    await page.getByRole('button', { name: 'Add Asset' }).click();
    await page.locator('input[name="name"]').fill(ASSET_NAME);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(ASSET_NAME)).toBeVisible({ timeout: 10000 });
    await sweepForOddities(page, 'wizard-assets', oddities);
    await page.screenshot({ path: path.join(SHOT_DIR, '06-assets.png') });

    // 8. Step 5 — Finish: complete and land on the dashboard.
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByText("You're all set!")).toBeVisible();
    await sweepForOddities(page, 'wizard-complete', oddities);
    await page.screenshot({ path: path.join(SHOT_DIR, '07-complete.png') });

    await page.getByRole('button', { name: 'Go to Dashboard' }).click();
    await page.waitForURL(`**/household/${householdId}/dashboard`, { timeout: 20000 });
    await waitForGridSettle(page);
    await sweepForOddities(page, 'dashboard-after-onboarding', oddities);
    await page.screenshot({ path: path.join(SHOT_DIR, '08-dashboard.png') });

    cap.detach();
    const unexpected = cap.unexpected();
    if (unexpected.length) oddities.push(`CONSOLE ERRORS: ${unexpected.join(' | ')}`);
    if (cap.pageErrors.length) oddities.push(`PAGE ERRORS: ${cap.pageErrors.join(' | ')}`);

    fs.writeFileSync(path.join(SHOT_DIR, 'SUMMARY.json'), JSON.stringify({ oddities }, null, 2));
    if (oddities.length) {
      console.log(`\n[ODDITY] mobile onboarding: ${oddities.length} found`);
      oddities.forEach((o) => console.log(`  - ${o}`));
    } else {
      console.log('\n[OK] mobile onboarding journey: clean end to end');
    }
    expect(oddities).toEqual([]);
    await context.close();
  });
});
