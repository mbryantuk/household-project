import { test, expect, request as apiRequest } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.BASE_URL || 'http://localhost:4001';
const TEST_EMAIL = `popset_${Date.now()}@example.com`;
const TEST_PASSWORD = 'Popset123!';
const TEST_HOUSEHOLD = 'Popset House';
const SHOT_DIR = path.resolve(__dirname, '../test-results/popset');

// Two suspected UI oddities found by code audit, verified here (TDD — these
// assert the CORRECT behavior, so they fail until the bugs are fixed):
//  1. Popout windows: UtilityBar's "Pop out" buttons open /calculator,
//     /note-window, /savings-window, /investments-window, /pensions-window,
//     /calendar-window via window.open — but NO routes exist for those URLs,
//     so the popup renders a blank content area.
//  2. Settings save: ProfileSettings/ThemeSettings/SecuritySettings destructure
//     `onUpdateProfile` from useHousehold(), but HouseholdContext does not
//     provide it → undefined → every save throws (caught) → "Failed to update
//     profile" even with valid input.

async function uiLogin(page, testUser, householdId) {
  await page.context().clearCookies();
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByPlaceholder('Email').fill(testUser.email);
  await page.getByPlaceholder('Password').fill(testUser.password);
  await page.click('button[type="submit"]');
  await page.waitForURL(`**/household/${householdId}/**`, { timeout: 15000 });
}

test.describe('Popout windows & settings save', () => {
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

  test('popout URL /calculator renders the calculator (not blank)', async ({ page }) => {
    test.setTimeout(120000);
    await uiLogin(page, testUser, householdId);

    await page.goto(`${BASE_URL}/calculator`, { waitUntil: 'networkidle', timeout: 20000 });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: path.join(SHOT_DIR, 'popout-calculator.png'), fullPage: true });

    const diag = await page.evaluate(() => {
      const bodyText = document.body.innerText || '';
      return {
        url: window.location.pathname,
        textLength: bodyText.trim().length,
        errorBoundary: /Something went wrong|Reload Application/i.test(bodyText),
        // "Copy result" is unique to CalculatorContent (the calculator display).
        hasCopyResult: !!document.querySelector('[aria-label="Copy result"]'),
      };
    });
    console.log(`[popout /calculator] ${JSON.stringify(diag)}`);

    expect(
      diag.hasCopyResult,
      `calculator did not render at /calculator (diag=${JSON.stringify(diag)})`
    ).toBe(true);
    expect(diag.errorBoundary).toBe(false);
  });

  test('profile settings save succeeds with valid input', async ({ page }) => {
    test.setTimeout(120000);
    await uiLogin(page, testUser, householdId);

    // Default tab is 0 (Profile) → ProfileSettings renders directly.
    await page.goto(`${BASE_URL}/household/${householdId}/settings`, {
      waitUntil: 'networkidle',
      timeout: 20000,
    });
    await page.waitForTimeout(1000);

    const updateBtn = page.getByRole('button', { name: 'Update Profile' });
    await expect(updateBtn).toBeVisible({ timeout: 8000 });

    // Fill First Name + Last Name with valid values (avoid validation false-negatives).
    const firstName = page
      .locator('xpath=//*[contains(text(), "First Name")]/following::input[1]')
      .first();
    const lastName = page
      .locator('xpath=//*[contains(text(), "Last Name")]/following::input[1]')
      .first();
    await firstName.fill('Testy');
    await lastName.fill('Tester');

    await updateBtn.click();

    // Poll for the outcome notification (success vs. the bug's failure message).
    const success = page.locator('text=Profile updated successfully!');
    const failure = page.locator('text=Failed to update profile');
    let outcome = 'none';
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (await success.isVisible().catch(() => false)) {
        outcome = 'success';
        break;
      }
      if (await failure.isVisible().catch(() => false)) {
        outcome = 'failure';
        break;
      }
      await page.waitForTimeout(250);
    }
    await page.screenshot({ path: path.join(SHOT_DIR, 'settings-save.png'), fullPage: false });
    console.log(`[settings save] outcome=${outcome}`);

    expect(outcome, `profile save outcome was "${outcome}" (expected "success")`).toBe('success');
  });
});
