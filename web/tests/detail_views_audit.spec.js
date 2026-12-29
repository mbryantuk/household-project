import { test, request as apiRequest } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.BASE_URL || 'http://localhost:4001';
const TEST_EMAIL = `detail_${Date.now()}@example.com`;
const TEST_PASSWORD = 'Detail123!';
const TEST_HOUSEHOLD = 'Detail View House';
const SHOT_DIR = path.resolve(__dirname, '../test-results/detail-views');

// Detail routes take a :id param and render GenericObjectView. Two cases matter:
//  - a NON-EXISTENT id (stale link / deleted item): server 404s, the view must
//    show its "Failed to load" error UI rather than crash or render blank.
//  - the 'new' sentinel: renders the create form.
// The 404 network log for a deliberately-bad id is expected, so console errors
// are filtered to exclude it; anything else (or a pageerror/crash) is an oddity.
const CASES = [
  { sub: 'people/999999', expectErrorUI: true },
  { sub: 'people/abc', expectErrorUI: true },
  { sub: 'pets/999999', expectErrorUI: true },
  { sub: 'house/assets/999999', expectErrorUI: true },
  { sub: 'vehicles/999999', expectErrorUI: true },
  { sub: 'people/new', expectErrorUI: false },
  { sub: 'pets/new', expectErrorUI: false },
];

test.describe('Detail View Routes', () => {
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

  test('detail routes degrade gracefully for bad ids and render forms for new', async ({
    page,
  }) => {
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

    for (const { sub, expectErrorUI } of CASES) {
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
        await page.waitForTimeout(2500);
        const slug = sub.replace(/[?=&/]/g, '_');
        await page.screenshot({ path: path.join(SHOT_DIR, `${slug}.png`), fullPage: true });
        diagnostics = await page.evaluate(() => {
          const result = {};
          const text = document.body.innerText || '';
          result.errorBoundary = /Something went wrong|Reload Application/i.test(text);
          result.failedToLoad = /Failed to load/i.test(text);
          result.horizontalOverflow =
            document.documentElement.scrollWidth > document.documentElement.clientWidth;
          result.textLength = text.trim().length;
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
        if (expectErrorUI && !diagnostics.failedToLoad)
          oddities.push('EXPECTED "Failed to load" error UI but it was absent');
        if (!expectErrorUI && diagnostics.failedToLoad)
          oddities.push('UNEXPECTED "Failed to load" error UI on a valid route');
      }
      // The 404 for a deliberately-bad id is expected; flag anything else.
      const unexpectedConsole = consoleErrors.filter(
        (t) => !/Failed to load resource.*40[34]/i.test(t)
      );
      if (unexpectedConsole.length)
        oddities.push(`CONSOLE ERRORS: ${unexpectedConsole.join(' | ')}`);
      if (pageErrors.length) oddities.push(`PAGE ERRORS: ${pageErrors.join(' | ')}`);

      fs.writeFileSync(
        path.join(SHOT_DIR, `${sub.replace(/[?=&/]/g, '_')}.json`),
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
      `\n=== DETAIL VIEWS: ${allOddities.length} routes with oddities out of ${CASES.length} ===`
    );
  });
});
