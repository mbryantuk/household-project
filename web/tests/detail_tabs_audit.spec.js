import { test, expect, request as apiRequest } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.BASE_URL || 'http://localhost:4001';
const TEST_EMAIL = `detailtabs_${Date.now()}@example.com`;
const TEST_PASSWORD = 'DetailTabs123!';
const TEST_HOUSEHOLD = 'Detail Tabs House';
const SHOT_DIR = path.resolve(__dirname, '../test-results/detail-tabs');

// GenericObjectView renders three tabs for an existing entity: Identity (form),
// Recurring Costs (RecurringChargesWidget) and Discussion (CommentThread). The
// page-level audits only ever see the default Identity tab, so the other two
// components are untested. Create a real member, open its detail view, and click
// through each tab watching for crashes / console errors.
const TABS = ['Recurring Costs', 'Discussion', 'Identity'];

test.describe('Detail View Tabs', () => {
  let householdId;
  let memberId;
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
    const token = loginData.data.token;
    testUser = { email: TEST_EMAIL, password: TEST_PASSWORD, token, householdId };

    const memberRes = await api.post(`/api/households/${householdId}/members`, {
      data: { first_name: 'Tabby', last_name: 'Tester', type: 'adult', emoji: '🐱' },
      headers: { Authorization: `Bearer ${token}` },
    });
    const memberData = await memberRes.json();
    memberId = memberData.data?.id;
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

  test('detail view tabs render without crashing', async ({ page }) => {
    test.setTimeout(120000);
    expect(memberId, 'member creation should return an id').toBeTruthy();

    const consoleErrors = [];
    const pageErrors = [];
    const onConsole = (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    };
    const onPageError = (err) => pageErrors.push(err.message);
    page.on('console', onConsole);
    page.on('pageerror', onPageError);

    await page.context().clearCookies();
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByPlaceholder('Email').fill(testUser.email);
    await page.getByPlaceholder('Password').fill(testUser.password);
    await page.click('button[type="submit"]');
    await page.waitForURL(`**/household/${householdId}/**`, { timeout: 15000 });

    await page.goto(`${BASE_URL}/household/${householdId}/people/${memberId}`, {
      waitUntil: 'domcontentloaded',
      timeout: 20000,
    });
    await page.waitForTimeout(2000);

    const oddities = [];
    for (const tabName of TABS) {
      try {
        await page.getByRole('tab', { name: new RegExp(tabName, 'i') }).click();
        await page.waitForTimeout(1800);
        await page.screenshot({
          path: path.join(SHOT_DIR, `tab-${tabName.replace(/\s+/g, '-')}.png`),
          fullPage: true,
        });
        const bodyText = await page.evaluate(() => document.body.innerText || '');
        const errorBoundary = /Something went wrong|Reload Application/i.test(bodyText);
        if (errorBoundary) oddities.push(`tab "${tabName}": ERROR BOUNDARY SHOWN`);
        console.log(
          `[tab ${tabName}] textLength ${bodyText.trim().length}, errorBoundary ${errorBoundary}`
        );
      } catch (err) {
        oddities.push(`tab "${tabName}": click failed — ${err.message.split('\n')[0]}`);
      }
    }

    page.off('console', onConsole);
    page.off('pageerror', onPageError);
    const unexpectedConsole = consoleErrors.filter((t) => !/Failed to load resource/i.test(t));
    if (unexpectedConsole.length) oddities.push(`CONSOLE ERRORS: ${unexpectedConsole.join(' | ')}`);
    if (pageErrors.length) oddities.push(`PAGE ERRORS: ${pageErrors.join(' | ')}`);

    fs.writeFileSync(
      path.join(SHOT_DIR, 'SUMMARY.json'),
      JSON.stringify({ oddities, consoleErrors, pageErrors }, null, 2)
    );
    if (oddities.length) {
      console.log(`\n[ODDITY] detail tabs:`);
      oddities.forEach((o) => console.log(`  - ${o}`));
    } else {
      console.log(`\n[OK] detail tabs: all rendered`);
    }
    expect(oddities).toEqual([]);
  });
});
