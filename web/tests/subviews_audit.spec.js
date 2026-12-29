import { test, request as apiRequest } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.BASE_URL || 'http://localhost:4001';
const TEST_EMAIL = `subview_${Date.now()}@example.com`;
const TEST_PASSWORD = 'SubView123!';
const TEST_HOUSEHOLD = 'Sub View House';
const SHOT_DIR = path.resolve(__dirname, '../test-results/subviews-audit');

// Sub-views driven by the ?tab= URL param that a plain page audit never reaches:
// meals has a 'library' tab (MealPlannerView.jsx:228) and settings has numeric
// tab panels 0-5 (SettingsView.jsx:36,215-230). Visit each explicitly.
const SUBVIEWS = [
  'meals?tab=library',
  'settings?tab=0',
  'settings?tab=1',
  'settings?tab=2',
  'settings?tab=3',
  'settings?tab=4',
  'settings?tab=5',
];

test.describe('Tab-Driven Sub-Views', () => {
  let householdId;
  let testUser = null;

  test.beforeAll(async () => {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    const api = await apiRequest.newContext({ baseURL: BASE_URL });
    await api.post('/api/auth/register', {
      data: {
        householdName: TEST_HOUSEHOLD,
        email: TEST_EMAIL,
        password: TEST_PASSWORD,
        is_test: 1,
      },
    });
    const loginRes = await api.post('/api/auth/login', {
      data: { email: TEST_EMAIL, password: TEST_PASSWORD },
    });
    const loginData = await loginRes.json();
    householdId = loginData.data.household.id;
    testUser = {
      email: TEST_EMAIL,
      password: TEST_PASSWORD,
      token: loginData.data.token,
      householdId,
    };
    await api.dispose();
  });

  test.afterAll(async () => {
    if (householdId && testUser) {
      const api = await apiRequest.newContext({ baseURL: BASE_URL });
      await api.delete(`/api/households/${householdId}`, {
        headers: { Authorization: `Bearer ${testUser.token}` },
      });
      await api.dispose();
    }
  });

  test('every tab-driven sub-view renders without oddities', async ({ page }) => {
    test.setTimeout(180000);
    const allOddities = [];

    await page.context().clearCookies();
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByPlaceholder('Email').fill(testUser.email);
    await page.getByPlaceholder('Password').fill(testUser.password);
    await page.click('button[type="submit"]');
    await page.waitForURL(`**/household/${householdId}/**`, { timeout: 15000 });

    for (const sub of SUBVIEWS) {
      const consoleErrors = [];
      const pageErrors = [];
      const onConsole = (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      };
      const onPageError = (err) => pageErrors.push(err.message);
      page.on('console', onConsole);
      page.on('pageerror', onPageError);

      let diagnostics = null;
      let navError = null;
      try {
        await page.goto(`${BASE_URL}/household/${householdId}/${sub}`, {
          waitUntil: 'domcontentloaded',
          timeout: 20000,
        });
        await page.waitForTimeout(2000);
        const slug = sub.replace(/[?=&]/g, '_');
        await page.screenshot({ path: path.join(SHOT_DIR, `${slug}.png`), fullPage: true });
        diagnostics = await page.evaluate(() => {
          const result = {};
          result.errorBoundary = /Something went wrong|Reload Application/i.test(
            document.body.innerText || ''
          );
          result.horizontalOverflow =
            document.documentElement.scrollWidth > document.documentElement.clientWidth;
          result.textLength = (document.body.innerText || '').trim().length;
          return result;
        });
      } catch (err) {
        navError = err.message;
      }

      page.off('console', onConsole);
      page.off('pageerror', onPageError);

      const oddities = [];
      if (navError) oddities.push(`NAVIGATION ERROR: ${navError}`);
      if (diagnostics) {
        if (diagnostics.errorBoundary) oddities.push('ERROR BOUNDARY SHOWN (component crashed)');
        if (diagnostics.horizontalOverflow) oddities.push('HORIZONTAL OVERFLOW');
        if (diagnostics.textLength < 50)
          oddities.push(`NEARLY EMPTY (textLength ${diagnostics.textLength})`);
      }
      if (consoleErrors.length) oddities.push(`CONSOLE ERRORS: ${consoleErrors.join(' | ')}`);
      if (pageErrors.length) oddities.push(`PAGE ERRORS: ${pageErrors.join(' | ')}`);

      fs.writeFileSync(
        path.join(SHOT_DIR, `${sub.replace(/[?=&]/g, '_')}.json`),
        JSON.stringify({ sub, consoleErrors, pageErrors, diagnostics, navError }, null, 2)
      );
      if (oddities.length) {
        allOddities.push({ sub, oddities });
        console.log(`\n[ODDITY] ${sub}:`);
        oddities.forEach((o) => console.log(`  - ${o}`));
      } else {
        console.log(`[OK] ${sub}`);
      }
    }

    fs.writeFileSync(path.join(SHOT_DIR, 'SUMMARY.json'), JSON.stringify(allOddities, null, 2));
    console.log(
      `\n=== SUB-VIEWS: ${allOddities.length} sub-views with oddities out of ${SUBVIEWS.length} ===`
    );
  });
});
