import { test, request as apiRequest } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.BASE_URL || 'http://localhost:4001';
const TEST_EMAIL = `finview_${Date.now()}@example.com`;
const TEST_PASSWORD = 'FinView123!';
const TEST_HOUSEHOLD = 'Finance View House';
const SHOT_DIR = path.resolve(__dirname, '../test-results/finance-views');

// Finance sub-views are driven by the ?tab= URL param (FinanceView.jsx:
// activeTabKey = tabParam). The default /finance route renders none of them,
// so a plain page audit never exercises these components — including the
// TransactionLedger DataGrid. Visit each tab explicitly.
const TABS = [
  'budget',
  'ledger',
  'charges',
  'income',
  'banking',
  'savings',
  'invest',
  'pensions',
  'credit',
  'loans',
  'mortgage',
  'car',
  'goals',
  'plaid',
];

test.describe('Finance Sub-Views', () => {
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

  test('every finance tab renders without oddities', async ({ page }) => {
    test.setTimeout(180000);
    const allOddities = [];

    // Login once through the UI.
    await page.context().clearCookies();
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByPlaceholder('Email').fill(testUser.email);
    await page.getByPlaceholder('Password').fill(testUser.password);
    await page.click('button[type="submit"]');
    await page.waitForURL(`**/household/${householdId}/**`, { timeout: 15000 });

    for (const tab of TABS) {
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
        await page.goto(`${BASE_URL}/household/${householdId}/finance?tab=${tab}`, {
          waitUntil: 'domcontentloaded',
          timeout: 20000,
        });
        await page.waitForTimeout(2000);
        await page.screenshot({ path: path.join(SHOT_DIR, `tab-${tab}.png`), fullPage: true });
        diagnostics = await page.evaluate(() => {
          const result = {};
          // ErrorBoundary fallback text means a component crashed.
          result.errorBoundary = /Something went wrong|Reload Application/i.test(
            document.body.innerText || ''
          );
          result.horizontalOverflow =
            document.documentElement.scrollWidth > document.documentElement.clientWidth;
          result.textLength = (document.body.innerText || '').trim().length;
          // Did a DataGrid actually mount (for the ledger tab)?
          result.dataGridPresent = !!document.querySelector('.MuiDataGrid-root');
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
        if (tab === 'ledger' && !diagnostics.dataGridPresent)
          oddities.push('LEDGER: DataGrid did not mount');
      }
      if (consoleErrors.length) oddities.push(`CONSOLE ERRORS: ${consoleErrors.join(' | ')}`);
      if (pageErrors.length) oddities.push(`PAGE ERRORS: ${pageErrors.join(' | ')}`);

      fs.writeFileSync(
        path.join(SHOT_DIR, `tab-${tab}.json`),
        JSON.stringify({ tab, consoleErrors, pageErrors, diagnostics, navError }, null, 2)
      );
      if (oddities.length) {
        allOddities.push({ tab, oddities });
        console.log(`\n[ODDITY] finance?tab=${tab}:`);
        oddities.forEach((o) => console.log(`  - ${o}`));
      } else {
        console.log(`[OK] finance?tab=${tab}`);
      }
    }

    fs.writeFileSync(path.join(SHOT_DIR, 'SUMMARY.json'), JSON.stringify(allOddities, null, 2));
    console.log(
      `\n=== FINANCE VIEWS: ${allOddities.length} tabs with oddities out of ${TABS.length} ===`
    );
  });
});
