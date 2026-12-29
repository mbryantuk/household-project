import { test, expect, request as apiRequest } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.BASE_URL || 'http://localhost:4001';
const TEST_EMAIL = `onboard_${Date.now()}@example.com`;
const TEST_PASSWORD = 'Onboard123!';
const TEST_HOUSEHOLD = 'Onboarding House';
const SHOT_DIR = path.resolve(__dirname, '../test-results/onboarding');

// The onboarding wizard is a 5-step xstate flow (welcome → householdSetup →
// memberSync → financeImport → complete). Each step must render its own content;
// a step whose state has no render block shows a blank sheet. Walk the wizard
// with the Next button and assert each step's heading is present.
const STEPS = [
  { clickTo: null, heading: 'Household Overview' },
  { clickTo: 1, heading: 'Residents & Family' },
  { clickTo: 2, heading: 'Garage & Fleet' },
  { clickTo: 3, heading: 'Assets & Inventory' },
  { clickTo: 4, heading: "You're all set!" },
];

test.describe('Onboarding Wizard', () => {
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

  test('every wizard step renders its content', async ({ page }) => {
    test.setTimeout(120000);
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

    await page.goto(`${BASE_URL}/household/${householdId}/onboarding`, {
      waitUntil: 'domcontentloaded',
      timeout: 20000,
    });
    await page.waitForTimeout(1500);

    const oddities = [];
    for (let i = 0; i < STEPS.length; i++) {
      const { heading } = STEPS[i];
      // Advance one step (step 0 is already showing; each later step needs one Next click).
      if (i > 0) {
        await page.getByRole('button', { name: 'Next' }).click();
        await page.waitForTimeout(400);
      }
      await page.screenshot({ path: path.join(SHOT_DIR, `step-${i}.png`), fullPage: true });
      const bodyText = await page.evaluate(() => document.body.innerText || '');
      const hasHeading = bodyText.includes(heading);
      const errorBoundary = /Something went wrong|Reload Application/i.test(bodyText);
      if (errorBoundary) oddities.push(`step ${i}: ERROR BOUNDARY SHOWN`);
      if (!hasHeading)
        oddities.push(
          `step ${i}: expected heading "${heading}" NOT rendered (blank/missing step content)`
        );
      console.log(
        `[step ${i}] heading "${heading}": ${hasHeading ? 'OK' : 'MISSING'} (textLength ${bodyText.trim().length})`
      );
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
      console.log(`\n[ODDITY] onboarding:`);
      oddities.forEach((o) => console.log(`  - ${o}`));
    } else {
      console.log(`\n[OK] onboarding: all 5 steps rendered`);
    }
    expect(oddities).toEqual([]);
  });
});
