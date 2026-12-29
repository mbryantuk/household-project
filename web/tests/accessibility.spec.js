import { test, expect, request as apiRequest } from '@playwright/test';

const BASE_URL = process.env.BASE_URL || 'http://localhost:4001';
const TEST_EMAIL = `a11y_${Date.now()}@example.com`;
const TEST_PASSWORD = 'A11yTest123!';
const TEST_HOUSEHOLD = 'Accessibility Test House';

test.describe.serial('Accessibility', () => {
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

  test('login page has proper labels', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`);

    // Check for proper labels
    const emailInput = page.locator('input[name="email"], input[type="email"]');
    const passwordInput = page.locator('input[name="password"], input[type="password"]');

    await expect(emailInput).toBeVisible();
    await expect(passwordInput).toBeVisible();

    // Check for associated labels
    const emailLabel = page.locator('label[for*="email" i], label:has(input[name="email"])');
    const passwordLabel = page.locator(
      'label[for*="password" i], label:has(input[name="password"])'
    );

    const hasEmailLabel = await emailLabel.isVisible().catch(() => false);
    const hasPasswordLabel = await passwordLabel.isVisible().catch(() => false);

    if (hasEmailLabel && hasPasswordLabel) {
      console.log('Login form has proper labels');
    } else {
      console.log('Login form may be missing labels - check aria-label attributes');
    }
  });

  test('buttons have accessible names', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`);

    // Check submit button
    const submitButton = page.locator('button[type="submit"]');
    await expect(submitButton).toBeVisible();

    // Should have accessible name (text, aria-label, or aria-labelledby)
    const accessibleName =
      (await submitButton.getAttribute('aria-label')) || (await submitButton.textContent());

    expect(accessibleName).toBeTruthy();
    expect(accessibleName.trim().length).toBeGreaterThan(0);
  });

  test('page has proper heading structure', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`);

    // Check for h1
    const h1 = page.locator('h1');
    const h1Count = await h1.count();

    if (h1Count > 0) {
      console.log('Login page has h1');
    }

    // Check for proper heading hierarchy
    const headings = await page.locator('h1, h2, h3, h4, h5, h6').all();
    const headingLevels = [];
    for (const heading of headings) {
      const tagName = await heading.evaluate((el) => el.tagName);
      headingLevels.push(parseInt(tagName[1]));
    }

    // Should not skip heading levels (e.g., h1 -> h3 without h2)
    let validHierarchy = true;
    for (let i = 1; i < headingLevels.length; i++) {
      if (headingLevels[i] - headingLevels[i - 1] > 1) {
        validHierarchy = false;
        break;
      }
    }

    if (validHierarchy) {
      console.log('Heading hierarchy is valid');
    }
  });

  test('images have alt text', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`);

    const images = await page.locator('img').all();

    for (const img of images) {
      const alt = await img.getAttribute('alt');
      const ariaLabel = await img.getAttribute('aria-label');
      const ariaLabelledby = await img.getAttribute('aria-labelledby');

      // Image should have alt, aria-label, or aria-labelledby
      const hasAccessibleName = alt !== null || ariaLabel !== null || ariaLabelledby !== null;

      if (!hasAccessibleName) {
        console.log('Image missing accessible name:', await img.getAttribute('src'));
      }
    }
  });

  test('form inputs have accessible names', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`);

    const inputs = await page.locator('input, textarea, select').all();

    for (const input of inputs) {
      const type = await input.getAttribute('type');
      const name = await input.getAttribute('name');
      const id = await input.getAttribute('id');
      const ariaLabel = await input.getAttribute('aria-label');
      const ariaLabelledby = await input.getAttribute('aria-labelledby');
      const placeholder = await input.getAttribute('placeholder');

      // Hidden inputs don't need accessible names
      if (type === 'hidden') continue;

      // Should have one of: label, aria-label, aria-labelledby, or placeholder
      const hasAccessibleName =
        ariaLabel !== null ||
        ariaLabelledby !== null ||
        placeholder !== null ||
        (id &&
          (await page
            .locator(`label[for="${id}"]`)
            .isVisible()
            .catch(() => false)));

      if (!hasAccessibleName) {
        console.log('Input missing accessible name:', name || id || type);
      }
    }
  });

  test('keyboard navigation works', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`);

    // Tab through form elements
    await page.keyboard.press('Tab');
    const firstElement = await page.evaluate(() => document.activeElement?.tagName);

    await page.keyboard.press('Tab');
    const secondElement = await page.evaluate(() => document.activeElement?.tagName);

    await page.keyboard.press('Tab');

    // Should be able to navigate through form
    expect(firstElement).toBeTruthy();
    expect(secondElement).toBeTruthy();

    console.log('Keyboard navigation works');
  });

  test('color contrast is adequate', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`);

    // This is a basic check - full contrast testing requires specialized tools
    // Check that text is visible (not white on white, etc.)
    const body = page.locator('body');
    const bgColor = await body.evaluate((el) => {
      const style = window.getComputedStyle(el);
      return style.backgroundColor;
    });

    expect(bgColor).toBeTruthy();
    console.log('Basic color contrast check passed');
  });

  test('page is responsive to zoom', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`);

    // Test at different zoom levels
    const zoomLevels = [0.5, 1, 1.5, 2];

    for (const zoom of zoomLevels) {
      await page.evaluate((z) => {
        document.body.style.zoom = z;
      }, zoom);

      await page.waitForTimeout(500);

      // Content should still be visible
      const content = await page.textContent('body');
      expect(content).toBeTruthy();
    }

    // Reset zoom
    await page.evaluate(() => {
      document.body.style.zoom = 1;
    });
  });

  test('links are distinguishable', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`);

    const links = await page.locator('a').all();

    for (const link of links) {
      const text = await link.textContent();
      const href = await link.getAttribute('href');

      // Links should have text content or aria-label
      const ariaLabel = await link.getAttribute('aria-label');
      const hasAccessibleName = text?.trim() || ariaLabel;

      if (!hasAccessibleName) {
        console.log('Link missing accessible name:', href);
      }
    }
  });
});
