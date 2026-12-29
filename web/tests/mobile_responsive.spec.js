import { test, expect, devices, request as apiRequest } from '@playwright/test';

const BASE_URL = process.env.BASE_URL || 'http://localhost:4001';
const TEST_EMAIL = `mobile_${Date.now()}@example.com`;
const TEST_PASSWORD = 'MobileTest123!';
const TEST_HOUSEHOLD = 'Mobile Test House';

test.describe('Mobile Responsiveness', () => {
  let householdId;
  let testUser = null;

  test.beforeAll(async () => {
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
    const token = loginData.data.token;
    householdId = loginData.data.household.id;
    testUser = { email: TEST_EMAIL, password: TEST_PASSWORD, token, householdId };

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

  test('login page works on mobile', async ({ browser }) => {
    const context = await browser.newContext({
      ...devices['iPhone 13'],
    });
    const page = await context.newPage();

    await page.goto(`${BASE_URL}/login`);

    // Check that form is visible and usable
    const emailInput = page.locator('input[name="email"], input[type="email"]');
    const passwordInput = page.locator('input[name="password"], input[type="password"]');
    const submitButton = page.locator('button[type="submit"]');

    await expect(emailInput).toBeVisible();
    await expect(passwordInput).toBeVisible();
    await expect(submitButton).toBeVisible();

    // Fill and submit
    await emailInput.fill(TEST_EMAIL);
    await passwordInput.fill(TEST_PASSWORD);
    await submitButton.click();

    // Should navigate to dashboard
    await page.waitForURL(`**/household/${householdId}/**`, { timeout: 5000 });

    await context.close();
  });

  test('navigation is mobile-friendly', async ({ browser }) => {
    const context = await browser.newContext({
      ...devices['iPhone 13'],
    });
    const page = await context.newPage();

    await page.goto(`${BASE_URL}/login`);
    await page.getByPlaceholder('Email').fill(TEST_EMAIL);
    await page.getByPlaceholder('Password').fill(TEST_PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL(`**/household/${householdId}/**`);

    // Check for mobile navigation (hamburger menu, bottom nav, etc.)
    const navElements = await page
      .locator('nav, [role="navigation"], .menu, .hamburger, .bottom-nav')
      .all();

    expect(navElements.length).toBeGreaterThan(0);

    await context.close();
  });

  test('forms are usable on mobile', async ({ browser }) => {
    const context = await browser.newContext({
      ...devices['iPhone 13'],
    });
    const page = await context.newPage();

    await page.goto(`${BASE_URL}/login`);
    await page.getByPlaceholder('Email').fill(TEST_EMAIL);
    await page.getByPlaceholder('Password').fill(TEST_PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL(`**/household/${householdId}/**`);
    await page.goto(`${BASE_URL}/household/${householdId}/shopping`);

    // Check that form inputs are large enough for touch
    const inputs = await page.locator('input, textarea, select').all();

    for (const input of inputs) {
      const box = await input.boundingBox();
      if (box) {
        // Touch targets should be at least 44x44 pixels (Apple HIG)
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
    }

    await context.close();
  });

  test('page is readable on mobile', async ({ browser }) => {
    const context = await browser.newContext({
      ...devices['iPhone 13'],
    });
    const page = await context.newPage();

    await page.goto(`${BASE_URL}/login`);
    await page.getByPlaceholder('Email').fill(TEST_EMAIL);
    await page.getByPlaceholder('Password').fill(TEST_PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL(`**/household/${householdId}/**`);

    // Check that text is readable (not too small)
    const bodyText = await page.textContent('body');
    expect(bodyText).toBeTruthy();

    // Check for horizontal scroll (should not exist)
    const hasHorizontalScroll = await page.evaluate(() => {
      return document.body.scrollWidth > document.body.clientWidth;
    });

    expect(hasHorizontalScroll).toBeFalsy();

    await context.close();
  });

  test('works on tablet', async ({ browser }) => {
    const context = await browser.newContext({
      ...devices['iPad (gen 7)'],
    });
    const page = await context.newPage();

    await page.goto(`${BASE_URL}/login`);
    await page.getByPlaceholder('Email').fill(TEST_EMAIL);
    await page.getByPlaceholder('Password').fill(TEST_PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL(`**/household/${householdId}/**`);

    // Should work on tablet
    const content = await page.textContent('body');
    expect(content).toBeTruthy();

    await context.close();
  });

  test('works in landscape orientation', async ({ browser }) => {
    const context = await browser.newContext({
      ...devices['iPhone 13 landscape'],
    });
    const page = await context.newPage();

    await page.goto(`${BASE_URL}/login`);
    await page.getByPlaceholder('Email').fill(TEST_EMAIL);
    await page.getByPlaceholder('Password').fill(TEST_PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL(`**/household/${householdId}/**`);

    // Should work in landscape
    const content = await page.textContent('body');
    expect(content).toBeTruthy();

    await context.close();
  });

  test('touch interactions work', async ({ browser }) => {
    const context = await browser.newContext({
      ...devices['iPhone 13'],
      hasTouch: true,
    });
    const page = await context.newPage();

    await page.goto(`${BASE_URL}/login`);
    await page.getByPlaceholder('Email').fill(TEST_EMAIL);
    await page.getByPlaceholder('Password').fill(TEST_PASSWORD);

    // Use touch to submit
    const submitButton = page.locator('button[type="submit"]');
    await submitButton.tap();

    await page.waitForURL(`**/household/${householdId}/**`);

    await context.close();
  });
});
